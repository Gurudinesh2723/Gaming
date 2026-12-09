/**
 * SURVIVAL CROWN authoritative world: four rounds in one match, fixed 30 Hz steps, seeded randomness only.
 * Every agent acts from its current plan (external or built in fallback); the world never reads anything else.
 */
import { mulberry32 } from '../../rng';
import { boxPush, scArena, scBlocked, scRoundPlan, scZoneAt, type ScArena, type ScItem } from './arena';
import {
  SC_ARMOR_BLOCK, SC_BOLT_RANGE, SC_BOLT_SPEED, SC_CAP, SC_COUNTDOWN_SEC, SC_CROWN_RATE, SC_DASH_COOLDOWN, SC_DASH_SEC, SC_DASH_SPEED,
  SC_DROP_HEIGHT, SC_DROP_SEC, SC_END_SEC, SC_GEAR_UP_SEC, SC_SPREAD, SC_FRAME_STRIDE, SC_GLOBAL_FIELDS, SC_HEAL, SC_HEAL_SEC, SC_HP, SC_INTRO_SEC, SC_MEDKIT_MAX, SC_PICK_R,
  SC_RADIUS, SC_RESULTS_SEC, SC_SHIELD_MAX, SC_SIGHT, SC_SIM_HZ, SC_SPEED, SC_WEAPONS, ScFlag, ScPhase, ScState,
  type ScPlan, type ScRoundPlan,
} from './types';

export const DT = 1 / SC_SIM_HZ;
export interface ScEvent { t: number; type: string; [k: string]: unknown }

export interface Agent {
  idx: number; name: string;
  x: number; y: number; z: number; yaw: number; vx: number; vz: number;
  hp: number; shield: number; weapon: number; armor: number; medkits: number;
  /** still in the match */
  inMatch: boolean;
  /** standing in the current round */
  alive: boolean;
  state: ScState; downT: number; hitT: number; fireT: number; cool: number;
  dashT: number; dashCd: number; dashX: number; dashZ: number; healT: number;
  plan: ScPlan; planAt: number; external: boolean;
  score: number; target: number; crown: number; lastBy: number;
  land: [number, number] | null; dropX: number; dropZ: number;
  elimRound: number; elimKey: number;
  stats: { kills: number; damageDealt: number; damageTaken: number; shots: number; hits: number; pickups: number; roundsSurvived: number; meteorHits: number; stormDamage: number; contracts: number; uplinkPoints: number; crownTime: number; dashes: number; heals: number; place: number };
}
interface Bolt { x: number; z: number; dx: number; dz: number; owner: number; dmg: number; dist: number }

export const NEUTRAL_PLAN: ScPlan = { move: null, goto: null, aim: null, fire: false, use: 'none', land: null };

export class SurvivalWorld {
  readonly plan: ScRoundPlan[];
  readonly arenas: ScArena[];
  readonly agents: Agent[];
  step = 0;
  round = 0;
  phase: ScPhase = ScPhase.Intro;
  phaseT0 = 0;
  goTimes: number[] = [];
  ended: string | null = null;
  winner = -1;
  events: ScEvent[] = [];
  pending: ScEvent[] = [];
  highlights: { t: number; label: string; intensity: number }[] = [];
  bolts: Bolt[] = [];
  taken = new Set<number>();
  beaconOwner: number[] = [];
  private rng: () => number;
  private deathSeq = 0;
  private lastBeaconTick = 0;

  constructor(readonly seed: number, names: string[]) {
    this.rng = mulberry32((seed ^ 0x2c1b3c6d) >>> 0);
    this.plan = scRoundPlan(names.length);
    this.arenas = this.plan.map((p) => scArena(seed, p.round, p.entrants));
    this.agents = names.map((name, idx) => ({
      idx, name, x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, hp: SC_HP, shield: 0, weapon: 1, armor: 0, medkits: 0,
      inMatch: true, alive: true, state: ScState.Idle, downT: 0, hitT: 0, fireT: 0, cool: 0, dashT: 0, dashCd: 0, dashX: 0, dashZ: 0, healT: 0,
      plan: { ...NEUTRAL_PLAN }, planAt: -1e9, external: false, score: 0, target: -1, crown: 0, lastBy: -1, land: null, dropX: 0, dropZ: 0,
      elimRound: -1, elimKey: 0,
      stats: { kills: 0, damageDealt: 0, damageTaken: 0, shots: 0, hits: 0, pickups: 0, roundsSurvived: 0, meteorHits: 0, stormDamage: 0, contracts: 0, uplinkPoints: 0, crownTime: 0, dashes: 0, heals: 0, place: 0 },
    }));
    this.startRound(0);
  }

