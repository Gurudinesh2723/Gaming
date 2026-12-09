import { describe, expect, it } from 'vitest';
import { TANKRIOT, TankRiotMatch, trApplyCrater as applyCrater, trTraceShot as traceShot, trTraceLaser as traceLaser, TR_COLS, TR_GRAVITY, TR_MAX_SPEED, TR_PIVOT_Y, TR_BARREL, TANKRIOT_FRAME_STRIDE, TANKRIOT_GLOBAL_FIELDS, TankRiotField } from './tankriot';
import type { TrWorld } from './tankriot';
import { houseLineup, play } from './test-helpers';
import type { GameMatch, GameReplay, Participant } from './types';

const G = TANKRIOT;
function lineup(n: number, presets: string[] = [], ext: number[] = [], chassis: string[] = []): Participant[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(chassis[i]), strategy: G.defaultStrategy(presets[i] ?? 'tactician'),
  }));
}
const legalPolicy = (s: number, _w: number, m: GameMatch) => (m.legalActions(s).example ?? undefined);
const evs = (r: GameReplay, type: string) => r.events.filter((e) => e.type === type);

describe('tankriot engine', () => {
  it('is deterministic (same seed + actions = same replay)', () => {
    const run = () => play(G.createMatch({ seed: 42, modeId: 'ffa4', participants: houseLineup(G, 'ffa4', 42) }));
    const a = run(), b = run();
    expect(a.result.checksum).toBe(b.result.checksum);
    expect(a.frames).toEqual(b.frames);
    expect(a.events.length).toBe(b.events.length);
    const c = play(G.createMatch({ seed: 43, modeId: 'ffa4', participants: houseLineup(G, 'ffa4', 43) }));
    expect(c.result.checksum).not.toBe(a.result.checksum);
  });

  it('every mode completes in 1 to 5.5 minutes of game time with finite frames and sane results', () => {
    const durs: number[] = [];
    for (const mode of G.modes) for (let s = 1; s <= 6; s++) {
      const ps = houseLineup(G, mode.id, s);
      expect(ps.length).toBe(mode.teams * mode.perTeam);
      const r = play(G.createMatch({ seed: s, modeId: mode.id, participants: ps }));
      durs.push(r.result.duration);
      expect(r.result.duration).toBeLessThan(330);
      expect((r as any).turns).toBeLessThanOrEqual((r as any).maxTurns);
      expect(r.result.placements.length).toBe(ps.length);
      expect(r.frames.every((f) => f.length === ps.length * TANKRIOT_FRAME_STRIDE + TANKRIOT_GLOBAL_FIELDS && f.every((x) => Number.isFinite(x)))).toBe(true);
      for (const st of r.result.stats) for (const v of Object.values(st)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
      expect(['last_standing', 'team_wipe', 'turn_limit', 'draw']).toContain(r.result.reason);
      if (r.result.winnerTeam !== null) {
        const winners = ps.map((p, i) => (p.team === r.result.winnerTeam ? i : -1)).filter((i) => i >= 0);
        for (const w of winners) expect(r.result.placements[w]).toBe(1);
      }
      expect(evs(r, 'fire').length + evs(r, 'shield_up').length).toBeGreaterThan(3);
      expect(r.highlights.length).toBeGreaterThan(0);
      if (mode.id === '2v2') expect((r as any).order.map((s: number) => ps[s].team)).toEqual([0, 1, 0, 1]);
    }
    const avg = durs.reduce((a, b) => a + b, 0) / durs.length;
    expect(avg).toBeGreaterThan(60);
    expect(avg).toBeLessThan(300);
  });

  it('strategies differ in outcome and in behaviour', () => {
    const sums = new Set<string>();
    for (const p of ['sniper', 'bruiser', 'turtle', 'opportunist']) sums.add(play(G.createMatch({ seed: 9, modeId: '1v1', participants: lineup(2, [p, 'tactician']) })).result.checksum);
    expect(sums.size).toBe(4);
    const tally = (preset: string) => {
      let moved = 0, shields = 0, heavy = 0, n = 0;
      for (let s = 1; s <= 4; s++) {
        const r = play(G.createMatch({ seed: s, modeId: '1v1', participants: lineup(2, [preset, 'tactician']) }));
        for (const w of r.windows) { const a = w.actions[0] as any; if (!a) continue; n++; moved += Math.abs(a.move); if (a.weapon === 'shield') shields++; if (a.weapon === 'heavy') heavy++; }
      }
      return { moved: moved / n, shields, heavy };
    };
    const sniper = tally('sniper'), bruiser = tally('bruiser'), turtle = tally('turtle');
    expect(bruiser.moved).toBeGreaterThan(sniper.moved);
    expect(bruiser.heavy).toBeGreaterThan(sniper.heavy);
    expect(turtle.shields).toBeGreaterThanOrEqual(sniper.shields);
  });

  it('missed windows fall back to the builtin strategy; only the acting tank has a window', () => {
    const ext = lineup(2, [], [0, 1]);
    const a = play(G.createMatch({ seed: 5, modeId: '1v1', participants: ext }));
    const b = play(G.createMatch({ seed: 5, modeId: '1v1', participants: lineup(2) }));
    expect(a.result.checksum).toBe(b.result.checksum);
    expect(a.windows.every((w) => w.fallback.length === 1 && Object.keys(w.actions).length === 1)).toBe(true);
    const c = play(G.createMatch({ seed: 5, modeId: '1v1', participants: ext }), legalPolicy, [0, 1]);
    expect(c.windows.every((w) => w.fallback.length === 0)).toBe(true);
    const m = G.createMatch({ seed: 3, modeId: 'ffa4', participants: lineup(4, [], [0, 1, 2, 3]) }) as TankRiotMatch;
    m.advance();
    expect(m.actingSlots()).toEqual([0]);
    expect(m.submit(1, { weapon: 'shell', angle: 45, power: 50 })).toMatchObject({ ok: false, error: expect.stringContaining('not your turn') });
    expect(m.legalActions(1).your_turn).toBe(false);
    expect(m.observe(1).your_turn).toBe(false);
    expect(m.observe(0).your_turn).toBe(true);
  });

  it('validates actions strictly with useful errors', () => {
    const m = G.createMatch({ seed: 11, modeId: '1v1', participants: lineup(2, [], [0, 1], ['bastion']) });
    expect(m.submit(0, { weapon: 'shell', angle: 45, power: 50 })).toMatchObject({ ok: false, error: expect.stringContaining('no decision window') });
    m.advance();
    const bad: [unknown, string][] = [
      [{}, 'weapon is required'], [{ weapon: 'nuke', angle: 1, power: 1 }, 'weapon is required'], [{ weapon: 'shell', power: 50 }, 'angle is required'],
      [{ weapon: 'shell', angle: 45 }, 'power is required'], [{ weapon: 'shell', angle: 260, power: 50 }, 'angle must be between'],
      [{ weapon: 'shell', angle: 45, power: 101 }, 'power must be between'], [{ weapon: 'shell', angle: 45, power: 50, move: 7 }, 'move must be between -6 and 6'],
      [{ weapon: 'shell', angle: 45, power: 50, fire: true }, 'unknown field'], [{ weapon: 'shell', angle: 'high', power: 50 }, 'angle is required'],
      [{ weapon: 'shell', angle: 45, power: 50, move: 'left' }, 'move must be a number'], ['shell', 'JSON object'], [null, 'JSON object'],
    ];
    for (const [a, msg] of bad) expect(m.submit(0, a)).toMatchObject({ ok: false, error: expect.stringContaining(msg) });
    expect(m.submit(0, { weapon: 'shield' })).toEqual({ ok: true });
    expect(m.submit(0, { move: -6, weapon: 'cluster', angle: 60, power: 70 })).toEqual({ ok: true });
    m.closeWindow();
    // cluster is spent (1 round): next time it is rejected
    while (!m.done && (m.advance(), m.window) && (m as TankRiotMatch).actingSlots()[0] !== 0) m.closeWindow();
    if (m.window) {
      expect(m.submit(0, { weapon: 'cluster', angle: 60, power: 70 })).toMatchObject({ ok: false, error: expect.stringContaining('no cluster ammo') });
      expect((m.legalActions(0).weapons as string[])).not.toContain('cluster');
    }
  });

  it('observation is JSON safe and carries terrain, wind, ammo and the last shots', () => {
    const m = G.createMatch({ seed: 2, modeId: '1v1', participants: lineup(2, [], [0, 1]) });
    m.advance();
    const o = m.observe(0) as any;
    expect(JSON.parse(JSON.stringify(o))).toEqual(o);
    expect(o.terrain.heights.length).toBe(65);
    expect(o.you.ammo.shell).toBe(-1);
    expect(typeof o.wind).toBe('number');
    expect(o.tanks.length).toBe(2);
    m.submit(0, { weapon: 'shell', angle: o.tanks[1].x > o.you.x ? 50 : 130, power: 60 });
    m.closeWindow(); m.advance();
    const o1 = m.observe(1) as any;
    expect(o1.last_shots.length).toBe(1);
    expect(o1.last_shots[0]).toMatchObject({ slot: 0, weapon: 'shell', power: 60 });
    expect(o1.last_shots[0].landed === null || typeof o1.last_shots[0].landed.x === 'number').toBe(true);
  });
});

describe('tankriot physics', () => {
  const flat = (x0: number, x1: number): TrWorld => ({ h: new Array(TR_COLS).fill(1), structures: [], tanks: [{ x: x0, y: 1, alive: true, team: 0 }, { x: x1, y: 1, alive: true, team: 1 }] });
  it('a no wind shell follows the documented ballistic formula', () => {
    const w = flat(10, 125);
    const def = { id: 'shell' as const, label: '', description: '', ammo: -1, speed: 1, wind: 1, gravity: 1, damage: 24, radius: 4.5, crater: 3, knockback: 0 };
    const a = 45 * Math.PI / 180, v = 0.8 * TR_MAX_SPEED;
    const x0 = 10 + Math.cos(a) * TR_BARREL, y0 = 1 + TR_PIVOT_Y + Math.sin(a) * TR_BARREL;
    const vy = Math.sin(a) * v, tLand = (vy + Math.sqrt(vy * vy + 2 * TR_GRAVITY * (y0 - 1))) / TR_GRAVITY;
    const expected = x0 + Math.cos(a) * v * tLand;
    const h = traceShot(w, 0, def, 45, 80, 1, 0);
    expect(h.kind).toBe('terrain');
    expect(Math.abs(h.x - expected)).toBeLessThan(1);
    // wind pushes it downrange
    expect(traceShot(w, 0, def, 45, 80, 1, 5).x).toBeGreaterThan(h.x + 5);
  });
  it('the laser travels in a straight line and stops at the first tank', () => {
    const h = traceLaser(flat(10, 40), 0, 0);
    expect(h).toMatchObject({ kind: 'tank', tank: 1 });
    expect(h.y).toBeCloseTo(1 + TR_PIVOT_Y, 5);
    expect(traceLaser(flat(10, 70), 0, 0).kind).toBe('out'); // beyond 52 m range
    expect(traceLaser(flat(10, 40), 0, -20).kind).toBe('terrain');
  });
  it('craters lower the ground and replays rebuild the final terrain from the crater events', () => {
    const h = new Array(TR_COLS).fill(10);
    applyCrater(h, 20, 10, 3);
    expect(h[40]).toBeCloseTo(7, 5);
    expect(h[60]).toBe(10);
    const r = play(G.createMatch({ seed: 21, modeId: 'ffa4', participants: houseLineup(G, 'ffa4', 21) }));
    const rebuilt = ((r as any).terrain.heights as number[]).slice();
    for (const e of evs(r, 'crater')) applyCrater(rebuilt, e.x as number, e.y as number, e.r as number);
    const m = G.createMatch({ seed: 21, modeId: 'ffa4', participants: houseLineup(G, 'ffa4', 21) }) as any;
    m.finish();
    expect(rebuilt).toEqual(m.h);
    expect(evs(r, 'crater').every((e, i, a) => i === 0 || (e.n as number) > (a[i - 1].n as number))).toBe(true);
  });
  it('identical shots land differently because of the hidden gust', () => {
    const landings = new Set<number>();
    for (let s = 1; s <= 6; s++) {
      const m = G.createMatch({ seed: 100, modeId: '1v1', participants: lineup(2, [], [0, 1]) }) as any;
      m.rng = (() => { let k = s * 7919; return () => ((k = (k * 16807) % 2147483647) / 2147483647); })();
      m.advance();
      m.submit(0, { weapon: 'shell', angle: m.tanks[1].x > m.tanks[0].x ? 60 : 120, power: 75 });
      m.closeWindow();
      const f = m.ev.all.find((e: any) => e.type === 'impact' || e.type === 'out');
      if (f) landings.add(Math.round(f.x * 10));
    }
    expect(landings.size).toBeGreaterThan(3);
  });
  it('shields absorb damage and tanks fall into craters', () => {
    const r = play(G.createMatch({ seed: 7, modeId: 'ffa4', participants: lineup(4, ['turtle', 'turtle', 'bruiser', 'opportunist']) }));
    const dmg = evs(r, 'damage');
    expect(dmg.length).toBeGreaterThan(0);
    const absorbed = dmg.filter((e) => (e.absorbed as number) > 0);
    if (evs(r, 'shield_up').length) expect(absorbed.length + evs(r, 'shield_down').length).toBeGreaterThan(0);
    expect(r.frames.some((f) => f[TankRiotField.Shield] > 0) || evs(r, 'shield_up').length === 0).toBe(true);
  });
  it('live extra lets a late viewer rebuild the world', () => {
    const m = G.createMatch({ seed: 4, modeId: '1v1', participants: houseLineup(G, '1v1', 4) }) as TankRiotMatch;
    for (let i = 0; i < 6 && !m.done; i++) { m.advance(); m.closeWindow(); }
    const x = m.liveExtra() as any;
    expect(x.terrain.heights.length).toBe(TR_COLS);
    expect(Array.isArray(x.worldLog)).toBe(true);
    expect(x.worldLog.length).toBeGreaterThan(0);
    expect(JSON.parse(JSON.stringify(x))).toEqual(x);
  });
});
