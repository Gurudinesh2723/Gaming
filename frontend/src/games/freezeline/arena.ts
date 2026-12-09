/**
 * Freeze Line scene controller: the venue bundle of the current stage, up to 50 instanced robots posed from server
 * frames, the Sentinel's signal, dust devils, zap beams, name tags and crowd tension. World X = field z - mid,
 * world Z = field x (the track grandstands run along both long sides; the tower stands at the +X end).
 */
import * as THREE from 'three';
import { flDevilAt, type GameEvent } from '@vortrix/sim';
import type { GameSource } from '../common/source';
import type { CrowdBus } from '../common/stadium';
import { AgentKit } from './agentKit';
import { reactTo, type Action, type Fx } from './arenaEvents';
import { Effects, makeTag } from './effects';
import { FF, FG, FLAG, FP, FS, FST, LIGHT, agentColors, fieldsOf, flField, flGlobal, goTimeOf, loadoutOf, padsUsed } from './frames';
import { StageSet, type SceneLights } from './stageSet';

export interface World {
  frame: number[]; round: number; phase: number; pt: number; light: number; lightT: number;
  set: StageSet | null; follow: number; lastAction: Action | null; shake: number;
}

export class Arena {
  readonly root = new THREE.Group();
  readonly kit: AgentKit;
  readonly sets: StageSet[];
  readonly effects: Effects;
  readonly colors: string[];
  private tags: ReturnType<typeof makeTag>[];
  private warm = new THREE.Scene();
  private cur = -1;
  private zapT = new Map<number, number>();
  private pads = new Set<number>();
  private padTick = 0;
  private v = new THREE.Vector3();
  /** render only lateral fan out so packed robots do not merge; the forward axis (lines, finish) is never touched */
  private fan: number[] = [];
  muted = false;
  constructor(private source: GameSource, private fx: Fx, private bus: CrowdBus, private low: boolean, glowTex: THREE.Texture, private scene: THREE.Scene, private lights: SceneLights) {
    const n = source.participants.length;
    this.colors = agentColors(source);
    const sec = source.participants.map((p, i) => loadoutOf(p.loadout, i).colorSecondary);
    this.kit = new AgentKit(n, this.colors, sec, low);
    this.effects = new Effects(3, low);
    this.sets = fieldsOf(source).fields.map((f) => new StageSet(f, glowTex, low));
    for (const s of this.sets) this.warm.add(s.group);
    this.tags = source.participants.map((p, i) => makeTag(p.name, this.colors[i]));
    this.root.add(this.kit.group, this.effects.group, ...this.tags.map((t) => t.sp));
    if (import.meta.env.DEV) (window as unknown as { __flArena?: Arena }).__flArena = this;
  }

  /** compile the venues not on screen yet (async) */
  prewarm(gl: THREE.WebGLRenderer, camera: THREE.Camera) { try { void gl.compileAsync(this.warm, camera, this.scene); } catch { /* lazily */ } }

  private ensure(round: number) {
    const k = Math.max(0, Math.min(this.sets.length - 1, round));
    if (k === this.cur) return;
    if (this.cur >= 0) this.warm.add(this.sets[this.cur].group);
    this.cur = k;
    this.root.add(this.sets[k].group);
    this.sets[k].applyScene(this.scene, this.lights);
    this.pads.clear();
  }

  pos(world: World, s: number): THREE.Vector3 | null {
    const f = world.frame, n = this.source.participants.length;
    if (f.length < n * FS || !world.set) return null;
    return new THREE.Vector3(flField(f, s, FF.Z) - world.set.mid, 0, flField(f, s, FF.X));
  }

  onEvent(e: GameEvent, world: World, wall: number) {
    if (e.type === 'zap') this.zapT.set(e.slot as number, e.t);
    if (e.type === 'round') this.zapT.clear();
    reactTo(e, {
      fx: this.fx, bus: this.bus, effects: this.effects, colors: this.colors, wall, muted: this.muted,
      pos: (s) => this.pos(world, s), act: (a) => { world.lastAction = a; }, shake: (x) => { world.shake = Math.min(1, world.shake + x); },
    });
  }

