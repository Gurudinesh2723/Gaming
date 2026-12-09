/**
 * ProxPlay Core Run 3D stage. The approved board art (boardArt.ts, a port of the prototype) is painted once into
 * the top of a themed dais that sits in the shared living stadium. On top of it, in 3D: glossy pawns with the agent
 * initial, the waving flag on the core, the mover's dotted path, active and target rings, pop text, bursts and the
 * win confetti. Pawn motion is rebuilt every frame from the move / pushed / portal / swap events by presentation time,
 * so live, replay, pause and seek always agree. Board geometry comes only from coreRunBoard (engine).
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { coreRunBoard, type CoreRunBoard, type GameEvent } from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { glowTex } from '../../three/materials';
import { useDisposeLater } from '../common/dispose';
import { DeferredEnv, FormerSet } from '../common/env';
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import type { GameSource } from '../common/source';
import { Stadium, createCrowdBus, type CrowdBus } from '../common/stadium';
import { ARENA_BASE, DISPLAY_FONT, SQUARE_CORNER, drawBoard, type BoardShape } from './boardArt';
import { ARENA_LOOK, CRF, CRG, CRP, HOP_SEC, JUMP_SEC, PUSH_SEC, arenaOf, coreRunColors, crField, crHeader, crReady, emblemOf, initialOf, shortName } from './frames';

const K = 7; // board units to world units
const Y = 0.5; // dais top
const TAU = Math.PI * 2;
const POP = 1.6; // pop text lifetime (s)

const DAIS_SIDE: Record<string, string> = { temple: '#b89a5e', spiral: '#1b2150', circuit: '#0b2a2e', garden: '#6f7a5e', hive: '#4a3210' };
const FLAG_COL: Record<string, string> = { temple: '#e0a21c', spiral: '#ff5d7a', circuit: '#e0a21c', garden: '#e0a21c', hive: '#e0a21c' };
const BG: Record<string, string> = { temple: '#0b0806', spiral: '#04050d', circuit: '#020707', garden: '#070b08', hive: '#090602' };

function shapeOf(sh: BoardShape, R: number): THREE.Shape {
  const s = new THREE.Shape();
  if (sh === 'circle') { s.absarc(0, 0, R, 0, TAU, false); return s; }
  if (sh === 'hex') {
    const r = R / Math.cos(Math.PI / 6);
    for (let k = 0; k < 6; k++) { const a = (k * Math.PI) / 3; if (k) s.lineTo(Math.cos(a) * r, Math.sin(a) * r); else s.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
    s.closePath(); return s;
  }
  const c = SQUARE_CORNER * K;
  s.moveTo(-R + c, -R); s.lineTo(R - c, -R); s.quadraticCurveTo(R, -R, R, -R + c); s.lineTo(R, R - c); s.quadraticCurveTo(R, R, R - c, R);
  s.lineTo(-R + c, R); s.quadraticCurveTo(-R, R, -R, R - c); s.lineTo(-R, -R + c); s.quadraticCurveTo(-R, -R, -R + c, -R);
  return s;
}

/** extruded dais: caps (group 0) get world mapped UVs for the board texture, sides (group 1) the rim colour */
function daisGeometry(sh: BoardShape, R: number, depth: number, bevel: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shapeOf(sh, R), { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: sh === 'circle' ? 96 : 8 });
  g.rotateX(-Math.PI / 2);
  const pos = g.getAttribute('position') as THREE.BufferAttribute, uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) / K + 1) / 2, 1 - (pos.getZ(i) / K + 1) / 2);
  uv.needsUpdate = true;
  return g;
}

