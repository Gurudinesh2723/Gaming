/**
 * SURVIVAL CROWN built in driver. It reads ONLY the observation an external agent receives (SurvivalMatch.observe), so house
 * agents, builtin agents and timed out externals all play the same game with the same information.
 */
import type { Rng } from '../../rng';
import type { ScPlan, ScStrategy } from './types';

interface Obs {
  round: { type: string; phase: string; time_left: number; keep: number; alive: number; firing_allowed_in: number };
  arena: { radius: number; zone: { radius: number; damage_per_sec: number; next_radius?: number; next_in?: number } | null; crown: { x: number; z: number; r: number } | null };
  you: { slot: number; x: number; z: number; hp: number; shield: number; weapon: number; armor: number; medkits: number; dash_ready: boolean; healing: boolean; hit_recently: boolean; target: number; alive: boolean; drop_lane?: [number, number]; crown_meter: number };
  enemies: { slot: number; x: number; z: number; distance: number; hp: number; shield: number; weapon: number; is_your_target: boolean; firing: boolean }[];
  pickups: { id: number; kind: string; x: number; z: number; distance: number }[];
  meteors: { x: number; z: number; r: number; impact_in: number }[];
  uplinks: { id: number; x: number; z: number; r: number; holder: number }[];
  incoming: { x: number; z: number; dx: number; dz: number }[];
}

const STYLE: Record<ScStrategy['preset'], { range: number; engage: number; loot: number; retreat: number }> = {
  balanced: { range: 15, engage: 22, loot: 0.6, retreat: 35 },
  hunter: { range: 11, engage: 30, loot: 0.3, retreat: 22 },
  survivor: { range: 19, engage: 15, loot: 0.6, retreat: 50 },
  scavenger: { range: 16, engage: 16, loot: 1, retreat: 40 },
};

