/**
 * KART RIOT built in driver. It reads ONLY the observation an external agent receives (KartMatch.observe), so house
 * karts, builtin karts and timed out externals all play the same game with the same information.
 */
import type { Rng } from '../../rng';
import type { KrPlan, KrStrategy } from './types';

interface ObsKart { slot: number; team: number; x: number; z: number; speed: number; hp: number; item: string | null; wrecked: boolean; carrying: string | null; distance: number; is_enemy: boolean; shield: boolean }
interface Obs {
  stage: { type: string; phase: string; time_left: number };
  arena: { width: number; depth: number; ring_radius: number | null; crates: { id: number; x: number; z: number; ready: boolean }[]; bases: { team: number; x: number; z: number }[] | null; crown: { x: number; z: number; state: string; carrier: number } | null };
  flags: { team: number; x: number; z: number; state: string; carrier: number }[] | null;
  you: { slot: number; team: number; x: number; z: number; yaw: number; hp: number; item: string | null; alive: boolean; wrecked: boolean; carrying: string | null };
  karts: ObsKart[];
  projectiles: { kind: string; x: number; z: number; targeting_you: boolean }[];
}

const STYLE: Record<KrStrategy['preset'], { crate: number; aggro: number; defend: boolean }> = {
  balanced: { crate: 26, aggro: 1, defend: false },
  hunter: { crate: 14, aggro: 1.4, defend: false },
  collector: { crate: 40, aggro: 0.8, defend: false },
  guardian: { crate: 18, aggro: 1, defend: true },
};

const plan = (p: Partial<KrPlan>): KrPlan => ({ goto: null, chase: null, throttle: 1, fire: 'auto', ...p });
const d2 = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);