  get t() { return this.step * DT; }
  get arena() { return this.arenas[this.round]; }
  get rplan() { return this.plan[this.round]; }
  get type() { return this.rplan.type; }
  get pt() { return this.t - this.phaseT0; }
  /** seconds since the current round's go (negative before) */
  get rt() { const g = this.goTimes[this.round]; return g === undefined ? -1 : this.t - g; }
  aliveList() { return this.agents.filter((a) => a.alive); }

  ev(e: Omit<ScEvent, 't'>) { const x = { t: Math.round(this.t * 1000) / 1000, ...e } as ScEvent; this.events.push(x); this.pending.push(x); }

  /* ---------------------------------------------------------------- rounds */
  private startRound(r: number) {
    this.round = r;
    this.phase = ScPhase.Intro;
    this.phaseT0 = this.t;
    this.bolts = [];
    this.taken.clear();
    const ar = this.arenas[r];
    const ins = this.agents.filter((a) => a.inMatch);
    // seeded seat order so nobody keeps the same spawn every round
    const order = ins.map((a) => a.idx);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    order.forEach((slot, k) => {
      const a = this.agents[slot], s = ar.spawns[k % ar.spawns.length];
      a.x = s.x; a.z = s.z; a.yaw = s.yaw; a.vx = 0; a.vz = 0; a.y = ar.type === 'drop' ? SC_DROP_HEIGHT : 0;
      a.alive = true; a.hp = SC_HP; a.shield = 0; a.score = 0; a.crown = 0; a.target = -1; a.lastBy = -1;
      a.cool = 0; a.dashT = 0; a.dashCd = 0; a.healT = 0; a.hitT = 0; a.fireT = 0; a.downT = 0; a.land = null;
      a.dropX = s.x; a.dropZ = s.z;
      a.state = ar.type === 'drop' ? ScState.Drop : ScState.Idle;
      if (ar.type === 'crown') { a.weapon = 2; a.armor = 1; a.medkits = 1; }
    });
    this.beaconOwner = ar.beacons.map(() => -1);
    this.ev({ type: 'round', round: r, kind: ar.type, entrants: ins.length, keep: this.plan[r].keep });
    this.highlights.push({ t: this.t, label: `Round ${r + 1}`, intensity: 0.4 });
  }

  private go() {
    this.phase = ScPhase.Play;
    this.phaseT0 = this.t;
    this.goTimes[this.round] = this.t;
    if (this.type === 'hunt') this.assignContracts();
    this.ev({ type: 'go', round: this.round });
  }

  private assignContracts() {
    const al = this.aliveList().map((a) => a.idx);
    for (let i = al.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [al[i], al[j]] = [al[j], al[i]]; }
    al.forEach((s, k) => { const a = this.agents[s]; a.target = al[(k + 1) % al.length]; this.ev({ type: 'contract', slot: s, target: a.target }); });
  }

  /** ranking key inside the current round (higher is better), used when the round hits its time cap */
  roundKey(a: Agent): number {
    switch (this.type) {
      case 'drop': return (a.weapon * 2 + a.armor * 2 + a.shield / 25 + a.medkits + a.stats.kills * 1.5) * 1000 + a.hp;
      case 'hunt': return a.score * 1000 + a.hp;
      case 'shrink': return (a.hp + a.shield) * 100 + Math.min(99, a.stats.damageDealt / 10);
      default: return a.crown * 1e6 + (a.hp + a.shield) * 100 + Math.min(99, a.stats.damageDealt / 10);
    }
  }
  tieKey(i: number) { return Math.imul(((i + 1) * 2654435761) ^ this.seed ^ (this.round * 7919), 2246822519) >>> 0; }
  /** current standings of the round's live agents, best first */
  standings(): number[] {
    return this.aliveList().map((a) => a.idx).sort((p, q) => this.roundKey(this.agents[q]) - this.roundKey(this.agents[p]) || this.tieKey(p) - this.tieKey(q));
  }

