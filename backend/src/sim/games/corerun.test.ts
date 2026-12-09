import { describe, expect, it } from 'vitest';
import { GAMES } from './index';
import { CoreRunMatch, coreRunBoard, coreRunMoves, coreRunPushPath } from './corerun';
import { CORERUN_ARENAS, CORERUN_DISTANCE, CORERUN_ROUNDS, coreRunFrameLength } from './corerun/types';
import { houseLineup, play } from './test-helpers';
import type { Participant } from './types';

const G = GAMES.corerun;
function lineup(n: number, ext: number[] = [], preset = 'racer'): Participant[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(), strategy: G.defaultStrategy(preset),
  }));
}
const modeFor = (n: number) => (n === 2 ? '1v1' : `ffa${n}`);

describe('core run boards', () => {
  it('every house is the same distance from the flag on every arena and player count', () => {
    for (const a of CORERUN_ARENAS) for (const n of [2, 3, 4, 5, 6, 7, 8]) {
      const b = coreRunBoard(a, n);
      expect(b.houses.length).toBe(n);
      for (const h of b.houses) expect(b.dist[h][b.core]).toBe(CORERUN_DISTANCE);
      // graph sanity: symmetric adjacency, portals land on tiles, every tile reaches the flag
      for (const nd of b.nodes) {
        for (const m of nd.adj) expect(b.nodes[m].adj).toContain(nd.id);
        if (nd.special === 'portal') expect(b.nodes[nd.pair!].type).toBe('tile');
        if (nd.type === 'tile') expect(b.dist[nd.id][b.core]).toBeLessThan(99);
      }
    }
  });
  it('round one can never reach the flag (two dice max 12 < 14)', () => {
    for (const a of CORERUN_ARENAS) {
      const b = coreRunBoard(a, 4);
      for (const s of [2, 7, 12]) for (const m of coreRunMoves(b, b.houses[0], s)) expect(m.to).not.toBe(b.core);
    }
  });
  it('moves use exactly the roll, never enter houses and stop at the flag', () => {
    const b = coreRunBoard('temple', 4);
    const ms = coreRunMoves(b, b.houses[0], 5);
    expect(ms.length).toBeGreaterThan(1);
    for (const m of ms) {
      expect(m.path.length).toBe(5);
      expect(m.path.every((t) => b.nodes[t].type !== 'house')).toBe(true);
    }
    const near = b.nodes.find((nd) => nd.type === 'tile' && b.dist[nd.id][b.core] === 2)!;
    const win = coreRunMoves(b, near.id, 9).find((m) => m.to === b.core)!;
    expect(win.path.length).toBe(2);
  });
  it('bumped agents walk back toward their own house', () => {
    const b = coreRunBoard('spiral', 4);
    const tile = b.nodes.find((nd) => nd.type === 'tile' && b.dist[nd.id][b.core] === 6)!.id;
    const path = coreRunPushPath(b, tile, b.houses[1], 3);
    expect(path.length).toBe(3);
    expect(b.dist[path[2]][b.houses[1]]).toBe(b.dist[tile][b.houses[1]] - 3);
  });
});