export function krDrive(o: Obs, strat: KrStrategy, rng: Rng): KrPlan {
  const j1 = rng(), j2 = rng(), j3 = rng(); // fixed rng use per call
  const me = o.you;
  if (!me || !me.alive || me.wrecked || o.stage.phase !== 'play') return plan({});
  const st = STYLE[strat.preset] ?? STYLE.balanced;
  const skill = Math.max(0.2, Math.min(1, strat.skill));
  const A = o.arena;
  const enemies = o.karts.filter((k) => k.is_enemy && !k.wrecked);
  const mates = o.karts.filter((k) => !k.is_enemy && !k.wrecked && k.slot !== me.slot);
  const ring = A.ring_radius;
  const inside = (x: number, z: number) => ring === null || Math.hypot(x, z) < ring - 3;
  const crate = (maxD: number) => A.crates.filter((c) => c.ready && inside(c.x, c.z)).map((c) => ({ c, d: d2(c.x, c.z, me.x, me.z) })).filter((x) => x.d < maxD).sort((a, b) => a.d - b.d)[0]?.c;
  // a sloppy driver sometimes wanders for a tick
  if (j1 > 0.55 + skill * 0.45) {
    const a = j2 * Math.PI * 2, r = Math.min(A.width, A.depth) * 0.3;
    return plan({ goto: [Math.cos(a) * r, Math.sin(a) * r] });
  }
  // the ring always comes first
  if (ring !== null && Math.hypot(me.x, me.z) > ring - 4) {
    const k = Math.max(0, ring - 9) / Math.max(1, Math.hypot(me.x, me.z));
    return plan({ goto: [me.x * k, me.z * k] });
  }
  const pickTarget = (from: { x: number; z: number }, maxD = 1e9) => enemies
    .map((e) => ({ e, s: d2(e.x, e.z, from.x, from.z) / st.aggro + e.hp * 0.08 - (e.carrying ? 25 : 0) + (e.shield ? 12 : 0) + (inside(e.x, e.z) ? 0 : 40) }))
    .filter((x) => d2(x.e.x, x.e.z, from.x, from.z) < maxD).sort((a, b) => a.s - b.s)[0]?.e;
  const hunt = (): KrPlan => {
    if (!me.item) { const c = crate(st.crate); if (c) return plan({ goto: [c.x, c.z] }); }
    const t = pickTarget(me);
    if (t) {
      // mines: lead the chaser instead of chasing
      if (me.item === 'mine' && t.distance < 20) return plan({ goto: flee(me, enemies, A, j3) });
      return plan({ chase: t.slot });
    }
    const c = crate(80);
    if (c) return plan({ goto: [c.x, c.z] });
    return plan({ goto: [(j2 - 0.5) * A.width * 0.5, (j3 - 0.5) * A.depth * 0.5] });
  };
  switch (o.stage.type) {
    case 'crown': {
      const cr = A.crown;
      if (me.carrying === 'crown') return plan({ goto: flee(me, enemies, A, j3) });
      if (!cr) return hunt();
      if (cr.carrier < 0) {
        const dc = d2(cr.x, cr.z, me.x, me.z);
        if (!me.item && dc > 22) { const c = crate(12); if (c) return plan({ goto: [c.x, c.z] }); }
        return plan({ goto: [cr.x, cr.z] });
      }
      if (cr.carrier === me.slot) return plan({ goto: flee(me, enemies, A, j3) });
      if (!me.item) { const c = crate(10); if (c) return plan({ goto: [c.x, c.z] }); }
      return plan({ chase: cr.carrier });
    }
    case 'flag': {
      const flags = o.flags ?? [];
      const mine = flags.find((f) => f.team === me.team), theirs = flags.find((f) => f.team !== me.team);
      const base = A.bases?.find((b) => b.team === me.team), enemyBase = A.bases?.find((b) => b.team !== me.team);
      if (!mine || !theirs || !base || !enemyBase) return hunt();
      if (me.carrying === 'flag') {
        if (mine.state === 'home') return plan({ goto: [base.x, base.z] });
        if (mine.state === 'carried' && mine.carrier >= 0 && d2(mine.x, mine.z, me.x, me.z) < 22) return plan({ chase: mine.carrier });
        return plan({ goto: [base.x + Math.sign(-base.x) * 4, base.z + (j2 - 0.5) * 10] });
      }
      if (mine.state === 'dropped' && d2(mine.x, mine.z, me.x, me.z) < 45) return plan({ goto: [mine.x, mine.z] });
      // our flag is being carried off: everyone but the far raiders hunts the carrier
      if (mine.state === 'carried' && mine.carrier >= 0 && (st.defend || d2(mine.x, mine.z, me.x, me.z) < 55)) return plan({ chase: mine.carrier });
      const team = [me, ...mates].map((k) => k.slot).sort((a, b) => a - b);
      const defender = st.defend || (team.length >= 3 && team[0] === me.slot);
      const offensive = !!me.item && me.item !== 'shield' && me.item !== 'mine' && me.item !== 'nitro';
      // fight on the way: an armed kart takes on any enemy in reach
      const brawl = pickTarget(me, offensive ? 22 : 9);
      if (brawl && (offensive || brawl.carrying)) return plan({ chase: brawl.slot });
      if (!me.item) { const c = crate(defender ? 14 : 16); if (c) return plan({ goto: [c.x, c.z] }); }
      if (defender) {
        const threat = pickTarget(base, 30);
        if (threat) return plan({ chase: threat.slot });
        const a = (j2 - 0.5) * 2.2;
        return plan({ goto: [base.x + Math.sign(-base.x) * (8 + j3 * 6) * Math.cos(a), base.z + 10 * Math.sin(a)], throttle: 0.75 });
      }
      if (theirs.state === 'carried' && theirs.carrier >= 0) {
        // escort: hit whoever is closest to our carrier
        const car = o.karts.find((k) => k.slot === theirs.carrier);
        const t = car ? pickTarget(car, 30) : null;
        if (t) return plan({ chase: t.slot });
        if (car) return plan({ goto: [car.x + Math.sign(base.x - car.x) * 5, car.z] });
      }
      return plan({ goto: [theirs.x, theirs.z] });
    }
    default:
      return hunt();
  }
}

/** pick a point that keeps the most distance from the enemies (for crown carriers and mine layers) */
function flee(me: { x: number; z: number }, enemies: ObsKart[], A: Obs['arena'], jit: number): [number, number] {
  const ring = A.ring_radius;
  let best: [number, number] = [0, 0], bs = -1e9;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + jit * 0.5;
    const r = 13;
    let x = me.x + Math.cos(a) * r, z = me.z + Math.sin(a) * r;
    x = Math.max(-A.width / 2 + 5, Math.min(A.width / 2 - 5, x)); z = Math.max(-A.depth / 2 + 5, Math.min(A.depth / 2 - 5, z));
    if (ring !== null && Math.hypot(x, z) > ring - 4) continue;
    let md = 1e9;
    for (const e of enemies) md = Math.min(md, d2(e.x, e.z, x, z) - (e.distance < 10 ? 0 : 3));
    const centre = -Math.hypot(x, z) * 0.15;
    const sc = Math.min(md, 40) + centre;
    if (sc > bs) { bs = sc; best = [Math.round(x * 100) / 100, Math.round(z * 100) / 100]; }
  }
  return best;
}
