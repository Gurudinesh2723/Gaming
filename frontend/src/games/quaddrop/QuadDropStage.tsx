/**
 * ProxPlay Quad Drop 3D stage: a glowing crystal spire on a dark plinth. Energy discs drop with gravity and a
 * damped bounce, pops eject the floor disc in a burst of shards, threats show as pulsing ghost rings and a completed
 * line fires a beam through its four discs. The board is rebuilt from server frames every tick (robust to seeks and
 * late joins); events only add effects and crowd cues.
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
import { QDF, QDG, QD_BLOCKER, QD_EMPTY, qdCell, qdDims, qdField, qdGlobal, sideColors, styleOf } from './frames';
import { StadiumMount, createCrowdBus, matchSeed, type CrowdBus } from './stadiumBridge';

const BASE = 0.7;           // plinth height (cell units)
const G_ROWS = 34;          // gravity in rows / s²
const BOUNCE = 0.32;
const MAX_COLS = 10, MAX_ROWS = 8;

const cellX = (c: number, cols: number) => c - (cols - 1) / 2;
const cellY = (r: number) => BASE + 0.5 + r;

/* ---------------------------------------------------------------- shared GPU kit */
interface SideMats { body: THREE.MeshStandardMaterial; glow: THREE.MeshBasicMaterial; hot: THREE.MeshBasicMaterial; color: THREE.Color }
interface Kit {
  geo: Record<'prism' | 'core' | 'ring' | 'nova', { body: THREE.BufferGeometry; glow: THREE.BufferGeometry }>;
  shard: THREE.BufferGeometry; shardMat: THREE.MeshStandardMaterial;
  ghost: THREE.BufferGeometry;
  sides: SideMats[];
  dispose(): void;
}
function makeKit(colors: string[]): Kit {
  const rot = (g: THREE.BufferGeometry) => g.rotateX(Math.PI / 2);
  const geo = {
    prism: { body: rot(new THREE.CylinderGeometry(0.42, 0.42, 0.22, 6, 1)), glow: rot(new THREE.CylinderGeometry(0.22, 0.22, 0.24, 6, 1)) },
    core: { body: rot(new THREE.CylinderGeometry(0.41, 0.41, 0.2, 40, 1)), glow: new THREE.SphereGeometry(0.17, 20, 14) },
    ring: { body: new THREE.TorusGeometry(0.3, 0.11, 14, 40), glow: rot(new THREE.CylinderGeometry(0.12, 0.12, 0.16, 24, 1)) },
    nova: { body: rot(new THREE.CylinderGeometry(0.4, 0.4, 0.18, 40, 1)), glow: new THREE.TorusGeometry(0.4, 0.035, 8, 48) },
  };
  for (const k of Object.values(geo)) { k.body.computeVertexNormals(); }
  const shard = new THREE.OctahedronGeometry(0.34, 0);
  shard.scale(0.9, 1.25, 0.9);
  const shardMat = new THREE.MeshStandardMaterial({ color: '#2a1d55', emissive: '#6a4cff', emissiveIntensity: 0.55, metalness: 0.4, roughness: 0.18, flatShading: true });
  const ghost = new THREE.TorusGeometry(0.36, 0.045, 8, 40);
  const sides = colors.map((c) => {
    const color = new THREE.Color(c);
    return {
      color,
      body: new THREE.MeshStandardMaterial({ color: color.clone().multiplyScalar(0.55), emissive: color, emissiveIntensity: 0.55, metalness: 0.35, roughness: 0.22 }),
      glow: new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(2.2), toneMapped: false }),
      hot: new THREE.MeshBasicMaterial({ color: color.clone().lerp(new THREE.Color('#ffffff'), 0.45).multiplyScalar(3.2), toneMapped: false }),
    };
  });
  return {
    geo, shard, shardMat, ghost, sides,
    dispose() {
      for (const k of Object.values(geo)) { k.body.dispose(); k.glow.dispose(); }
      shard.dispose(); shardMat.dispose(); ghost.dispose();
      for (const s of sides) { s.body.dispose(); s.glow.dispose(); s.hot.dispose(); }
    },
  };
}

