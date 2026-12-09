/**
 * ProxPlay Stackdown 3D stage: an obsidian card table under a spotlight. Card faces come from one canvas atlas
 * (cardArt.ts, painted once); every card is a pair of planes whose geometry UVs point into that atlas, so the
 * whole table shares a single texture upload. Hands are driven by server frames (counts only during live), card
 * flights by server events. Replays can reveal hands face up ("Director view", extra.hands).
 */
import { Stadium, createCrowdBus, matchSeed, type CrowdBus } from '../common/stadium';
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
import { cleanName } from '../common/hudkit';
import { BACK_STYLES, CH, COLS, CW, ROWS, SD_HEX, backFace, buildAtlas, cellUV, faceOfIndex } from './cardArt';
import { SDF, SDG, SD_STRIDE, accentOf, backOf, getDirector, handsAt, sdField, sdGlobal, seatsOf } from './frames';

export { STACKDOWN_CAMERAS } from '../cameras';

const W = 0.62, H = 0.93;
const DECK = new THREE.Vector3(-1.12, 0, 0.12);
const PILE = new THREE.Vector3(0.62, 0, 0.05);
const PILE_S = 1.8; // discard cards are the hero of the table
const DECK_S = 1.3;
const RING_R = 1.2;
const MAX_FAN = 18;
const N_FLY = 56;
const TABLE_R = 4.7;
const CLUB_BOUNDS = { w: (TABLE_R + 2.2) * 2, d: (TABLE_R + 2.2) * 2 };
const handScale = (n: number) => (n <= 2 ? 1.3 : n <= 4 ? 1.12 : 0.95);

/* ---------------------------------------------------------------- shared GPU resources */
interface Kit {
  tex: THREE.CanvasTexture;
  geo: THREE.PlaneGeometry[]; // per atlas cell
  faceMat: THREE.MeshStandardMaterial;
  neutralBack: THREE.MeshStandardMaterial;
  dispose(): void;
}
function makeKit(atlas: HTMLCanvasElement): Kit {
  const tex = new THREE.CanvasTexture(atlas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const geo: THREE.PlaneGeometry[] = [];
  for (let cell = 0; cell < COLS * ROWS; cell++) {
    const g = new THREE.PlaneGeometry(W, H);
    const { ox, oy, rx, ry } = cellUV(cell);
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, ox + uv.getX(i) * rx, oy + uv.getY(i) * ry);
    geo.push(g);
  }
  const faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.42, metalness: 0.08, alphaTest: 0.5, side: THREE.FrontSide });
  const neutralBack = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4, metalness: 0.15, alphaTest: 0.5, color: '#C9D2E0' });
  return { tex, geo, faceMat, neutralBack, dispose() { tex.dispose(); geo.forEach((g) => g.dispose()); faceMat.dispose(); neutralBack.dispose(); } };
}
void CW; void CH;

class Card {
  g = new THREE.Group();
  front: THREE.Mesh;
  back: THREE.Mesh;
  constructor(private kit: Kit) {
    this.front = new THREE.Mesh(kit.geo[0], kit.faceMat);
    this.back = new THREE.Mesh(kit.geo[backFace('obsidian')], kit.neutralBack);
    this.back.rotation.y = Math.PI;
    this.g.add(this.front, this.back);
    this.g.rotation.order = 'YXZ';
    this.g.visible = false;
  }
  face(cell: number) { this.front.geometry = this.kit.geo[cell]; }
  backWith(cell: number, mat: THREE.Material) { this.back.geometry = this.kit.geo[cell]; this.back.material = mat; }
  shadow(on: boolean) { this.front.castShadow = on; this.back.castShadow = on; }
}

/* ---------------------------------------------------------------- seat geometry */
interface SeatPose { x: number; z: number; yaw: number }
function seatAngle(k: number, n: number) { return Math.PI / 2 + (k * Math.PI * 2) / n; }
function handRadius(n: number) { return n <= 2 ? 3.05 : n <= 4 ? 3.25 : 3.4; }
/** face-down hand: a real fan pivoting behind the seat, card tops pointing at the table centre */
function handPose(k: number, n: number, i: number, count: number, out: SeatPose) {
  const th = seatAngle(k, n), R = handRadius(n);
  const piv = n <= 2 ? 2.6 : 2.2;
  const maxA = n <= 2 ? 0.95 : n <= 4 ? 0.8 : 0.6;
  const step = count > 1 ? Math.min(n <= 2 ? 0.13 : 0.12, maxA / (count - 1)) : 0;
  const a = (i - (count - 1) / 2) * step;
  const yaw0 = Math.PI / 2 - th;
  const px = Math.cos(th) * (R + piv), pz = Math.sin(th) * (R + piv);
  out.yaw = yaw0 + a;
  out.x = px - Math.sin(out.yaw) * piv;
  out.z = pz - Math.cos(out.yaw) * piv;
  return out;
}
/** director view: cards upright to the camera, overlapped so every corner index reads (rows top/bottom, columns sides) */
function revealPose(k: number, n: number, i: number, count: number, hs: number, out: SeatPose) {
  const th = seatAngle(k, n), R = handRadius(n);
  const cx = Math.cos(th) * R, cz = Math.sin(th) * R;
  const column = Math.abs(Math.cos(th)) > 0.7;
  const span = column ? 2.1 : n <= 2 ? 4.0 : 2.5;
  const step = count > 1 ? Math.min((column ? 0.34 : 0.4) * hs, span / (count - 1)) : 0;
  const off = (i - (count - 1) / 2) * step;
  out.yaw = 0;
  if (column) { out.x = cx + Math.sign(Math.cos(th)) * 0.15; out.z = cz + off; }
  else { out.x = cx + off; out.z = cz; }
  return out;
}
const hash = (i: number) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

