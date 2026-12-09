/** ProxPlay Knockout venue: premium ring (LED corner posts, glowing ropes, ProxPlay canvas), hall, truss & spotlights, big screens, crowd. */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useDisposeLater } from '../common/dispose';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { KNOCKOUT_RING_HALF } from '@vortrix/sim';
import { glowTex } from '../../three/materials';
import { Stadium, stadiumFootprint, type CrowdBus } from '../common/stadium';

export const RING_Y = 1.15;
export const POST = KNOCKOUT_RING_HALF + 0.35;
export const CORNER_COLORS = ['#2478FF', '#FF632D'];

export interface KoVenueStyle { id: string; label: string; hall: string; floor: string; accent: [string, string]; haze: number; lights: number }
export const KO_VENUES: Record<string, KoVenueStyle> = {
  arena: { id: 'arena', label: 'Neon Arena', hall: '#06070c', floor: '#0b0d12', accent: ['#2478FF', '#FF632D'], haze: 1, lights: 1 },
  title: { id: 'title', label: 'Title Night', hall: '#07060a', floor: '#0e0c10', accent: ['#3a8bff', '#ffb02d'], haze: 1.2, lights: 1.2 },
  garage: { id: 'garage', label: 'Garage Gym', hall: '#0a0a0a', floor: '#151412', accent: ['#3aa0ff', '#ff6a2d'], haze: 0.7, lights: 0.8 },
};
export const koVenue = (id?: string) => KO_VENUES[id ?? 'arena'] ?? KO_VENUES.arena;