/* ---------------------------------------------------------------- textures made once */
function floorTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(512, 512, 20, 512, 512, 512);
  gr.addColorStop(0, '#131a2b'); gr.addColorStop(0.35, '#0b101b'); gr.addColorStop(1, '#04060a');
  g.fillStyle = gr; g.fillRect(0, 0, 1024, 1024);
  // hex lattice that fades out with distance
  g.lineWidth = 1.2;
  const R = 26, h = R * Math.sqrt(3);
  for (let y = -h; y < 1024 + h; y += h) for (let x = -R * 3, k = 0; x < 1024 + R * 3; x += R * 1.5, k++) {
    const cy = y + (k % 2 ? h / 2 : 0);
    const d = Math.hypot(x - 512, cy - 512) / 512;
    if (d > 0.95) continue;
    g.strokeStyle = `rgba(110,170,255,${(0.11 * (1 - d)).toFixed(3)})`;
    g.beginPath();
    for (let a = 0; a < 6; a++) { const t = (a * Math.PI) / 3; const px = x + Math.cos(t) * R * 0.98, py = cy + Math.sin(t) * R * 0.98; a ? g.lineTo(px, py) : g.moveTo(px, py); }
    g.closePath(); g.stroke();
  }
  // rings
  for (const [r, a] of [[180, 0.35], [196, 0.12], [420, 0.1]] as const) {
    g.strokeStyle = `rgba(150,200,255,${a})`; g.lineWidth = r === 180 ? 3 : 1.5;
    g.beginPath(); g.arc(512, 512, r, 0, Math.PI * 2); g.stroke();
  }
  g.fillStyle = 'rgba(190,215,255,0.13)';
  g.font = '800 26px "Big Shoulders Display", "Arial Black", Arial, sans-serif'; g.textAlign = 'center';
  (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '12px';
  g.fillText('PROXPLAY', 512, 512 + 250);
  g.fillText('QUAD DROP', 512, 512 - 236);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function panelTex(cols: number, rows: number): THREE.CanvasTexture {
  const px = 96;
  const c = document.createElement('canvas');
  c.width = cols * px; c.height = rows * px;
  const g = c.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, 0, c.height);
  bg.addColorStop(0, '#0d1424'); bg.addColorStop(1, '#070b14');
  g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
    const x = k * px + px / 2, y = r * px + px / 2;
    const rg = g.createRadialGradient(x, y, 4, x, y, px * 0.48);
    rg.addColorStop(0, 'rgba(60,110,200,0.0)'); rg.addColorStop(0.72, 'rgba(70,130,230,0.10)'); rg.addColorStop(0.86, 'rgba(120,180,255,0.32)'); rg.addColorStop(1, 'rgba(120,180,255,0)');
    g.fillStyle = rg; g.beginPath(); g.arc(x, y, px * 0.48, 0, Math.PI * 2); g.fill();
  }
  // faint facet lines
  g.strokeStyle = 'rgba(140,190,255,0.06)'; g.lineWidth = 1;
  for (let k = -rows; k < cols + rows; k++) { g.beginPath(); g.moveTo(k * px, 0); g.lineTo((k + rows) * px, c.height); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* ---------------------------------------------------------------- disc */
class Disc {
  g = new THREE.Group();
  body: THREE.Mesh;
  glow: THREE.Mesh;
  slot = -1;
  y = 0; vy = 0; target = 0; landed = true;
  eject = -1; // > = 0 while being ejected by a pop (age)
  constructor(private kit: Kit) {
    this.body = new THREE.Mesh(kit.geo.prism.body, kit.sides[0]?.body);
    this.glow = new THREE.Mesh(kit.geo.prism.glow, kit.sides[0]?.glow);
    this.g.add(this.body, this.glow);
    this.g.visible = false;
  }
  set(slot: number, style: keyof Kit['geo'], shadows: boolean) {
    this.slot = slot;
    this.body.geometry = this.kit.geo[style].body;
    this.glow.geometry = this.kit.geo[style].glow;
    this.body.material = this.kit.sides[slot].body;
    this.glow.material = this.kit.sides[slot].glow;
    this.body.castShadow = shadows;
    this.g.visible = true;
    this.g.scale.setScalar(1);
    this.g.rotation.set(0, 0, 0);
    this.eject = -1;
  }
  hot(on: boolean) { this.glow.material = on ? this.kit.sides[this.slot].hot : this.kit.sides[this.slot].glow; }
}

/* ---------------------------------------------------------------- tower rig */
class TowerRig {
  root = new THREE.Group();
  private board = new THREE.Group();
  private pool: Disc[] = [];
  private free: Disc[] = [];
  private cols: Disc[][] = [];
  private ejecting: Disc[] = [];
  private shards: THREE.Mesh[] = [];
  private ghosts: THREE.Mesh[] = [];
  private ghostMats: THREE.MeshBasicMaterial[];
  private hover: Disc;
  private hoverX = 0;
  private beam: THREE.Mesh;
  private beamMat: THREE.MeshBasicMaterial;
  private beamK = 0;
  private winCells: [number, number][] | null = null;
  private flash: THREE.PointLight;
  private flashK = 0;
  private rimMat: THREE.MeshBasicMaterial;
  private rimColor = new THREE.Color('#5aa0ff');
  private crownMats: THREE.MeshBasicMaterial[] = [];
  private built = '';
  private nCols = 7; nRows = 6;
  private lastT = -1;
  private lastTurn = -1;
  private threatKey = '';
  private textures: THREE.Texture[] = [];
  private halo!: THREE.Mesh;
  private halo2!: THREE.Mesh;
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  /** world focus for the director camera */
  focus = new THREE.Vector3(0, 4, 0);
  focusK = 0;
  winning = false;

  constructor(private kit: Kit, private source: GameSource, private colors: string[], private shadows: boolean, private bus: CrowdBus) {
    const n = source.participants.length;
    for (let i = 0; i < MAX_COLS * MAX_ROWS + 4; i++) { const d = new Disc(kit); this.pool.push(d); this.free.push(d); this.root.add(d.g); }
    this.hover = new Disc(kit);
    this.root.add(this.hover.g);
    this.root.add(this.board);
    this.ghostMats = colors.map((c) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(1.8), transparent: true, opacity: 0.7, depthWrite: false, toneMapped: false }));
    for (let i = 0; i < 12; i++) { const m = new THREE.Mesh(kit.ghost, this.ghostMats[0]); m.visible = false; this.ghosts.push(m); this.root.add(m); }
    const bg = new THREE.CylinderGeometry(0.07, 0.07, 1, 12, 1);
    bg.rotateZ(Math.PI / 2);
    this.geos.push(bg);
    this.beamMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending });
    this.mats.push(this.beamMat);
    this.beam = new THREE.Mesh(bg, this.beamMat);
    this.beam.visible = false;
    this.root.add(this.beam);
    this.flash = new THREE.PointLight('#ffffff', 0, 6, 2);
    this.root.add(this.flash);
    this.rimMat = new THREE.MeshBasicMaterial({ color: '#5aa0ff', toneMapped: false });
    this.mats.push(this.rimMat);
    // prewarm: every disc / ring / shard material compiled by <Warmup> up front (far below the floor, never in view)
    const warm = new THREE.Group();
    warm.position.set(0, -60, 0);
    source.participants.forEach((p, i) => {
      const d = new Disc(kit); d.set(i, styleOf(p.loadout), false);
      const h = new Disc(kit); h.set(i, styleOf(p.loadout), false); h.hot(true);
      warm.add(d.g, h.g, new THREE.Mesh(kit.ghost, this.ghostMats[i]));
    });
    warm.add(new THREE.Mesh(kit.shard, kit.shardMat));
    const wb = new THREE.Mesh(bg, this.beamMat);
    warm.add(wb);
    this.root.add(warm);
    // arena floor
    const ft = floorTex(); this.textures.push(ft);
    const fg = new THREE.CircleGeometry(19.5, 96); fg.rotateX(-Math.PI / 2); this.geos.push(fg);
    const fm = new THREE.MeshStandardMaterial({ map: ft, metalness: 0.55, roughness: 0.42, color: '#c8d4ee' }); this.mats.push(fm);
    const floor = new THREE.Mesh(fg, fm); floor.receiveShadow = shadows; this.root.add(floor);
    // backdrop: a faint halo ring behind the spire and crystal shards drifting in orbit
    const hg = new THREE.TorusGeometry(7.2, 0.035, 8, 160); this.geos.push(hg);
    const hm = new THREE.MeshBasicMaterial({ color: new THREE.Color('#6a4cff').multiplyScalar(1.1), toneMapped: false, transparent: true, opacity: 0.55 }); this.mats.push(hm);
    this.halo = new THREE.Mesh(hg, hm);
    this.halo.position.set(0, 4.6, -3.4);
    this.root.add(this.halo);
    const hg2 = new THREE.TorusGeometry(8.4, 0.018, 6, 160); this.geos.push(hg2);
    const hm2 = new THREE.MeshBasicMaterial({ color: new THREE.Color('#22d3ee').multiplyScalar(0.9), toneMapped: false, transparent: true, opacity: 0.35 }); this.mats.push(hm2);
    this.halo2 = new THREE.Mesh(hg2, hm2);
    this.halo2.position.set(0, 4.6, -3.6);
    this.root.add(this.halo2);
    void n;
  }

  private alloc(): Disc { return this.free.pop() ?? new Disc(this.kit); }
  private release(d: Disc) { d.g.visible = false; d.slot = -1; d.eject = -1; this.free.push(d); }

  /** (re)builds the tower structure for a board size */
  private build(cols: number, rows: number) {
    const key = `${cols}x${rows}`;
    if (key === this.built) return;
    this.built = key;
    this.nCols = cols; this.nRows = rows;
    for (const o of [...this.board.children]) this.board.remove(o);
    const W = cols, H = rows;
    const add = <T extends THREE.BufferGeometry>(g: T) => { this.geos.push(g); return g; };
    const mat = <T extends THREE.Material>(m: T) => { this.mats.push(m); return m; };
    // plinth
    const plinth = new THREE.Mesh(add(new THREE.BoxGeometry(W + 1.4, BASE, 2.2)), mat(new THREE.MeshStandardMaterial({ color: '#0b0f18', metalness: 0.8, roughness: 0.32 })));
    plinth.position.y = BASE / 2; plinth.castShadow = this.shadows; plinth.receiveShadow = this.shadows;
    this.board.add(plinth);
    const step = new THREE.Mesh(add(new THREE.BoxGeometry(W + 2.4, 0.18, 3.2)), mat(new THREE.MeshStandardMaterial({ color: '#080b12', metalness: 0.7, roughness: 0.4 })));
    step.position.y = 0.09; step.receiveShadow = this.shadows;
    this.board.add(step);
    // glowing rims (front + back) on the plinth: colour follows the side to play
    for (const z of [1.11, -1.11]) {
      const rim = new THREE.Mesh(add(new THREE.BoxGeometry(W + 1.42, 0.05, 0.05)), this.rimMat);
      rim.position.set(0, BASE - 0.04, z);
      this.board.add(rim);
    }
    // back panel with etched sockets
    const pt = panelTex(cols, rows); this.textures.push(pt);
    const back = new THREE.Mesh(add(new THREE.BoxGeometry(W + 0.24, H + 0.2, 0.08)), mat(new THREE.MeshStandardMaterial({ map: pt, color: '#9fb6e8', metalness: 0.35, roughness: 0.25, emissive: '#0a1a3a', emissiveIntensity: 0.6 })));
    back.position.set(0, BASE + H / 2, -0.36);
    back.receiveShadow = this.shadows;
    this.board.add(back);
    // front crystal pane (barely there; picks up env reflections)
    const front = new THREE.Mesh(add(new THREE.PlaneGeometry(W + 0.24, H + 0.2)), mat(new THREE.MeshStandardMaterial({ color: '#bcd6ff', transparent: true, opacity: 0.07, metalness: 0.9, roughness: 0.04, depthWrite: false })));
    front.position.set(0, BASE + H / 2, 0.36);
    front.renderOrder = 5;
    this.board.add(front);
    // crystal column dividers
    const divG = add(new THREE.BoxGeometry(0.045, H + 0.2, 0.7));
    const divM = mat(new THREE.MeshStandardMaterial({ color: '#7fb2ff', emissive: '#2a6dff', emissiveIntensity: 0.45, metalness: 0.2, roughness: 0.1, transparent: true, opacity: 0.32 }));
    for (let k = 0; k <= cols; k++) {
      const d = new THREE.Mesh(divG, divM);
      d.position.set(k - W / 2, BASE + H / 2, 0);
      this.board.add(d);
    }
    // side spires + crown
    const spG = add(new THREE.CylinderGeometry(0.0, 0.32, 1.8, 6));
    const spM = mat(new THREE.MeshStandardMaterial({ color: '#9cc4ff', emissive: '#3b7bff', emissiveIntensity: 0.9, metalness: 0.3, roughness: 0.08, flatShading: true }));
    for (const sx of [-1, 1]) {
      const col = new THREE.Mesh(add(new THREE.BoxGeometry(0.22, H + 0.6, 0.86)), mat(new THREE.MeshStandardMaterial({ color: '#111827', metalness: 0.85, roughness: 0.25 })));
      col.position.set(sx * (W / 2 + 0.2), BASE + (H + 0.6) / 2, 0);
      col.castShadow = this.shadows;
      this.board.add(col);
      const sp = new THREE.Mesh(spG, spM);
      sp.position.set(sx * (W / 2 + 0.2), BASE + H + 0.6 + 0.9, 0);
      this.board.add(sp);
    }
    const lintel = new THREE.Mesh(add(new THREE.BoxGeometry(W + 0.66, 0.16, 0.86)), mat(new THREE.MeshStandardMaterial({ color: '#111827', metalness: 0.85, roughness: 0.25 })));
    lintel.position.set(0, BASE + H + 0.18, 0);
    this.board.add(lintel);
    // intake chevrons per column on the lintel
    this.crownMats = [];
    const chG = add(new THREE.ConeGeometry(0.16, 0.22, 3));
    chG.rotateZ(Math.PI);
    for (let k = 0; k < cols; k++) {
      const m = mat(new THREE.MeshBasicMaterial({ color: '#2f4f8f', toneMapped: false }));
      this.crownMats.push(m);
      const ch = new THREE.Mesh(chG, m);
      ch.position.set(cellX(k, cols), BASE + H + 0.42, 0.3);
      this.board.add(ch);
    }
    // reset discs
    for (const col of this.cols) for (const d of col) this.release(d);
    this.cols = Array.from({ length: cols }, () => []);
    for (const s of this.shards) this.root.remove(s);
    this.shards = [];
  }

  private place(d: Disc, c: number) {
    d.g.position.set(cellX(c, this.nCols), cellY(d.y), 0);
  }

  onEvent(e: GameEvent, sparks: ParticlesHandle | null) {
    const n = this.source.participants.length;
    if (e.type === 'threat') {
      this.bus.cue(e.double ? 'cheer' : 'gasp', e.double ? 0.85 : 0.5, Number(e.team));
    } else if (e.type === 'block') {
      this.bus.cue('applause', 0.6, this.source.participants[Number(e.player)]?.team);
    } else if (e.type === 'pop') {
      this.bus.cue('gasp', 0.7);
    } else if (e.type === 'win') {
      const line = (e.line as [number, number][]) ?? [];
      this.bus.cue('victory', 1, Number(e.team));
      if (line.length) {
        const col = this.kit.sides[Number(e.player)]?.color ?? new THREE.Color('#ffffff');
        for (const [c, r] of line) {
          for (let k = 0; k < 2; k++) sparks?.emit({ n: 70, x: cellX(c, this.nCols), y: cellY(r), z: 0.3, jitter: 0.2, spread: 3.2, up: 2.5, life: 1.4, lifeVar: 0.5, size: 0.07, gravity: 3, drag: 0.8, color: col.clone().multiplyScalar(1.8) });
        }
      }
    } else if (e.type === 'end' && e.winner == null) {
      this.bus.cue('applause', 0.6);
    }
    void n;
  }

  private landFx(c: number, r: number, slot: number, sparks: ParticlesHandle | null, speed: number) {
    const x = cellX(c, this.nCols), y = cellY(r) - 0.42;
    const col = this.kit.sides[slot]?.color ?? new THREE.Color('#ffffff');
    sparks?.emit({ n: Math.min(60, 14 + Math.round(speed * 3)), x, y, z: 0.25, jitter: 0.25, spread: 1.2, up: 0.6, life: 0.55, size: 0.045, gravity: 6, drag: 1.5, color: col.clone().multiplyScalar(2) });
    this.flash.position.set(x, y + 0.3, 0.9);
    this.flash.color.copy(col);
    this.flashK = Math.min(1, 0.4 + speed / 14);
  }

  update(dt: number, frame: number[], t: number, wall: number, sparks: ParticlesHandle | null, windowOpen: boolean) {
    const n = this.source.participants.length;
    const dims = qdDims(frame, n);
    if (!dims) return;
    this.build(dims.cols, dims.rows);
    const { cols, rows } = dims;
    const seek = t < this.lastT - 0.05 || t > this.lastT + 1.5;
    this.lastT = t;
    // blocker shards
    if (!this.shards.length || seek) {
      for (const s of this.shards) this.root.remove(s);
      this.shards = [];
      for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) if (qdCell(frame, n, cols, c, r) === QD_BLOCKER) {
        const m = new THREE.Mesh(this.kit.shard, this.kit.shardMat);
        m.position.set(cellX(c, cols), cellY(r), 0);
        m.castShadow = this.shadows;
        this.shards.push(m); this.root.add(m);
      }
    }
    for (let i = 0; i < this.shards.length; i++) this.shards[i].rotation.y = wall * 0.6 + i;
    this.halo.rotation.z = wall * 0.05; this.halo2.rotation.z = -wall * 0.03;
    // reconcile columns with the frame
    for (let c = 0; c < cols; c++) {
      const want: number[] = [];
      let base = 0;
      while (base < rows && qdCell(frame, n, cols, c, base) === QD_BLOCKER) base++;
      for (let r = base; r < rows; r++) { const v = qdCell(frame, n, cols, c, r); if (v === QD_EMPTY) break; want.push(v); }
      const have = this.cols[c];
      const same = have.length === want.length && have.every((d, i) => d.slot === want[i]);
      if (same) continue;
      const isDrop = !seek && want.length === have.length + 1 && have.every((d, i) => d.slot === want[i]);
      const isPop = !seek && want.length === have.length - 1 && want.every((s, i) => have[i + 1].slot === s);
      if (isDrop) {
        const d = this.alloc();
        const s = want[want.length - 1];
        d.set(s, styleOf(this.source.participants[s]?.loadout), this.shadows);
        d.y = rows + 0.35; d.vy = -2.5; d.target = base + want.length - 1; d.landed = false;
        this.place(d, c);
        have.push(d);
        this.focus.set(cellX(c, cols), cellY(d.target), 0); this.focusK = 1;
      } else if (isPop) {
        const out = have.shift()!;
        out.eject = 0;
        this.ejecting.push(out);
        have.forEach((d, i) => { d.target = base + i; d.landed = false; });
        const col = this.kit.sides[out.slot]?.color ?? new THREE.Color('#ffffff');
        sparks?.emit({ n: 120, x: cellX(c, cols), y: cellY(base), z: 0.5, jitter: 0.3, spread: 3.4, up: 1.5, life: 0.9, lifeVar: 0.4, size: 0.06, gravity: 7, drag: 1, color: col.clone().multiplyScalar(2.2), spin: 8 });
        this.flash.position.set(cellX(c, cols), cellY(base), 1); this.flash.color.copy(col); this.flashK = 1;
        this.focus.set(cellX(c, cols), cellY(base + 1), 0); this.focusK = 1;
      } else {
        for (const d of have) this.release(d);
        have.length = 0;
        want.forEach((s, i) => {
          const d = this.alloc();
          d.set(s, styleOf(this.source.participants[s]?.loadout), this.shadows);
          d.y = d.target = base + i; d.vy = 0; d.landed = true;
          this.place(d, c);
          have.push(d);
        });
      }
    }
    // physics
    for (let c = 0; c < cols; c++) for (const d of this.cols[c]) {
      if (d.landed) continue;
      d.vy -= G_ROWS * dt;
      d.y += d.vy * dt;
      if (d.y <= d.target) {
        const speed = -d.vy;
        d.y = d.target;
        if (speed > 2.2) {
          this.landFx(c, d.target, d.slot, sparks, speed);
          d.vy = speed * BOUNCE;
        } else { d.vy = 0; d.landed = true; }
      }
      this.place(d, c);
      d.g.rotation.z = d.landed ? 0 : Math.sin(d.y * 3) * 0.05;
    }
    // pop ejection
    for (let i = this.ejecting.length - 1; i >= 0; i--) {
      const d = this.ejecting[i];
      d.eject += dt;
      const k = d.eject / 0.6;
      if (k >= 1) { this.release(d); this.ejecting.splice(i, 1); continue; }
      d.g.position.z = k * 1.8;
      d.g.position.y -= dt * 1.2;
      d.g.rotation.x += dt * 9;
      d.g.scale.setScalar(1 - k * 0.9);
    }
    // win line (from the last win event up to now; robust to seeks)
    const evs = this.source.eventsUntilNow();
    let win: GameEvent | null = null;
    for (let i = evs.length - 1; i >= 0 && i >= evs.length - 4; i--) if (evs[i].type === 'win') { win = evs[i]; break; }
    const line = (win?.line as [number, number][] | undefined) ?? null;
    if (line && line.length >= 2) {
      if (!this.winCells) { this.winCells = line; this.beamK = 0; }
      this.beamK = Math.min(1, this.beamK + dt * 2.5);
      const [c0, r0] = line[0], [c1, r1] = line[line.length - 1];
      const a = new THREE.Vector3(cellX(c0, cols), cellY(r0), 0.2), b = new THREE.Vector3(cellX(c1, cols), cellY(r1), 0.2);
      const len = a.distanceTo(b) + 0.9;
      this.beam.visible = true;
      this.beam.position.copy(a).add(b).multiplyScalar(0.5);
      this.beam.rotation.set(0, 0, Math.atan2(b.y - a.y, b.x - a.x));
      this.beam.scale.set(len * this.beamK, 1 + 0.4 * Math.sin(wall * 10), 1 + 0.4 * Math.sin(wall * 10));
      const col = this.kit.sides[Number(win!.player)]?.color ?? new THREE.Color('#ffffff');
      this.beamMat.color.copy(col).lerp(new THREE.Color('#ffffff'), 0.5).multiplyScalar(2.6);
      this.beamMat.opacity = 0.85 * this.beamK;
      this.focus.copy(this.beam.position); this.focusK = 1;
      this.winning = true;
    } else { this.winCells = null; this.beam.visible = false; this.winning = false; }
    const pulse = 1 + 0.12 * Math.sin(wall * 8);
    for (let c = 0; c < cols; c++) this.cols[c].forEach((d, i) => {
      let base = 0;
      while (base < rows && qdCell(frame, n, cols, c, base) === QD_BLOCKER) base++;
      const inLine = !!this.winCells?.some(([lc, lr]) => lc === c && lr === base + i);
      d.hot(inLine);
      if (d.landed) d.g.scale.setScalar(inLine ? pulse : 1);
    });
    // threats: ghost rings on the cell a side would win with
    const turn = qdGlobal(frame, n, QDG.Turn);
    const actor = this.source.participants.findIndex((_, s) => qdField(frame, s, QDF.Active) > 0);
    if (turn !== this.lastTurn || seek) {
      this.lastTurn = turn;
      const th = threats(frame, n, cols, rows, this.source.participants.map((p) => p.team));
      const key = th.map((x) => `${x.slot}:${x.c}:${x.r}`).join('|');
      if (key !== this.threatKey) {
        this.threatKey = key;
        this.ghosts.forEach((g, i) => {
          const x = th[i];
          g.visible = !!x && !line;
          if (x) { g.position.set(cellX(x.c, cols), cellY(x.r), 0.05); g.material = this.ghostMats[x.slot]; }
        });
      }
      // crowd tension: open threes + live threats + how late it is
      let threes = 0;
      for (let s = 0; s < n; s++) threes += qdField(frame, s, QDF.Threes);
      this.bus.setTension(Math.min(1, threes / 10 + (th.length ? 0.35 : 0) + Math.min(0.3, turn / 120)));
    }
    if (line) for (const g of this.ghosts) g.visible = false;
    for (const g of this.ghosts) if (g.visible) { const s = 0.9 + 0.15 * Math.sin(wall * 6); g.scale.setScalar(s); g.rotation.z = wall; }
    // side to play: rim + crown colour + hover disc
    const target = actor >= 0 ? this.kit.sides[actor].color : new THREE.Color('#5aa0ff');
    this.rimColor.lerp(target, Math.min(1, dt * 4));
    this.rimMat.color.copy(this.rimColor).multiplyScalar(1.6 + 0.4 * Math.sin(wall * 3));
    const lastCol = qdGlobal(frame, n, QDG.LastCol);
    const thinking = actor >= 0 && windowOpen;
    const hc = thinking ? (cols - 1) / 2 + Math.sin(wall * 0.9) * (cols / 2 - 0.6) : lastCol >= 0 ? lastCol : (cols - 1) / 2;
    this.hoverX += (cellX(hc, cols) - this.hoverX) * Math.min(1, dt * (thinking ? 2 : 6));
    if (actor >= 0 && !line) {
      if (this.hover.slot !== actor) this.hover.set(actor, styleOf(this.source.participants[actor]?.loadout), false);
      this.hover.g.visible = true;
      this.hover.g.position.set(this.hoverX, BASE + rows + 1.05 + Math.sin(wall * 2.4) * 0.06, 0);
      this.hover.g.rotation.y = Math.sin(wall * 1.3) * 0.35;
    } else this.hover.g.visible = false;
    for (let k = 0; k < this.crownMats.length; k++) {
      const near = actor >= 0 && Math.abs(cellX(k, cols) - this.hoverX) < 0.5;
      this.crownMats[k].color.copy(near ? target : new THREE.Color('#2f4f8f')).multiplyScalar(near ? 2.2 : 1);
    }
    this.flashK = Math.max(0, this.flashK - dt * 3);
    this.flash.intensity = this.flashK * 18;
    this.focusK = Math.max(0, this.focusK - dt * (this.winning ? 0 : 0.35));
  }

  dispose() {
    this.textures.forEach((t) => t.dispose());
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.ghostMats.forEach((m) => m.dispose());
  }
}

