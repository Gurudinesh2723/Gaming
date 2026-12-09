/**
 * TANK RIOT built-in strategies (house bots, builtin agents and the fallback for missed windows).
 * Bots aim by tracing candidate arcs with the CURRENT wind (they cannot know the hidden gust), then add their own
 * aiming error, so even the careful Sniper misses some shots.
 */
import { gaussian, type Rng } from '../../rng';
import { TR_ANGLE_MAX, TR_ANGLE_MIN, TR_HIT_Y, TR_LASER_RANGE, TR_WEAPON_DEFS, TR_WIDTH, type TankRiotAction, type TankRiotPresetId, type TrCrate, type TrMine, type TrWeaponId } from './types';
import { simulateDrive, traceLaser, traceShot, type TrWorld } from './world';

export interface TrBotView {
  world: TrWorld;
  slot: number;
  team: number;
  health: number[];
  shield: number[];
  ammo: Record<TrWeaponId, number>;
  fuel: number;
  powerScale: number;
  wind: number;
  crates: TrCrate[];
  mines: TrMine[];
  /** this tank lost health since its previous turn */
  hurt: boolean;
}

interface Style { lo: number; hi: number; step: number; sa: number; sp: number; sw: number }
const STYLE: Record<TankRiotPresetId, Style> = {
  sniper: { lo: 18, hi: 80, step: 2, sa: 0.5, sp: 0.5, sw: 0.5 },
  bruiser: { lo: 12, hi: 52, step: 3, sa: 2.6, sp: 2.0, sw: 1.8 },
  turtle: { lo: 48, hi: 82, step: 3, sa: 1.8, sp: 1.6, sw: 1.4 },
  opportunist: { lo: 20, hi: 75, step: 3, sa: 1.6, sp: 1.4, sw: 1.4 },
  tactician: { lo: 25, hi: 72, step: 3, sa: 1.4, sp: 1.2, sw: 1.1 },
};

const has = (v: TrBotView, w: TrWeaponId) => v.ammo[w] === -1 || v.ammo[w] > 0;
const r1 = (x: number) => Math.round(x * 10) / 10;

