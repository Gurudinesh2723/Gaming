/**
 * ProxPlay Relic Rush 3D stage. Every stage's causeway (built from the same seeded course the server runs) sits
 * inside one stadium bowl with the robot agent crowd; the venue dressing, sky, fog and light change with the stage
 * (Jungle Ruins, Desert Canyon, Ice Caverns, Sky Citadel). Runners are instanced robots carrying glowing relics; the
 * Relic Warden hovers behind them and claims relics with its eye beam. A broadcast director cuts between the chase,
 * a dolly beside the pack, the Warden cam, flyovers and the exit arch; big moments get close ups and crowd reactions.
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { rrPathPos, type GameEvent, type RrKind } from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { useDisposeLater } from '../common/dispose';
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import { DeferredEnv, FormerSet } from '../common/env';
import type { GameSource } from '../common/source';
import { cleanName } from '../common/hudkit';
import { Stadium, createCrowdBus, matchSeed, type CrowdBus } from '../common/stadium';
import { skyMaterial } from '../common/stadium/fx';
import { ITEM_HEX, ObstacleModel, RF, RFLAG, RG, RP, RS, RST, coursesOf, goTimeOf, loadoutOf, rrField, rrGlobal, runnerColors, shortName } from './frames';
import { CourseView, GROUND_Y, LW } from './courseKit';
import { RunnerKit, RUNNER_SCALE } from './runnerKit';
import { Warden } from './warden';
import { LOOKS } from './looks';

const TAU = Math.PI * 2;
const POP_LIFE = 1.4;
let WARM_RT: THREE.WebGLRenderTarget | null = null;
const warmTarget = () => (WARM_RT ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));

interface Fx { sparks: ParticlesHandle | null; dust: ParticlesHandle | null; confetti: ParticlesHandle | null }
interface World { frame: number[]; kind: RrKind; stage: number; phase: number; follow: number }

/* ---------------------------------------------------------------- sprites */
function textSprite(text: string, col: string) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d')!;
  g.font = '900 italic 80px "Barlow Condensed", "Arial Narrow", Inter, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineJoin = 'round'; g.lineWidth = 14; g.strokeStyle = 'rgba(8,6,4,0.92)'; g.strokeText(text, 256, 68);
  g.fillStyle = col; g.fillText(text, 256, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeTag(name: string, color: string) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 56;
  const g = c.getContext('2d')!;
  g.font = '600 26px Inter, system-ui, sans-serif'; g.textBaseline = 'middle';
  let s = shortName(cleanName(name));
  while (g.measureText(s).width > 214 && s.length > 3) s = s.slice(0, -2) + '…';
  const bw = Math.min(252, Math.ceil(g.measureText(s).width) + 40);
  g.fillStyle = 'rgba(7,9,14,0.84)';
  g.beginPath(); g.moveTo(10, 4); g.lineTo(bw, 4); g.lineTo(bw - 8, 52); g.lineTo(2, 52); g.closePath(); g.fill();
  g.fillStyle = color; g.fillRect(10, 4, 8, 48);
  g.fillStyle = '#F5F7FA'; g.fillText(s, 28, 29);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sp = new THREE.Sprite(mat); sp.renderOrder = 40; sp.visible = false;
  sp.center.set(bw / 2 / 256, 0.5);
  return { sp, tex, mat };
}

const POPS: Record<string, { text: string; col: string }> = {
  stumble: { text: 'STUMBLE', col: '#FFB36A' }, caught: { text: 'CAUGHT', col: '#FFB347' }, fell: { text: 'INTO THE GAP', col: '#FF6A5A' },
  double: { text: 'SECOND STUMBLE', col: '#FF6A5A' }, plank: { text: 'PLANK BREAKS', col: '#FF6A5A' }, shield: { text: 'SHIELD SAVE', col: '#5FE8FF' },
  near: { text: 'CLOSE CALL', col: '#FFE08A' }, shortcut: { text: 'SHORTCUT', col: '#9BE15D' }, through: { text: 'THROUGH', col: '#3dffb0' },
  dash: { text: 'DASH', col: ITEM_HEX[1] }, shieldUp: { text: 'SHIELD', col: ITEM_HEX[2] }, magnet: { text: 'MAGNET', col: ITEM_HEX[3] },
  got_dash: { text: '+ DASH', col: ITEM_HEX[1] }, got_shield: { text: '+ SHIELD', col: ITEM_HEX[2] }, got_magnet: { text: '+ MAGNET', col: ITEM_HEX[3] },
  first: { text: 'ESCAPED 1ST', col: '#FFE08A' }, second: { text: 'ESCAPED 2ND', col: '#E8ECF2' }, third: { text: 'ESCAPED 3RD', col: '#F0B07A' }, escaped: { text: 'ESCAPED', col: '#3dffb0' },
  gate: { text: 'OUT', col: '#FF4A5A' },
};