/** cells where a side wins with its next drop (one ring per side and column) */
function threats(frame: number[], n: number, cols: number, rows: number, teams: number[]): { slot: number; c: number; r: number }[] {
  const team = (v: number) => (v >= 0 ? teams[v] : v);
  const out: { slot: number; c: number; r: number }[] = [];
  const sideSlot = new Map<number, number>();
  teams.forEach((t, s) => { if (!sideSlot.has(t)) sideSlot.set(t, s); });
  const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (let c = 0; c < cols; c++) {
    let r = 0;
    while (r < rows && qdCell(frame, n, cols, c, r) !== QD_EMPTY) r++;
    if (r >= rows) continue;
    for (const [t, slot] of sideSlot) {
      let hit = false;
      for (const [dc, dr] of dirs) {
        for (let off = -3; off <= 0 && !hit; off++) {
          let ok = true;
          for (let k = 0; k < 4; k++) {
            const cc = c + dc * (off + k), rr = r + dr * (off + k);
            if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) { ok = false; break; }
            if (cc === c && rr === r) continue;
            if (team(qdCell(frame, n, cols, cc, rr)) !== t) { ok = false; break; }
          }
          if (ok) hit = true;
        }
        if (hit) break;
      }
      if (hit) out.push({ slot, c, r });
    }
  }
  return out;
}

