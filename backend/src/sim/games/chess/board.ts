/**
 * CHESS: compact 0x88 board with full legal move generation (castling, en passant, promotion), make/unmake,
 * FEN in/out, SAN / UCI notation and draw detection helpers. Pure and deterministic.
 *
 * Squares are 0x88 indices (rank * 16 + file, rank 0 = "1", file 0 = "a"). Pieces are signed:
 * 1 pawn, 2 knight, 3 bishop, 4 rook, 5 queen, 6 king; positive = white, negative = black, 0 = empty.
 */
export const WHITE = 1, BLACK = -1;
export const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;

const N_OFF = [33, 31, 18, 14, -33, -31, -18, -14];
const K_OFF = [1, -1, 16, -16, 15, 17, -15, -17];
const B_OFF = [15, 17, -15, -17];
const R_OFF = [1, -1, 16, -16];

export const FLAG_EP = 1, FLAG_CASTLE = 2, FLAG_DOUBLE = 4;
export const mkMove = (from: number, to: number, promo = 0, flag = 0) => from | (to << 7) | (promo << 14) | (flag << 17);
export const mFrom = (m: number) => m & 127;
export const mTo = (m: number) => (m >> 7) & 127;
export const mPromo = (m: number) => (m >> 14) & 7;
export const mFlag = (m: number) => m >> 17;

export const sq64 = (s: number) => (s >> 4) * 8 + (s & 7);
export const sq88 = (i: number) => ((i >> 3) << 4) | (i & 7);
export const sqName = (s: number) => 'abcdefgh'[s & 7] + String((s >> 4) + 1);
export function parseSq(n: string): number {
  if (n.length !== 2) return -1;
  const f = n.charCodeAt(0) - 97, r = n.charCodeAt(1) - 49;
  return f < 0 || f > 7 || r < 0 || r > 7 ? -1 : r * 16 + f;
}