/* ---------------------------------------------------------------- scene controller */
export class RelicArena {
  root = new THREE.Group();
  readonly n: number;
  readonly colors: string[];
  readonly kit: RunnerKit;
  readonly warden: Warden;
  readonly obs: ObstacleModel;
  views: CourseView[] = [];
  view: CourseView | null = null;
  stage = -1;
  kind: RrKind = 'jungle';
  shake = 0;
  /** last event shots for the director */
  action: { slot: number; t: number; kind: string; wall: number } | null = null;
  pos: THREE.Vector3[];
  shown: boolean[];
  sArr: number[];
  winner = -1;
  guardS = -16;
  tailS = 0;
  tailSlot = -1;
  leader = -1;
  private prevS: number[];
  private tags: ReturnType<typeof makeTag>[];
  private pops: { sp: THREE.Sprite; born: number; slot: number }[] = [];
  private popTex = new Map<string, THREE.CanvasTexture>();
  private warm = new THREE.Scene();
  private cam: THREE.Camera | null = null;
  private v = new THREE.Vector3();
  private trailT: number[];
  private prevLane: number[];
  private laneYaw: number[];
  readonly ground: { w: number; d: number; cx: number; cz: number };
  constructor(private source: GameSource, private fx: Fx, private bus: CrowdBus, public low: boolean) {
    const parts = source.participants;
    this.n = parts.length;
    this.colors = runnerColors(source);
    const lo = parts.map((p, i) => loadoutOf(p.loadout, i));
    this.kit = new RunnerKit(this.n, this.colors, lo.map((l) => l.colorSecondary), lo.map((l) => l.frame));
    this.root.add(this.kit.group);
    this.warden = new Warden(low);
    this.root.add(this.warden.group);
    this.obs = new ObstacleModel(source);
    this.ground = groundOf(source);
    const { courses } = coursesOf(source);
    for (const c of courses) { const v = new CourseView(c, low, this.ground); this.views.push(v); this.warm.add(v.group); }
    this.tags = parts.map((p, i) => makeTag(p.name, this.colors[i]));
    for (const t of this.tags) this.root.add(t.sp);
    for (let k = 0; k < 10; k++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false }));
      sp.visible = false; sp.renderOrder = 45; this.pops.push({ sp, born: -9, slot: -1 }); this.root.add(sp);
    }
    this.pos = parts.map(() => new THREE.Vector3());
    this.shown = parts.map(() => false);
    this.sArr = parts.map(() => 0);
    this.prevS = parts.map(() => -999);
    this.trailT = parts.map(() => 0);
    this.prevLane = parts.map(() => 0);
    this.laneYaw = parts.map(() => 0);
    if (import.meta.env.DEV) (window as unknown as { __rrArena?: RelicArena }).__rrArena = this;
  }

  setCamera(c: THREE.Camera) { this.cam = c; }
  prewarm(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    if (!this.warm.children.length) return;
    const prev = gl.getRenderTarget();
    try { void gl.compileAsync(this.warm, camera, scene); gl.setRenderTarget(warmTarget()); void gl.compileAsync(this.warm, camera, scene); }
    catch { /* compiled lazily */ } finally { gl.setRenderTarget(prev); }
  }

  private ensureStage(stage: number) {
    const k = Math.max(0, Math.min(this.views.length - 1, stage));
    if (k === this.stage && this.view) return;
    if (this.view) { this.root.remove(this.view.group); this.warm.add(this.view.group); }
    this.stage = k;
    this.view = this.views[k];
    this.view.resetCoins();
    this.root.add(this.view.group);
    this.kind = this.view.course.kind;
    this.prevS.fill(-999);
  }

  private popAt(slot: number, key: string, wall: number) {
    const def = POPS[key];
    if (!def || slot < 0) return;
    let tex = this.popTex.get(key);
    if (!tex) { tex = textSprite(def.text, def.col); this.popTex.set(key, tex); }
    const p = this.pops.reduce((a, b) => (a.born < b.born ? a : b));
    (p.sp.material as THREE.SpriteMaterial).map = tex; (p.sp.material as THREE.SpriteMaterial).needsUpdate = true;
    p.born = wall; p.slot = slot; p.sp.visible = true;
  }

  private posOf(slot: number) { return this.pos[slot]; }

  onEvent(e: GameEvent, wall: number) {
    const s = typeof e.slot === 'number' ? e.slot : -1;
    const p = s >= 0 ? this.posOf(s) : null;
    const col = (k: number) => new THREE.Color(this.colors[k] ?? '#ffffff');
    switch (e.type) {
      case 'stage': this.bus.setTension(0.2); break;
      case 'go': this.bus.cue('cheer', 0.6); break;
      case 'warden': this.bus.cue('gasp', 0.75); this.shake = Math.min(1, this.shake + 0.5); this.action = { slot: -1, t: e.t, kind: 'warden', wall }; break;
      case 'stumble':
        if (p) this.fx.dust?.emit({ n: 26, x: p.x, y: 0.2, z: p.z, jitter: 0.5, spread: 2.2, up: 1.6, life: 0.9, size: 0.3, sizeVar: 0.5, gravity: 3, color: new THREE.Color(LOOKS[this.kind].deck), colorVar: 0.2 });
        this.popAt(s, 'stumble', wall); this.bus.cue('gasp', 0.45);
        this.action = { slot: s, t: e.t, kind: 'stumble', wall };
        break;
      case 'shield_save':
        if (p) this.fx.sparks?.emit({ n: 60, x: p.x, y: 1.2, z: p.z, jitter: 0.6, spread: 5, up: 2, life: 0.6, size: 0.09, gravity: 2, color: new THREE.Color('#5fe8ff').multiplyScalar(1.8) });
        this.popAt(s, 'shield', wall); this.bus.cue('cheer', 0.55);
        break;
      case 'caught': {
        const reason = String(e.reason);
        if (p) {
          if (reason === 'gap' || reason === 'plank') {
            this.popAt(s, reason === 'plank' ? 'plank' : 'fell', wall);
            this.fx.dust?.emit({ n: 40, x: p.x, y: -0.2, z: p.z, jitter: 0.8, spread: 2, up: 1, life: 1.2, size: 0.35, sizeVar: 0.5, gravity: 6, color: new THREE.Color(LOOKS[this.kind].side), colorVar: 0.2 });
          } else {
            this.warden.zap(this.v.set(p.x, 1.4, p.z), wall);
            this.popAt(s, reason === 'double_stumble' ? 'double' : reason === 'gate' || reason === 'time' ? 'gate' : 'caught', wall);
            if (!this.low) for (let k = 0; k < 4; k++) this.fx.sparks?.emit({ n: 30, x: p.x, y: 1 + k * 1.4, z: p.z, jitter: 0.5, jitterY: 0.6, spread: 2.5, up: 4, life: 1.1, size: 0.1, gravity: -2, color: new THREE.Color('#ffd27a').multiplyScalar(1.8) });
            // the teleport: a stream of light toward the stands
            const out = this.v.set(p.x - this.ground.cx, 0, p.z - this.ground.cz).normalize();
            this.fx.sparks?.emit({ n: 80, x: p.x, y: 7, z: p.z, vx: out.x * 22, vy: 6, vz: out.z * 22, spread: 2, life: 1.6, size: 0.12, gravity: 2, drag: 0.1, color: col(s).multiplyScalar(1.6), colorVar: 0.1 });
          }
        }
        this.bus.cue('gasp', 0.9);
        this.shake = Math.min(1, this.shake + 0.45);
        this.action = { slot: s, t: e.t, kind: 'caught', wall };
        break;
      }
      case 'near_miss': this.popAt(s, 'near', wall); this.bus.cue('gasp', 0.65); this.action = { slot: s, t: e.t, kind: 'near', wall }; break;
      case 'pickup':
        this.popAt(s, `got_${String(e.item)}`, wall);
        if (p) this.fx.sparks?.emit({ n: 36, x: p.x, y: 1.3, z: p.z, jitter: 0.3, spread: 3, up: 2, life: 0.5, size: 0.08, gravity: 1, color: new THREE.Color(ITEM_HEX[['', 'dash', 'shield', 'magnet'].indexOf(String(e.item))] ?? '#fff').multiplyScalar(1.8) });
        break;
      case 'use': {
        const it = String(e.item);
        this.popAt(s, it === 'shield' ? 'shieldUp' : it, wall);
        if (p && it === 'magnet') this.fx.sparks?.emit({ n: 50, x: p.x, y: 1, z: p.z, jitter: 2.5, spread: 1, up: 0.5, life: 0.6, size: 0.08, gravity: 0, color: new THREE.Color('#ff4fd8').multiplyScalar(1.8) });
        if (it === 'dash') this.action = { slot: s, t: e.t, kind: 'dash', wall };
        break;
      }
      case 'shortcut': if (e.ok) { this.popAt(s, 'shortcut', wall); this.bus.cue('cheer', 0.6); this.action = { slot: s, t: e.t, kind: 'shortcut', wall }; } break;
      case 'qualify': this.popAt(s, 'through', wall); this.bus.cue(e.last ? 'cheer' : 'applause', e.last ? 0.8 : 0.4); if (e.last) this.action = { slot: s, t: e.t, kind: 'finish', wall }; break;
      case 'finish': {
        const o = Number(e.order);
        this.popAt(s, o === 1 ? 'first' : o === 2 ? 'second' : o === 3 ? 'third' : 'escaped', wall);
        this.bus.cue(o === 1 ? 'cheer' : 'applause', o === 1 ? 1 : 0.6);
        if (p && o <= 3) this.fx.confetti?.emit({ n: this.low ? 120 : 300, x: p.x, y: 6, z: p.z, jitter: 3, jitterY: 1, spread: 5, up: 4, life: 3, size: 0.12, gravity: 3, drag: 0.6, color: new THREE.Color(o === 1 ? '#FFD36A' : '#ffffff'), colorVar: 0.5, spin: 6 });
        this.action = { slot: s, t: e.t, kind: 'finish', wall };
        break;
      }
      case 'stage_end': this.bus.cue('applause', 0.85); this.bus.setTension(0.15); break;
      case 'winner': this.winner = s; this.bus.cue('victory', 1, s); break;
    }
  }

  update(frame: number[], wall: number, dt: number) {
    const src = this.source, n = this.n, f = frame;
    const ok = f.length >= n * RS + 10;
    const stage = ok ? Math.round(rrGlobal(f, n, RG.Stage)) : 0;
    this.ensureStage(stage);
    const view = this.view!, c = view.course;
    const phase = ok ? rrGlobal(f, n, RG.Phase) : RP.Intro;
    this.obs.sync(stage);
    const goT = phase >= RP.Race ? goTimeOf(src, stage) : null;
    const gState = ok ? rrGlobal(f, n, RG.GuardState) : 0;
    view.update(src.t, wall, goT, this.obs, gState > 0);
    this.shake = Math.max(0, this.shake - dt * 2);
    this.leader = ok ? rrGlobal(f, n, RG.Leader) : -1;
    // runners
    const P = { x: 0, z: 0, yaw: 0, dx: 0, dz: 1 };
    let tail = Infinity, tailSlot = -1;
    const want = new Set<number>();
    const order: number[] = [];
    // visual pack spread: the engine grids the field in three tight columns; break them into a staggered,
    // loose pack (per runner lateral drift inside the lane and a depth stagger that eases out after the go)
    const sinceGo = goT === null ? -1 : src.t - goT;
    const packK = sinceGo < 0 ? 1 : Math.max(0, 1 - sinceGo / 5);
    for (let s = 0; s < n; s++) {
      const st = ok ? rrField(f, s, RF.State) : RST.Idle;
      const S = ok ? rrField(f, s, RF.S) : -2 - Math.floor(s / 3) * 2.1;
      const lane = ok ? rrField(f, s, RF.Lane) : (s % 3) - 1;
      const y = ok ? rrField(f, s, RF.Y) : 0;
      const fl = ok ? rrField(f, s, RF.Flags) : 0;
      const speed = ok ? rrField(f, s, RF.Speed) : 0;
      const hA = Math.sin((s + 1) * 12.9898 + stage * 78.233) * 43758.5453, hB = Math.sin((s + 1) * 39.3468 + stage * 11.135) * 24634.6345;
      const jA = (hA - Math.floor(hA)) * 2 - 1, jB = (hB - Math.floor(hB)) * 2 - 1;
      const finished = st === RST.Idle && S > c.sMax - 8;
      const latOff = finished ? 0 : jA * (0.2 + 0.14 * packK);
      const depthOff = finished ? 0 : (jB * 0.9 + ((s % 3) - 1) * 0.55) * packK;
      rrPathPos(c, Math.max(c.sMin, Math.min(c.sMax, S + depthOff)), lane + latOff, P);
      const glow = s === this.leader && (st === RST.Run || st === RST.Dash || st === RST.Jump || st === RST.Slide) ? 1 : 0;
      // turn into lane changes (lane + is to the runner's right, a negative yaw delta)
      const lv = dt > 0 ? (lane - this.prevLane[s]) / dt : 0;
      this.prevLane[s] = lane;
      this.laneYaw[s] += (Math.max(-0.45, Math.min(0.45, -lv * 0.2)) - this.laneYaw[s]) * Math.min(1, dt * 10);
      const vis = this.kit.pose(s, P.x, y, P.z, P.yaw + this.laneYaw[s], st, speed, fl, wall, dt, glow);
      this.pos[s].set(P.x, y, P.z);
      this.shown[s] = vis;
      this.sArr[s] = S;
      const running = st === RST.Run || st === RST.Jump || st === RST.Slide || st === RST.Stumble || st === RST.Dash;
      if (running) {
        if (this.prevS[s] > -900) view.collect(this.prevS[s], S, lane, (fl & RFLAG.Magnet) > 0);
        if (S < tail) { tail = S; tailSlot = s; }
        order.push(s);
        // relic glow trail (leader brighter), dash streaks, sand plumes
        if (!this.low && wall - this.trailT[s] > (glow ? 0.03 : 0.12)) {
          this.trailT[s] = wall;
          const r = this.kit.relicOf(s, this.v);
          this.fx.sparks?.emit({ n: glow ? 3 : 1, x: r.x, y: r.y, z: r.z, jitter: 0.05, spread: 0.3, up: 0.1, life: glow ? 0.9 : 0.4, size: glow ? 0.16 : 0.08, size1: 0.02, gravity: 0, color: new THREE.Color(glow ? '#FFD36A' : this.colors[s]).multiplyScalar(1.6) });
          if (fl & RFLAG.Dash) this.fx.sparks?.emit({ n: 6, x: P.x, y: 0.9 * RUNNER_SCALE, z: P.z, vx: -P.dx * 6, vz: -P.dz * 6, jitter: 0.3, jitterY: 0.5, spread: 1, life: 0.35, size: 0.1, gravity: 0, color: new THREE.Color('#FF9A3D').multiplyScalar(1.8) });
          if (fl & RFLAG.Sand) this.fx.dust?.emit({ n: 3, x: P.x, y: 0.2, z: P.z, vx: -P.dx * 2, vz: -P.dz * 2, jitter: 0.4, spread: 1, up: 1.2, life: 0.8, size: 0.35, sizeVar: 0.4, gravity: 1, color: new THREE.Color('#e8c088'), colorVar: 0.1 });
        }
        if (st === RST.Run && !this.low && Math.random() < dt * 3) this.fx.dust?.emit({ n: 2, x: P.x, y: 0.05, z: P.z, jitter: 0.25, spread: 0.6, up: 0.6, life: 0.5, size: 0.18, gravity: 1, color: new THREE.Color(LOOKS[this.kind].deckDark), colorVar: 0.15 });
      }
      this.prevS[s] = running ? S : -999;
    }
    this.tailS = tail === Infinity ? 0 : tail; this.tailSlot = tailSlot;
    order.sort((a, b) => this.sArr[b] - this.sArr[a]);
    for (const s of order.slice(0, 3)) want.add(s);
    if (this.followSlot >= 0 && this.followSlot < n) want.add(this.followSlot);
    if (tailSlot >= 0) want.add(tailSlot);
    // course bursts (coins, pillars, crumbles, planks)
    for (const b of view.bursts) {
      if (b.kind === 'coin') { if (!this.low) this.fx.sparks?.emit({ n: 6, x: b.x, y: b.y, z: b.z, jitter: 0.1, spread: 2.2, up: 1.5, life: 0.35, size: 0.07, gravity: 4, color: new THREE.Color('#FFD36A').multiplyScalar(1.8) }); continue; }
      const dc = b.kind === 'icicle' ? '#cfefff' : b.kind === 'pillar' ? '#d8a070' : b.kind === 'plank' ? '#8a6a42' : LOOKS[this.kind].deck;
      this.fx.dust?.emit({ n: this.low ? 30 : 70, x: b.x, y: b.y + 0.4, z: b.z, jitter: 1.2, spread: 3, up: 2.5, life: 1.4, size: 0.45, sizeVar: 0.6, gravity: 3, color: new THREE.Color(dc), colorVar: 0.2 });
      this.shake = Math.min(1, this.shake + 0.3);
      this.bus.cue('gasp', 0.5);
    }
    view.bursts.length = 0;
    // the Warden
    const gS = ok ? rrGlobal(f, n, RG.GuardS) : -16;
    this.guardS = gS;
    rrPathPos(c, Math.max(c.sMin + 2, gS), 0, P);
    const gap = tail === Infinity ? 20 : tail - gS;
    this.warden.update(P.x, P.z, P.yaw, gState, Math.max(0, Math.min(1, 1 - (gap - 1.5) / 7)), wall, dt);
    // name tags
    const cam = this.cam;
    const near: [number, number][] = [];
    for (let s = 0; s < n; s++) {
      const tag = this.tags[s];
      tag.sp.visible = false;
      if (!this.shown[s] || !cam || !want.has(s)) continue;
      const p = this.pos[s];
      tag.sp.position.set(p.x, p.y + 2.75 * RUNNER_SCALE / 1.32, p.z);
      const d = cam.position.distanceTo(tag.sp.position);
      if (d > 70 || d < 6) continue;
      const k = Math.max(0.6, Math.min(2.6, d / 15));
      tag.sp.scale.set(1.7 * k, 0.37 * k, 1);
      near.push([s === this.followSlot ? -1 : d, s]);
    }
    near.sort((a, b) => a[0] - b[0]);
    const shownP: THREE.Vector3[] = [];
    if (phase !== RP.Ended) for (const [, s] of near) {
      if (shownP.length >= 5) break;
      const p = this.tags[s].sp.position;
      if (shownP.some((q) => q.distanceTo(p) < 1.6)) continue;
      this.tags[s].sp.visible = true;
      shownP.push(p);
    }
    // pops
    for (const p of this.pops) {
      const age = wall - p.born;
      if (age > POP_LIFE || p.slot < 0) { p.sp.visible = false; continue; }
      const at = this.pos[p.slot];
      const u = age / POP_LIFE;
      p.sp.position.set(at.x, at.y + 3.6 + u * 1.2, at.z);
      const d = cam ? cam.position.distanceTo(p.sp.position) : 20;
      const k = Math.max(0.8, Math.min(3, d / 14)) * (age < 0.12 ? age / 0.12 : 1);
      p.sp.scale.set(3.2 * k, 0.8 * k, 1);
      (p.sp.material as THREE.SpriteMaterial).opacity = u < 0.75 ? 1 : (1 - u) / 0.25;
      p.sp.visible = true;
    }
    this.kit.commit();
    // crowd tension: the Warden on the straggler's heels, the race for the last places
    if (ok) {
      const quota = rrGlobal(f, n, RG.Quota), through = rrGlobal(f, n, RG.Qualified);
      const ten = phase === RP.Race ? Math.min(1, 0.25 + Math.max(0, 1 - gap / 8) * 0.45 + Math.pow(Math.min(1, through / Math.max(1, quota)), 2) * 0.35)
        : phase === RP.Countdown ? 0.55 : phase === RP.Intro ? 0.2 : 0.1;
      this.bus.setTension(ten);
    }
  }

  followSlot = -1;

  dispose() {
    for (const v of this.views) v.dispose();
    this.kit.dispose();
    this.warden.dispose();
    for (const t of this.tags) { t.tex.dispose(); t.mat.dispose(); }
    for (const p of this.pops) (p.sp.material as THREE.Material).dispose();
    for (const t of this.popTex.values()) t.dispose();
  }
}