  update(world: World, dt: number, wall: number, camera: THREE.Camera | null) {
    const src = this.source, f = world.frame, n = src.participants.length;
    const ok = f.length >= n * FS;
    const round = ok ? Math.round(flGlobal(f, n, FG.Round)) : 0;
    this.ensure(round);
    const set = this.sets[this.cur];
    world.set = set; world.round = round;
    world.phase = ok ? flGlobal(f, n, FG.Phase) : FP.Intro;
    world.pt = ok ? flGlobal(f, n, FG.PhaseTime) : 0;
    world.light = ok ? flGlobal(f, n, FG.Light) : LIGHT.Off;
    world.lightT = ok ? flGlobal(f, n, FG.LightTime) : 0;
    world.shake = Math.max(0, world.shake - dt * 2.5);
    const kind = set.f.kind;
    if (this.padTick++ % 8 === 0) this.pads = padsUsed(src, round);
    set.field.update(wall, this.pads);
    set.backdrop.update(wall);
    set.tower.update(world.light, world.lightT, wall, dt, set.f.length + 9, kind === 'salt' ? 1 : 0, camera, world.phase === FP.Race);
    // dust devils (salt flat)
    const go = world.phase === FP.Race ? goTimeOf(src, round) : null;
    set.f.devils.forEach((d, k) => {
      const p = flDevilAt(d, go != null ? src.t - go : 0, set.f.width / 2);
      this.effects.setDevil(k, p.z - set.mid, p.x, wall, kind === 'salt' && world.phase !== FP.Ended);
    });
    for (let k = set.f.devils.length; k < 3; k++) this.effects.setDevil(k, 0, 0, wall, false);
    this.effects.update(wall);
    // robots
    const want = new Set<number>();
    if (ok) {
      const order: number[] = [];
      for (let s = 0; s < n; s++) { const st = flField(f, s, FF.State); if (st === FST.Move || st === FST.Brake || st === FST.Frozen || st === FST.Wobble) order.push(s); }
      order.sort((a, b) => flField(f, b, FF.Z) - flField(f, a, FF.Z));
      for (const s of order.slice(0, 3)) want.add(s);
      if (world.lastAction && src.t - world.lastAction.t < 2.5) want.add(world.lastAction.slot);
      if (world.follow >= 0) want.add(world.follow);
    }
    const shown: THREE.Vector3[] = [];
    // fan out: robots closer than a body width sideways (and overlapping front to back) are pushed apart across the
    // field only, at most 1.6 m, never on a safe pad, so who crossed a line or stands on a pad stays exactly true
    if (this.fan.length !== n) this.fan = new Array(n).fill(0);
    const hw = set.f.width / 2 - 0.6, want2 = new Array(n).fill(0);
    if (ok) {
      const fx: number[] = [], fz: number[] = [], free: boolean[] = [];
      for (let s = 0; s < n; s++) {
        const st = flField(f, s, FF.State);
        fx[s] = flField(f, s, FF.Z); fz[s] = flField(f, s, FF.X) + this.fan[s];
        free[s] = st !== FST.Zapped && !(flField(f, s, FF.Flags) & (FLAG.Pad | FLAG.Out));
      }
      const GAP = 1.25, DEP = 1.1;
      for (let a = 0; a < n; a++) {
        if (!free[a]) continue;
        let push = 0;
        for (let b = 0; b < n; b++) {
          if (b === a || Math.abs(fx[a] - fx[b]) > DEP) continue;
          const dz = fz[a] - fz[b], ad = Math.abs(dz);
          if (ad >= GAP) continue;
          push += (dz === 0 ? (a < b ? -1 : 1) : Math.sign(dz)) * (GAP - ad) * (1 - Math.abs(fx[a] - fx[b]) / DEP);
        }
        want2[a] = Math.max(-1.6, Math.min(1.6, this.fan[a] * 0.92 + push * 0.5));
      }
    }
    const kf = Math.min(1, dt * 3);
    for (let s = 0; s < n; s++) this.fan[s] += (want2[s] - this.fan[s]) * kf;
    for (let s = 0; s < n; s++) {
      const st = ok ? flField(f, s, FF.State) : FST.Idle;
      const z0 = ok ? flField(f, s, FF.X) : (s - n / 2) * 1.3;
      const x = ok ? flField(f, s, FF.Z) - set.mid : -set.mid - 2, z = ok ? Math.max(-hw, Math.min(hw, z0 + this.fan[s])) : z0;
      const za = st === FST.Zapped ? Math.max(0, src.t - (this.zapT.get(s) ?? src.t)) : 0;
      const y = st === FST.Zapped ? Math.min(2.2, za * za * 1.6) : 0;
      const d = camera ? camera.position.distanceTo(this.v.set(x, 1, z)) : 30;
      const yaw = st === FST.Crossed && flField(f, s, FF.Speed) < 0.3 ? Math.PI : ok ? flField(f, s, FF.Yaw) : 0;
      const vis = this.kit.pose(s, x, y, z, yaw, st, ok ? flField(f, s, FF.Speed) : 0, ok ? flField(f, s, FF.Pace) : 1,
        ok ? flField(f, s, FF.Flags) : 0, wall, dt, ok || true, d, s * 3 + round, za);
      const tag = this.tags[s];
      tag.sp.visible = false;
      if (!vis || !want.has(s) || d > 55 || world.phase === FP.Ended || (flField(f, s, FF.Flags) & FLAG.Out && st !== FST.Zapped)) continue;
      tag.sp.position.set(x, y + 4.2, z);
      if (shown.length >= 5 || shown.some((q) => Math.abs(q.x - x) < 1.8 && Math.abs(q.z - z) < 2.2)) continue;
      const k = Math.max(0.6, Math.min(2.4, d / 16));
      tag.sp.scale.set(1.7 * k, 0.37 * k, 1);
      tag.sp.visible = true;
      shown.push(tag.sp.position);
    }
    this.kit.commit();
    // crowd tension: rises with the warning and STOP, and as the cut fills
    if (ok && world.phase === FP.Race) {
      const quota = flGlobal(f, n, FG.Quota), through = flGlobal(f, n, FG.Crossed);
      const sig = world.light === LIGHT.Red ? 0.75 : world.light === LIGHT.Cue || world.light === LIGHT.Charge ? 0.6 : 0.25;
      this.bus.setTension(Math.min(1, sig + 0.3 * Math.pow(through / Math.max(1, quota), 2)));
    } else this.bus.setTension(world.phase === FP.Countdown ? 0.5 : 0.1);
  }

  dispose() {
    for (const s of this.sets) s.dispose();
    this.kit.dispose(); this.effects.dispose();
    for (const t of this.tags) { t.tex.dispose(); t.mat.dispose(); }
  }
}
