/**
 * ProxPlay Chain Burst 3D stage: an energy reactor floor in the middle of the shared stadium.
 *  - floor: dark metal platform with glowing seams that take the acting player's colour, one bevelled tile per cell
 *    and a charge plate per cell (three instanced meshes, one per critical mass, showing 2 / 3 / 4 pips).
 *  - orbs: luminous plasma cores (one instanced mesh + one additive halo point cloud) orbiting each other inside a
 *    cell, faster and jittery as the cell approaches critical mass.
 *  - bursts: server `wave` events launch orbs from every exploding cell to its neighbours (bounded pool), with
 *    shockwave rings, sparks, a burst light and camera shake on mega chains. Colour takeover lands with the frame.
 * Everything is driven by server frames + events; nothing is decided here. Per frame cost is O(cells + orbs).
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { GameEvent } from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { useDisposeLater } from '../common/dispose';
import { DeferredEnv, FormerSet } from '../common/env';
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import type { GameSource } from '../common/source';
import { Stadium, createCrowdBus, matchSeed, stadiumFootprint, type CrowdBus } from '../common/stadium';
import { CBF, CBG, CB_PHASE, cbField, cbGlobal, cellBase, cellOrbs, cellOwner, colorsOf, gridOf } from './frames';

const WAVE_DT = 0.2; // engine tick (1 / hz)
const ORB_R = 0.12;
const MAX_ORBS = 900;
const MAX_FLY = 700;
const MAX_RINGS = 72;
const TILE_Y = 0.05;
const ORB_Y = 0.3;

/* ---------------------------------------------------------------- textures (made once per stage) */
function plateTex(pips: number): THREE.CanvasTexture {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.translate(S / 2, S / 2);
  // soft core glow
  const rg = g.createRadialGradient(0, 0, 4, 0, 0, 58);
  rg.addColorStop(0, 'rgba(255,255,255,0.32)'); rg.addColorStop(0.55, 'rgba(255,255,255,0.08)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg; g.fillRect(-64, -64, 128, 128);
  // ring
  g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 4;
  g.beginPath(); g.arc(0, 0, 42, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1.5;
  g.beginPath(); g.arc(0, 0, 31, 0, Math.PI * 2); g.stroke();
  // circuit ticks
  g.strokeStyle = 'rgba(255,255,255,0.22)'; g.lineWidth = 1;
  for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; g.beginPath(); g.moveTo(Math.cos(a) * 45, Math.sin(a) * 45); g.lineTo(Math.cos(a) * 49, Math.sin(a) * 49); g.stroke(); }
  // critical mass pips
  g.fillStyle = 'rgba(255,255,255,1)';
  for (let k = 0; k < pips; k++) {
    const a = -Math.PI / 2 + (k - (pips - 1) / 2) * 0.42;
    g.beginPath(); g.arc(Math.cos(a) * 55, Math.sin(a) * 55, 4.2, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function ringTex(): THREE.CanvasTexture {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const rg = g.createRadialGradient(64, 64, 30, 64, 64, 62);
  rg.addColorStop(0, 'rgba(255,255,255,0)'); rg.addColorStop(0.7, 'rgba(255,255,255,0.9)'); rg.addColorStop(0.82, 'rgba(255,255,255,0.35)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg; g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function seamTex(rows: number, cols: number): THREE.CanvasTexture {
  const px = 48, c = document.createElement('canvas');
  const W = (cols + 1) * px, H = (rows + 1) * px;
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  const o = px / 2;
  g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 2.2;
  for (let r = 0; r <= rows; r++) { g.beginPath(); g.moveTo(o, o + r * px); g.lineTo(o + cols * px, o + r * px); g.stroke(); }
  for (let k = 0; k <= cols; k++) { g.beginPath(); g.moveTo(o + k * px, o); g.lineTo(o + k * px, o + rows * px); g.stroke(); }
  // node dots at intersections
  g.fillStyle = '#fff';
  for (let r = 0; r <= rows; r++) for (let k = 0; k <= cols; k++) { g.beginPath(); g.arc(o + k * px, o + r * px, 3.2, 0, Math.PI * 2); g.fill(); }
  // outer frame
  g.strokeStyle = 'rgba(255,255,255,1)'; g.lineWidth = 5; g.strokeRect(o - 6, o - 6, cols * px + 12, rows * px + 12);
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

/* ---------------------------------------------------------------- plasma orb material (instanced, view fresnel core) */
function plasmaMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {},
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying vec3 vC;
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        #ifdef USE_INSTANCING_COLOR
          vC = instanceColor;
        #else
          vC = vec3(1.0);
        #endif
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV; varying vec3 vC;
      void main() {
        float f = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
        float core = pow(f, 3.0);
        vec3 col = mix(vC * 0.95, vec3(1.0) * 0.75 + vC * 0.7, core) * (1.25 + core * 1.4);
        col += vC * pow(1.0 - f, 2.2) * 1.35;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

/* ---------------------------------------------------------------- the reactor (imperative, one per source) */
interface Flight { a: number; b: number; t0: number; color: THREE.Color }
interface Ring { x: number; z: number; t0: number; color: THREE.Color; big: number }

class Reactor {
  root = new THREE.Group();
  readonly rows: number; readonly cols: number; readonly size: number; readonly n: number;
  private cx: Float32Array; private cz: Float32Array; private crit: Uint8Array; private nbr: number[][];
  private colors: THREE.Color[];
  private orbScale: number[]; private haloScale: number[];
  private disposables: { dispose(): void }[] = [];
  private tiles: THREE.InstancedMesh;
  private plates: THREE.InstancedMesh[] = [];
  private plateSlot: Int16Array; // index inside its crit group
  private orbs: THREE.InstancedMesh;
  private flyMesh: THREE.InstancedMesh;
  private halo: THREE.Points; private haloPos: Float32Array; private haloCol: Float32Array;
  private rings: THREE.InstancedMesh;
  private seamMat: THREE.MeshBasicMaterial;
  private rimMat: THREE.MeshBasicMaterial;
  private beam: THREE.Mesh; private beamMat: THREE.MeshBasicMaterial; private beamT = -9; private beamCell = -1;
  private burstLight = new THREE.PointLight('#ffffff', 0, 9, 2);
  private angle: Float32Array;
  private flights: Flight[] = [];
  private ringList: Ring[] = [];
  private bursting = new Map<number, number>(); // cell → game time the burst ends
  private seamColor = new THREE.Color('#3FE0FF');
  private rimColor = new THREE.Color('#3FE0FF');
  private tmpM = new THREE.Matrix4(); private tmpC = new THREE.Color(); private tmpQ = new THREE.Quaternion(); private tmpS = new THREE.Vector3(); private tmpP = new THREE.Vector3();
  private flatQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  shake = 0;
  focus = new THREE.Vector3();
  focusW = 0;
  private wall = 0;
  private lastEnded = false;

  constructor(private source: GameSource, private bus: CrowdBus, public lite: boolean) {
    const g = gridOf(source);
    this.rows = g.rows; this.cols = g.cols; this.size = g.rows * g.cols; this.n = source.participants.length;
    const R = this.rows, C = this.cols;
    this.cx = new Float32Array(this.size); this.cz = new Float32Array(this.size); this.crit = new Uint8Array(this.size); this.nbr = [];
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const i = r * C + c;
      this.cx[i] = c - (C - 1) / 2; this.cz[i] = r - (R - 1) / 2;
      const nb: number[] = [];
      if (r > 0) nb.push(i - C); if (c > 0) nb.push(i - 1); if (c < C - 1) nb.push(i + 1); if (r < R - 1) nb.push(i + C);
      this.nbr.push(nb); this.crit[i] = nb.length;
    }
    this.colors = colorsOf(source).map((h) => new THREE.Color(h));
    const cores = source.participants.map((p) => String((p.loadout as { core?: string } | null)?.core ?? 'plasma'));
    this.orbScale = cores.map((c) => (c === 'ion' ? 0.88 : c === 'nova' ? 1.1 : 1));
    this.haloScale = cores.map((c) => (c === 'nova' ? 1.35 : c === 'prism' ? 0.9 : 1));
    this.angle = new Float32Array(this.size);
    for (let i = 0; i < this.size; i++) this.angle[i] = (i * 2.399) % (Math.PI * 2);
    const own = <T extends { dispose(): void }>(x: T) => (this.disposables.push(x), x);

    // platform
    const platW = C + 1.6, platD = R + 1.6;
    const plat = new THREE.Mesh(own(new THREE.BoxGeometry(platW, 0.6, platD)), own(new THREE.MeshStandardMaterial({ color: '#0a0e16', metalness: 0.85, roughness: 0.32 })));
    plat.position.y = -0.3; plat.receiveShadow = true;
    const skirt = new THREE.Mesh(own(new THREE.BoxGeometry(platW + 0.9, 0.35, platD + 0.9)), own(new THREE.MeshStandardMaterial({ color: '#05070c', metalness: 0.6, roughness: 0.5 })));
    skirt.position.y = -0.55;
    this.root.add(plat, skirt);
    // glowing seams (texture lines), tinted towards the acting player
    const seam = own(seamTex(R, C));
    this.seamMat = own(new THREE.MeshBasicMaterial({ map: seam, color: '#3FE0FF', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    const seamMesh = new THREE.Mesh(own(new THREE.PlaneGeometry(C + 1, R + 1)), this.seamMat);
    seamMesh.rotation.x = -Math.PI / 2; seamMesh.position.y = 0.004;
    this.root.add(seamMesh);
    // rim light strips
    this.rimMat = own(new THREE.MeshBasicMaterial({ color: '#3FE0FF', toneMapped: false }));
    const rimGeoX = own(new THREE.BoxGeometry(platW + 0.1, 0.07, 0.07)), rimGeoZ = own(new THREE.BoxGeometry(0.07, 0.07, platD + 0.1));
    for (const s of [-1, 1]) {
      const a = new THREE.Mesh(rimGeoX, this.rimMat); a.position.set(0, 0.0, s * platD / 2); this.root.add(a);
      const b = new THREE.Mesh(rimGeoZ, this.rimMat); b.position.set(s * platW / 2, 0.0, 0); this.root.add(b);
    }
    // tiles
    this.tiles = new THREE.InstancedMesh(own(new THREE.BoxGeometry(0.9, 0.1, 0.9)), own(new THREE.MeshStandardMaterial({ color: '#111725', metalness: 0.75, roughness: 0.26 })), this.size);
    for (let i = 0; i < this.size; i++) { this.tmpM.makeTranslation(this.cx[i], TILE_Y - 0.04, this.cz[i]); this.tiles.setMatrixAt(i, this.tmpM); }
    this.tiles.receiveShadow = true;
    this.root.add(this.tiles);
    // charge plates per critical mass
    this.plateSlot = new Int16Array(this.size);
    const plateGeo = own(new THREE.PlaneGeometry(0.86, 0.86));
    for (const k of [2, 3, 4]) {
      const cells = [...Array(this.size).keys()].filter((i) => this.crit[i] === k);
      const mat = own(new THREE.MeshBasicMaterial({ map: own(plateTex(k)), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      const m = new THREE.InstancedMesh(plateGeo, mat, Math.max(1, cells.length));
      cells.forEach((i, j) => { this.plateSlot[i] = j; this.tmpM.compose(this.tmpP.set(this.cx[i], TILE_Y + 0.016, this.cz[i]), this.flatQ, this.tmpS.set(1, 1, 1)); m.setMatrixAt(j, this.tmpM); m.setColorAt(j, this.tmpC.set('#000')); });
      m.count = cells.length;
      m.userData.cells = cells;
      this.plates.push(m); this.root.add(m);
    }
    // orbs + flights
    const sph = own(new THREE.IcosahedronGeometry(ORB_R, 3));
    const pm = own(plasmaMaterial());
    this.orbs = new THREE.InstancedMesh(sph, pm, MAX_ORBS);
    this.orbs.setColorAt(0, this.tmpC.set('#fff')); this.orbs.count = 0; this.orbs.frustumCulled = false;
    this.flyMesh = new THREE.InstancedMesh(sph, pm, MAX_FLY);
    this.flyMesh.setColorAt(0, this.tmpC.set('#fff')); this.flyMesh.count = 0; this.flyMesh.frustumCulled = false;
    this.root.add(this.orbs, this.flyMesh);
    // halos for orbs + flights
    const hn = MAX_ORBS + MAX_FLY;
    this.haloPos = new Float32Array(hn * 3); this.haloCol = new Float32Array(hn * 3);
    const hg = own(new THREE.BufferGeometry());
    hg.setAttribute('position', new THREE.BufferAttribute(this.haloPos, 3).setUsage(THREE.DynamicDrawUsage));
    hg.setAttribute('color', new THREE.BufferAttribute(this.haloCol, 3).setUsage(THREE.DynamicDrawUsage));
    hg.setDrawRange(0, 0);
    this.halo = new THREE.Points(hg, own(new THREE.PointsMaterial({ size: 0.95, map: own(dotTex()), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false })));
    this.halo.frustumCulled = false;
    this.root.add(this.halo);
    // shockwave rings
    this.rings = new THREE.InstancedMesh(own(new THREE.PlaneGeometry(1, 1)), own(new THREE.MeshBasicMaterial({ map: own(ringTex()), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })), MAX_RINGS);
    this.rings.setColorAt(0, this.tmpC.set('#fff')); this.rings.count = 0; this.rings.frustumCulled = false;
    this.root.add(this.rings);
    // placement beam
    this.beamMat = own(new THREE.MeshBasicMaterial({ color: '#fff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.beam = new THREE.Mesh(own(new THREE.CylinderGeometry(0.08, 0.32, 3.2, 20, 1, true)), this.beamMat);
    this.beam.position.set(0, -5, 0); // kept visible (opacity 0) so warmup compiles its program
    this.root.add(this.beam);
    this.burstLight.position.set(0, 1.4, 0);
    this.root.add(this.burstLight);
  }

  dispose() { this.disposables.forEach((d) => d.dispose()); }

  /* ---------------- events */
  onEvent(e: GameEvent, sparks: ParticlesHandle | null) {
    const p = Number(e.player);
    const col = this.colors[p] ?? this.tmpC.set('#fff');
    switch (e.type) {
      case 'place': {
        const i = Number(e.cell);
        this.beamCell = i; this.beamT = e.t; this.beamMat.color.copy(col);
        sparks?.emit({ n: this.lite ? 6 : 12, x: this.cx[i], y: ORB_Y, z: this.cz[i], jitter: 0.1, spread: 0.9, up: 1.2, life: 0.45, size: 0.12, size1: 0.02, gravity: 3, drag: 2, color: col, alpha: 0.9 });
        break;
      }
      case 'wave': {
        const cells = Array.isArray(e.cells) ? (e.cells as number[]) : [];
        const k = Number(e.k) || 1;
        let fx = 0, fz = 0;
        const flyBudget = Math.max(0, MAX_FLY - this.flights.length);
        const per = cells.length ? Math.max(1, Math.floor(flyBudget / Math.max(1, cells.length))) : 0;
        for (let j = 0; j < cells.length; j++) {
          const i = cells[j];
          if (i < 0 || i >= this.size) continue;
          fx += this.cx[i]; fz += this.cz[i];
          this.bursting.set(i, e.t + WAVE_DT);
          const nb = this.nbr[i];
          for (let q = 0; q < nb.length && q < per; q++) this.flights.push({ a: i, b: nb[q], t0: e.t, color: col });
          if (this.ringList.length < MAX_RINGS && j < 40) this.ringList.push({ x: this.cx[i], z: this.cz[i], t0: e.t, color: col, big: 0 });
          if (sparks && j < (this.lite ? 8 : 18)) sparks.emit({ n: this.lite ? 5 : 10, x: this.cx[i], y: ORB_Y, z: this.cz[i], jitter: 0.12, spread: 2.4, up: 1.6, life: 0.55, lifeVar: 0.2, size: 0.11, size1: 0.01, gravity: 4, drag: 2.5, color: col, alpha: 1 });
        }
        if (cells.length) {
          fx /= cells.length; fz /= cells.length;
          this.focus.set(fx, 0, fz); this.focusW = Math.min(1, 0.4 + k * 0.08);
          this.burstLight.position.set(fx, 1.2, fz); this.burstLight.color.copy(col);
          this.burstLight.intensity = Math.min(40, 8 + cells.length * 3);
        }
        if (!e.merged) {
          if (k >= 4) this.shake = Math.min(1, this.shake + 0.08 + Math.min(0.25, cells.length * 0.02));
          if (k === 6) this.bus.cue('cheer', 0.65, this.source.participants[p]?.team);
          this.bus.setTension(Math.min(1, 0.35 + k * 0.05));
        }
        break;
      }
      case 'chain': {
        const w = Number(e.waves) || 0;
        if (w >= 8) { this.bus.cue('cheer', Math.min(1, 0.55 + w / 30), this.source.participants[p]?.team); this.shake = Math.min(1, this.shake + 0.35); }
        else if (Number(e.captured) >= 4) this.bus.cue('applause', 0.45, this.source.participants[p]?.team);
        break;
      }
      case 'eliminated': {
        const by = Number(e.by);
        this.bus.cue('gasp', 0.85, this.source.participants[by]?.team);
        if (this.ringList.length < MAX_RINGS) this.ringList.push({ x: 0, z: 0, t0: e.t, color: this.colors[p] ?? col, big: 1 });
        this.shake = Math.min(1, this.shake + 0.4);
        break;
      }
      case 'overcharge': this.bus.cue('tension', 0.8); break;
      case 'comeback': this.bus.cue('cheer', 0.8, this.source.participants[p]?.team); break;
      case 'win': this.bus.cue('victory', 1, Number(e.team)); break;
      case 'end': if (e.winner == null) this.bus.cue('applause', 0.7); break;
    }
  }

  /* ---------------- per frame */
  update(rdt: number, frame: number[], t: number) {
    const dt = Math.min(0.05, rdt);
    this.wall += dt;
    const n = this.n, size = this.size;
    const ok = frame.length >= cellBase(n) + size;
    const base = cellBase(n);
    let active = -1;
    if (ok) for (let s = 0; s < n; s++) if (cbField(frame, s, CBF.Active) > 0) active = s;
    const phase = ok ? cbGlobal(frame, n, CBG.Phase) : 0;
    // seams + rim follow the acting player (winner at the end)
    let tint = active >= 0 ? this.colors[active] : null;
    if (phase === CB_PHASE.Ended) for (let s = 0; s < n; s++) if (cbField(frame, s, CBF.Place) === 1) tint = this.colors[s];
    this.seamColor.lerp(tint ?? this.tmpC.set('#3FE0FF'), Math.min(1, dt * 3));
    const pulse = 0.5 + 0.5 * Math.sin(this.wall * 2.2);
    this.seamMat.color.copy(this.seamColor).multiplyScalar(0.32 + 0.1 * pulse);
    this.rimColor.lerp(this.seamColor, Math.min(1, dt * 4));
    this.rimMat.color.copy(this.rimColor).multiplyScalar(1.6 + 0.6 * pulse + (phase === CB_PHASE.Ended ? 1.2 : 0));
    if (ok && phase === CB_PHASE.Ended && !this.lastEnded) { this.lastEnded = true; }
    // expire bursts
    for (const [i, end] of this.bursting) if (t >= end || t < end - 1) this.bursting.delete(i);

    // plates + orbs
    let oi = 0, hi = 0;
    const M = this.tmpM, P = this.tmpP, S = this.tmpS, Q = this.tmpQ;
    for (let i = 0; i < size; i++) {
      const v = ok ? frame[base + i] : 0;
      const owner = cellOwner(v), cnt = cellOrbs(v), crit = this.crit[i];
      const plate = this.plates[crit - 2];
      const charge = cnt / Math.max(1, crit - 1);
      const near = cnt >= crit - 1 && cnt > 0;
      if (owner >= 0) {
        const k = 0.28 + 0.5 * Math.min(1, charge) + (near ? 0.35 * (0.5 + 0.5 * Math.sin(this.wall * 9 + i)) : 0);
        this.tmpC.copy(this.colors[owner]).multiplyScalar(k);
      } else this.tmpC.setRGB(0.05, 0.11, 0.18);
      plate.setColorAt(this.plateSlot[i], this.tmpC);
      if (!cnt || owner < 0 || this.bursting.has(i)) continue;
      const speed = 0.7 + 4.2 * Math.min(1.2, charge) * Math.min(1.2, charge);
      this.angle[i] += dt * speed;
      const shown = Math.min(cnt, 6);
      const rad = shown === 1 ? 0 : shown === 2 ? 0.15 : 0.2;
      const jit = near ? 0.025 : 0;
      const col = this.colors[owner];
      const glow = 1 + (near ? 0.45 + 0.35 * Math.sin(this.wall * 14 + i) : 0.1 * Math.sin(this.wall * 3 + i));
      const sc = this.orbScale[owner] ?? 1;
      for (let q = 0; q < shown && oi < MAX_ORBS; q++) {
        const a = this.angle[i] + (q / shown) * Math.PI * 2;
        const tilt = shown >= 4 ? (q % 2 ? 0.07 : -0.07) : 0;
        const x = this.cx[i] + Math.cos(a) * rad + (jit ? (Math.sin(this.wall * 37 + q * 3 + i) * jit) : 0);
        const z = this.cz[i] + Math.sin(a) * rad + (jit ? (Math.cos(this.wall * 41 + q * 5 + i) * jit) : 0);
        const y = ORB_Y + tilt + Math.sin(this.wall * 2 + i * 0.7 + q) * 0.03;
        M.compose(P.set(x, y, z), Q.identity(), S.setScalar(sc * (shown >= 5 ? 0.85 : 1)));
        this.orbs.setMatrixAt(oi, M);
        this.tmpC.copy(col).multiplyScalar(glow);
        this.orbs.setColorAt(oi, this.tmpC);
        hi = this.haloAt(hi, x, y, z, col, 0.55 * glow * (this.haloScale[owner] ?? 1));
        oi++;
      }
    }
    for (const pl of this.plates) if (pl.instanceColor) pl.instanceColor.needsUpdate = true;
    this.orbs.count = oi;
    this.orbs.instanceMatrix.needsUpdate = true;
    if (this.orbs.instanceColor) this.orbs.instanceColor.needsUpdate = true;

    // flights (driven by game time: pause / seek / slow motion stay in sync)
    let fi = 0, keep = 0;
    for (let k = 0; k < this.flights.length; k++) {
      const f = this.flights[k];
      const u = (t - f.t0) / WAVE_DT;
      if (u > 1.02 || u < -0.5) continue;
      this.flights[keep++] = f;
      if (u < 0 || fi >= MAX_FLY) continue;
      const e = u * u * (3 - 2 * u);
      const x = this.cx[f.a] + (this.cx[f.b] - this.cx[f.a]) * e;
      const z = this.cz[f.a] + (this.cz[f.b] - this.cz[f.a]) * e;
      const y = ORB_Y + Math.sin(Math.PI * u) * 0.45;
      M.compose(P.set(x, y, z), Q.identity(), S.setScalar(0.9 + 0.3 * Math.sin(Math.PI * u)));
      this.flyMesh.setMatrixAt(fi, M);
      this.tmpC.copy(f.color).multiplyScalar(1.6);
      this.flyMesh.setColorAt(fi, this.tmpC);
      hi = this.haloAt(hi, x, y, z, f.color, 0.9);
      fi++;
    }
    this.flights.length = keep;
    this.flyMesh.count = fi;
    this.flyMesh.instanceMatrix.needsUpdate = true;
    if (this.flyMesh.instanceColor) this.flyMesh.instanceColor.needsUpdate = true;
    const hg = this.halo.geometry;
    hg.setDrawRange(0, hi);
    (hg.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (hg.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;

    // shockwave rings
    let ri = 0, rk = 0;
    for (let k = 0; k < this.ringList.length; k++) {
      const r = this.ringList[k];
      const life = r.big ? 1.1 : 0.5;
      const u = (t - r.t0) / life;
      if (u > 1 || u < -0.5) continue;
      this.ringList[rk++] = r;
      if (u < 0) continue;
      const s = r.big ? 1 + u * Math.max(this.cols, this.rows) * 1.3 : 0.35 + u * 2.1;
      M.compose(P.set(r.x, TILE_Y + 0.03 + ri * 0.0005, r.z), this.flatQ, S.set(s, s, 1));
      this.rings.setMatrixAt(ri, M);
      this.tmpC.copy(r.color).multiplyScalar((1 - u) * (r.big ? 1.6 : 2.2));
      this.rings.setColorAt(ri, this.tmpC);
      ri++;
    }
    this.ringList.length = rk;
    this.rings.count = ri;
    this.rings.instanceMatrix.needsUpdate = true;
    if (this.rings.instanceColor) this.rings.instanceColor.needsUpdate = true;

    // placement beam
    const bu = (t - this.beamT) / 0.7;
    if (bu >= 0 && bu <= 1 && this.beamCell >= 0) {
      this.beam.position.set(this.cx[this.beamCell], 1.6, this.cz[this.beamCell]);
      this.beam.scale.set(1 - bu * 0.6, 1, 1 - bu * 0.6);
      this.beamMat.opacity = (1 - bu) * 0.55;
    } else { this.beamMat.opacity = 0; this.beam.position.y = -5; }
    this.burstLight.intensity = Math.max(0, this.burstLight.intensity - rdt * 60);
    this.shake = Math.max(0, this.shake - rdt * 1.3);
    this.focusW = Math.max(0, this.focusW - rdt * 0.35);
    // crowd tension: few colours left / overcharge
    if (ok) {
      let alive = 0;
      for (let s = 0; s < n; s++) if (cbField(frame, s, CBF.Alive) > 0) alive++;
      const oc = cbGlobal(frame, n, CBG.Overcharge) > 0;
      const base0 = alive <= 2 && n > 2 ? 0.75 : alive <= 3 ? 0.5 : 0.2;
      this.bus.setTension(Math.min(1, base0 + (oc ? 0.2 : 0) + this.shake * 0.3));
    }
  }

  private haloAt(hi: number, x: number, y: number, z: number, c: THREE.Color, k: number) {
    if (hi >= MAX_ORBS + MAX_FLY) return hi;
    const o = hi * 3;
    this.haloPos[o] = x; this.haloPos[o + 1] = y; this.haloPos[o + 2] = z;
    this.haloCol[o] = c.r * k; this.haloCol[o + 1] = c.g * k; this.haloCol[o + 2] = c.b * k;
    return hi + 1;
  }
}

/* ---------------------------------------------------------------- React glue */
interface World { frame: number[]; rig: Reactor | null }

function Rig({ source, world, sparks, onEvent, bus, lite, timeScale }: { source: GameSource; world: World; sparks: React.RefObject<ParticlesHandle>; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; bus: CrowdBus; lite: boolean; timeScale: { current: number } }) {
  // lite only scales spark counts: update it in place so a SmoothDowngrade never rebuilds the reactor mid match
  const rig = useMemo(() => new Reactor(source, bus, lite), [source, bus]); // eslint-disable-line react-hooks/exhaustive-deps
  rig.lite = lite;
  useDisposeLater(() => rig.dispose(), [rig]);
  useEffect(() => { world.rig = rig; return () => { if (world.rig === rig) world.rig = null; }; }, [rig, world]);
  useFrame((_, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    for (const e of source.drainEvents()) { onEvent.current?.(e); rig.onEvent(e, sparks.current); }
    rig.update(rdt, world.frame, source.t);
  });
  return <primitive object={rig.root} />;
}

function Director({ mode, world, rows, cols }: { mode: string; world: World; rows: number; cols: number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({ p: new THREE.Vector3(0, 14, 12), l: new THREE.Vector3(), init: false });
  useFrame((st, rdt) => {
    if (mode === 'free') return;
    const dt = Math.min(0.05, rdt);
    const aspect = size.width / Math.max(1, size.height);
    const portrait = aspect < 0.85;
    const el = mode === 'top' ? 1.48 : mode === 'low' ? (portrait ? 1.0 : 0.62) : portrait ? 1.3 : 0.98;
    const yaw = portrait ? Math.PI / 2 : 0;
    // extents across / along the view on the ground (portrait rotates the long axis onto the screen's height)
    const H = (portrait ? rows : cols) + 2.2, V = (portrait ? cols : rows) + 2.2;
    const vf = THREE.MathUtils.degToRad(camera.fov);
    const hf = 2 * Math.atan(Math.tan(vf / 2) * aspect);
    const hud = portrait ? 1.14 : 1.3; // room for the roster and the title strip
    let d = Math.max((H / 2) / Math.tan(hf / 2), (V * Math.sin(el) * 0.5 + V * Math.cos(el) * 0.18) / Math.tan(vf / 2)) * hud;
    if (mode === 'low') d *= 0.92;
    const tt = st.clock.elapsedTime;
    const sway = mode === 'auto' ? Math.sin(tt * 0.06) * 0.08 : 0;
    const dir = new THREE.Vector3(Math.sin(yaw + sway) * Math.cos(el), Math.sin(el), Math.cos(yaw + sway) * Math.cos(el));
    const rig = world.rig;
    const l = new THREE.Vector3(portrait ? -0.5 : 0, 0, portrait ? 0 : -0.9);
    if (rig && mode !== 'top') { l.lerp(rig.focus, rig.focusW * 0.35); d *= 1 - rig.focusW * 0.06; }
    const p = l.clone().addScaledVector(dir, d);
    if (mode === 'top' && !portrait) p.z += 0.4;
    const c = cur.current;
    if (!c.init) { c.p.copy(p); c.l.copy(l); c.init = true; }
    const k = 1 - Math.exp(-dt * 2.4);
    c.p.lerp(p, k); c.l.lerp(l, k);
    camera.position.copy(c.p);
    const sh = rig?.shake ?? 0;
    if (sh > 0.01) camera.position.add(new THREE.Vector3(Math.sin(tt * 53) * sh * 0.12, Math.sin(tt * 61) * sh * 0.08, Math.cos(tt * 47) * sh * 0.12));
    camera.up.set(0, 1, 0);
    camera.lookAt(c.l);
  });
  return null;
}

function FarPlane({ far }: { far: number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  useEffect(() => { camera.far = far; camera.updateProjectionMatrix(); }, [camera, far]);
  return null;
}

export function ChainburstStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#04060b' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/chainburst.jpg" label="Charging the reactor" />}>
      {(stage) => <ChainburstCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function ChainburstCanvas({ source, camera, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const world = useMemo<World>(() => ({ frame: [], rig: null }), []);
  const sparks = useRef<ParticlesHandle>(null);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const sparkTex = useMemo(() => dotTex(), []);
  const bus = useMemo(() => createCrowdBus(), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const g = useMemo(() => gridOf(source), [source]);
  const colors = colorsOf(source);
  const bounds = useMemo(() => ({ w: g.cols + 3.5, d: g.rows + 3.5 }), [g]);
  const seed = useMemo(() => matchSeed(source as unknown as Parameters<typeof matchSeed>[0]), [source]);
  const far = useMemo(() => { const fp = stadiumFootprint('bowl', bounds, { game: 'chainburst', venue: source.venue, seed, lite: lite || low }); return Math.max(220, (fp.back + fp.top) * 3); }, [bounds, source.venue, seed, lite, low]);
  const formers = useMemo(() => [
    { intensity: 2.2, color: '#ffffff', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [10, 10, 1] as [number, number, number] },
    { intensity: 1.6, color: '#3FE0FF', position: [-12, 3, 0] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [18, 2, 1] as [number, number, number] },
    { intensity: 1.4, color: '#A86BFF', position: [12, 3, 0] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [18, 2, 1] as [number, number, number] },
  ], []);
  return (
    <Canvas
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [0, 14, 12], fov: 40, near: 0.1, far }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <FarPlane far={far} />
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <DeferredEnv k="chainburst"><FormerSet bg="#04060b" formers={formers} /></DeferredEnv>
      </Suspense>
      <ambientLight intensity={0.22} color="#8fa6d8" />
      <directionalLight position={[-6, 10, 5]} intensity={0.9} color="#dfe8ff" />
      <directionalLight position={[7, 4, -6]} intensity={0.35} color="#7a5cff" />
      <Rig source={source} world={world} sparks={sparks} onEvent={onEventRef} bus={bus} lite={lite || low} timeScale={timeScale} />
      <Particles ref={sparks} max={low ? 600 : 1500} map={sparkTex} additive hot={0.7} floor={0.06} timeScale={timeScale} />
      {/* shared stadium + robot audience (venue family 'chainburst'; unknown ids fall back to a default theme) */}
      <Stadium bus={bus} game="chainburst" venue={source.venue} seed={seed} layout="bowl" bounds={bounds} teamColors={colors} muted={muted} lite={lite || low} />
      <Director mode={camera} world={world} rows={g.rows} cols={g.cols} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 0, 0]} minDistance={4} maxDistance={60} maxPolarAngle={1.45} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.95, luminanceThreshold: 0.78, luminanceSmoothing: 0.2 }} vignette={{ offset: 0.3, darkness: 0.68 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default ChainburstStage;
