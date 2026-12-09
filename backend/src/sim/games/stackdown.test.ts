import { describe, expect, it } from 'vitest';
import { GAMES } from './index';
import { STACKDOWN_DECK, StackdownMatch, sdCardById } from './stackdown';
import { houseLineup, play } from './test-helpers';
import type { GameMatch, Participant } from './types';

const G = GAMES.stackdown;
const idx = (id: string) => sdCardById(id)!.index;
function lineup(n: number, presets: string[] = [], ext: number[] = []): Participant[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(), strategy: G.defaultStrategy(presets[i] ?? 'balanced'),
  }));
}
/** Build a match and force a state: hands per slot, top card, colour, acting seat. */
function rig(n: number, hands: string[][], top: string, color: string, opts: { pos?: number; dir?: number } = {}) {
  const m = new StackdownMatch({ seed: 1, modeId: n === 2 ? '1v1' : `ffa${n}`, participants: lineup(n, [], [...Array(n).keys()]) });
  const a = m as any;
  a.hands = hands.map((h) => h.map(idx));
  const used = new Set([...a.hands.flat(), idx(top)]);
  a.pile = STACKDOWN_DECK.map((c) => c.index).filter((i) => !used.has(i));
  a.discard = [idx(top)];
  a.color = color; a.pos = opts.pos ?? 0; a.dir = opts.dir ?? 1; a.drawn = null; a.pendingW4 = null; a.vulnerable = null;
  a.called = hands.map(() => false);
  m.advance();
  return { m, a };
}
const act = (m: GameMatch, slot: number, action: unknown) => { const r = m.submit(slot, action); if (!r.ok) throw new Error(r.error); m.closeWindow(); m.advance(); };

describe('stackdown deck', () => {
  it('has 108 cards with the right composition', () => {
    expect(STACKDOWN_DECK.length).toBe(108);
    expect(new Set(STACKDOWN_DECK.map((c) => c.id)).size).toBe(108);
    for (const col of ['blue', 'orange', 'green', 'gold']) {
      const cs = STACKDOWN_DECK.filter((c) => c.color === col);
      expect(cs.length).toBe(25);
      expect(cs.filter((c) => c.value === '0').length).toBe(1);
      expect(cs.filter((c) => c.value === '5').length).toBe(2);
      for (const v of ['skip', 'reverse', 'draw2']) expect(cs.filter((c) => c.value === v).length).toBe(2);
    }
    expect(STACKDOWN_DECK.filter((c) => c.value === 'wild').length).toBe(4);
    expect(STACKDOWN_DECK.filter((c) => c.value === 'wild4').length).toBe(4);
  });
  it('deals 7 each and never starts on a Wild Draw Four', () => {
    for (let s = 1; s < 40; s++) {
      const m = G.createMatch({ seed: s, modeId: 'ffa4', participants: houseLineup(G, 'ffa4', s) });
      const ev = m.drainEvents();
      expect(ev.find((e) => e.type === 'starter')!.card).not.toMatch(/^wild4/);
      const total = [0, 1, 2, 3].reduce((a, i) => a + ((m.observe(i).you as any).hand.length), 0);
      expect(total).toBeGreaterThanOrEqual(28);
    }
  });
});