/* ---------------------------------------------------------------- textures made once */
function feltTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(512, 470, 30, 512, 512, 520);
  gr.addColorStop(0, '#1E2433'); gr.addColorStop(0.45, '#131823'); gr.addColorStop(0.8, '#0A0D14'); gr.addColorStop(1, '#06070B');
  g.fillStyle = gr; g.fillRect(0, 0, 1024, 1024);
  // fine woven grain (one pass, ~10 ms)
  const img = g.getImageData(0, 0, 1024, 1024), d = img.data;
  let seed = 1234567;
  for (let i = 0; i < d.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const nz = ((seed >> 16) & 15) - 7 + (((i >> 2) & 1) ^ ((i >> 12) & 1) ? 2 : -2);
    d[i] += nz; d[i + 1] += nz; d[i + 2] += nz * 1.2;
  }
  g.putImageData(img, 0, 0);
  // inner play line + gold pinstripes
  g.strokeStyle = 'rgba(200,208,220,0.06)'; g.lineWidth = 2;
  g.beginPath(); g.arc(512, 512, 300, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(217,173,89,0.32)'; g.lineWidth = 3;
  g.beginPath(); g.arc(512, 512, 496, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(217,173,89,0.14)'; g.lineWidth = 1.5;
  g.beginPath(); g.arc(512, 512, 482, 0, Math.PI * 2); g.stroke();
  // clean wordmark on the far side, upright from the camera
  g.fillStyle = 'rgba(217,190,130,0.16)';
  g.font = '800 30px "Big Shoulders Display", "Arial Black", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '10px';
  g.fillText('PROXPLAY', 512, 512 - 288);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  // subtle emblem watermark under the pile, painted in once it decodes
  const em = new Image();
  em.onload = () => {
    g.save(); g.globalAlpha = 0.07; g.globalCompositeOperation = 'screen';
    const s = 560; g.drawImage(em, 512 - s / 2, 512 - s / 2, s, s);
    g.restore(); t.needsUpdate = true;
  };
  em.src = '/brand/proxplay-mascot-640.webp';
  return t;
}
function glowTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  gr.addColorStop(0, 'rgba(255,255,255,0.75)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.28)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}
function arrowTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.translate(256, 256);
  g.strokeStyle = '#ffffff'; g.fillStyle = '#ffffff'; g.lineCap = 'round';
  const R = 222;
  for (let k = 0; k < 3; k++) {
    const a0 = (k * Math.PI * 2) / 3 + 0.18, a1 = a0 + Math.PI * 2 / 3 - 0.55;
    const grd = g.createLinearGradient(Math.cos(a0) * R, Math.sin(a0) * R, Math.cos(a1) * R, Math.sin(a1) * R);
    grd.addColorStop(0, 'rgba(255,255,255,0)'); grd.addColorStop(1, 'rgba(255,255,255,0.95)');
    g.strokeStyle = grd; g.lineWidth = 14;
    g.beginPath(); g.arc(0, 0, R, a0, a1); g.stroke();
    // arrow head pointing clockwise (canvas y down)
    const x = Math.cos(a1) * R, y = Math.sin(a1) * R, tx = -Math.sin(a1), ty = Math.cos(a1);
    g.beginPath();
    g.moveTo(x + tx * 34, y + ty * 34);
    g.lineTo(x - Math.cos(a1) * 22, y - Math.sin(a1) * 22);
    g.lineTo(x + Math.cos(a1) * 22, y + Math.sin(a1) * 22);
    g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  return t;
}

/* ---------------------------------------------------------------- name plates */
class Plate {
  canvas = document.createElement('canvas');
  tex: THREE.CanvasTexture;
  sprite: THREE.Sprite;
  private key = '';
  static PW = 640; static PH = 176;
  constructor(private name: string, private owner: string, private accent: string, scale: number) {
    this.canvas.width = Plate.PW; this.canvas.height = Plate.PH;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }));
    this.sprite.scale.set(2.4 * scale, 2.4 * scale * (Plate.PH / Plate.PW), 1);
    this.sprite.renderOrder = 20;
  }
  /** prog: remaining turn fraction (0..1) for the countdown ring, or -1 when unknown */
  draw(count: number, called: boolean, active: boolean, place: number, prog: number) {
    const q = prog < 0 ? -1 : Math.round(prog * 48);
    const key = `${count}|${called}|${active}|${place}|${active ? q : 0}`;
    if (key === this.key) return;
    this.key = key;
    const g = this.canvas.getContext('2d')!;
    const PW = Plate.PW, PH = Plate.PH, ac = this.accent;
    const hot = active || place === 1;
    g.clearRect(0, 0, PW, PH);
    g.save();
    // body: chamfered plate
    const x0 = 22, y0 = 26, x1 = PW - 22, y1 = PH - 22, cut = 18;
    const body = () => { g.beginPath(); g.moveTo(x0 + cut, y0); g.lineTo(x1, y0); g.lineTo(x1, y1 - cut); g.lineTo(x1 - cut, y1); g.lineTo(x0, y1); g.lineTo(x0, y0 + cut); g.closePath(); };
    if (hot) { g.shadowColor = place === 1 ? '#E8B931' : ac; g.shadowBlur = 26; }
    body();
    const bg = g.createLinearGradient(0, y0, 0, y1);
    bg.addColorStop(0, hot ? '#1A2030' : '#121620'); bg.addColorStop(1, '#07090E');
    g.fillStyle = bg; g.fill();
    g.shadowBlur = 0;
    g.lineWidth = hot ? 4 : 2;
    g.strokeStyle = place === 1 ? '#E8B931' : hot ? ac : 'rgba(217,173,89,0.35)'; g.stroke();
    // accent spine + top sheen
    g.save(); body(); g.clip();
    g.fillStyle = ac; g.fillRect(x0, y0, 10, y1 - y0);
    const sh = g.createLinearGradient(0, y0, 0, y0 + 40); sh.addColorStop(0, 'rgba(255,255,255,0.08)'); sh.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = sh; g.fillRect(x0, y0, x1 - x0, 40);
    g.restore();
    // text
    g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillStyle = '#F5F7FA'; g.font = '800 46px "Big Shoulders Display", Inter, Arial, sans-serif';
    let nm = cleanName(this.name).toUpperCase();
    while (g.measureText(nm).width > 380 && nm.length > 3) nm = nm.slice(0, -1);
    g.fillText(nm, 50, 66);
    g.font = '500 21px Inter, Arial, sans-serif'; g.fillStyle = '#8A93A3';
    let ow = cleanName(this.owner || '');
    while (ow && g.measureText(ow).width > 250 && ow.length > 3) ow = ow.slice(0, -1);
    const status = place === 1 ? 'WINNER' : called ? 'LAST CARD' : active ? 'TO PLAY' : place > 1 ? `PLACE ${place}` : 'WAITING';
    g.font = '800 19px Inter, Arial, sans-serif'; g.fillStyle = place === 1 || called ? '#E8B931' : active ? ac : '#6B7383';
    (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '3px';
    g.fillText(status, 50, 112);
    const sw = g.measureText(status).width;
    (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px';
    if (ow) { g.font = '500 20px Inter, Arial, sans-serif'; g.fillStyle = '#8A93A3'; g.fillText(`·  ${ow}`, 50 + sw + 12, 112); }
    // count medallion with countdown ring
    const cx = PW - 92, cy = PH / 2 + 2, r = 50;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2);
    const mg = g.createRadialGradient(cx, cy - 16, 6, cx, cy, r);
    mg.addColorStop(0, hot ? ac : '#2A3140'); mg.addColorStop(1, hot ? '#0B0E15' : '#0D1017');
    g.fillStyle = mg; g.fill();
    g.lineWidth = 5; g.strokeStyle = 'rgba(200,208,220,0.18)'; g.stroke();
    if (active) {
      g.lineCap = 'round'; g.lineWidth = 7; g.strokeStyle = prog >= 0 && prog < 0.3 ? '#FF3B2D' : '#E8B931';
      g.shadowColor = g.strokeStyle; g.shadowBlur = 12;
      g.beginPath(); g.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (prog < 0 ? 1 : Math.max(0.001, prog))); g.stroke();
      g.shadowBlur = 0;
    }
    g.fillStyle = count <= 1 && place !== 1 ? '#FFD76A' : '#FFFFFF'; g.textAlign = 'center';
    g.font = `900 ${count >= 10 ? 48 : 58}px "Arial Black", Arial, sans-serif`;
    g.fillText(String(count), cx, cy + 3);
    g.restore();
    this.tex.needsUpdate = true;
  }
  dispose() { this.tex.dispose(); (this.sprite.material as THREE.Material).dispose(); }
}

