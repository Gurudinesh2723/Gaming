/**
 * CHAIN BURST built in strategies (house bots, builtin agents, and the fallback for missed external turns).
 * All deterministic given the slot's rng (used only for tiny tiebreak noise).
 */
import type { Rng } from '../../rng';
import { Board, cascade } from './board';
import type { ChainburstPresetId } from './types';

export interface CbView {
  board: Board;
  me: number;
  /** orbs added per placement (1, or 2 during overcharge) */
  add: number;
  /** eliminations are active (everyone has had a first turn, counting this move) */
  elimActive: boolean;
  /** alive opponents */
  opponents: number[];
}

export const CB_PRESET_INFO: Record<ChainburstPresetId, { label: string; description: string }> = {
  fortress: { label: 'Corner Fortress', description: 'Claims corners and edges first (low critical mass) and grows them into safe charged walls.' },
  hunter: { label: 'Cascade Hunter', description: 'Aggressive: simulates every placement and fires the one that converts the most enemy cells.' },
  lookahead: { label: 'Chain Lookahead', description: 'One ply lookahead: simulates its move and the strongest enemy counter chain before choosing.' },
  sentinel: { label: 'Sentinel', description: 'Defensive: never parks next to a charged enemy cell, strikes first when threatened.' },
  balanced: { label: 'Balanced', description: 'Classic heuristic: material after the chain plus position, avoiding exposed cells.' },
};
export const CB_PRESET_IDS = Object.keys(CB_PRESET_INFO) as ChainburstPresetId[];

/** would cell i explode if its owner placed now */
const hot = (b: Board, i: number, add: number) => b.orbs[i] > 0 && b.orbs[i] + add >= b.crit[i];

function legalCells(b: Board, me: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < b.size; i++) if (b.owner[i] === -1 || b.owner[i] === me) out.push(i);
  return out;
}

/** number of enemy neighbours of i that are one placement away from exploding */
function enemyHotNeighbours(b: Board, i: number, me: number, add: number) {
  let k = 0;
  for (let n = b.nOff[i]; n < b.nOff[i + 1]; n++) { const j = b.nbr[n]; if (b.owner[j] >= 0 && b.owner[j] !== me && hot(b, j, add)) k++; }
  return k;
}
function enemyNeighbours(b: Board, i: number, me: number) {
  let k = 0;
  for (let n = b.nOff[i]; n < b.nOff[i + 1]; n++) { const j = b.nbr[n]; if (b.owner[j] >= 0 && b.owner[j] !== me) k++; }
  return k;
}

interface Sim { myOrbs: number; oppOrbs: number; captured: number; waves: number; wins: boolean; killed: number }
const scratch = new WeakMap<Board, Board>();
function scratchOf(b: Board) { let s = scratch.get(b); if (!s || s.size !== b.size || s.players !== b.players) { s = b.clone(); scratch.set(b, s); } return s; }

function simulate(v: CbView, i: number, into?: Board): Sim {
  const s = into ?? scratchOf(v.board);
  s.copyFrom(v.board);
  s.place(v.me, i, v.add);
  const c = cascade(s, v.me, i, v.elimActive, 120);
  let killed = 0;
  for (const o of v.opponents) if (v.board.orbsOf[o] > 0 && s.orbsOf[o] === 0) killed++;
  const oppOrbs = s.opponentOrbs(v.me);
  return { myOrbs: s.orbsOf[v.me], oppOrbs, captured: c.captured, waves: c.waves, wins: v.elimActive && oppOrbs === 0, killed: v.elimActive ? killed : 0 };
}

/** strongest enemy counter after `after`: the minimum of my orbs over every enemy hot cell explosion */
function worstReply(after: Board, v: CbView, tmp: Board): number {
  let worst = after.orbsOf[v.me];
  for (let j = 0; j < after.size; j++) {
    const o = after.owner[j];
    if (o < 0 || o === v.me || !hot(after, j, v.add)) continue;
    tmp.copyFrom(after);
    tmp.place(o, j, v.add);
    cascade(tmp, o, j, false, 60);
    if (tmp.orbsOf[v.me] < worst) worst = tmp.orbsOf[v.me];
    if (worst === 0) break;
  }
  return worst;
}

