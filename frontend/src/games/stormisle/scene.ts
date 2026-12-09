/**
 * Storm Isle scene controller: the boards on screen this stage (cup100 shows both qualifier lobbies side by side, then
 * the Final Storm), up to 100 instanced robots posed from the server frames, the storm, airships, loot, effects,
 * smoke, bounty markers and the sky. Positions are metres; board b sits at scene x = offset[b].
 */
import * as THREE from 'three';
import type { GameEvent } from '@vortrix/sim';
import type { GameSource } from '../common/source';
import type { CrowdBus } from '../common/stadium';
import { AgentMeshes } from './agentKit';
import { poseAgent } from './agentPose';
import { stormSetOf, type StormSet } from './boards';
import { BoardView } from './boardView';
import { SB, SF, SFL, SG, SS, ST, agentColors, frameOk, loadoutOf, sBoard, sField, sGlobal } from './frames';
import { Fx } from './fx';
import { LOOKS } from './looks';
import { BountyMarker, SmokeClouds } from './markers';
import { react, type Action, type Particles2, type ReactCtx, type Shot } from './reactions';
import { SkyDome, applyLook, type SceneLights } from './sky';
import { Tracker } from './track';

export interface World {
  frame: number[]; stage: number; phase: number; follow: number; shake: number;
  action: Action | null; ready: boolean;
  scene: StormScene | null;
}

const MAXQ = 512;

export class StormScene {
  readonly root = new THREE.Group();
  readonly set: StormSet;
  readonly views: (BoardView | null)[];
  readonly agents: AgentMeshes;
  readonly fx = new Fx();
  readonly track: Tracker;
  readonly colors: string[];
  readonly sky = new SkyDome();
  private smoke = new SmokeClouds();
  private bounty: BountyMarker[];
  private baseSea: THREE.Mesh | null = null;
  private champ = new BountyMarker();
  private confettiAt = 0;
  private stage = -1;
  private frameNo = 0;
  private q: Shot[] = [];
  private qi = 0;
  private lastT = 0;
  private ctx: ReactCtx;
  private A = new THREE.Vector3();
  private B = new THREE.Vector3();
  private camP = new THREE.Vector3();
  readonly n: number;
  muted = false;

  constructor(private source: GameSource, private parts: Particles2, private bus: CrowdBus, private low: boolean, private scene: THREE.Scene, private lights: SceneLights, private world: World) {
    this.n = source.participants.length;
    this.set = stormSetOf(source);
    this.track = new Tracker(this.set);
    this.colors = agentColors(source);
    const sec = source.participants.map((p, i) => loadoutOf(p.loadout, i).secondary);
    this.agents = new AgentMeshes(this.n, this.colors, sec, low);
    this.views = this.set.boards.map((b, i) => (b?.map ? new BoardView(b, this.set.offset[i], low, this.set.cup && this.set.offset[i] !== 0 ? b.map.R + 36 : 2600) : null));
    for (const v of this.views) if (v) { v.group.visible = false; this.root.add(v.group); }
    this.bounty = this.set.boards.map(() => new BountyMarker());
    for (let k = 0; k < MAXQ; k++) this.q.push({ t: -1, a: 0, b: 0, w: 0, dmg: 0, board: 0 });
    if (this.set.cup) {
      const g = new THREE.CircleGeometry(3200, 48); g.rotateX(-Math.PI / 2);
      this.baseSea = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#e8eef6' }));
      this.baseSea.position.y = -100;
      this.root.add(this.baseSea);
    }
    this.champ.setColor('#FFD36A');
    this.root.add(this.champ.group, this.agents.group, this.fx.group, this.smoke.mesh, this.sky.mesh, ...this.bounty.map((b) => b.group));
    const self = this;
    this.ctx = {
      fx: this.fx, parts, bus, colors: this.colors, muted: false, t: 0, elims: 0,
      off: (b) => this.set.offset[b] ?? 0,
      shown: (b) => this.shown(b),
      pos: (s, out) => this.pos(s, out),
      act: (a) => { const cur = world.action; if (cur && (cur.kind === 'supply' || cur.kind === 'vault') && a.kind === 'collapse' && a.t - cur.t < 5) return; if (!cur || a.weight >= cur.weight * 0.6 || a.t - cur.t > 3) world.action = a; },
      shoot: (s) => { const d = self.q[self.qi++ % MAXQ]; d.t = s.t; d.a = s.a; d.b = s.b; d.w = s.w; d.dmg = s.dmg; d.board = s.board; },
      shake: (x) => { world.shake = Math.max(world.shake, x); },
    };
    if (import.meta.env.DEV) (window as unknown as { __siScene?: StormScene }).__siScene = this;
  }