/** Ring canvas art (ProxPlay mark), drawn once into a 1024² canvas — uploaded during warm-up. */
function ringCanvasTex(v: KoVenueStyle) {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d')!;
  const W = 1024, C = W / 2;
  const bg = g.createRadialGradient(C, C, 60, C, C, 720);
  bg.addColorStop(0, '#2a2e38'); bg.addColorStop(0.6, '#1a1d24'); bg.addColorStop(1, '#0e1015');
  g.fillStyle = bg; g.fillRect(0, 0, W, W);
  // canvas weave + scuffs
  g.globalAlpha = 0.05; g.fillStyle = '#ffffff';
  for (let y = 0; y < W; y += 4) g.fillRect(0, y, W, 1);
  g.globalAlpha = 0.06; g.fillStyle = '#000000';
  for (let i = 0; i < 220; i++) { const r = 6 + ((i * 37) % 40); g.beginPath(); g.arc((i * 397) % W, (i * 613) % W, r, 0, Math.PI * 2); g.fill(); }
  g.globalAlpha = 1;
  // corner tints
  for (const [x, y, col] of [[0, 0, v.accent[0]], [W, W, v.accent[1]]] as const) {
    const cg = g.createRadialGradient(x, y, 0, x, y, 420); cg.addColorStop(0, col + '55'); cg.addColorStop(1, col + '00');
    g.fillStyle = cg; g.fillRect(0, 0, W, W);
  }
  // centre ring + mark
  g.strokeStyle = 'rgba(220,228,240,0.35)'; g.lineWidth = 6; g.beginPath(); g.arc(C, C, 300, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 2; g.beginPath(); g.arc(C, C, 320, 0, Math.PI * 2); g.stroke();
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = 'italic 900 112px Bahnschrift, Arial Black, Arial, sans-serif';
  const tg = g.createLinearGradient(0, C - 70, 0, C + 30); tg.addColorStop(0, '#ffffff'); tg.addColorStop(1, '#9aa3b2');
  g.fillStyle = tg; g.fillText('PROXPLAY', C, C - 20);
  g.fillStyle = v.accent[1]; g.fillRect(C - 330, C + 52, 660, 6);
  g.fillStyle = '#e8ecf4'; g.font = '700 58px Bahnschrift, Arial, sans-serif';
  // letter-spaced subtitle
  const sub = 'K N O C K O U T'; g.fillText(sub, C, C + 112);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

function RingStructure({ v }: { v: KoVenueStyle }) {
  const built = useMemo(() => {
    const H = RING_Y;
    const canvasTex = ringCanvasTex(v);
    const canvasMat = new THREE.MeshStandardMaterial({ map: canvasTex, roughness: 0.75, metalness: 0.05 });
    const apronMat = new THREE.MeshStandardMaterial({ color: '#0d1017', roughness: 0.5, metalness: 0.4 });
    const steel = new THREE.MeshStandardMaterial({ color: '#1c2028', roughness: 0.35, metalness: 0.85 });
    const pad = new THREE.MeshPhysicalMaterial({ color: '#15181f', roughness: 0.4, clearcoat: 0.6 });
    // canvas top (slightly larger than the rope square) + apron box
    const top = new THREE.BoxGeometry(POST * 2 + 0.8, 0.12, POST * 2 + 0.8); top.translate(0, H - 0.06, 0);
    const uv = top.getAttribute('uv') as THREE.BufferAttribute;
    // only the top face shows the canvas art — map its uv to the whole texture, side faces get a sliver
    const apron = new THREE.BoxGeometry(POST * 2 + 0.7, H - 0.12, POST * 2 + 0.7); apron.translate(0, (H - 0.12) / 2, 0);
    void uv;
    // posts
    const posts: THREE.BufferGeometry[] = [];
    const pads: THREE.BufferGeometry[] = [];
    const corners: [number, number][] = [[-POST, -POST], [POST, POST], [-POST, POST], [POST, -POST]];
    for (const [x, z] of corners) {
      const p = new THREE.CylinderGeometry(0.07, 0.08, 1.75, 12); p.translate(x, H + 0.875, z); posts.push(p.toNonIndexed());
      const pd = new THREE.BoxGeometry(0.22, 1.2, 0.22); pd.translate(x * 0.985, H + 0.85, z * 0.985); pads.push(pd.toNonIndexed());
    }
    // LED strips on each corner pad (colour per corner)
    const ledGeos = corners.map(([x, z]) => {
      const parts: THREE.BufferGeometry[] = [];
      for (const [dx, dz] of [[1, 0], [0, 1]] as const) {
        const g = new THREE.BoxGeometry(dx ? 0.02 : 0.08, 1.05, dz ? 0.02 : 0.08);
        g.translate(x * 0.985 - Math.sign(x) * dx * 0.115, H + 0.85, z * 0.985 - Math.sign(z) * dz * 0.115);
        parts.push(g);
      }
      return mergeGeometries(parts)!;
    });
    // ropes: 4 levels, each a closed square of tubes
    const ropeGeos: THREE.BufferGeometry[] = [];
    for (const h of [0.42, 0.78, 1.12, 1.44]) {
      const parts: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 4; k++) {
        const a = corners[[0, 2, 1, 3][k]], b = corners[[2, 1, 3, 0][k]];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const c = new THREE.CylinderGeometry(0.018, 0.018, len, 8, 1);
        c.rotateZ(Math.PI / 2);
        c.rotateY(-Math.atan2(b[1] - a[1], b[0] - a[0]));
        c.translate((a[0] + b[0]) / 2, H + h, (a[1] + b[1]) / 2);
        parts.push(c.toNonIndexed());
      }
      ropeGeos.push(mergeGeometries(parts)!);
    }
    // apron LED band
    const band = new THREE.BoxGeometry(POST * 2 + 0.72, 0.05, POST * 2 + 0.72); band.translate(0, H - 0.2, 0);
    const steps: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 3; k++) { const s = new THREE.BoxGeometry(0.9, 0.3, 0.5); s.translate(-POST - 0.75 - k * 0.45, 0.15 + k * 0.3 - 0.0, -POST + 0.2); steps.push(s.toNonIndexed()); }
    for (const g of [...posts, ...pads, ...steps]) g.deleteAttribute('uv');
    const ledMats = corners.map((_, i) => new THREE.MeshBasicMaterial({ color: new THREE.Color(i === 0 ? v.accent[0] : i === 1 ? v.accent[1] : '#c8d0dc').multiplyScalar(i < 2 ? 4 : 2), toneMapped: false }));
    const ropeMat = new THREE.MeshStandardMaterial({ color: '#d8dde6', roughness: 0.3, metalness: 0.2, emissive: new THREE.Color('#9ab8ff'), emissiveIntensity: 0.25 });
    const ropeGlow = new THREE.MeshStandardMaterial({ color: '#d8dde6', roughness: 0.3, metalness: 0.2, emissive: new THREE.Color(v.accent[1]), emissiveIntensity: 0.9 });
    // broadcast rule: the ropes on the camera's side of the ring fade out so they never slice across the fighters.
    // Always transparent (constant program set — no recompile when the camera moves).
    for (const m of [ropeMat, ropeGlow]) {
      m.transparent = true;
      m.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRopeW;')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvRopeW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRopeW;')
          .replace('#include <dithering_fragment>', `#include <dithering_fragment>
  { vec2 cd = cameraPosition.xz; float cl = length(cd); cd = cl > 0.001 ? cd / cl : vec2(0.0, 1.0);
    float side = dot(vRopeW.xz, cd) / ${POST.toFixed(3)};
    float camOut = smoothstep(${(POST * 0.9).toFixed(3)}, ${(POST * 1.25).toFixed(3)}, cl);
    gl_FragColor.a *= 1.0 - 0.9 * smoothstep(0.35, 0.8, side) * camOut; }`);
      };
      m.customProgramCacheKey = () => 'sax-rope-fade';
    }
    const bandMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#bcd4ff').multiplyScalar(2.5), toneMapped: false });
    return {
      top, apron, posts: mergeGeometries(posts)!, pads: mergeGeometries(pads)!, steps: mergeGeometries(steps)!, ledGeos, ropeGeos, band,
      canvasMat, apronMat, steel, pad, ledMats, ropeMat, ropeGlow, bandMat,
    };
  }, [v]);
  useDisposeLater(() => {
    const b = built;
    [b.top, b.apron, b.posts, b.pads, b.steps, b.band, ...b.ledGeos, ...b.ropeGeos].forEach((g) => g.dispose());
    [b.canvasMat.map!, b.canvasMat, b.apronMat, b.steel, b.pad, b.ropeMat, b.ropeGlow, b.bandMat, ...b.ledMats].forEach((m) => m.dispose());
  }, [built]);
  const b = built;
  return (
    <group>
      <mesh geometry={b.top} material={[b.apronMat, b.apronMat, b.canvasMat, b.apronMat, b.apronMat, b.apronMat]} receiveShadow />
      <mesh geometry={b.apron} material={b.apronMat} receiveShadow />
      <mesh geometry={b.band} material={b.bandMat} />
      <mesh geometry={b.posts} material={b.steel} castShadow />
      <mesh geometry={b.pads} material={b.pad} castShadow />
      <mesh geometry={b.steps} material={b.steel} />
      {b.ledGeos.map((g, i) => <mesh key={i} geometry={g} material={b.ledMats[i]} />)}
      {b.ropeGeos.map((g, i) => <mesh key={i} geometry={g} material={i === 3 ? b.ropeGlow : b.ropeMat} />)}
    </group>
  );
}