/* ---------------------------------------------------------------- the table rig (imperative, driven per frame) */
interface Flight {
  card: Card; delay: number; dur: number; age: number;
  fx: number; fz: number; fy: number; fyaw: number; frx: number;
  tx: number; tz: number; ty: number; tyaw: number; trx: number;
  arc: number; toSlot: number; toPile: number; // toPile = card index landing on the pile or -1
  fs: number; ts: number; // scale from / to
}

/** small label sprite (draw pile count) */
class Label {
  canvas = document.createElement('canvas');
  tex: THREE.CanvasTexture;
  sprite: THREE.Sprite;
  private v = -1;
  constructor() {
    this.canvas.width = 256; this.canvas.height = 96;
    this.tex = new THREE.CanvasTexture(this.canvas); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, toneMapped: false }));
    this.sprite.scale.set(0.95, 0.356, 1); this.sprite.renderOrder = 18;
  }
  set(n: number) {
    if (n === this.v) return; this.v = n;
    const g = this.canvas.getContext('2d')!;
    g.clearRect(0, 0, 256, 96);
    g.beginPath(); g.moveTo(20, 10); g.lineTo(236, 10); g.lineTo(236, 72); g.lineTo(222, 86); g.lineTo(20, 86); g.closePath();
    g.fillStyle = 'rgba(7,9,14,0.88)'; g.fill(); g.lineWidth = 2; g.strokeStyle = 'rgba(217,173,89,0.55)'; g.stroke();
    g.textBaseline = 'middle'; g.textAlign = 'left';
    g.font = '700 20px Inter, Arial, sans-serif'; g.fillStyle = '#8A93A3';
    (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '3px';
    g.fillText('DRAW', 38, 49);
    (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '0px';
    g.font = '900 44px "Arial Black", Arial, sans-serif'; g.fillStyle = '#F5F7FA'; g.textAlign = 'right';
    g.fillText(String(n), 220, 50);
    this.tex.needsUpdate = true;
  }
  dispose() { this.tex.dispose(); (this.sprite.material as THREE.Material).dispose(); }
}

class TableRig {
  root = new THREE.Group();
  hands: Card[][] = [];
  pile: Card[] = [];
  fly: Card[] = [];
  flights: Flight[] = [];
  deckBox: THREE.Mesh;
  deckTop: Card;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  ringLight: THREE.PointLight;
  halo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  arrowSpin = new THREE.Group();
  arrow: THREE.Mesh;
  arrowMat: THREE.MeshBasicMaterial;
  seatGlow: THREE.Mesh[] = [];
  plates: Plate[] = [];
  deckLabel = new Label();
  readonly hs: number;
  turnSlot = -1;
  turnT0 = 0;
  backMats: THREE.MeshStandardMaterial[] = [];
  backCells: number[] = [];
  pileCards: number[] = [];
  ringColor = new THREE.Color('#8A93A3');
  ringPulse = 0;
  arrowBoost = 0;
  flash: number[] = [];
  flashColor: THREE.Color[] = [];
  lastT = -1;
  private tmp: SeatPose = { x: 0, z: 0, yaw: 0 };
  private glowMap = glowTex();
  private glowGeo = new THREE.PlaneGeometry(1, 1);
  private disposables: { dispose(): void }[] = [];
  readonly n: number;
  readonly seatOfSlot: number[];

  constructor(private kit: Kit, private source: GameSource, shadows: boolean) {
    const parts = source.participants;
    this.n = parts.length;
    const seats = seatsOf(source);
    this.disposables.push(this.glowMap, this.glowGeo);
    this.seatOfSlot = parts.map((_, s) => Math.max(0, seats.indexOf(s)));
    this.hs = handScale(this.n);
    // table
    const top = new THREE.Mesh(new THREE.CylinderGeometry(TABLE_R, TABLE_R - 0.15, 0.36, 96, 1), new THREE.MeshStandardMaterial({ color: '#0B0D13', roughness: 0.22, metalness: 0.7 }));
    top.position.y = -0.18; top.receiveShadow = shadows;
    const felt = feltTex();
    const cloth = new THREE.Mesh(new THREE.CircleGeometry(TABLE_R - 0.32, 96), new THREE.MeshStandardMaterial({ map: felt, roughness: 0.88, metalness: 0.05 }));
    cloth.rotation.x = -Math.PI / 2; cloth.position.y = 0.002; cloth.receiveShadow = shadows;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(TABLE_R - 0.24, 0.06, 12, 160), new THREE.MeshStandardMaterial({ color: '#D9AD59', emissive: '#8A6420', emissiveIntensity: 0.55, roughness: 0.26, metalness: 1 }));
    rim.rotation.x = Math.PI / 2; rim.position.y = 0.01;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.6, 3, 32), new THREE.MeshStandardMaterial({ color: '#07080B', roughness: 0.5, metalness: 0.4 }));
    base.position.y = -1.85;
    const floor = new THREE.Mesh(new THREE.CircleGeometry(30, 48), new THREE.MeshStandardMaterial({ color: '#050609', roughness: 0.85 }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -3.3; floor.receiveShadow = shadows;
    this.root.add(top, cloth, rim, base, floor);
    this.disposables.push(felt, top.geometry, top.material as THREE.Material, cloth.geometry, cloth.material as THREE.Material, rim.geometry, rim.material as THREE.Material, base.geometry, base.material as THREE.Material, floor.geometry, floor.material as THREE.Material);
    // colour ring around the pile + light
    this.ringMat = new THREE.MeshBasicMaterial({ color: '#8A93A3', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(RING_R - 0.05, RING_R + 0.05, 128), this.ringMat);
    this.ring.rotation.x = -Math.PI / 2; this.ring.position.set(PILE.x, 0.006, PILE.z);
    this.ringLight = new THREE.PointLight('#8A93A3', 3, 3.2, 2);
    this.ringLight.position.set(PILE.x, 0.6, PILE.z);
    const gt = glowTex();
    this.haloMat = new THREE.MeshBasicMaterial({ map: gt, color: '#8A93A3', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.haloMat);
    this.halo.rotation.x = -Math.PI / 2; this.halo.position.set(PILE.x, 0.005, PILE.z); this.halo.scale.setScalar(RING_R * 3.2);
    this.root.add(this.ring, this.ringLight, this.halo);
    this.disposables.push(this.ring.geometry, this.ringMat, gt, this.halo.geometry, this.haloMat);
    // direction arrows
    const at = arrowTex();
    this.arrowMat = new THREE.MeshBasicMaterial({ map: at, transparent: true, opacity: 0.35, depthWrite: false, color: '#C8D0DC', toneMapped: false });
    this.arrow = new THREE.Mesh(new THREE.RingGeometry(1.98, 2.28, 128, 1), this.arrowMat);
    this.arrow.rotation.x = -Math.PI / 2; this.arrow.position.y = 0.004;
    this.arrowSpin.add(this.arrow);
    this.arrowSpin.position.set(-0.25, 0, PILE.z);
    this.root.add(this.arrowSpin);
    this.disposables.push(at, this.arrow.geometry, this.arrowMat);
    // deck
    const side = new THREE.MeshStandardMaterial({ color: '#D7DCE4', roughness: 0.8 });
    this.deckBox = new THREE.Mesh(new THREE.BoxGeometry(W * 0.97, 1, H * 0.97), [side, side, side, side, side, side]);
    this.deckBox.castShadow = shadows; this.deckBox.position.copy(DECK);
    this.deckBox.scale.set(DECK_S, 1, DECK_S);
    this.deckLabel.sprite.position.set(DECK.x, 0.32, DECK.z + H * DECK_S * 0.5 + 0.32);
    this.root.add(this.deckLabel.sprite);
    this.disposables.push(this.deckLabel);
    this.root.add(this.deckBox);
    this.disposables.push(this.deckBox.geometry, side);
    this.deckTop = new Card(kit);
    this.deckTop.g.visible = true;
    this.deckTop.g.rotation.set(Math.PI / 2, 0, 0);
    this.deckTop.g.scale.setScalar(DECK_S);
    this.root.add(this.deckTop.g);
    // seats
    parts.forEach((p, slot) => {
      const accent = accentOf(p.loadout, slot);
      const c = new THREE.Color(accent).lerp(new THREE.Color('#ffffff'), 0.35);
      const m = new THREE.MeshStandardMaterial({ map: kit.tex, roughness: 0.4, metalness: 0.15, alphaTest: 0.5, color: c });
      this.backMats.push(m); this.disposables.push(m);
      this.backCells.push(backFace(BACK_STYLES.includes(backOf(p.loadout) as never) ? backOf(p.loadout) : 'obsidian'));
      const k = this.seatOfSlot[slot], th = seatAngle(k, this.n);
      const cards: Card[] = [];
      for (let i = 0; i < MAX_FAN; i++) { const cd = new Card(kit); cd.backWith(this.backCells[slot], m); this.root.add(cd.g); cards.push(cd); }
      this.hands.push(cards);
      for (const cd of cards) cd.g.scale.setScalar(this.hs);
      const gm = new THREE.MeshBasicMaterial({ map: this.glowMap, color: accent, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      const glow = new THREE.Mesh(this.glowGeo, gm);
      glow.rotation.x = -Math.PI / 2;
      const gr = handRadius(this.n) + 0.25;
      glow.position.set(Math.cos(th) * gr, 0.004, Math.sin(th) * gr);
      glow.scale.setScalar(this.n <= 2 ? 4.4 : this.n <= 4 ? 3.6 : 2.8);
      this.seatGlow.push(glow); this.root.add(glow);
      this.disposables.push(gm);
      const plate = new Plate(p.name, (p as { ownerName?: string }).ownerName ?? '', accent, this.n <= 2 ? 1.15 : this.n <= 4 ? 1 : 0.85);
      const side = Math.abs(Math.cos(th)) > 0.7;
      // plates sit on the rim; side seats float just above their fan so they never cover the cards
      const far = Math.sin(th) < -0.7, hr = handRadius(this.n);
      if (side) plate.sprite.position.set(Math.cos(th) * (hr - 0.35), 0.6, Math.sin(th) * TABLE_R + 2.05);
      else if (far) plate.sprite.position.set(Math.cos(th) * hr + (this.n <= 2 ? 3.35 : 2.95), 0.4, Math.sin(th) * hr + 0.15);
      else plate.sprite.position.set(Math.cos(th) * (TABLE_R + 0.05), 0.35, Math.sin(th) * (TABLE_R + 0.05));
      this.plates.push(plate); this.root.add(plate.sprite);
      this.disposables.push(plate);
      this.flash.push(0); this.flashColor.push(new THREE.Color(accent));
    });
    for (let i = 0; i < 8; i++) { const cd = new Card(kit); cd.shadow(shadows); cd.g.scale.setScalar(PILE_S); this.pile.push(cd); this.root.add(cd.g); }
    for (let i = 0; i < N_FLY; i++) { const cd = new Card(kit); cd.shadow(shadows); this.fly.push(cd); this.root.add(cd.g); }
  }

  dispose() { this.disposables.forEach((d) => d.dispose()); }

  seatCentre(slot: number, out: SeatPose) {
    return handPose(this.seatOfSlot[slot] ?? 0, this.n, 0, 1, out);
  }

  private freeCard(): Card | null {
    for (const c of this.fly) if (!this.flights.some((f) => f.card === c)) return c;
    return null;
  }

  launch(o: { fromSlot?: number; toSlot?: number; toPile?: number; fromPile?: boolean; toDeck?: boolean; cell: number; faceUp0: boolean; faceUp1: boolean; delay: number; dur: number; back?: number }) {
    const card = this.freeCard();
    if (!card) return;
    const p = this.tmp;
    let fx = DECK.x, fz = DECK.z, fyaw = 0, fy = 0.12, fs = DECK_S;
    if (o.fromSlot != null) { this.seatCentre(o.fromSlot, p); fx = p.x; fz = p.z; fyaw = p.yaw; fy = 0.05; fs = this.hs; }
    if (o.fromPile) { fx = PILE.x; fz = PILE.z; fy = 0.05; fs = PILE_S; }
    let tx = PILE.x, tz = PILE.z, tyaw = 0, ty = 0.03, ts = PILE_S;
    if (o.toSlot != null) { this.seatCentre(o.toSlot, p); tx = p.x + (hash(o.delay * 31) - 0.5) * 0.6; tz = p.z + (hash(o.delay * 17) - 0.5) * 0.3; tyaw = p.yaw; ty = 0.05; ts = this.hs; }
    else if (o.toDeck) { tx = DECK.x; tz = DECK.z; ty = 0.2; ts = DECK_S; }
    else if (o.toPile != null) { tyaw = 0; ty = 0.03 + 0.004 * Math.min(7, this.pileCards.length); }
    card.face(o.cell);
    const bs = o.back ?? -1;
    if (bs >= 0) card.backWith(this.backCells[bs], this.backMats[bs]); else card.backWith(backFace('obsidian'), this.kit.neutralBack);
    card.g.visible = false;
    this.flights.push({
      card, delay: o.delay, dur: o.dur, age: 0, fx, fz, fy, fyaw, frx: o.faceUp0 ? -Math.PI / 2 : Math.PI / 2,
      tx, tz, ty, tyaw, trx: o.faceUp1 ? -Math.PI / 2 : Math.PI / 2, arc: 0.45 + Math.hypot(tx - fx, tz - fz) * (o.toPile != null ? 0.32 : 0.14),
      toSlot: o.toSlot ?? -1, toPile: o.toPile ?? -1, fs, ts,
    });
  }

  inbound(slot: number) { let k = 0; for (const f of this.flights) if (f.toSlot === slot) k++; return k; }

  onEvent(e: GameEvent, director: boolean, sparks: ParticlesHandle | null) {
    const n = this.n;
    const v = new THREE.Vector3();
    if (e.type === 'deal') {
      const hand = Number(e.hand ?? 7);
      let d = 0;
      for (let r = 0; r < hand; r++) for (let k = 0; k < n; k++) {
        const slot = seatsOf(this.source)[k];
        this.launch({ toSlot: slot, cell: 0, faceUp0: false, faceUp1: false, delay: d, dur: 0.32, back: slot });
        d += Math.min(0.04, 1.4 / (hand * n));
      }
    } else if (e.type === 'starter' || e.type === 'play') {
      const idx = Number(e.index);
      const from = e.type === 'play' ? Number(e.player) : undefined;
      this.launch({ fromSlot: from, toPile: idx, cell: faceOfIndex(idx), faceUp0: director && from != null, faceUp1: true, delay: 0, dur: from != null ? 0.5 : 0.55, back: from });
    } else if (e.type === 'draw') {
      const slot = Number(e.player), cnt = Math.min(12, Number(e.n ?? 1));
      for (let i = 0; i < cnt; i++) this.launch({ toSlot: slot, cell: 0, faceUp0: false, faceUp1: false, delay: i * 0.09, dur: 0.36, back: slot });
      if (e.reason !== 'no_play') { this.flash[slot] = 1; this.flashColor[slot].set('#FF3B2D'); }
    } else if (e.type === 'reverse') {
      this.arrowBoost = 1;
    } else if (e.type === 'skip') {
      const s = Number(e.player); this.flash[s] = 1; this.flashColor[s].set('#C8D0DC');
    } else if (e.type === 'wild') {
      this.ringPulse = 1;
      const col = SD_HEX[['blue', 'orange', 'green', 'gold'].indexOf(String(e.color))] ?? '#ffffff';
      sparks?.emit({ n: 90, x: PILE.x, y: 0.15, z: PILE.z, jitter: 0.6, spread: 1.6, up: 1.5, life: 0.8, size: 0.05, gravity: 3, drag: 1.2, color: new THREE.Color(col).multiplyScalar(1.6) });
    } else if (e.type === 'last_call') {
      const s = Number(e.player); this.flash[s] = 1; this.flashColor[s].set('#E8B931');
      this.seatCentre(s, this.tmp);
      sparks?.emit({ n: 60, x: this.tmp.x, y: 0.2, z: this.tmp.z, jitter: 0.5, spread: 1.2, up: 1.6, life: 0.7, size: 0.045, gravity: 3, color: new THREE.Color('#ffd76a').multiplyScalar(1.6) });
    } else if (e.type === 'caught') {
      const s = Number(e.player); this.flash[s] = 1; this.flashColor[s].set('#FF3B2D');
    } else if (e.type === 'challenge') {
      const s = Number(e.result === 'guilty' ? e.target : e.player); this.flash[s] = 1; this.flashColor[s].set('#FF3B2D');
    } else if (e.type === 'reshuffle') {
      for (let i = 0; i < 6; i++) this.launch({ fromPile: true, toDeck: true, cell: 0, faceUp0: true, faceUp1: false, delay: i * 0.05, dur: 0.4 });
    } else if (e.type === 'win') {
      const s = Number(e.player);
      this.seatCentre(s, this.tmp);
      for (let k = 0; k < 4; k++) {
        sparks?.emit({ n: 110, x: this.tmp.x * 0.6, y: 0.4, z: this.tmp.z * 0.6, jitter: 0.8, spread: 2.4, up: 4.5, life: 2.2, lifeVar: 0.6, size: 0.06, gravity: 4.5, drag: 0.7, color: new THREE.Color(SD_HEX[k]).multiplyScalar(1.5), spin: 6 });
        sparks?.emit({ n: 70, x: PILE.x, y: 0.3, z: PILE.z, jitter: 0.4, spread: 2, up: 5, life: 2, size: 0.05, gravity: 4.5, drag: 0.7, color: new THREE.Color(SD_HEX[k]).multiplyScalar(1.5) });
      }
      this.flash[s] = 1; this.flashColor[s].set('#E8B931');
      void v;
    }
  }

  /** rebuild settled pile from history (seek / late join) */
  private syncPile(top: number) {
    const evs = this.source.eventsUntilNow();
    const list: number[] = [];
    for (let i = evs.length - 1; i >= 0 && list.length < 7; i--) {
      const e = evs[i];
      if (e.type === 'play' || e.type === 'starter') list.unshift(Number(e.index));
      if (e.type === 'reshuffle') break;
    }
    if (!list.length || list[list.length - 1] !== top) { list.length = 0; if (top >= 0) list.push(top); }
    this.pileCards = list;
  }

  update(dt: number, frame: number[], t: number, director: boolean, wall: number) {
    const n = this.n;
    if (t < this.lastT - 0.05) { for (const f of this.flights) f.card.g.visible = false; this.flights.length = 0; this.pileCards = []; }
    this.lastT = t;
    const ok = frame.length >= n * SD_STRIDE + 7;
    const top = ok ? sdGlobal(frame, n, SDG.TopCard) : -1;
    const pileBusy = this.flights.some((f) => f.toPile >= 0);
    if (!pileBusy && (this.pileCards[this.pileCards.length - 1] ?? -1) !== top) this.syncPile(top);
    // flights
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const f = this.flights[i];
      f.age += dt;
      const k = (f.age - f.delay) / f.dur;
      const c = f.card.g;
      if (k < 0) { c.visible = false; continue; }
      if (k >= 1) {
        c.visible = false;
        if (f.toPile >= 0) { this.pileCards.push(f.toPile); if (this.pileCards.length > 7) this.pileCards.shift(); }
        this.flights.splice(i, 1);
        continue;
      }
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      c.visible = true;
      c.position.set(f.fx + (f.tx - f.fx) * e, f.fy + (f.ty - f.fy) * e + Math.sin(Math.PI * k) * f.arc, f.fz + (f.tz - f.fz) * e);
      let dy = f.tyaw - f.fyaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      c.rotation.set(f.frx + (f.trx - f.frx) * e, f.fyaw + dy * e, Math.sin(Math.PI * k) * 0.25);
      c.scale.setScalar(f.fs + (f.ts - f.fs) * e);
    }
    // pile
    for (let i = 0; i < this.pile.length; i++) {
      const cd = this.pile[i];
      const idx = this.pileCards[this.pileCards.length - this.pile.length + i];
      if (idx == null) { cd.g.visible = false; continue; }
      const depth = this.pile.length - 1 - i - Math.max(0, this.pile.length - this.pileCards.length);
      cd.g.visible = true;
      cd.face(faceOfIndex(idx));
      const topCard = depth === 0;
      cd.g.position.set(PILE.x + (topCard ? 0 : (hash(idx * 3.1) - 0.5) * 0.22), 0.012 + 0.004 * (this.pile.length - depth), PILE.z + (topCard ? 0 : (hash(idx * 7.3) - 0.5) * 0.18));
      cd.g.rotation.set(-Math.PI / 2, topCard ? 0 : (hash(idx + 0.5) - 0.5) * 0.9, 0);
    }
    // deck height
    const pileN = ok ? sdGlobal(frame, n, SDG.DrawPile) : 60;
    const hgt = Math.max(0.004, pileN * 0.0038);
    this.deckBox.scale.y = hgt; this.deckBox.position.y = hgt / 2;
    this.deckBox.visible = pileN > 0;
    this.deckTop.g.visible = pileN > 0;
    this.deckTop.g.position.set(DECK.x, hgt + 0.002, DECK.z);
    this.deckLabel.set(pileN);
    // colour ring
    const ci = ok ? sdGlobal(frame, n, SDG.Color) : -1;
    const target = ci >= 0 ? SD_HEX[ci] : '#8A93A3';
    this.ringColor.lerp(new THREE.Color(target), Math.min(1, dt * 6));
    this.ringPulse = Math.max(0, this.ringPulse - dt * 1.4);
    const pulse = 0.85 + 0.15 * Math.sin(wall * 3) + this.ringPulse * 1.2;
    this.ringMat.color.copy(this.ringColor).multiplyScalar(pulse * 1.4);
    this.ring.scale.setScalar(1 + this.ringPulse * 0.35);
    this.haloMat.color.copy(this.ringColor).multiplyScalar(0.55 + this.ringPulse * 0.8 + 0.08 * Math.sin(wall * 3));
    this.ringLight.color.copy(this.ringColor);
    this.ringLight.intensity = 2.5 + this.ringPulse * 6;
    // direction arrows
    const dir = ok ? (sdGlobal(frame, n, SDG.Direction) < 0 ? -1 : 1) : 1;
    this.arrow.scale.x = dir;
    this.arrowBoost = Math.max(0, this.arrowBoost - dt * 0.8);
    this.arrowSpin.rotation.y -= dir * dt * (0.25 + this.arrowBoost * 3);
    this.arrowMat.opacity = 0.28 + this.arrowBoost * 0.5;
    this.arrowMat.color.copy(this.ringColor).lerp(new THREE.Color('#ffffff'), 0.5);
    // hands
    const hands = director ? handsAt(this.source, t) : null;
    const p = this.tmp;
    for (let s = 0; s < n; s++) {
      const k = this.seatOfSlot[s];
      const count = ok ? sdField(frame, s, SDF.HandCount) : 0;
      const shown = Math.max(0, count - this.inbound(s));
      const faces = hands?.[s] ?? null;
      const vis = Math.min(MAX_FAN, faces ? faces.length : shown);
      const cards = this.hands[s];
      for (let i = 0; i < MAX_FAN; i++) {
        const cd = cards[i];
        if (i >= vis) { cd.g.visible = false; continue; }
        if (faces) revealPose(k, n, i, vis, this.hs, p); else handPose(k, n, i, vis, p);
        cd.g.visible = true;
        cd.g.position.set(p.x, 0.012 + i * 0.004, p.z);
        if (faces) { cd.face(faceOfIndex(faces[i])); cd.g.rotation.set(-Math.PI / 2 + 0.0, p.yaw, 0); }
        else cd.g.rotation.set(Math.PI / 2, p.yaw + Math.PI, 0);
      }
      const active = ok && sdField(frame, s, SDF.Active) > 0;
      const called = ok && sdField(frame, s, SDF.CalledLast) > 0;
      const place = ok ? sdField(frame, s, SDF.Place) : 0;
      if (active && this.turnSlot !== s) { this.turnSlot = s; this.turnT0 = wall; }
      let prog = -1;
      if (active) {
        const w = this.source.window;
        if (w?.deadlineAt != null) prog = Math.max(0, Math.min(1, (w.deadlineAt - performance.now()) / 20000));
      }
      this.plates[s].draw(count, called, active, place, prog);
      this.flash[s] = Math.max(0, this.flash[s] - dt * 1.6);
      const gm = this.seatGlow[s].material as THREE.MeshBasicMaterial;
      const base = place === 1 ? 0.75 + 0.2 * Math.sin(wall * 5) : active ? 0.5 + 0.15 * Math.sin(wall * 4) : 0;
      gm.opacity = base + this.flash[s] * 0.6;
      if (this.flash[s] > 0.01) gm.color.copy(this.flashColor[s]); else gm.color.set(accentOf(this.source.participants[s]?.loadout, s));
    }
  }
}

/* ---------------------------------------------------------------- crowd reactions */
function crowdReact(world: World, source: GameSource, e: GameEvent) {
  const bus = world.bus;
  const team = (slot: unknown) => source.participants[Number(slot)]?.team;
  if (e.type === 'wild') { bus.cue('cheer', 0.55, team(e.player)); world.heat = Math.min(1, world.heat + 0.15); }
  else if (e.type === 'draw' && Number(e.n ?? 1) >= 4) { bus.cue('gasp', Math.min(1, 0.4 + Number(e.n) * 0.08)); world.heat = Math.min(1, world.heat + 0.2); }
  else if (e.type === 'skip' || e.type === 'reverse') bus.cue('cheer', 0.35);
  else if (e.type === 'last_call') { bus.cue('tension', 0.9); world.heat = Math.max(world.heat, 0.75); }
  else if (e.type === 'caught') { bus.cue('gasp', 0.8); }
  else if (e.type === 'challenge') { bus.cue('gasp', 0.6); window.setTimeout(() => bus.cue('applause', 0.5), 700); }
  else if (e.type === 'win' && !world.ended) { world.ended = true; bus.cue('victory', 1, team(e.player)); }
}

/* ---------------------------------------------------------------- React glue */
interface World { frame: number[]; t: number; active: number; rate: number; bus: CrowdBus; ended: boolean; heat: number }

function Rig({ kit, source, world, sparks, onEvent, shadows, timeScale }: { kit: Kit; source: GameSource; world: World; sparks: React.RefObject<ParticlesHandle>; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; shadows: boolean; timeScale: { current: number } }) {
  const rig = useMemo(() => new TableRig(kit, source, shadows), [kit, source, shadows]);
  useDisposeLater(() => rig.dispose(), [rig]);
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    const prevT = world.t;
    world.t = source.t;
    world.rate = source.rate;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    if (world.ended && source.t < prevT - 1) { world.ended = false; world.bus.cue('idle'); }
    const director = getDirector(source);
    for (const e of source.drainEvents()) { onEvent.current?.(e); rig.onEvent(e, director, sparks.current); crowdReact(world, source, e); }
    world.heat = Math.max(0, world.heat - Math.min(0.05, rdt) * 0.12);
    world.bus.setTension(world.heat);
    if (!world.ended && source.result && source.t >= source.duration - 0.05) { world.ended = true; world.bus.cue('victory', 1, source.result.winnerTeam ?? undefined); }
    const n = source.participants.length;
    world.active = -1;
    for (let s = 0; s < n; s++) if (sdField(world.frame, s, SDF.Active) > 0) world.active = s;
    rig.update(Math.min(0.05, rdt) * (source.rate > 0 ? Math.min(4, source.rate) : 0), world.frame, source.t, director, st.clock.elapsedTime);
  });
  return <primitive object={rig.root} />;
}

function Director({ mode, follow, world, source }: { mode: string; follow: number | null; world: World; source: GameSource }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({ p: new THREE.Vector3(0, 7.5, 8), l: new THREE.Vector3(0, 0, 0.4), init: false });
  const seats = useMemo(() => seatsOf(source), [source]);
  const n = source.participants.length;
  useFrame((st, rdt) => {
    if (mode === 'free') return;
    const dt = Math.min(0.05, rdt);
    const aspect = size.width / Math.max(1, size.height);
    const fit = Math.max(1, 1.45 / aspect);
    const p = new THREE.Vector3(), l = new THREE.Vector3();
    const tt = st.clock.elapsedTime;
    if (mode === 'top') { p.set(0, 14.5 * fit, 0.6); l.set(0, 0, 0); }
    else if (mode === 'seat') {
      const slot = follow ?? (world.active >= 0 ? world.active : 0);
      const th = seatAngle(Math.max(0, seats.indexOf(slot)), n);
      p.set(Math.cos(th) * 6.6, 3.4 * Math.min(1.4, fit), Math.sin(th) * 6.6).multiplyScalar(Math.min(1.35, fit));
      l.set(Math.cos(th) * 0.4, -0.2, Math.sin(th) * 0.4);
    } else if (aspect < 0.9) {
      const fp = Math.max(1, 0.95 / aspect);
      p.set(0, 12.4 * fp, 5.0 * fp);
      l.set(0, 0, 0.45);
    } else {
      p.set(Math.sin(tt * 0.07) * 1.2, 11.4, 9.9).multiplyScalar(fit);
      l.set(0, -0.9, 0.55);
      if (world.active >= 0) {
        const th = seatAngle(Math.max(0, seats.indexOf(world.active)), n);
        l.x += Math.cos(th) * 0.35; l.z += Math.sin(th) * 0.35;
      }
    }
    const c = cur.current;
    if (!c.init) { c.p.copy(p); c.l.copy(l); c.init = true; }
    const k = 1 - Math.exp(-dt * 2.2);
    c.p.lerp(p, k); c.l.lerp(l, k);
    camera.position.copy(c.p);
    camera.lookAt(c.l);
  });
  return null;
}

function Lights({ shadows }: { shadows: boolean }) {
  const spot = useRef<THREE.SpotLight>(null);
  useEffect(() => { if (spot.current) { spot.current.target.position.set(0, 0, 0); spot.current.target.updateMatrixWorld(); } }, []);
  return (
    <>
      <ambientLight intensity={0.18} color="#9fb0d0" />
      <hemisphereLight args={['#4a5a7a', '#050608', 0.25]} />
      <spotLight ref={spot} position={[0.6, 10, 1.8]} angle={0.52} penumbra={0.65} intensity={260} decay={2} distance={30} color="#fff4e2"
        castShadow={shadows} shadow-mapSize-width={1024} shadow-mapSize-height={1024} shadow-bias={-0.0004} shadow-camera-near={4} shadow-camera-far={16} />
      <directionalLight position={[-6, 5, -4]} intensity={0.35} color="#7aa2ff" />
    </>
  );
}

export function StackdownStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#05060a' }} active={active} eager keepMounted
      prepare={() => buildAtlas()}
      poster={<GamePoster src="/brand/games/stackdown.jpg" label="Shuffling the deck" />}>
      {(stage) => <StackdownCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function StackdownCanvas({ source, camera, follow, onEvent, muted = false, lite = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const shadows = !lite && !initialLow;
  const [kit, setKit] = useState<Kit | null>(null);
  useEffect(() => {
    let dead = false, k: Kit | null = null;
    buildAtlas().then((a) => { if (!dead) { k = makeKit(a); setKit(k); } });
    return () => { dead = true; if (k) { const kk = k; setTimeout(() => kk.dispose(), 6000); } }; // outlast warmup compiles (see games/common/dispose.ts)
  }, []);
  const world = useMemo<World>(() => ({ frame: [], t: 0, active: -1, rate: 1, bus: createCrowdBus(), ended: false, heat: 0 }), []);
  const sparks = useRef<ParticlesHandle>(null);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const sparkTex = useMemo(() => dotTex(), []);
  const seed = useMemo(() => matchSeed(source as never), [source]);
  const teamColors = useMemo(() => Array.from({ length: Math.max(1, ...source.participants.map((p) => p.team + 1)) }, (_, i) => SD_HEX[i % SD_HEX.length]), [source]);
  const formers = useMemo(() => [
    { intensity: 2.4, color: '#ffffff', position: [0, 7, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [6, 6, 1] as [number, number, number] },
    { intensity: 1.4, color: '#2478FF', position: [-9, 2, 0] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [14, 2, 1] as [number, number, number] },
    { intensity: 1.4, color: '#FF632D', position: [9, 2, 0] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [14, 2, 1] as [number, number, number] },
    { intensity: 0.6, color: '#E8B931', position: [0, 2, -9] as [number, number, number], scale: [14, 2, 1] as [number, number, number] },
  ], []);
  if (!kit) return null;
  return (
    <Canvas
      shadows={shadows}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [0, 10, 9.4], fov: 40, near: 0.1, far: 120 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <DeferredEnv k="stackdown"><FormerSet bg="#05060a" formers={formers} /></DeferredEnv>
      </Suspense>
      <Lights shadows={shadows} />
      <Rig kit={kit} source={source} world={world} sparks={sparks} onEvent={onEventRef} shadows={shadows} timeScale={timeScale} />
      <group position-y={-1.6}>
        <Stadium bus={world.bus} game="stackdown" venue={source.venue} seed={seed} layout="table" bounds={CLUB_BOUNDS} scale={0.62}
          teamColors={teamColors} muted={muted} lite={lite} lights={false} />
      </group>
      <Particles ref={sparks} max={low ? 700 : 1600} map={sparkTex} additive hot={0.6} floor={0.01} timeScale={timeScale} />
      <Director mode={camera} follow={follow} world={world} source={source} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 0, 0]} minDistance={3} maxDistance={20} maxPolarAngle={1.45} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.6, luminanceThreshold: 0.88, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.28, darkness: 0.72 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default StackdownStage;
