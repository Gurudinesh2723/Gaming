/**
 * STORM ISLE built in driver. It reads ONLY the agent's view (view.ts, the same data as the JSON observation), so house
 * agents, builtin agents and timed out externals all play the same game. Presets change the landing (hot drop, edge
 * drop, towers), how eagerly it fights, how early it rotates and when it retreats.
 */
import type { Rng } from '../../rng';
import type { SiPlan, SiStrategy } from './types';
import type { SiView } from './view';

interface Style { nerve: number; engage: number; retreat: number; lootR: number; margin: number; supply: number; bounty: boolean; tower: boolean }
const STYLE: Record<SiStrategy['preset'], Style> = {
  balanced: { nerve: 1.25, engage: 34, retreat: 55, lootR: 60, margin: 14, supply: 0.5, bounty: false, tower: false },
  hotdrop: { nerve: 1.05, engage: 40, retreat: 45, lootR: 55, margin: 10, supply: 0.8, bounty: false, tower: false },
  edge: { nerve: 1.5, engage: 28, retreat: 70, lootR: 70, margin: 24, supply: 0.2, bounty: false, tower: false },
  hunter: { nerve: 1, engage: 46, retreat: 48, lootR: 50, margin: 12, supply: 0.6, bounty: true, tower: false },
  highground: { nerve: 1.15, engage: 44, retreat: 60, lootR: 55, margin: 18, supply: 0.4, bounty: false, tower: true },
};

const PREF_RANGE: Record<string, number> = { none: 1, pulse: 24, scatter: 8, rail: 50, blade: 1 };

