/**
 * SPIRE OF RINGS built in agents. Every candidate (direction, echo boost, rotation, Rope) is previewed on a cloned
 * board with the real resolution (resolveMove) and the rest of the turn evaluated exactly (ladder, Rope); then the
 * resulting position is scored for the agent and its rivals. Presets weigh the terms differently.
 */
import { SR_ECHO_AFTER, SpireTile, type SpireAction, type SpireCard, type SpirePresetId } from './types';
import { alignedGate, circ, cloneBoard, DRY_IO, mod12, resolveMove, type SpAgent, type SpBoard, type SpireLayout } from './spire';

interface Prefs {
  /** weight of the rivals' (leader first) positions */
  rival: number; leader: number;
  card: Record<SpireCard | '?', number>;
  skip: number; risk: number;
  /** minimum gain to spend a Key */
  keyMin: number; keyProtect: number;
  /** bonus for landing on a ready relic with room in hand; extra penalty for landing on a hazard */
  relic: number; hazard: number;
  /** collector: a Rope is worth this much below ring top - 1 (it saves Ropes for the upper rings) */
  ropeLow?: number;
}
const PREFS: Record<SpirePresetId, Prefs> = {
  climber: { rival: 0.1, leader: 1, card: { rope: 40, shield: 14, key: 8, '?': 22 }, skip: 30, risk: 0, keyMin: 14, keyProtect: 8, relic: 0, hazard: 0 },
  saboteur: { rival: 0.55, leader: 2.2, card: { rope: 40, shield: 14, key: 20, '?': 25 }, skip: 30, risk: 0, keyMin: 3, keyProtect: 12, relic: 0, hazard: 0 },
  collector: { rival: 0.15, leader: 1, card: { rope: 45, shield: 30, key: 26, '?': 40 }, skip: 34, risk: 0, keyMin: 22, keyProtect: 6, relic: 38, hazard: 0, ropeLow: 108 },
  steady: { rival: 0.18, leader: 1, card: { rope: 44, shield: 42, key: 12, '?': 33 }, skip: 60, risk: 40, keyMin: 9, keyProtect: 10, relic: 0, hazard: 28 },
};

const isHazard = (L: SpireLayout, b: SpBoard, r: number, k: number) => {
  const t = L.tiles[r][k];
  return t === SpireTile.Skull || t === SpireTile.Snake || t === SpireTile.Pit || (t === SpireTile.Lava && ((b.spent[r] >> k) & 1) === 1);
};

/** Share of the next turn's (roll, direction) landings that can turn into a climb for `slot` standing on (r, k). */
function climbChance(b: SpBoard, offs: number[], locks: number[], slot: number, r: number, k: number, echo: boolean): number {
  const L = b.L;
  const free = (x: number) => locks[x] === -1 || locks[x] === slot;
  let ok = 0, tot = 0;
  const maxD = echo ? 7 : 6;
  for (let d = 1; d <= maxD; d++) {
    for (const sg of [1, -1]) {
      tot++;
      let kk = mod12(k + sg * d);
      if (L.tiles[r][kk] === SpireTile.Ice) kk = mod12(kk + sg);
      if (L.tiles[r][kk] !== SpireTile.Ladder) continue;
      const fa = mod12(kk + offs[r]);
      for (const g of L.gates[r + 1]) {
        const dd = circ(mod12(g + offs[r + 1]) - fa);
        if (dd === 0 || (Math.abs(dd) <= 2 && (free(r) || free(r + 1)))) { ok++; break; }
      }
    }
  }
  return ok / tot;
}

function exactChance(L: SpireLayout, k: number, echo: boolean): number {
  let ok = 0;
  for (let d = 1; d <= 6; d++) {
    const hit = (x: number) => mod12(k + x) === L.door || mod12(k - x) === L.door;
    if (hit(d) || (echo && hit(d + 1))) ok++;
  }
  return ok / 6;
}

interface Pos { ring: number; tile: number; skip: boolean; cards: string[]; noClimb: number; summit: number }

function value(p: Prefs, b: SpBoard, offs: number[], locks: number[], slot: number, s: Pos): number {
  const L = b.L, top = L.rings - 1;
  if (s.summit) return 5000;
  const echo = s.noClimb >= SR_ECHO_AFTER;
  let v = 100 * s.ring;
  if (s.ring === top) v += 55 + 70 * exactChance(L, s.tile, echo);
  else v += 48 * climbChance(b, offs, locks, slot, s.ring, s.tile, echo);
  if (s.skip) v -= p.skip;
  for (const c of s.cards) v += c === 'rope' && p.ropeLow !== undefined && s.ring < top - 1 ? p.ropeLow : p.card[c as SpireCard] ?? p.card['?'];
  if (p.risk) {
    let h = 0;
    for (let d = 1; d <= 6; d++) { if (isHazard(L, b, s.ring, mod12(s.tile + d))) h++; if (isHazard(L, b, s.ring, mod12(s.tile - d))) h++; }
    v -= (p.risk * h) / 12;
  }
  return v;
}
const posOf = (a: SpAgent): Pos => ({ ring: a.ring, tile: a.tile, skip: a.skip, cards: a.cards, noClimb: a.noClimb, summit: a.summit });