  /** compile what is not on screen yet (async) */
  prewarm(gl: THREE.WebGLRenderer, camera: THREE.Camera) {
    const hidden = this.views.filter((v) => v && !v.group.visible) as BoardView[];
    for (const v of hidden) v.group.visible = true;
    try { void gl.compileAsync(this.root, camera, this.scene); } catch { /* compiled lazily */ }
    for (const v of hidden) v.group.visible = false;
  }

  shown(b: number) { return (this.set.show[Math.max(0, this.stage)] ?? [0]).includes(b); }

  /** scene position of an agent right now (false when not drawn) */
  pos(s: number, out: THREE.Vector3): boolean {
    const f = this.world.frame;
    if (!frameOk(f, this.n) || s < 0 || s >= this.n) return false;
    const st = sField(f, s, SF.State), b = sField(f, s, SF.Board);
    if (st === ST.Out || b < 0 || !this.shown(b)) return false;
    out.set((this.set.offset[b] ?? 0) + sField(f, s, SF.X), sField(f, s, SF.Y), sField(f, s, SF.Z));
    return true;
  }

  private ensureStage(stage: number) {
    if (stage === this.stage) return;
    this.stage = stage;
    const show = this.set.show[stage] ?? [0];
    this.views.forEach((v, i) => { if (v) v.group.visible = show.includes(i); });
    const first = this.set.boards[show[0]];
    const look = LOOKS[first?.kind ?? 'sky-archipelago'];
    applyLook(this.scene, this.lights, look);
    this.sky.setLook(look, first?.kind ?? 'sky-archipelago');
    this.fx.clear();
    if (this.baseSea) { (this.baseSea.material as THREE.MeshBasicMaterial).color.set(look.fog).multiplyScalar(0.85); this.baseSea.visible = show.length > 1; }
  }

  onEvent(e: GameEvent) {
    this.ctx.t = this.source.t;
    this.ctx.muted = this.muted;
    react(e, this.ctx);
  }