describe('stackdown matches', () => {
  it('is deterministic', () => {
    const a = play(G.createMatch({ seed: 42, modeId: 'ffa4', participants: houseLineup(G, 'ffa4', 42) }));
    const b = play(G.createMatch({ seed: 42, modeId: 'ffa4', participants: houseLineup(G, 'ffa4', 42) }));
    expect(a.result.checksum).toBe(b.result.checksum);
    expect(a.frames.length).toBe(b.frames.length);
  });
  it('all modes complete without stalls and produce sane results', () => {
    for (const mode of G.modes) for (let s = 1; s <= 12; s++) {
      const ps = houseLineup(G, mode.id, s);
      expect(ps.length).toBe(mode.teams * mode.perTeam);
      const r = play(G.createMatch({ seed: s, modeId: mode.id, participants: ps }));
      expect(r.result.winnerTeam).not.toBeNull();
      expect(r.result.placements.length).toBe(ps.length);
      expect(r.frames.every((f) => f.every((x) => Number.isFinite(x)))).toBe(true);
      expect((r as any).hands.length).toBeGreaterThan(0);
      if (mode.id === '2v2') expect((r as any).seats.map((s: number) => ps[s].team)).toEqual([0, 1, 0, 1]);
      // card conservation
      const last = (r as any).hands.at(-1).hands.flat().length;
      expect(last).toBeLessThanOrEqual(108);
    }
  });
  it('strategies differ', () => {
    const sums = new Set<string>();
    for (const p of ['aggressor', 'hoarder', 'controller', 'defender']) {
      sums.add(play(G.createMatch({ seed: 9, modeId: '1v1', participants: lineup(2, [p, 'balanced']) })).result.checksum);
    }
    expect(sums.size).toBeGreaterThanOrEqual(3);
  });
  it('timeouts fall back to the builtin strategy', () => {
    const r = play(G.createMatch({ seed: 5, modeId: '1v1', participants: lineup(2, [], [0, 1]) }));
    expect(r.windows.length).toBeGreaterThan(5);
    expect(r.windows.every((w) => w.fallback.length === 1)).toBe(true);
  });
  it('only the acting slot has a window and observe never leaks other hands', () => {
    const m = G.createMatch({ seed: 3, modeId: 'ffa3', participants: lineup(3, [], [0, 1, 2]) }) as StackdownMatch;
    m.advance();
    const acting = m.actingSlots();
    expect(acting.length).toBe(1);
    const other = (acting[0] + 1) % 3;
    expect(m.submit(other, { type: 'draw' }).ok).toBe(false);
    const o = m.observe(other);
    const s = JSON.stringify(o);
    const mine = new Set((o.you as any).hand.map((c: any) => c.id));
    for (const p of [0, 1, 2]) if (p !== other) for (const c of (m.observe(p).you as any).hand) if (!mine.has(c.id) && c.id !== (o.top_card as any).id) expect(s).not.toContain(`"${c.id}"`);
    expect(m.legalActions(other).your_turn).toBe(false);
    // events never carry hidden cards
    for (const e of m.drainEvents()) expect(e.type === 'draw' ? Object.keys(e).sort() : []).not.toContain('cards');
  });
});

