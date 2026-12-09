import { describe, expect, it } from 'vitest';
import { GAMES } from './index';
import { ChessMatch, ChessPosition, resolveChessMove } from './chess';
import { houseLineup, play } from './test-helpers';
import type { GameMatch, Participant } from './types';

const G = GAMES.chess;
function lineup(presets: string[] = [], ext: number[] = []): Participant[] {
  return [0, 1].map((i) => ({
    id: `p${i}`, name: `P${i}`, ownerName: 'o', team: i, kind: ext.includes(i) ? 'external' : 'builtin',
    loadout: G.defaultLoadout(), strategy: G.defaultStrategy(presets[i] ?? 'balanced'),
  }));
}
function perft(p: InstanceType<typeof ChessPosition>, d: number): number {
  if (!d) return 1;
  let n = 0;
  for (const m of p.pseudo([])) { if (!p.tryMake(m)) continue; n += perft(p, d - 1); p.unmake(m); }
  return n;
}
/** match with both slots external, optionally starting from a FEN; returns helpers that play moves by text */
function rig(fen?: string, opts: { ply?: number } = {}) {
  const m = new ChessMatch({ seed: 2, modeId: '1v1', participants: lineup([], [0, 1]) });
  const a = m as any;
  if (fen) { a.pos = ChessPosition.fromFen(fen); a.reps = new Map([[a.pos.key(), 1]]); a.legalCache = null; }
  if (opts.ply != null) a.ply = opts.ply;
  m.advance();
  const white = m.seatList[0];
  const mover = () => (a.pos.side === 1 ? white : 1 - white);
  const go = (mv: string) => { const s = mover(); const r = m.submit(s, { move: mv }); if (!r.ok) throw new Error(r.error); m.closeWindow(); if (!m.done) m.advance(); };
  return { m, a, white, mover, go };
}

describe('chess move generation', () => {
  it('perft matches reference counts (castling, en passant, promotion, pins)', () => {
    const cases: [string, number, number][] = [
      ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 3, 8902],
      ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 2, 2039],
      ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 4, 43238],
      ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467],
      ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', 3, 62379],
    ];
    for (const [fen, d, n] of cases) {
      const p = ChessPosition.fromFen(fen);
      expect(perft(p, d)).toBe(n);
      expect(p.fen()).toBe(fen); // make/unmake restores everything
    }
  });
  it('parses UCI, SAN, castling and promotion text', () => {
    const p = ChessPosition.fromFen('r3k2r/1P6/8/8/8/2N3N1/8/R3K2R w KQkq - 0 1');
    const uci = (t: string) => { const m = resolveChessMove(p, t); return m === null ? null : p.uci(m); };
    expect(uci('O-O')).toBe('e1g1');
    expect(uci('0-0-0')).toBe('e1c1');
    expect(uci('e1g1')).toBe('e1g1');
    expect(uci('b8=Q')).toBe('b7b8q');
    expect(uci('b7b8')).toBe('b7b8q');
    expect(uci('bxa8=N+')).toBe('b7a8n');
    expect(uci('Ne2')).toBeNull(); // ambiguous: two knights can reach e2
    expect(uci('Nce2')).toBe('c3e2');
    expect(uci('Nge2')).toBe('g3e2');
    expect(uci('e2e4')).toBeNull();
    const legal = p.legal();
    const nce2 = legal.find((m) => p.uci(m) === 'c3e2')!;
    expect(p.san(nce2, legal)).toBe('Nce2');
    expect(p.san(legal.find((m) => p.uci(m) === 'b7a8q')!, legal)).toBe('bxa8=Q+');
  });
  it('en passant and castling rights', () => {
    const p = ChessPosition.fromFen('4k3/8/8/3pP3/8/8/8/R3K2R w KQ d6 0 1');
    const ep = resolveChessMove(p, 'exd6')!;
    expect(p.uci(ep)).toBe('e5d6');
    p.make(ep);
    expect(p.fen()).toBe('4k3/8/3P4/8/8/8/8/R3K2R b KQ - 0 1');
    const q = ChessPosition.fromFen('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1');
    q.make(resolveChessMove(q, 'Rb1')!);
    expect(q.fen().split(' ')[2]).toBe('K');
  });
  it('detects insufficient material', () => {
    expect(ChessPosition.fromFen('8/8/8/4k3/8/8/8/4K3 w - - 0 1').insufficient()).toBe(true);
    expect(ChessPosition.fromFen('8/8/8/4k3/8/8/8/4KN2 w - - 0 1').insufficient()).toBe(true);
    expect(ChessPosition.fromFen('8/8/8/4k3/8/8/8/4KR2 w - - 0 1').insufficient()).toBe(false);
    expect(ChessPosition.fromFen('8/8/8/4k3/2b5/8/8/4KB2 w - - 0 1').insufficient()).toBe(true); // c4 and f1 are both light squares
    expect(ChessPosition.fromFen('8/8/8/2b1k3/8/8/8/4KB2 w - - 0 1').insufficient()).toBe(false); // opposite colours
  });
});

