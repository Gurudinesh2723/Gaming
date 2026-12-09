/**
 * ProxPlay Poker 3D stage: a sculpted lounge table with a light halo, seated android agents, a single canvas card
 * atlas (one texture for every card), instanced chip stacks (one draw call), dealing / flip animations and the shared
 * stadium + robot audience in a high stakes lounge. Pure presentation of server frames: hole cards only exist here once
 * the server has revealed them (frames carry -1 until showdown).
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { PokerField as F, PokerGlobal as PG, PokerLast, PokerPhase, PokerStatus, type GameEvent } from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { glowTex } from '../../three/materials';
import { battleAudio } from '../../three/battle/audio';
import { useDisposeLater } from '../common/dispose';
import { DeferredEnv, FormerSet } from '../common/env';
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import type { GameSource } from '../common/source';
import { cleanName } from '../common/hudkit';
import { Stadium, createCrowdBus, matchSeed, type CrowdBus } from '../common/stadium';
import { androidMats, disposeMats, lerpPose, makeAndroid, zeroPose, type Android, type AndroidKit, type Pose } from '../cricket/android';
import { BACK_CELL, COLS, ROWS, buildAtlas, cellUV } from './cardArt';
import { LAST_LABEL, TABLE_A, TABLE_B, fmtChips, pkAccent, pkField, pkGlobal, seatPos } from './frames';

export { POKER_CAMERAS } from '../cameras';

const TOP = 0.8;              // felt height
const CARD_W = 0.2, CARD_H = 0.28;
const BOUNDS = { w: 2 * (TABLE_A + 2.6), d: 2 * (TABLE_B + 2.6) };
const DEALER = new THREE.Vector3(0, TOP + 0.35, -0.55);

interface World { frame: number[]; ok: boolean; n: number; t: number; rate: number; bus: CrowdBus; shake: number; showdownAt: number; total: number; bots: (Android | null)[] }

/* ---------------------------------------------------------------- table */
function feltTex(accent: string, low = false): THREE.CanvasTexture {
  // low tier: half resolution (the per pixel grain pass over 2048x1200 was ~0.4 s on a throttled phone)
  const k = low ? 0.5 : 1;
  const c = document.createElement('canvas'); c.width = 2048 * k; c.height = 1200 * k;
  const g = c.getContext('2d')!;
  g.scale(k, k);
  const gr = g.createRadialGradient(1024, 600, 60, 1024, 600, 1100);
  gr.addColorStop(0, '#11463d'); gr.addColorStop(0.55, '#0b3330'); gr.addColorStop(1, '#061a1c');
  g.fillStyle = gr; g.fillRect(0, 0, 2048, 1200);
  const img = g.getImageData(0, 0, c.width, c.height), d = img.data;
  let s = 777;
  for (let i = 0; i < d.length; i += 4) { s = (s * 1103515245 + 12345) & 0x7fffffff; const n = ((s >> 16) & 15) - 7; d[i] += n * 0.5; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(img, 0, 0);
  // betting line + hex micro pattern
  g.strokeStyle = 'rgba(217,173,89,0.42)'; g.lineWidth = 4;
  g.beginPath(); g.ellipse(1024, 600, 760, 420, 0, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(217,173,89,0.18)'; g.lineWidth = 2;
  g.beginPath(); g.ellipse(1024, 600, 735, 398, 0, 0, Math.PI * 2); g.stroke();
  g.globalAlpha = 0.05; g.strokeStyle = '#9fe8ff'; g.lineWidth = 1.5;
  for (let y = 0; y < 1200; y += 52) for (let x = (y / 52) % 2 ? 30 : 0; x < 2048; x += 60) { g.beginPath(); for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; g.lineTo(x + Math.cos(a) * 18, y + Math.sin(a) * 18); } g.closePath(); g.stroke(); }
  g.globalAlpha = 1;
  // board guide slots
  g.strokeStyle = 'rgba(232,237,245,0.10)'; g.lineWidth = 3;
  for (let k = 0; k < 5; k++) { const x = 1024 + (k - 2) * 126 - 52, y = 600 - 120; g.strokeRect(x, y, 104, 146); }
  // wordmark
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = 'rgba(217,190,130,0.20)'; g.font = '900 64px "Big Shoulders Display", "Arial Black", Arial, sans-serif';
  g.fillText('PROXPLAY', 1024, 820);
  g.fillStyle = accent; g.globalAlpha = 0.28; g.font = '800 30px "Big Shoulders Display", Arial, sans-serif'; g.fillText('P O K E R', 1024, 880); g.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function Table({ accent, low }: { accent: string; low: boolean }) {
  const b = useMemo(() => {
    const felt = new THREE.MeshStandardMaterial({ map: feltTex(accent, low), roughness: 0.95, metalness: 0 });
    const rim = new THREE.MeshPhysicalMaterial({ color: '#15181f', roughness: 0.28, metalness: 0.6, clearcoat: 1, clearcoatRoughness: 0.08 });
    const leather = new THREE.MeshStandardMaterial({ color: '#2a1e18', roughness: 0.55, metalness: 0.1 });
    const led = new THREE.MeshBasicMaterial({ color: new THREE.Color(accent).multiplyScalar(2.6), toneMapped: false });
    const gold = new THREE.MeshPhysicalMaterial({ color: '#c9a35a', metalness: 1, roughness: 0.25 });
    const base = new THREE.MeshStandardMaterial({ color: '#0d0f14', roughness: 0.4, metalness: 0.8 });
    // felt top = flattened cylinder
    const top = new THREE.CylinderGeometry(1, 1, 0.06, low ? 64 : 128); top.scale(TABLE_A, 1, TABLE_B); top.translate(0, TOP - 0.03, 0);
    // padded rail = torus around the ellipse (scaled ring)
    const rail = new THREE.TorusGeometry(1, 0.11, 14, low ? 96 : 160); rail.rotateX(Math.PI / 2); rail.scale(TABLE_A + 0.1, 1, TABLE_B + 0.1); rail.translate(0, TOP + 0.02, 0);
    const strip = new THREE.TorusGeometry(1, 0.012, 6, low ? 96 : 160); strip.rotateX(Math.PI / 2); strip.scale(TABLE_A + 0.1, 1, TABLE_B + 0.1); strip.translate(0, TOP - 0.1, 0);
    const trim = new THREE.TorusGeometry(1, 0.01, 6, low ? 96 : 160); trim.rotateX(Math.PI / 2); trim.scale(TABLE_A - 0.02, 1, TABLE_B - 0.02); trim.translate(0, TOP + 0.005, 0);
    const skirt = new THREE.CylinderGeometry(1, 0.8, 0.22, low ? 48 : 96, 1, true); skirt.scale(TABLE_A + 0.05, 1, TABLE_B + 0.05); skirt.translate(0, TOP - 0.16, 0);
    const ped = new THREE.CylinderGeometry(0.45, 0.7, TOP - 0.25, 32); ped.translate(0, (TOP - 0.25) / 2, 0);
    const foot = new THREE.CylinderGeometry(1.3, 1.4, 0.06, 48); foot.scale(1, 1, 0.7); foot.translate(0, 0.03, 0);
    // light halo above the table
    const halo = new THREE.TorusGeometry(1, 0.03, 8, 128); halo.rotateX(Math.PI / 2); halo.scale(TABLE_A * 0.92, 1, TABLE_B * 0.92); halo.translate(0, 3.1, 0);
    const haloFrame = new THREE.TorusGeometry(1, 0.06, 10, 128); haloFrame.rotateX(Math.PI / 2); haloFrame.scale(TABLE_A * 0.92, 1, TABLE_B * 0.92); haloFrame.translate(0, 3.17, 0);
    const haloMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff2d6').multiplyScalar(2.2), toneMapped: false });
    return { felt, rim, leather, led, gold, base, haloMat, top, rail, strip, trim, skirt, ped, foot, halo, haloFrame };
  }, [accent, low]);
  useDisposeLater(() => {
    b.felt.map?.dispose();
    [b.felt, b.rim, b.leather, b.led, b.gold, b.base, b.haloMat].forEach((m) => m.dispose());
    [b.top, b.rail, b.strip, b.trim, b.skirt, b.ped, b.foot, b.halo, b.haloFrame].forEach((g) => g.dispose());
  }, [b]);
  return (
    <group>
      <mesh geometry={b.top} material={b.felt} receiveShadow />
      <mesh geometry={b.rail} material={b.leather} castShadow receiveShadow />
      <mesh geometry={b.strip} material={b.led} />
      <mesh geometry={b.trim} material={b.gold} />
      <mesh geometry={b.skirt} material={b.rim} />
      <mesh geometry={b.ped} material={b.base} />
      <mesh geometry={b.foot} material={b.base} receiveShadow />
      <mesh geometry={b.halo} material={b.haloMat} />
      <mesh geometry={b.haloFrame} material={b.base} />
    </group>
  );
}

/* ---------------------------------------------------------------- cards */
interface Kit { tex: THREE.CanvasTexture; geo: THREE.PlaneGeometry[]; face: THREE.MeshStandardMaterial; dispose(): void }
function makeKit(): Kit {
  const tex = new THREE.CanvasTexture(buildAtlas());
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const geo: THREE.PlaneGeometry[] = [];
  for (let cell = 0; cell < COLS * ROWS; cell++) {
    const g = new THREE.PlaneGeometry(CARD_W, CARD_H);
    const { ox, oy, rx, ry } = cellUV(cell);
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, ox + uv.getX(i) * rx, oy + uv.getY(i) * ry);
    geo.push(g);
  }
  const face = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.38, metalness: 0.05, side: THREE.FrontSide });
  return { tex, geo, face, dispose() { tex.dispose(); geo.forEach((g) => g.dispose()); face.dispose(); } };
}
class Card3 {
  g = new THREE.Group();
  front: THREE.Mesh; back: THREE.Mesh;
  pos = new THREE.Vector3(); flip = 1; yaw = 0; scale = 0; cell = -1;
  constructor(private kit: Kit) {
    this.front = new THREE.Mesh(kit.geo[0], kit.face);
    this.back = new THREE.Mesh(kit.geo[BACK_CELL], kit.face);
    this.back.rotation.y = Math.PI;
    this.front.castShadow = this.back.castShadow = true;
    this.g.add(this.front, this.back);
    this.g.rotation.order = 'YXZ';
    this.g.visible = false;
  }
  setFace(cell: number) { if (cell !== this.cell) { this.cell = cell; this.front.geometry = this.kit.geo[cell >= 0 ? cell : BACK_CELL]; } }
  /** flip 0 = face up, 1 = face down */
  render(big: number) {
    this.g.visible = this.scale > 0.02;
    this.g.position.copy(this.pos);
    this.g.position.y += Math.sin(Math.min(1, Math.max(0, this.flip)) * Math.PI) * 0.12;
    this.g.rotation.set(-Math.PI / 2 + this.flip * Math.PI, this.yaw, 0);
    this.g.scale.setScalar(this.scale * big);
  }
}