/* ---------------------------------------------------------------- hall: floor, ringside, tiers, truss, screens, beams */
const HALL = 9;
export interface KoCrowdProps { bus: CrowdBus; seed: number; teamColors: string[]; muted: boolean; lite: boolean }
const HALL_BOUNDS = { w: HALL * 2 - 0.7, d: HALL * 2 - 0.7 };
function Hall({ v, low, screens, crowd }: { v: KoVenueStyle; low: boolean; screens: THREE.Texture | null; crowd: KoCrowdProps }) {
  const foot = useMemo(() => stadiumFootprint('hall', HALL_BOUNDS, { scale: 1, game: 'knockout', venue: v.id, lite: low }), [v, low]);
  const built = useMemo(() => {
    const floorMat = new THREE.MeshStandardMaterial({ color: v.floor, roughness: 0.35, metalness: 0.5 });
        // truss square above the ring + jumbotron
    const truss: THREE.BufferGeometry[] = [];
    const TY = 9.5, TS = 5.2;
    for (const [x0, z0, x1, z1] of [[-TS, -TS, TS, -TS], [TS, -TS, TS, TS], [TS, TS, -TS, TS], [-TS, TS, -TS, -TS]]) {
      for (const dy of [0, 0.5]) for (const dd of [-0.25, 0.25]) {
        const len = Math.hypot(x1 - x0, z1 - z0);
        const c = new THREE.CylinderGeometry(0.035, 0.035, len, 5); c.rotateZ(Math.PI / 2); c.rotateY(-Math.atan2(z1 - z0, x1 - x0));
        const nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
        c.translate((x0 + x1) / 2 + nx * dd, TY + dy, (z0 + z1) / 2 + nz * dd);
        truss.push(c.toNonIndexed());
      }
    }
    const cube = new THREE.BoxGeometry(3.6, 2.1, 3.6); cube.translate(0, TY + 2.3, 0); truss.push(cube.toNonIndexed());
    for (const g of truss) g.deleteAttribute('uv');
    const trussMat = new THREE.MeshStandardMaterial({ color: '#1a1d24', roughness: 0.5, metalness: 0.8 });
    // jumbotron screens (4 faces) + two big wall screens
    const scr: THREE.BufferGeometry[] = [];
    for (let s = 0; s < 4; s++) { const p = new THREE.PlaneGeometry(3.3, 1.8); p.translate(0, TY + 2.3, 1.81); p.rotateY((s * Math.PI) / 2); scr.push(p); }
    const wall: THREE.BufferGeometry[] = [];
    for (const s of [-1, 1]) { const p = new THREE.PlaneGeometry(8, 4.5); p.rotateY(s > 0 ? -Math.PI / 2 : Math.PI / 2); p.translate(s * (foot.back - 1.5), foot.top - 2.5, 0); wall.push(p); }
    const screenMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffffff').multiplyScalar(1.4), map: screens, toneMapped: false });
    // spotlight cans on the truss + additive light shafts
    const cans: THREE.Vector3[] = [];
    for (const [x, z] of [[-TS, -TS], [TS, -TS], [TS, TS], [-TS, TS], [0, -TS], [0, TS], [-TS, 0], [TS, 0]]) cans.push(new THREE.Vector3(x, TY - 0.2, z));
    const shaft = new THREE.CylinderGeometry(0.15, 1.6, 1, 20, 1, true); shaft.translate(0, -0.5, 0);
    const shaftMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color('#bcd2ff') }, uI: { value: 0.11 * v.haze } },
      vertexShader: `varying float vY; varying vec3 vN; varying vec3 vV; void main(){ vY = position.y; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uColor; uniform float uI; varying float vY; varying vec3 vN; varying vec3 vV; void main(){ float edge = pow(abs(dot(vN, vV)), 1.5); float fade = smoothstep(-1.0, -0.2, vY) * (1.0 - smoothstep(-0.25, 0.0, vY) * 0.5); gl_FragColor = vec4(uColor * uI * edge * fade * (1.0 + vY * 0.3), 1.0); }`,
    });
    const can = new THREE.CylinderGeometry(0.16, 0.22, 0.4, 10); can.deleteAttribute('uv');
    const canMat = new THREE.MeshStandardMaterial({ color: '#222', metalness: 0.7, roughness: 0.4 });
    const lensMat = new THREE.SpriteMaterial({ map: glowTex(), color: '#e8f0ff', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    return {
      floorMat, truss: mergeGeometries(truss)!, trussMat, screens: mergeGeometries(scr)!, wallScreens: mergeGeometries(wall)!, screenMat,
      cans, shaft, shaftMat, can, canMat, lensMat, TY,
    };
  }, [v, screens, foot]);
  useDisposeLater(() => {
    const b = built;
    [b.truss, b.screens, b.wallScreens, b.shaft, b.can].forEach((g) => g.dispose());
    [b.floorMat, b.trussMat, b.screenMat, b.shaftMat, b.canMat, b.lensMat].forEach((m) => m.dispose());
  }, [built]);
  const shaftRefs = useRef<(THREE.Mesh | null)[]>([]);
  useFrame((s) => {
    const t = s.clock.elapsedTime;
    shaftRefs.current.forEach((m, i) => { if (m) m.rotation.z = Math.sin(t * 0.3 + i) * 0.05; });
  });
  const b = built;
  return (
    <>
      <mesh rotation-x={-Math.PI / 2} material={b.floorMat} receiveShadow><planeGeometry args={[80, 80]} /></mesh>
      <Stadium bus={crowd.bus} game="knockout" venue={v.id} seed={crowd.seed} layout="hall" bounds={HALL_BOUNDS} scale={1} teamColors={crowd.teamColors}
        muted={crowd.muted} lite={crowd.lite} backdrop={false} />
      <mesh geometry={b.truss} material={b.trussMat} />
      <mesh geometry={b.screens} material={b.screenMat} />
      <mesh geometry={b.wallScreens} material={b.screenMat} />
      {b.cans.map((p, i) => {
        // aim each can at the ring centre
        const dir = new THREE.Vector3(0, RING_Y + 0.5, 0).sub(p);
        const len = dir.length();
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize());
        return (
          <group key={i} position={p} quaternion={q}>
            <mesh geometry={b.can} material={b.canMat} />
            <sprite scale={[0.9, 0.9, 1]} position={[0, -0.25, 0]} material={b.lensMat} />
            <mesh ref={(el) => { shaftRefs.current[i] = el; }} geometry={b.shaft} material={b.shaftMat} scale={[1, len, 1]} />
          </group>
        );
      })}
    </>
  );
}