/* ---------------------------------------------------------------- React glue */
interface World { frame: number[]; t: number; rate: number }

function Rig({ kit, source, world, sparks, onEvent, shadows, timeScale, colors, rigRef, bus }: {
  kit: Kit; source: GameSource; world: World; sparks: React.RefObject<ParticlesHandle>; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>;
  shadows: boolean; timeScale: { current: number }; colors: string[]; rigRef: React.MutableRefObject<TowerRig | null>; bus: CrowdBus;
}) {
  const rig = useMemo(() => new TowerRig(kit, source, colors, shadows, bus), [kit, source, colors, shadows, bus]);
  rigRef.current = rig;
  useDisposeLater(() => rig.dispose(), [rig]);
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    world.t = source.t;
    world.rate = source.rate;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    for (const e of source.drainEvents()) { onEvent.current?.(e); rig.onEvent(e, sparks.current); }
    const dt = Math.min(0.05, rdt) * (source.rate > 0 ? Math.min(4, source.rate) : source.live ? 1 : 0);
    rig.update(dt, world.frame, source.t, st.clock.elapsedTime, sparks.current, !!source.window);
  });
  return <primitive object={rig.root} />;
}


/** keep the camera inside the stands: past `lim` (horizontal) it climbs instead, keeping its distance to the target */
function clampInside(p: THREE.Vector3, l: THREE.Vector3, lim: number) {
  const dx = p.x - l.x, dz = p.z - l.z, h = Math.hypot(p.x, p.z);
  if (h <= lim) return;
  const dist = Math.hypot(dx, p.y - l.y, dz);
  const k = lim / h;
  p.x *= k; p.z *= k;
  const nh = Math.hypot(p.x - l.x, p.z - l.z);
  p.y = l.y + Math.sqrt(Math.max(0.01, dist * dist - nh * nh));
}