/** Built in decision for the acting agent `ai` of board `b` (die already rolled). */
export function spireDecide(preset: SpirePresetId, b: SpBoard, ai: number, rng: () => number): SpireAction {
  const p = PREFS[preset], L = b.L, top = L.rings - 1, me = b.agents[ai];
  const echo = me.noClimb >= SR_ECHO_AFTER;
  const rots: ({ ring: number; steps: number } | null)[] = [null];
  for (let r = 0; r < L.rings; r++) if (b.lock[r] === -1) for (const s of [-2, -1, 1, 2]) rots.push({ ring: r, steps: s });
  const hasRope = me.cards.includes('rope');
  let best: { score: number; act: SpireAction; offs: number[]; board: SpBoard; pos: Pos } | null = null;
  for (const sign of [1, -1] as const) {
    for (const boost of echo ? [false, true] : [false]) {
      const c = cloneBoard(b);
      const summit = resolveMove(c, ai, b.die + (boost ? 1 : 0), sign, boost, false, DRY_IO);
      const m = c.agents[ai];
      if (summit) return { dir: sign === 1 ? 'cw' : 'ccw', rotate: null, card: null, ...(boost ? { boost: true } : {}) };
      const rivals = c.agents.filter((o) => o !== m && !o.summit);
      // the leader is judged from the position before any rotation
      let leader = -1, lv = -Infinity;
      for (const o of rivals) { const v = value(p, c, c.off, c.lock, o.slot, posOf(o)); if (v > lv) { lv = v; leader = o.slot; } }
      // what the move itself did (before rotation): hazard tile hit, ready relic taken
      const t0 = L.tiles[me.ring][(me.tile + sign * (b.die + (boost ? 1 : 0)) + 120) % 12];
      const hitHazard = m.ring < me.ring || m.skip || t0 === SpireTile.Snake || t0 === SpireTile.Pit || t0 === SpireTile.Skull ? 1 : 0;
      const gotRelic = m.cards.length > me.cards.length || c.spent.some((x, r) => x !== b.spent[r] && L.tiles[r].some((tt, k) => tt === SpireTile.Relic && ((x >> k) & 1) && !((b.spent[r] >> k) & 1))) ? 1 : 0;
      for (const rot of rots) {
        const offs = rot ? c.off.slice() : c.off;
        if (rot) offs[rot.ring] = mod12(offs[rot.ring] + rot.steps);
        let ring = m.ring, tile = m.tile, climbed = false;
        const g = alignedGate(L, offs, ring, tile);
        if (g >= 0) { ring++; tile = g; climbed = true; }
        let rivalSum = 0;
        for (const o of rivals) rivalSum += (o.slot === leader ? p.leader : 1) * value(p, c, offs, c.lock, o.slot, posOf(o));
        for (const rope of hasRope && ring < top ? [false, true] : [false]) {
          let r2 = ring, t2 = tile, cards: string[] = m.cards;
          if (rope) {
            const abs = mod12(t2 + offs[r2]);
            r2++; t2 = mod12(abs - offs[r2]);
            if (r2 === top && t2 === L.door) t2 = mod12(t2 + 1);
            const i = cards.indexOf('rope');
            cards = cards.slice(0, i).concat(cards.slice(i + 1));
          }
          const pos: Pos = { ring: r2, tile: t2, skip: m.skip, cards, noClimb: climbed || rope ? 0 : m.noClimb + 1, summit: 0 };
          let score = value(p, c, offs, c.lock, m.slot, pos) - p.rival * rivalSum + rng() * 1.5;
          score += p.relic * gotRelic * (me.cards.length < 2 ? 1 : 0.2) - p.hazard * hitHazard;
          if (!best || score > best.score) {
            best = { score, offs, board: c, pos, act: { dir: sign === 1 ? 'cw' : 'ccw', rotate: rot, card: rope ? 'rope' : null, ...(boost ? { boost: true } : {}) } };
          }
        }
      }
    }
  }
  const out = best!;
  // Key: lock the ring that hurts the rivals most, or hold my own line for next turn
  if (out.act.card === null && me.cards.includes('key')) {
    const c = out.board, offs = out.offs, pos = out.pos;
    const rivals = c.agents.filter((o) => o.slot !== me.slot && !o.summit);
    let leader = -1, lv = -Infinity;
    for (const o of rivals) { const v = value(p, c, offs, c.lock, o.slot, posOf(o)); if (v > lv) { lv = v; leader = o.slot; } }
    const base = rivals.reduce((s, o) => s + (o.slot === leader ? p.leader : 1) * value(p, c, offs, c.lock, o.slot, posOf(o)), 0);
    let bestRing = -1, bestGain = p.keyMin;
    for (let x = 0; x < L.rings; x++) {
      if (c.lock[x] !== -1) continue;
      const locks = c.lock.slice(); locks[x] = me.slot;
      const after = rivals.reduce((s, o) => s + (o.slot === leader ? p.leader : 1) * value(p, c, offs, locks, o.slot, posOf(o)), 0);
      let gain = (base - after) * Math.max(p.rival, 0.3);
      // my own line: an already aligned ladder next to me stays aligned while the ring is locked
      if (pos.ring < top && (x === pos.ring || x === pos.ring + 1)) {
        for (let d = 1; d <= 6; d++) for (const sg of [1, -1]) if (alignedGate(L, offs, pos.ring, mod12(pos.tile + sg * d)) >= 0) { gain += p.keyProtect / 3; }
      }
      if (gain > bestGain) { bestGain = gain; bestRing = x; }
    }
    if (bestRing >= 0) out.act = { ...out.act, card: 'key', key_ring: bestRing };
  }
  return out.act;
}