/** Big-screen texture: 1024×256 canvas (tiny upload) redrawn ≤ 2 Hz by the stage with names + health. */
export class ScreenFeed {
  canvas: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
  private g: CanvasRenderingContext2D;
  private last = '';
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024; this.canvas.height = 576;
    this.g = this.canvas.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
  }
  draw(names: [string, string], colors: [string, string], health: [number, number], round: number, label: string) {
    const key = `${names}|${health.map((h) => Math.round(h * 50)).join()}|${round}|${label}`;
    if (key === this.last) return;
    this.last = key;
    const g = this.g, W = 1024, H = 576;
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#071022'); bg.addColorStop(0.5, '#0b0d14'); bg.addColorStop(1, '#22100a');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,0.04)';
    for (let y = 0; y < H; y += 6) g.fillRect(0, y, W, 2);
    g.textAlign = 'center';
    g.fillStyle = '#c8d0dc'; g.font = '600 40px Bahnschrift, Arial, sans-serif';
    g.fillText('PROXPLAY', W / 2, 78);
    g.fillStyle = '#ffffff'; g.font = '800 64px Bahnschrift, Arial, sans-serif';
    g.fillText(label || `ROUND ${round}`, W / 2, 170);
    for (let i = 0; i < 2; i++) {
      const x = i === 0 ? 40 : W / 2 + 20, w = W / 2 - 60;
      g.textAlign = i === 0 ? 'left' : 'right';
      g.fillStyle = colors[i]; g.font = '800 56px Bahnschrift, Arial, sans-serif';
      g.fillText(names[i].toUpperCase().slice(0, 16), i === 0 ? x : x + w, 330);
      g.fillStyle = '#1b2130'; g.fillRect(x, 370, w, 40);
      g.fillStyle = health[i] > 0.3 ? '#3fe07a' : '#ff4a2d';
      const hw = Math.max(0, Math.min(1, health[i])) * w;
      g.fillRect(i === 0 ? x : x + w - hw, 370, hw, 40);
      g.fillStyle = '#8a93a3'; g.font = '600 30px Bahnschrift, Arial, sans-serif';
      g.fillText(`HEALTH ${Math.round(health[i] * 100)}%`, i === 0 ? x : x + w, 455);
    }
    this.tex.needsUpdate = true;
  }
  dispose() { this.tex.dispose(); }
}

export function KnockoutVenue({ v, low, screens, crowd }: { v: KoVenueStyle; low: boolean; screens: THREE.Texture | null; crowd: KoCrowdProps }) {
  return (
    <>
      <color attach="background" args={[v.hall]} />
      <fog attach="fog" args={[v.hall, 18, 52]} />
      <RingStructure v={v} />
      <Hall v={v} low={low} screens={screens} crowd={crowd} />
    </>
  );
}