/** one floor rectangle for the whole match (every stage's causeway inside) */
export function groundOf(source: GameSource) {
  const { courses } = coursesOf(source);
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const c of courses) { x0 = Math.min(x0, c.bounds.x0); x1 = Math.max(x1, c.bounds.x1); z0 = Math.min(z0, c.bounds.z0); z1 = Math.max(z1, c.bounds.z1); }
  if (!Number.isFinite(x0)) { x0 = -60; x1 = 60; z0 = -50; z1 = 50; }
  const m = 8;
  return { w: x1 - x0 + 2 * m, d: z1 - z0 + 2 * m, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 };
}

/* ---------------------------------------------------------------- React glue */
function Rig({ source, world, fx, onEvent, timeScale, bus, arenaRef, low, follow }: {
  source: GameSource; world: World; fx: Fx; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>;
  timeScale: { current: number }; bus: CrowdBus; arenaRef: React.MutableRefObject<RelicArena | null>; low: boolean; follow: number | null;
}) {
  const arena = useMemo(() => new RelicArena(source, fx, bus, low), [source, fx, bus]); // eslint-disable-line react-hooks/exhaustive-deps
  arena.low = low;
  useDisposeLater(() => arena.dispose(), [arena]);
  arenaRef.current = arena;
  const camera = useThree((s) => s.camera), gl = useThree((s) => s.gl), scene = useThree((s) => s.scene);
  arena.setCamera(camera);
  arena.followSlot = follow ?? -1;
  useEffect(() => {
    const run = () => arena.prewarm(gl, scene, camera);
    const a = window.setTimeout(run, 1500), b = window.setTimeout(run, 7000);
    return () => { window.clearTimeout(a); window.clearTimeout(b); };
  }, [arena, gl, scene, camera]);
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    const wall = st.clock.elapsedTime;
    for (const e of source.drainEvents()) { onEvent.current?.(e); arena.onEvent(e, wall); }
    arena.update(world.frame, wall, Math.min(0.05, rdt) * (source.rate > 0 ? Math.min(3, source.rate) : 0));
    world.kind = arena.kind;
    world.stage = arena.stage;
    const n = source.participants.length;
    world.phase = world.frame.length >= n * RS + 10 ? rrGlobal(world.frame, n, RG.Phase) : RP.Intro;
  });
  return <primitive object={arena.root} />;
}