export function siDrive(v: SiView, strat: SiStrategy, rng: Rng): SiPlan {
  const plan: SiPlan = { goto: null, stance: 'loot', target: null, use: 'none', use_at: null, weapon: null, land: null };
  const st = STYLE[strat.preset] ?? STYLE.balanced;
  const j1 = rng(), j2 = rng(); // fixed rng use per call: submissions never shift other streams
  const me = v.you;
  if (v.phase === 'intro' || v.phase === 'airship' || v.phase === 'glide') { if (v.drop && !v.drop.jumped) plan.land = v.drop.suggested; return plan; }
  if (v.phase !== 'play') return plan;
  const z = v.zone;
  const hpTot = me.hp + me.shield;
  const armed = me.weapon !== 'none';
  const has = (k: string) => me.items.some((i) => i.kind === k && i.count > 0);
  const enemies = v.enemies;
  const near = enemies[0];
  /** someone I can see is clearly closer to this loot: leave it to them (spreads agents over the chests) */
  const contested = (l: { x: number; z: number; distance: number }) => enemies.some((e) => Math.hypot(e.x - l.x, e.z - l.z) < l.distance - 3);
  // 1. collapse warning on my island: get off it (bridges, else grapple)
  if (me.collapse_in !== null) {
    const safe = v.grapple_points.find((g) => !v.warnings.some((w) => w.island === g.island));
    if ((me.route_blocked || me.collapse_in < 5) && safe && has('grapple')) { plan.use = 'grapple'; plan.use_at = [safe.x, safe.z]; return plan; }
    plan.goto = inward(me, z, 0.5);
    plan.stance = 'flee';
    return plan;
  }
  // 2. the storm: be inside the circle that matters (the next one when it closes soon) with a margin
  const soon = z.closing || z.timer < 18;
  const cx = soon ? z.next_x : z.x, cz = soon ? z.next_z : z.z, cr = soon ? z.next_r : z.r;
  const dc = Math.hypot(me.x - cx, me.z - cz);
  const margin = Math.min(st.margin, cr * 0.35);
  if (dc > cr - margin && (z.phase >= 1 || z.timer < 25)) {
    plan.goto = inward(me, { x: cx, z: cz, r: cr } as never, 0.55 + (j1 - 0.5) * 0.2);
    plan.stance = armed && near && near.distance < 30 ? 'fight' : 'loot';
    if (me.route_blocked && has('grapple')) { plan.use = 'grapple'; plan.use_at = null; plan.goto = null; }
    else if (me.in_storm && me.hp < 45 && has('medkit') && !me.healing) plan.use = 'medkit';
    return plan;
  }
  // 3. heal and recharge when nobody is close
  const close = enemies.filter((e) => e.distance < 22).length;
  if (!me.healing && me.hp < 60 && has('medkit') && close === 0) { plan.use = 'medkit'; plan.stance = 'hide'; }
  else if (!me.charging && me.shield < 26 && has('shield') && close === 0) { plan.use = 'shield'; plan.stance = 'hide'; }
  // 4. fights (an agent still gearing up avoids fights it did not start, unless the enemy is in its face)
  const geared = armed && (me.tier >= 2 || me.shield >= 25 || z.phase >= 2);
  const attacked = enemies.find((e) => e.attacking_you);
  const calm = !geared && !attacked && near && near.distance > (strat.preset === 'hotdrop' || strat.preset === 'hunter' ? 14 : 22);
  if (near && !calm) {
    if (!armed) {
      if (near.distance < 5) { plan.stance = 'fight'; plan.target = near.slot; return plan; }
      const l = v.loot.find((x) => x.kind !== 'vault' && x.ready_in <= 0 && (!x.opened || x.weapon) && !contested(x));
      if (l && l.distance < 45) { plan.goto = [l.x, l.z]; plan.stance = 'loot'; return plan; }
      plan.stance = 'flee';
      return plan;
    }
    if (hpTot < st.retreat && near.distance < 30 && near.hp + near.shield > hpTot * 0.7) {
      plan.stance = j2 < 0.5 ? 'hide' : 'flee';
      if (has('smoke') && near.distance < 25 && me.hp < 40 && plan.use === 'none') { plan.use = 'smoke'; plan.use_at = [me.x, me.z]; }
      plan.target = near.slot;
      return plan;
    }
    const pick = (st.bounty ? enemies.find((e) => e.bounty && e.distance < st.engage * 1.3) : undefined)
      ?? enemies.slice().sort((p, q) => (p.distance + (p.hp + p.shield) * 0.15) - (q.distance + (q.hp + q.shield) * 0.15))[0];
    // early on the field is busy gearing up: agents start fights only at short range, the storm makes them bolder
    const bold = [0.4, 0.55, 0.75, 0.9, 1, 1, 1, 1, 1][Math.max(0, Math.min(8, z.phase))];
    const reach = (me.weapon === 'rail' ? st.engage * 1.6 : me.weapon === 'scatter' || me.weapon === 'blade' ? Math.min(st.engage, 30) : st.engage) * bold;
    const power = (e: { hp: number; shield: number; weapon: string; tier: number }) => e.hp + e.shield + (e.weapon === 'none' ? 0 : 30 + e.tier * 12);
    const mine = power({ hp: me.hp, shield: me.shield, weapon: me.weapon, tier: me.tier });
    const attacker = attacked;
    const go = pick && (pick.attacking_you || pick.distance < 8 || (pick.distance <= reach && mine >= power(pick) * st.nerve));
    if (attacker && !go) {
      if (attacker.distance < Math.max(reach, 20) && mine >= power(attacker) * 0.8) { plan.target = attacker.slot; plan.stance = 'fight'; return plan; }
      plan.stance = 'hide'; plan.target = attacker.slot; return plan;
    }
    if (pick && go) {
      plan.target = pick.slot;
      plan.stance = 'fight';
      const spare = me.items.find((i) => i.kind === 'weapon');
      if (spare) {
        const want = pick.distance > 40 ? 'rail' : pick.distance < 12 ? 'scatter' : 'pulse';
        if (spare.weapon === want && me.weapon !== want) plan.weapon = spare.slot;
      }
      if (st.tower && me.weapon === 'rail' && !me.on_tower) {
        const tw = v.cover.find((c) => c.kind === 'tower');
        if (tw && Math.hypot(tw.x - me.x, tw.z - me.z) < 30) plan.goto = [tw.x, tw.z];
      }
      if (plan.use === 'none' && has('smoke') && hpTot < 50 && pick.distance < 20 && j1 < 0.3) { plan.use = 'smoke'; plan.use_at = [pick.x, pick.z]; }
      return plan;
    }
  }
  // 5. loot: weapons first, then upgrades, supply drops and the open vault
  const supply = v.loot.find((l) => (l.kind === 'supply' || l.kind === 'vault') && !l.opened && l.ready_in < 8 && l.distance < 110 * st.supply + 20);
  if (supply && armed && hpTot > 70) { plan.goto = [supply.x, supply.z]; plan.stance = 'fight'; return plan; }
  const needLoot = !armed || me.tier < 2 || me.items.length < 2 || me.shield < 25;
  if (needLoot) {
    const l = v.loot.find((x) => x.kind !== 'vault' && x.kind !== 'supply' && x.ready_in <= 0 && x.distance < st.lootR && (!x.opened || x.weapon || x.items.length) && !contested(x));
    if (l) { plan.goto = [l.x, l.z]; plan.stance = 'loot'; return plan; }
  }
  // 6. scanner when the field is quiet late in the storm
  if (plan.use === 'none' && z.phase >= 3 && enemies.length === 0 && has('scanner') && j1 < 0.12) plan.use = 'scanner';
  // 7. towers for long rails, else roam inside the next circle on a personal bearing
  if (st.tower && me.weapon === 'rail' && !me.on_tower) {
    const tw = v.cover.find((c) => c.kind === 'tower');
    if (tw) { plan.goto = [tw.x, tw.z]; plan.stance = 'fight'; return plan; }
  }
  if (me.on_tower && st.tower && me.weapon === 'rail' && dc < cr - margin) { plan.stance = 'fight'; plan.goto = [me.x, me.z]; return plan; }
  // safe and geared: hold a spot near where you are (behind cover), drifting only as the circle demands
  if (armed && dc < cr * 0.7 && v.cover.length && j2 < 0.85) {
    const c = v.cover[Math.floor(j1 * Math.min(3, v.cover.length))];
    if (c.kind !== 'tower' || st.tower) { plan.goto = [c.x, c.z]; plan.stance = 'hide'; return plan; }
  }
  const ang = ((me.slot * 2.399) % (Math.PI * 2)) + z.phase * 0.7;
  const rr = (z.next_r * (0.25 + 0.4 * ((me.slot * 0.618) % 1)));
  plan.goto = [round1(z.next_x + Math.cos(ang) * rr), round1(z.next_z + Math.sin(ang) * rr)];
  plan.stance = 'loot';
  return plan;
}

function inward(me: { x: number; z: number }, z: { x: number; z: number; r: number }, f: number): [number, number] {
  const dx = me.x - z.x, dz = me.z - z.z, d = Math.hypot(dx, dz) || 1;
  const k = Math.min(d, z.r * Math.max(0.1, Math.min(0.8, f)));
  return [round1(z.x + (dx / d) * k), round1(z.z + (dz / d) * k)];
}
const round1 = (v: number) => Math.round(v * 10) / 10 || 0;
