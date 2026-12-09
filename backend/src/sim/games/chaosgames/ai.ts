/**
 * CHAOS GAMES built in driver. Reads ONLY the observation (ChaosGamesMatch.observe): platform and obstacle schedules are
 * part of it (they are visible machinery), so the driver predicts where things will be when it gets there.
 */
import type { Rng } from '../../rng';
import { CG_GRAVITY, CG_JUMP_VY, CG_SPEED, type CgPlan, type CgStrategy } from './types';

interface Plat { id: number; kind: string; shape: string; x: number; y: number; z: number; w: number; d: number; r: number; r0: number; vx: number; vz: number; state: string; ring?: number; motion?: { type: string; R?: number; omega: number; phase: number; amp?: number; ax?: string } }
interface Obs {
  round: { type: string; phase: string; mini: { kind: string } | null };
  course: { finish_z?: number; top?: number; radius?: number };
  you: { slot: number; x: number; y: number; z: number; yaw: number; grounded: boolean; on: number; stunned: boolean; dive_ready: boolean; push_ready: boolean; qualified: boolean; respawning: boolean; alive: boolean };
  platforms: Plat[];
  obstacles: { id: number; kind: string; x: number; y: number; z: number; angle?: number; angular_speed?: number; length?: number; centred?: boolean; high?: boolean; half_width?: number; half_depth?: number; velocity_x?: number; amplitude?: number; r?: number }[];
  others: { slot: number; x: number; y: number; z: number; qualified: boolean }[];
}
type Out = Omit<CgPlan, 'seq'>;
const AIR = (2 * CG_JUMP_VY) / CG_GRAVITY;
const STYLE: Record<string, { risk: number; push: number }> = { balanced: { risk: 0.5, push: 0.5 }, daredevil: { risk: 0.9, push: 0.6 }, careful: { risk: 0.2, push: 0.3 }, brawler: { risk: 0.6, push: 1 } };

/** position of a moving platform `dt` seconds from now (from its visible motion) */
function ahead(p: Plat, dt: number): { x: number; z: number } {
  if (!p.motion) return { x: p.x, z: p.z };
  return { x: p.x + p.vx * dt, z: p.z + p.vz * dt };
}

export function cgDrive(o: Obs, strat: CgStrategy, rng: Rng): Out {
  const plan: Out = { move: null, goto: null, jump: false, autoJump: true, dive: false, push: false };
  const r1 = rng(), r2 = rng();
  const me = o.you;
  if (!me || !me.alive || me.qualified || me.respawning || o.round.phase !== 'play') return plan;
  const st = STYLE[strat.preset] ?? STYLE.balanced;
  const skill = Math.max(0.2, Math.min(1, strat.skill));
  const sloppy = r1 > 0.55 + skill * 0.45; // low skill sometimes misses a timing
  switch (o.round.type) {
    case 'dash': return dash(o, plan, st, sloppy, r2);
    case 'tower': return tower(o, plan, sloppy);
    case 'arena': return arena(o, plan, st, r1, r2);
    default: return grand(o, plan, st, sloppy, r2);
  }
}

function lowBarThreat(o: Obs, me: Obs['you'], within = 1.6): { low: boolean; high: boolean } {
  let low = false, high = false;
  for (const b of o.obstacles) {
    if ((b.kind !== 'bar' && b.kind !== 'sweeper') || b.angle === undefined) continue;
    if (Math.abs(b.y - me.y - 0.55) > 0.6 && !(b.high && Math.abs(b.y - me.y - 1.3) < 0.4)) continue;
    // check distance from me to the arm now and a moment later
    for (const dt of [0, 0.12, 0.24]) {
      const a = b.angle + (b.angular_speed ?? 0) * dt, cx = Math.cos(a), cz = Math.sin(a), L = b.length ?? 0;
      const ax = b.centred ? b.x - cx * L : b.x, az = b.centred ? b.z - cz * L : b.z, bx = b.x + cx * L, bz = b.z + cz * L;
      const sx = bx - ax, sz = bz - az, f = Math.max(0, Math.min(1, ((me.x - ax) * sx + (me.z - az) * sz) / (sx * sx + sz * sz)));
      const d = Math.hypot(me.x - (ax + sx * f), me.z - (az + sz * f));
      if (d < within) { if (b.high) high = true; else low = true; }
    }
  }
  return { low, high };
}