  private eliminate(a: Agent, how: 'down' | 'cut', key: number) {
    a.alive = false; a.inMatch = false;
    a.elimRound = this.round; a.elimKey = key;
    if (how === 'down') { a.state = ScState.Down; a.downT = 1.6; } else a.state = ScState.Out;
  }

  private endRound(reason: string) {
    const keep = this.rplan.keep;
    let al = this.standings();
    if (al.length > keep) {
      // time cap: the best `keep` survive, the rest are cut by the round's published ranking
      al.slice(keep).forEach((s, k) => { this.eliminate(this.agents[s], 'cut', 1e9 - k); this.ev({ type: 'cut', slot: s, round: this.round }); });
      al = al.slice(0, keep);
    }
    for (const s of al) { const a = this.agents[s]; a.stats.roundsSurvived++; a.state = ScState.Victory; }
    this.ev({ type: 'round_end', round: this.round, reason, survivors: al, });
    this.phase = ScPhase.Results;
    this.phaseT0 = this.t;
    if (this.round === 3 || al.length <= 1) {
      this.winner = al[0] ?? -1;
      if (this.winner >= 0) { this.ev({ type: 'winner', slot: this.winner, reason }); this.highlights.push({ t: this.t, label: 'Survival Crown', intensity: 1 }); }
    }
  }

  /* ---------------------------------------------------------------- step */
  tick() {
    if (this.ended) return;
    const pt = this.pt;
    switch (this.phase) {
      case ScPhase.Intro:
        if (pt >= SC_INTRO_SEC) { this.phase = ScPhase.Countdown; this.phaseT0 = this.t; this.ev({ type: 'countdown', round: this.round }); }
        break;
      case ScPhase.Countdown:
        if (pt >= SC_COUNTDOWN_SEC) this.go();
        break;
      case ScPhase.Play: this.play(); break;
      case ScPhase.Results:
        for (const a of this.agents) if (a.downT > 0) { a.downT -= DT; if (a.downT <= 0) a.state = ScState.Out; }
        if (pt >= (this.winner >= 0 ? SC_END_SEC : SC_RESULTS_SEC)) {
          if (this.winner >= 0) { this.phase = ScPhase.Ended; this.ended = 'champion'; }
          else this.startRound(this.round + 1);
        }
        break;
    }
    this.step++;
  }

  private canFire(a: Agent) {
    if (this.type === 'drop') return this.rt >= SC_DROP_SEC + SC_GEAR_UP_SEC && a.healT <= 0 && a.dashT <= 0;
    return a.healT <= 0 && a.dashT <= 0;
  }