  update(dt: number, wall: number, camera: THREE.Camera) {
    const f = this.world.frame, n = this.n, t = this.source.t;
    const ok = frameOk(f, n);
    if (Math.abs(t - this.lastT) > 2) { this.fx.clear(); for (const d of this.q) d.t = -1; }
    this.lastT = t;
    this.track.sync(this.source);
    const stage = ok ? sGlobal(f, n, SG.Stage) : 0;
    this.world.stage = stage;
    this.world.phase = ok ? sGlobal(f, n, SG.Phase) : 0;
    this.ensureStage(stage);
    this.world.ready = ok;
    this.sky.update(camera, wall);
    this.camP.copy(camera.position);
    // boards: storm, airship, islands, loot
    for (let b = 0; b < this.views.length; b++) {
      const v = this.views[b];
      if (!v || !v.group.visible) continue;
      const T = this.track.boards[b];
      if (ok) {
        const active = sBoard(f, n, b, SB.Active) === 1 && sBoard(f, n, b, SB.StormPhase) > 0;
        v.storm.update(sBoard(f, n, b, SB.ZoneX), sBoard(f, n, b, SB.ZoneZ), sBoard(f, n, b, SB.ZoneR), sBoard(f, n, b, SB.NextX), sBoard(f, n, b, SB.NextZ), sBoard(f, n, b, SB.NextR),
          sBoard(f, n, b, SB.Closing) === 1, active, wall, dt);
        v.setZone(v.offsetX + sBoard(f, n, b, SB.ZoneX), sBoard(f, n, b, SB.ZoneZ), sBoard(f, n, b, SB.ZoneR), active ? 1 : 0, wall);
        const a = v.info.airship;
        v.airship.update(a.from[0], a.from[1], a.to[0], a.to[1], a.y, sBoard(f, n, b, SB.Airship), wall);
        const bs = sBoard(f, n, b, SB.Bounty);
        const on = bs >= 0 && sBoard(f, n, b, SB.Active) === 1 && this.pos(bs, this.A);
        const d = on ? this.A.distanceTo(this.camP) : 0;
        this.bounty[b].update(on, this.A.x, this.A.y, this.A.z, wall, Math.max(1, d * 0.012));
      }
      if (T) v.update(T, t, wall, dt);
    }
    for (let b = this.views.length; b < this.bounty.length; b++) this.bounty[b].update(false, 0, 0, 0, wall, 1);
    // shots scheduled across their half second
    for (const d of this.q) {
      if (d.t < 0 || d.t > t) continue;
      if (t - d.t < 0.6 && this.pos(d.a, this.A) && this.pos(d.b, this.B) && d.w > 0) {
        const wk = Math.floor(d.w / 4);
        if (wk !== 4) {
          this.A.y += 1.9; this.B.y += 1.5;
          const dir = TMPV.subVectors(this.B, this.A).normalize();
          this.A.addScaledVector(dir, 1.1);
          if (d.dmg <= 0) { this.B.x += Math.sin(d.t * 77) * 2.2; this.B.y += Math.cos(d.t * 53) * 1.4; this.B.z += Math.sin(d.t * 31) * 2.2; }
          this.fx.tracer(this.A, this.B, wk, t);
          if (this.A.distanceToSquared(this.camP) < 160 * 160) this.parts.sparks?.emit({ n: wk === 2 ? 10 : 4, x: this.A.x, y: this.A.y, z: this.A.z, jitter: 0.1, spread: wk === 2 ? 3 : 1.5, life: 0.12, size: wk === 3 ? 0.3 : 0.18, gravity: 0, color: FLASH });
        }
        if (d.dmg > 0 && this.B.distanceToSquared(this.camP) < 200 * 200) this.parts.sparks?.emit({ n: 8 + Math.min(20, d.dmg), x: this.B.x, y: this.B.y, z: this.B.z, jitter: 0.3, spread: 3.5, up: 1.5, life: 0.45, size: 0.08, gravity: 6, color: HIT });
      }
      d.t = -1;
    }
    // agents
    if (ok) {
      const pip = (d: number) => (d > 70 ? Math.min(11, d * 0.0085) : 0);
      for (let s = 0; s < n; s++) {
        const st = sField(f, s, SF.State), b = sField(f, s, SF.Board);
        if (b < 0 || !this.shown(b) || st === ST.Out) { poseAgent(this.agents, s, 0, 0, 0, 0, ST.Out, 0, 0, t, dt, 0, this.frameNo, 0, 0); continue; }
        const x = (this.set.offset[b] ?? 0) + sField(f, s, SF.X), y = sField(f, s, SF.Y), z = sField(f, s, SF.Z);
        const dx = x - this.camP.x, dy = y - this.camP.y, dz = z - this.camP.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const dAt = this.track.downAt.get(s);
        poseAgent(this.agents, s, x, y, z, sField(f, s, SF.Yaw), st, sField(f, s, SF.Flags), sField(f, s, SF.Weapon), t, dt, dist, this.frameNo,
          st === ST.Down || sField(f, s, SF.Flags) & SFL.Eliminated ? 0 : pip(dist), dAt === undefined ? 0 : t - dAt);
      }
      this.agents.commit();
    }
    // the win ceremony: a gold halo over the champion and confetti bursts in their colours
    const w = this.track.winner;
    const won = w >= 0 && t >= this.track.winT && this.pos(w, this.A);
    this.champ.update(won, this.A.x, this.A.y + 0.8, this.A.z, wall, 1.4);
    if (won && wall > this.confettiAt && this.source.rate > 0) {
      this.confettiAt = wall + 0.45;
      const k = Math.floor(wall * 3) % 3;
      CONF.set(k === 0 ? '#FFD36A' : k === 1 ? this.colors[w] : '#3FA9FF');
      this.parts.sparks?.emit({ n: 40, x: this.A.x + Math.sin(wall * 2.3) * 4, y: this.A.y + 7, z: this.A.z + Math.cos(wall * 1.7) * 4, jitter: 2, jitterY: 1, spread: 5, up: 6, life: 1.8, size: 0.12, gravity: 5, color: CONF });
    }
    this.frameNo++;
    this.fx.update(t, (s, out) => this.pos(s, out));
    this.smoke.update(this.track.smokes, t, wall, (b) => this.set.offset[b] ?? 0, (b) => this.shown(b));
    this.world.shake = Math.max(0, this.world.shake - dt * 1.5);
    void SS;
  }

  dispose() {
    for (const v of this.views) v?.dispose();
    this.agents.dispose(); this.fx.dispose(); this.smoke.dispose(); this.sky.dispose();
    for (const b of this.bounty) b.dispose();
    this.champ.dispose();
    if (this.baseSea) { this.baseSea.geometry.dispose(); (this.baseSea.material as THREE.Material).dispose(); }
  }
}
const TMPV = new THREE.Vector3();
const FLASH = new THREE.Color('#fff2c0');
const HIT = new THREE.Color('#ffd27a');
const CONF = new THREE.Color();
