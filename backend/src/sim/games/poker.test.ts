import { describe, expect, it } from 'vitest';
import { GAMES } from './index';
import { PokerMatch, pokerEvalBest, pokerEvalScore, pokerParseCard, pokerCardId, pokerEquity, preflopStrength } from './poker';
import { POKER_FRAME_STRIDE, POKER_GLOBAL_FIELDS, PokerField } from './poker/types';
import { houseLineup, play } from './test-helpers';
import { mulberry32 } from '../rng';
import type { GameMatch, Participant } from './types';

const G = GAMES.poker;
const C = (s: string) => s.split(' ').map((x) => { const c = pokerParseCard(x); if (c < 0) throw new Error(x); return c; });
const score = (s: string) => pokerEvalScore(C(s));
const label = (s: string) => pokerEvalBest(C(s)).label;

function lineup(n: number, presets: string[] = [], ext: number[] = []): Participant[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(), strategy: G.defaultStrategy(presets[i] ?? 'balanced'),
  }));
}
const act = (m: GameMatch, slot: number, a: unknown) => { const r = m.submit(slot, a); if (!r.ok) throw new Error(r.error); m.closeWindow(); m.advance(); };
const actor = (m: GameMatch) => (m as PokerMatch).actingSlots()[0];

describe('poker hand evaluator', () => {
  it('parses and prints cards', () => {
    expect(pokerCardId(pokerParseCard('As'))).toBe('As');
    expect(pokerCardId(pokerParseCard('td'))).toBe('Td');
    expect(pokerParseCard('Xx')).toBe(-1);
    expect(new Set(Array.from({ length: 52 }, (_, i) => pokerCardId(i))).size).toBe(52);
  });
  it('ranks every category in order', () => {
    const hands = [
      '2c 5d 9h Js Kd 3c 7s', // high card
      '2c 2d 9h Js Kd 3c 7s', // pair
      '2c 2d 9h 9s Kd 3c 7s', // two pair
      '2c 2d 2h 9s Kd 3c 7s', // trips
      '5c 6d 7h 8s 9d 2c 2s', // straight
      '2h 5h 9h Jh Kh 3c 7s', // flush
      '2c 2d 2h 9s 9d 3c 7s', // full house
      '2c 2d 2h 2s Kd 3c 7s', // quads
      '5h 6h 7h 8h 9h 2c 2s', // straight flush
    ].map(score);
    for (let i = 1; i < hands.length; i++) expect(hands[i]).toBeGreaterThan(hands[i - 1]);
  });
  it('handles the wheel, broadway, and wheel straight flush', () => {
    expect(label('Ah 2c 3d 4s 5h Kd Kc')).toBe('Straight, Five high');
    expect(score('Ah 2c 3d 4s 5h 9d Jc')).toBeLessThan(score('2h 3c 4d 5s 6h 9d Jc'));
    expect(label('Ah Kc Qd Js Th 2d 3c')).toBe('Straight, Ace high');
    expect(label('Ah 2h 3h 4h 5h Kd Kc')).toBe('Straight flush, Five high');
    expect(label('Ah Kh Qh Jh Th 2d 3c')).toBe('Royal flush');
  });
  it('compares kickers correctly', () => {
    expect(score('Ah Ad Kc 7s 4d 3c 2h')).toBeGreaterThan(score('Ah Ad Qc Js 9d 3c 2h'));
    expect(score('Kh Kd 7c 7s Ad 3c 2h')).toBeGreaterThan(score('Kh Kd 7c 7s Qd 3c 2h'));
    // two pair: the 7th card kicker plays, third pair ignored
    expect(score('Kh Kd 7c 7s 5d 5c Ah')).toBe(score('Kh Kd 7c 7s 2d 3c Ah'));
    // full house: trips rank first, then the pair; two trips make a full house
    expect(label('9h 9d 9c 4s 4d 4c 2h')).toBe('Full house, Nines full of Fours');
    expect(score('Th Td Tc 2s 2d Ac Kh')).toBeGreaterThan(score('9h 9d 9c As Ad Kc Qh'));
    // flush beats straight; higher flush cards win; board plays splits
    expect(score('2h 5h 9h Jh Kh 3c 4s')).toBeGreaterThan(score('9c Tc Jd Qs Kd 2c 3s'));
    expect(score('Ah 3h 9h Jh Kh 2c 4s')).toBeGreaterThan(score('Qh Jh 9h 8h 7h 2c 4s'));
    expect(score('2c 3d Ah Kh Qh Jh Th')).toBe(score('4c 5d Ah Kh Qh Jh Th'));
    expect(score('Ac Ad Ah As Kd Qc Jh')).toBeGreaterThan(score('Kc Kd Kh Ks Ad Qc Jh'));
  });
  it('fast scorer agrees with the 21 subset enumeration on random hands', () => {
    const rng = mulberry32(77);
    for (let k = 0; k < 3000; k++) {
      const deck = Array.from({ length: 52 }, (_, i) => i);
      for (let i = 51; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
      const h = deck.slice(0, 7);
      const best = pokerEvalBest(h);
      expect(pokerEvalScore(h)).toBe(best.score);
      expect(pokerEvalScore(best.best)).toBe(best.score);
    }
  });
  it('equity and preflop strength are sensible', () => {
    expect(preflopStrength(pokerParseCard('As'), pokerParseCard('Ad'))).toBeGreaterThan(preflopStrength(pokerParseCard('7s'), pokerParseCard('2d')));
    const e = pokerEquity(C('As Ad'), C('Ks 7d 2c'), 1, 600, mulberry32(3));
    expect(e).toBeGreaterThan(0.8);
    expect(pokerEquity(C('7s 2d'), C('Ks Kd Ac'), 1, 600, mulberry32(3))).toBeLessThan(0.3);
  });
});

describe('poker side pots', () => {
  it('splits main and side pots by contribution', () => {
    // A all in 100, B all in 300, C and D 500 each (D folded after putting in 500)
    const pots = PokerMatch.sidePots([100, 300, 500, 500], [true, true, true, false]);
    expect(pots).toEqual([
      { amount: 400, eligible: [0, 1, 2] },
      { amount: 600, eligible: [1, 2] },
      { amount: 400, eligible: [2] },
    ]);
    expect(pots.reduce((a, p) => a + p.amount, 0)).toBe(1400);
  });
  it('folded chips above every live level stay in the last pot', () => {
    expect(PokerMatch.sidePots([50, 200, 20], [true, false, true])).toEqual([{ amount: 60, eligible: [0, 2] }, { amount: 210, eligible: [0] }]);
  });
  it('awards side pots at showdown and conserves chips', () => {
    const m = new PokerMatch({ seed: 1, modeId: 'ffa6', participants: lineup(3, [], [0, 1, 2]) });
    const a = m as any;
    // rig: stacks 100 / 300 / 1000, button 0, deck so slot 0 has the nuts, slot 1 second, slot 2 worst
    a.chips = [100, 300, 1000];
    a.button = -1; a.hand = 0; a.level = -1; a.ev.drain(); a.frames.drain();
    a.chips = [100, 300, 1000];
    // deterministic deck: start hand then overwrite holes + remaining deck
    a.startHand();
    // slots: button 0 → sb 1, bb 2. hole order sb first.
    a.hole[0] = C('Ah As'); a.hole[1] = C('Kh Ks'); a.hole[2] = C('7c 2d');
    a.deck = [...a.deck.slice(0, a.deckPos), ...C('Ad 9c 4s 3h 8d')];
    m.advance();
    // slot 0 (first to act, left of bb) shoves 100, slot 1 shoves 300, slot 2 calls
    act(m, actor(m), { action: 'all_in' });
    act(m, actor(m), { action: 'all_in' });
    act(m, actor(m), { action: 'call' });
    while (!m.done && !m.window) m.advance();
    const evs = m.drainEvents();
    const potEv = evs.filter((e) => e.type === 'pot');
    expect(potEv.map((e) => [e.amount, e.winners])).toEqual([[300, [0]], [400, [1]]]);
    const tot = (i: number) => a.chips[i] + a.bet[i]; // the next hand already posted its blinds
    expect(tot(0)).toBe(300);
    expect(tot(1)).toBe(400);
    expect(tot(0) + tot(1) + tot(2)).toBe(1400);
    const sd = evs.filter((e) => e.type === 'showdown');
    expect(sd.length).toBeGreaterThan(0);
  });
});

describe('poker betting rules', () => {
  function hu(stacks = [1000, 1000]) {
    const m = new PokerMatch({ seed: 2, modeId: '1v1', participants: lineup(2, [], [0, 1]) });
    const a = m as any;
    a.chips[0] += 0; m.advance();
    if (stacks[0] !== 1000 || stacks[1] !== 1000) { a.chips = [stacks[0] - a.bet[0], stacks[1] - a.bet[1]]; }
    return { m, a };
  }
  it('heads up: the button posts the small blind and acts first preflop; slot 0 has the first window', () => {
    const { m, a } = hu();
    expect(a.button).toBe(0);
    expect(actor(m)).toBe(0);
    expect(a.bet).toEqual([10, 20]);
    const legal = m.legalActions(0);
    expect(legal.to_call).toBe(10);
    expect(legal.min_raise_to).toBe(40);
    expect(legal.max_raise_to).toBe(1000);
    expect(m.legalActions(1).your_turn).toBe(false);
    expect(m.submit(1, { action: 'call' }).ok).toBe(false);
  });
  it('validates actions strictly', () => {
    const { m } = hu();
    expect(m.submit(0, { action: 'check' })).toMatchObject({ ok: false, error: expect.stringContaining('cannot check') });
    expect(m.submit(0, { action: 'raise', amount: 30 })).toMatchObject({ ok: false, error: expect.stringContaining('min_raise_to') });
    expect(m.submit(0, { action: 'raise', amount: 5000 })).toMatchObject({ ok: false, error: expect.stringContaining('max_raise_to') });
    expect(m.submit(0, { action: 'raise' })).toMatchObject({ ok: false });
    expect(m.submit(0, { action: 'raise', amount: 40.5 })).toMatchObject({ ok: false });
    expect(m.submit(0, { action: 'call', amount: 10 })).toMatchObject({ ok: false });
    expect(m.submit(0, { action: 'dance' })).toMatchObject({ ok: false });
    expect(m.submit(0, { action: 'call', x: 1 })).toMatchObject({ ok: false });
    expect(m.submit(0, {})).toMatchObject({ ok: false });
    expect(m.submit(0, { action: 'raise', amount: 40 })).toEqual({ ok: true });
    expect(m.submit(0, { action: 'bet', amount: 60 })).toEqual({ ok: true });
    expect(m.submit(0, 'call')).toEqual({ ok: true });
    expect(m.submit(0, { action: 'all_in' })).toEqual({ ok: true });
    expect(m.submit(0, { action: 'fold' })).toEqual({ ok: true });
  });
  it('the big blind gets its option and the min raise tracks the last raise size', () => {
    const { m, a } = hu();
    act(m, 0, { action: 'call' });
    expect(actor(m)).toBe(1);
    expect(m.legalActions(1).actions).toContain('check');
    act(m, 1, { action: 'raise', amount: 80 }); // raise by 60
    expect(m.legalActions(0).min_raise_to).toBe(140);
    act(m, 0, { action: 'raise', amount: 200 }); // re-raise by 120
    expect(m.legalActions(1).min_raise_to).toBe(320);
    act(m, 1, { action: 'call' });
    expect(a.street).toBe(1);
    expect(a.board.length).toBe(3);
    // postflop heads up: the big blind (non button) acts first
    expect(actor(m)).toBe(1);
    expect(m.legalActions(1).min_raise_to).toBe(20);
  });
  it('a short all in does not reopen the betting for a player who already acted', () => {
    const m = new PokerMatch({ seed: 4, modeId: 'ffa6', participants: lineup(3, [], [0, 1, 2]) });
    const a = m as any;
    m.advance();
    // button 0, sb 1, bb 2; first to act preflop is slot 0
    expect(actor(m)).toBe(0);
    a.chips[1] = 90; // sb has 90 behind (100 total with the blind)
    act(m, 0, { action: 'raise', amount: 80 }); // raise of 60
    act(m, 1, { action: 'all_in' }); // to 100: only +20, a short raise
    act(m, 2, { action: 'call' }); // bb calls 100 (had not acted: may also raise)
    // back to slot 0: may call or fold only
    expect(actor(m)).toBe(0);
    const legal = m.legalActions(0);
    expect(legal.actions).not.toContain('raise');
    expect(m.submit(0, { action: 'raise', amount: 300 }).ok).toBe(false);
    expect(m.submit(0, { action: 'call' }).ok).toBe(true);
  });
  it('fold wins the pot without a showdown and reveals nothing', () => {
    const { m, a } = hu();
    act(m, 0, { action: 'raise', amount: 60 });
    act(m, 1, { action: 'fold' });
    const evs = m.drainEvents();
    expect(evs.find((e) => e.type === 'pot')).toMatchObject({ amount: 80, winners: [0] });
    expect(evs.some((e) => e.type === 'showdown' && (e.hands as any[]).length > 0 && evs.indexOf(e) > 0)).toBe(false);
    expect(a.chips[0] + a.chips[1] + a.bet[0] + a.bet[1]).toBe(2000);
  });
  it('timeouts: external agents check when free, else fold', () => {
    const { m } = hu();
    m.closeWindow(); // slot 0 facing 10 → fold
    const evs = m.drainEvents();
    expect(evs.find((e) => e.type === 'action')).toMatchObject({ player: 0, action: 'fold' });
    m.advance();
    // next hand: slot 1 is the button; it misses → fold; then later check spots
    const r = play(G.createMatch({ seed: 6, modeId: '1v1', participants: lineup(2, [], [0, 1]) }));
    for (const w of r.windows) expect(['check', 'fold']).toContain((Object.values(w.actions)[0] as any).action);
  });
});

describe('poker hidden information', () => {
  it('observe(slot) shows only own hole cards', () => {
    const m = G.createMatch({ seed: 11, modeId: 'ffa6', participants: houseLineup(G, 'ffa6', 11) }) as PokerMatch;
    m.advance();
    const a = m as any;
    for (let s = 0; s < 6; s++) {
      const o = m.observe(s);
      expect((o.you as any).hole).toEqual(a.hole[s].map(pokerCardId));
      const txt = JSON.stringify(o);
      for (let q = 0; q < 6; q++) if (q !== s) for (const c of a.hole[q]) expect(txt).not.toContain(`"${pokerCardId(c)}"`);
    }
  });
  it('frames and events never carry hole cards before that hand is shown', () => {
    for (const mode of ['1v1', 'ffa6']) for (let seed = 1; seed <= 6; seed++) {
      const r = play(G.createMatch({ seed, modeId: mode, participants: houseLineup(G, mode, seed) }));
      const holes = (r as any).hands as { hand: number; holes: (string[] | null)[] }[];
      const n = r.participants.length;
      // time each hand's cards were revealed (showdown event), per slot
      const shownAt = new Map<string, number>();
      let hand = 0;
      for (const e of r.events) {
        if (e.type === 'hand_start') hand = e.hand as number;
        if (e.type === 'showdown') for (const h of e.hands as any[]) if (!shownAt.has(`${hand}:${h.player}`)) shownAt.set(`${hand}:${h.player}`, e.t);
        // no event before a showdown mentions a hidden hole card
        if (e.type !== 'showdown' && hand > 0) {
          const txt = JSON.stringify(e);
          for (let s = 0; s < n; s++) for (const c of holes[hand - 1].holes[s] ?? []) {
            if (e.type === 'street' || e.type === 'pot') continue; // board cards can coincide only with board ids (never hole ids)
            expect(txt).not.toContain(`"${c}"`);
          }
        }
      }
      // frames: card fields are -1 until the reveal
      const G0 = n * POKER_FRAME_STRIDE;
      r.frames.forEach((f, i) => {
        expect(f.length).toBe(G0 + POKER_GLOBAL_FIELDS);
        const t = i / r.hz, h = f[G0];
        for (let s = 0; s < n; s++) {
          const c1 = f[s * POKER_FRAME_STRIDE + PokerField.Card1];
          if (c1 >= 0) {
            const at = shownAt.get(`${h}:${s}`);
            expect(at).toBeDefined();
            expect(t + 1e-6).toBeGreaterThanOrEqual(at!);
          }
        }
      });
    }
  });
});

describe('poker matches', () => {
  it('every mode completes deterministically with conserved chips', () => {
    for (const mode of G.modes) for (let s = 1; s <= 8; s++) {
      const ps = houseLineup(G, mode.id, s);
      const a = play(G.createMatch({ seed: s, modeId: mode.id, participants: ps }));
      const b = play(G.createMatch({ seed: s, modeId: mode.id, participants: ps }));
      expect(a.result.checksum).toBe(b.result.checksum);
      expect(a.frames.every((f) => f.every(Number.isFinite))).toBe(true);
      const chips = a.result.stats.map((x) => x.chips as number);
      expect(chips.reduce((x, y) => x + y, 0)).toBe(ps.length * 1000);
      expect(new Set(a.result.placements).has(1)).toBe(true);
    }
  });
  it('strategies differ', () => {
    const sums = new Set<string>();
    for (const p of ['balanced', 'tight_aggressive', 'loose_aggressive', 'calling_station', 'rock']) sums.add(play(G.createMatch({ seed: 9, modeId: '1v1', participants: lineup(2, [p, 'balanced']) })).result.checksum);
    expect(sums.size).toBeGreaterThanOrEqual(4);
    const vpip = (p: string) => { let v = 0; for (let s = 1; s <= 10; s++) v += play(G.createMatch({ seed: s, modeId: 'ffa6', participants: lineup(6, [p, 'balanced', 'balanced', 'balanced', 'balanced', 'balanced']) })).result.stats[0].vpip as number; return v; };
    expect(vpip('loose_aggressive')).toBeGreaterThan(vpip('rock'));
  });
});