export function chainburstDecide(preset: ChainburstPresetId, v: CbView, rng: Rng): number {
  const b = v.board, me = v.me, add = v.add;
  const cells = legalCells(b, me);
  const noise = () => rng() * 0.01;
  if (!cells.length) return -1;
  let best = cells[0], bs = -Infinity;
  const pick = (i: number, s: number) => { if (s > bs) { bs = s; best = i; } };
  const mine = b.orbsOf[me];

  switch (preset) {
    case 'fortress': {
      for (const i of cells) {
        let s = (4 - b.crit[i]) * 3; // corner 6, edge 3, inner 0
        const own = b.owner[i] === me;
        const threat = enemyHotNeighbours(b, i, me, add);
        if (hot(b, i, add) && own) {
          const r = simulate(v, i);
          s += r.wins ? 1000 : 4 + r.captured * 2 + r.killed * 30;
        } else {
          s += own ? b.orbs[i] * 1.5 : 1;
          s -= threat * 9;
        }
        pick(i, s + noise());
      }
      break;
    }
    case 'hunter': {
      for (const i of cells) {
        const r = simulate(v, i);
        let s = r.wins ? 1000 : r.captured * 3 + r.waves * 1.2 + r.killed * 40 + (r.myOrbs - mine) * 0.5;
        if (r.captured === 0) {
          // set up: charge a cell next to enemies (aggressive even if exposed)
          const ne = enemyNeighbours(b, i, me);
          s += b.owner[i] === me && b.orbs[i] + add === b.crit[i] - 1 ? ne * 2.2 : ne * 0.8;
          s += (4 - b.crit[i]) * 0.6;
          s -= enemyHotNeighbours(b, i, me, add) * 5; // aggressive, not suicidal
        }
        pick(i, s + noise());
      }
      break;
    }
    case 'lookahead': {
      // stage 1: material after my chain for every cell; stage 2: top 8 by material, minus the worst enemy counter
      const tmpA = b.clone(), tmpB = b.clone();
      const scored = cells.map((i) => {
        const r = simulate(v, i);
        const pos = (4 - b.crit[i]) * 0.4 - enemyHotNeighbours(b, i, me, add) * 1.5;
        return { i, s: r.wins ? 1e6 : r.myOrbs - r.oppOrbs * 0.6 + r.killed * 25 + pos + noise(), wins: r.wins };
      }).sort((a, c) => c.s - a.s);
      if (scored[0].wins) return scored[0].i;
      for (const c of scored.slice(0, 8)) {
        simulate(v, c.i, tmpA);
        const worst = worstReply(tmpA, v, tmpB);
        pick(c.i, worst * 1.4 - tmpA.opponentOrbs(me) * 0.4 + c.s * 0.1);
      }
      break;
    }
    case 'sentinel': {
      // strike first: if one of my hot cells is next to a hot enemy cell, explode it
      for (const i of cells) {
        const own = b.owner[i] === me;
        const threat = enemyHotNeighbours(b, i, me, add);
        let s = 0;
        if (own && hot(b, i, add)) {
          const r = simulate(v, i);
          s = r.wins ? 1000 : threat > 0 ? 30 + r.captured * 2 : 2 + r.captured;
        } else if (threat > 0) {
          s = -50 - threat * 10; // never park next to a charged enemy
        } else {
          s = (4 - b.crit[i]) * 2 - enemyNeighbours(b, i, me) * 1.5 + (own ? 2 : 0);
          if (own && b.orbs[i] + add === b.crit[i] - 1) s += 1.5; // charge safe cells
        }
        pick(i, s + noise());
      }
      break;
    }
    default: {
      for (const i of cells) {
        const r = simulate(v, i);
        let s = r.wins ? 1000 : (r.myOrbs - mine) * 1.2 + r.captured * 1.5 + r.killed * 30;
        const threat = enemyHotNeighbours(b, i, me, add);
        if (r.waves === 0) {
          s -= threat * 4;
          s += (4 - b.crit[i]) * 1.1;
          if (b.owner[i] === me && b.orbs[i] + add === b.crit[i] - 1 && threat === 0) s += enemyNeighbours(b, i, me) * 1.2;
        }
        pick(i, s + noise());
      }
    }
  }
  return best;
}