export function tankRiotDecide(preset: TankRiotPresetId, v: TrBotView, rng: Rng): TankRiotAction {
  const me = v.world.tanks[v.slot];
  const enemies = v.world.tanks.map((t, i) => ({ t, i })).filter(({ t, i }) => t.alive && i !== v.slot && t.team !== v.team);
  const roll = rng();
  const noiseA = gaussian(rng), noiseP = gaussian(rng), noiseW = gaussian(rng);
  if (!enemies.length) return { move: 0, weapon: 'shield', angle: 90, power: 0 };
  const dist = (i: number) => Math.abs(v.world.tanks[i].x - me.x);
  const nearest = enemies.slice().sort((a, b) => dist(a.i) - dist(b.i) || a.i - b.i)[0].i;
  const weakest = enemies.slice().sort((a, b) => v.health[a.i] + v.shield[a.i] - (v.health[b.i] + v.shield[b.i]) || dist(a.i) - dist(b.i))[0].i;
  let target = nearest;
  if (preset === 'opportunist') target = weakest;
  else if (preset === 'tactician') target = enemies.slice().sort((a, b) => score(a.i) - score(b.i) || a.i - b.i)[0].i;
  else if (preset === 'sniper') target = enemies.slice().sort((a, b) => Math.abs(dist(a.i) - 70) - Math.abs(dist(b.i) - 70) || a.i - b.i)[0].i;
  function score(i: number) { return v.health[i] + v.shield[i] + Math.abs(dist(i) - 55) * 0.6; }

  // ---------------------------------------------------------------- movement
  let move = 0;
  const tx = v.world.tanks[target].x;
  const toward = Math.sign(tx - me.x) || 1;
  const crate = v.crates.filter((c) => Math.abs(c.x - me.x) <= v.fuel * 0.85).sort((a, b) => Math.abs(a.x - me.x) - Math.abs(b.x - me.x))[0];
  switch (preset) {
    case 'sniper': if (dist(nearest) < 28) move = -Math.sign(v.world.tanks[nearest].x - me.x) * v.fuel; break;
    case 'bruiser': if (dist(target) > 14) move = toward * Math.min(v.fuel, dist(target) - 10); break;
    case 'turtle': {
      let bestY = me.y + 0.4, best = 0;
      for (const f of [-1, -0.5, 0.5, 1]) {
        const d = simulateDrive(v.world, v.slot, f * v.fuel, v.fuel);
        if (d.y > bestY + 1e-9 && !v.mines.some((m) => Math.abs(m.x - d.x) < 3.2)) { bestY = d.y; best = f * v.fuel; }
      }
      move = best;
      break;
    }
    case 'opportunist': if (crate) move = crate.x - me.x; else if (dist(target) > 60) move = toward * v.fuel * 0.5; break;
    default:
      if (crate && Math.abs(crate.x - me.x) <= v.fuel * 0.5) move = crate.x - me.x;
      else if (dist(nearest) < 35) move = -Math.sign(v.world.tanks[nearest].x - me.x) * v.fuel * 0.7;
      else if (dist(target) > 75) move = toward * v.fuel * 0.6;
  }
  // never drive onto a known mine
  if (move !== 0) {
    const dir = Math.sign(move);
    for (const m of v.mines) {
      const ahead = (m.x - me.x) * dir;
      if (ahead > 0 && ahead < Math.abs(move) + 3) move = dir * Math.max(0, ahead - 3.2);
    }
  }
  move = Math.max(-v.fuel, Math.min(v.fuel, r1(move)));
  // the world as it will be after the move
  const drive = move ? simulateDrive(v.world, v.slot, move, v.fuel) : null;
  const tanks = v.world.tanks.map((t, i) => (i === v.slot && drive ? { ...t, x: drive.x, y: drive.y } : t));
  const world: TrWorld = { ...v.world, tanks };
  const pos = tanks[v.slot];

  // ---------------------------------------------------------------- weapon
  const hp = v.health[v.slot];
  const st = STYLE[preset];
  if (has(v, 'shield') && v.shield[v.slot] <= 0) {
    const want = preset === 'turtle' ? hp < 75 && (v.hurt || roll < 0.4) : preset === 'tactician' ? hp < 40 && roll < 0.5 : preset === 'sniper' ? hp < 20 && roll < 0.3 : hp < 25 && roll < 0.3;
    if (want) return { move, weapon: 'shield', angle: 90, power: 0 };
  }
  const tgt = tanks[target];
  const tDist = Math.abs(tgt.x - pos.x);
  // laser: direct line of sight within range
  if (has(v, 'laser') && tDist < TR_LASER_RANGE - 2) {
    let ang = Math.atan2(tgt.y + TR_HIT_Y - (pos.y + 1.4), tgt.x - pos.x) * 180 / Math.PI;
    if (ang < -90) ang += 360;
    ang = Math.max(TR_ANGLE_MIN, Math.min(TR_ANGLE_MAX, ang));
    const hit = traceLaser(world, v.slot, ang);
    const clean = hit.kind === 'tank' && hit.tank === target;
    const want = preset === 'opportunist' || (preset === 'bruiser' && tDist < 35) || ((preset === 'tactician' || preset === 'sniper') && v.health[target] <= 30) || (preset === 'turtle' && roll < 0.3);
    if (clean && want) return { move, weapon: 'laser', angle: r1(Math.max(TR_ANGLE_MIN, Math.min(TR_ANGLE_MAX, ang + noiseA * st.sa * 0.3))), power: 100 };
  }
  let weapon: TrWeaponId = 'shell';
  let aimX = tgt.x, aimY = tgt.y + TR_HIT_Y;
  const pair = enemies.find((a) => enemies.some((b) => b.i !== a.i && Math.abs(tanks[a.i].x - tanks[b.i].x) < 10));
  if (has(v, 'cluster') && pair && preset !== 'sniper' && preset !== 'turtle') {
    weapon = 'cluster';
    const other = enemies.filter((b) => b.i !== pair.i && Math.abs(tanks[pair.i].x - tanks[b.i].x) < 10)[0];
    aimX = (tanks[pair.i].x + tanks[other.i].x) / 2;
  } else if (has(v, 'heavy') && (preset === 'bruiser' || (preset === 'tactician' && v.health[target] > 34 && roll < 0.5) || (preset === 'turtle' && tDist < 30) || (preset === 'opportunist' && v.health[target] > 34 && v.health[target] < 50))) weapon = 'heavy';
  else if (has(v, 'rocket') && ((preset === 'sniper' && (Math.abs(v.wind) > 3.5 || tDist > 85)) || (preset === 'tactician' && Math.abs(v.wind) > 5) || (preset === 'opportunist' && roll < 0.15))) weapon = 'rocket';
  else if (has(v, 'mine') && preset === 'turtle' && tDist < 40) { weapon = 'mine'; aimX = pos.x + (tgt.x - pos.x) * 0.45; aimY = NaN; }
  else if (has(v, 'mine') && preset === 'tactician' && tDist < 30 && roll < 0.3) { weapon = 'mine'; aimX = pos.x + (tgt.x - pos.x) * 0.5; aimY = NaN; }

  const aim = searchAim(world, { ...v, wind: v.wind + noiseW * st.sw }, weapon, target, aimX, aimY, st, preset === 'sniper');
  const angle = Math.max(TR_ANGLE_MIN, Math.min(TR_ANGLE_MAX, aim.angle + noiseA * st.sa));
  const power = Math.max(5, Math.min(100, aim.power + noiseP * st.sp));
  return { move, weapon, angle: r1(angle), power: r1(power) };
}