function Cards({ world, kit }: { world: World; kit: Kit }) {
  const n = world.n;
  const holes = useMemo(() => Array.from({ length: n * 2 }, () => new Card3(kit)), [n, kit]);
  const board = useMemo(() => Array.from({ length: 5 }, () => new Card3(kit)), [kit]);
  const st = useMemo(() => ({ hand: -1, boardSeen: [-1, -1, -1, -1, -1], tgt: new THREE.Vector3() }), []);
  const group = useRef<THREE.Group>(null);
  useEffect(() => {
    const g = group.current; if (!g) return;
    for (const c of [...holes, ...board]) g.add(c.g);
    return () => { for (const c of [...holes, ...board]) g.remove(c.g); };
  }, [holes, board]);
  useFrame((_, rdt) => {
    if (!world.ok) return;
    const f = world.frame;
    const dt = Math.min(0.05, rdt) * Math.max(0.3, Math.min(2, world.rate || 1));
    const hand = pkGlobal(f, n, PG.Hand);
    const phase = pkGlobal(f, n, PG.Phase);
    if (hand !== st.hand) {
      st.hand = hand;
      // new deal: every hole card starts at the dealer spot, face down
      for (const c of holes) { c.pos.copy(DEALER); c.flip = 1; c.scale = 0; }
      for (const c of board) { c.scale = 0; c.pos.copy(DEALER); c.flip = 1; }
      st.boardSeen = [-1, -1, -1, -1, -1];
    }
    const k = 1 - Math.exp(-dt * 9);
    for (let s = 0; s < n; s++) {
      const status = pkField(f, s, F.Status);
      const inHand = status === PokerStatus.Active || status === PokerStatus.AllIn;
      const c1 = pkField(f, s, F.Card1), c2 = pkField(f, s, F.Card2);
      const sp = seatPos(s, n, 0.66);
      const sideX = -Math.sin(sp.a), sideZ = Math.cos(sp.a);
      for (let j = 0; j < 2; j++) {
        const c = holes[s * 2 + j];
        const shown = j === 0 ? c1 : c2;
        const dealt = phase !== PokerPhase.Between || shown >= 0;
        const folded = status === PokerStatus.Folded;
        const visible = dealt && (inHand || folded) && hand > 0;
        if (folded) st.tgt.set(sp.x * 0.35, TOP + 0.004, sp.z * 0.35);
        else st.tgt.set(sp.x + sideX * (j - 0.5) * 0.17, TOP + 0.004 + j * 0.002, sp.z + sideZ * (j - 0.5) * 0.17);
        // staggered deal: second card waits a beat
        const go = visible ? 1 : 0;
        c.pos.lerp(st.tgt, k * (j === 1 && c.scale < 0.5 ? 0.6 : 1));
        c.scale += ((folded ? 0 : go) - c.scale) * k;
        c.setFace(shown >= 0 ? shown : -1);
        c.flip += ((shown >= 0 ? 0 : 1) - c.flip) * Math.min(1, dt * 7);
        c.yaw = -sp.a + Math.PI / 2 + (j - 0.5) * 0.12;
        c.render(1);
      }
    }
    for (let i = 0; i < 5; i++) {
      const c = board[i];
      const idx = pkGlobal(f, n, (PG.Board0 + i) as PG);
      if (idx >= 0 && st.boardSeen[i] !== idx) { st.boardSeen[i] = idx; c.setFace(idx); c.pos.copy(DEALER); c.flip = 1; c.scale = 0.2; }
      if (idx < 0) { c.scale += (0 - c.scale) * k; }
      else {
        st.tgt.set((i - 2) * 0.27, TOP + 0.004, -0.06);
        c.pos.lerp(st.tgt, k);
        c.scale += (1 - c.scale) * k;
        if (c.pos.distanceTo(st.tgt) < 0.25) c.flip += (0 - c.flip) * Math.min(1, dt * 6);
      }
      c.yaw = 0;
      c.render(1.22);
    }
  });
  return <group ref={group} />;
}