function SkyDome({ world }: { world: World }) {
  const mesh = useMemo(() => {
    const L = LOOKS[world.kind];
    const m = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), skyMaterial({ sky: { top: L.sky.top, horizon: L.sky.hor, glow: L.sky.glow, stars: L.sky.stars } } as unknown as Parameters<typeof skyMaterial>[0]));
    m.renderOrder = -9; m.frustumCulled = false;
    return m;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useDisposeLater(() => { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }, [mesh]);
  const c = useMemo(() => new THREE.Color(), []);
  useFrame((st) => {
    const u = (mesh.material as THREE.ShaderMaterial).uniforms, L = LOOKS[world.kind];
    u.uTop.value.lerp(c.set(L.sky.top), 0.05); u.uHor.value.lerp(c.set(L.sky.hor), 0.05); u.uGlow.value.lerp(c.set(L.sky.glow), 0.05);
    u.uStars.value += (L.sky.stars - u.uStars.value) * 0.05; u.uTime.value = st.clock.elapsedTime;
    mesh.position.copy(st.camera.position);
  });
  return <primitive object={mesh} />;
}

function StageLights({ world }: { world: World }) {
  const scene = useThree((s) => s.scene);
  const amb = useRef<THREE.AmbientLight>(null), key = useRef<THREE.DirectionalLight>(null), rim = useRef<THREE.DirectionalLight>(null), hemi = useRef<THREE.HemisphereLight>(null);
  const c = useMemo(() => new THREE.Color(), []);
  // the stage owns the backdrop (sky, fog, floor), so the Sky Citadel can float over a cloud sea below the stands
  useEffect(() => {
    const L = LOOKS[world.kind];
    const prevFog = scene.fog, prevBg = scene.background;
    scene.fog = new THREE.Fog(L.fog, L.fogNear, L.fogFar);
    scene.background = new THREE.Color(L.bg);
    return () => { scene.fog = prevFog; scene.background = prevBg; };
  }, [scene]); // eslint-disable-line react-hooks/exhaustive-deps
  useFrame(() => {
    const L = LOOKS[world.kind];
    if (amb.current) { amb.current.intensity += (L.amb - amb.current.intensity) * 0.06; amb.current.color.lerp(c.set(L.ambColor), 0.06); }
    if (key.current) { key.current.intensity += (L.key - key.current.intensity) * 0.06; key.current.color.lerp(c.set(L.keyColor), 0.06); }
    if (rim.current) { rim.current.intensity += (L.rimI - rim.current.intensity) * 0.06; rim.current.color.lerp(c.set(L.rim), 0.06); }
    if (hemi.current) { hemi.current.color.lerp(c.set(L.hemiTop), 0.06); hemi.current.groundColor.lerp(c.set(L.hemiBottom), 0.06); }
    scene.environmentIntensity += (L.env - scene.environmentIntensity) * 0.06;
    if (scene.fog instanceof THREE.Fog) { scene.fog.color.lerp(c.set(L.fog), 0.06); scene.fog.near += (L.fogNear - scene.fog.near) * 0.06; scene.fog.far += (L.fogFar - scene.fog.far) * 0.06; }
    if (scene.background instanceof THREE.Color) scene.background.lerp(c.set(L.bg), 0.06);
  });
  return (
    <>
      <ambientLight ref={amb} intensity={0.55} color="#f2e6c8" />
      <directionalLight ref={key} position={[-60, 90, 40]} intensity={2.6} color="#ffe0a8" />
      <directionalLight ref={rim} position={[70, 30, -60]} intensity={1.0} color="#7fe0b0" />
      <hemisphereLight ref={hemi} args={['#cfe6c0', '#2a3020', 0.5]} />
    </>
  );
}