function dash(o: Obs, plan: Out, st: { risk: number }, sloppy: boolean, r2: number): Out {
  const me = o.you;
  const finish = o.course.finish_z ?? 100;
  let tx = me.x, tz = me.z + 8;
  const cur = o.platforms.find((p) => p.id === me.on) ?? o.platforms.filter((p) => p.shape === 'box' && Math.abs(me.z - p.z) <= p.d / 2 + 0.2 && Math.abs(me.x - p.x) <= p.w / 2 + 0.3)[0];
  const next = o.platforms.filter((p) => p.shape === 'box' && p.z - p.d / 2 > (cur ? cur.z + cur.d / 2 - 0.05 : me.z)).sort((a, b) => a.z - b.z)[0];
  if (cur && next) {
    const edge = cur.z + cur.d / 2, gap = next.z - next.d / 2 - edge;
    if (gap > 0.3) {
      // a gap ahead: line up with where the next platform will be when we land
      const tLand = (edge - me.z) / CG_SPEED + AIR;
      const np = ahead(next, tLand);
      const lim = next.w / 2 - 0.5;
      const aligned = Math.abs(np.x - me.x) < lim;
      tx = Math.max(cur.x - cur.w / 2 + 0.6, Math.min(cur.x + cur.w / 2 - 0.6, np.x));
      // run through only when lined up with where the platform will be; otherwise hold short of the edge and shift across
      if (aligned || sloppy) { tz = next.z; plan.autoJump = true; }
      else { tz = edge - 0.7; plan.autoJump = false; }
    } else tx = next.x * 0.5 + me.x * 0.5;
  }
  // hammers and walls ahead
  const hz = o.obstacles.filter((b) => (b.kind === 'hammer' || b.kind === 'wall') && b.z > me.z - 0.5 && b.z - me.z < 6).sort((a, b) => a.z - b.z);
  if (hz.length) {
    const z0 = hz[0].z;
    const row = hz.filter((b) => Math.abs(b.z - z0) < 0.2);
    const tArr = Math.max(0.05, (z0 - me.z) / CG_SPEED);
    const pred = row.map((b) => ({ x: b.x + (b.velocity_x ?? 0) * tArr, hw: (b.half_width ?? 1) + 0.9 }));
    // pick the lane farthest from every predicted head
    let bestX = me.x, bestS = -1e9;
    for (let x = -5; x <= 5; x += 0.5) {
      const s = Math.min(...pred.map((p) => Math.abs(x - p.x) - p.hw)) - Math.abs(x - me.x) * 0.08;
      if (s > bestS) { bestS = s; bestX = x; }
    }
    tx = bestX;
    if (bestS < 0.2 && z0 - me.z < 2.2 && st.risk < 0.95) tz = me.z - 0.3; // hold back, let it pass
  }
  if (me.stunned) plan.jump = false;
  plan.goto = [tx + (r2 - 0.5) * 0.4, Math.min(finish + 4, tz)];
  return plan;
}

function tower(o: Obs, plan: Out, sloppy: boolean): Out {
  const me = o.you;
  plan.autoJump = (o.platforms.find((p) => p.id === me.on)?.shape ?? '') === 'ring' && Math.hypot(me.x, me.z) < 6.6;
  const lvl = o.platforms.filter((p) => p.y > me.y + 0.4 && p.y < me.y + 1.6 && p.state === 'solid');
  const cur = o.platforms.find((p) => p.id === me.on);
  const tJump = AIR * 0.75;
  let best: { p: Plat; x: number; z: number; d: number } | null = null;
  for (const p of lvl) {
    const at = ahead(p, tJump);
    let px = at.x, pz = at.z;
    if (p.shape === 'ring') { const a = Math.atan2(me.z, me.x), rr = Math.max(p.r0 + 0.8, Math.min(p.r - 0.8, Math.hypot(me.x, me.z))); px = Math.cos(a) * rr; pz = Math.sin(a) * rr; }
    const d = Math.hypot(px - me.x, pz - me.z);
    if (!best || d < best.d) best = { p, x: px, z: pz, d };
  }
  const th = lowBarThreat(o, me, 1.8);
  if (best) {
    const reach = 2.6;
    if (best.d < reach && me.grounded && !sloppy) { plan.jump = true; plan.autoJump = false; plan.goto = [best.x, best.z]; return plan; }
    // move to the point of my platform nearest to where the target will pass
    let gx = best.x, gz = best.z;
    if (cur && cur.shape === 'disc') { const dx = gx - cur.x, dz = gz - cur.z, dd = Math.hypot(dx, dz) || 1, rr = Math.min(dd, cur.r - 0.45); gx = cur.x + (dx / dd) * rr + cur.vx * 0.3; gz = cur.z + (dz / dd) * rr + cur.vz * 0.3; }
    else if (cur && cur.shape === 'ring') { const a = Math.atan2(gz, gx), rr = Math.max(cur.r0 + 0.5, Math.min(cur.r - 0.5, Math.hypot(gx, gz))); gx = Math.cos(a) * rr; gz = Math.sin(a) * rr; }
    plan.goto = [gx, gz];
  } else if (cur) plan.goto = [cur.x + cur.vx * 0.3, cur.z + cur.vz * 0.3];
  if (th.low && me.grounded) plan.jump = true;
  return plan;
}

