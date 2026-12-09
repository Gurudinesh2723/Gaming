/**
 * ProxPlay Dots and Boxes 3D stage: a holographic lattice floating over a round glass dais in the shared
 * stadium. Dots are light pylons, open lines are faint scan lines, drawn lines are solid energy beams in the
 * player's colour, captured boxes rise as glowing energy blocks crowned with the owner's glyph. Everything is
 * instanced (a handful of draw calls). State comes from server frames; line growth and box rise are animated from
 * the event list by presentation time, so live, replay, pause and seek agree.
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
import { glowTex } from '../../three/materials';
import { useDisposeLater } from '../common/dispose';
import { DeferredEnv, FormerSet } from '../common/env';
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import type { GameSource } from '../common/source';
import { Stadium, createCrowdBus, type CrowdBus } from '../common/stadium';
import { DBF, DBG, boxOwner, dbField, dbHeader, dotsColors, dotsLayout, glyphOf, lineOwner, type DotsLayout } from './frames';

const Y = 0.62; // lattice plane height
const GROW = 0.32; // line draw animation (s)
const RISE = 0.55; // box rise animation (s)
const LINK = 1.8; // chain link arc lifetime (s)
const GLYPHS = ['core', 'hex', 'star', 'ring'];

function glyphAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 512, 512);
  g.strokeStyle = '#ffffff'; g.fillStyle = '#ffffff'; g.lineJoin = 'round'; g.lineCap = 'round';
  const cell = (k: number) => [(k % 2) * 256 + 128, Math.floor(k / 2) * 256 + 128] as const;
  // frame: a thin bracket border in every cell (reads as a "claimed" plate)
  for (let k = 0; k < 4; k++) {
    const [cx, cy] = cell(k);
    g.lineWidth = 6; g.globalAlpha = 0.55;
    const s = 108, l = 34;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { g.beginPath(); g.moveTo(cx + sx * s, cy + sy * (s - l)); g.lineTo(cx + sx * s, cy + sy * s); g.lineTo(cx + sx * (s - l), cy + sy * s); g.stroke(); }
    g.globalAlpha = 1;
  }
  { const [cx, cy] = cell(0); const gr = g.createRadialGradient(cx, cy, 4, cx, cy, 64); gr.addColorStop(0, '#fff'); gr.addColorStop(0.55, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.beginPath(); g.arc(cx, cy, 64, 0, Math.PI * 2); g.fill(); g.fillStyle = '#fff'; g.lineWidth = 8; g.beginPath(); g.arc(cx, cy, 78, 0, Math.PI * 2); g.stroke(); }
  { const [cx, cy] = cell(1); g.lineWidth = 14; g.beginPath(); for (let i = 0; i <= 6; i++) { const a = Math.PI / 6 + (i * Math.PI) / 3; const x = cx + Math.cos(a) * 66, y = cy + Math.sin(a) * 66; if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke(); g.beginPath(); g.arc(cx, cy, 16, 0, Math.PI * 2); g.fill(); }
  { const [cx, cy] = cell(2); const r = 74, k = r * 0.26; g.beginPath(); const pts = [[0, -r], [k, -k], [r, 0], [k, k], [0, r], [-k, k], [-r, 0], [-k, -k]]; pts.forEach(([x, y], i) => (i ? g.lineTo(cx + x, cy + y) : g.moveTo(cx + x, cy + y))); g.closePath(); g.fill(); }
  { const [cx, cy] = cell(3); g.lineWidth = 13; g.beginPath(); g.arc(cx, cy, 66, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.arc(cx, cy, 30, 0, Math.PI * 2); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function floorTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(512, 512, 40, 512, 512, 512);
  gr.addColorStop(0, '#141a26'); gr.addColorStop(0.7, '#0b0f17'); gr.addColorStop(1, '#06080c');
  g.fillStyle = gr; g.fillRect(0, 0, 1024, 1024);
  g.strokeStyle = 'rgba(120,200,255,0.06)'; g.lineWidth = 1;
  for (let i = 0; i <= 1024; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 1024); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(1024, i); g.stroke(); }
  for (const r of [300, 420, 500]) { g.strokeStyle = `rgba(150,220,255,${r === 500 ? 0.25 : 0.08})`; g.lineWidth = r === 500 ? 4 : 2; g.beginPath(); g.arc(512, 512, r, 0, Math.PI * 2); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** holographic projection under the lattice: cell outlines, a slow scan sweep and a soft edge fade, tinted by the player to move */
function holoMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color('#7fd3ff') }, uCells: { value: new THREE.Vector2(5, 5) }, uPulse: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: [
      'uniform float uTime; uniform vec3 uColor; uniform vec2 uCells; uniform float uPulse; varying vec2 vUv;',
      'void main() {',
      '  vec2 p = vUv * (uCells + 1.0) - 0.5;', // the plane is half a cell larger than the lattice on every side
      '  vec2 f = abs(fract(p * 2.0) - 0.5);',
      '  float fine = smoothstep(0.035, 0.0, min(f.x, f.y)) * 0.18;',
      '  float inside = step(0.0, p.x) * step(p.x, uCells.x) * step(0.0, p.y) * step(p.y, uCells.y);',
      '  float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));',
      '  float fade = smoothstep(0.0, 0.12, edge);',
      '  float sweep = exp(-pow((vUv.y - fract(uTime * 0.07)) * 14.0, 2.0)) * 0.55;',
      '  float a = (fine * inside + sweep * (0.35 + 0.65 * inside) + 0.06) * fade * (1.0 + uPulse);',
      '  gl_FragColor = vec4(uColor * a, a);',
      '}',
    ].join('\n'),
  });
}

interface Fx { at: number; kind: 'box' | 'double' | 'handout' | 'win'; x: number; z: number; color: THREE.Color; n: number }

class GridRig {
  root = new THREE.Group();
  private disp: { dispose(): void }[] = [];
  readonly colors: THREE.Color[];
  private lay: DotsLayout | null = null;
  private SP = 1.5;
  private dots: THREE.InstancedMesh | null = null;
  private caps: THREE.InstancedMesh | null = null;
  private ghost: THREE.InstancedMesh | null = null;
  private beams: THREE.InstancedMesh | null = null;
  private blocks: THREE.InstancedMesh | null = null;
  private plates: THREE.InstancedMesh[] = [];
  private warn: THREE.InstancedMesh | null = null;
  private halos: THREE.InstancedMesh | null = null;
  private links: THREE.InstancedMesh | null = null;
  private holo: THREE.Mesh | null = null;
  private holoMat = holoMaterial();
  private pulseAt = -99;
  private edge: THREE.MeshBasicMaterial;
  private ghostMat: THREE.MeshBasicMaterial;
  private fx: Fx[] = [];
  private flash: THREE.PointLight; private flashK = 0;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private s = new THREE.Vector3(); private c = new THREE.Color();
  private yAxis = new THREE.Vector3(0, 1, 0);
  private atlas = glyphAtlas();
  private glyphOfSlot: number[];
  lastT = 0;
  focus = new THREE.Vector3();
  endAt = -99;
  bigAt = -99;