function letterTex(ch: string, col: string): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.font = `900 92px ${DISPLAY_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineJoin = 'round'; g.lineWidth = 12; g.strokeStyle = new THREE.Color(col).multiplyScalar(0.45).getStyle(); g.strokeText(ch, 64, 70);
  g.fillStyle = '#ffffff'; g.fillText(ch, 64, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function skipTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#2d241d'; g.beginPath(); g.arc(32, 32, 28, 0, TAU); g.fill(); g.strokeStyle = '#ff7a66'; g.lineWidth = 5; g.stroke();
  g.lineCap = 'round'; g.lineWidth = 7; g.beginPath(); g.moveTo(21, 21); g.lineTo(43, 43); g.moveTo(43, 21); g.lineTo(21, 43); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function blobTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.25)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
function popTex(text: string, col: string): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d')!;
  g.font = `900 84px ${DISPLAY_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineJoin = 'round'; g.lineWidth = 16; g.strokeStyle = 'rgba(12,8,6,0.9)'; g.strokeText(text, 256, 68);
  g.fillStyle = col; g.fillText(text, 256, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

interface Pawn { g: THREE.Group; mat: THREE.MeshPhysicalMaterial; letter: THREE.Sprite; shadow: THREE.Mesh; skip: THREE.Sprite; head: number }
interface Fx { at: number; fire: () => void }
interface PopDef { text: string; col: string }
const POPS: Record<string, PopDef> = {
  bump: { text: 'BUMP', col: '#ffffff' }, boost: { text: 'ROLL AGAIN', col: '#f0c75a' }, trap: { text: 'TRAPPED', col: '#ff7a66' },
  skip: { text: 'SKIP TURN', col: '#ff9d8a' }, portal: { text: 'PORTAL', col: '#b9adff' }, swap: { text: 'SWAP', col: '#5ff2dc' }, flag: { text: 'FLAG', col: '#ffe08a' },
};

export class BoardRig {
  root = new THREE.Group();
  readonly board: CoreRunBoard;
  readonly arena: CoreRunBoard['arena'];
  readonly colors: string[];
  readonly cols: THREE.Color[];
  private disp: { dispose(): void }[] = [];
  private tex: THREE.CanvasTexture;
  private canvas: HTMLCanvasElement;
  private seats: { color: string; name: string; emblem: string }[];
  private pawns: Pawn[] = [];
  private flag: THREE.Group;
  private cloth: THREE.Mesh;
  private clothBase: Float32Array;
  private coreGlow: THREE.Mesh;
  private ring: THREE.Mesh; private ringMat: THREE.MeshBasicMaterial;
  private target: THREE.Mesh; private targetMat: THREE.MeshBasicMaterial;
  private dots: THREE.InstancedMesh;
  private pops: THREE.Sprite[] = [];
  private popTex = new Map<string, THREE.CanvasTexture>();
  private fx: Fx[] = [];
  private v = new THREE.Vector3(); private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private s = new THREE.Vector3(); private c = new THREE.Color();
  pos: THREE.Vector3[] = [];
  lastT = 0;
  endAt = -99;
  winner = -1;
  focus = new THREE.Vector3();
  actor = -1;
  moveAt = -99;

  constructor(private source: GameSource, lowEnd: boolean) {
    const parts = source.participants, n = parts.length;
    this.arena = arenaOf(source.venue);
    this.board = coreRunBoard(this.arena, Math.max(2, Math.min(8, n)));
    this.colors = coreRunColors(parts);
    this.cols = this.colors.map((h) => new THREE.Color(h));
    this.seats = parts.map((p, i) => ({ color: this.colors[i], name: shortName(p.name), emblem: emblemOf(p.loadout) }));
    // board texture
    const size = lowEnd ? 1536 : 2048;
    this.canvas = document.createElement('canvas'); this.canvas.width = this.canvas.height = size;
    this.paint();
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 8;
    if (typeof document !== 'undefined' && document.fonts) document.fonts.load(`800 40px ${DISPLAY_FONT}`).then(() => { this.paint(); this.tex.needsUpdate = true; }).catch(() => {});
    const { shape, B } = ARENA_BASE[this.arena];
    const top = new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: false });
    const side = new THREE.MeshStandardMaterial({ color: DAIS_SIDE[this.arena], roughness: 0.45, metalness: this.arena === 'circuit' || this.arena === 'spiral' ? 0.6 : 0.15 });
    const dg = daisGeometry(shape, B * K, Y - 0.06, 0.06);
    const dais = new THREE.Mesh(dg, [top, side]);
    const pg = daisGeometry(shape, B * K + 0.35, 0.16, 0.04);
    const plinth = new THREE.Mesh(pg, new THREE.MeshStandardMaterial({ color: new THREE.Color(DAIS_SIDE[this.arena]).multiplyScalar(0.55), roughness: 0.5, metalness: 0.4 }));
    const trim = new THREE.Mesh(daisGeometry(shape, B * K + 0.2, 0.02, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(ARENA_LOOK[this.arena].acc).multiplyScalar(1.3), toneMapped: false }));
    trim.position.y = 0.17;
    this.root.add(plinth, trim, dais);
    this.disp.push(this.tex, top, side, dg, pg, plinth.material as THREE.Material, trim.geometry, trim.material as THREE.Material);

    // core glow + flag
    const glowM = new THREE.MeshBasicMaterial({ map: glowTex(), color: new THREE.Color(ARENA_LOOK[this.arena].acc), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const glowG = new THREE.PlaneGeometry(1, 1); glowG.rotateX(-Math.PI / 2);
    this.coreGlow = new THREE.Mesh(glowG, glowM); this.coreGlow.position.y = Y + 0.01; this.coreGlow.renderOrder = 3;
    this.root.add(this.coreGlow);
    this.flag = new THREE.Group();
    const poleM = new THREE.MeshStandardMaterial({ color: this.arena === 'spiral' || this.arena === 'circuit' ? '#dfe6ff' : '#3a2e22', roughness: 0.35, metalness: 0.6 });
    const poleG = new THREE.CylinderGeometry(0.025, 0.03, 1.25, 10); poleG.translate(0, 0.625, 0);
    const pole = new THREE.Mesh(poleG, poleM);
    const finG = new THREE.SphereGeometry(0.055, 14, 10); finG.translate(0, 1.27, 0);
    const finM = new THREE.MeshStandardMaterial({ color: '#ffd76a', roughness: 0.2, metalness: 0.9 });
    const fin = new THREE.Mesh(finG, finM);
    const clothG = new THREE.PlaneGeometry(0.62, 0.36, 12, 2); clothG.translate(0.31, 1.03, 0);
    this.clothBase = Float32Array.from((clothG.getAttribute('position') as THREE.BufferAttribute).array as Float32Array);
    const clothM = new THREE.MeshStandardMaterial({ color: FLAG_COL[this.arena], side: THREE.DoubleSide, roughness: 0.55, emissive: new THREE.Color(FLAG_COL[this.arena]).multiplyScalar(0.35) });
    this.cloth = new THREE.Mesh(clothG, clothM);
    const baseG = new THREE.CylinderGeometry(0.12, 0.16, 0.08, 16); baseG.translate(0, 0.04, 0);
    const base = new THREE.Mesh(baseG, finM);
    this.flag.add(pole, fin, this.cloth, base);
    this.flag.position.set(0, Y, 0);
    this.root.add(this.flag);
    this.disp.push(glowM, glowG, poleM, poleG, finG, finM, clothG, clothM, baseG);

    // pawns
    const sc = (n >= 7 ? 0.84 : n >= 5 ? 0.92 : 1) * 1.3;
    const prof = [[0, 0], [0.24, 0], [0.25, 0.035], [0.225, 0.075], [0.15, 0.12], [0.095, 0.2], [0.085, 0.3], [0.1, 0.35], [0.15, 0.385], [0.1, 0.41], [0, 0.41]].map(([x, y]) => new THREE.Vector2(x * sc, y * sc));
    const bodyG = new THREE.LatheGeometry(prof, 28);
    const headR = 0.17 * sc;
    const headG = new THREE.SphereGeometry(headR, 24, 16); headG.translate(0, 0.53 * sc, 0);
    const blobG = new THREE.PlaneGeometry(0.62 * sc, 0.62 * sc); blobG.rotateX(-Math.PI / 2);
    const blobM = new THREE.MeshBasicMaterial({ map: blobTex(), transparent: true, depthWrite: false });
    const skipM = new THREE.SpriteMaterial({ map: skipTex(), depthWrite: false });
    this.disp.push(bodyG, headG, blobG, blobM, blobM.map!, skipM, skipM.map!);
    parts.forEach((p, i) => {
      const mat = new THREE.MeshPhysicalMaterial({ color: this.cols[i], roughness: 0.22, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.12 });
      const g = new THREE.Group();
      g.add(new THREE.Mesh(bodyG, mat), new THREE.Mesh(headG, mat));
      const lt = letterTex(initialOf(p.name), this.colors[i]);
      const lm = new THREE.SpriteMaterial({ map: lt, depthWrite: false });
      const letter = new THREE.Sprite(lm); letter.scale.setScalar(0.27 * sc); letter.renderOrder = 6;
      const shadow = new THREE.Mesh(blobG, blobM); shadow.renderOrder = 2;
      const skip = new THREE.Sprite(skipM); skip.scale.setScalar(0.2 * sc); skip.visible = false; skip.renderOrder = 7;
      this.root.add(g, letter, shadow, skip);
      this.pawns.push({ g, mat, letter, shadow, skip, head: headR });
      this.pos.push(new THREE.Vector3());
      this.disp.push(mat, lt, lm);
    });

    // active ring, target ring, path dots, pop text
    const ringG = new THREE.RingGeometry(0.3, 0.37, 48); ringG.rotateX(-Math.PI / 2);
    this.ringMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.ring = new THREE.Mesh(ringG, this.ringMat); this.ring.renderOrder = 4; this.ring.visible = false;
    this.targetMat = this.ringMat.clone();
    this.target = new THREE.Mesh(ringG, this.targetMat); this.target.renderOrder = 4; this.target.visible = false;
    const dotG = new THREE.CircleGeometry(0.06, 12); dotG.rotateX(-Math.PI / 2);
    const dotM = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, transparent: true, depthWrite: false });
    this.dots = new THREE.InstancedMesh(dotG, dotM, 260); this.dots.count = 0; this.dots.renderOrder = 3; this.dots.frustumCulled = false;
    this.dots.setColorAt(0, this.c.set('#ffffff'));
    this.root.add(this.ring, this.target, this.dots);
    this.disp.push(ringG, this.ringMat, this.targetMat, dotG, dotM);
    for (let k = 0; k < 6; k++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false }));
      sp.visible = false; sp.renderOrder = 20; this.pops.push(sp); this.root.add(sp);
      this.disp.push(sp.material);
    }
  }

  private paint() {
    const g = this.canvas.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    drawBoard(g, this.canvas.width, this.board, this.seats);
  }
  dispose() { this.disp.forEach((d) => d.dispose()); this.popTex.forEach((t) => t.dispose()); }

  /** world position of a node */
  nodeXZ(id: number, out: THREE.Vector3) { const nd = this.board.nodes[id]; return out.set(nd.x * K, Y, nd.y * K); }
  /** point along the edge a→b (arc bridges on the Star Spiral follow their ring) */
  private edgeAt(a: number, b: number, f: number, out: THREE.Vector3) {
    const A = this.board.nodes[a], Bn = this.board.nodes[b];
    if (this.arena === 'spiral' && A.ring && Bn.ring && Math.abs(A.ring - Bn.ring) < 0.001) {
      const a1 = Math.atan2(A.y, A.x), a2 = Math.atan2(Bn.y, Bn.x);
      let da = a2 - a1; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
      const an = a1 + da * f;
      return out.set(Math.cos(an) * A.ring * K, Y, Math.sin(an) * A.ring * K);
    }
    return out.set((A.x + (Bn.x - A.x) * f) * K, Y, (A.y + (Bn.y - A.y) * f) * K);
  }

  onEvent(e: GameEvent, bus: CrowdBus, sparks: ParticlesHandle | null, confetti: ParticlesHandle | null) {
    const p = Number(e.player);
    const team = (s: number) => this.source.participants[s]?.team ?? s;
    const col = this.cols[p] ?? new THREE.Color('#ffffff');
    const at = (id: number) => this.nodeXZ(id, new THREE.Vector3());
    const burst = (w: THREE.Vector3, c: THREE.Color, n: number, up = 1.6) => sparks?.emit({ n, x: w.x, y: Y + 0.2, z: w.z, jitter: 0.12, spread: 1.4, up, life: 0.8, lifeVar: 0.4, size: 0.05, gravity: 2.4, drag: 1.6, color: c.clone().multiplyScalar(1.8), spin: 4 });
    if (e.type === 'move') {
      this.moveAt = e.t;
    } else if (e.type === 'bump') {
      const w = this.pos[p]?.clone() ?? at(this.board.core);
      burst(w, col, 46, 2.2);
      bus.cue('gasp', 0.75);
    } else if (e.type === 'boost') {
      burst(this.pos[p]?.clone() ?? at(this.board.core), new THREE.Color('#f0c75a'), 34, 3);
      bus.cue('cheer', 0.4, team(p));
    } else if (e.type === 'trap') {
      burst(this.pos[p]?.clone() ?? at(this.board.core), new THREE.Color('#ff7a66'), 26, 1);
      bus.cue('gasp', 0.4);
    } else if (e.type === 'portal') {
      burst(at(Number(e.from)), new THREE.Color('#9d8cff'), 30, 1.2);
      this.fx.push({ at: e.t + JUMP_SEC * 0.5, fire: () => burst(at(Number(e.to)), new THREE.Color('#9d8cff'), 30, 1.8) });
      bus.cue('cheer', 0.45, team(p));
    } else if (e.type === 'swap') {
      burst(at(Number(e.from)), new THREE.Color('#16a394'), 26, 1.2);
      burst(at(Number(e.to)), new THREE.Color('#16a394'), 26, 1.2);
      bus.cue('gasp', 0.8);
    } else if (e.type === 'win') {
      this.endAt = e.t; this.winner = p;
      bus.cue('victory', 1, team(p));
      const w = this.pos[p]?.clone() ?? at(this.board.core);
      const acc = new THREE.Color(ARENA_LOOK[this.arena].acc);
      for (const c of [col, acc, new THREE.Color('#ffffff'), col]) confetti?.emit({ n: 90, x: w.x, y: Y + 0.5, z: w.z, jitter: 0.4, spread: 2.6, up: 5.5, life: 2.6, lifeVar: 0.8, size: 0.075, gravity: 4.2, drag: 0.9, color: c, colorVar: 0.15, spin: 7 });
      burst(w, col, 80, 4);
    }
  }

  private popTexFor(d: PopDef) {
    const k = d.text + d.col;
    let t = this.popTex.get(k);
    if (!t) { t = popTex(d.text, d.col); this.popTex.set(k, t); }
    return t;
  }

  update(frame: number[], t: number, wall: number, camera: THREE.Camera, bus: CrowdBus) {
    const n = this.source.participants.length;
    if (!crReady(frame, n)) return;
    if (t < this.lastT - 0.05) { this.fx.length = 0; this.endAt = -99; this.winner = -1; }
    this.lastT = t;
    for (let i = this.fx.length - 1; i >= 0; i--) if (this.fx[i].at <= t) { this.fx[i].fire(); this.fx.splice(i, 1); }
    const evs = this.source.eventsUntilNow();
    const phase = crHeader(frame, n, CRG.Phase);
    this.actor = crHeader(frame, n, CRG.Actor);
    // ---- per pawn position (event driven animation, seek safe)
    const tile: number[] = [], lift: number[] = [], alpha: number[] = [], moving: boolean[] = [];
    for (let s = 0; s < n; s++) { tile[s] = crField(frame, s, CRF.Tile); lift[s] = 0; alpha[s] = 1; moving[s] = false; }
    const done = new Set<number>();
    let path: { player: number; from: number; nodes: number[]; t: number } | null = null;
    for (let i = evs.length - 1; i >= 0 && done.size < n; i--) {
      const e = evs[i];
      if (t - e.t > 8) break;
      const ty = e.type;
      if (ty !== 'move' && ty !== 'pushed' && ty !== 'portal' && ty !== 'swap') continue;
      const p = Number(e.player);
      const who = ty === 'swap' ? [p, Number(e.with)] : [p];
      if (ty === 'move' && !path && t - e.t < (e.path as number[]).length * HOP_SEC + 0.6) path = { player: p, from: Number(e.from), nodes: e.path as number[], t: e.t };
      for (const w of who) {
        if (done.has(w)) continue;
        done.add(w);
        if (ty === 'move' || ty === 'pushed') {
          const pp = e.path as number[], hop = ty === 'move' ? HOP_SEC : PUSH_SEC;
          const k = (t - e.t) / hop;
          if (k >= pp.length || pp.length === 0) continue;
          const j = Math.max(0, Math.floor(k)), f = k - j, a = j === 0 ? Number(e.from) : pp[j - 1], b = pp[j];
          const ease = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2;
          this.edgeAt(a, b, ease, this.v);
          this.pos[w].copy(this.v);
          lift[w] = Math.sin(f * Math.PI) * (ty === 'move' ? 0.32 : 0.18);
          moving[w] = true;
          tile[w] = -1;
        } else {
          const k = (t - e.t) / JUMP_SEC;
          if (k >= 1) continue;
          const from = w === p ? Number(e.from) : Number(e.to), to = w === p ? Number(e.to) : Number(e.from);
          this.nodeXZ(k < 0.5 ? from : to, this.pos[w]);
          alpha[w] = Math.abs(k - 0.5) * 2;
          lift[w] = (1 - alpha[w]) * 0.5;
          moving[w] = true;
          tile[w] = -1;
        }
      }
    }
    // stacking: pawns resting on the same tile share it in a small circle
    const groups = new Map<number, number[]>();
    for (let s = 0; s < n; s++) if (tile[s] >= 0) { if (!groups.has(tile[s])) groups.set(tile[s], []); groups.get(tile[s])!.push(s); }
    for (const [id, ss] of groups) {
      this.nodeXZ(id, this.v);
      const cnt = ss.length;
      ss.forEach((s, k) => {
        this.pos[s].copy(this.v);
        if (cnt > 1 && id !== this.board.core) { const a = (k / cnt) * TAU - Math.PI / 4, r = (0.018 + cnt * 0.003) * K * 1.4; this.pos[s].x += Math.cos(a) * r; this.pos[s].z += Math.sin(a) * r; }
      });
    }
    // ---- place pawns
    const camPos = camera.position;
    const winT = this.endAt > -50 && t >= this.endAt ? t - this.endAt : -1;
    for (let s = 0; s < n; s++) {
      const P = this.pawns[s], w = this.pos[s];
      let bounce = 0;
      if (winT >= 0 && s === this.winner) bounce = Math.abs(Math.sin(winT * 4.2)) * 0.28 * Math.max(0.3, 1 - winT / 6);
      const y = w.y + lift[s] + bounce;
      const sc = 0.6 + 0.4 * alpha[s];
      P.g.position.set(w.x, y, w.z); P.g.scale.setScalar(sc);
      P.g.visible = alpha[s] > 0.02;
      P.mat.emissive.copy(this.cols[s]).multiplyScalar(s === this.actor && phase !== CRP.Ended ? 0.18 + 0.1 * Math.sin(wall * 5) : 0.04);
      // letter on the face of the head, toward the camera
      const hy = y + 0.53 * (P.head / 0.17) * sc;
      this.v.set(w.x, hy, w.z);
      this.s.copy(camPos).sub(this.v).normalize().multiplyScalar(P.head * sc * 1.02);
      P.letter.position.copy(this.v).add(this.s);
      P.letter.visible = P.g.visible;
      (P.letter.material as THREE.SpriteMaterial).opacity = alpha[s];
      P.shadow.position.set(w.x + 0.03, Y + 0.004, w.z + 0.05);
      P.shadow.scale.setScalar((1 - Math.min(0.5, lift[s])) * (0.4 + 0.6 * alpha[s]));
      P.skip.visible = crField(frame, s, CRF.Skip) > 0 && P.g.visible;
      P.skip.position.set(w.x - 0.2, hy + 0.2, w.z);
      if (s === this.actor) this.focus.copy(w);
    }
    // ---- active ring
    if (this.actor >= 0 && this.actor < n && phase !== CRP.Ended) {
      const w = this.pos[this.actor];
      this.ring.visible = true; this.ring.position.set(w.x, Y + 0.012, w.z);
      this.ring.scale.setScalar((n >= 7 ? 0.85 : 1) * (1.05 + 0.12 * Math.sin(wall * 5)));
      this.ringMat.color.copy(this.cols[this.actor]).multiplyScalar(1.6);
      this.ringMat.opacity = 0.75 + 0.25 * Math.sin(wall * 5);
    } else this.ring.visible = false;
    // ---- dotted path of the current move + target ring
    let nd = 0;
    if (path) {
      const pts = [path.from, ...path.nodes];
      const prog = (t - path.t) / HOP_SEC; // hops done
      const fade = Math.max(0, Math.min(1, 1 - (t - path.t - path.nodes.length * HOP_SEC) / 0.6));
      this.c.copy(this.cols[path.player] ?? this.cols[0]).multiplyScalar(1.25 * fade + 0.05);
      for (let j = 0; j < pts.length - 1 && nd < 255; j++) {
        const A = this.board.nodes[pts[j]], Bn = this.board.nodes[pts[j + 1]];
        const len = Math.hypot(Bn.x - A.x, Bn.y - A.y) * K;
        const cnt = Math.max(2, Math.round(len / 0.19));
        for (let k = 1; k <= cnt && nd < 255; k++) {
          const f = k / cnt;
          if (j + f <= prog) continue;
          this.edgeAt(pts[j], pts[j + 1], f, this.v);
          const big = k === cnt ? 1.35 : 1;
          this.m.compose(this.v.setY(Y + 0.008), this.q.identity(), this.s.set(big, 1, big));
          this.dots.setMatrixAt(nd, this.m); this.dots.setColorAt(nd, this.c); nd++;
        }
      }
      const end = pts[pts.length - 1];
      this.nodeXZ(end, this.v);
      this.target.visible = fade > 0.02 && end !== this.board.core;
      this.target.position.set(this.v.x, Y + 0.01, this.v.z);
      this.target.scale.setScalar(0.9 + 0.15 * Math.sin(wall * 7));
      this.targetMat.color.copy(this.cols[path.player] ?? this.cols[0]).multiplyScalar(1.4 * fade);
    } else this.target.visible = false;
    this.dots.count = nd;
    this.dots.instanceMatrix.needsUpdate = true;
    if (this.dots.instanceColor) this.dots.instanceColor.needsUpdate = true;
    // ---- flag: waves on the core; once captured it rides the winner's pawn
    const pos = this.cloth.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < pos.count; i++) {
      const x = this.clothBase[i * 3], k = x / 0.62;
      arr[i * 3 + 2] = Math.sin(wall * 6 - x * 9) * 0.05 * k;
      arr[i * 3 + 1] = this.clothBase[i * 3 + 1] + Math.sin(wall * 6 - x * 9 + 1) * 0.015 * k;
    }
    pos.needsUpdate = true;
    const flagged = this.winner >= 0 && winT >= 0 && crField(frame, this.winner, CRF.Tile) === this.board.core;
    if (flagged) {
      const P = this.pawns[this.winner].g.position;
      this.flag.position.set(P.x + 0.12, P.y + 0.45, P.z);
      this.flag.scale.setScalar(0.75);
    } else { this.flag.position.set(-0.04, Y, 0.06); this.flag.scale.setScalar(1); }
    // ---- core glow pulse
    const cr = this.board.nodes[this.board.core].r * K;
    this.coreGlow.scale.setScalar(cr * 6 * (1 + 0.08 * Math.sin(wall * 2)));
    (this.coreGlow.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.2 * Math.sin(wall * 2) + (winT >= 0 ? 0.4 : 0);
    // ---- pop text from recent events (seek safe)
    let pi = 0;
    for (let i = evs.length - 1; i >= 0 && pi < this.pops.length; i--) {
      const e = evs[i];
      const age = t - e.t;
      if (age > POP) break;
      if (age < 0) continue;
      const d = POPS[e.type];
      if (!d) continue;
      if (e.type === 'swap' || e.type === 'portal') { if (age > JUMP_SEC + 0.6) continue; }
      const p = Number(e.player);
      const anchor = e.type === 'portal' || e.type === 'swap' ? (age < JUMP_SEC * 0.5 ? this.nodeXZ(Number(e.from), this.v) : this.v.copy(this.pos[p])) : e.type === 'flag' ? this.nodeXZ(this.board.core, this.v) : this.v.copy(this.pos[p] ?? this.v.set(0, Y, 0));
      const sp = this.pops[pi++];
      const mat = sp.material as THREE.SpriteMaterial;
      const tex = this.popTexFor(e.type === 'bump' ? { text: d.text, col: this.colors[p] ?? d.col } : d);
      if (mat.map !== tex) { mat.map = tex; mat.needsUpdate = true; }
      const k = age / POP, pop = Math.min(1, age / 0.12);
      sp.visible = true;
      sp.position.set(anchor.x, Y + 1.15 + k * 0.6 + pi * 0.02, anchor.z);
      const big = e.type === 'flag' ? 1.4 : 1;
      sp.scale.set(1.9 * big * (0.7 + 0.3 * pop), 0.475 * big * (0.7 + 0.3 * pop), 1);
      mat.opacity = Math.min(1, (1 - k) * 2.2);
    }
    for (; pi < this.pops.length; pi++) this.pops[pi].visible = false;
    // ---- crowd tension: the closer the leader is to the flag, the louder
    let best = 99;
    for (let s = 0; s < n; s++) best = Math.min(best, crField(frame, s, CRF.Dist));
    const round = crHeader(frame, n, CRG.Round);
    bus.setTension(phase === CRP.Ended ? 0 : Math.min(1, Math.max(0, (14 - best) / 14) * 0.8 + (round >= 2 ? 0.15 : 0)));
  }
}