const LETTER = ['', 'P', 'N', 'B', 'R', 'Q', 'K'];
const PROMOS = [5, 2, 4, 3]; // queen first
const FEN_CHARS = 'pnbrqk';
/** castling-right masks: moving from / capturing on these squares clears rights (1 K, 2 Q, 4 k, 8 q) */
const CASTLE_MASK = new Int8Array(128).fill(15);
CASTLE_MASK[0] = 15 & ~2; CASTLE_MASK[7] = 15 & ~1; CASTLE_MASK[4] = 15 & ~3;
CASTLE_MASK[112] = 15 & ~8; CASTLE_MASK[119] = 15 & ~4; CASTLE_MASK[116] = 15 & ~12;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export class Position {
  b = new Int8Array(128);
  side = WHITE;
  castle = 0;
  ep = -1;
  half = 0;
  full = 1;
  kw = 4;
  kb = 116;
  private undo: number[] = [];

  static fromFen(fen: string): Position {
    const p = new Position();
    const [rows, side, cas, ep, half, full] = fen.trim().split(/\s+/);
    const rs = rows.split('/');
    if (rs.length !== 8) throw new Error('bad FEN');
    for (let i = 0; i < 8; i++) {
      const rank = 7 - i;
      let f = 0;
      for (const ch of rs[i]) {
        if (ch >= '1' && ch <= '8') { f += Number(ch); continue; }
        const t = FEN_CHARS.indexOf(ch.toLowerCase()) + 1;
        if (!t || f > 7) throw new Error('bad FEN');
        const v = ch === ch.toLowerCase() ? -t : t;
        const s = rank * 16 + f;
        p.b[s] = v;
        if (v === KING) p.kw = s; else if (v === -KING) p.kb = s;
        f++;
      }
    }
    p.side = side === 'b' ? BLACK : WHITE;
    p.castle = (cas?.includes('K') ? 1 : 0) | (cas?.includes('Q') ? 2 : 0) | (cas?.includes('k') ? 4 : 0) | (cas?.includes('q') ? 8 : 0);
    p.ep = ep && ep !== '-' ? parseSq(ep) : -1;
    p.half = Number(half) || 0;
    p.full = Number(full) || 1;
    return p;
  }

  clone(): Position {
    const p = new Position();
    p.b.set(this.b); p.side = this.side; p.castle = this.castle; p.ep = this.ep; p.half = this.half; p.full = this.full; p.kw = this.kw; p.kb = this.kb;
    return p;
  }

  fen(): string {
    const rows: string[] = [];
    for (let r = 7; r >= 0; r--) {
      let row = '', e = 0;
      for (let f = 0; f < 8; f++) {
        const v = this.b[r * 16 + f];
        if (!v) { e++; continue; }
        if (e) { row += e; e = 0; }
        const ch = FEN_CHARS[Math.abs(v) - 1];
        row += v > 0 ? ch.toUpperCase() : ch;
      }
      if (e) row += e;
      rows.push(row);
    }
    const cas = (this.castle & 1 ? 'K' : '') + (this.castle & 2 ? 'Q' : '') + (this.castle & 4 ? 'k' : '') + (this.castle & 8 ? 'q' : '');
    return `${rows.join('/')} ${this.side === WHITE ? 'w' : 'b'} ${cas || '-'} ${this.ep >= 0 ? sqName(this.ep) : '-'} ${this.half} ${this.full}`;
  }

  /** Position identity for repetition: placement, side, castling rights and a *usable* en passant square. */
  key(): string {
    let s = '';
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) s += String.fromCharCode(72 + this.b[r * 16 + f]);
    let ep = '-';
    if (this.ep >= 0) {
      const from = this.ep - 16 * this.side; // square of the pawn that just moved two
      for (const d of [-1, 1]) { const s2 = from + d; if (!(s2 & 0x88) && this.b[s2] === PAWN * this.side) ep = sqName(this.ep); }
    }
    return `${s}${this.side}${this.castle}${ep}`;
  }

  attacked(sq: number, by: number): boolean {
    const b = this.b;
    if (by === WHITE) {
      if (!((sq - 15) & 0x88) && b[sq - 15] === PAWN) return true;
      if (!((sq - 17) & 0x88) && b[sq - 17] === PAWN) return true;
    } else {
      if (!((sq + 15) & 0x88) && b[sq + 15] === -PAWN) return true;
      if (!((sq + 17) & 0x88) && b[sq + 17] === -PAWN) return true;
    }
    const kn = KNIGHT * by, kg = KING * by, bi = BISHOP * by, ro = ROOK * by, qu = QUEEN * by;
    for (let i = 0; i < 8; i++) {
      const t = sq + N_OFF[i];
      if (!(t & 0x88) && b[t] === kn) return true;
      const k = sq + K_OFF[i];
      if (!(k & 0x88) && b[k] === kg) return true;
    }
    for (let i = 0; i < 4; i++) {
      const d = B_OFF[i];
      for (let t = sq + d; !(t & 0x88); t += d) { const v = b[t]; if (v) { if (v === bi || v === qu) return true; break; } }
      const o = R_OFF[i];
      for (let t = sq + o; !(t & 0x88); t += o) { const v = b[t]; if (v) { if (v === ro || v === qu) return true; break; } }
    }
    return false;
  }

  inCheck(side = this.side): boolean { return this.attacked(side === WHITE ? this.kw : this.kb, -side); }

  /** Pseudo legal moves for the side to move (appended to `out`). capturesOnly: captures + promotions. */
  pseudo(out: number[], capturesOnly = false): number[] {
    const b = this.b, s = this.side;
    for (let sq = 0; sq < 120; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      const p = b[sq];
      if (p * s <= 0) continue;
      const t = p > 0 ? p : -p;
      if (t === PAWN) {
        const dir = 16 * s, rank = sq >> 4;
        const promoRank = s === WHITE ? 6 : 1, startRank = s === WHITE ? 1 : 6;
        const one = sq + dir;
        if (!(one & 0x88) && b[one] === 0) {
          if (rank === promoRank) { for (let k = 0; k < 4; k++) out.push(mkMove(sq, one, PROMOS[k])); }
          else if (!capturesOnly) {
            out.push(mkMove(sq, one));
            if (rank === startRank && b[one + dir] === 0) out.push(mkMove(sq, one + dir, 0, FLAG_DOUBLE));
          }
        }
        for (let k = 0; k < 2; k++) {
          const to = sq + dir + (k ? 1 : -1);
          if (to & 0x88) continue;
          if (b[to] * s < 0) {
            if (rank === promoRank) { for (let k = 0; k < 4; k++) out.push(mkMove(sq, to, PROMOS[k])); }
            else out.push(mkMove(sq, to));
          } else if (to === this.ep) out.push(mkMove(sq, to, 0, FLAG_EP));
        }
      } else if (t === KNIGHT || t === KING) {
        const offs = t === KNIGHT ? N_OFF : K_OFF;
        for (let i = 0; i < 8; i++) {
          const to = sq + offs[i];
          if (to & 0x88) continue;
          const v = b[to];
          if (v * s > 0) continue;
          if (capturesOnly && !v) continue;
          out.push(mkMove(sq, to));
        }
        if (t === KING && !capturesOnly) this.castles(sq, out);
      } else {
        const dirs = t === BISHOP ? B_OFF : t === ROOK ? R_OFF : K_OFF;
        for (const d of dirs) {
          for (let to = sq + d; !(to & 0x88); to += d) {
            const v = b[to];
            if (v * s > 0) break;
            if (v || !capturesOnly) out.push(mkMove(sq, to));
            if (v) break;
          }
        }
      }
    }
    return out;
  }

  private castles(sq: number, out: number[]) {
    const b = this.b, s = this.side;
    if (s === WHITE && sq === 4) {
      if (this.castle & 1 && b[5] === 0 && b[6] === 0 && b[7] === ROOK && !this.attacked(4, BLACK) && !this.attacked(5, BLACK) && !this.attacked(6, BLACK)) out.push(mkMove(4, 6, 0, FLAG_CASTLE));
      if (this.castle & 2 && b[3] === 0 && b[2] === 0 && b[1] === 0 && b[0] === ROOK && !this.attacked(4, BLACK) && !this.attacked(3, BLACK) && !this.attacked(2, BLACK)) out.push(mkMove(4, 2, 0, FLAG_CASTLE));
    } else if (s === BLACK && sq === 116) {
      if (this.castle & 4 && b[117] === 0 && b[118] === 0 && b[119] === -ROOK && !this.attacked(116, WHITE) && !this.attacked(117, WHITE) && !this.attacked(118, WHITE)) out.push(mkMove(116, 118, 0, FLAG_CASTLE));
      if (this.castle & 8 && b[115] === 0 && b[114] === 0 && b[113] === 0 && b[112] === -ROOK && !this.attacked(116, WHITE) && !this.attacked(115, WHITE) && !this.attacked(114, WHITE)) out.push(mkMove(116, 114, 0, FLAG_CASTLE));
    }
  }

  /** Captured piece value (signed) the move would remove, 0 if none. */
  captured(m: number): number {
    return mFlag(m) & FLAG_EP ? -PAWN * this.side : this.b[mTo(m)];
  }

  make(m: number) {
    const b = this.b, s = this.side;
    const from = mFrom(m), to = mTo(m), promo = mPromo(m), flag = mFlag(m);
    const piece = b[from];
    let cap: number;
    if (flag & FLAG_EP) { const cs = to - 16 * s; cap = b[cs]; b[cs] = 0; } else cap = b[to];
    this.undo.push(cap, this.castle, this.ep, this.half);
    b[to] = promo ? promo * s : piece;
    b[from] = 0;
    if (flag & FLAG_CASTLE) {
      if (to > from) { b[from + 1] = b[from + 3]; b[from + 3] = 0; } else { b[from - 1] = b[from - 4]; b[from - 4] = 0; }
    }
    if (piece === KING) this.kw = to; else if (piece === -KING) this.kb = to;
    this.castle &= CASTLE_MASK[from] & CASTLE_MASK[to];
    this.ep = flag & FLAG_DOUBLE ? from + 16 * s : -1;
    this.half = piece === PAWN || piece === -PAWN || cap ? 0 : this.half + 1;
    if (s === BLACK) this.full++;
    this.side = -s;
  }

  unmake(m: number) {
    const b = this.b;
    const s = (this.side = -this.side);
    const from = mFrom(m), to = mTo(m), promo = mPromo(m), flag = mFlag(m);
    const u = this.undo;
    this.half = u.pop()!; this.ep = u.pop()!; this.castle = u.pop()!;
    const cap = u.pop()!;
    const piece = promo ? PAWN * s : b[to];
    b[from] = piece;
    if (flag & FLAG_EP) { b[to] = 0; b[to - 16 * s] = cap; } else b[to] = cap;
    if (flag & FLAG_CASTLE) {
      if (to > from) { b[from + 3] = b[from + 1]; b[from + 1] = 0; } else { b[from - 4] = b[from - 1]; b[from - 1] = 0; }
    }
    if (piece === KING) this.kw = from; else if (piece === -KING) this.kb = from;
    if (s === BLACK) this.full--;
  }

  /** Make a move and report whether it is legal (own king not attacked). Leaves it made when legal. */
  tryMake(m: number): boolean {
    const s = this.side;
    this.make(m);
    if (this.attacked(s === WHITE ? this.kw : this.kb, -s)) { this.unmake(m); return false; }
    return true;
  }

  legal(): number[] {
    const out: number[] = [];
    for (const m of this.pseudo([])) if (this.tryMake(m)) { this.unmake(m); out.push(m); }
    return out;
  }

  hasLegal(): boolean {
    for (const m of this.pseudo([])) if (this.tryMake(m)) { this.unmake(m); return true; }
    return false;
  }

  uci(m: number): string {
    const pr = mPromo(m);
    return sqName(mFrom(m)) + sqName(mTo(m)) + (pr ? 'nbrq'[[KNIGHT, BISHOP, ROOK, QUEEN].indexOf(pr)] : '');
  }

  /** Standard algebraic notation incl. check (+) and mate (#) suffixes. `legal` = legal moves of this position. */
  san(m: number, legal = this.legal()): string {
    const from = mFrom(m), to = mTo(m), pr = mPromo(m), flag = mFlag(m);
    const piece = Math.abs(this.b[from]);
    let s: string;
    if (flag & FLAG_CASTLE) s = to > from ? 'O-O' : 'O-O-O';
    else {
      const cap = this.captured(m) !== 0;
      if (piece === PAWN) s = (cap ? 'abcdefgh'[from & 7] + 'x' : '') + sqName(to) + (pr ? '=' + LETTER[pr] : '');
      else {
        let amb = false, sameFile = false, sameRank = false;
        for (const o of legal) {
          if (o === m || mTo(o) !== to || mFrom(o) === from || Math.abs(this.b[mFrom(o)]) !== piece) continue;
          amb = true;
          if ((mFrom(o) & 7) === (from & 7)) sameFile = true;
          if (mFrom(o) >> 4 === from >> 4) sameRank = true;
        }
        let dis = '';
        if (amb) dis = !sameFile ? 'abcdefgh'[from & 7] : !sameRank ? String((from >> 4) + 1) : sqName(from);
        s = LETTER[piece] + dis + (cap ? 'x' : '') + sqName(to);
      }
    }
    this.make(m);
    if (this.inCheck()) s += this.hasLegal() ? '+' : '#';
    this.unmake(m);
    return s;
  }

  /** Material in pawns (P1 N3 B3 R5 Q9) per side: [white, black]. */
  material(): [number, number] {
    const V = [0, 1, 3, 3, 5, 9, 0];
    let w = 0, k = 0;
    for (let sq = 0; sq < 120; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      const v = this.b[sq];
      if (v > 0) w += V[v]; else if (v < 0) k += V[-v];
    }
    return [w, k];
  }

  /** Dead positions by material: K v K, K+minor v K, K+B v K+B with bishops on the same colour. */
  insufficient(): boolean {
    const minors: { t: number; side: number; colour: number }[] = [];
    for (let sq = 0; sq < 120; sq++) {
      if (sq & 0x88) { sq += 7; continue; }
      const v = this.b[sq];
      if (!v) continue;
      const t = Math.abs(v);
      if (t === KING) continue;
      if (t === PAWN || t === ROOK || t === QUEEN) return false;
      minors.push({ t, side: Math.sign(v), colour: ((sq >> 4) + (sq & 7)) & 1 });
      if (minors.length > 2) return false;
    }
    if (minors.length <= 1) return true;
    const [a, c] = minors;
    return a.t === BISHOP && c.t === BISHOP && a.side !== c.side && a.colour === c.colour;
  }

  /** Board as 64 signed piece codes, a1 = 0 ... h8 = 63. */
  squares(out: number[] = []): number[] {
    for (let i = 0; i < 64; i++) out[i] = this.b[sq88(i)];
    return out;
  }

  /** 8 text rows (rank 8 first), uppercase = white, '.' = empty. */
  ascii(): string[] {
    const rows: string[] = [];
    for (let r = 7; r >= 0; r--) {
      let row = '';
      for (let f = 0; f < 8; f++) {
        const v = this.b[r * 16 + f];
        row += v ? (v > 0 ? FEN_CHARS[v - 1].toUpperCase() : FEN_CHARS[-v - 1]) : '.';
      }
      rows.push(row);
    }
    return rows;
  }
}

