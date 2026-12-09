/**
 * ProxPlay Chess 3D stage: a floating hex dais in the centre of the shared stadium, a glass and graphite board
 * with accent rails per side, and an original sculpted piece set (pieces.ts) rendered with 24 instanced meshes.
 * The board comes from server frames (works for late joiners and seeks); the last move is animated from the event
 * list by presentation time, so live, replay, pause and seek all show the same thing. Big moments (captures,
 * checks, promotion, mate) drive particles, light and the robot crowd (CrowdBus).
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
import { Stadium, createCrowdBus, pickVenue, type CrowdBus } from '../common/stadium';
import { CHF, CHG, chField, chGlobal, chOk, chessAccent, chessStyleOf, whiteSlot } from './frames';
import { bodyMaterial, buildPieces, isFaceted, type PieceGeo, type PieceType } from './pieces';

const TOP = 0.78; // tile surface height
const FRAME_W = 9.4;
const MOVE_DUR = 0.62;
const START = [4, 2, 3, 5, 6, 3, 2, 4, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -1, -1, -1, -1, -1, -1, -1, -1, -4, -2, -3, -5, -6, -3, -2, -4];
const CAP = [0, 10, 10, 10, 10, 10, 2];
const sqX = (sq: number) => (sq % 8) - 3.5;
const sqZ = (sq: number) => 3.5 - Math.floor(sq / 8);
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

/* ---------------------------------------------------------------- hall looks (per venue) */
interface HallLook {
  light: string; dark: string; vein: string; veinDark: string; wood: boolean;
  frame: string; frameRough: number; inlay: string; plinth: string; edge: string; floorA: string; floorB: string; label: string; spot: string;
}
const LOOKS: Record<string, HallLook> = {
  'grand-hall': {
    light: '#ebe3d2', dark: '#22302b', vein: '#9c8a6c', veinDark: '#8fa89a', wood: false,
    frame: '#3a2316', frameRough: 0.3, inlay: '#d9b36a', plinth: '#17120d', edge: '#ffd58a', floorA: '#d8cfbd', floorB: '#2a2219', label: 'rgba(246,224,170,0.85)', spot: '#fff1d6',
  },
  'ice-palace': {
    light: '#f2f7fc', dark: '#33475f', vein: '#9db8d6', veinDark: '#a9c6e6', wood: false,
    frame: '#cdd7e4', frameRough: 0.18, inlay: '#9fd8ff', plinth: '#1b2434', edge: '#bfe6ff', floorA: '#dfe9f4', floorB: '#1e2a3c', label: 'rgba(24,40,64,0.85)', spot: '#e8f4ff',
  },
  'midnight-library': {
    light: '#d6b588', dark: '#4a2a16', vein: '#a07040', veinDark: '#2a160a', wood: true,
    frame: '#24130a', frameRough: 0.4, inlay: '#c98b4a', plinth: '#120b07', edge: '#ffb060', floorA: '#5a3a22', floorB: '#1a100a', label: 'rgba(255,214,160,0.85)', spot: '#ffe2b8',
  },
};
const lookOf = (id: string) => LOOKS[id] ?? LOOKS['grand-hall'];
function rand(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** polished marble (or inlaid wood) squares, a8 top left: one 2048 canvas for the whole playing surface */
function boardTex(L: HallLook, lite: boolean): THREE.CanvasTexture {
  const N = lite ? 1024 : 2048, Q = N / 8;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  const r = rand(97);
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    const light = (i + j) % 2 === 0;
    const x0 = i * Q, y0 = j * Q;
    const base = new THREE.Color(light ? L.light : L.dark).offsetHSL(0, 0, (r() - 0.5) * 0.035);
    g.save();
    g.beginPath(); g.rect(x0, y0, Q, Q); g.clip();
    g.fillStyle = `#${base.getHexString()}`; g.fillRect(x0, y0, Q, Q);
    if (L.wood) {
      // grain: alternate direction per square like parquet
      const horiz = (i + j) % 2 === 0;
      for (let k = 0; k < 46; k++) {
        const o = r() * Q, amp = 2 + r() * 6, ph = r() * 6.28;
        g.strokeStyle = light ? `rgba(120,70,30,${0.05 + r() * 0.12})` : `rgba(10,4,0,${0.08 + r() * 0.18})`;
        g.lineWidth = 0.6 + r() * 2.2 * (N / 2048);
        g.beginPath();
        for (let s = 0; s <= 24; s++) {
          const u = (s / 24) * Q, w = o + Math.sin(s * 0.5 + ph) * amp;
          if (horiz) { if (s) g.lineTo(x0 + u, y0 + w); else g.moveTo(x0 + u, y0 + w); } else { if (s) g.lineTo(x0 + w, y0 + u); else g.moveTo(x0 + w, y0 + u); }
        }
        g.stroke();
      }
    } else {
      // soft clouds then branching veins
      for (let k = 0; k < 7; k++) {
        const cx = x0 + r() * Q, cy = y0 + r() * Q, rr = Q * (0.2 + r() * 0.5);
        const gr = g.createRadialGradient(cx, cy, 0, cx, cy, rr);
        const tone = light ? 'rgba(255,255,255,' : 'rgba(0,0,0,';
        gr.addColorStop(0, `${r() < 0.5 ? tone : light ? 'rgba(160,140,110,' : 'rgba(120,150,140,'}${0.06 + r() * 0.08})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.fillRect(x0, y0, Q, Q);
      }
      const vein = new THREE.Color(light ? L.vein : L.veinDark);
      for (let k = 0; k < 5; k++) {
        let x = x0 + r() * Q, y = y0 - 10, a = 0.6 + r() * 1.9;
        const alpha = 0.05 + r() * 0.16;
        g.strokeStyle = `rgba(${Math.round(vein.r * 255)},${Math.round(vein.g * 255)},${Math.round(vein.b * 255)},${alpha})`;
        g.lineWidth = (0.5 + r() * 1.6) * (N / 2048);
        g.beginPath(); g.moveTo(x, y);
        for (let s = 0; s < 30; s++) { a += (r() - 0.5) * 0.7; x += Math.cos(a) * Q * 0.05; y += Math.abs(Math.sin(a)) * Q * 0.05 + Q * 0.01; g.lineTo(x, y); }
        g.stroke();
      }
    }
    // a faint bevel line so each square reads as its own polished slab
    g.strokeStyle = light ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.07)';
    g.lineWidth = Math.max(1.5, N / 900);
    g.strokeRect(x0 + 1, y0 + 1, Q - 2, Q - 2);
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** hall floor: concentric inlay rings and a sixteen point compass star under the dais */
function floorTex(L: HallLook): THREE.CanvasTexture {
  const N = 1024, h = N / 2;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  const A = new THREE.Color(L.floorA), B = new THREE.Color(L.floorB);
  const css = (col: THREE.Color, k = 1) => `#${col.clone().multiplyScalar(k).getHexString()}`;
  const gr = g.createRadialGradient(h, h, 0, h, h, h);
  gr.addColorStop(0, css(B, 1.25)); gr.addColorStop(0.8, css(B)); gr.addColorStop(1, css(B, 0.6));
  g.fillStyle = gr; g.fillRect(0, 0, N, N);
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, long = k % 2 === 0;
    const R = long ? h * 0.98 : h * 0.84, w = long ? 0.09 : 0.06;
    g.fillStyle = k % 4 === 0 ? css(A, 0.95) : long ? css(A, 0.7) : css(A, 0.5);
    g.beginPath(); g.moveTo(h, h);
    g.lineTo(h + Math.cos(a - w) * R * 0.55, h + Math.sin(a - w) * R * 0.55);
    g.lineTo(h + Math.cos(a) * R, h + Math.sin(a) * R);
    g.lineTo(h + Math.cos(a + w) * R * 0.55, h + Math.sin(a + w) * R * 0.55);
    g.closePath(); g.fill();
  }
  const inlay = new THREE.Color(L.inlay);
  for (const [rr, lw, al] of [[0.985, 6, 0.9], [0.95, 2, 0.6], [0.72, 3, 0.55], [0.69, 1.5, 0.4]] as const) {
    g.strokeStyle = `rgba(${Math.round(inlay.r * 255)},${Math.round(inlay.g * 255)},${Math.round(inlay.b * 255)},${al})`;
    g.lineWidth = lw; g.beginPath(); g.arc(h, h, rr * h, 0, Math.PI * 2); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/* ---------------------------------------------------------------- textures (made once per stage) */
function frameTex(label = 'rgba(214,226,242,0.62)'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d')!;
  const px = 1024 / FRAME_W, b0 = (FRAME_W - 8) / 2;
  g.clearRect(0, 0, 1024, 1024);
  g.strokeStyle = 'rgba(200,214,235,0.35)'; g.lineWidth = 3;
  g.strokeRect(b0 * px - 10, b0 * px - 10, 8 * px + 20, 8 * px + 20);
  g.strokeStyle = 'rgba(200,214,235,0.12)'; g.lineWidth = 1.5;
  g.strokeRect(b0 * px - 22, b0 * px - 22, 8 * px + 44, 8 * px + 44);
  g.fillStyle = label;
  g.font = '700 30px Inter, Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  // White's edges read upright from White's side, Black's edges from Black's side
  const txt = (s: string, x: number, y: number, rot: number) => { g.save(); g.translate(x, y); g.rotate(rot); g.fillText(s, 0, 0); g.restore(); };
  for (let i = 0; i < 8; i++) {
    const x = (b0 + i + 0.5) * px, y = (b0 + 7 - i + 0.5) * px;
    txt('abcdefgh'[i], x, (b0 + 8) * px + 38, 0);
    txt('abcdefgh'[i], x, b0 * px - 38, Math.PI);
    txt(String(i + 1), b0 * px - 38, y, 0);
    txt(String(i + 1), (b0 + 8) * px + 38, y, Math.PI);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function ringTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(128, 128, 60, 128, 128, 128);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.7, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.82, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

/* ---------------------------------------------------------------- the board rig (imperative) */
interface Fx { at: number; kind: 'capture' | 'promo' | 'mate' | 'check'; sq: number; color: THREE.Color; big: number }

class BoardRig {
  root = new THREE.Group();
  private disp: { dispose(): void }[] = [];
  private bodies: THREE.InstancedMesh[] = []; // index (side*7 + type)
  private cores: THREE.InstancedMesh[] = [];
  private used = new Int32Array(14);
  private tiles: THREE.Mesh;
  private hiFrom: THREE.Mesh; private hiTo: THREE.Mesh; private hiCheck: THREE.Mesh; private trail: THREE.Mesh;
  private hiFromM: THREE.MeshBasicMaterial; private hiToM: THREE.MeshBasicMaterial; private hiCheckM: THREE.MeshBasicMaterial; private trailM: THREE.MeshBasicMaterial;
  private rails: THREE.MeshBasicMaterial[] = [];
  private shock: { m: THREE.Mesh; mat: THREE.MeshBasicMaterial; t0: number; dur: number; s: number }[] = [];
  private pillar: THREE.Mesh; private pillarM: THREE.MeshBasicMaterial; private pillarT = -99;
  private flash: THREE.PointLight; private flashK = 0;
  private coreMats: THREE.MeshBasicMaterial[] = [];
  private fx: Fx[] = [];
  private tmpM = new THREE.Matrix4(); private tmpQ = new THREE.Quaternion(); private tmpE = new THREE.Euler(); private tmpS = new THREE.Vector3(); private tmpP = new THREE.Vector3();
  private board: number[] = START.slice();
  readonly white: number;
  readonly accents: string[];
  lastT = 0;
  focus = new THREE.Vector3();
  checkAt = -99;
  endAt = -99;

  constructor(private source: GameSource, shadows: boolean, lite: boolean, venueId: string) {
    const parts = source.participants;
    this.white = whiteSlot(source);
    this.accents = parts.map((p, i) => chessAccent(p.loadout, i));
    if (this.accents[0].toLowerCase() === this.accents[1]?.toLowerCase()) this.accents[1] = this.accents[0].toLowerCase() === '#ff632d' ? '#2478FF' : '#FF632D';
    const glow = glowTex();
    // ---- hall floor, stone plinth, framed board (palette per venue)
    const L = lookOf(venueId);
    const fl = floorTex(L);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(8.6, 96), new THREE.MeshPhysicalMaterial({ map: fl, roughness: 0.22, metalness: 0.1, clearcoat: 0.8, clearcoatRoughness: 0.18 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = 0.004; floor.receiveShadow = shadows;
    const plinthM = new THREE.MeshPhysicalMaterial({ color: L.plinth, roughness: 0.32, metalness: 0.35, clearcoat: 0.7 });
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(6.55, 6.95, 0.36, 8, 1), plinthM);
    dais.position.y = 0.18; dais.rotation.y = Math.PI / 8; dais.receiveShadow = shadows;
    const step = new THREE.Mesh(new THREE.CylinderGeometry(7.15, 7.35, 0.1, 8, 1), plinthM);
    step.position.y = 0.05; step.rotation.y = Math.PI / 8; step.receiveShadow = shadows;
    const edgeM = new THREE.MeshBasicMaterial({ color: new THREE.Color(L.edge).multiplyScalar(1.5), toneMapped: false });
    const daisEdge = new THREE.Mesh(new THREE.TorusGeometry(6.6, 0.028, 6, 8), edgeM);
    daisEdge.rotation.x = Math.PI / 2; daisEdge.rotation.z = Math.PI / 8; daisEdge.position.y = 0.362;
    const frameM = new THREE.MeshPhysicalMaterial({ color: L.frame, roughness: L.frameRough, metalness: L.wood ? 0.05 : 0.25, clearcoat: 1, clearcoatRoughness: 0.12 });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(FRAME_W, 0.4, FRAME_W), frameM);
    frame.position.y = 0.36 + 0.2; frame.castShadow = shadows; frame.receiveShadow = shadows;
    const ft = frameTex(L.label);
    const labels = new THREE.Mesh(new THREE.PlaneGeometry(FRAME_W, FRAME_W), new THREE.MeshBasicMaterial({ map: ft, transparent: true, depthWrite: false, toneMapped: false }));
    labels.rotation.x = -Math.PI / 2; labels.position.y = 0.762;
    // metal inlay around the playing surface
    const inlayM = new THREE.MeshPhysicalMaterial({ color: L.inlay, roughness: 0.22, metalness: 1, clearcoat: 0.5 });
    const inlays: THREE.Mesh[] = [];
    for (const [w, d, x, z] of [[8.22, 0.06, 0, 4.08], [8.22, 0.06, 0, -4.08], [0.06, 8.22, 4.08, 0], [0.06, 8.22, -4.08, 0]] as const) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, d), inlayM);
      m.position.set(x, 0.762, z); inlays.push(m);
    }
    this.root.add(floor, step, dais, daisEdge, frame, labels, ...inlays);
    this.disp.push(fl, floor.geometry, floor.material as THREE.Material, plinthM, dais.geometry, step.geometry, edgeM, daisEdge.geometry, frameM, frame.geometry, ft, labels.geometry, labels.material as THREE.Material, inlayM, ...inlays.map((m) => m.geometry));
    // accent rails: white side (+z) in the white player's colour, black side (-z) in black's
    for (const side of [0, 1]) {
      const slot = side === 0 ? this.white : 1 - this.white;
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(this.accents[slot] ?? '#ffffff').multiplyScalar(1.8), toneMapped: false });
      const drop = new THREE.Mesh(new THREE.BoxGeometry(FRAME_W - 0.6, 0.025, 0.02), m);
      drop.position.set(0, 0.62, (side === 0 ? 1 : -1) * (FRAME_W / 2 + 0.005));
      const lip = new THREE.Mesh(new THREE.BoxGeometry(FRAME_W - 0.4, 0.012, 0.04), m);
      lip.position.set(0, 0.766, (side === 0 ? 1 : -1) * (FRAME_W / 2 - 0.07));
      this.root.add(drop, lip);
      this.rails.push(m);
      this.disp.push(drop.geometry, lip.geometry, m);
    }
    // ---- playing surface: one polished slab with the squares painted in (marble or inlaid wood)
    const bt = boardTex(L, lite);
    const topM = new THREE.MeshPhysicalMaterial({ map: bt, roughness: L.wood ? 0.32 : 0.14, metalness: 0.04, clearcoat: 1, clearcoatRoughness: L.wood ? 0.2 : 0.06, envMapIntensity: 0.8 });
    const tg = new THREE.BoxGeometry(8, 0.06, 8);
    this.tiles = new THREE.Mesh(tg, [frameM, frameM, topM, frameM, frameM, frameM]);
    this.tiles.position.y = TOP - 0.03;
    this.tiles.receiveShadow = shadows;
    this.root.add(this.tiles);
    this.disp.push(tg, topM, bt);
    // ---- highlight overlays
    const plane = new THREE.PlaneGeometry(1, 1);
    const mk = (opacity: number) => new THREE.MeshBasicMaterial({ map: glow, color: '#ffffff', transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.hiFromM = mk(0.35); this.hiToM = mk(0.6); this.hiCheckM = mk(0);
    this.hiFrom = new THREE.Mesh(plane, this.hiFromM); this.hiTo = new THREE.Mesh(plane, this.hiToM); this.hiCheck = new THREE.Mesh(plane, this.hiCheckM);
    for (const h of [this.hiFrom, this.hiTo, this.hiCheck]) { h.rotation.x = -Math.PI / 2; h.position.y = TOP + 0.004; h.renderOrder = 3; h.visible = false; this.root.add(h); }
    this.hiCheck.scale.setScalar(2.2);
    this.trailM = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.trail = new THREE.Mesh(plane, this.trailM);
    this.trail.rotation.order = 'YXZ'; this.trail.position.y = TOP + 0.006; this.trail.renderOrder = 4; this.trail.visible = false;
    this.root.add(this.trail);
    this.disp.push(plane, this.hiFromM, this.hiToM, this.hiCheckM, this.trailM);
    // shock rings
    const rt = ringTex();
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({ map: rt, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const m = new THREE.Mesh(plane, mat); m.rotation.x = -Math.PI / 2; m.position.y = TOP + 0.01; m.visible = false; m.renderOrder = 5;
      this.root.add(m); this.shock.push({ m, mat, t0: -99, dur: 0.7, s: 3 }); this.disp.push(mat);
    }
    this.disp.push(rt);
    // promotion / victory pillar
    const pg = new THREE.CylinderGeometry(0.42, 0.5, 6, 24, 1, true);
    pg.translate(0, 3, 0);
    this.pillarM = new THREE.MeshBasicMaterial({ color: '#ffe6a8', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.pillar = new THREE.Mesh(pg, this.pillarM); this.pillar.visible = false; this.pillar.position.y = TOP;
    this.root.add(this.pillar); this.disp.push(pg, this.pillarM);
    this.flash = new THREE.PointLight('#ffffff', 0, 7, 2); this.flash.position.set(0, TOP + 1.2, 0);
    this.root.add(this.flash);
    // ---- pieces: one instanced body + core per (side, type)
    const styles = [0, 1].map((side) => chessStyleOf(parts[side === 0 ? this.white : 1 - this.white]?.loadout));
    const geos: Record<string, Record<PieceType, PieceGeo>> = {};
    for (const s of styles) { const k = isFaceted(s) ? 'f' : 's'; if (!geos[k]) geos[k] = buildPieces(k === 'f'); }
    for (const side of [0, 1]) {
      const style = styles[side];
      const set = geos[isFaceted(style) ? 'f' : 's'];
      const bm = bodyMaterial(style, side === 1);
      const slot = side === 0 ? this.white : 1 - this.white;
      const cm = new THREE.MeshBasicMaterial({ color: new THREE.Color(this.accents[slot] ?? '#ffffff').multiplyScalar(2.2), toneMapped: false });
      this.coreMats.push(cm);
      this.disp.push(bm, cm);
      for (let t = 0; t < 7; t++) {
        if (!t) { this.bodies.push(null as unknown as THREE.InstancedMesh); this.cores.push(null as unknown as THREE.InstancedMesh); continue; }
        const g = set[t as PieceType];
        const b = new THREE.InstancedMesh(g.body, bm, CAP[t]);
        const c = new THREE.InstancedMesh(g.core, cm, CAP[t]);
        b.castShadow = shadows && !lite; b.receiveShadow = false;
        b.count = 0; c.count = 0; b.frustumCulled = false; c.frustumCulled = false;
        this.root.add(b, c);
        this.bodies.push(b); this.cores.push(c);
      }
    }
    for (const k of Object.keys(geos)) for (const t of [1, 2, 3, 4, 5, 6] as PieceType[]) this.disp.push(geos[k][t].body, geos[k][t].core);
  }

  dispose() { this.disp.forEach((d) => d.dispose()); }

  /** place one piece instance */
  private put(v: number, x: number, y: number, z: number, scale = 1, tilt = 0, spin = 0) {
    const side = v > 0 ? 0 : 1, t = Math.abs(v);
    const i = side * 7 + t;
    const b = this.bodies[i], c = this.cores[i];
    if (!b || this.used[i] >= CAP[t]) return;
    const yaw = (t === 2 ? (side === 0 ? Math.PI / 2 : -Math.PI / 2) : side === 0 ? 0 : Math.PI) + spin;
    this.tmpE.set(tilt, yaw, 0, 'YXZ');
    this.tmpQ.setFromEuler(this.tmpE);
    this.tmpM.compose(this.tmpP.set(x, y, z), this.tmpQ, this.tmpS.set(scale, scale, scale));
    b.setMatrixAt(this.used[i], this.tmpM);
    c.setMatrixAt(this.used[i], this.tmpM);
    this.used[i]++;
  }

  /** latest move event at or before t */
  private lastMove(t: number): GameEvent | null {
    const evs = this.source.eventsUntilNow();
    for (let i = evs.length - 1, n = 0; i >= 0 && n < 12; i--, n++) { const e = evs[i]; if (e.t > t + 1e-6) continue; if (e.type === 'move') return e; }
    return null;
  }

  onEvent(e: GameEvent, t: number, sparks: ParticlesHandle | null, bus: CrowdBus) {
    const team = (slot: number) => this.source.participants[slot]?.team ?? slot;
    if (e.type === 'move') {
      const slot = Number(e.player);
      const col = new THREE.Color(this.accents[slot] ?? '#ffffff');
      const cap = Math.abs(Number(e.captured));
      const to = Number(e.to);
      this.focus.set(sqX(to), TOP, sqZ(to));
      if (cap) {
        this.fx.push({ at: e.t + MOVE_DUR * 0.72, kind: 'capture', sq: Number(e.capSq), color: col, big: cap === 5 ? 1.6 : cap >= 4 ? 1.25 : 1 });
        bus.cue(cap === 5 ? 'gasp' : 'cheer', cap === 5 ? 1 : 0.35 + cap * 0.08, team(slot));
        if (cap === 5) setTimeout(() => bus.cue('cheer', 0.9, team(slot)), 700);
      } else if (e.castle) bus.cue('applause', 0.35, team(slot));
      if (e.promo) { this.fx.push({ at: e.t + MOVE_DUR, kind: 'promo', sq: to, color: new THREE.Color('#ffe6a8'), big: 1 }); bus.cue('cheer', 0.9, team(slot)); }
      if (e.check && !e.mate) { this.fx.push({ at: e.t + MOVE_DUR * 0.9, kind: 'check', sq: to, color: new THREE.Color('#ff3b2d'), big: 1 }); bus.cue('gasp', 0.7); }
      if (e.mate) this.fx.push({ at: e.t + MOVE_DUR, kind: 'mate', sq: to, color: col, big: 2 });
    } else if (e.type === 'win') {
      this.endAt = e.t;
      bus.cue('victory', 1, team(Number(e.player)));
    } else if (e.type === 'draw') {
      this.endAt = e.t;
      bus.cue('applause', 0.9);
    }
    void sparks;
  }

  private fire(f: Fx, sparks: ParticlesHandle | null) {
    const x = sqX(f.sq), z = sqZ(f.sq);
    if (f.kind === 'capture' || f.kind === 'mate') {
      sparks?.emit({ n: Math.round(70 * f.big), x, y: TOP + 0.35, z, jitter: 0.25, jitterY: 0.3, spread: 1.6 * f.big, up: 1.8, life: 0.9, lifeVar: 0.4, size: 0.05, gravity: 4, drag: 1.4, color: f.color.clone().multiplyScalar(1.7), spin: 6 });
      sparks?.emit({ n: Math.round(30 * f.big), x, y: TOP + 0.2, z, jitter: 0.1, spread: 2.6, up: 0.6, life: 0.5, size: 0.035, gravity: 1, drag: 2.5, color: new THREE.Color('#ffffff').multiplyScalar(2) });
      const s = this.shock.find((q) => q.t0 < -50 || this.lastT - q.t0 > q.dur) ?? this.shock[0];
      s.t0 = this.lastT; s.dur = 0.75; s.s = 2.6 * f.big; s.m.position.x = x; s.m.position.z = z; s.mat.color.copy(f.color).multiplyScalar(1.5);
      this.flash.position.set(x, TOP + 1, z); this.flash.color.copy(f.color); this.flashK = f.big;
    }
    if (f.kind === 'check') { this.checkAt = this.lastT; this.flash.position.set(x, TOP + 1, z); this.flash.color.set('#ff3b2d'); this.flashK = 0.8; }
    if (f.kind === 'promo' || f.kind === 'mate') {
      this.pillarT = this.lastT; this.pillar.position.x = x; this.pillar.position.z = z;
      this.pillarM.color.copy(f.kind === 'mate' ? f.color : new THREE.Color('#ffe6a8')).multiplyScalar(1.2);
      sparks?.emit({ n: 120, x, y: TOP + 0.2, z, jitter: 0.35, spread: 0.6, up: 4.5, life: 1.6, lifeVar: 0.5, size: 0.045, gravity: 1.5, drag: 0.6, color: (f.kind === 'mate' ? f.color.clone() : new THREE.Color('#ffd76a')).multiplyScalar(1.8), spin: 4 });
    }
  }

  update(frame: number[], t: number, wall: number, sparks: ParticlesHandle | null, bus: CrowdBus) {
    if (t < this.lastT - 0.05) { this.fx.length = 0; this.endAt = -99; this.checkAt = -99; this.pillarT = -99; for (const s of this.shock) s.t0 = -99; }
    this.lastT = t;
    for (let i = this.fx.length - 1; i >= 0; i--) if (this.fx[i].at <= t) { this.fire(this.fx[i], sparks); this.fx.splice(i, 1); }
    const ok = chOk(frame);
    if (ok) for (let i = 0; i < 64; i++) this.board[i] = frame[10 + i];
    const B = this.board;
    this.used.fill(0);
    const ev = this.lastMove(t);
    const k = ev ? (t - ev.t) / (Math.abs(Number(ev.piece)) === 2 ? MOVE_DUR * 1.1 : MOVE_DUR) : 1;
    const anim = ev && k >= 0 && k < 1 ? ev : null;
    const from = anim ? Number(anim.from) : -1, to = anim ? Number(anim.to) : -1;
    let rookFrom = -1, rookTo = -1;
    if (anim?.castle) { const r = Math.floor(from / 8) * 8; rookFrom = anim.castle === 'K' ? r + 7 : r; rookTo = anim.castle === 'K' ? r + 5 : r + 3; }
    // mated king topples
    const mated = ev?.mate && ok && chGlobal(frame, CHG.Phase) === 2 ? (Number(ev.piece) > 0 ? -6 : 6) : 0;
    const topple = mated ? Math.min(1, Math.max(0, (t - ev!.t - MOVE_DUR) / 1.1)) : 0;
    for (let sq = 0; sq < 64; sq++) {
      const v = B[sq];
      if (!v || sq === to || sq === from || sq === rookTo || sq === rookFrom) continue;
      if (v === mated) { this.put(v, sqX(sq), TOP, sqZ(sq), 1, ease(topple) * 1.35 * (v > 0 ? -1 : 1), 0); continue; }
      this.put(v, sqX(sq), TOP, sqZ(sq));
    }
    if (anim) {
      const e = ease(Math.min(1, k));
      const piece = Number(anim.piece), promo = Number(anim.promo);
      const knight = Math.abs(piece) === 2;
      const dist = Math.hypot(sqX(to) - sqX(from), sqZ(to) - sqZ(from));
      const lift = (knight ? 0.9 : 0.18 + dist * 0.06) * Math.sin(Math.PI * Math.min(1, k));
      const shown = promo && k > 0.8 ? promo : piece;
      const pop = promo && k > 0.8 ? 1 + 0.35 * Math.sin(((k - 0.8) / 0.2) * Math.PI) : 1;
      this.put(shown, sqX(from) + (sqX(to) - sqX(from)) * e, TOP + lift, sqZ(from) + (sqZ(to) - sqZ(from)) * e, pop, knight ? -0.25 * Math.sin(Math.PI * k) : 0);
      if (rookFrom >= 0) {
        const re = ease(Math.min(1, Math.max(0, (k - 0.25) / 0.75)));
        this.put(Math.sign(piece) * 4, sqX(rookFrom) + (sqX(rookTo) - sqX(rookFrom)) * re, TOP + 0.6 * Math.sin(Math.PI * re), sqZ(rookFrom));
      }
      const cap = Number(anim.captured);
      if (cap) {
        const cs = Number(anim.capSq);
        const dk = Math.max(0, (k - 0.7) / 0.3);
        if (dk < 1) this.put(cap, sqX(cs), TOP + dk * 0.5, sqZ(cs), 1 - dk * 0.95, dk * 0.9, dk * 4);
      }
    }
    for (let i = 0; i < 14; i++) { const b = this.bodies[i]; if (!b) continue; b.count = this.used[i]; this.cores[i].count = this.used[i]; b.instanceMatrix.needsUpdate = true; this.cores[i].instanceMatrix.needsUpdate = true; }
    // highlights: last move
    const lf = ok ? chGlobal(frame, CHG.LastFrom) : -1, lt = ok ? chGlobal(frame, CHG.LastTo) : -1;
    const mover = lt >= 0 ? (B[lt] > 0 ? (this.white) : 1 - this.white) : -1;
    const mc = new THREE.Color(mover >= 0 ? this.accents[mover] : '#ffffff');
    this.hiFrom.visible = lf >= 0; this.hiTo.visible = lt >= 0;
    if (lf >= 0) { this.hiFrom.position.set(sqX(lf), TOP + 0.004, sqZ(lf)); this.hiFrom.scale.setScalar(1.5); this.hiFromM.color.copy(mc).multiplyScalar(0.6); }
    if (lt >= 0) { this.hiTo.position.set(sqX(lt), TOP + 0.004, sqZ(lt)); this.hiTo.scale.setScalar(1.7); this.hiToM.color.copy(mc).multiplyScalar(1.1); }
    // move trail: a fading ribbon from -> to
    const trailK = ev ? (t - ev.t) / 1.6 : 1;
    if (ev && trailK >= 0 && trailK < 1 && Math.abs(Number(ev.piece)) !== 2) {
      const ax = sqX(Number(ev.from)), az = sqZ(Number(ev.from)), bx = sqX(Number(ev.to)), bz = sqZ(Number(ev.to));
      const len = Math.hypot(bx - ax, bz - az);
      this.trail.visible = len > 0.1;
      this.trail.position.set((ax + bx) / 2, TOP + 0.006, (az + bz) / 2);
      this.trail.rotation.set(-Math.PI / 2, 0, -Math.atan2(bz - az, bx - ax));
      this.trail.scale.set(len * Math.min(1, trailK * 4), 0.1, 1);
      this.trailM.color.copy(mc).multiplyScalar(1.4);
      this.trailM.opacity = 0.75 * (1 - trailK);
    } else this.trail.visible = false;
    // check glow on the king square
    const cs = ok ? chGlobal(frame, CHG.CheckSq) : -1;
    this.hiCheck.visible = cs >= 0;
    if (cs >= 0) {
      this.hiCheck.position.set(sqX(cs), TOP + 0.005, sqZ(cs));
      this.hiCheckM.color.set('#ff2a1a').multiplyScalar(1.3);
      this.hiCheckM.opacity = 0.55 + 0.35 * Math.sin(wall * 7);
    }
    // active side rail pulses
    const act = ok ? [0, 1].find((s) => chField(frame, s, CHF.Active) > 0) ?? -1 : -1;
    for (const side of [0, 1]) {
      const slot = side === 0 ? this.white : 1 - this.white;
      const on = act === slot;
      this.rails[side].color.set(this.accents[slot] ?? '#ffffff').multiplyScalar(on ? 2.2 + 0.6 * Math.sin(wall * 4) : 0.8);
    }
    for (let side = 0; side < 2; side++) {
      const slot = side === 0 ? this.white : 1 - this.white;
      this.coreMats[side].color.set(this.accents[slot] ?? '#ffffff').multiplyScalar(act === slot ? 2.4 : 1.6);
    }
    // shocks, pillar, flash
    for (const s of this.shock) {
      const q = (t - s.t0) / s.dur;
      s.m.visible = q >= 0 && q < 1;
      if (s.m.visible) { s.m.scale.setScalar(0.4 + q * s.s); s.mat.opacity = 1 - q; }
    }
    const pq = (t - this.pillarT) / 1.8;
    this.pillar.visible = pq >= 0 && pq < 1;
    if (this.pillar.visible) { this.pillarM.opacity = 0.55 * Math.sin(Math.PI * pq); this.pillar.scale.set(1 + pq * 0.4, 0.3 + pq, 1 + pq * 0.4); }
    this.flashK = Math.max(0, this.flashK - 0.04);
    this.flash.intensity = this.flashK * 18;
    // crowd tension: late game, level material, checks
    if (ok) {
      const ply = chGlobal(frame, CHG.Ply);
      const mw = chField(frame, this.white, CHF.Material), mb = chField(frame, 1 - this.white, CHF.Material);
      const close = 1 - Math.min(1, Math.abs(mw - mb) / 8);
      const late = Math.min(1, ply / 100);
      const check = cs >= 0 ? 0.35 : 0;
      bus.setTension(chGlobal(frame, CHG.Phase) === 2 ? 0 : Math.min(1, 0.15 + late * 0.45 * close + check + (mw + mb < 30 ? 0.15 : 0)));
    }
  }
}

/* ---------------------------------------------------------------- React glue */
interface World { frame: number[]; t: number; active: number; end: number }

function Rig({ source, world, sparks, onEvent, shadows, lite, bus, timeScale, rigOut, venueId }: { venueId: string; source: GameSource; world: World; sparks: React.RefObject<ParticlesHandle>; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; shadows: boolean; lite: boolean; bus: CrowdBus; timeScale: { current: number }; rigOut: { current: BoardRig | null } }) {
  const rig = useMemo(() => new BoardRig(source, shadows, lite, venueId), [source, shadows, lite, venueId]);
  rigOut.current = rig;
  useDisposeLater(() => rig.dispose(), [rig]);
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    world.t = source.t;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    for (const e of source.drainEvents()) { onEvent.current?.(e); rig.onEvent(e, source.t, sparks.current, bus); }
    world.active = chOk(world.frame) ? ([0, 1].find((s) => chField(world.frame, s, CHF.Active) > 0) ?? -1) : -1;
    world.end = rig.endAt;
    rig.update(world.frame, source.t, st.clock.elapsedTime, sparks.current, bus);
  });
  return <primitive object={rig.root} />;
}

function Director({ mode, follow, world, rig }: { mode: string; follow: number | null; world: World; rig: { current: BoardRig | null } }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({ p: new THREE.Vector3(0, 9, 11), l: new THREE.Vector3(0, TOP, 0.4), init: false, f: new THREE.Vector3() });
  useFrame((st, rdt) => {
    // dev only: key art / poster renders pin the camera from the console
    const pin = import.meta.env.DEV ? (window as unknown as { __camPin?: { p: number[]; l: number[]; fov?: number } }).__camPin : undefined;
    if (pin) { camera.position.set(pin.p[0], pin.p[1], pin.p[2]); camera.lookAt(pin.l[0], pin.l[1], pin.l[2]); if (pin.fov && camera.fov !== pin.fov) { camera.fov = pin.fov; camera.updateProjectionMatrix(); } return; }
    if (mode === 'free') return;
    const r = rig.current;
    const dt = Math.min(0.05, rdt);
    const aspect = size.width / Math.max(1, size.height);
    const fit = Math.max(1, 1.5 / aspect);
    const tt = st.clock.elapsedTime;
    const white = r?.white ?? 0;
    const p = new THREE.Vector3(), l = new THREE.Vector3(0, TOP, 0);
    const c = cur.current;
    if (r) c.f.lerp(r.focus, Math.min(1, dt * 1.2));
    if (mode === 'top') { p.set(0, 15.5 * fit, 0.01); l.set(0, TOP, 0); }
    else if (mode === 'broadcast') { p.set(12.5 * fit, 7.2 * Math.min(1.3, fit), 0.6); l.set(0, TOP - 0.4, 0); }
    else if (mode === 'player') {
      const slot = follow ?? (world.active >= 0 ? world.active : white);
      const z = slot === white ? 1 : -1;
      p.set(0, 5.6 * Math.min(1.25, fit), z * 9.2 * fit); l.set(0, TOP, -z * 0.8);
    } else {
      // director: slow sway from White's side, leaning toward the action; push in on checks; orbit at the end
      const ended = world.end > -50 && world.t >= world.end;
      if (ended) {
        const a = tt * 0.12;
        p.set(Math.sin(a) * 11.5 * fit, 7.5, Math.cos(a) * 11.5 * fit);
        l.set(c.f.x * 0.4, TOP, c.f.z * 0.4);
      } else {
        const push = r && world.t - r.checkAt < 2.2 ? 0.86 : 1;
        const a = Math.sin(tt * 0.05) * 0.35;
        const d = 12.2 * fit * push;
        p.set(Math.sin(a) * d * 0.55 + c.f.x * 0.25, 8.6 * Math.min(1.25, fit) * push, Math.cos(a) * d);
        l.set(c.f.x * 0.35, TOP - 0.2, c.f.z * 0.3 + 0.4);
        if (aspect < 0.9) { p.set(0, 15 * Math.max(1, 0.9 / aspect), 6.5); l.set(0, TOP, 0.6); }
      }
      if (white === 1 && !ended) { p.z = -p.z; p.x = -p.x; l.z = -l.z; }
    }
    if (!c.init) { c.p.copy(p); c.l.copy(l); c.init = true; }
    const k = 1 - Math.exp(-dt * 1.8);
    c.p.lerp(p, k); c.l.lerp(l, k);
    camera.position.copy(c.p);
    camera.lookAt(c.l);
  });
  return null;
}

function Lights({ shadows, accents, spotColor }: { shadows: boolean; accents: string[]; spotColor: string }) {
  const spot = useRef<THREE.SpotLight>(null);
  useEffect(() => { if (spot.current) { spot.current.target.position.set(0, TOP, 0); spot.current.target.updateMatrixWorld(); } }, []);
  return (
    <>
      <ambientLight intensity={0.22} color="#a8b8d8" />
      <spotLight ref={spot} position={[1.5, 14, 3]} angle={0.5} penumbra={0.55} intensity={460} decay={2} distance={40} color={spotColor}
        castShadow={shadows} shadow-mapSize-width={1024} shadow-mapSize-height={1024} shadow-bias={-0.0004} shadow-camera-near={6} shadow-camera-far={22} />
      <directionalLight position={[0, 4, 12]} intensity={0.55} color={accents[0] ?? '#7fd3ff'} />
      <directionalLight position={[0, 4, -12]} intensity={0.55} color={accents[1] ?? '#ff632d'} />
      <directionalLight position={[-10, 6, 0]} intensity={0.35} color="#c8d8ff" />
    </>
  );
}

export function ChessStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#05060a' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/chess.jpg" label="Setting the board" />}>
      {(stage) => <ChessCanvas {...props} stage={stage} />}
    </Stage>
  );
}

const seedOf = (s: GameSource) => { const v = Number((s.extra as { seed?: unknown })?.seed); if (Number.isFinite(v)) return v; let h = 7; for (const p of s.participants) for (const ch of String(p.id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };

function ChessCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const shadows = !lite && !initialLow;
  const world = useMemo<World>(() => ({ frame: [], t: 0, active: -1, end: -99 }), []);
  const sparks = useRef<ParticlesHandle>(null);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const rig = useRef<BoardRig | null>(null);
  const bus = useMemo(() => createCrowdBus(), [source]); // eslint-disable-line react-hooks/exhaustive-deps
  const sparkTex = useMemo(() => dotTex(), []);
  const teamColors = useMemo(() => {
    const out: string[] = [];
    source.participants.forEach((p, i) => { out[p.team ?? i] = chessAccent(p.loadout, i); });
    return [out[0] ?? '#7FD3FF', out[1] ?? '#FF632D'];
  }, [source]);
  const venueId = useMemo(() => pickVenue('chess', source.venue, seedOf(source)).id, [source]);
  const white = whiteSlot(source);
  const accents = [chessAccent(source.participants[white]?.loadout, white), chessAccent(source.participants[1 - white]?.loadout, 1 - white)];
  const formers = useMemo(() => [
    { intensity: 2.6, color: '#ffffff', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [8, 8, 1] as [number, number, number] },
    { intensity: 1.2, color: accents[0], position: [0, 3, 12] as [number, number, number], scale: [16, 3, 1] as [number, number, number] },
    { intensity: 1.2, color: accents[1], position: [0, 3, -12] as [number, number, number], rotation: [0, Math.PI, 0] as [number, number, number], scale: [16, 3, 1] as [number, number, number] },
    { intensity: 0.8, color: '#9fb4ff', position: [-12, 2, 0] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [16, 2, 1] as [number, number, number] },
  ], [accents[0], accents[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Canvas
      shadows={shadows}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [0, 9, 11], fov: 40, near: 0.1, far: 400 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <DeferredEnv k="chess"><FormerSet bg="#05060a" formers={formers} /></DeferredEnv>
      </Suspense>
      <Lights shadows={shadows} accents={accents} spotColor={lookOf(venueId).spot} />
      <Rig venueId={venueId} source={source} world={world} sparks={sparks} onEvent={onEventRef} shadows={shadows} lite={lite || low} bus={bus} timeScale={timeScale} rigOut={rig} />
      <Particles ref={sparks} max={low ? 700 : 1800} map={sparkTex} additive hot={0.6} floor={TOP} timeScale={timeScale} />
      {/* SHARED STADIUM: board footprint ~15 x 15 (hex dais) in the centre of the hall */}
      <Stadium bus={bus} game="chess" venue={source.venue} seed={seedOf(source)} layout="hall" bounds={{ w: 16, d: 16 }} teamColors={teamColors} muted={muted} lite={lite || low} />
      <Director mode={camera} follow={follow} world={world} rig={rig} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, TOP, 0]} minDistance={4} maxDistance={30} maxPolarAngle={1.45} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.7, luminanceThreshold: 0.85, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.3, darkness: 0.65 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default ChessStage;