/* ---------------------------------------------------------------- chips (one instanced mesh) */
const DENOMS: [number, string][] = [[1000, '#7a3cff'], [500, '#d9ad59'], [100, '#1b1f27'], [25, '#19a36b'], [5, '#e0384f']];
const MAX_CHIPS = 900;
function Chips({ world }: { world: World }) {
  const n = world.n;
  const b = useMemo(() => {
    const g = new THREE.CylinderGeometry(0.05, 0.05, 0.016, 20);
    const mat = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.35, metalness: 0.15, clearcoat: 0.8 });
    const mesh = new THREE.InstancedMesh(g, mat, MAX_CHIPS);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true; mesh.receiveShadow = true;
    // create the per instance colour attribute up front so the warmup compiles that shader variant (no hitch on the first bet)
    const white = new THREE.Color('#ffffff');
    for (let i = 0; i < MAX_CHIPS; i++) mesh.setColorAt(i, white);
    mesh.count = 1;
    mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, -5, 0));
    return { g, mat, mesh };
  }, []);
  useDisposeLater(() => { b.g.dispose(); b.mat.dispose(); b.mesh.dispose(); }, [b]);
  const st = useMemo(() => ({ sig: '', m: new THREE.Matrix4(), c: new THREE.Color(), q: new THREE.Quaternion(), e: new THREE.Euler(), p: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1) }), []);
  useFrame(() => {
    if (!world.ok) return;
    const f = world.frame;
    const pot = pkGlobal(f, n, PG.Pot);
    let betsSum = 0;
    const parts: number[] = [];
    for (let s = 0; s < n; s++) { parts.push(pkField(f, s, F.Chips), pkField(f, s, F.Bet)); betsSum += pkField(f, s, F.Bet); }
    const centre = Math.max(0, pot - betsSum);
    const sig = `${parts.join(',')}|${centre}`;
    if (sig === st.sig) return;
    st.sig = sig;
    let i = 0;
    const put = (amount: number, x: number, z: number, yaw: number, maxCols: number) => {
      let rest = amount, col = 0;
      for (const [v, color] of DENOMS) {
        let cnt = Math.floor(rest / v);
        if (!cnt) continue;
        rest -= cnt * v;
        while (cnt > 0 && col < maxCols) {
          const h = Math.min(12, cnt);
          cnt -= h;
          const ox = (col % 3) * 0.108 - 0.108, oz = Math.floor(col / 3) * 0.108;
          const cx = x + Math.cos(yaw) * ox - Math.sin(yaw) * oz, cz = z - Math.sin(yaw) * ox - Math.cos(yaw) * oz;
          for (let k = 0; k < h && i < MAX_CHIPS; k++) {
            st.p.set(cx + Math.sin(k * 7.1) * 0.002, TOP + 0.009 + k * 0.0165, cz + Math.cos(k * 5.3) * 0.002);
            st.q.setFromEuler(st.e.set(0, k * 0.7, 0));
            st.m.compose(st.p, st.q, st.s);
            b.mesh.setMatrixAt(i, st.m);
            b.mesh.setColorAt(i, st.c.set(color));
            i++;
          }
          col++;
        }
      }
    };
    for (let s = 0; s < n; s++) {
      const sp = seatPos(s, n, 0.86);
      const yaw = sp.a;
      const sideX = -Math.sin(sp.a), sideZ = Math.cos(sp.a);
      put(pkField(f, s, F.Chips), sp.x + sideX * 0.42, sp.z + sideZ * 0.42, yaw, 6);
      const bp = seatPos(s, n, 0.45);
      put(pkField(f, s, F.Bet), bp.x, bp.z, yaw, 3);
    }
    put(centre, 0, 0.42, 0, 9);
    b.mesh.count = i;
    b.mesh.instanceMatrix.needsUpdate = true;
    if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
  });
  return <primitive object={b.mesh} />;
}