describe('core run match', () => {
  it('frames have the documented length and the race ends within two rounds', () => {
    for (const n of [2, 4, 6, 8]) {
      const r = play(G.createMatch({ seed: 77 + n, modeId: modeFor(n), participants: houseLineup(G, modeFor(n), 5) }));
      expect(r.frames.every((f) => f.length === coreRunFrameLength(n))).toBe(true);
      const winners = r.result.placements.filter((p) => p === 1).length;
      expect(winners).toBe(1);
      expect(r.result.winnerTeam).not.toBeNull();
      const rounds = r.events.filter((e) => e.type === 'round').length;
      expect(rounds).toBeLessThanOrEqual(CORERUN_ROUNDS);
      expect(['flag', 'closest']).toContain(r.result.reason);
    }
  });
  it('is deterministic for a seed and picks a venue arena', () => {
    const mk = () => play(G.createMatch({ seed: 4242, modeId: 'ffa6', participants: houseLineup(G, 'ffa6', 9) }));
    const a = mk(), b = mk();
    expect(a.result.checksum).toBe(b.result.checksum);
    expect(CORERUN_ARENAS).toContain(a.venue);
    const v = play(G.createMatch({ seed: 1, modeId: '1v1', venue: 'hive', participants: lineup(2) }));
    expect(v.venue).toBe('hive');
  });
  it('external agents choose their tile; bad actions are rejected with a reason', () => {
    const m = new CoreRunMatch({ seed: 9, modeId: 'ffa4', participants: lineup(4, [0, 1, 2, 3]) });
    m.advance();
    const a = m as any, slot = a.actor;
    expect(m.submit((slot + 1) % 4, { tile: 1 }).ok).toBe(false);
    expect(m.submit(slot, { tile: 99999 })).toMatchObject({ ok: false });
    expect(m.submit(slot, { nope: 1 })).toMatchObject({ ok: false });
    const legal = m.legalActions(slot) as any;
    expect(legal.your_turn).toBe(true);
    expect(legal.roll.steps).toBe(legal.roll.d1 + legal.roll.d2);
    const pick = legal.options[legal.options.length - 1].tile;
    expect(m.submit(slot, { tile: pick })).toEqual({ ok: true });
    const obs = m.observe(slot) as any;
    expect(obs.options.length).toBe(legal.options.length);
    expect(obs.board.tiles.length).toBe(a.board.nodes.length);
    m.closeWindow();
    expect(a.windows[0].fallback).toEqual([]);
    expect([pick, a.board.nodes[pick].pair].concat(a.pos)).toContain(a.pos[slot]);
  });
  it('landing on a rival pushes it back and a flag landing ends the race at once', () => {
    const m = new CoreRunMatch({ seed: 3, modeId: 'ffa4', participants: lineup(4, [0, 1, 2, 3]) });
    const a = m as any, b = a.board;
    m.advance();
    const slot = a.actor, victim = (slot + 1) % 4;
    const opt = a.options.find((o: any) => b.nodes[o.to].type === 'tile' && !b.nodes[o.to].special);
    a.pos[victim] = opt.to;
    a.options = a.options.map((o: any) => ({ ...o, outcome: o.to === opt.to ? 'bump' : o.outcome }));
    m.submit(slot, { tile: opt.to });
    m.closeWindow();
    expect(a.pos[slot]).toBe(opt.to);
    expect(a.pos[victim]).not.toBe(opt.to);
    expect(r(a).some((e: any) => e.type === 'bump')).toBe(true);
    // now force a flag landing for the next actor
    if (!m.done) {
      m.advance();
      const s2 = a.actor;
      const near = b.nodes.find((nd: any) => nd.type === 'tile' && b.dist[nd.id][b.core] === 1).id;
      a.pos[s2] = near;
      a.options = coreRunMoves(b, near, a.steps).map((o) => ({ ...o, outcome: o.to === b.core ? 'flag' : 'move' }));
      m.submit(s2, { tile: b.core });
      m.closeWindow();
      expect(m.done).toBe(true);
      const rep = m.finish();
      expect(rep.result.reason).toBe('flag');
      expect(rep.result.placements[s2]).toBe(1);
    }
  });
  it('someone usually reaches the flag in round two when four or more race', () => {
    let flag = 0;
    const N = 60;
    for (let s = 0; s < N; s++) { const r = play(G.createMatch({ seed: 1000 + s, modeId: 'ffa6', participants: houseLineup(G, 'ffa6', s) })); if (r.result.reason === 'flag') flag++; }
    expect(flag / N).toBeGreaterThan(0.6);
  });
});
const r = (a: any) => a.ev.all as any[];