export const pieceLetter = (t: number) => LETTER[Math.abs(t)];
export const PIECE_NAMES = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];

/** Normalises SAN for lenient matching: drops check/mate marks, annotations, "=" and zeros in castling. */
export function normSan(s: string): string {
  return s.trim().replace(/0/g, 'O').replace(/[+#!?]/g, '').replace(/=/g, '').replace(/^o-o/i, (x) => x.toUpperCase()).replace(/e\.?p\.?$/i, '').trim();
}

/** Resolve a UCI or SAN string against a legal move list (case tolerant for UCI). */
export function resolveMove(pos: Position, text: string, legal = pos.legal()): number | null {
  const t = text.trim();
  if (!t) return null;
  const lower = t.toLowerCase();
  if (/^[a-h][1-8][a-h][1-8][nbrq]?$/.test(lower)) {
    for (const m of legal) if (pos.uci(m) === lower) return m;
    // promotion without a piece letter defaults to a queen
    if (lower.length === 4) for (const m of legal) if (pos.uci(m) === lower + 'q') return m;
    return null;
  }
  const want = normSan(t);
  for (const m of legal) if (normSan(pos.san(m, legal)) === want) return m;
  // lenient: pawn promotion without piece → queen; long algebraic like "Ng1-f3" / "e2-e4"
  const la = t.replace(/[+#!?]/g, '').match(/^([NBRQK]?)([a-h][1-8])[-x]([a-h][1-8])(=?[NBRQ])?$/i);
  if (la) {
    const uci = (la[2] + la[3]).toLowerCase() + (la[4] ? la[4].replace('=', '').toLowerCase() : '');
    for (const m of legal) if (pos.uci(m) === uci || (uci.length === 4 && pos.uci(m) === uci + 'q')) return m;
  }
  return null;
}