/* ---------------------------------------------------------------- seats: android agents, chairs, plates */
function plateTex(): { canvas: HTMLCanvasElement; tex: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 168;
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
  return { canvas, tex };
}
function drawPlate(c: HTMLCanvasElement, name: string, chips: number, last: string, accent: string, acting: boolean, out: boolean) {
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 512, 168);
  g.globalAlpha = out ? 0.45 : 1;
  g.fillStyle = 'rgba(7,9,14,0.86)';
  g.beginPath(); g.moveTo(16, 8); g.lineTo(496, 8); g.lineTo(504, 60); g.lineTo(496, 112); g.lineTo(16, 112); g.lineTo(8, 60); g.closePath(); g.fill();
  g.fillStyle = accent; g.fillRect(8, 8, 8, 104);
  if (acting) { g.strokeStyle = accent; g.lineWidth = 5; g.stroke(); }
  g.fillStyle = '#F5F7FA'; g.font = '800 44px "Big Shoulders Display", "Arial Narrow", Arial, sans-serif'; g.textBaseline = 'middle';
  g.fillText(name.length > 16 ? name.slice(0, 15) + '.' : name, 30, 42);
  g.fillStyle = '#D9AD59'; g.font = '700 36px "Roboto Mono", Consolas, monospace';
  g.fillText(out ? 'OUT' : fmtChips(chips), 30, 88);
  if (last) {
    g.font = '800 34px "Big Shoulders Display", Arial, sans-serif';
    const w = g.measureText(last).width + 28;
    g.fillStyle = last === 'FOLD' ? '#3a4150' : last === 'ALL IN' ? '#E04F5F' : last === 'WIN' ? '#D9AD59' : accent;
    g.fillRect(496 - w, 118, w, 44);
    g.fillStyle = last === 'WIN' ? '#0b0d12' : '#ffffff';
    g.fillText(last, 510 - w, 141);
  }
  g.globalAlpha = 1;
}
const KITS: AndroidKit[] = ['striker', 'anchor', 'titan', 'blitz'];
const SEAT_POSE: Pose = Object.assign(zeroPose(), { lean: 0.18, lsh: 1.05, rsh: 1.05, lel: 0.75, rel: 0.75, lab: 0.12, rab: 0.12, head: 0.12 });
function Seat({ slot, n, world, name, accent, style, shadows }: { slot: number; n: number; world: World; name: string; accent: string; style: string; shadows: boolean }) {
  const kit = KITS[(slot + (style === 'gold' ? 2 : style === 'neon' ? 3 : style === 'chrome' ? 1 : 0)) % 4];
  const mats = useMemo(() => androidMats(style === 'gold' ? '#c9a35a' : style === 'chrome' ? '#c8d0dc' : style === 'neon' ? '#1a1f2a' : '#22262e', style === 'onyx' ? accent : '#14171d', accent), [style, accent]);
  const bot = useMemo(() => makeAndroid(kit, mats, shadows, { bust: true }), [kit, mats, shadows]);
  const chair = useMemo(() => ({
    seat: new THREE.MeshStandardMaterial({ color: '#101318', roughness: 0.4, metalness: 0.7 }),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(accent).multiplyScalar(2.2), toneMapped: false }),
  }), [accent]);
  const plate = useMemo(() => plateTex(), []);
  const plateMat = useMemo(() => new THREE.SpriteMaterial({ map: plate.tex, transparent: true, depthWrite: false }), [plate]);
  useDisposeLater(() => { disposeMats(mats); chair.seat.dispose(); chair.glow.dispose(); plate.tex.dispose(); plateMat.dispose(); }, [mats, chair, plate, plateMat]);
  useEffect(() => { world.bots[slot] = bot; return () => { world.bots[slot] = null; }; }, [bot, world, slot]);
  const sp = seatPos(slot, n, 1);
  const r = 1 + 0.62 / Math.min(TABLE_A, TABLE_B) * 1.15;
  const px = Math.cos(sp.a) * (TABLE_A + 0.62), pz = Math.sin(sp.a) * (TABLE_B + 0.62);
  void r;
  const yaw = Math.atan2(pz, -px);
  const ring = useRef<THREE.Mesh>(null);
  const st = useMemo(() => ({ sig: '', pose: zeroPose(), cur: zeroPose(), t: slot * 1.3 }), [slot]);
  useFrame((_, rdt) => {
    if (!world.ok) return;
    const f = world.frame;
    st.t += rdt;
    const status = pkField(f, slot, F.Status);
    const acting = pkField(f, slot, F.Acting) > 0.5;
    const last = pkField(f, slot, F.LastAction);
    const chips = pkField(f, slot, F.Chips);
    const out = status === PokerStatus.Out;
    const p = st.pose;
    Object.assign(p, SEAT_POSE);
    p.y = -0.43 + Math.sin(st.t * 1.2) * 0.006;
    p.head += Math.sin(st.t * 0.7) * 0.04; p.headTurn = Math.sin(st.t * 0.45 + slot) * 0.25;
    if (acting) { p.head = 0.35; p.lean = 0.3; p.rsh = 1.25 + Math.sin(st.t * 3) * 0.05; p.rel = 1.4; p.headTurn = 0; }
    if (last === PokerLast.Fold || out) { p.lean = -0.12; p.lsh = 0.3; p.rsh = 0.3; p.lel = 0.4; p.rel = 0.4; p.head = -0.05; }
    if (last === PokerLast.Raise || last === PokerLast.AllIn) { p.lsh = 1.45; p.rsh = 1.45; p.lel = 0.2; p.rel = 0.2; p.lean = 0.35; }
    if (last === PokerLast.Win) { p.lsh = 2.9 + Math.sin(st.t * 6) * 0.15; p.rsh = 2.9 + Math.cos(st.t * 6) * 0.15; p.lel = 0.2; p.rel = 0.2; p.lean = -0.1; p.head = -0.3; }
    lerpPose(st.cur, p, Math.min(1, rdt * 6), st.cur);
    bot.apply(st.cur);
    bot.root.visible = !out;
    if (ring.current) (ring.current.material as THREE.MeshBasicMaterial).color.copy(chair.glow.color).multiplyScalar(acting ? 1.2 + Math.sin(st.t * 6) * 0.5 : out ? 0.15 : 0.45);
    const label = acting ? 'THINKING' : LAST_LABEL[last] ?? '';
    const sig = `${chips}|${label}|${acting}|${out}`;
    if (sig !== st.sig) { st.sig = sig; drawPlate(plate.canvas, name, chips, label === 'BLIND' ? '' : label, accent, acting, out); plate.tex.needsUpdate = true; }
  });
  return (
    <group position={[px, 0, pz]}>
      <group rotation-y={yaw}><primitive object={bot.root} /></group>
      <mesh position-y={0.42} material={chair.seat} castShadow><cylinderGeometry args={[0.3, 0.26, 0.1, 24]} /></mesh>
      <mesh ref={ring} position-y={0.36} rotation-x={Math.PI / 2} material={chair.glow}><torusGeometry args={[0.31, 0.012, 6, 40]} /></mesh>
      <sprite material={plateMat} position={Math.sin(sp.a) > 0.5 ? [Math.cos(sp.a) * 0.5, 0.62, Math.sin(sp.a) * 0.75] : [0, 1.95, 0]} scale={[0.95, 0.31, 1]} />
    </group>
  );
}