function Director({ mode, world, source, rigRef, lim }: { mode: string; world: World; source: GameSource; rigRef: React.MutableRefObject<TowerRig | null>; lim: number }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({ p: new THREE.Vector3(0, 6, 14), l: new THREE.Vector3(0, 4, 0), init: false });
  const p = useMemo(() => new THREE.Vector3(), []), l = useMemo(() => new THREE.Vector3(), []);
  useFrame((st, rdt) => {
    // dev only: key art / poster renders pin the camera from the console
    const pin = import.meta.env.DEV ? (window as unknown as { __camPin?: { p: number[]; l: number[]; fov?: number } }).__camPin : undefined;
    if (pin) { camera.position.set(pin.p[0], pin.p[1], pin.p[2]); camera.lookAt(pin.l[0], pin.l[1], pin.l[2]); if (pin.fov && camera.fov !== pin.fov) { camera.fov = pin.fov; camera.updateProjectionMatrix(); } return; }
    if (mode === 'free') return;
    const dt = Math.min(0.05, rdt);
    const n = source.participants.length;
    const dims = qdDims(world.frame, n) ?? { cols: 7, rows: 6 };
    const aspect = size.width / Math.max(1, size.height);
    const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const H = dims.rows + BASE + 2.2, W = dims.cols + 2.4;
    const fitD = Math.max(H * 0.82 / tanH, (W * 0.74) / (tanH * aspect));
    const cy = BASE + dims.rows / 2 + 0.3;
    const tt = st.clock.elapsedTime;
    const rig = rigRef.current;
    if (mode === 'orbit') {
      const a = tt * 0.12;
      p.set(Math.sin(a) * fitD * 1.15, cy + 2.4, Math.cos(a) * fitD * 1.15);
      l.set(0, cy, 0);
    } else if (mode === 'close' && rig) {
      p.set(rig.focus.x * 0.85 + 1.2, rig.focus.y + 1.4, fitD * 0.55);
      l.copy(rig.focus);
    } else if (mode === 'front') {
      p.set(0, cy + 0.6, fitD);
      l.set(0, cy, 0);
    } else {
      // director: elevated three quarter view drifting slowly; leans toward the action and pushes in on a win
      const k = rig ? rig.focusK : 0;
      const sway = Math.sin(tt * 0.11) * fitD * 0.16;
      p.set(sway, cy + 2.2, fitD * 1.02);
      l.set(0, cy - 0.2, 0);
      if (rig && k > 0) {
        const push = rig.winning ? 0.8 : 0.94;
        p.lerp(new THREE.Vector3(rig.focus.x * 0.45 + sway * 0.5, rig.focus.y + 1.6, fitD * push), rig.winning ? 0.85 : k * 0.25);
        l.lerp(rig.focus, rig.winning ? 0.6 : k * 0.3);
      }
    }
    clampInside(p, l, lim);
    const c = cur.current;
    if (!c.init) { c.p.copy(p); c.l.copy(l); c.init = true; }
    const kk = 1 - Math.exp(-dt * (mode === 'close' ? 3 : 1.8));
    c.p.lerp(p, kk); c.l.lerp(l, kk);
    camera.position.copy(c.p);
    camera.lookAt(c.l);
  });
  return null;
}