  constructor(private source: GameSource, shadows: boolean) {
    const parts = source.participants;
    this.colors = dotsColors(parts).map((h) => new THREE.Color(h));
    this.glyphOfSlot = parts.map((p) => Math.max(0, GLYPHS.indexOf(glyphOf(p.loadout))));
    this.disp.push(this.atlas);
    // dais
    const ft = floorTex();
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(7.4, 7.9, 0.4, 72, 1), [new THREE.MeshStandardMaterial({ color: '#0b0f17', roughness: 0.3, metalness: 0.8 }), new THREE.MeshStandardMaterial({ map: ft, roughness: 0.25, metalness: 0.4 }), new THREE.MeshStandardMaterial({ color: '#05070b' })]);
    dais.position.y = 0.2; dais.receiveShadow = shadows;
    this.edge = new THREE.MeshBasicMaterial({ color: '#7fd3ff', toneMapped: false });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(7.45, 0.04, 6, 120), this.edge);
    rim.rotation.x = Math.PI / 2; rim.position.y = 0.4;
    const glass = new THREE.Mesh(new THREE.BoxGeometry(1, 0.08, 1), new THREE.MeshPhysicalMaterial({ color: '#0d1420', roughness: 0.08, metalness: 0.2, clearcoat: 1, transparent: true, opacity: 0.82 }));
    glass.name = 'glass';
    this.root.add(dais, rim, glass);
    this.disp.push(ft, dais.geometry, ...(dais.material as THREE.Material[]), rim.geometry, glass.geometry, glass.material as THREE.Material);
    this.ghostMat = new THREE.MeshBasicMaterial({ color: '#8fd8ff', transparent: true, opacity: 0.26, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.disp.push(this.edge, this.ghostMat);
    this.flash = new THREE.PointLight('#ffffff', 0, 8, 2);
    this.root.add(this.flash);
    // board size is known from the mode: build now so the warmup compiles every program before the first frame
    const sz = source.modeId === '1v1' || parts.length === 2 ? 5 : 6;
    const H = (sz + 1) * sz, L = H + sz * (sz + 1);
    this.build({ rows: sz, cols: sz, H, L, B: sz * sz, lineAt: 0, boxAt: 0 });
  }

  /** builds the lattice once the first frame tells us the board size */
  private build(lay: DotsLayout) {
    this.lay = lay;
    const SP = (this.SP = 8 / Math.max(lay.rows, lay.cols));
    const W = lay.cols * SP, D = lay.rows * SP;
    const glass = this.root.getObjectByName('glass') as THREE.Mesh;
    glass.scale.set(W + 1.3, 1, D + 1.3); glass.position.y = Y - 0.06;
    const nd = (lay.rows + 1) * (lay.cols + 1);
    // dot pylons + light caps
    const pg = new THREE.CylinderGeometry(0.08, 0.12, 0.22, 12); pg.translate(0, 0.11, 0);
    const pm = new THREE.MeshStandardMaterial({ color: '#c8d4e6', roughness: 0.25, metalness: 0.9 });
    this.dots = new THREE.InstancedMesh(pg, pm, nd);
    const cg = new THREE.SphereGeometry(0.095, 14, 10);
    const cm = new THREE.MeshBasicMaterial({ color: new THREE.Color('#e8f6ff').multiplyScalar(1.6), toneMapped: false });
    this.caps = new THREE.InstancedMesh(cg, cm, nd);
    for (let r = 0; r <= lay.rows; r++) for (let c = 0; c <= lay.cols; c++) {
      const i = r * (lay.cols + 1) + c;
      this.m.makeTranslation(this.dx(c), Y - 0.02, this.dz(r)); this.dots.setMatrixAt(i, this.m);
      this.m.makeTranslation(this.dx(c), Y + 0.22, this.dz(r)); this.caps.setMatrixAt(i, this.m);
    }
    // a soft light pool under every dot so the full lattice reads even before any line is drawn
    const hg = new THREE.PlaneGeometry(1, 1); hg.rotateX(-Math.PI / 2);
    const hm = new THREE.MeshBasicMaterial({ map: glowTex(), color: new THREE.Color('#bfe8ff').multiplyScalar(0.55), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.halos = new THREE.InstancedMesh(hg, hm, nd);
    for (let r = 0; r <= lay.rows; r++) for (let c = 0; c <= lay.cols; c++) {
      this.m.compose(this.v.set(this.dx(c), Y + 0.006, this.dz(r)), this.q.identity(), this.s.set(0.7, 1, 0.7));
      this.halos.setMatrixAt(r * (lay.cols + 1) + c, this.m);
    }
    this.halos.renderOrder = 2;
    // holographic projection plane under the lattice
    const holoG = new THREE.PlaneGeometry(1, 1); holoG.rotateX(-Math.PI / 2);
    this.holo = new THREE.Mesh(holoG, this.holoMat);
    this.holo.scale.set((lay.cols + 1) * SP, 1, (lay.rows + 1) * SP);
    this.holo.position.y = Y - 0.012; this.holo.renderOrder = 1;
    this.holoMat.uniforms.uCells.value.set(lay.cols, lay.rows);
    // chain links: energy arcs between consecutive boxes of one capture run
    const kg = new THREE.BoxGeometry(1, 1, 1);
    const km = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.links = new THREE.InstancedMesh(kg, km, 48);
    this.links.count = 0; this.links.renderOrder = 7;
    this.disp.push(hg, hm, holoG, this.holoMat, kg, km);
    // lines: faint scan lines (all) + solid beams (drawn)
    const lg = new THREE.BoxGeometry(1, 1, 1);
    this.ghost = new THREE.InstancedMesh(lg, this.ghostMat, lay.L);
    this.ghost.renderOrder = 2;
    const bm = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
    this.beams = new THREE.InstancedMesh(lg, bm, lay.L);
    this.beams.count = 0;
    for (let i = 0; i < lay.L; i++) { this.lineMatrix(i, 1, 0.05, 0.02, this.m); this.ghost.setMatrixAt(i, this.m); }
    // captured boxes: energy blocks + glyph plates (one instanced mesh per glyph cell of the atlas)
    const bg = new THREE.BoxGeometry(1, 1, 1); bg.translate(0, 0.5, 0);
    const blockMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.blocks = new THREE.InstancedMesh(bg, blockMat, lay.B);
    this.blocks.count = 0;
    const plateMat = new THREE.MeshBasicMaterial({ map: this.atlas, color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    for (let k = 0; k < 4; k++) {
      const g = new THREE.PlaneGeometry(1, 1);
      g.rotateX(-Math.PI / 2);
      const uv = g.getAttribute('uv') as THREE.BufferAttribute;
      const ox = (k % 2) * 0.5, oy = 0.5 - Math.floor(k / 2) * 0.5;
      for (let j = 0; j < uv.count; j++) uv.setXY(j, ox + uv.getX(j) * 0.5, oy + uv.getY(j) * 0.5);
      const pmesh = new THREE.InstancedMesh(g, plateMat, lay.B);
      pmesh.count = 0; pmesh.renderOrder = 6;
      this.plates.push(pmesh);
      this.disp.push(g);
    }
    const wm = new THREE.MeshBasicMaterial({ map: glowTex(), color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const wg = new THREE.PlaneGeometry(1, 1); wg.rotateX(-Math.PI / 2);
    this.warn = new THREE.InstancedMesh(wg, wm, lay.B);
    this.warn.count = 0; this.warn.renderOrder = 4;
    for (const o of [this.dots, this.caps, this.halos, this.holo, this.ghost, this.beams, this.blocks, this.warn, this.links, ...this.plates]) { o.frustumCulled = false; this.root.add(o); }
    const white = new THREE.Color('#ffffff');
    for (const o of [this.beams, this.blocks, this.warn, this.links, ...this.plates]) { o.setColorAt(0, white); o.count = 1; o.setMatrixAt(0, this.m.makeScale(0, 0, 0)); }
    this.beams.renderOrder = 5; this.blocks.renderOrder = 3;
    this.disp.push(pg, pm, cg, cm, lg, bm, bg, blockMat, plateMat, wg, wm);
  }

  dispose() { this.disp.forEach((d) => d.dispose()); }
  private dx(c: number) { return (c - this.lay!.cols / 2) * this.SP; }
  private dz(r: number) { return (r - this.lay!.rows / 2) * this.SP; }
  /** world centre + direction of line i */
  lineGeom(i: number) {
    const L = this.lay!;
    if (i < L.H) { const r = Math.floor(i / L.cols), c = i % L.cols; return { x0: this.dx(c), z0: this.dz(r), x1: this.dx(c + 1), z1: this.dz(r) }; }
    const j = i - L.H, r = Math.floor(j / (L.cols + 1)), c = j % (L.cols + 1);
    return { x0: this.dx(c), z0: this.dz(r), x1: this.dx(c), z1: this.dz(r + 1) };
  }
  boxCentre(b: number) { const L = this.lay!; return { x: this.dx((b % L.cols) + 0.5), z: this.dz(Math.floor(b / L.cols) + 0.5) }; }
  private lineMatrix(i: number, grow: number, thick: number, h: number, out: THREE.Matrix4) {
    const g = this.lineGeom(i);
    const len = (this.SP - 0.2) * grow;
    const horiz = g.z0 === g.z1;
    const sx = horiz ? Math.sign(g.x1 - g.x0) : 0, sz = horiz ? 0 : Math.sign(g.z1 - g.z0);
    const sxp = g.x0 + sx * 0.1, szp = g.z0 + sz * 0.1;
    this.v.set(sxp + sx * len / 2, Y + 0.09, szp + sz * len / 2);
    this.s.set(horiz ? Math.max(0.001, len) : thick, h, horiz ? thick : Math.max(0.001, len));
    out.compose(this.v, this.q.identity(), this.s);
    return out;
  }

  onEvent(e: GameEvent, bus: CrowdBus) {
    if (!this.lay) return;
    const team = (slot: number) => this.source.participants[slot]?.team ?? slot;
    const p = Number(e.player);
    if (e.type === 'line') {
      const g = this.lineGeom(Number(e.index));
      this.focus.set((g.x0 + g.x1) / 2, Y, (g.z0 + g.z1) / 2);
      if (Number(e.gives) >= 3) { bus.cue('gasp', Math.min(1, 0.5 + Number(e.gives) * 0.08)); this.fx.push({ at: e.t, kind: 'handout', x: this.focus.x, z: this.focus.z, color: new THREE.Color('#ff4a3a'), n: Number(e.gives) }); }
    } else if (e.type === 'box') {
      const c = this.boxCentre(Number(e.box));
      const streak = Number(e.streak);
      this.fx.push({ at: e.t + GROW * 0.8, kind: 'box', x: c.x, z: c.z, color: this.colors[p]?.clone() ?? new THREE.Color('#fff'), n: streak });
      bus.cue('cheer', Math.min(1, 0.3 + streak * 0.12), team(p));
      if (streak >= 4) this.bigAt = e.t;
    } else if (e.type === 'double') {
      bus.cue('gasp', 0.6);
    } else if (e.type === 'chain') {
      this.pulseAt = e.t;
      bus.cue('applause', Math.min(1, 0.4 + Number(e.length) * 0.08), team(p));
    } else if (e.type === 'win') {
      this.endAt = e.t;
      bus.cue('victory', 1, team(p));
      this.fx.push({ at: e.t, kind: 'win', x: 0, z: 0, color: this.colors[p]?.clone() ?? new THREE.Color('#fff'), n: 1 });
    } else if (e.type === 'draw') {
      this.endAt = e.t;
      bus.cue('applause', 0.9);
    }
  }

  private fire(f: Fx, sparks: ParticlesHandle | null) {
    const hot = f.color.clone().multiplyScalar(1.8);
    if (f.kind === 'box') {
      sparks?.emit({ n: 40 + Math.min(40, f.n * 6), x: f.x, y: Y + 0.15, z: f.z, jitter: this.SP * 0.35, spread: 0.7, up: 2.6, life: 0.9, lifeVar: 0.4, size: 0.045, gravity: 2.2, drag: 1.2, color: hot, spin: 5 });
      this.flash.position.set(f.x, Y + 1.1, f.z); this.flash.color.copy(f.color); this.flashK = 0.6 + Math.min(0.6, f.n * 0.1);
    } else if (f.kind === 'handout') {
      sparks?.emit({ n: 50, x: f.x, y: Y + 0.12, z: f.z, jitter: 0.2, spread: 1.4, up: 0.8, life: 0.6, size: 0.04, gravity: 2, drag: 2, color: hot });
    } else if (f.kind === 'win') {
      for (let k = 0; k < 5; k++) sparks?.emit({ n: 120, x: (k - 2) * 1.6, y: Y + 0.3, z: (k % 2 ? 1 : -1) * 1.2, jitter: 1.2, spread: 2.2, up: 5.5, life: 2.2, lifeVar: 0.6, size: 0.06, gravity: 4, drag: 0.6, color: hot, spin: 6 });
    }
  }

  update(frame: number[], t: number, wall: number, sparks: ParticlesHandle | null, bus: CrowdBus) {
    const n = this.source.participants.length;
    const lay = dotsLayout(frame, n);
    if (!lay || !this.lay || lay.rows !== this.lay.rows || lay.cols !== this.lay.cols) return;
    if (t < this.lastT - 0.05) { this.fx.length = 0; this.endAt = -99; this.pulseAt = -99; }
    this.lastT = t;
    for (let i = this.fx.length - 1; i >= 0; i--) if (this.fx[i].at <= t) { this.fire(this.fx[i], sparks); this.fx.splice(i, 1); }
    // recent animation timings from the event list (seek safe)
    const grow = new Map<number, number>(), rise = new Map<number, number>();
    const evs = this.source.eventsUntilNow();
    for (let i = evs.length - 1; i >= 0; i--) {
      const e = evs[i];
      if (t - e.t > RISE + GROW + 0.1) break;
      if (e.type === 'line' && !grow.has(Number(e.index))) grow.set(Number(e.index), (t - e.t) / GROW);
      if (e.type === 'box' && !rise.has(Number(e.box))) rise.set(Number(e.box), (t - e.t - GROW * 0.7) / RISE);
    }
    // beams
    const beams = this.beams!;
    let nb = 0;
    for (let i = 0; i < lay.L; i++) {
      const o = lineOwner(frame, lay, i);
      if (o < 0) continue;
      const k = grow.get(i);
      const gk = k === undefined ? 1 : Math.max(0, Math.min(1, k));
      const ease = 1 - Math.pow(1 - gk, 3);
      this.lineMatrix(i, ease, 0.085, 0.07, this.m);
      beams.setMatrixAt(nb, this.m);
      const fresh = k !== undefined && k < 2.5 ? 1 + (1 - Math.min(1, k / 2.5)) * 1.2 : 1;
      this.c.copy(this.colors[o] ?? this.colors[0]).multiplyScalar(1.5 * fresh);
      beams.setColorAt(nb, this.c);
      nb++;
    }
    beams.count = nb;
    beams.instanceMatrix.needsUpdate = true;
    if (beams.instanceColor) beams.instanceColor.needsUpdate = true;
    // boxes + glyph plates + danger glow on boxes with three sides
    const blocks = this.blocks!;
    let nbx = 0, nw = 0;
    const pc = [0, 0, 0, 0];
    const warn = this.warn!;
    for (let b = 0; b < lay.B; b++) {
      const o = boxOwner(frame, lay, b);
      const { x, z } = this.boxCentre(b);
      if (o < 0) {
        // count drawn sides
        const r = Math.floor(b / lay.cols), c = b % lay.cols;
        const sides = (lineOwner(frame, lay, r * lay.cols + c) >= 0 ? 1 : 0) + (lineOwner(frame, lay, (r + 1) * lay.cols + c) >= 0 ? 1 : 0)
          + (lineOwner(frame, lay, lay.H + r * (lay.cols + 1) + c) >= 0 ? 1 : 0) + (lineOwner(frame, lay, lay.H + r * (lay.cols + 1) + c + 1) >= 0 ? 1 : 0);
        if (sides === 3) {
          this.m.compose(this.v.set(x, Y + 0.012, z), this.q.identity(), this.s.set(this.SP * 1.25, 1, this.SP * 1.25));
          warn.setMatrixAt(nw, this.m);
          this.c.set('#ffd0a0').multiplyScalar(0.35 + 0.25 * Math.sin(wall * 6 + b));
          warn.setColorAt(nw, this.c);
          nw++;
        }
        continue;
      }
      const k = rise.get(b);
      const rk = k === undefined ? 1 : Math.max(0, Math.min(1, k));
      if (rk <= 0) continue;
      const over = rk < 1 ? 1 + Math.sin(rk * Math.PI) * 0.35 : 1;
      const h = 0.28 * rk * over + 0.02 * Math.sin(wall * 2 + b);
      this.m.compose(this.v.set(x, Y, z), this.q.identity(), this.s.set(this.SP - 0.3, Math.max(0.01, h), this.SP - 0.3));
      blocks.setMatrixAt(nbx, this.m);
      this.c.copy(this.colors[o] ?? this.colors[0]).multiplyScalar(rk < 1 ? 1.6 : 0.9);
      blocks.setColorAt(nbx, this.c);
      nbx++;
      const gi = this.glyphOfSlot[o] ?? 0;
      const pm = this.plates[gi];
      this.q.setFromAxisAngle(this.yAxis, (1 - rk) * Math.PI);
      this.m.compose(this.v.set(x, Y + h + 0.012, z), this.q, this.s.set((this.SP - 0.34) * (0.4 + 0.6 * rk), 1, (this.SP - 0.34) * (0.4 + 0.6 * rk)));
      pm.setMatrixAt(pc[gi], this.m);
      this.c.copy(this.colors[o] ?? this.colors[0]).multiplyScalar(1.8);
      pm.setColorAt(pc[gi], this.c);
      pc[gi]++;
    }
    blocks.count = nbx; blocks.instanceMatrix.needsUpdate = true; if (blocks.instanceColor) blocks.instanceColor.needsUpdate = true;
    warn.count = nw; warn.instanceMatrix.needsUpdate = true; if (warn.instanceColor) warn.instanceColor.needsUpdate = true;
    this.plates.forEach((p, i) => { p.count = pc[i]; p.instanceMatrix.needsUpdate = true; if (p.instanceColor) p.instanceColor.needsUpdate = true; });
    // rim + ghost lines tinted by the player to move
    const act = [...Array(n).keys()].find((s) => dbField(frame, s, DBF.Active) > 0) ?? -1;
    const ac = act >= 0 ? this.colors[act] : this.c.set('#7fd3ff');
    this.edge.color.copy(ac).multiplyScalar(1.4 + 0.4 * Math.sin(wall * 3));
    this.ghostMat.color.copy(ac).lerp(new THREE.Color('#bfe8ff'), 0.6);
    this.ghostMat.opacity = 0.22 + 0.06 * Math.sin(wall * 2.2);
    this.holoMat.uniforms.uTime.value = wall;
    this.holoMat.uniforms.uColor.value.copy(ac).lerp(new THREE.Color('#bfe8ff'), 0.35).multiplyScalar(0.9);
    this.holoMat.uniforms.uPulse.value = Math.max(0, 1 - (t - this.pulseAt) / 1.2) * 1.5;
    // chain links between consecutive boxes of the same capture run (seek safe: rebuilt from recent events)
    const links = this.links!;
    let nl = 0;
    let prev: GameEvent | null = null;
    for (let i = Math.max(0, evs.length - 60); i < evs.length; i++) {
      const e = evs[i];
      if (e.type !== 'box' || e.t > t + 1e-6) continue;
      if (prev && prev.player === e.player && Number(e.streak) === Number(prev.streak) + 1 && t - e.t < LINK && nl < 48) {
        const a = this.boxCentre(Number(prev.box)), b = this.boxCentre(Number(e.box));
        const k = (t - e.t) / LINK;
        const grow = Math.min(1, k * 6);
        const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) * grow;
        this.v.set(a.x + dx * grow * 0.5, Y + 0.42 + 0.06 * Math.sin(wall * 20 + i), a.z + dz * grow * 0.5);
        this.q.setFromAxisAngle(this.yAxis, -Math.atan2(dz, dx));
        const th = 0.07 * (1 - k * 0.7);
        links.setMatrixAt(nl, this.m.compose(this.v, this.q, this.s.set(Math.max(0.001, len), th, th)));
        links.setColorAt(nl, this.c.copy(this.colors[Number(e.player)] ?? this.colors[0]).multiplyScalar(2.6 * (1 - k)));
        nl++;
      }
      prev = e;
    }
    links.count = nl; links.instanceMatrix.needsUpdate = true; if (links.instanceColor) links.instanceColor.needsUpdate = true;
    this.flashK = Math.max(0, this.flashK - 0.035);
    this.flash.intensity = this.flashK * 16;
    // crowd tension: the closer the score with few boxes left, the louder
    const phase = dbHeader(frame, n, DBG.Phase);
    const scores = [...Array(n).keys()].map((s) => dbField(frame, s, DBF.Score));
    const left = lay.B - scores.reduce((a, b) => a + b, 0);
    const sorted = scores.slice().sort((a, b) => b - a);
    const gap = sorted[0] - (sorted[1] ?? 0);
    const tension = phase === 2 ? 0 : Math.min(1, (1 - left / lay.B) * 0.7 + (gap <= left ? 0.25 : 0) + (nw > 0 ? 0.15 : 0));
    bus.setTension(tension);
  }
}

/* ---------------------------------------------------------------- React glue */
interface World { frame: number[]; t: number; end: number }

function Rig({ source, world, sparks, onEvent, shadows, bus, timeScale, rigOut }: { source: GameSource; world: World; sparks: React.RefObject<ParticlesHandle>; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; shadows: boolean; bus: CrowdBus; timeScale: { current: number }; rigOut: { current: GridRig | null } }) {
  const rig = useMemo(() => new GridRig(source, shadows), [source, shadows]);
  rigOut.current = rig;
  useDisposeLater(() => rig.dispose(), [rig]);
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    world.t = source.t;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    rig.update(world.frame, source.t, st.clock.elapsedTime, sparks.current, bus);
    for (const e of source.drainEvents()) { onEvent.current?.(e); rig.onEvent(e, bus); }
    world.end = rig.endAt;
  });
  return <primitive object={rig.root} />;
}

function Director({ mode, world, rig }: { mode: string; world: World; rig: { current: GridRig | null } }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({ p: new THREE.Vector3(0, 10, 10), l: new THREE.Vector3(0, Y, 0.3), init: false, f: new THREE.Vector3() });
  useFrame((st, rdt) => {
    // dev only: key art / poster renders pin the camera from the console
    const pin = import.meta.env.DEV ? (window as unknown as { __camPin?: { p: number[]; l: number[]; fov?: number } }).__camPin : undefined;
    if (pin) { camera.position.set(pin.p[0], pin.p[1], pin.p[2]); camera.lookAt(pin.l[0], pin.l[1], pin.l[2]); if (pin.fov && camera.fov !== pin.fov) { camera.fov = pin.fov; camera.updateProjectionMatrix(); } return; }
    if (mode === 'free') return;
    const r = rig.current;
    const dt = Math.min(0.05, rdt);
    const aspect = size.width / Math.max(1, size.height);
    const fit = Math.max(1, 1.45 / aspect);
    const tt = st.clock.elapsedTime;
    const c = cur.current;
    if (r) c.f.lerp(r.focus, Math.min(1, dt * 1.5));
    const p = new THREE.Vector3(), l = new THREE.Vector3(0, Y, 0);
    if (mode === 'top') { p.set(0, 15.5 * fit, 0.01); }
    else if (mode === 'low') { const a = tt * 0.06; p.set(Math.sin(a) * 11 * fit, 3.6, Math.cos(a) * 11 * fit); l.set(0, Y + 0.4, 0); }
    else {
      const ended = r && r.endAt > -50 && world.t >= r.endAt;
      const big = r && world.t - r.bigAt < 2.5 ? 0.88 : 1;
      if (ended) { const a = tt * 0.14; p.set(Math.sin(a) * 11.5 * fit, 8.5, Math.cos(a) * 11.5 * fit); }
      else if (aspect < 0.9) { p.set(0, 14.5 * Math.max(1, 0.95 / aspect), 6.2); l.set(0, Y, 0.5); }
      else {
        const a = Math.sin(tt * 0.06) * 0.3;
        p.set(Math.sin(a) * 12.6 * fit * big + c.f.x * 0.2, 11.2 * Math.min(1.25, fit) * big, Math.cos(a) * 12.6 * fit * big + c.f.z * 0.15);
        l.set(c.f.x * 0.3, Y - 0.3, c.f.z * 0.25 + 0.3);
      }
    }
    if (!c.init) { c.p.copy(p); c.l.copy(l); c.init = true; }
    const k = 1 - Math.exp(-dt * 1.8);
    c.p.lerp(p, k); c.l.lerp(l, k);
    camera.position.copy(c.p);
    camera.lookAt(c.l);
  });
  return null;
}

function Lights({ shadows }: { shadows: boolean }) {
  const spot = useRef<THREE.SpotLight>(null);
  useEffect(() => { if (spot.current) { spot.current.target.position.set(0, Y, 0); spot.current.target.updateMatrixWorld(); } }, []);
  return (
    <>
      <ambientLight intensity={0.25} color="#a8c0e8" />
      <spotLight ref={spot} position={[0, 15, 2]} angle={0.55} penumbra={0.7} intensity={300} decay={2} distance={40} color="#eaf4ff"
        castShadow={shadows} shadow-mapSize-width={1024} shadow-mapSize-height={1024} shadow-bias={-0.0004} />
      <directionalLight position={[-8, 6, 6]} intensity={0.4} color="#7fd3ff" />
      <directionalLight position={[8, 6, -6]} intensity={0.4} color="#ff6ad8" />
    </>
  );
}

export function DotsStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#05060a' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/dotsboxes.jpg" label="Powering the grid" />}>
      {(stage) => <DotsCanvas {...props} stage={stage} />}
    </Stage>
  );
}

const seedOf = (s: GameSource) => { const v = Number((s.extra as { seed?: unknown })?.seed); if (Number.isFinite(v)) return v; let h = 11; for (const p of s.participants) for (const ch of String(p.id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };

function DotsCanvas({ source, camera, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const shadows = !lite && !initialLow;
  const world = useMemo<World>(() => ({ frame: [], t: 0, end: -99 }), []);
  const sparks = useRef<ParticlesHandle>(null);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const rig = useRef<GridRig | null>(null);
  const bus = useMemo(() => createCrowdBus(), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const sparkTex = useMemo(() => dotTex(), []);
  const teamColors = useMemo(() => {
    const cols = dotsColors(source.participants);
    const out: string[] = [];
    source.participants.forEach((p, i) => { out[p.team ?? i] = cols[i]; });
    return out.map((c, i) => c ?? cols[i] ?? '#7fd3ff');
  }, [source]);
  const formers = useMemo(() => [
    { intensity: 2.2, color: '#ffffff', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [8, 8, 1] as [number, number, number] },
    { intensity: 1.2, color: teamColors[0], position: [-12, 3, 0] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [16, 3, 1] as [number, number, number] },
    { intensity: 1.2, color: teamColors[1] ?? '#ff4fb8', position: [12, 3, 0] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [16, 3, 1] as [number, number, number] },
  ], [teamColors]);
  return (
    <Canvas
      shadows={shadows}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [0, 10, 10], fov: 40, near: 0.1, far: 400 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <DeferredEnv k="dotsboxes"><FormerSet bg="#05060a" formers={formers} /></DeferredEnv>
      </Suspense>
      <Lights shadows={shadows} />
      <Rig source={source} world={world} sparks={sparks} onEvent={onEventRef} shadows={shadows} bus={bus} timeScale={timeScale} rigOut={rig} />
      <Particles ref={sparks} max={low ? 700 : 1600} map={sparkTex} additive hot={0.6} floor={Y} timeScale={timeScale} />
      {/* SHARED STADIUM: the round dais (~16 wide) sits in the middle of the bowl */}
      <Stadium bus={bus} game="dotsboxes" venue={source.venue} seed={seedOf(source)} layout="bowl" bounds={{ w: 17, d: 17 }} teamColors={teamColors} muted={muted} lite={lite || low} />
      <Director mode={camera} world={world} rig={rig} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, Y, 0]} minDistance={4} maxDistance={30} maxPolarAngle={1.45} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.85, luminanceThreshold: 0.8, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.3, darkness: 0.65 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default DotsStage;