/* ---------------------------------------------------------------- dealer button */
function DealerButton({ world }: { world: World }) {
  const ref = useRef<THREE.Group>(null);
  const b = useMemo(() => {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d')!;
    g.fillStyle = '#f5f7fa'; g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#D9AD59'; g.lineWidth = 6; g.beginPath(); g.arc(64, 64, 52, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#0b0d12'; g.font = '900 60px "Big Shoulders Display", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('D', 64, 68);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    return { tex, top: new THREE.MeshStandardMaterial({ map: tex, roughness: 0.3 }), side: new THREE.MeshStandardMaterial({ color: '#dfe3ea', roughness: 0.3 }) };
  }, []);
  useDisposeLater(() => { b.tex.dispose(); b.top.dispose(); b.side.dispose(); }, [b]);
  const tgt = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, rdt) => {
    if (!world.ok || !ref.current) return;
    const btn = pkGlobal(world.frame, world.n, PG.Button);
    const sp = seatPos(btn, world.n, 0.74);
    tgt.set(sp.x + Math.cos(sp.a + Math.PI / 2) * 0.4, TOP + 0.012, sp.z + Math.sin(sp.a + Math.PI / 2) * 0.4);
    ref.current.position.lerp(tgt, Math.min(1, rdt * 4));
  });
  return (
    <group ref={ref}>
      <mesh material={[b.side, b.top, b.side]} castShadow><cylinderGeometry args={[0.075, 0.075, 0.022, 32]} /></mesh>
    </group>
  );
}