/** Grid search over (angle, power) with the current wind, then a fine pass around the best candidate. */
function searchAim(world: TrWorld, v: TrBotView, weapon: TrWeaponId, target: number, ax: number, ay: number, st: Style, bothArcs: boolean) {
  const w = TR_WEAPON_DEFS[weapon === 'cluster' ? 'shell' : weapon];
  const me = world.tanks[v.slot];
  const right = ax >= me.x;
  const err = (a: number, p: number) => {
    const h = traceShot(world, v.slot, w, a, p, v.powerScale, v.wind);
    if (h.kind === 'out' || h.kind === 'timeout') return 1e4 + Math.abs(h.x - ax);
    let e: number;
    if (Number.isNaN(ay)) e = Math.abs(h.x - ax);
    else if (h.kind === 'tank' && h.tank === target) e = 0;
    else e = Math.hypot(h.x - ax, (h.y - ay) * 0.7);
    const R = (weapon === 'cluster' ? 6 : w.radius) + 1.5;
    world.tanks.forEach((t, i) => {
      if (!t.alive || (i !== v.slot && t.team !== v.team)) return;
      const d = Math.hypot(h.x - t.x, h.y - (t.y + TR_HIT_Y));
      if (d < R) e += (R - d) * (i === v.slot ? 30 : 15) + 20;
    });
    return e;
  };
  const ranges: [number, number][] = [[st.lo, st.hi]];
  if (bothArcs) ranges.push([10, 30]);
  let best = { angle: right ? 45 : 135, power: 70, e: Infinity };
  for (const [lo, hi] of ranges) {
    for (let a = lo; a <= hi + 1e-9; a += st.step) {
      const ang = right ? a : 180 - a;
      for (let p = 12; p <= 100; p += 3) {
        const e = err(ang, p);
        if (e < best.e - 1e-9) best = { angle: ang, power: p, e };
      }
    }
  }
  const b0 = { ...best };
  for (let da = -2; da <= 2; da += 0.5) for (let dp = -2.5; dp <= 2.5; dp += 0.5) {
    const a = b0.angle + da, p = b0.power + dp;
    if (a < 0 || a > 180 || p < 5 || p > 100) continue;
    const e = err(a, p);
    if (e < best.e - 1e-9) best = { angle: a, power: p, e };
  }
  void TR_WIDTH;
  return best;
}