export function scDrive(o: Obs, strat: ScStrategy, rng: Rng): ScPlan {
  const plan: ScPlan = { move: null, goto: null, aim: null, fire: false, use: 'none', land: null };
  const st = STYLE[strat.preset] ?? STYLE.balanced;
  const skill = Math.max(0.2, Math.min(1, strat.skill));
  const me = o.you;
  const jitter = rng(), jitter2 = rng(); // fixed rng use per call
  if (!me || !me.alive) return plan;
  // drop zone: pick the landing point before the pods fall (the most useful gear near the lane)
  if (o.round.type === 'drop' && o.round.phase !== 'play' && me.drop_lane) {
    const [lx, lz] = me.drop_lane;
    const pref = (k: string) => (k === 'weapon' ? 0 : k === 'armor' ? 3 : k === 'shield' ? 5 : 7);
    const best = o.pickups.map((p) => ({ p, d: Math.hypot(p.x - lx, p.z - lz) + pref(p.kind) })).filter((x) => Math.hypot(x.p.x - lx, x.p.z - lz) < 14).sort((a, b) => a.d - b.d)[0];
    plan.land = best ? [best.p.x, best.p.z] : [lx, lz];
    return plan;
  }
  if (o.round.phase !== 'play') return plan;
  const dist0 = Math.hypot(me.x, me.z);
  // 1. meteors: leave the warning circle (dash if impact is close)
  for (const m of o.meteors) {
    const d = Math.hypot(me.x - m.x, me.z - m.z);
    if (d < m.r + 1.4) {
      const ax = me.x - m.x || 0.1, az = me.z - m.z;
      plan.move = norm(ax, az);
      if (m.impact_in < 0.7 && me.dash_ready) plan.use = 'dash';
      return withFire(plan, o, me, st, skill);
    }
  }
  // 2. storm: get inside the next safe radius with a margin
  const zone = o.arena.zone;
  if (zone) {
    const safe = Math.min(zone.radius, zone.next_in !== undefined && zone.next_in < 7 && zone.next_radius !== undefined ? zone.next_radius : zone.radius) - 2.5;
    if (dist0 > safe) {
      const k = Math.max(0, safe * 0.55) / Math.max(1, dist0);
      plan.goto = [me.x * k, me.z * k];
      if (dist0 > zone.radius && me.dash_ready && jitter < 0.3) plan.use = 'dash';
      return withFire(plan, o, me, st, skill);
    }
  }
  // 3. heal when safe
  const close = o.enemies.filter((e) => e.distance < 12);
  if (me.hp < 50 && me.medkits > 0 && !me.healing && close.length === 0) { plan.use = 'medkit'; }
  // 4. choose a target
  const ranked = o.enemies.filter((e) => e.distance <= st.engage || e.is_your_target || e.firing)
    .map((e) => ({ e, s: e.distance + (e.hp + e.shield) * 0.08 - (e.is_your_target ? 25 : 0) - (e.firing ? 4 : 0) }))
    .sort((a, b) => a.s - b.s);
  const tgt = ranked[0]?.e;
  const weak = me.hp + me.shield < st.retreat;
  // 5. pickups worth taking
  const want = (k: string) => (k === 'weapon' && me.weapon < 3) || (k === 'armor' && me.armor < 2) || (k === 'medkit' && me.medkits < 2) || (k === 'shield' && me.shield < 40);
  const loot = o.pickups.filter((p) => want(p.kind)).sort((a, b) => a.distance - b.distance)[0];
  if (tgt) {
    plan.aim = tgt.slot;
    plan.fire = o.round.firing_allowed_in <= 0 && tgt.distance <= 27;
    const range = st.range + (me.weapon - tgt.weapon) * -1.5;
    if (weak && tgt.distance < 18) {
      // fall back toward cover direction away from the target, still shooting
      plan.move = norm(me.x - tgt.x, me.z - tgt.z);
      if (me.hit_recently && me.dash_ready && jitter < 0.5 * skill) plan.use = 'dash';
    } else if (loot && loot.distance < 6 && st.loot > 0.5) {
      plan.goto = [loot.x, loot.z];
    } else if (tgt.distance > range + 3) {
      plan.goto = [tgt.x, tgt.z];
    } else {
      // strafe around the target at the preferred range
      const ax = tgt.x - me.x, az = tgt.z - me.z, d = Math.hypot(ax, az) || 1;
      const side = (Math.floor(jitter2 * 2) * 2 - 1);
      const back = tgt.distance < range - 4 ? -0.7 : 0.15;
      plan.move = norm((-az / d) * side + (ax / d) * back, (ax / d) * side + (az / d) * back);
      if (me.hit_recently && me.dash_ready && jitter < 0.35 * skill) plan.use = 'dash';
    }
    if (me.healing) plan.fire = false;
    return plan;
  }
  // 6. no target: objectives
  if (loot && (st.loot >= 0.6 || loot.distance < 12)) { plan.goto = [loot.x, loot.z]; return plan; }
  if (o.round.type === 'hunt') {
    const free = o.uplinks.filter((u) => u.holder !== me.slot).sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0];
    const mine = o.uplinks.find((u) => u.holder === me.slot);
    if (mine) { plan.goto = [mine.x + (jitter - 0.5) * 2, mine.z + (jitter2 - 0.5) * 2]; return plan; }
    if (free) { plan.goto = [free.x, free.z]; return plan; }
  }
  if (o.arena.crown) { const c = o.arena.crown; plan.goto = [c.x + (jitter - 0.5) * c.r, c.z + (jitter2 - 0.5) * c.r]; return plan; }
  // roam toward the middle ring, sweeping around
  const a = Math.atan2(me.z, me.x) + 0.6;
  const r = o.arena.radius * (zone ? Math.min(0.4, zone.radius / o.arena.radius * 0.5) : 0.4);
  plan.goto = [Math.cos(a) * r, Math.sin(a) * r];
  return plan;
}

function withFire(plan: ScPlan, o: Obs, me: Obs['you'], st: { engage: number }, skill: number): ScPlan {
  const t = o.enemies.filter((e) => e.distance <= Math.min(27, st.engage + 6)).sort((a, b) => a.distance - b.distance)[0];
  if (t && !me.healing && o.round.firing_allowed_in <= 0) { plan.aim = t.slot; plan.fire = skill > 0.3; }
  return plan;
}

function norm(x: number, z: number): [number, number] {
  const d = Math.hypot(x, z) || 1;
  return [Math.round((x / d) * 1000) / 1000, Math.round((z / d) * 1000) / 1000];
}