/* ---------------------------------------------------------------- events → crowd + fx */
function Driver({ source, world, sparks, onEvent, timeScale, silent }: { source: GameSource; world: World; sparks: React.RefObject<ParticlesHandle>; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; timeScale: { current: number }; silent: boolean }) {
  const c = useMemo(() => new THREE.Color(), []);
  useFrame((_, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    world.ok = source.sample(world.frame);
    world.t = source.t; world.rate = source.rate; timeScale.current = source.rate;
    world.shake = Math.max(0, world.shake - rdt * 2);
    const team = (s: number) => source.participants[s]?.team ?? s;
    for (const e of source.drainEvents()) {
      onEvent.current?.(e);
      switch (e.type) {
        case 'hand_start': world.bus.setTension(0.15); break;
        case 'action':
          if (e.allIn) { world.bus.cue('gasp', 0.8); world.bus.setTension(0.85); if (!silent) battleAudio.impact(0.4, 1); }
          else if (e.action === 'raise') world.bus.setTension(Math.min(1, 0.35 + Number(e.pot) / Math.max(1, world.total) * 1.5));
          break;
        case 'street': world.bus.cue('tension', 0.5); break;
        case 'showdown': world.showdownAt = world.t; world.bus.setTension(0.95); world.bus.cue('tension', 0.9); break;
        case 'pot': {
          const ws = e.winners as number[];
          const big = Number(e.amount) >= world.total * 0.25;
          world.bus.cue(big ? 'cheer' : 'applause', big ? 1 : 0.5, ws.length === 1 ? team(ws[0]) : undefined);
          for (const w of ws) {
            const sp = seatPos(w, world.n, 0.5);
            sparks.current?.emit({ n: big ? 140 : 50, x: sp.x, y: TOP + 0.3, z: sp.z, spread: big ? 3 : 1.6, up: 2.5, life: 1, size: 0.025, gravity: 3, drag: 1.2, color: c.set('#ffd88a'), colorVar: 0.4 });
          }
          if (big) world.shake = 0.3;
          world.bus.setTension(0.1);
          break;
        }
        case 'bust': world.bus.cue('gasp', 0.9); break;
        case 'end': { const w = e.winner as number | null; world.bus.cue('victory', 1, w == null ? undefined : team(w)); break; }
      }
    }
  }, -1);
  return null;
}