/* ---------------------------------------------------------------- React glue */
interface World { frame: number[]; t: number }

function Rig({ source, world, sparks, confetti, onEvent, bus, timeScale, rigOut, lowEnd }: { source: GameSource; world: World; sparks: React.RefObject<ParticlesHandle>; confetti: React.RefObject<ParticlesHandle>; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; bus: CrowdBus; timeScale: { current: number }; rigOut: { current: BoardRig | null }; lowEnd: boolean }) {
  const rig = useMemo(() => new BoardRig(source, lowEnd), [source, lowEnd]);
  rigOut.current = rig;
  useDisposeLater(() => rig.dispose(), [rig]);
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    world.t = source.t;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    rig.update(world.frame, source.t, st.clock.elapsedTime, st.camera, bus);
    for (const e of source.drainEvents()) { onEvent.current?.(e); rig.onEvent(e, bus, sparks.current, confetti.current); }
  });
  return <primitive object={rig.root} />;
}

function Director({ mode, follow, world, rig }: { mode: string; follow: number | null; world: World; rig: { current: BoardRig | null } }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({ p: new THREE.Vector3(0, 14, 10), l: new THREE.Vector3(0, Y, 0.4), init: false, f: new THREE.Vector3() });
  useFrame((st, rdt) => {
    const pin = import.meta.env.DEV ? (window as unknown as { __camPin?: { p: number[]; l: number[]; fov?: number } }).__camPin : undefined;
    if (pin) { camera.position.set(pin.p[0], pin.p[1], pin.p[2]); camera.lookAt(pin.l[0], pin.l[1], pin.l[2]); if (pin.fov && camera.fov !== pin.fov) { camera.fov = pin.fov; camera.updateProjectionMatrix(); } return; }
    if (mode === 'free') return;
    const r = rig.current;
    const dt = Math.min(0.05, rdt);
    const aspect = size.width / Math.max(1, size.height);
    const fit = Math.max(1, 1.5 / aspect);
    const tt = st.clock.elapsedTime;
    const c = cur.current;
    if (r) c.f.lerp(r.focus, Math.min(1, dt * 1.2));
    const p = new THREE.Vector3(), l = new THREE.Vector3(0, Y, 0);
    const ended = r && r.endAt > -50 && world.t >= r.endAt;
    if (mode === 'top') { p.set(0, 17.5 * fit, 0.01); }
    else if (mode === 'low') { const a = tt * 0.05; p.set(Math.sin(a) * 11 * fit, 3.4, Math.cos(a) * 11 * fit); l.set(0, Y + 0.3, 0); }
    else if (mode === 'pawn' && r) {
      const s = follow ?? (r.actor >= 0 ? r.actor : 0);
      const w = r.pos[s] ?? c.f;
      p.set(w.x * 0.8, 4.6 * Math.min(1.4, fit), w.z * 0.8 + 4.4 * Math.min(1.4, fit)); l.set(w.x, Y, w.z);
    } else if (ended && r) {
      const a = tt * 0.12, w = r.pos[r.winner] ?? c.f;
      p.set(w.x * 0.5 + Math.sin(a) * 8.5 * fit, 7.5, w.z * 0.5 + Math.cos(a) * 8.5 * fit); l.set(w.x * 0.6, Y, w.z * 0.6);
    } else if (aspect < 0.9) {
      // portrait: fit the board width (dais half width about 6.3) and sit it a little low, under the HUD strip
      const d = Math.max(17, 6.3 / (Math.tan((camera.fov * Math.PI) / 360) * aspect));
      p.set(0, d * 0.96, d * 0.26 - 0.9); l.set(0, Y, -0.9);
    } else {
      const a = Math.sin(tt * 0.05) * 0.18;
      const close = r && world.t - r.moveAt < 2.2 ? 0.93 : 1;
      p.set(Math.sin(a) * 11.4 * fit * close + c.f.x * 0.12, 12.6 * Math.min(1.25, fit) * close, Math.cos(a) * 11.4 * fit * close + c.f.z * 0.1);
      l.set(c.f.x * 0.16, Y - 0.4, c.f.z * 0.14 + 0.25);
    }
    if (!c.init) { c.p.copy(p); c.l.copy(l); c.init = true; }
    const k = 1 - Math.exp(-dt * 1.6);
    c.p.lerp(p, k); c.l.lerp(l, k);
    camera.position.copy(c.p);
    camera.lookAt(c.l);
  });
  return null;
}