function Lights({ shadows }: { shadows: boolean }) {
  const key = useRef<THREE.SpotLight>(null);
  useEffect(() => { if (key.current) { key.current.target.position.set(0, 3.5, 0); key.current.target.updateMatrixWorld(); } }, []);
  return (
    <>
      <ambientLight intensity={0.22} color="#8fa6d8" />
      <hemisphereLight args={['#3b5a9a', '#040508', 0.35]} />
      <spotLight ref={key} position={[3, 14, 9]} angle={0.5} penumbra={0.7} intensity={320} decay={2} distance={40} color="#eef3ff"
        castShadow={shadows} shadow-mapSize-width={1024} shadow-mapSize-height={1024} shadow-bias={-0.0004} shadow-camera-near={4} shadow-camera-far={30} />
      <directionalLight position={[-8, 6, -6]} intensity={0.6} color="#6a4cff" />
      <directionalLight position={[8, 4, 4]} intensity={0.35} color="#22d3ee" />
    </>
  );
}

export function QuadDropStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#04060b' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/quaddrop.jpg" label="Charging the spire" />}>
      {(stage) => <QuadDropCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function QuadDropCanvas({ source, camera, onEvent, lite = false, muted, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const shadows = !lite && !initialLow;
  const colors = useMemo(() => sideColors(source), [source]);
  const kit = useMemo(() => makeKit(colors), [colors]);
  useDisposeLater(() => kit.dispose(), [kit]);
  const bus = useMemo(() => createCrowdBus(), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const world = useMemo<World>(() => ({ frame: [], t: 0, rate: 1 }), []);
  const sparks = useRef<ParticlesHandle>(null);
  const timeScale = useRef(1);
  const rigRef = useRef<TowerRig | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const sparkTex = useMemo(() => dotTex(), []);
  const teamColors = useMemo(() => { const seen = new Map<number, string>(); source.participants.forEach((p, i) => { if (!seen.has(p.team)) seen.set(p.team, colors[i]); }); return [...seen.values()]; }, [source, colors]);
  const formers = useMemo(() => [
    { intensity: 2.2, color: '#ffffff', position: [0, 9, 4] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [8, 8, 1] as [number, number, number] },
    { intensity: 1.6, color: '#3b6cff', position: [-10, 4, 2] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [16, 4, 1] as [number, number, number] },
    { intensity: 1.3, color: '#8a5cff', position: [10, 4, 2] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [16, 4, 1] as [number, number, number] },
    { intensity: 0.8, color: '#22d3ee', position: [0, 3, 12] as [number, number, number], rotation: [0, Math.PI, 0] as [number, number, number], scale: [18, 3, 1] as [number, number, number] },
  ], []);
  const dims = source.modeId === 'ffa4' ? { w: 38, d: 38 } : { w: 34, d: 34 };
  return (
    <Canvas
      shadows={shadows}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [0, 6, 14], fov: 38, near: 0.1, far: 900 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <DeferredEnv k="quaddrop"><FormerSet bg="#04060b" formers={formers} /></DeferredEnv>
      </Suspense>
      <Lights shadows={shadows} />
      <Rig kit={kit} source={source} world={world} sparks={sparks} onEvent={onEventRef} shadows={shadows} timeScale={timeScale} colors={colors} rigRef={rigRef} bus={bus} />
      <StadiumMount bus={bus} game="quaddrop" seed={matchSeed(source as never)} layout="bowl" bounds={dims} scale={1} teamColors={teamColors} muted={muted} lite={lite || low} />
      <Particles ref={sparks} max={low ? 800 : 1800} map={sparkTex} additive hot={0.5} floor={0.02} timeScale={timeScale} />
      <Director mode={camera} world={world} source={source} rigRef={rigRef} lim={dims.d / 2 - 1.5} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 4, 0]} minDistance={5} maxDistance={30} maxPolarAngle={1.5} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.85, luminanceThreshold: 0.82, luminanceSmoothing: 0.2 }} vignette={{ offset: 0.3, darkness: 0.7 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default QuadDropStage;