/* ---------------------------------------------------------------- cameras */
function Director({ mode, world, follow, reduced }: { mode: string; world: World; follow: number | null; reduced: boolean }) {
  const { camera, size } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const s = useMemo(() => ({ pos: new THREE.Vector3(0, 3.6, 5), tgt: new THREE.Vector3(0, TOP, 0), wp: new THREE.Vector3(), wt: new THREE.Vector3(), fov: 40, first: true }), []);
  useFrame((state, rdt) => {
    const dt = Math.min(rdt, 0.05);
    const time = state.clock.elapsedTime;
    if (mode === 'free' || !world.ok) return;
    const f = world.frame, n = world.n;
    const portrait = size.width / size.height < 0.9;
    const phase = pkGlobal(f, n, PG.Phase);
    let acting = -1;
    for (let i = 0; i < n; i++) if (pkField(f, i, F.Acting) > 0.5) acting = i;
    let lambda = 1.6;
    switch (mode) {
      case 'top':
        s.wp.set(0, portrait ? 10 : 7.2, 0.01); s.wt.set(0, TOP, 0); s.fov = portrait ? 56 : 44; break;
      case 'seat': {
        const who = follow ?? (acting >= 0 ? acting : 0);
        const sp = seatPos(who, n, 1);
        const px = Math.cos(sp.a) * (TABLE_A + 1.35), pz = Math.sin(sp.a) * (TABLE_B + 1.35);
        s.wp.set(px, 1.85, pz); s.wt.set(0, TOP + 0.05, 0); s.fov = portrait ? 66 : 50; lambda = 2.2; break;
      }
      default: {
        // director: wide 3/4 view, leans toward the acting seat, pushes in on the board at showdown
        const show = phase === PokerPhase.Showdown || (world.t - world.showdownAt < 3 && world.t >= world.showdownAt);
        const sway = Math.sin(time * 0.07) * 0.6;
        let ax = 0, az = 0;
        if (acting >= 0) { const sp = seatPos(acting, n, 1); ax = sp.x * 0.18; az = sp.z * 0.1; }
        if (portrait) { s.wp.set(show ? 4.2 : 6.2, show ? 3.6 : 5.0, sway * 0.6); s.wt.set(0, TOP - 0.2, 0); s.fov = show ? 56 : 62; lambda = 1.2; }
        else if (show) { s.wp.set(sway * 0.5, 2.5, 3.4); s.wt.set(0, TOP, 0.1); s.fov = 38; lambda = 1.2; }
        else { s.wp.set(sway + ax, portrait ? 6.8 : 4.3, portrait ? 7.8 : 5.9); s.wt.set(ax * 0.6, TOP - 0.15, az - 0.25); s.fov = portrait ? 56 : 40; }
      }
    }
    if (s.first) { s.pos.copy(s.wp); s.tgt.copy(s.wt); s.first = false; }
    s.pos.x = THREE.MathUtils.damp(s.pos.x, s.wp.x, lambda, dt); s.pos.y = THREE.MathUtils.damp(s.pos.y, s.wp.y, lambda, dt); s.pos.z = THREE.MathUtils.damp(s.pos.z, s.wp.z, lambda, dt);
    s.tgt.x = THREE.MathUtils.damp(s.tgt.x, s.wt.x, lambda * 1.4, dt); s.tgt.y = THREE.MathUtils.damp(s.tgt.y, s.wt.y, lambda * 1.4, dt); s.tgt.z = THREE.MathUtils.damp(s.tgt.z, s.wt.z, lambda * 1.4, dt);
    const k = reduced ? 0 : world.shake * world.shake * 0.04;
    cam.position.set(s.pos.x + Math.sin(time * 37) * k, s.pos.y + Math.sin(time * 41) * k, s.pos.z);
    cam.lookAt(s.tgt);
    const nf = THREE.MathUtils.damp(cam.fov, s.fov, 3, dt);
    if (Math.abs(nf - cam.fov) > 0.01) { cam.fov = nf; cam.updateProjectionMatrix(); }
  });
  return null;
}