  private play() {
    const ar = this.arena, rt = this.rt, R = ar.R;
    const A = this.agents;
    const dropping = ar.type === 'drop' && rt < SC_DROP_SEC;
    // ----- drop pods
    if (ar.type === 'drop' && rt <= SC_DROP_SEC + DT) {
      for (const a of A) {
        if (!a.alive) continue;
        if (!a.land) {
          // the landing point is locked at go: chosen point limited to 14 m from the agent's own pod lane
          let lx = a.plan.land?.[0] ?? a.dropX, lz = a.plan.land?.[1] ?? a.dropZ;
          const ox = lx - a.dropX, oz = lz - a.dropZ, od = Math.hypot(ox, oz);
          if (od > 14) { lx = a.dropX + (ox / od) * 14; lz = a.dropZ + (oz / od) * 14; }
          const ld = Math.hypot(lx, lz);
          if (ld > R * 0.9) { lx *= (R * 0.9) / ld; lz *= (R * 0.9) / ld; }
          a.land = [lx, lz];
        }
        const u = Math.min(1, Math.max(0, rt / SC_DROP_SEC));
        const e = 1 - (1 - u) * (1 - u);
        const L = a.land ?? [a.dropX, a.dropZ];
        a.x = a.dropX + (L[0] - a.dropX) * e; a.z = a.dropZ + (L[1] - a.dropZ) * e;
        a.y = SC_DROP_HEIGHT * (1 - u) * (1 - u);
        const wasDrop = a.state === ScState.Drop;
        a.state = u < 1 ? ScState.Drop : ScState.Land;
        if (u >= 1 && wasDrop) this.ev({ type: 'land', slot: a.idx, x: r2(a.x), z: r2(a.z) });
      }
      if (dropping) return;
    }
    // ----- per agent: abilities, movement, firing
    for (const a of A) {
      if (!a.alive) { if (a.downT > 0) { a.downT -= DT; if (a.downT <= 0) a.state = ScState.Out; } continue; }
      const p = a.plan;
      a.cool = Math.max(0, a.cool - DT); a.dashCd = Math.max(0, a.dashCd - DT); a.hitT = Math.max(0, a.hitT - DT); a.fireT = Math.max(0, a.fireT - DT);
      // abilities
      if (p.use === 'dash' && a.dashCd <= 0 && a.dashT <= 0 && a.healT <= 0) {
        let dx = p.move?.[0] ?? (p.goto ? p.goto[0] - a.x : Math.cos(a.yaw)), dz = p.move?.[1] ?? (p.goto ? p.goto[1] - a.z : Math.sin(a.yaw));
        const m = Math.hypot(dx, dz) || 1; dx /= m; dz /= m;
        a.dashT = SC_DASH_SEC; a.dashCd = SC_DASH_COOLDOWN; a.dashX = dx; a.dashZ = dz; a.stats.dashes++;
        this.ev({ type: 'dash', slot: a.idx });
      }
      if (p.use === 'medkit' && a.medkits > 0 && a.healT <= 0 && a.hp < SC_HP) { a.medkits--; a.healT = SC_HEAL_SEC; a.stats.heals++; this.ev({ type: 'heal', slot: a.idx }); }
      if (a.healT > 0) { a.healT -= DT; a.hp = Math.min(SC_HP, a.hp + (SC_HEAL / SC_HEAL_SEC) * DT); }
      // movement intent
      let mx = 0, mz = 0;
      if (p.goto) { mx = p.goto[0] - a.x; mz = p.goto[1] - a.z; if (Math.hypot(mx, mz) < 0.4) { mx = 0; mz = 0; } }
      else if (p.move) { mx = p.move[0]; mz = p.move[1]; }
      const mm = Math.hypot(mx, mz);
      if (mm > 1e-6) { mx /= mm; mz /= mm; }
      // steer around cover just ahead
      if (mm > 1e-6 && p.goto) { const s = this.avoid(a, mx, mz); mx = s[0]; mz = s[1]; }
      let sp = SC_SPEED * (a.healT > 0 ? 0.5 : 1);
      if (a.dashT > 0) { a.dashT -= DT; mx = a.dashX; mz = a.dashZ; sp = SC_DASH_SPEED; }
      const tvx = mx * sp, tvz = mz * sp;
      const k = a.dashT > 0 ? 1 : Math.min(1, DT * 12);
      a.vx += (tvx - a.vx) * k; a.vz += (tvz - a.vz) * k;
      a.x += a.vx * DT; a.z += a.vz * DT;
      this.collide(a, R);
      // facing: aim target, else movement
      const tgt = p.aim !== null && p.aim !== undefined ? A[p.aim] : null;
      const aimOk = !!tgt && tgt.alive && tgt !== a && Math.hypot(tgt.x - a.x, tgt.z - a.z) <= SC_SIGHT;
      let want = a.yaw;
      if (aimOk) want = Math.atan2(tgt!.z - a.z, tgt!.x - a.x); else if (Math.hypot(a.vx, a.vz) > 0.5) want = Math.atan2(a.vz, a.vx);
      let dy = want - a.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
      a.yaw += Math.max(-10 * DT, Math.min(10 * DT, dy));
      // fire
      if (p.fire && aimOk && a.cool <= 0 && this.canFire(a) && Math.abs(dy) < 0.5) {
        const dist = Math.hypot(tgt!.x - a.x, tgt!.z - a.z);
        if (dist <= SC_BOLT_RANGE && scBlocked(ar, a.x, a.z, tgt!.x, tgt!.z) === null) {
          const lead = dist / SC_BOLT_SPEED * 0.6; // engine side aim: identical for every agent
          let ax = tgt!.x + tgt!.vx * lead - a.x, az = tgt!.z + tgt!.vz * lead - a.z;
          const al = Math.hypot(ax, az) || 1; ax /= al; az /= al;
          const sp2 = (this.rng() * 2 - 1) * SC_SPREAD, cs = Math.cos(sp2), sn = Math.sin(sp2);
          [ax, az] = [ax * cs - az * sn, ax * sn + az * cs];
          const w = SC_WEAPONS[Math.max(0, Math.min(2, a.weapon - 1))];
          this.bolts.push({ x: a.x + ax * 0.7, z: a.z + az * 0.7, dx: ax, dz: az, owner: a.idx, dmg: w.dmg, dist: 0 });
          a.cool = w.interval; a.fireT = 0.25; a.stats.shots++;
          this.ev({ type: 'shot', slot: a.idx, x: r2(a.x), z: r2(a.z), dx: r3(ax), dz: r3(az), w: a.weapon });
        }
      }
      // pickups
      for (const pk of ar.pickups) {
        if (this.taken.has(pk.id) || rt < pk.at) continue;
        if (Math.hypot(pk.x - a.x, pk.z - a.z) > SC_PICK_R + SC_RADIUS) continue;
        if (this.applyPickup(a, pk.kind)) { this.taken.add(pk.id); a.stats.pickups++; this.ev({ type: 'pickup', slot: a.idx, id: pk.id, kind: pk.kind }); }
      }
      // state
      a.state = a.dashT > 0 ? ScState.Dash : a.healT > 0 ? ScState.Heal : a.fireT > 0 ? ScState.Shoot : a.hitT > 0.05 ? ScState.Hit : Math.hypot(a.vx, a.vz) > 0.6 ? ScState.Run : ScState.Idle;
    }
    // ----- agent separation (index order, deterministic)
    const al = this.aliveList();
    for (let i = 0; i < al.length; i++) for (let j = i + 1; j < al.length; j++) {
      const a = al[i], b = al[j];
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz), m = SC_RADIUS * 2;
      if (d < m && d > 1e-6) { const p = (m - d) / 2; a.x -= (dx / d) * p; a.z -= (dz / d) * p; b.x += (dx / d) * p; b.z += (dz / d) * p; }
    }
    // ----- bolts
    const nb: Bolt[] = [];
    for (const b of this.bolts) {
      const step = SC_BOLT_SPEED * DT;
      const nx = b.x + b.dx * step, nz = b.z + b.dz * step;
      let hit = false;
      if (scBlocked(ar, b.x, b.z, nx, nz) !== null) { hit = true; this.ev({ type: 'impact', x: r2(nx), z: r2(nz) }); }
      if (!hit) for (const v of al) {
        if (v.idx === b.owner || !v.alive) continue;
        const f = Math.max(0, Math.min(1, ((v.x - b.x) * b.dx + (v.z - b.z) * b.dz) / step));
        const px = b.x + b.dx * step * f - v.x, pz = b.z + b.dz * step * f - v.z;
        if (px * px + pz * pz < (SC_RADIUS + 0.15) ** 2) {
          hit = true;
          const o = this.agents[b.owner]; o.stats.hits++;
          this.damage(v, b.dmg * (1 - SC_ARMOR_BLOCK * v.armor), b.owner, 'bolt', true);
          break;
        }
      }
      b.x = nx; b.z = nz; b.dist += step;
      if (!hit && b.dist < SC_BOLT_RANGE && Math.hypot(nx, nz) < R + 2) nb.push(b);
    }
    this.bolts = nb;
    // ----- round mechanics
    if (ar.type === 'drop') {
      for (const m of ar.meteors) {
        if (Math.abs(rt - m.warn) < DT / 2) this.ev({ type: 'meteor_warn', id: m.id, x: m.x, z: m.z, r: m.r, impact: r3(this.t + (m.impact - m.warn)) });
        if (Math.abs(rt - m.impact) < DT / 2) {
          this.ev({ type: 'meteor', id: m.id, x: m.x, z: m.z, r: m.r });
          for (const a of this.aliveList()) if (Math.hypot(a.x - m.x, a.z - m.z) < m.r + SC_RADIUS) { a.stats.meteorHits++; this.damage(a, m.dmg, -1, 'meteor', false); }
        }
      }
    }
    const zone = scZoneAt(ar, rt);
    if (zone) for (const a of this.aliveList()) {
      if (Math.hypot(a.x, a.z) > zone.r) { const d = zone.dmg * DT; a.stats.stormDamage += d; this.damage(a, d, -1, 'storm', false, true); }
    }
    if (ar.type === 'hunt' && this.step - this.lastBeaconTick >= SC_SIM_HZ) {
      this.lastBeaconTick = this.step;
      ar.beacons.forEach((bc, k) => {
        const inside = this.aliveList().filter((a) => Math.hypot(a.x - bc.x, a.z - bc.z) < bc.r);
        const owner = inside.length === 1 ? inside[0].idx : -1;
        if (owner !== this.beaconOwner[k]) { this.beaconOwner[k] = owner; this.ev({ type: 'uplink', id: bc.id, slot: owner }); }
        if (owner >= 0) { const a = this.agents[owner]; a.score += 0.5; a.stats.uplinkPoints += 0.5; }
      });
    }
    if (ar.type === 'crown' && ar.crown) {
      const on = this.aliveList().filter((a) => Math.hypot(a.x - ar.crown!.x, a.z - ar.crown!.z) < ar.crown!.r);
      if (on.length === 1) {
        const a = on[0]; const before = a.crown;
        a.crown = Math.min(1, a.crown + SC_CROWN_RATE * DT); a.stats.crownTime += DT;
        if (Math.floor(before * 4) !== Math.floor(a.crown * 4)) this.ev({ type: 'crown', slot: a.idx, meter: r3(a.crown) });
      }
    }
    // ----- end of round
    const alive = this.aliveList();
    if (ar.type === 'crown') {
      const crowned = alive.find((a) => a.crown >= 1);
      if (crowned) { this.crownFirst(crowned.idx); this.endRound('crown'); return; }
      if (alive.length <= 1) { this.endRound('last-standing'); return; }
    } else if (alive.length <= this.rplan.keep) { this.endRound('eliminations'); return; }
    if (rt >= SC_CAP[ar.type]) this.endRound('time-cap');
  }

  /** the crowned agent tops the final standings, the rest are cut */
  private crownFirst(slot: number) {
    const a = this.agents[slot];
    a.crown = 2; // beats any timeout key
  }

  private applyPickup(a: Agent, kind: ScItem): boolean {
    switch (kind) {
      case 'weapon': if (a.weapon < 3) { a.weapon++; return true; } if (a.shield < SC_SHIELD_MAX) { a.shield = Math.min(SC_SHIELD_MAX, a.shield + 15); return true; } return false;
      case 'armor': if (a.armor < 2) { a.armor++; return true; } if (a.shield < SC_SHIELD_MAX) { a.shield = Math.min(SC_SHIELD_MAX, a.shield + 15); return true; } return false;
      case 'medkit': if (a.medkits < SC_MEDKIT_MAX) { a.medkits++; return true; } return false;
      case 'shield': if (a.shield < SC_SHIELD_MAX) { a.shield = Math.min(SC_SHIELD_MAX, a.shield + 25); return true; } return false;
    }
  }

  damage(v: Agent, raw: number, by: number, why: string, useShield: boolean, quiet = false) {
    if (!v.alive || raw <= 0) return;
    let d = raw;
    if (useShield && v.shield > 0) { const ab = Math.min(v.shield, d); v.shield -= ab; d -= ab; }
    v.hp -= d; v.stats.damageTaken += raw;
    if (!quiet) v.hitT = 0.22;
    if (by >= 0 && by !== v.idx) { v.lastBy = by; this.agents[by].stats.damageDealt += raw; }
    if (!quiet) this.ev({ type: 'hit', slot: v.idx, by, dmg: r2(raw), why });
    if (v.hp <= 0) {
      v.hp = 0;
      const killer = by >= 0 ? by : v.lastBy;
      this.eliminate(v, 'down', ++this.deathSeq);
      let contract = false;
      if (killer >= 0 && killer !== v.idx) {
        const k = this.agents[killer];
        k.stats.kills++;
        if (this.type === 'hunt') {
          if (k.target === v.idx) { k.score += 3; k.stats.contracts++; contract = true; } else k.score += 1;
        }
      }
      this.ev({ type: 'down', slot: v.idx, by: killer, why, contract, round: this.round });
      // contract chain: whoever hunted the fallen agent inherits its target
      if (this.type === 'hunt') for (const h of this.aliveList()) if (h.target === v.idx) {
        h.target = v.target !== h.idx && v.target >= 0 && this.agents[v.target].alive ? v.target : this.nearestOther(h);
        this.ev({ type: 'contract', slot: h.idx, target: h.target });
      }
    }
  }

  private nearestOther(h: Agent): number {
    let best = -1, bd = 1e9;
    for (const a of this.aliveList()) if (a !== h) { const d = Math.hypot(a.x - h.x, a.z - h.z); if (d < bd) { bd = d; best = a.idx; } }
    return best;
  }

  private collide(a: Agent, R: number) {
    const ar = this.arena;
    for (const c of ar.circles) {
      const dx = a.x - c.x, dz = a.z - c.z, d = Math.hypot(dx, dz), m = c.r + SC_RADIUS;
      if (d < m && d > 1e-6) { a.x = c.x + (dx / d) * m; a.z = c.z + (dz / d) * m; }
    }
    for (const b of ar.boxes) {
      const p = boxPush(b, a.x, a.z);
      if (p.d < SC_RADIUS) { const push = SC_RADIUS - p.d; a.x += p.nx * push; a.z += p.nz * push; }
    }
    const d = Math.hypot(a.x, a.z);
    if (d > R - SC_RADIUS) { a.x *= (R - SC_RADIUS) / d; a.z *= (R - SC_RADIUS) / d; }
  }

  /** simple deterministic steering: if cover blocks the next 2.5 m, turn toward the clearer side */
  private avoid(a: Agent, mx: number, mz: number): [number, number] {
    const ar = this.arena;
    const look = 2.5;
    if (scBlocked(ar, a.x, a.z, a.x + mx * look, a.z + mz * look) === null) return [mx, mz];
    for (const ang of [0.6, -0.6, 1.1, -1.1, 1.6, -1.6]) {
      const c = Math.cos(ang), s = Math.sin(ang);
      const nx = mx * c - mz * s, nz = mx * s + mz * c;
      if (scBlocked(ar, a.x, a.z, a.x + nx * look, a.z + nz * look) === null) return [nx, nz];
    }
    return [mx, mz];
  }

  /** visible to `a`: in sight range and line of sight */
  sees(a: Agent, b: Agent): boolean {
    if (!b.alive || b === a) return false;
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    return d <= SC_SIGHT && scBlocked(this.arena, a.x, a.z, b.x, b.z) === null;
  }

  /** final placements over the whole match, best first */
  finalOrder(): number[] {
    const idx = this.agents.map((a) => a.idx);
    return idx.sort((p, q) => {
      const A = this.agents[p], B = this.agents[q];
      if (p === this.winner) return -1;
      if (q === this.winner) return 1;
      const ra = A.inMatch ? 99 : A.elimRound, rb = B.inMatch ? 99 : B.elimRound;
      if (ra !== rb) return rb - ra;
      if (A.elimKey !== B.elimKey) return B.elimKey - A.elimKey;
      return this.tieKey(p) - this.tieKey(q);
    });
  }

  frame(): number[] {
    const f: number[] = [];
    const ar = this.arena;
    const zone = this.phase === ScPhase.Play ? scZoneAt(ar, Math.max(0, this.rt)) : scZoneAt(ar, 0);
    const st = this.phase === ScPhase.Play ? this.standings() : [];
    for (const a of this.agents) {
      const flags = (a.fireT > 0 ? ScFlag.Firing : 0) | (a.shield > 0 ? ScFlag.Shielded : 0)
        | (ar.crown && a.alive && Math.hypot(a.x - ar.crown.x, a.z - ar.crown.z) < ar.crown.r ? ScFlag.OnCrown : 0)
        | (zone && a.alive && Math.hypot(a.x, a.z) > zone.r ? ScFlag.InStorm : 0)
        | (!a.inMatch ? ScFlag.Eliminated : 0) | (a.medkits > 0 ? ScFlag.Medkit : 0);
      f.push(r2(a.x), r2(a.y), r2(a.z), r3(a.yaw), a.state, Math.round(a.hp), Math.round(a.shield), a.weapon, a.armor, r2(a.score), flags, a.target);
    }
    let crownSlot = -1, crownM = 0;
    for (const a of this.agents) if (a.alive && a.crown > crownM) { crownM = a.crown; crownSlot = a.idx; }
    f.push(this.round, this.phase, r2(this.pt), this.aliveList().length, this.rplan.keep, r2(zone?.r ?? ar.R), r2(zone?.dmg ?? 0), crownSlot, r3(Math.min(1, crownM)), st[0] ?? -1);
    return f;
  }
}

export const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
export const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
export { SC_FRAME_STRIDE, SC_GLOBAL_FIELDS };