describe('chess match rules', () => {
  it('checkmate ends the match for the mating side (fool\'s mate)', () => {
    const { m, white, go } = rig();
    for (const mv of ['f3', 'e5', 'g4', 'Qh4#']) go(mv);
    expect(m.done).toBe(true);
    const r = m.finish();
    expect(r.result.reason).toBe('checkmate');
    expect(r.result.winnerTeam).toBe(1 - white);
    expect(r.result.placements[1 - white]).toBe(1);
    const mv = r.events.filter((e) => e.type === 'move');
    expect(mv.at(-1)).toMatchObject({ san: 'Qh4#', mate: true, check: true });
    expect(r.highlights.at(-1)!.label).toMatch(/Checkmate/);
    expect((r as any).moves).toEqual(['f3', 'e5', 'g4', 'Qh4#']);
  });
  it('stalemate, threefold, fifty move rule and insufficient material draw', () => {
    const s = rig('k7/8/2Q5/8/8/8/8/7K w - - 0 1');
    s.go('Qb6');
    expect(s.m.finish().result).toMatchObject({ reason: 'stalemate', winnerTeam: null, placements: [1, 1] });
    const t = rig();
    for (const mv of ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']) t.go(mv);
    expect(t.m.finish().result.reason).toBe('threefold');
    const f = rig('4k3/8/8/8/8/8/8/R3K3 w - - 99 80');
    f.go('Ra2');
    expect(f.m.finish().result.reason).toBe('fifty_move');
    const i = rig('4k3/8/8/8/8/8/3q4/4K3 w - - 0 1');
    i.go('Kxd2');
    expect(i.m.finish().result.reason).toBe('insufficient_material');
  });
  it('move limit adjudicates on material (lead of 2+ wins, otherwise draw)', () => {
    const w = rig('4k3/8/8/8/8/8/PP6/R3K3 w - - 0 60', { ply: 119 });
    w.go('a3');
    expect(w.m.finish().result).toMatchObject({ reason: 'adjudication', winnerTeam: w.white });
    const d = rig('4k3/p7/8/8/8/8/PP6/4K3 w - - 0 60', { ply: 119 });
    d.go('a3');
    expect(d.m.finish().result).toMatchObject({ reason: 'adjudication_draw', winnerTeam: null });
  });
  it('validates actions strictly and only for the side to move', () => {
    const { m, white } = rig();
    expect(m.submit(1 - white, { move: 'e7e5' })).toMatchObject({ ok: false, error: expect.stringContaining('not your turn') });
    expect(m.submit(white, { move: 'e2e5' })).toMatchObject({ ok: false, error: expect.stringContaining('not a legal move') });
    expect(m.submit(white, { move: 'e2e4', extra: 1 })).toMatchObject({ ok: false, error: expect.stringContaining('unknown field') });
    expect(m.submit(white, { move: 'x'.repeat(40) })).toMatchObject({ ok: false });
    expect(m.submit(white, { move: 42 })).toMatchObject({ ok: false });
    expect(m.submit(white, 'e2e4')).toEqual({ ok: true });
    expect(m.submit(white, { move: 'Nf3' })).toEqual({ ok: true });
    expect(m.submit(white, { uci: 'g1f3' })).toEqual({ ok: true });
    const legal = m.legalActions(white);
    expect(legal.count).toBe(20);
    expect((legal.moves as { uci: string; san: string }[]).find((x) => x.uci === 'g1f3')!.san).toBe('Nf3');
    expect(m.legalActions(1 - white).your_turn).toBe(false);
    const obs = m.observe(white);
    expect(obs).toMatchObject({ your_turn: true, side_to_move: 'white', you: { color: 'white' }, legal_moves: 20, ply: 0 });
    expect((obs.board as string[])[7]).toBe('RNBQKBNR');
  });
  it('frames carry the board, the last move and check state', () => {
    const { m, go } = rig();
    for (const mv of ['e4', 'f5', 'Qh5+']) go(mv);
    const f = m.frame();
    expect(f.length).toBe(2 * 5 + 70);
    const g = 10;
    expect(f[g + 28]).toBe(1);   // e4 pawn
    expect(f[g + 39]).toBe(5);   // queen on h5
    expect(f[g + 65]).toBe(3);   // last from d1
    expect(f[g + 66]).toBe(39);  // last to h5
    expect(f[g + 68]).toBe(60);  // black king e8 in check
  });
});

describe('chess matches', () => {
  it('house matches complete with sane results and no NaN', () => {
    for (const s of [1, 2]) {
      const r = play(G.createMatch({ seed: s, modeId: '1v1', participants: houseLineup(G, '1v1', s) }));
      expect(r.frames.every((f) => f.length === 80 && f.every((x) => Number.isFinite(x)))).toBe(true);
      expect(r.result.placements.length).toBe(2);
      expect(['checkmate', 'stalemate', 'threefold', 'fifty_move', 'insufficient_material', 'adjudication', 'adjudication_draw']).toContain(r.result.reason);
      expect((r as any).moves.length).toBeLessThanOrEqual(120);
      for (const st of r.result.stats) for (const v of Object.values(st)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    }
  });
  it('strategies play differently', () => {
    const sums = new Set<string>();
    const openings = new Set<string>();
    for (const p of ['aggressive', 'positional', 'solid', 'tactical']) {
      const m = G.createMatch({ seed: 9, modeId: '1v1', participants: lineup([p, p]) }) as GameMatch;
      let n = 0;
      while (!m.done && n++ < 16) { m.advance(); if (m.window) m.closeWindow(); }
      const r = m.finish();
      sums.add(r.result.checksum);
      openings.add((r as any).moves.slice(0, 12).join(' '));
    }
    expect(sums.size).toBeGreaterThanOrEqual(3);
    expect(openings.size).toBeGreaterThanOrEqual(3);
  });
  it('the builtin engine finds mate in one and keeps its queen', () => {
    const p = ChessPosition.fromFen('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1');
    const m = G.createMatch({ seed: 1, modeId: '1v1', participants: lineup(['solid', 'solid']) }) as ChessMatch;
    const a = m as any;
    a.pos = p; a.white = 0; a.reps = new Map(); a.legalCache = null;
    m.advance(); m.closeWindow();
    expect(m.finish().result.reason).toBe('checkmate');
    for (const preset of ['aggressive', 'positional', 'solid', 'tactical', 'balanced']) {
      const q = G.createMatch({ seed: 3, modeId: '1v1', participants: lineup([preset, preset]) }) as ChessMatch;
      const b = q as any;
      b.pos = ChessPosition.fromFen('r1bqkbnr/ppp2ppp/2np4/3PQ3/8/8/PPP1PPPP/RNB1KBNR b KQkq - 0 4'); b.white = 0; b.legalCache = null; b.reps = new Map();
      q.advance(); q.closeWindow();
      expect(b.sans[0]).toMatch(/^(N|d)xe5$/); // win the hanging queen
    }
  });
  it('timeouts fall back to the builtin strategy every window', () => {
    const m = G.createMatch({ seed: 5, modeId: '1v1', participants: lineup(['balanced', 'balanced'], [0, 1]) });
    let n = 0;
    while (!m.done && n++ < 20) { m.advance(); if (m.window) m.closeWindow(); }
    const r = m.finish();
    expect(r.windows.length).toBeGreaterThan(10);
    expect(r.windows.every((w) => w.fallback.length === 1)).toBe(true);
    expect(r.result.stats[0].fallbackWindows).toBeGreaterThan(0);
  });
});