/* ---------------------------------------------------------------- camera director */
type Shot = 'fly' | 'grid' | 'chase' | 'side' | 'warden' | 'finish' | 'action' | 'results' | 'winner';
function Director({ mode, follow, arenaRef, source }: { mode: string; follow: number | null; arenaRef: React.MutableRefObject<RelicArena | null>; source: GameSource }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({
    p: new THREE.Vector3(0, 60, 90), l: new THREE.Vector3(), tp: new THREE.Vector3(), tl: new THREE.Vector3(), init: false,
    shot: 'fly' as Shot, until: 0, count: 0, lastStage: -1, lastPhase: -1, orbit: 0, seenAction: -1, actionSlot: -1, fov: 46, side: 1, subjS: 0,
  });
  useFrame((st, rdt) => {
    const A = arenaRef.current;
    if (!A || !A.view) return;
    if (mode === 'free') return;
    const c = cur.current;
    const dt = Math.min(0.05, rdt);
    const wall = st.clock.elapsedTime;
    const course = A.view.course;
    const n = A.n;
    const f: number[] = [];
    source.sample(f);
    const ok = f.length >= n * RS + 10;
    const phase = ok ? rrGlobal(f, n, RG.Phase) : RP.Intro;
    const aspect = size.width / Math.max(1, size.height);
    const portrait = aspect < 0.95;
    const far = portrait ? 1.55 : 1;
    const P = { x: 0, z: 0, yaw: 0, dx: 0, dz: 1 };
    const at = (s: number, lane: number, y: number, out: THREE.Vector3) => { rrPathPos(course, Math.max(course.sMin, Math.min(course.sMax, s)), lane, P); return out.set(P.x, y, P.z); };
    const g = A.ground;
    const ext = Math.max(g.w, g.d);
    const cut = (s: Shot, len: number) => { if (c.shot !== s) c.init = false; c.shot = s; c.until = wall + len; };
    /** the side of the causeway that faces the middle of the arena (cameras never back into the stands) */
    const inward = (sAt: number) => { const a = at(sAt, 3, 0, new THREE.Vector3()), b = at(sAt, -3, 0, new THREE.Vector3()); return Math.hypot(a.x - g.cx, a.z - g.cz) < Math.hypot(b.x - g.cx, b.z - g.cz) ? 1 : -1; };
    if (A.stage !== c.lastStage) { c.lastStage = A.stage; cut('fly', 3); c.orbit = Math.random() * TAU; }
    if (phase !== c.lastPhase) {
      c.lastPhase = phase;
      if (phase === RP.Countdown) cut('grid', 3.5);
      else if (phase === RP.Race) cut('chase', 7);
      else if (phase === RP.Results) cut('results', 6);
      else if (phase === RP.Ended) cut('winner', 30);
      else if (phase === RP.Intro) cut('fly', 7);
    }
    // the leader and the pack
    let lead = -1, leadS = -1e9;
    for (let s = 0; s < n; s++) { const stt = ok ? rrField(f, s, RF.State) : 0; if (A.shown[s] && (stt === RST.Run || stt === RST.Jump || stt === RST.Slide || stt === RST.Dash || stt === RST.Stumble) && A.sArr[s] > leadS) { leadS = A.sArr[s]; lead = s; } }
    if (lead < 0) { for (let s = 0; s < n; s++) if (A.shown[s] && A.sArr[s] > leadS) { leadS = A.sArr[s]; lead = s; } }
    const gap = A.tailS - A.guardS;
    let shot: Shot = c.shot;
    let subj = lead;
    // pack focus: the leading runners (the chase frames the front of the race, not just the leader)
    const front: number[] = [];
    for (let s = 0; s < n; s++) { const stt = ok ? rrField(f, s, RF.State) : 0; if (A.shown[s] && (stt === RST.Run || stt === RST.Jump || stt === RST.Slide || stt === RST.Dash || stt === RST.Stumble)) front.push(s); }
    front.sort((a, b) => A.sArr[b] - A.sArr[a]);
    const packS = front.length ? front.slice(0, 4).reduce((a, s) => a + A.sArr[s], 0) / Math.min(4, front.length) : leadS;
    if (mode === 'chase') shot = phase === RP.Race ? 'chase' : c.shot;
    else if (mode === 'flyover') shot = 'fly';
    else if (mode === 'follow' && follow != null && follow >= 0 && follow < n && A.shown[follow]) { shot = 'chase'; subj = follow; }
    else if (phase === RP.Race) {
      // auto director: big moments first, then the rhythm of chase, dolly, Warden cam and flyover
      const act = A.action;
      if (act && act.wall > c.seenAction && wall - act.wall < 0.3 && (act.kind === 'caught' || act.kind === 'shortcut' || act.kind === 'finish' || act.kind === 'near')) {
        c.seenAction = act.wall;
        c.actionSlot = act.slot;
        cut(act.kind === 'caught' || act.kind === 'near' ? 'warden' : 'action', act.kind === 'caught' ? 3.2 : 2.6);
      } else if (wall > c.until) {
        c.count++;
        const nearFinish = lead >= 0 && course.finish - leadS < 32;
        if (nearFinish) cut('finish', 5);
        else if (gap < 3.5 && c.shot !== 'warden') cut('warden', 4);
        else { const seq: Shot[] = ['chase', 'side', 'chase', 'warden', 'chase', 'fly']; cut(seq[c.count % seq.length], c.count % 6 === 5 ? 3.5 : 5.5); c.side = c.count % 2 ? 1 : -1; }
      }
      shot = c.shot;
      if (shot === 'action' && c.actionSlot >= 0 && A.shown[c.actionSlot]) subj = c.actionSlot;
      if (shot === 'warden' && c.actionSlot >= 0 && A.shown[c.actionSlot] && wall < c.until && A.action?.kind === 'near') subj = c.actionSlot;
    }
    // dev only: force a shot for posters and screenshots (window.__rrShot = 'warden' | 'chase' | ...)
    const forced = import.meta.env.DEV ? (window as unknown as { __rrShot?: Shot }).__rrShot : undefined;
    if (forced) { shot = forced; subj = lead; }
    let k = 2.2, fov = 46;
    const P1 = c.tp, L1 = c.tl;
    const sSub = subj >= 0 ? (subj === lead && mode !== 'follow' && (shot === 'chase' || shot === 'side') ? packS + 2 : A.sArr[subj]) : 0;
    c.subjS += (sSub - c.subjS) * Math.min(1, dt * 6);
    if (!c.init) c.subjS = sSub;
    const ss = c.subjS;
    switch (shot) {
      case 'fly': {
        if (phase === RP.Race && lead >= 0) {
          // helicopter: high above the front of the race, slowly circling it
          c.orbit += dt * 0.16;
          const ctr = at(packS, 0, 0, new THREE.Vector3());
          const d = 24 * far;
          P1.set(ctr.x + Math.sin(c.orbit) * d, 19 * far, ctr.z + Math.cos(c.orbit) * d);
          L1.set(ctr.x, 0, ctr.z);
          k = 1.6; fov = 46;
          break;
        }
        c.orbit += dt * 0.07;
        const d = ext * 0.62 * far;
        const cx = g.cx, cz = g.cz;
        P1.set(cx + Math.sin(c.orbit) * d, d * 0.62, cz + Math.cos(c.orbit) * d);
        const mid = lead >= 0 && phase === RP.Race ? at(leadS, 0, 0, new THREE.Vector3()) : new THREE.Vector3(cx, 0, cz);
        L1.set(cx * 0.6 + mid.x * 0.4, -2, cz * 0.6 + mid.z * 0.4);
        k = 1.2; fov = 48;
        break;
      }
      case 'grid': {
        at(9, 0.4, 3.4 * (portrait ? 1.4 : 1), P1);
        at(-12, 0, 2.6, L1);
        k = 2; fov = 50;
        break;
      }
      case 'chase': {
        const fol = mode === 'follow';
        const back = (fol ? 8 : 12.5) * far;
        at(ss - back, 0, (fol ? 4.6 : 7.2) * (portrait ? 1.2 : 1), P1);
        at(ss + (fol ? 8 : 11), 0, fol ? 1.0 : 0.2, L1);
        k = 3.2; fov = 50;
        break;
      }
      case 'side': {
        at(ss - 1, inward(ss) * 3.4 * Math.min(1.25, far), 3.8, P1);
        at(ss + 2, 0, 1.2, L1);
        k = 2.6; fov = 48;
        break;
      }
      case 'warden': {
        const tS = c.actionSlot >= 0 && A.shown[c.actionSlot] && subj === c.actionSlot ? A.sArr[c.actionSlot] : A.tailS;
        at(tS + 14 * far, inward(tS) * 1.3, 4.0, P1);
        at((tS + A.guardS) / 2, 0, 3.3, L1);
        k = 2.6; fov = 50;
        break;
      }
      case 'action': {
        at(ss + 3, inward(ss) * 3.6 * far, 2.6, P1);
        at(ss, 0, 1.2, L1);
        k = 3; fov = 44;
        break;
      }
      case 'finish': {
        at(course.finish + 9, 0.7, 3.3 * (portrait ? 1.3 : 1), P1);
        at(Math.min(course.finish - 6, ss), 0, 2.0, L1);
        k = 2.2; fov = 48;
        break;
      }
      case 'results': {
        c.orbit += dt * 0.25;
        const ctr = at(course.finish + 3, 0, 1.5, new THREE.Vector3());
        const d = 15 * far;
        P1.set(ctr.x + Math.sin(c.orbit) * d, 7, ctr.z + Math.cos(c.orbit) * d);
        L1.copy(ctr);
        k = 1.5; fov = 46;
        break;
      }
      case 'winner': {
        c.orbit += dt * 0.3;
        const w = A.winner >= 0 && A.shown[A.winner] ? A.pos[A.winner] : at(course.finish + 4, 0, 0, new THREE.Vector3());
        const d = 7.5 * far;
        P1.set(w.x + Math.sin(c.orbit) * d, w.y + 3, w.z + Math.cos(c.orbit) * d);
        L1.set(w.x, w.y + 1.6, w.z);
        k = 1.8; fov = 42;
        break;
      }
    }
    // stay over the arena floor, never inside the stands
    const mx = g.w / 2 - 7, mz = g.d / 2 - 7;
    if (P1.y < 30) { P1.x = Math.max(g.cx - mx, Math.min(g.cx + mx, P1.x)); P1.z = Math.max(g.cz - mz, Math.min(g.cz + mz, P1.z)); }
    if (!c.init) { c.p.copy(P1); c.l.copy(L1); c.init = true; }
    c.p.lerp(P1, 1 - Math.exp(-dt * k));
    c.l.lerp(L1, 1 - Math.exp(-dt * k * 1.4));
    camera.position.copy(c.p);
    if (camera.position.y < 1.4) camera.position.y = 1.4;
    const sh = A.shake;
    if (sh > 0.01) { const tt = wall * 37; camera.position.x += Math.sin(tt) * sh * 0.2; camera.position.y += Math.cos(tt * 1.3) * sh * 0.16; }
    camera.lookAt(c.l);
    c.fov += (fov - c.fov) * Math.min(1, dt * 2.5);
    if (Math.abs(camera.fov - c.fov) > 0.05) { camera.fov = c.fov; camera.updateProjectionMatrix(); }
    void LW;
  });
  return null;
}