function arena(o: Obs, plan: Out, st: { push: number }, r1: number, r2: number): Out {
  const me = o.you;
  plan.autoJump = false;
  const kind = o.round.mini?.kind ?? 'lava';
  const tiles = o.platforms.filter((p) => p.kind === 'hex');
  const here = tiles.find((p) => p.id === me.on);
  const good = (p: Plat) => p.state === 'solid';
  const dist = (p: Plat) => Math.hypot(p.x - me.x, p.z - me.z);
  if (kind === 'tiles') {
    // keep moving onto fresh tiles, prefer ones with fresh neighbours (toward the centre)
    // hop to an adjacent fresh tile that has the most fresh neighbours and the fewest rivals around it
    const adj = (p: Plat, q: Plat) => Math.hypot(p.x - q.x, p.z - q.z) < 3.4;
    const crowd = (p: Plat) => o.others.filter((b) => Math.hypot(b.x - p.x, b.z - p.z) < 3.2).length;
    const cands = tiles.filter((p) => good(p) && p.id !== me.on && dist(p) < 3.6);
    const scored = cands.map((p) => ({ p, s: -tiles.filter((q) => q !== p && good(q) && adj(p, q)).length * 1.2 + crowd(p) * 2 + Math.hypot(p.x, p.z) * 0.08 + r1 * 0.5 })).sort((a, b) => a.s - b.s);
    let t = scored[0]?.p;
    if (!t) t = tiles.filter(good).sort((a, b) => dist(a) - dist(b))[0];
    if (t) { plan.goto = [t.x, t.z]; if (dist(t) > 3.6 && me.grounded) plan.jump = true; }
    void r2;
    return plan;
  }
  if (kind === 'clash') {
    const safe = tiles.filter(good).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
    const target = safe[Math.min(safe.length - 1, Math.floor(r1 * 3))];
    if (target) plan.goto = [target.x * 0.6, target.z * 0.6];
    const foe = o.others.filter((b) => Math.hypot(b.x - me.x, b.z - me.z) < 1.5).sort((a, b) => Math.hypot(b.x, b.z) - Math.hypot(a.x, a.z))[0];
    if (foe && r2 < st.push) { plan.goto = [foe.x, foe.z]; plan.push = true; }
    return plan;
  }
  // floor is lava: stay on a tile that is solid and not about to burn
  if (here && good(here)) { plan.goto = [here.x + (r1 - 0.5) * 0.8, here.z + (r2 - 0.5) * 0.8]; return plan; }
  const safe = tiles.filter(good).sort((a, b) => dist(a) - dist(b))[0];
  if (safe) { plan.goto = [safe.x, safe.z]; if (dist(safe) > 2.2 && me.grounded) plan.jump = true; }
  return plan;
}

function grand(o: Obs, plan: Out, st: { push: number; risk: number }, sloppy: boolean, r2: number): Out {
  const me = o.you;
  const solid = o.platforms.filter((p) => p.state === 'solid');
  const maxR = Math.max(4, ...solid.map((p) => p.r - 1.2));
  // drift around a comfortable radius, away from bumpers and other runners at my edge side
  const a = Math.atan2(me.z, me.x) + 0.15;
  let rr = Math.min(maxR, 3 + st.risk * 2.5);
  for (const b of o.obstacles) if (b.kind === 'bumper' && Math.hypot(b.x - me.x, b.z - me.z) < 3) rr = Math.max(1.5, rr - 2);
  plan.goto = [Math.cos(a) * rr, Math.sin(a) * rr];
  const th = lowBarThreat(o, me, 1.7);
  if (th.low && me.grounded && !sloppy) plan.jump = true;
  if (th.high && me.dive_ready && !sloppy) { plan.dive = true; plan.goto = [me.x * 0.4, me.z * 0.4]; }
  const foe = o.others.filter((b) => Math.hypot(b.x - me.x, b.z - me.z) < 1.5)[0];
  if (foe && me.push_ready && r2 < st.push) { plan.goto = [foe.x, foe.z]; plan.push = true; }
  return plan;
}