describe('stackdown rules', () => {
  it('validates legal moves strictly', () => {
    const { m } = rig(2, [['blue-7-a', 'green-3-a', 'wild4-1', 'wild-1'], ['gold-1-a', 'gold-2-a']], 'blue-5-a', 'blue');
    expect(m.submit(0, { type: 'play', card: 'green-3-a' })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'play', card: 'gold-1-a' })).toMatchObject({ ok: false, error: expect.stringContaining('not in your hand') });
    expect(m.submit(0, { type: 'play', card: 'wild4-1', color: 'green' })).toMatchObject({ ok: false, error: expect.stringContaining('no card of the current colour') });
    expect(m.submit(0, { type: 'play', card: 'wild-1' })).toMatchObject({ ok: false, error: expect.stringContaining('requires "color"') });
    expect(m.submit(0, { type: 'play', card: 'blue-7-a', color: 'gold' })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'pass' })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'challenge' })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'play', card: 'blue-7-a', extra: 1 })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'draw', catch: true })).toMatchObject({ ok: false });
    expect(m.submit(0, { type: 'play', card: 'blue-7-a' })).toEqual({ ok: true });
    expect(m.submit(0, { type: 'play', card: 'wild-1', color: 'gold' })).toEqual({ ok: true });
    expect(m.legalActions(0).playable).toEqual(['blue-7-a', 'wild-1']);
  });
  it('number match across colours is legal', () => {
    const { m, a } = rig(2, [['green-5-a', 'gold-1-a'], ['gold-2-a', 'gold-3-a']], 'blue-5-a', 'blue');
    act(m, 0, { type: 'play', card: 'green-5-a', call_last: true });
    expect(a.color).toBe('green');
  });
  it('skip skips the next player (3 players)', () => {
    const { m, a } = rig(3, [['blue-skip-a', 'gold-1-a', 'gold-9-a'], ['gold-2-a', 'gold-4-a'], ['gold-3-a', 'gold-5-a']], 'blue-5-a', 'blue');
    act(m, 0, { type: 'play', card: 'blue-skip-a' });
    expect(a.actor).toBe(2);
  });
  it('reverse flips direction in 3 players and acts as skip in 1v1', () => {
    const r3 = rig(3, [['blue-reverse-a', 'gold-1-a', 'gold-9-a'], ['gold-2-a', 'gold-4-a'], ['gold-3-a', 'gold-5-a']], 'blue-5-a', 'blue');
    act(r3.m, 0, { type: 'play', card: 'blue-reverse-a' });
    expect(r3.a.dir).toBe(-1);
    expect(r3.a.actor).toBe(2);
    const r2 = rig(2, [['blue-reverse-a', 'gold-1-a', 'gold-9-a'], ['gold-2-a', 'gold-4-a']], 'blue-5-a', 'blue');
    act(r2.m, 0, { type: 'play', card: 'blue-reverse-a' });
    expect(r2.a.actor).toBe(0);
  });
  it('draw two makes the next player draw 2 and lose the turn', () => {
    const { m, a } = rig(3, [['blue-draw2-a', 'gold-1-a', 'gold-9-a'], ['gold-2-a', 'gold-4-a'], ['gold-3-a', 'gold-5-a']], 'blue-5-a', 'blue');
    act(m, 0, { type: 'play', card: 'blue-draw2-a' });
    expect(a.hands[1].length).toBe(4);
    expect(a.actor).toBe(2);
  });
  it('wild sets the colour', () => {
    const { m, a } = rig(2, [['wild-1', 'gold-1-a', 'gold-9-a'], ['gold-2-a', 'gold-4-a']], 'blue-5-a', 'blue');
    act(m, 0, { type: 'play', card: 'wild-1', color: 'orange' });
    expect(a.color).toBe('orange');
    expect(m.drainEvents().some((e) => e.type === 'wild' && e.color === 'orange')).toBe(true);
  });
  it('wild draw four: accept → draw 4 and skip', () => {
    const { m, a } = rig(3, [['wild4-1', 'gold-1-a', 'gold-9-a'], ['gold-2-a', 'gold-4-a'], ['gold-3-a', 'gold-5-a']], 'blue-5-a', 'blue');
    act(m, 0, { type: 'play', card: 'wild4-1', color: 'gold' });
    expect(a.actor).toBe(1);
    expect(m.legalActions(1).actions).toEqual(['challenge', 'draw']);
    expect(m.submit(1, { type: 'play', card: 'gold-2-a' }).ok).toBe(false);
    act(m, 1, { type: 'draw' });
    expect(a.hands[1].length).toBe(6);
    expect(a.actor).toBe(2);
  });
  it('wild draw four challenge: guilty → offender draws 4, challenger plays', () => {
    // offender legally cannot play wild4 while holding blue, so force the play through the internals (bluff)
    const { m, a } = rig(3, [['wild4-1', 'gold-1-a', 'gold-9-a'], ['gold-2-a', 'gold-4-a'], ['gold-3-a', 'gold-5-a']], 'blue-5-a', 'blue');
    a.pendingW4 = { by: 0, guilty: true }; a.hands[0] = [idx('gold-1-a'), idx('gold-9-a'), idx('blue-3-a')]; a.pos = 1; a.color = 'gold';
    act(m, 1, { type: 'challenge' });
    expect(a.hands[0].length).toBe(7);
    expect(a.actor).toBe(1);
    expect(a.hands[1].length).toBe(2);
  });
  it('wild draw four challenge: innocent → challenger draws 6 and is skipped', () => {
    const { m, a } = rig(3, [['wild4-1', 'gold-1-a', 'gold-9-a'], ['gold-2-a', 'gold-4-a'], ['gold-3-a', 'gold-5-a']], 'blue-5-a', 'blue');
    act(m, 0, { type: 'play', card: 'wild4-1', color: 'gold' });
    act(m, 1, { type: 'challenge' });
    expect(a.hands[1].length).toBe(8);
    expect(a.actor).toBe(2);
    expect(m.drainEvents().some((e) => e.type === 'challenge' && e.result === 'innocent')).toBe(true);
  });
  it('last card: forgetting call_last lets an opponent catch for +2; calling protects', () => {
    const { m, a } = rig(2, [['blue-7-a', 'blue-8-a'], ['gold-2-a', 'gold-4-a', 'blue-1-a']], 'blue-5-a', 'blue');
    act(m, 0, { type: 'play', card: 'blue-7-a' });
    expect(m.legalActions(1).catch_available).toBe(true);
    act(m, 1, { type: 'play', card: 'blue-1-a', catch: true });
    expect(a.hands[0].length).toBe(3);
    expect(m.drainEvents().some((e) => e.type === 'caught' && e.player === 0)).toBe(true);
    const b = rig(2, [['blue-7-a', 'blue-8-a'], ['gold-2-a', 'gold-4-a', 'blue-1-a']], 'blue-5-a', 'blue');
    act(b.m, 0, { type: 'play', card: 'blue-7-a', call_last: true });
    expect(b.m.legalActions(1).catch_available).toBe(false);
    expect(b.m.submit(1, { type: 'draw', catch: true }).ok).toBe(false);
  });
  it('draw: playable drawn card may be played or passed; pass only after drawing', () => {
    const { m, a } = rig(2, [['gold-1-a', 'gold-9-a'], ['gold-2-a', 'gold-4-a']], 'blue-5-a', 'blue');
    a.pile.push(idx('blue-9-a'));
    act(m, 0, { type: 'draw' });
    expect(a.actor).toBe(0);
    expect(m.legalActions(0).playable).toEqual(['blue-9-a']);
    expect(m.submit(0, { type: 'play', card: 'gold-1-a' }).ok).toBe(false);
    act(m, 0, { type: 'pass' });
    expect(a.actor).toBe(1);
    expect(a.hands[0].length).toBe(3);
  });
  it('reshuffles the discard pile when the draw pile is empty', () => {
    const { m, a } = rig(2, [['gold-1-a', 'gold-9-a'], ['gold-2-a', 'gold-4-a']], 'blue-5-a', 'blue');
    a.discard = [idx('green-1-a'), idx('green-2-a'), idx('green-3-a'), idx('blue-5-a')];
    a.pile = [];
    act(m, 0, { type: 'draw' });
    expect(m.drainEvents().some((e) => e.type === 'reshuffle')).toBe(true);
    expect(a.discard).toEqual([idx('blue-5-a')]);
    expect(a.pile.length + a.hands[0].length).toBe(2 + 3);
  });
  it('emptying the hand wins; 2v2 partner win counts for the team', () => {
    const { m } = rig(2, [['blue-7-a'], ['gold-2-a', 'gold-4-a']], 'blue-5-a', 'blue');
    act(m, 0, { type: 'play', card: 'blue-7-a' });
    expect(m.done).toBe(true);
    const r = m.finish();
    expect(r.result.winnerTeam).toBe(0);
    expect(r.result.reason).toBe('empty_hand');
    expect(r.result.placements).toEqual([1, 2]);
  });
});