function Lights() {
  const spot = useRef<THREE.SpotLight>(null);
  useEffect(() => { if (spot.current) { spot.current.target.position.set(0, Y, 0); spot.current.target.updateMatrixWorld(); } }, []);
  return (
    <>
      <ambientLight intensity={0.45} color="#fff1dc" />
      <spotLight ref={spot} position={[2, 16, 6]} angle={0.6} penumbra={0.8} intensity={260} decay={2} distance={50} color="#fff6e6" />
      <directionalLight position={[-8, 7, 5]} intensity={0.7} color="#ffe2b8" />
      <directionalLight position={[8, 6, -6]} intensity={0.45} color="#b8d4ff" />
    </>
  );
}

export function CoreRunStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#0b0806' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/corerun.jpg" label="Rolling the dice" />}>
      {(stage) => <CoreRunCanvas {...props} stage={stage} />}
    </Stage>
  );
}

const seedOf = (s: GameSource) => { const v = Number((s.extra as { seed?: unknown })?.seed); if (Number.isFinite(v)) return v; let h = 11; for (const p of s.participants) for (const ch of String(p.id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };

function CoreRunCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const world = useMemo<World>(() => ({ frame: [], t: 0 }), []);
  const sparks = useRef<ParticlesHandle>(null);
  const confetti = useRef<ParticlesHandle>(null);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const rig = useRef<BoardRig | null>(null);
  const bus = useMemo(() => createCrowdBus(), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const sparkTex = useMemo(() => dotTex(), []);
  const arena = arenaOf(source.venue);
  const teamColors = useMemo(() => {
    const cols = coreRunColors(source.participants);
    const out: string[] = [];
    source.participants.forEach((p, i) => { out[p.team ?? i] = cols[i]; });
    return out.map((c, i) => c ?? cols[i] ?? '#e9b949');
  }, [source]);
  const acc = ARENA_LOOK[arena].acc;
  const formers = useMemo(() => [
    { intensity: 2.4, color: '#fff4e0', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [8, 8, 1] as [number, number, number] },
    { intensity: 1.2, color: acc, position: [-12, 3, 0] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [16, 3, 1] as [number, number, number] },
    { intensity: 1, color: '#ffffff', position: [12, 3, 0] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [16, 3, 1] as [number, number, number] },
  ], [acc]);
  return (
    <Canvas
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [0, 14, 10], fov: 40, near: 0.1, far: 400 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <DeferredEnv k={`corerun-${arena}`}><FormerSet bg={BG[arena]} formers={formers} /></DeferredEnv>
      </Suspense>
      <Lights />
      <Rig source={source} world={world} sparks={sparks} confetti={confetti} onEvent={onEventRef} bus={bus} timeScale={timeScale} rigOut={rig} lowEnd={initialLow || lite} />
      <Particles ref={sparks} max={low ? 600 : 1400} map={sparkTex} additive hot={0.6} floor={Y} timeScale={timeScale} />
      <Particles ref={confetti} max={low ? 400 : 800} map={sparkTex} floor={Y} timeScale={timeScale} renderOrder={11} />
      {/* SHARED STADIUM: the dais (about 13 wide) sits in the middle of the bowl, themed per arena */}
      <Stadium bus={bus} game="corerun" venue={arena} seed={seedOf(source)} layout="bowl" bounds={{ w: 16, d: 16 }} teamColors={teamColors} muted={muted} lite={lite || low} />
      <Director mode={camera} follow={follow} world={world} rig={rig} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, Y, 0]} minDistance={4} maxDistance={30} maxPolarAngle={1.45} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.7, luminanceThreshold: 1.05, luminanceSmoothing: 0.1 }} vignette={{ offset: 0.3, darkness: 0.6 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default CoreRunStage;
