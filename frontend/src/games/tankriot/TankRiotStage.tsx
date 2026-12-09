/**
 * ProxPlay Tank Riot 3D stage: the side view battlefield is a diorama, a sculpted cross section of earth
 * (deformable heightmap, layered strata cut faces) standing in a steel display tray inside a packed military
 * stadium bowl. Tanks, shells, shields and the plasma flood come from server frames; craters, crates, mines and
 * structures from world events (TrWorldModel). Effects are pooled (GPU particles, fireballs, shock rings, debris,
 * tracers); the camera director follows the active tank, the shell and the impact. One cinematic grade per venue.
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import {
  TR_CHASSIS_DEFS, TR_COLS, TR_DX, TR_GRAVITY, TR_MAX_SPEED, TR_WEAPON_DEFS, TR_WIND_ACCEL, TR_LASER_RANGE,
  type GameEvent, type TrWeaponId,
} from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup, precompile } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { glowTex } from '../../three/materials';
import { useDisposeLater } from '../common/dispose';
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import { DeferredEnv, FormerSet, type Former } from '../common/env';
import type { GameSource } from '../common/source';
import { cleanName } from '../common/hudkit';
import { createCrowdBus, matchSeed, pickVenue, type CrowdBus } from '../common/stadium';
import { TRF, TRG, TRP, TRS, TR_WEAPONS, TrWorldModel, WEAPON_HEX, isTeamMode, loadoutOf, tankColor, trField, trGlobal } from './frames';
import { BARREL_LEN, PIVOT_Y, TankModel, makeTankKit, type TankKit } from './tankModel';
import { BOTTOM, Terrain, W, ZD } from './terrain';
import { buildProp, makePropKit, type PropBuild, type PropKit } from './props';
import { Booms, Debris, ProjMesh, Tracer, weatherPoints } from './fx';
import { trLook, type TrLook } from './look';
import { TankRiotVenue, type TrVenueFx } from './TankRiotVenue';

export { TANKRIOT_CAMERAS } from '../cameras';

const OX = -W / 2;          // battlefield centred on the stadium origin
const STADIUM_Y = -11.6;
const MAX_PROJ = 5;

function textSprite(w: number, h: number) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.renderOrder = 30;
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true })!, tex, mat, sprite };
}

/** supply crate side: stencilled steel case per kind */
function crateTex(kind: string): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = kind === 'repair' ? '#2e4a36' : kind === 'shield' ? '#25384e' : '#4a4232'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 6; g.strokeRect(5, 5, 118, 118);
  g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 2; g.strokeRect(12, 12, 104, 104);
  g.fillStyle = 'rgba(240,240,232,0.85)';
  if (kind === 'repair') { g.fillRect(52, 30, 24, 68); g.fillRect(30, 52, 68, 24); }
  else if (kind === 'shield') { g.beginPath(); g.moveTo(64, 28); g.lineTo(96, 40); g.lineTo(92, 74); g.lineTo(64, 100); g.lineTo(36, 74); g.lineTo(32, 40); g.closePath(); g.fill(); }
  else { for (let k = 0; k < 3; k++) { g.fillRect(36 + k * 22, 46, 14, 50); g.beginPath(); g.moveTo(36 + k * 22, 46); g.lineTo(43 + k * 22, 30); g.lineTo(50 + k * 22, 46); g.fill(); } }
  for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.25})`; g.fillRect(Math.random() * 128, Math.random() * 128, 2 + Math.random() * 6, 1 + Math.random() * 2); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/* ---------------------------------------------------------------- fx handles */
interface Fx { sparks: ParticlesHandle | null; fire: ParticlesHandle | null; smoke: ParticlesHandle | null; dirt: ParticlesHandle | null }
const C = {
  fire: new THREE.Color('#ffa040'), hot: new THREE.Color('#fff2c8'), smoke: new THREE.Color('#2e2c2a'), lightSmoke: new THREE.Color('#9a968e'),
  dirt: new THREE.Color('#4a3a2a'), spark: new THREE.Color('#ffd27a'), shield: new THREE.Color('#4ae3ff'), heal: new THREE.Color('#3dffb0'),
  plasma: new THREE.Color('#ff3ad8'), wind: new THREE.Color('#c8e6ff'), ember: new THREE.Color('#ff6a1a'),
};

/* ---------------------------------------------------------------- the battlefield rig */
interface TankRig { model: TankModel; shield: THREE.Mesh; plate: ReturnType<typeof textSprite>; plateKey: string; plateT: number; flash: number; dead: boolean; color: string; health: number }
interface Flight { x: number; y: number; prevX: number; prevY: number; kind: number }
interface FloatText { s: ReturnType<typeof textSprite>; t: number; x: number; y: number }
interface Boom { x: number; y: number; t: number; r: number; big: boolean }
interface Structure { id: number; prop: PropBuild; alive: boolean; fall: number; dir: number; y0: number }

class Battlefield {
  root = new THREE.Group();
  world: TrWorldModel;
  terrain: Terrain;
  tanks: TankRig[] = [];
  booms: Boom[] = [];
  shake = 0;
  /** FX time scale (slow motion after a kill) */
  slow = 0;
  /** set by the director: >1 when the camera is far */
  viewScale = 1;
  private kit: TankKit;
  private propKit: PropKit;
  private structures: Structure[] = [];
  private projs: ProjMesh[] = [];
  private tracers: Tracer[] = [];
  private projKit = { geos: [] as THREE.BufferGeometry[], mats: [] as THREE.Material[] };
  private flights: Flight[] = [];
  private fxBooms: Booms;
  private debris: Debris;
  private weather: THREE.Points;
  private arc: THREE.Points;
  private arcGeo = new THREE.BufferGeometry();
  private arcMat: THREE.PointsMaterial;
  private arcT = -99;
  private beam: THREE.Mesh; private beamGlow: THREE.Mesh;
  private beamMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd6f6').multiplyScalar(4), transparent: true, opacity: 0, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending });
  private beamGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff3ad8').multiplyScalar(2), transparent: true, opacity: 0, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending });
  private beamT = -99;
  private crates = new Map<number, THREE.Group>();
  private crateGeo = new THREE.BoxGeometry(1.2, 1.2, 1.2);
  private crateFrame = new THREE.BoxGeometry(1.3, 0.14, 1.3);
  private crateBand = new THREE.BoxGeometry(1.24, 0.1, 1.24);
  private chute: THREE.BufferGeometry;
  private cord = new THREE.CylinderGeometry(0.015, 0.015, 1, 4);
  private crateTex: Record<string, THREE.CanvasTexture> = { repair: crateTex('repair'), ammo: crateTex('ammo'), shield: crateTex('shield') };
  private crateMats: Record<string, THREE.MeshStandardMaterial>;
  private frameMat = new THREE.MeshStandardMaterial({ color: '#2a2d33', roughness: 0.4, metalness: 0.8 });
  private bandMats: Record<string, THREE.MeshStandardMaterial> = {
    repair: new THREE.MeshStandardMaterial({ color: '#000', emissive: new THREE.Color('#3dffb0'), emissiveIntensity: 2.4 }),
    ammo: new THREE.MeshStandardMaterial({ color: '#000', emissive: new THREE.Color('#ffb02d'), emissiveIntensity: 2.4 }),
    shield: new THREE.MeshStandardMaterial({ color: '#000', emissive: new THREE.Color('#4ae3ff'), emissiveIntensity: 2.4 }),
  };
  private chuteMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  private cordMat = new THREE.MeshBasicMaterial({ color: '#c8ccd2' });
  private mines = new Map<number, THREE.Group>();
  private mineGeo = new THREE.CylinderGeometry(0.42, 0.5, 0.18, 14);
  private mineLight = new THREE.SphereGeometry(0.09, 8, 6);
  private mineMat = new THREE.MeshStandardMaterial({ color: '#2a2e36', roughness: 0.4, metalness: 0.7 });
  private mineLed = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff3b2d').multiplyScalar(3), toneMapped: false });
  private mineHalo = new THREE.SpriteMaterial({ map: glowTex(), color: new THREE.Color('#ff3b2d').multiplyScalar(2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  private flood: THREE.Mesh;
  private floodFront: THREE.Mesh;
  private floodMat: THREE.ShaderMaterial;
  private light = new THREE.PointLight('#ffb067', 0, 46, 1.6);
  private lightT = -99;
  private shieldGeo = new THREE.SphereGeometry(2.4, 28, 18);
  private floats: FloatText[] = [];
  private floatIdx = 0;
  private windAcc = 0;
  private lastVersion = -1;
  private tmp = new THREE.Vector3();
  private warm: THREE.Group;
  private warmSprite: ReturnType<typeof textSprite>;
  private warmT = 0;
  /** black smoke reads as a hole in a bright sky: tint it towards the venue haze by daylight */
  private smokeCol: THREE.Color;
  constructor(private source: GameSource, private shadows: boolean, private fx: Fx, private bus: CrowdBus, private look: TrLook, private low: boolean, private venueFx: TrVenueFx) {
    this.smokeCol = C.smoke.clone().lerp(new THREE.Color(look.fog.color), (1 - look.night) * 0.5);
    this.kit = makeTankKit();
    this.propKit = makePropKit(look);
    this.world = new TrWorldModel(source);
    this.world.sync();
    this.terrain = new Terrain(this.world.h, look, shadows, low);
    this.root.position.x = OX;
    this.root.add(this.terrain.root);
    // structures
    for (const s of this.world.structures) {
      const prop = buildProp(s.kind, s.x0, s.x1, s.base, s.top, look, this.propKit, shadows);
      this.root.add(prop.group, prop.rubble);
      this.structures.push({ id: s.id, prop, alive: s.hp > 0, fall: 0, dir: (s.id % 2) * 2 - 1, y0: prop.group.position.y });
    }
    // tanks
    const parts = source.participants;
    for (let i = 0; i < parts.length; i++) {
      const color = tankColor(source, i);
      const own = loadoutOf(parts[i].loadout, i);
      // FFA colour clash: the hull takes the distinct colour too (team modes keep liveries + team accents)
      const l = !isTeamMode(source) && color !== own.colorPrimary ? { ...own, colorPrimary: color } : own;
      const model = new TankModel(this.kit, l, color, shadows, i + 1);
      const shieldMat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: new THREE.Color(color).lerp(C.shield, 0.5) }, uA: { value: 0 }, uTime: { value: 0 } },
        vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); vP = position; gl_Position = projectionMatrix*mv; }',
        fragmentShader: `uniform vec3 uColor; uniform float uA; uniform float uTime; varying vec3 vN; varying vec3 vV; varying vec3 vP;
          void main(){ float f = pow(1.0-abs(dot(vN,vV)), 2.4);
            vec2 h = vec2(atan(vP.z, vP.x) * 4.0, vP.y * 3.4); vec2 g = abs(fract(h + vec2(0.5 * floor(h.y), 0.0)) - 0.5);
            float hex = smoothstep(0.42, 0.5, max(g.x, g.y));
            float scan = smoothstep(0.9, 1.0, sin(vP.y * 2.0 - uTime * 4.0));
            gl_FragColor = vec4(uColor*(0.35+f*2.4+hex*0.8+scan*0.8), (0.04+f*0.8+hex*0.18+scan*0.15)*uA); }`,
      });
      const shield = new THREE.Mesh(this.shieldGeo, shieldMat);
      shield.position.y = 1.1; shield.visible = false;
      model.root.add(shield);
      const plate = textSprite(320, 96);
      plate.sprite.scale.set(5.2, 1.56, 1);
      plate.sprite.position.set(0, 4.4, 0);
      model.root.add(plate.sprite);
      this.root.add(model.root);
      this.tanks.push({ model, shield, plate, plateKey: '', plateT: -99, flash: 0, dead: false, color, health: 100 });
    }
    // projectiles: meshes + tracer ribbons
    const projMat: Record<string, THREE.Material> = {};
    const pm = (w: string) => {
      if (!projMat[w]) {
        const col = w === 'flame' ? '#ffb050' : WEAPON_HEX[w] ?? '#ffffff';
        projMat[w] = new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(w === 'flame' ? 3 : 2.4), toneMapped: false, transparent: w === 'flame', blending: w === 'flame' ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: w !== 'flame' });
        this.projKit.mats.push(projMat[w]);
      }
      return projMat[w];
    };
    for (let i = 0; i < MAX_PROJ; i++) {
      const p = new ProjMesh(this.projKit, pm);
      this.projs.push(p); this.root.add(p.root);
      const t = new Tracer(); this.tracers.push(t); this.root.add(t.mesh);
      this.flights.push({ x: 0, y: 0, prevX: 0, prevY: 0, kind: 0 });
    }
    this.fxBooms = new Booms(low ? 4 : 6, low);
    this.root.add(this.fxBooms.root);
    this.debris = new Debris(low ? 60 : 120, shadows);
    this.root.add(this.debris.mesh);
    this.weather = weatherPoints(look.weather, low ? 500 : 1400);
    this.root.add(this.weather);
    // arc preview
    this.arcGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(90 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.arcGeo.setDrawRange(0, 0);
    this.arcMat = new THREE.PointsMaterial({ size: 0.42, map: dotTexture, transparent: true, depthWrite: false, opacity: 0, color: '#ffffff', blending: THREE.AdditiveBlending, toneMapped: false });
    this.arc = new THREE.Points(this.arcGeo, this.arcMat);
    this.arc.frustumCulled = false;
    this.root.add(this.arc);
    // laser beam: hot core + magenta glow
    const bg = new THREE.CylinderGeometry(0.07, 0.07, 1, 8, 1, true); bg.translate(0, 0.5, 0);
    const bgg = new THREE.CylinderGeometry(0.32, 0.32, 1, 10, 1, true); bgg.translate(0, 0.5, 0);
    this.beam = new THREE.Mesh(bg, this.beamMat);
    this.beamGlow = new THREE.Mesh(bgg, this.beamGlowMat);
    this.beam.visible = this.beamGlow.visible = false;
    this.root.add(this.beam, this.beamGlow);
    // parachute canopy: striped dome
    {
      const g = new THREE.SphereGeometry(1.5, 16, 6, 0, Math.PI * 2, 0, Math.PI * 0.42);
      g.scale(1, 0.75, 1);
      const pos = g.getAttribute('position'); const col = new Float32Array(pos.count * 3);
      const a = new THREE.Color('#e8ecf2'), b = new THREE.Color('#d9532a');
      for (let i = 0; i < pos.count; i++) { const k = Math.floor(((Math.atan2(pos.getZ(i), pos.getX(i)) / (Math.PI * 2)) + 1) * 8) % 2; const c = k ? a : b; col.set([c.r, c.g, c.b], i * 3); }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      this.chute = g;
    }
    this.crateMats = Object.fromEntries(Object.entries(this.crateTex).map(([k, t]) => [k, new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, metalness: 0.4 })]));
    // plasma flood
    this.floodMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uA: { value: 0 } },
      vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }',
      fragmentShader: `uniform float uTime; uniform float uA; varying vec2 vUv; varying vec3 vW;
        void main(){ float a = sin(vW.x*0.35+uTime*1.7)*0.5+0.5; float b = sin(vW.x*1.3-vW.z*0.9-uTime*2.3)*0.5+0.5; float c = sin(vW.z*0.7+uTime*0.9+vW.x*0.12)*0.5+0.5;
        vec3 col = mix(vec3(0.55,0.05,0.75), vec3(1.0,0.22,0.85), a*b) + vec3(0.3,0.9,1.0)*pow(c*b,6.0)*0.8;
        gl_FragColor = vec4(col*1.6, (0.55+0.3*a)*uA); }`,
    });
    const fg = new THREE.PlaneGeometry(W + 4, 2 * ZD + 2, 64, 8);
    fg.rotateX(-Math.PI / 2);
    this.flood = new THREE.Mesh(fg, this.floodMat);
    this.flood.position.x = W / 2;
    this.flood.visible = false;
    const ffg = new THREE.PlaneGeometry(W + 4, 1, 32, 1);
    ffg.translate(0, -0.5, 0);
    this.floodFront = new THREE.Mesh(ffg, this.floodMat);
    this.floodFront.position.set(W / 2, 0, ZD + 1.01);
    this.floodFront.visible = false;
    this.root.add(this.flood, this.floodFront);
    this.light.position.set(0, 0, 4);
    this.root.add(this.light);
    // shader pre-warm: one visible copy of every lazily used material far below the field, so <Warmup> compiles
    // them up front instead of hitching on the first crate, mine, laser, shield, flood, boom or damage number
    this.warm = new THREE.Group();
    this.warm.position.set(W / 2, -400, 0);
    this.warm.add(new THREE.Mesh(this.crateGeo, this.crateMats.ammo), new THREE.Mesh(this.crateFrame, this.frameMat), new THREE.Mesh(this.chute, this.chuteMat), new THREE.Mesh(this.cord, this.cordMat),
      new THREE.Mesh(this.mineGeo, this.mineMat), new THREE.Mesh(this.mineLight, this.mineLed), new THREE.Sprite(this.mineHalo), new THREE.Mesh(bg, this.beamMat), new THREE.Mesh(bgg, this.beamGlowMat), new THREE.Mesh(fg, this.floodMat));
    for (const m of Object.values(this.bandMats)) this.warm.add(new THREE.Mesh(this.crateBand, m));
    for (const m of this.projKit.mats) this.warm.add(new THREE.Mesh(this.cord, m));
    if (this.tanks[0]) this.warm.add(new THREE.Mesh(this.shieldGeo, this.tanks[0].shield.material as THREE.Material));
    const ws = textSprite(8, 8); this.warmSprite = ws; this.warm.add(ws.sprite);
    this.root.add(this.warm);
    this.fxBooms.warm(true);
    const t0 = this.tracers[0]; t0.mesh.visible = true;
  }

  private muzzleOf(slot: number, frame: number[]) {
    const x = trField(frame, slot, TRF.X), y = trField(frame, slot, TRF.Y), a = trField(frame, slot, TRF.Aim);
    const L = this.tanks[slot]?.model.gunLength ?? BARREL_LEN;
    return { x: x + Math.cos(a) * L, y: y + PIVOT_Y + Math.sin(a) * L, a };
  }

  /** spectator aid: the arc the shooter asked for with the CURRENT wind (the hidden gust can still bend it) */
  private previewArc(slot: number, weapon: TrWeaponId, angle: number, power: number, frame: number[]) {
    const n = this.source.participants.length;
    const ch = TR_CHASSIS_DEFS[loadoutOf(this.source.participants[slot]?.loadout, slot).chassis];
    const w = TR_WEAPON_DEFS[weapon];
    const pos = this.arcGeo.getAttribute('position') as THREE.BufferAttribute;
    const a = (angle * Math.PI) / 180;
    const x0 = trField(frame, slot, TRF.X), y0 = trField(frame, slot, TRF.Y);
    let x = x0 + Math.cos(a) * BARREL_LEN, y = y0 + PIVOT_Y + Math.sin(a) * BARREL_LEN;
    let cnt = 0;
    if (weapon === 'laser') {
      for (let d = 0; d <= TR_LASER_RANGE && cnt < 90; d += 1.2) pos.setXYZ(cnt++, x + Math.cos(a) * d, y + Math.sin(a) * d, 0.2);
    } else if (weapon !== 'shield') {
      const v = (power / 100) * TR_MAX_SPEED * ch.power * w.speed;
      let vx = Math.cos(a) * v, vy = Math.sin(a) * v;
      const ax = trGlobal(frame, n, TRG.Wind) * TR_WIND_ACCEL * w.wind, g = TR_GRAVITY * w.gravity;
      const dt = 1 / 30;
      for (let k = 0; k < 900 && cnt < 90; k++) {
        vx += ax * dt; vy -= g * dt; x += vx * dt; y += vy * dt;
        if (k % 3 === 0) pos.setXYZ(cnt++, x, y, 0.2);
        if (x < -2 || x > W + 2 || y < -4) break;
        if (x >= 0 && x <= W && y <= this.groundAt(x)) break;
      }
    }
    pos.needsUpdate = true;
    this.arcGeo.setDrawRange(0, cnt);
    this.arcMat.color.set(WEAPON_HEX[weapon] ?? '#ffffff');
  }
  groundAt(x: number) {
    const h = this.world.h;
    const f = Math.max(0, Math.min(TR_COLS - 1.001, x / TR_DX));
    const i = Math.floor(f);
    return h[i] + (h[i + 1] - h[i]) * (f - i);
  }
  surface(x: number, yRef = 99) {
    let g = this.groundAt(x);
    for (const s of this.world.structures) if (s.hp > 0 && x >= s.x0 && x <= s.x1 && s.top <= yRef + 0.6 && s.top > g) g = s.top;
    return g;
  }

  private explosion(x: number, y: number, r: number, wt: number, weapon?: string, big = false) {
    const I = Math.min(1.7, r / 4.2) * (0.6 + 0.4 * wt);
    const z = 0;
    const f = this.fx;
    const tint = weapon === 'laser' ? '#ff4ad8' : weapon === 'mine' ? '#ff5a3a' : '#ff8a2a';
    const ground = Math.min(y, this.groundAt(Math.max(0, Math.min(W, x))));
    this.fxBooms.trigger(x, y, ground, Math.max(1.4, r * 0.8) * (big ? 1.5 : 1), tint);
    f.fire?.emit({ n: Math.round(24 * I + 8), x, y, z, jitter: 0.35 * r, jitterY: 0.3 * r, spread: 3.4 * I + 1, up: 3 * I, life: 0.6, lifeVar: 0.35, size: 1.4 * I + 0.5, size1: 0.2, gravity: -2.4, drag: 2.2, color: weapon === 'laser' ? C.plasma : C.fire, colorVar: 0.2 });
    f.sparks?.emit({ n: Math.round(60 * I + 14), x, y, z, jitter: 0.3, spread: 15 * I + 4, up: 7 * I, life: 0.9, lifeVar: 0.4, size: 0.09, size1: 0.03, gravity: 18, drag: 0.6, color: C.spark, colorVar: 0.25 });
    f.dirt?.emit({ n: Math.round(40 * I + 10), x, y: y + 0.2, z, jitter: 0.5 * r, spread: 6 * I + 2, up: 9 * I + 2, life: 1.6, lifeVar: 0.5, size: 0.3, size1: 0.2, sizeVar: 0.5, gravity: 22, drag: 0.4, color: C.dirt, colorVar: 0.3, alpha: 1, spin: 6 });
    // dust skirt rolling out along the ground + the tall smoke column
    f.smoke?.emit({ n: Math.round(14 * I + 6), x, y: ground + 0.4, z, jitter: 0.8, spread: 5.5 * I, up: 0.3, life: 2.6, lifeVar: 0.8, size: 1.2, size1: 4.5 * I + 1.5, gravity: -0.1, drag: 2.4, color: C.dirt.clone().lerp(C.lightSmoke, 0.5), alpha: 0.45, spin: 0.6 });
    f.smoke?.emit({ n: Math.round(16 * I + 6), x, y: y + 0.6, z, jitter: 0.6 * r, jitterY: 0.5, spread: 1.6, up: 3.2 * I, life: 4.2, lifeVar: 1.3, size: 1.8 * I + 0.8, size1: 6.5 * I + 2, gravity: -0.8, drag: 1.3, color: weapon === 'laser' ? C.lightSmoke : this.smokeCol, alpha: 0.55, spin: 0.5 });
    this.debris.burst(x, y, Math.round(8 + 10 * I), 6 + 5 * I, new THREE.Color(this.look.soil[0]), new THREE.Color(this.look.rock));
    this.light.position.set(x, y + 1.6, 3.5);
    this.light.color.set(tint);
    this.light.intensity = 0;
    this.lightT = 0;
    this.light.userData.peak = 1200 * I;
    this.shake = Math.min(1.3, this.shake + 0.4 * I);
    this.booms.push({ x, y, t: this.source.t, r, big });
    if (this.booms.length > 8) this.booms.shift();
  }

  private floatText(text: string, color: string, x: number, y: number) {
    let ft = this.floats[this.floatIdx];
    if (!ft) {
      const s = textSprite(256, 96);
      s.sprite.scale.set(3.6, 1.35, 1);
      this.root.add(s.sprite);
      ft = { s, t: 99, x: 0, y: 0 };
      this.floats[this.floatIdx] = ft;
    }
    this.floatIdx = (this.floatIdx + 1) % 8;
    const g = ft.s.ctx;
    g.clearRect(0, 0, 256, 96);
    g.font = 'italic 900 66px "Big Shoulders Display", "Arial Black", Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 10; g.strokeStyle = 'rgba(5,6,10,0.92)'; g.strokeText(text, 128, 50);
    g.fillStyle = color; g.fillText(text, 128, 50);
    ft.s.tex.needsUpdate = true;
    ft.t = 0; ft.x = x; ft.y = y;
    ft.s.sprite.visible = true;
  }

  private headline(text: string, sub: string, color: string) {
    this.venueFx.headline = text; this.venueFx.sub = sub; this.venueFx.hcolor = color; this.venueFx.flash = 1;
  }

  onEvent(e: GameEvent, frame: number[]) {
    const teamOf = (s: number) => this.source.participants[s]?.team ?? -1;
    const nameOf = (s: number) => cleanName(this.source.participants[s]?.name ?? '');
    switch (e.type) {
      case 'aim': this.previewArc(e.slot as number, e.weapon as TrWeaponId, e.angle as number, e.power as number, frame); this.arcT = 0; break;
      case 'fire': {
        const s = e.slot as number;
        const m = this.muzzleOf(s, frame);
        if (this.tanks[s]?.model) this.tanks[s].model.recoil = 1;
        const vx = Math.cos(m.a) * 7, vy = Math.sin(m.a) * 7;
        const laser = e.weapon === 'laser';
        this.fx.fire?.emit({ n: 18, x: m.x, y: m.y, z: 0, vx, vy, spread: 2.8, life: 0.22, size: 1.0, size1: 0.1, drag: 3, color: laser ? C.plasma : C.fire });
        this.fx.sparks?.emit({ n: 16, x: m.x, y: m.y, z: 0, vx: vx * 1.6, vy: vy * 1.6, spread: 4, life: 0.35, size: 0.07, gravity: 6, color: C.spark });
        this.fx.smoke?.emit({ n: 14, x: m.x, y: m.y, z: 0, vx: vx * 0.45, vy: vy * 0.45, spread: 1.4, up: 0.9, life: 2.6, size: 0.6, size1: 3.2, drag: 1.6, gravity: -0.3, color: C.lightSmoke, alpha: 0.5 });
        // ground blast under the tank
        const tx = trField(frame, s, TRF.X), ty = trField(frame, s, TRF.Y);
        this.fx.smoke?.emit({ n: 10, x: tx, y: ty + 0.2, z: 0, jitter: 1.4, spread: 4, up: 0.4, life: 1.6, size: 0.8, size1: 2.6, drag: 2.6, color: C.dirt.clone().lerp(C.lightSmoke, 0.5), alpha: 0.4 });
        this.fx.dirt?.emit({ n: 12, x: tx, y: ty + 0.1, z: 0, jitter: 1.4, spread: 2.5, up: 1.8, life: 0.9, size: 0.18, gravity: 14, color: C.dirt });
        this.light.position.set(m.x, m.y, 2.5); this.light.color.set(laser ? '#ff4ad8' : '#ffb067'); this.lightT = 0.35; this.light.userData.peak = 500;
        this.shake = Math.min(1, this.shake + 0.18);
        this.arcT = Math.min(this.arcT, 0.01);
        this.bus.setTension(0.6);
        break;
      }
      case 'split': this.fx.sparks?.emit({ n: 40, x: e.x as number, y: e.y as number, z: 0, spread: 7, life: 0.5, size: 0.1, gravity: 6, color: C.spark }); this.fx.fire?.emit({ n: 8, x: e.x as number, y: e.y as number, z: 0, spread: 2, life: 0.25, size: 1, size1: 0.1, color: C.fire }); break;
      case 'laser': {
        const x0 = e.x0 as number, y0 = e.y0 as number, x1 = e.x1 as number, y1 = e.y1 as number;
        const len = Math.hypot(x1 - x0, y1 - y0);
        for (const b of [this.beam, this.beamGlow]) { b.position.set(x0, y0, 0.2); b.scale.set(1, len, 1); b.rotation.z = Math.atan2(y1 - y0, x1 - x0) - Math.PI / 2; b.visible = true; }
        this.beamT = 0;
        this.fx.sparks?.emit({ n: 70, x: x1, y: y1, z: 0, spread: 10, up: 3, life: 0.6, size: 0.08, gravity: 10, color: C.plasma, colorVar: 0.2 });
        this.fx.fire?.emit({ n: 12, x: x1, y: y1, z: 0, spread: 2, life: 0.3, size: 1.3, size1: 0.2, color: C.plasma });
        this.shake = Math.min(1, this.shake + 0.3);
        break;
      }
      case 'impact': this.explosion(e.x as number, e.y as number, e.r as number || 3, 1, e.weapon as string); this.arcT = Math.max(this.arcT, 0.6); break;
      case 'crater': this.terrain.addScorch(e.x as number, e.r as number, e.t); break;
      case 'damage': {
        const s = e.slot as number, by = e.by as number, amt = e.amount as number;
        const tk = this.tanks[s];
        if (!tk) break;
        tk.flash = 1;
        const x = trField(frame, s, TRF.X), y = trField(frame, s, TRF.Y);
        if (amt > 0) this.floatText(`${Math.round(amt)}`, (e.kind === 'hazard' ? '#ff6ae6' : e.kind === 'fall' ? '#c8d0dc' : e.kind === 'direct' ? '#ffd27a' : '#ffffff'), x, y + 3.4);
        else if ((e.absorbed as number) > 0) this.floatText('BLOCKED', '#4ae3ff', x, y + 3.4);
        if (amt > 0) this.fx.sparks?.emit({ n: 26, x, y: y + 1, z: 0, jitter: 0.6, spread: 7, up: 3, life: 0.5, size: 0.07, gravity: 12, color: C.spark });
        if (by >= 0 && by !== s && teamOf(by) !== teamOf(s) && amt > 0) this.bus.cue('cheer', Math.min(1, 0.35 + amt / 40), teamOf(by));
        if (e.kind === 'direct' && amt >= 20) { this.headline('DIRECT HIT', nameOf(by), '#ffd27a'); this.slow = Math.max(this.slow, 0.55); }
        break;
      }
      case 'near_miss': this.bus.cue('gasp', 0.75); break;
      case 'shield_up': { const s = e.slot as number; const x = trField(frame, s, TRF.X), y = trField(frame, s, TRF.Y); this.fx.sparks?.emit({ n: 50, x, y: y + 1, z: 0, jitter: 2, spread: 2, up: 1, life: 0.9, size: 0.08, gravity: -2, color: C.shield }); this.bus.cue('applause', 0.4, teamOf(s)); break; }
      case 'destroyed': {
        const x = e.x as number, y = e.y as number;
        this.explosion(x, y + 1, 7, 1, undefined, true);
        this.fx.fire?.emit({ n: 50, x, y: y + 1, z: 0, jitter: 1.5, spread: 7, up: 10, life: 1.2, size: 1.7, size1: 0.3, gravity: 6, drag: 1, color: C.fire, colorVar: 0.3 });
        this.debris.burst(x, y + 1, 18, 11, new THREE.Color('#3a3634'), new THREE.Color(this.tanks[e.slot as number]?.color ?? '#888888'));
        const by = e.by as number;
        this.bus.cue('cheer', 1, by >= 0 ? teamOf(by) : undefined);
        this.headline(e.reason === 'out_of_bounds' ? 'OFF THE MAP' : 'TANK DOWN', nameOf(e.slot as number), '#ff632d');
        this.slow = 1;
        this.shake = Math.min(1.6, this.shake + 0.5);
        break;
      }
      case 'structure': if (e.destroyed) {
        const s = this.world.structures.find((q) => q.id === e.id);
        if (s) {
          const cx = (s.x0 + s.x1) / 2, cy = (s.base + s.top) / 2;
          this.fx.dirt?.emit({ n: 90, x: cx, y: cy, z: 0, jitter: (s.x1 - s.x0) / 2 + 0.5, jitterY: (s.top - s.base) / 2, spread: 7, up: 6, life: 1.8, size: 0.45, sizeVar: 0.6, gravity: 20, drag: 0.3, color: new THREE.Color('#6a6660'), colorVar: 0.2, spin: 5 });
          this.fx.smoke?.emit({ n: 30, x: cx, y: cy, z: 0, jitter: 2.4, spread: 2.4, up: 1, life: 4.5, size: 2, size1: 8, gravity: -0.4, drag: 1.2, color: new THREE.Color('#5a5650'), alpha: 0.5 });
          this.debris.burst(cx, cy, 22, 8, new THREE.Color('#7a7670'), new THREE.Color('#4a4e56'));
          this.shake = Math.min(1.3, this.shake + 0.6); this.bus.cue('gasp', 0.9);
          this.headline('STRUCTURE DOWN', s.kind === 'pylon' ? 'COMMS TOWER' : 'BUNKER', '#c8d0dc');
        }
      } break;
      case 'crate_pick': { const s = e.slot as number; const x = trField(frame, s, TRF.X), y = trField(frame, s, TRF.Y); this.fx.sparks?.emit({ n: 40, x, y: y + 1.4, z: 0, jitter: 0.8, spread: 3, up: 3, life: 0.9, size: 0.09, gravity: 4, color: e.kind === 'repair' ? C.heal : e.kind === 'shield' ? C.shield : C.spark }); this.floatText(e.kind === 'repair' ? '+25' : e.kind === 'shield' ? '+SHIELD' : `+${String(e.weapon ?? 'AMMO').toUpperCase()}`, e.kind === 'repair' ? '#3dffb0' : '#ffd27a', x, y + 4.2); this.bus.cue('applause', 0.35, teamOf(s)); break; }
      case 'sudden_death': this.bus.cue('gasp', 0.8); this.headline('SUDDEN DEATH', 'THE FLOOD RISES', '#ff6ae6'); break;
      case 'win': this.bus.cue('victory', 1, typeof e.team === 'number' ? e.team as number : undefined); break;
      case 'turn': this.arcT = -99; break;
    }
  }

  update(dt: number, fdt: number, frame: number[], wall: number) {
    const n = this.source.participants.length;
    if (this.warm.parent && (this.warmT += Math.max(dt, 0.016)) > 6) { this.root.remove(this.warm); this.fxBooms.warm(false); }
    const ok = frame.length >= n * TRS;
    // dev only: key art renders hide the in scene labels (name plates, damage numbers)
    const clean = import.meta.env.DEV && !!(window as unknown as { __trClean?: boolean }).__trClean;
    this.terrain.setTime(this.source.t);
    // world model -> terrain
    this.world.sync();
    if (this.world.version !== this.lastVersion) {
      const d = this.world.consumeDirty();
      if (d && d[0] === 0 && d[1] === TR_COLS - 1) { this.terrain.resetScorch(); for (const c of this.world.craters) this.terrain.addScorch(c.x, c.r, this.source.t - c.t > 8 ? -1 : c.t); }
      this.terrain.write(this.world.h, d ? d[0] : 0, d ? d[1] : TR_COLS - 1);
      this.lastVersion = this.world.version;
    }
    for (const st of this.structures) {
      const alive = (this.world.structures.find((s) => s.id === st.id)?.hp ?? 1) > 0;
      const g = st.prop.group;
      if (alive) { st.fall = 0; g.visible = true; g.rotation.z = 0; g.position.y = st.y0; st.prop.rubble.visible = false; }
      else if (st.alive) { st.fall = 0.001; }
      st.alive = alive;
      if (!alive) {
        st.fall = Math.min(1.2, st.fall + fdt);
        const u = Math.min(1, st.fall / 0.9);
        g.rotation.z = st.dir * u * u * 0.9;
        g.position.y = st.y0 - u * u * 6;
        g.visible = u < 1;
        st.prop.rubble.visible = true;
      }
      if (st.prop.beacon) st.prop.beacon.visible = Math.sin(wall * 4 + st.id) > 0.2;
    }
    // tanks
    let minHealth = 100, alive = 0;
    for (let s = 0; s < n; s++) {
      const tk = this.tanks[s];
      const x = ok ? trField(frame, s, TRF.X) : 10 + s * 30, y = ok ? trField(frame, s, TRF.Y) : 10;
      const dead = ok && trField(frame, s, TRF.Alive) < 0.5;
      const health = ok ? trField(frame, s, TRF.Health) : 100;
      const shield = ok ? trField(frame, s, TRF.Shield) : 0;
      const active = ok && trField(frame, s, TRF.Active) > 0.5;
      tk.health = health;
      if (!dead) { alive++; minHealth = Math.min(minHealth, health); }
      if (dead !== tk.dead) { tk.dead = dead; tk.model.wreck(dead); }
      tk.model.pose(x, y, ok ? trField(frame, s, TRF.Tilt) : 0, ok ? trField(frame, s, TRF.Aim) : Math.PI / 4, dt);
      tk.flash = Math.max(0, tk.flash - dt * 3);
      tk.model.hullMat.emissive.setRGB(tk.flash * 0.9, tk.flash * 0.25, tk.flash * 0.1);
      tk.model.turretMat.emissive.copy(tk.model.hullMat.emissive);
      const sm = tk.shield.material as THREE.ShaderMaterial;
      sm.uniforms.uA.value += ((shield > 0 && !dead ? 1 : 0) - sm.uniforms.uA.value) * Math.min(1, dt * 6);
      sm.uniforms.uTime.value = wall;
      tk.shield.visible = sm.uniforms.uA.value > 0.02;
      // damage states: smoke when hurt, flames when critical, burning wreck
      if (fdt > 0) {
        const smokeRate = dead ? 7 : health < 45 ? (45 - health) / 9 : 0;
        if (smokeRate > 0 && Math.random() < fdt * smokeRate) this.fx.smoke?.emit({ n: 1, x: x - 0.3, y: y + 1.3, z: 0, jitter: 0.5, spread: 0.4, up: 1.8, life: 3.4, size: 0.7, size1: 3.6, gravity: -0.7, drag: 0.8, color: dead || health < 25 ? this.smokeCol : C.lightSmoke.clone().multiplyScalar(0.7), alpha: 0.5 });
        if ((dead || health < 22) && Math.random() < fdt * (dead ? 5 : 3)) this.fx.fire?.emit({ n: 1, x, y: y + 1, z: 0, jitter: 0.5, spread: 0.4, up: 1.4, life: 0.5, size: 0.7, size1: 0.1, gravity: -1, color: C.fire });
        if (!dead && health < 30 && Math.random() < fdt * 2) this.fx.sparks?.emit({ n: 3, x, y: y + 1, z: 0, jitter: 0.6, spread: 2.5, up: 2, life: 0.4, size: 0.06, gravity: 10, color: C.spark });
        if (!dead && (active || Math.random() < 0.3) && Math.random() < fdt * (active ? 3 : 0.8)) { tk.model.exhaust(this.tmp); this.fx.smoke?.emit({ n: 1, x: this.tmp.x, y: this.tmp.y, z: -0.4, spread: 0.3, up: 0.8, life: 1.6, size: 0.25, size1: 1.2, gravity: -0.4, drag: 1, color: C.lightSmoke.clone().multiplyScalar(0.55), alpha: 0.3 }); }
      }
      // name plate: canvas redraw + texture upload is costly: flags redraw at once, health changes at most 4 times a second
      const flags = `${dead ? 1 : 0}|${active ? 1 : 0}|${shield > 0 ? 1 : 0}`;
      const key = `${Math.round(health)}|${flags}`;
      if (key !== tk.plateKey && (!tk.plateKey.endsWith(flags) || wall - tk.plateT > 0.25)) { tk.plateKey = key; tk.plateT = wall; this.drawPlate(s, health, dead, active, shield > 0); }
      tk.plate.mat.opacity = dead ? 0.35 : 1;
      tk.plate.sprite.visible = !clean;
      tk.plate.sprite.scale.set(5.2 * this.viewScale, 1.56 * this.viewScale, 1);
      tk.plate.sprite.position.y = 3.8 + 0.8 * this.viewScale;
    }
    this.bus.setTension(Math.max(0, Math.min(1, (alive <= 2 ? 0.35 : 0.15) + (minHealth < 35 ? (35 - minHealth) / 50 : 0) + (ok && trGlobal(frame, n, TRG.Hazard) > 0 ? 0.25 : 0))));
    // projectiles: meshes, tracers, smoke trails
    for (let p = 0; p < MAX_PROJ; p++) {
      const i = TRG.Proj + p * 3;
      const kind = ok ? trGlobal(frame, n, i + 2) : 0;
      const fl = this.flights[p], pm = this.projs[p], tr = this.tracers[p];
      if (!kind) { pm.show(null, 0, 0, 0, wall); fl.kind = 0; tr.update(fdt, false); continue; }
      const x = trGlobal(frame, n, i), y = trGlobal(frame, n, i + 1);
      if (fl.kind !== kind) { fl.prevX = x; fl.prevY = y; fl.kind = kind; tr.reset(); }
      else { fl.prevX = fl.x; fl.prevY = fl.y; }
      fl.x = x; fl.y = y;
      const w = TR_WEAPONS[kind - 1];
      const col = WEAPON_HEX[w] ?? '#ffffff';
      const vx = x - fl.prevX, vy = y - fl.prevY;
      pm.show(w, x, y, Math.atan2(vy, vx), wall);
      tr.push(x, y, col, w === 'heavy' ? 0.22 : w === 'rocket' ? 0.18 : 0.12);
      tr.update(fdt, true);
      if (dt > 0) {
        const steps = Math.max(1, Math.min(4, Math.round(Math.hypot(vx, vy) / 0.6)));
        for (let k = 0; k < steps; k++) {
          const u = k / steps;
          const px = fl.prevX + vx * u, py = fl.prevY + vy * u;
          const rk = w === 'rocket';
          this.fx.smoke?.emit({ n: 1, x: px, y: py, z: 0.2, jitter: 0.08, spread: rk ? 0.5 : 0.25, life: rk ? 2.2 : w === 'heavy' ? 1.6 : 1.1, size: rk ? 0.5 : 0.35, size1: rk ? 2.6 : w === 'heavy' ? 1.8 : 1.2, drag: 1.5, gravity: -0.25, color: rk ? new THREE.Color('#cfcac2') : C.lightSmoke, alpha: rk ? 0.55 : 0.3 });
          if (rk || w === 'heavy') this.fx.fire?.emit({ n: 1, x: px, y: py, z: 0.2, spread: 0.4, life: 0.25, size: rk ? 0.75 : 0.55, size1: 0.1, color: C.fire });
          else this.fx.sparks?.emit({ n: 1, x: px, y: py, z: 0.2, spread: 0.3, life: 0.35, size: 0.12, size1: 0.04, color: new THREE.Color(col) });
        }
      }
    }
    // arc preview fade
    if (this.arcT > -50) {
      this.arcT += dt;
      const phase = ok ? trGlobal(frame, n, TRG.Phase) : 0;
      const target = phase === TRP.Aim || phase === TRP.Flight ? 0.55 : 0;
      this.arcMat.opacity += (target - this.arcMat.opacity) * Math.min(1, dt * 5);
      this.arc.visible = this.arcMat.opacity > 0.02;
    } else { this.arcMat.opacity = 0; this.arc.visible = false; }
    // beam
    if (this.beam.visible) {
      this.beamT += dt;
      const k = Math.max(0, 1 - this.beamT / 0.7) * (0.8 + 0.2 * Math.sin(wall * 60));
      this.beamMat.opacity = k; this.beamGlowMat.opacity = k * 0.6;
      this.beamGlow.scale.x = this.beamGlow.scale.z = 1 + this.beamT * 3;
      if (this.beamT > 0.7) this.beam.visible = this.beamGlow.visible = false;
    }
    // explosion / muzzle light
    if (this.lightT > -50) { this.lightT += dt; const k = Math.max(0, 1 - this.lightT / 0.7); this.light.intensity = (this.light.userData.peak ?? 0) * k * k; if (k <= 0) this.lightT = -99; }
    this.fxBooms.update(fdt);
    this.debris.update(fdt, (x) => this.groundAt(x));
    // crates
    const t = this.source.t;
    for (const [id, g] of this.crates) if (!this.world.crates.has(id)) { g.visible = false; this.root.remove(g); this.crates.delete(id); }
    for (const c of this.world.crates.values()) {
      let g = this.crates.get(c.id);
      if (!g) {
        g = new THREE.Group();
        const box = new THREE.Mesh(this.crateGeo, this.crateMats[c.kind] ?? this.crateMats.ammo); box.castShadow = this.shadows; box.position.y = 0.6;
        const f1 = new THREE.Mesh(this.crateFrame, this.frameMat); f1.position.y = 0.07;
        const f2 = new THREE.Mesh(this.crateFrame, this.frameMat); f2.position.y = 1.13;
        const band = new THREE.Mesh(this.crateBand, this.bandMats[c.kind] ?? this.bandMats.ammo); band.position.y = 0.6;
        const chute = new THREE.Group(); chute.name = 'chute';
        const canopy = new THREE.Mesh(this.chute, this.chuteMat); canopy.position.y = 3.4;
        chute.add(canopy);
        for (let k = 0; k < 4; k++) {
          const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
          const top = new THREE.Vector3(Math.cos(a) * 1.35, 3.6, Math.sin(a) * 1.35), bot = new THREE.Vector3(Math.cos(a) * 0.5, 1.2, Math.sin(a) * 0.5);
          const cm = new THREE.Mesh(this.cord, this.cordMat);
          cm.position.copy(top).add(bot).multiplyScalar(0.5);
          cm.scale.y = top.distanceTo(bot);
          cm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.clone().sub(bot).normalize());
          chute.add(cm);
        }
        g.add(box, f1, f2, band, chute);
        this.crates.set(c.id, g); this.root.add(g);
      }
      const ground = this.surface(c.x, c.y + 0.5);
      const age = t - c.t;
      const fall = Math.max(0, 1 - age / 1.6);
      g.position.set(c.x, ground + fall * fall * 26, 1.5);
      g.rotation.z = Math.sin(wall * 2 + c.id) * 0.12 * fall;
      const ch = g.getObjectByName('chute');
      if (ch) { ch.visible = fall > 0.02; ch.scale.setScalar(Math.max(0.01, Math.min(1, fall * 3))); }
    }
    // mines
    for (const [id, g] of this.mines) if (!this.world.mines.has(id)) { this.root.remove(g); this.mines.delete(id); }
    for (const m of this.world.mines.values()) {
      let g = this.mines.get(m.id);
      if (!g) {
        g = new THREE.Group();
        const body = new THREE.Mesh(this.mineGeo, this.mineMat); body.position.y = 0.09;
        const led = new THREE.Mesh(this.mineLight, this.mineLed); led.position.y = 0.22; led.name = 'led';
        const halo = new THREE.Sprite(this.mineHalo); halo.scale.setScalar(1.4); halo.position.y = 0.25; halo.name = 'halo';
        g.add(body, led, halo);
        this.mines.set(m.id, g); this.root.add(g);
      }
      g.position.set(m.x, this.surface(m.x, m.y + 0.5), 0.6);
      const on = Math.sin(wall * 7 + m.id) > 0;
      const led = g.getObjectByName('led'); if (led) led.visible = on;
      const halo = g.getObjectByName('halo'); if (halo) halo.visible = on;
    }
    // flood
    const hz = ok ? trGlobal(frame, n, TRG.Hazard) : -3;
    const show = hz > -2.9; // the flood only exists in sudden death
    this.flood.visible = show; this.floodFront.visible = show;
    if (show) {
      this.flood.position.y = hz;
      this.floodFront.position.y = hz;
      this.floodFront.scale.y = hz - BOTTOM + 3.4;
      this.floodMat.uniforms.uTime.value = wall;
      this.floodMat.uniforms.uA.value = Math.min(1, this.floodMat.uniforms.uA.value + dt);
      if (Math.random() < dt * 14) this.fx.fire?.emit({ n: 1, x: Math.random() * W, y: hz, z: (Math.random() - 0.5) * 2 * ZD, spread: 0.3, up: 2.2, life: 0.9, size: 0.4, size1: 0.05, gravity: -0.5, color: C.plasma });
    } else this.floodMat.uniforms.uA.value = 0;
    // wind: streaks + weather drift
    const wind = ok ? trGlobal(frame, n, TRG.Wind) : 0;
    const wm = this.weather.material as THREE.ShaderMaterial;
    wm.uniforms.uTime.value = wall; wm.uniforms.uWind.value += (wind - wm.uniforms.uWind.value) * Math.min(1, dt);
    this.windAcc += dt * (1.5 + Math.abs(wind) * 1.2);
    while (this.windAcc > 1) {
      this.windAcc -= 1;
      const x = wind >= 0 ? -4 + Math.random() * W * 0.6 : W * 0.4 + Math.random() * W * 0.6;
      this.fx.sparks?.emit({ n: 1, x, y: 12 + Math.random() * 34, z: -ZD + Math.random() * 2 * ZD, vx: wind * 2.4 + Math.sign(wind || 1) * 2, vy: 0, spread: 0.2, life: 2.4, size: 0.05, size1: 0.05, drag: 0, color: C.wind, alpha: 0.3 });
    }
    // floating text
    for (const ft of this.floats) {
      if (!ft || ft.t > 1.6 || clean) { if (ft) ft.s.sprite.visible = false; continue; }
      ft.t += dt;
      ft.s.sprite.position.set(ft.x, ft.y + ft.t * 1.6, 1);
      ft.s.mat.opacity = Math.min(1, (1.6 - ft.t) * 2);
      const sc = (1 + Math.max(0, 0.25 - ft.t) * 2) * Math.max(1, this.viewScale * 0.8);
      ft.s.sprite.scale.set(3.6 * sc, 1.35 * sc, 1);
    }
    this.shake = Math.max(0, this.shake - dt * 1.6);
    // venue screens
    const vf = this.venueFx;
    vf.turn = ok ? Math.round(trGlobal(frame, n, TRG.Turn)) : 0;
    if (vf.roster.length !== n) vf.roster = this.source.participants.map((p, i) => ({ name: cleanName(p.name), color: this.tanks[i].color, hp: 100, alive: true, active: false }));
    for (let s = 0; s < n; s++) { const r = vf.roster[s]; r.hp = this.tanks[s].health; r.alive = !this.tanks[s].dead; r.active = ok && trField(frame, s, TRF.Active) > 0.5; }
    if (vf.flash <= 0.01 && vf.headline && vf.headline !== 'TANK RIOT') { vf.headline = 'TANK RIOT'; vf.sub = 'PROXPLAY'; }
  }

  private drawPlate(s: number, health: number, dead: boolean, active: boolean, shield: boolean) {
    const tk = this.tanks[s];
    const g = tk.plate.ctx;
    const Wc = 320;
    g.clearRect(0, 0, Wc, 96);
    const name = cleanName(this.source.participants[s]?.name ?? `Tank ${s + 1}`).toUpperCase();
    g.fillStyle = 'rgba(6,8,12,0.82)';
    g.beginPath(); g.moveTo(16, 6); g.lineTo(Wc - 4, 6); g.lineTo(Wc - 18, 58); g.lineTo(2, 58); g.closePath(); g.fill();
    g.fillStyle = tk.color; g.fillRect(6, 6, 6, 52);
    if (active) { g.strokeStyle = tk.color; g.lineWidth = 3; g.stroke(); }
    g.font = '800 26px "Big Shoulders Display", "Arial Narrow", Arial, sans-serif';
    g.textBaseline = 'middle'; g.fillStyle = dead ? '#8a93a3' : '#f5f7fa';
    g.fillText(name.length > 16 ? `${name.slice(0, 15)}.` : name, 22, 22);
    g.font = '700 24px "JetBrains Mono", Consolas, monospace';
    g.textAlign = 'right'; g.fillStyle = health < 30 ? '#ff3b2d' : '#f5f7fa';
    g.fillText(dead ? 'OUT' : String(Math.round(health)), Wc - 26, 22);
    g.textAlign = 'left';
    const bw = Wc - 52, segs = 10, sw = bw / segs;
    for (let k = 0; k < segs; k++) {
      const on = (k + 1) * 10 <= Math.ceil(Math.max(0, health) / 10) * 10 && health > k * 10;
      g.fillStyle = on ? (health < 30 ? '#ff3b2d' : tk.color) : '#1a1f2a';
      g.fillRect(22 + k * sw, 40, sw - 3, 9);
    }
    if (shield) { g.strokeStyle = '#4ae3ff'; g.lineWidth = 2; g.strokeRect(20, 38, bw + 1, 13); }
    if (active) { g.fillStyle = tk.color; g.beginPath(); g.moveTo(Wc / 2 - 12, 66); g.lineTo(Wc / 2 + 12, 66); g.lineTo(Wc / 2, 86); g.closePath(); g.fill(); }
    tk.plate.tex.needsUpdate = true;
  }

  dispose() {
    this.terrain.dispose();
    this.kit.dispose();
    this.propKit.dispose();
    for (const st of this.structures) st.prop.geos.forEach((g) => g.dispose());
    for (const t of this.tanks) { t.model.dispose(); (t.shield.material as THREE.Material).dispose(); t.plate.tex.dispose(); t.plate.mat.dispose(); }
    this.projKit.geos.forEach((g) => g.dispose()); this.projKit.mats.forEach((m) => m.dispose());
    this.tracers.forEach((t) => t.dispose());
    this.fxBooms.dispose(); this.debris.dispose();
    this.weather.geometry.dispose(); (this.weather.material as THREE.Material).dispose();
    this.arcGeo.dispose(); this.arcMat.dispose();
    (this.beam.geometry as THREE.BufferGeometry).dispose(); (this.beamGlow.geometry as THREE.BufferGeometry).dispose(); this.beamMat.dispose(); this.beamGlowMat.dispose();
    this.crateGeo.dispose(); this.crateFrame.dispose(); this.crateBand.dispose(); this.chute.dispose(); this.cord.dispose(); this.frameMat.dispose(); this.chuteMat.dispose(); this.cordMat.dispose();
    Object.values(this.crateMats).forEach((m) => m.dispose()); Object.values(this.crateTex).forEach((t) => t.dispose()); Object.values(this.bandMats).forEach((m) => m.dispose());
    this.mineGeo.dispose(); this.mineLight.dispose(); this.mineMat.dispose(); this.mineLed.dispose(); this.mineHalo.dispose();
    (this.flood.geometry as THREE.BufferGeometry).dispose(); (this.floodFront.geometry as THREE.BufferGeometry).dispose(); this.floodMat.dispose();
    this.shieldGeo.dispose(); this.warmSprite.tex.dispose(); this.warmSprite.mat.dispose();
    for (const f of this.floats) if (f) { f.s.tex.dispose(); f.s.mat.dispose(); }
  }
}
const dotTexture = typeof document !== 'undefined' ? dotTex() : (null as unknown as THREE.Texture);

/* ---------------------------------------------------------------- React glue */
interface World { frame: number[]; active: number; phase: number; focusX: number; focusY: number; span: number }

function Rig({ source, world, fx, onEvent, shadows, timeScale, bus, fieldRef, look, low, venueFx }: {
  source: GameSource; world: World; fx: Fx; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>; shadows: boolean;
  timeScale: { current: number }; bus: CrowdBus; fieldRef: React.MutableRefObject<Battlefield | null>; look: TrLook; low: boolean; venueFx: TrVenueFx;
}) {
  const field = useMemo(() => new Battlefield(source, shadows, fx, bus, look, low, venueFx), [source, shadows, fx, bus, look, low, venueFx]);
  useDisposeLater(() => field.dispose(), [field]);
  fieldRef.current = field;
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    // kills and big hits play the effects in slow motion for a beat (frames keep their pace)
    field.slow = Math.max(0, field.slow - Math.min(rdt, 0.05) * 0.9);
    const slowK = 1 - Math.min(1, field.slow) * 0.62;
    timeScale.current = Math.max(0.05, source.rate || 0.0001) * slowK;
    const n = source.participants.length;
    for (const e of source.drainEvents()) { onEvent.current?.(e); field.onEvent(e, world.frame); }
    world.active = world.frame.length ? Math.round(trGlobal(world.frame, n, TRG.ActiveSlot)) : -1;
    world.phase = world.frame.length ? trGlobal(world.frame, n, TRG.Phase) : 0;
    const dt = Math.min(0.05, rdt) * (source.rate > 0 ? Math.min(4, source.rate) : 0);
    field.update(dt, dt * slowK, world.frame, st.clock.elapsedTime);
  });
  return <primitive object={field.root} />;
}

/* ---------------------------------------------------------------- camera director */
function Director({ mode, follow, world, fieldRef, source }: { mode: string; follow: number | null; world: World; fieldRef: React.MutableRefObject<Battlefield | null>; source: GameSource }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({ p: new THREE.Vector3(0, 30, 110), l: new THREE.Vector3(0, 14, 0), init: false, focusX: 64, focusY: 16, hw: 60, lift: 0.1, low: 0.14, lastImpact: -99, impactX: 0, impactY: 0, impactBig: false, tmpP: new THREE.Vector3(), tmpL: new THREE.Vector3() });
  useFrame((st, rdt) => {
    // dev only: key art / poster renders pin the camera from the console (world coordinates)
    const pin = import.meta.env.DEV ? (window as unknown as { __camPin?: { p: number[]; l: number[]; fov?: number } }).__camPin : undefined;
    if (pin) {
      camera.position.set(pin.p[0], pin.p[1], pin.p[2]); camera.lookAt(pin.l[0], pin.l[1], pin.l[2]);
      if (pin.fov && camera.fov !== pin.fov) { camera.fov = pin.fov; camera.updateProjectionMatrix(); }
      world.focusX = pin.l[0]; world.focusY = pin.l[1]; world.span = Math.min(112, Math.hypot(pin.p[0] - pin.l[0], pin.p[1] - pin.l[1], pin.p[2] - pin.l[2]));
      if (fieldRef.current) fieldRef.current.viewScale = Math.max(1, Math.min(2.4, world.span / 40));
      return;
    }
    if (mode === 'free') return;
    const dt = Math.min(0.05, rdt);
    const c = cur.current;
    const f = world.frame, n = source.participants.length;
    const ok = f.length >= n * TRS;
    const aspect = size.width / Math.max(1, size.height);
    const portrait = aspect < 0.95;
    const tanV = Math.tan((camera.fov * Math.PI) / 360);
    const field = fieldRef.current;
    const boom = field?.booms[field.booms.length - 1];
    if (boom && boom.t !== c.lastImpact && source.t - boom.t < 0.2 && source.t >= boom.t) { c.lastImpact = boom.t; c.impactX = boom.x; c.impactY = boom.y; c.impactBig = boom.big; }
    const sinceImpact = source.t - c.lastImpact;
    // framing: hw = half width of the shot at the battlefield plane. Minimums keep the camera well clear of the
    // earth cut face (z = ZD) and keep sky + stands in the upper part of the frame; tanks sit in the lower middle.
    let fx = 64, fy = 18, hw = 66, k = 1.6, low = 0.12, lift = 0.16;
    const tankX = (s: number) => (ok ? trField(f, s, TRF.X) : 64), tankY = (s: number) => (ok ? trField(f, s, TRF.Y) : 14);
    let px = 0, py = 0, pc = 0;
    if (ok) for (let p = 0; p < MAX_PROJ; p++) { const i = TRG.Proj + p * 3; if (trGlobal(f, n, i + 2)) { px += trGlobal(f, n, i); py += trGlobal(f, n, i + 1); pc++; } }
    const act = world.active;
    const wide = () => { fx = 64; fy = 22; hw = portrait ? 46 : 70; low = 0.14; lift = 0.1; };
    if (mode === 'wide' || !ok) wide();
    else if (mode === 'follow') {
      const s = follow ?? (act >= 0 ? act : 0);
      fx = tankX(s); fy = tankY(s) + 2; hw = portrait ? 15 : 23; k = 2.2;
    } else {
      const tight = mode === 'shell';
      if (world.phase === TRP.Intro) { const u = Math.min(1, source.t / 2.6); fx = 34 + u * 30; fy = 22; hw = (portrait ? 40 : 60) + u * 10; k = 1.2; lift = 0.1; }
      else if (world.phase === TRP.Ended) {
        let best = -1;
        for (let s = 0; s < n; s++) if (trField(f, s, TRF.Alive) > 0.5) { best = s; break; }
        if (best >= 0) { fx = tankX(best); fy = tankY(best) + 2; hw = portrait ? 14 : 21; k = 1; } else wide();
      } else if (pc > 0) {
        fx = px / pc; const sy = py / pc; k = tight ? 4 : 3.2;
        if (act >= 0 && !tight) { fx = fx * 0.75 + tankX(act) * 0.25; }
        const ground = field ? field.groundAt(Math.max(0, Math.min(128, fx))) : 14;
        const top = Math.min(sy, ground + 70);
        fy = (top + ground) / 2;
        const halfH = Math.max(tight ? 11 : 14, (top - ground) / 2 + 8);
        hw = Math.max(tight ? 19 : portrait ? 22 : 32, halfH * Math.max(0.6, aspect));
        lift = -0.04;
      } else if (sinceImpact >= 0 && sinceImpact < (c.impactBig ? 2.6 : 1.7)) {
        fx = c.impactX; fy = c.impactY + 1.5; hw = tight ? 17 : portrait ? 16 : c.impactBig ? 21 : 25; k = 3.4;
      } else if (act >= 0) {
        const aim = trField(f, act, TRF.Aim);
        const ahead = Math.cos(aim) * (portrait ? 5 : 11);
        fx = tankX(act) + ahead; fy = tankY(act) + 2.4; hw = tight ? 19 : portrait ? 17 : 29; k = 1.8;
      } else wide();
    }
    // keep the shot over the diorama: near the ends the bowl wraps in close, so slide the focus inwards
    const edge = Math.min(64, hw * 0.9);
    fx = Math.max(edge, Math.min(128 - edge, fx));
    const dist = hw / (tanV * Math.max(0.35, aspect));
    c.focusX += (fx - c.focusX) * (1 - Math.exp(-dt * k));
    c.focusY += (fy - c.focusY) * (1 - Math.exp(-dt * k));
    c.hw += (dist - c.hw) * (1 - Math.exp(-dt * k * 0.8));
    c.lift += (lift - c.lift) * (1 - Math.exp(-dt * 2));
    c.low += (low - c.low) * (1 - Math.exp(-dt * 2));
    const D = Math.max(ZD + 22, c.hw);
    const swayX = Math.sin(st.clock.elapsedTime * 0.09) * D * 0.04;
    const Dz = Math.min(D, 112);
    world.focusX = OX + c.focusX; world.focusY = c.focusY; world.span = Dz;
    if (field) field.viewScale = Math.max(1, Math.min(2.4, Dz / 40));
    // the look point sits above the focus (subject in the lower middle, sky and roofline above); the camera looks
    // gently down so the battlefield top surface reads; never below the ground under the camera
    const halfV = Dz * tanV;
    const ly = c.focusY + halfV * c.lift;
    const camY = Math.max(ly + Dz * c.low, (field ? field.groundAt(Math.max(0, Math.min(128, c.focusX))) : 10) + 4);
    const p = c.tmpP.set(OX + c.focusX + Dz * 0.08 + swayX, camY, Dz);
    const l = c.tmpL.set(OX + c.focusX, ly, 0);
    if (!c.init) { c.p.copy(p); c.l.copy(l); c.init = true; }
    c.p.lerp(p, 1 - Math.exp(-dt * 6));
    c.l.lerp(l, 1 - Math.exp(-dt * 6));
    camera.position.copy(c.p);
    const sh = field?.shake ?? 0;
    if (sh > 0.01) { const t = st.clock.elapsedTime * 47; camera.position.x += Math.sin(t) * sh * 0.5; camera.position.y += Math.cos(t * 1.3) * sh * 0.4; }
    camera.lookAt(c.l);
  });
  return null;
}

/** key light (the only shadow caster) follows the director's focus with a tight frustum */
function Lights({ shadows, look, world, low }: { shadows: boolean; look: TrLook; world: World; low: boolean }) {
  const key = useRef<THREE.DirectionalLight>(null);
  const kd = useMemo(() => new THREE.Vector3(...look.key.dir).normalize(), [look]);
  const half = useRef(0);
  useFrame(() => {
    const l = key.current;
    if (!l) return;
    const fx = Number.isFinite(world.focusX) ? world.focusX : 0, fy = Number.isFinite(world.focusY) ? world.focusY : 14;
    l.target.position.set(fx, fy, 0);
    l.position.set(fx + kd.x * 90, fy + kd.y * 90, kd.z * 90);
    l.target.updateMatrixWorld();
    const want = Math.max(22, Math.min(74, (world.span || 60) * 0.75));
    if (Math.abs(want - half.current) > 3) {
      half.current = want;
      const cam = l.shadow.camera;
      cam.left = -want; cam.right = want; cam.top = want * 0.75; cam.bottom = -want * 0.75;
      cam.updateProjectionMatrix();
    }
  });
  const rd = new THREE.Vector3(...look.rim.dir).normalize().multiplyScalar(80);
  const fd = new THREE.Vector3(...look.fill.dir).normalize().multiplyScalar(80);
  return (
    <>
      <hemisphereLight args={[look.hemi.sky, look.hemi.ground, look.hemi.intensity]} />
      <directionalLight ref={key} intensity={look.key.intensity} color={look.key.color} castShadow={shadows}
        shadow-mapSize-width={low ? 1024 : 2048} shadow-mapSize-height={low ? 1024 : 2048} shadow-bias={-0.0004} shadow-normalBias={0.04} shadow-radius={3}
        shadow-camera-left={-40} shadow-camera-right={40} shadow-camera-top={30} shadow-camera-bottom={-30} shadow-camera-near={20} shadow-camera-far={200} />
      <directionalLight position={[rd.x, rd.y, rd.z]} intensity={look.rim.intensity} color={look.rim.color} />
      <directionalLight position={[fd.x, fd.y, fd.z]} intensity={look.fill.intensity} color={look.fill.color} />
    </>
  );
}

function formersFor(look: TrLook): Former[] {
  return [
    { intensity: 1.6, color: look.key.color, position: [0, 9, 0], rotation: [Math.PI / 2, 0, 0], scale: [10, 10, 1] },
    { intensity: 1.4, color: look.rim.color, position: [-9, 3, -4], rotation: [0, Math.PI / 2, 0], scale: [14, 3, 1] },
    { intensity: 0.9, color: look.fill.color, position: [9, 3, 4], rotation: [0, -Math.PI / 2, 0], scale: [14, 3, 1] },
    { intensity: 0.5, color: look.sky.hor, position: [0, 1, 9], scale: [16, 2, 1] },
  ];
}

/**
 * Warm-up plus the downgrade path: on weak GPUs <SmoothDowngrade> drops post-processing a few seconds in, which
 * switches every material to the tone-mapped screen variant. Compile that variant too before the stage is shown,
 * so the switch reuses linked programs instead of stalling the match for half a second.
 */
function TrWarmup({ onReady, low }: { onReady: () => void; low: boolean }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const [variants] = useState(() => (low ? { screen: true } : { screen: true, offscreen: true }));
  const ready = () => {
    if (low) { onReady(); return; }
    precompile(gl, scene, camera, { screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }).catch(() => undefined).then(onReady);
  };
  return <Warmup onReady={ready} variants={variants} />;
}

export function TankRiotStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#07080c' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/tankriot.jpg" label="Rolling out the tanks" />}>
      {(stage) => <TankRiotCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function TankRiotCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const shadows = !lite && !initialLow;
  const world = useMemo<World>(() => ({ frame: [], active: -1, phase: 0, focusX: 0, focusY: 16, span: 60 }), []);
  const sparksRef = useRef<ParticlesHandle>(null), fireRef = useRef<ParticlesHandle>(null), smokeRef = useRef<ParticlesHandle>(null), dirtRef = useRef<ParticlesHandle>(null);
  const fx = useMemo<Fx>(() => ({
    get sparks() { return sparksRef.current; }, get fire() { return fireRef.current; }, get smoke() { return smokeRef.current; }, get dirt() { return dirtRef.current; },
  }) as Fx, []);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const tex = useMemo(() => dotTex(), []);
  const bus = useMemo(() => createCrowdBus(), [source]);
  const fieldRef = useRef<Battlefield | null>(null);
  const seed = useMemo(() => matchSeed(source as unknown as Parameters<typeof matchSeed>[0]), [source]);
  const teamColors = useMemo(() => {
    const teams = [...new Set(source.participants.map((p) => p.team))].sort((a, b) => a - b);
    return teams.map((t) => tankColor(source, source.participants.findIndex((p) => p.team === t)));
  }, [source]);
  const venue = source.venue && source.venue !== 'proving' ? source.venue : undefined;
  const look = useMemo(() => trLook(pickVenue('tankriot', venue, seed).id), [venue, seed]);
  const venueFx = useMemo<TrVenueFx>(() => ({ flash: 0, headline: 'TANK RIOT', sub: 'PROXPLAY', hcolor: '#ffb02d', turn: 0, roster: [] }), [source]);
  const vLow = lite || initialLow;
  useEffect(() => { world.focusX = 0; }, [world]);
  return (
    <Canvas
      shadows={shadows}
      frameloop={stage.frameloop}
      dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]}
      eventSource={stage.eventSource}
      onCreated={stage.onCreated}
      camera={{ position: [0, 30, 110], fov: 40, near: 0.5, far: 2400 }}
      gl={{ antialias: !initialLow, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <TankRiotVenue look={look} floorY={STADIUM_Y} bus={bus} seed={seed} teamColors={teamColors} low={vLow} lite={lite} muted={muted} fx={venueFx} />
      </Suspense>
      <Suspense fallback={null}>
        <DeferredEnv k={`tankriot-${look.id}`}><FormerSet bg={look.bg} formers={formersFor(look)} /></DeferredEnv>
      </Suspense>
      <Lights shadows={shadows} look={look} world={world} low={initialLow} />
      <Rig source={source} world={world} fx={fx} onEvent={onEventRef} shadows={shadows} timeScale={timeScale} bus={bus} fieldRef={fieldRef} look={look} low={vLow} venueFx={venueFx} />
      {/* particles live in battlefield coordinates (x 0..128) */}
      <group position={[OX, 0, 0]}>
        <Particles ref={sparksRef} max={low ? 900 : 2400} map={tex} additive stretch={0.05} hot={0.6} floor={BOTTOM - 4} timeScale={timeScale} />
        <Particles ref={fireRef} max={low ? 600 : 1500} map={tex} additive hot={0.8} floor={BOTTOM - 4} timeScale={timeScale} />
        <Particles ref={smokeRef} max={low ? 600 : 1500} map={tex} floor={BOTTOM - 4} timeScale={timeScale} renderOrder={9} />
        <Particles ref={dirtRef} max={low ? 500 : 1200} map={tex} floor={BOTTOM - 4} timeScale={timeScale} />
      </group>
      <Director mode={camera} follow={follow} world={world} fieldRef={fieldRef} source={source} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 14, 0]} minDistance={8} maxDistance={220} maxPolarAngle={1.5} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: look.bloom.intensity, luminanceThreshold: look.bloom.threshold, luminanceSmoothing: 0.18 }} vignette={{ offset: 0.28, darkness: 0.62 }} />}
      <TrWarmup onReady={stage.onReady} low={low} />
    </Canvas>
  );
}

export default TankRiotStage;