const FORMERS = [
  { intensity: 2.2, color: '#fff4e0', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [10, 10, 1] as [number, number, number] },
  { intensity: 1.2, color: '#FFB347', position: [-9, 3, 4] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
  { intensity: 1.0, color: '#7FE8FF', position: [9, 3, -4] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
];

const VENUES = ['relic-colosseum', 'relic-sanctum', 'relic-nightfall'];

export function RelicStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#0b0d0a' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/relicrush.jpg" label="Raising the causeway" />}>
      {(stage) => <RelicCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function RelicCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const world = useMemo<World>(() => ({ frame: [], kind: coursesOf(source).courses[0]?.kind ?? 'jungle', stage: 0, phase: 0, follow: -1 }), [source]);
  const sparksRef = useRef<ParticlesHandle>(null), dustRef = useRef<ParticlesHandle>(null), confRef = useRef<ParticlesHandle>(null);
  const fx = useMemo<Fx>(() => ({ get sparks() { return sparksRef.current; }, get dust() { return dustRef.current; }, get confetti() { return confRef.current; } }) as Fx, []);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const tex = useMemo(() => dotTex(), []);
  const bus = useMemo(() => createCrowdBus(), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const arenaRef = useRef<RelicArena | null>(null);
  const seed = useMemo(() => matchSeed(source as unknown as Parameters<typeof matchSeed>[0]), [source]);
  const colors = useMemo(() => runnerColors(source), [source]);
  const ground = useMemo(() => groundOf(source), [source]);
  const venue = source.venue && VENUES.includes(source.venue) ? source.venue : VENUES[seed % VENUES.length];
  return (
    <Canvas frameloop={stage.frameloop} dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]} eventSource={stage.eventSource} onCreated={stage.onCreated}
      camera={{ position: [0, 60, 90], fov: 46, near: 0.3, far: 3000 }} gl={{ antialias: !initialLow, powerPreference: 'high-performance' }} style={{ position: 'absolute', inset: 0 }}>
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <group position={[ground.cx, GROUND_Y - 0.05, ground.cz]}>
          <Stadium bus={bus} game="relicrush" venue={venue} seed={seed} layout="bowl" bounds={{ w: ground.w, d: ground.d }} scale={1.8} teamColors={colors.slice(0, 4)} muted={muted} lite={lite || low} backdrop={false} lights />
        </group>
        <SkyDome world={world} />
      </Suspense>
      <Suspense fallback={null}>
        <DeferredEnv k="relicrush"><FormerSet bg="#0b0d0a" formers={FORMERS} /></DeferredEnv>
      </Suspense>
      <StageLights world={world} />
      <Rig source={source} world={world} fx={fx} onEvent={onEventRef} timeScale={timeScale} bus={bus} arenaRef={arenaRef} low={initialLow || lite} follow={follow ?? null} />
      <Particles ref={sparksRef} max={low ? 900 : 2600} map={tex} additive hot={0.6} floor={-6} timeScale={timeScale} />
      <Particles ref={dustRef} max={low ? 400 : 1200} map={tex} floor={-6} timeScale={timeScale} />
      <Particles ref={confRef} max={low ? 500 : 1200} map={tex} floor={-6} timeScale={timeScale} renderOrder={11} />
      <Director mode={camera} follow={follow} arenaRef={arenaRef} source={source} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[ground.cx, 0, ground.cz]} minDistance={4} maxDistance={320} maxPolarAngle={1.5} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.75, luminanceThreshold: 0.9, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.3, darkness: 0.55 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default RelicStage;