function Lights({ shadows, low, accent }: { shadows: boolean; low: boolean; accent: string }) {
  const key = useRef<THREE.SpotLight>(null);
  const tgt = useMemo(() => { const o = new THREE.Object3D(); o.position.set(0, TOP, 0); return o; }, []);
  useEffect(() => { if (key.current) key.current.target = tgt; }, [tgt]);
  return (
    <>
      <primitive object={tgt} />
      <hemisphereLight args={['#c8d4f0', '#0a0806', 0.35]} />
      <spotLight ref={key} position={[0, 6.5, 0.6]} angle={0.62} penumbra={0.65} intensity={120} decay={2} color="#fff3dc" castShadow={shadows}
        shadow-mapSize-width={low ? 1024 : 2048} shadow-mapSize-height={low ? 1024 : 2048} shadow-bias={-0.0003} shadow-normalBias={0.02} shadow-camera-near={2} shadow-camera-far={12} />
      <pointLight position={[-4, 2.4, 3]} intensity={10} distance={12} decay={2} color={accent} />
      <pointLight position={[4, 2.4, -3]} intensity={8} distance={12} decay={2} color="#ffd9a0" />
    </>
  );
}

/* ---------------------------------------------------------------- stage */
export function PokerStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#050806' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/poker.jpg" label="Seating the table…" />}>
      {(stage) => <PokerCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function PokerCanvas({ source, camera, follow, onEvent, muted = false, lite = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const shadows = !lite && !initialLow;
  const n = source.participants.length;
  const accents = useMemo(() => source.participants.map((p, i) => pkAccent(p.loadout, i)), [source]);
  const world = useMemo<World>(() => ({ frame: [], ok: false, n, t: 0, rate: 1, bus: createCrowdBus(), shake: 0, showdownAt: -99, total: n * 1000, bots: [] }), [source, n]);
  const seed = useMemo(() => matchSeed(source as GameSource & { replay?: { seed?: number } }), [source]);
  const kit = useMemo(() => makeKit(), []);
  useDisposeLater(() => kit.dispose(), [kit]);
  const sparks = useRef<ParticlesHandle>(null);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  useEffect(() => { battleAudio.muted = muted; }, [muted]);
  const formers = useMemo(() => [
    { intensity: 2.2, color: '#fff3dc', position: [0, 6, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [6, 4, 1] as [number, number, number] },
    { intensity: 1.2, color: accents[0] ?? '#2478FF', position: [-7, 2, 0] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [10, 2, 1] as [number, number, number] },
    { intensity: 1.0, color: '#d9ad59', position: [7, 2, 0] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [10, 2, 1] as [number, number, number] },
  ], [accents]);
  const sparkTex = useMemo(() => dotTex(), []);
  const accent0 = accents[0] ?? '#2478FF';
  return (
    <Canvas
      shadows={shadows}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [0, 3.7, 5.3], fov: 40, near: 0.05, far: 300 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <DeferredEnv k="poker"><FormerSet bg="#050806" formers={formers} /></DeferredEnv>
      </Suspense>
      <Driver source={source} world={world} sparks={sparks} onEvent={onEventRef} timeScale={timeScale} silent={muted || lite} />
      <Lights shadows={shadows} low={initialLow} accent={accent0} />
      <Stadium bus={world.bus} game="poker" seed={seed} layout="table" bounds={BOUNDS} scale={0.75} teamColors={accents.slice(0, 2)} muted={muted} lite={lite || low} />
      <Table accent={accent0} low={initialLow || lite} />
      {source.participants.map((p, i) => (
        <Seat key={i} slot={i} n={n} world={world} name={cleanName(p.name)} accent={accents[i]} style={String((p.loadout as { seatStyle?: string } | null)?.seatStyle ?? 'onyx')} shadows={shadows} />
      ))}
      <Cards world={world} kit={kit} />
      <Chips world={world} />
      <DealerButton world={world} />
      <Particles ref={sparks} max={low ? 400 : 900} map={sparkTex} additive stretch={0.03} hot={1} floor={TOP + 0.01} timeScale={timeScale} />
      <sprite position={[0, 3.12, 0]} scale={[7, 3, 1]}><spriteMaterial map={glowTex()} color="#fff1d6" transparent opacity={0.18} blending={THREE.AdditiveBlending} depthWrite={false} /></sprite>
      <Director mode={camera} world={world} follow={follow} reduced={stage.reducedMotion} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, TOP, 0]} minDistance={1.5} maxDistance={16} maxPolarAngle={1.45} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.6, luminanceThreshold: 0.85, luminanceSmoothing: 0.2 }} vignette={{ offset: 0.25, darkness: 0.7 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default PokerStage;
