/**
 * Survival Crown round arenas. Every round has its own place: a fortress island (Drop Zone), a night compound (Contract
 * Hunt), a storm walled arena (Shrinking Arena) and a golden crown colosseum (Crown Royale). Layout comes from the same
 * deterministic scArena() the server uses; dynamic parts (gear, meteors, uplinks, storm wall, crown) are animated from
 * round time and events, never re-simulated.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { scZoneAt, type ScArena } from '@vortrix/sim';
import { ITEM_HEX } from './frames';

export interface Look { floorA: string; floorB: string; line: string; edge: string; cover: string; coverTrim: string; accent: string; sky: string; fog: string; amb: number; key: number; keyColor: string }
export const LOOKS: Record<string, Look> = {
  drop: { floorA: '#4a5a3c', floorB: '#6b6450', line: '#3a3632', edge: '#3a3430', cover: '#6a655d', coverTrim: '#ffb020', accent: '#ffb020', sky: '#2a2140', fog: '#2a2236', amb: 0.55, key: 2.4, keyColor: '#ffd3a0' },
  hunt: { floorA: '#23272f', floorB: '#2c313b', line: '#ff3b3b', edge: '#1a1d24', cover: '#3a404c', coverTrim: '#ff3b3b', accent: '#ff3b3b', sky: '#07080d', fog: '#0b0c12', amb: 0.42, key: 1.6, keyColor: '#c8d8ff' },
  shrink: { floorA: '#2a2630', floorB: '#3a3340', line: '#ff4f6e', edge: '#221e28', cover: '#4a4452', coverTrim: '#ff4f6e', accent: '#ff4f6e', sky: '#16070d', fog: '#1d0a10', amb: 0.45, key: 1.8, keyColor: '#ffc8c8' },
  crown: { floorA: '#5e5040', floorB: '#7a6a52', line: '#d9ad59', edge: '#3a3024', cover: '#b8aa90', coverTrim: '#f5c542', accent: '#f5c542', sky: '#1a1230', fog: '#2a2038', amb: 0.42, key: 1.9, keyColor: '#ffd9a0' },
};

const floorVert = `varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const floorFrag = `
uniform vec3 uA; uniform vec3 uB; uniform vec3 uLine; uniform float uMode; uniform float uR; uniform float uZone; uniform float uTime;
varying vec2 vP;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
void main(){
  float r = length(vP);
  vec3 c = mix(uA, uB, n2(vP*0.35)*0.7 + n2(vP*1.7)*0.3);
  float line = 0.0;
  if (uMode < 0.5) { // drop: grass, dirt, worn paths to the centre, stone plates
    float grass = smoothstep(0.42, 0.62, n2(vP*0.09) * 0.7 + n2(vP*0.5) * 0.3);
    vec3 dirt = vec3(0.43, 0.35, 0.25) * (0.85 + 0.3*n2(vP*2.3));
    vec3 turf = vec3(0.24, 0.34, 0.16) * (0.8 + 0.4*n2(vP*3.1));
    c = mix(dirt, turf, grass);
    float ang = atan(vP.y, vP.x);
    float path = 1.0 - smoothstep(0.6, 1.6, abs(sin(ang*3.0)) * r);
    c = mix(c, vec3(0.52, 0.45, 0.34) * (0.9 + 0.2*n2(vP*4.0)), path * smoothstep(5.0, 7.0, r) * 0.85);
    vec2 g = abs(fract(vP/2.4)-0.5);
    float plate = 1.0 - smoothstep(7.5, 8.5, r);
    c = mix(c, vec3(0.34, 0.32, 0.3) * (0.85 + 0.25*h(floor(vP/2.4))), plate);
    line = plate * smoothstep(0.46, 0.5, max(g.x, g.y)) * 0.6;
  } else if (uMode < 1.5) { // hunt: concrete plates and painted lines
    vec2 g = abs(fract(vP/4.0)-0.5); line = smoothstep(0.485,0.5,max(g.x,g.y))*0.5;
    c *= 0.9 + 0.1*h(floor(vP/4.0));
  } else if (uMode < 2.5) { // shrink: hex grid
    vec2 p = vP/1.6; vec2 s = vec2(1.0, 1.7320508);
    vec2 a = mod(p, s) - s*0.5; vec2 b = mod(p - s*0.5, s) - s*0.5;
    vec2 gv = dot(a,a) < dot(b,b) ? a : b;
    vec2 q = abs(gv); float e = 0.5 - max(dot(q, normalize(vec2(1.0, 1.7320508))), q.x);
    line = (1.0 - smoothstep(0.0, 0.035, e)) * 0.5;
    c *= 0.85 + 0.25*h(floor(p*2.0));
  } else { // crown: marble rings toward the pad
    line = smoothstep(0.95,1.0,abs(sin(r*1.05)))*0.45;
    float ang = atan(vP.y, vP.x);
    line += smoothstep(0.985, 1.0, abs(sin(ang*8.0))) * smoothstep(3.5, 4.5, r) * 0.3;
    c = mix(c, c*1.15, smoothstep(0.6,0.9,n2(vP*0.6))*0.4);
  }
  c = mix(c, uLine, line);
  float edge = smoothstep(uR-1.2, uR, r);
  c = mix(c, c*0.55, edge);
  // storm: everything outside the safe radius glows red
  if (uZone > 0.0 && r > uZone) { float k = smoothstep(uZone, uZone+2.0, r); c = mix(c, vec3(0.55,0.05,0.1) + c*0.3, 0.55*k); }
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

const stormVert = `varying vec2 vU; varying vec3 vW; void main(){ vU = uv; vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`;
const stormFrag = `
uniform float uTime; uniform vec3 uCol; varying vec2 vU; varying vec3 vW;
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
void main(){
  float y = vU.y;
  float bands = sin(vU.x*180.0 + uTime*2.0 + y*6.0)*0.5+0.5;
  float flick = h(vec2(floor(vU.x*90.0), floor(uTime*12.0)))*0.35;
  float a = (1.0 - y) * 0.55 + bands*0.25*(1.0-y) + flick*(1.0-y)*0.4;
  a *= smoothstep(0.0, 0.04, y);
  gl_FragColor = vec4(uCol * (1.2 + bands), a);
}`;

type Disposable = { dispose(): void };

export class ArenaView {
  readonly group = new THREE.Group();
  readonly look: Look;
  private trash: Disposable[] = [];
  private floorMat: THREE.ShaderMaterial;
  private storm: THREE.Mesh | null = null;
  private stormMat: THREE.ShaderMaterial | null = null;
  private pickups: { id: number; at: number; obj: THREE.Object3D; base: number }[] = [];
  private meteors: { id: number; warn: number; impact: number; ring: THREE.Mesh; rock: THREE.Mesh; trail: THREE.Mesh; x: number; z: number }[] = [];
  private uplinks: { id: number; beam: THREE.Mesh; ring: THREE.Mesh; mat: THREE.MeshBasicMaterial; rmat: THREE.MeshBasicMaterial }[] = [];
  private crown: { group: THREE.Group; meter: THREE.Mesh; meterMat: THREE.MeshBasicMaterial; gem: THREE.Object3D } | null = null;
  private meterGeoR = 0;
  private meterShown = -1;

  constructor(readonly arena: ScArena, low: boolean) {
    const a = arena;
    this.look = LOOKS[a.type];
    const L = this.look;
    const own = <T extends Disposable>(x: T) => { this.trash.push(x); return x; };
    // ---- floor and island body
    this.floorMat = own(new THREE.ShaderMaterial({
      vertexShader: floorVert, fragmentShader: floorFrag,
      uniforms: { uA: { value: new THREE.Color(L.floorA) }, uB: { value: new THREE.Color(L.floorB) }, uLine: { value: new THREE.Color(L.line) }, uMode: { value: ['drop', 'hunt', 'shrink', 'crown'].indexOf(a.type) }, uR: { value: a.R }, uZone: { value: 0 }, uTime: { value: 0 } },
    }));
    const floorGeo = own(new THREE.CircleGeometry(a.R + 0.6, low ? 64 : 128)); floorGeo.rotateX(-Math.PI / 2);
    const floor = new THREE.Mesh(floorGeo, this.floorMat);
    this.group.add(floor);
    const side = own(new THREE.CylinderGeometry(a.R + 0.6, a.type === 'drop' ? a.R + 2.2 : a.R + 0.9, 1.6, low ? 48 : 96, 4, true));
    side.translate(0, -0.8, 0);
    const sideMat = own(new THREE.MeshStandardMaterial({ color: L.edge, roughness: 0.95, metalness: 0.05, flatShading: a.type === 'drop' }));
    if (a.type === 'drop') {
      // rugged cliff: jitter the cylinder
      const pos = side.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); if (y < -0.5) { const k = 1 + Math.sin(i * 12.9898) * 0.06; pos.setX(i, pos.getX(i) * k); pos.setZ(i, pos.getZ(i) * k); } }
      side.computeVertexNormals();
    }
    this.group.add(new THREE.Mesh(side, sideMat));
    // ---- perimeter: energy barrier ring + posts
    const ringGeo = own(new THREE.TorusGeometry(a.R + 0.2, 0.08, 6, low ? 96 : 192)); ringGeo.rotateX(Math.PI / 2);
    const ringMat = own(new THREE.MeshBasicMaterial({ color: new THREE.Color(L.accent).multiplyScalar(1.6), toneMapped: false }));
    const ring = new THREE.Mesh(ringGeo, ringMat); ring.position.y = 0.9; this.group.add(ring);
    const postGeo = own(new RoundedBoxGeometry(0.35, 1.4, 0.35, 2, 0.06)); postGeo.translate(0, 0.7, 0);
    const postMat = own(new THREE.MeshStandardMaterial({ color: '#2a2e38', metalness: 0.7, roughness: 0.4 }));
    const posts = new THREE.InstancedMesh(postGeo, postMat, 48);
    for (let k = 0; k < 48; k++) { const ang = (k / 48) * Math.PI * 2; posts.setMatrixAt(k, new THREE.Matrix4().makeTranslation(Math.cos(ang) * (a.R + 0.2), 0, Math.sin(ang) * (a.R + 0.2))); }
    this.group.add(posts);
    this.decor(a, low, own, L);
    // ---- cover
    const coverMat = own(new THREE.MeshStandardMaterial({ color: L.cover, roughness: 0.8, metalness: 0.15, flatShading: a.type === 'drop' }));
    const trimMat = own(new THREE.MeshStandardMaterial({ color: L.coverTrim, roughness: 0.4, metalness: 0.5, emissive: new THREE.Color(L.coverTrim), emissiveIntensity: 0.35 }));
    const rockGeo = own(new THREE.DodecahedronGeometry(1, 1));
    const pillarGeo = own(new THREE.CylinderGeometry(1, 1.1, 1, 12));
    const obeliskGeo = own(new THREE.CylinderGeometry(0.55, 1, 1, 4));
    const capGeo = own(new THREE.TorusGeometry(1.02, 0.06, 6, 24)); capGeo.rotateX(Math.PI / 2);
    for (const c of a.circles) {
      const geo = c.kind === 'rock' ? rockGeo : c.kind === 'obelisk' ? obeliskGeo : pillarGeo;
      const m = new THREE.Mesh(geo, coverMat);
      if (c.kind === 'rock') { m.scale.set(c.r * 1.05, c.h * 0.6, c.r * 0.95); m.position.set(c.x, c.h * 0.3, c.z); m.rotation.set(0.3, c.rot, 0.2); }
      else { m.scale.set(c.r, c.h, c.r); m.position.set(c.x, c.h / 2, c.z); m.rotation.y = c.rot; }
      this.group.add(m);
      if (c.kind !== 'rock') { const cap = new THREE.Mesh(capGeo, trimMat); cap.scale.set(c.r * (c.kind === 'obelisk' ? 0.6 : 1), 1, c.r * (c.kind === 'obelisk' ? 0.6 : 1)); cap.position.set(c.x, c.h * (c.kind === 'obelisk' ? 1.0 : 0.92), c.z); this.group.add(cap); }
    }
    const boxGeo = own(new RoundedBoxGeometry(1, 1, 1, 2, 0.04));
    const stripeGeo = own(new THREE.BoxGeometry(1.02, 0.12, 1.02));
    const contColors = ['#b8442e', '#2e6ab8', '#3a7a4a', '#c8962e', '#5a5f6b'];
    for (const b of a.boxes) {
      const mat = b.kind === 'container' ? own(new THREE.MeshStandardMaterial({ color: contColors[b.id % contColors.length], roughness: 0.6, metalness: 0.45 })) : coverMat;
      const m = new THREE.Mesh(boxGeo, mat);
      m.scale.set(b.w, b.h, b.d); m.position.set(b.x, b.h / 2, b.z); m.rotation.y = -b.rot;
      this.group.add(m);
      const st = new THREE.Mesh(stripeGeo, trimMat);
      st.scale.set(b.w, 1, b.d); st.position.set(b.x, b.h * (b.kind === 'crate' ? 0.5 : 0.85), b.z); st.rotation.y = -b.rot;
      this.group.add(st);
    }
    // ---- gear: floating holograms on pedestals
    const pedGeo = own(new THREE.CylinderGeometry(0.55, 0.7, 0.25, 16)); pedGeo.translate(0, 0.12, 0);
    const pedMat = own(new THREE.MeshStandardMaterial({ color: '#20242c', metalness: 0.8, roughness: 0.35 }));
    const itemGeo: Record<string, THREE.BufferGeometry> = {
      weapon: own(new RoundedBoxGeometry(0.85, 0.22, 0.24, 2, 0.05)),
      armor: own(new THREE.OctahedronGeometry(0.38, 0)),
      medkit: own(new RoundedBoxGeometry(0.42, 0.42, 0.42, 2, 0.08)),
      shield: own(new THREE.TorusGeometry(0.32, 0.08, 8, 24)),
    };
    const itemMat: Record<string, THREE.Material> = {};
    for (const k of Object.keys(itemGeo)) itemMat[k] = own(new THREE.MeshBasicMaterial({ color: new THREE.Color(ITEM_HEX[k]).multiplyScalar(1.9), toneMapped: false }));
    const haloGeo = own(new THREE.RingGeometry(0.6, 0.78, 32)); haloGeo.rotateX(-Math.PI / 2);
    const pBeamGeo = own(new THREE.CylinderGeometry(0.12, 0.35, 7, 10, 1, true)); pBeamGeo.translate(0, 3.5, 0);
    const beamMat: Record<string, THREE.Material> = {};
    for (const k of Object.keys(itemGeo)) beamMat[k] = own(new THREE.MeshBasicMaterial({ color: ITEM_HEX[k], transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    for (const p of a.pickups) {
      const g = new THREE.Group();
      g.position.set(p.x, 0, p.z);
      g.add(new THREE.Mesh(pedGeo, pedMat));
      const halo = new THREE.Mesh(haloGeo, itemMat[p.kind]); halo.position.y = 0.27; g.add(halo);
      const it = new THREE.Mesh(itemGeo[p.kind], itemMat[p.kind]); it.position.y = 1; it.scale.setScalar(1.45); it.name = 'item'; g.add(it);
      const pb = new THREE.Mesh(pBeamGeo, beamMat[p.kind]); pb.renderOrder = 11; g.add(pb);
      g.visible = p.at === 0;
      this.group.add(g);
      this.pickups.push({ id: p.id, at: p.at, obj: g, base: p.id * 1.7 });
    }
    // ---- meteors
    if (a.meteors.length) {
      const warnGeo = own(new THREE.RingGeometry(0.86, 1, 48)); warnGeo.rotateX(-Math.PI / 2);
      const fillGeo = own(new THREE.CircleGeometry(1, 48)); fillGeo.rotateX(-Math.PI / 2);
      const rockMat = own(new THREE.MeshStandardMaterial({ color: '#3a2a22', emissive: new THREE.Color('#ff5a1d'), emissiveIntensity: 1.4, roughness: 0.9, flatShading: true }));
      const trailGeo = own(new THREE.ConeGeometry(0.9, 9, 12, 1, true)); trailGeo.translate(0, 4.5, 0);
      const trailMat = own(new THREE.MeshBasicMaterial({ color: '#ff8a3a', transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      for (const m of a.meteors) {
        const ringMat2 = own(new THREE.MeshBasicMaterial({ color: '#ff3b1d', transparent: true, opacity: 0.0, depthWrite: false, toneMapped: false }));
        const ring2 = new THREE.Mesh(warnGeo, ringMat2); ring2.scale.setScalar(m.r); ring2.position.set(m.x, 0.06, m.z); ring2.renderOrder = 3;
        const fill = new THREE.Mesh(fillGeo, ringMat2); fill.scale.setScalar(m.r); fill.position.set(m.x, 0.05, m.z); ring2.add(fill); fill.position.set(0, -0.01, 0); fill.scale.setScalar(1);
        const rock = new THREE.Mesh(rockGeo, rockMat); rock.scale.setScalar(1.1); rock.visible = false;
        const trail = new THREE.Mesh(trailGeo, trailMat); trail.visible = false;
        ring2.visible = false;
        this.group.add(ring2, rock, trail);
        this.meteors.push({ id: m.id, warn: m.warn, impact: m.impact, ring: ring2, rock, trail, x: m.x, z: m.z });
      }
    }
    // ---- uplinks
    for (const b of a.beacons) {
      const rmat = own(new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false }));
      const rg = own(new THREE.RingGeometry(b.r - 0.25, b.r, 48)); rg.rotateX(-Math.PI / 2);
      const ring3 = new THREE.Mesh(rg, rmat); ring3.position.set(b.x, 0.07, b.z);
      const bmat = own(new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
      const bg = own(new THREE.CylinderGeometry(0.5, 1.2, 26, 16, 1, true)); bg.translate(0, 13, 0);
      const beam = new THREE.Mesh(bg, bmat); beam.position.set(b.x, 0, b.z);
      const mast = new THREE.Mesh(own(new THREE.CylinderGeometry(0.18, 0.3, 3.2, 8)), pedMat); mast.position.set(b.x, 1.6, b.z);
      this.group.add(ring3, beam, mast);
      this.uplinks.push({ id: b.id, beam, ring: ring3, mat: bmat, rmat });
    }
    // ---- storm wall
    if (a.zone) {
      this.stormMat = own(new THREE.ShaderMaterial({ vertexShader: stormVert, fragmentShader: stormFrag, uniforms: { uTime: { value: 0 }, uCol: { value: new THREE.Color(a.type === 'crown' ? '#ff7a1d' : '#ff2a4a') } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
      const sg = own(new THREE.CylinderGeometry(1, 1, 14, low ? 96 : 160, 1, true));
      sg.translate(0, 7, 0);
      this.storm = new THREE.Mesh(sg, this.stormMat);
      this.storm.renderOrder = 10;
      this.group.add(this.storm);
    }
    // ---- crown pad
    if (a.crown) {
      const cg = new THREE.Group();
      const gold = own(new THREE.MeshStandardMaterial({ color: '#d9ad59', metalness: 0.95, roughness: 0.25, emissive: new THREE.Color('#5a3a10'), emissiveIntensity: 0.4 }));
      const dais = new THREE.Mesh(own(new THREE.CylinderGeometry(a.crown.r, a.crown.r + 0.5, 0.35, 48)), gold); dais.position.y = 0.17; cg.add(dais);
      const glowMat = own(new THREE.MeshBasicMaterial({ color: new THREE.Color('#f5c542').multiplyScalar(1.8), toneMapped: false }));
      const crownGem = new THREE.Group();
      const band = new THREE.Mesh(own(new THREE.CylinderGeometry(0.62, 0.55, 0.32, 24, 1, true)), gold); crownGem.add(band);
      const spikeGeo = own(new THREE.ConeGeometry(0.12, 0.42, 6));
      for (let k = 0; k < 6; k++) { const sp = new THREE.Mesh(spikeGeo, gold); const ang = (k / 6) * Math.PI * 2; sp.position.set(Math.cos(ang) * 0.58, 0.34, Math.sin(ang) * 0.58); crownGem.add(sp); const jewel = new THREE.Mesh(own(new THREE.SphereGeometry(0.06, 8, 6)), glowMat); jewel.position.set(Math.cos(ang) * 0.58, 0.58, Math.sin(ang) * 0.58); crownGem.add(jewel); }
      crownGem.position.y = 3.2; crownGem.scale.setScalar(1.5);
      cg.add(crownGem);
      this.meterGeoR = a.crown.r + 0.9;
      const meterMat = own(new THREE.MeshBasicMaterial({ color: new THREE.Color('#f5c542').multiplyScalar(2), toneMapped: false, side: THREE.DoubleSide }));
      const meter = new THREE.Mesh(own(new THREE.RingGeometry(this.meterGeoR - 0.25, this.meterGeoR, 64, 1, 0, 0.0001)), meterMat);
      meter.rotation.x = -Math.PI / 2; meter.position.y = 0.4; cg.add(meter);
      const lightBeam = new THREE.Mesh(own(new THREE.CylinderGeometry(a.crown.r * 0.9, a.crown.r, 30, 32, 1, true)), own(new THREE.MeshBasicMaterial({ color: '#f5c542', transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })));
      lightBeam.position.y = 15; cg.add(lightBeam);
      this.group.add(cg);
      this.crown = { group: cg, meter, meterMat, gem: crownGem };
    }
  }

  private decor(a: ScArena, low: boolean, own: <T extends Disposable>(x: T) => T, L: Look) {
    const R = a.R;
    const stone = own(new THREE.MeshStandardMaterial({ color: '#6a6258', roughness: 0.9, metalness: 0.05 }));
    const darkStone = own(new THREE.MeshStandardMaterial({ color: '#3e3832', roughness: 0.95 }));
    const gold = own(new THREE.MeshStandardMaterial({ color: '#d9ad59', metalness: 0.9, roughness: 0.3, emissive: new THREE.Color('#5a3a10'), emissiveIntensity: 0.5 }));
    const glow = (c: string, k = 2) => own(new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), toneMapped: false }));
    const ring = (count: number, radius: number, fn: (x: number, z: number, ang: number, k: number) => void) => { for (let k = 0; k < count; k++) { const ang = (k / count) * Math.PI * 2; fn(Math.cos(ang) * radius, Math.sin(ang) * radius, ang, k); } };
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[]) => { const m = new THREE.InstancedMesh(geo, mat, mats.length); mats.forEach((x, i) => m.setMatrixAt(i, x)); this.group.add(m); return m; };
    const M = (x: number, y: number, z: number, ry = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(sx, sy, sz));
    if (a.type === 'drop') {
      // fortress: wall segments with crenellations and six towers flying crown banners
      const segs: THREE.Matrix4[] = [], cren: THREE.Matrix4[] = [];
      const WR = R + 2.6, N = low ? 40 : 60;
      ring(N, WR, (x, z, ang, k) => { if (k % 10 === 0) return; segs.push(M(x, 1.4, z, -ang + Math.PI / 2, (2 * Math.PI * WR) / N + 0.05, 2.8, 1.2)); cren.push(M(x, 3.05, z, -ang + Math.PI / 2, 0.9, 0.5, 1.25)); });
      inst(own(new THREE.BoxGeometry(1, 1, 1)), stone, segs);
      inst(own(new THREE.BoxGeometry(1, 1, 1)), darkStone, cren);
      const towerGeo = own(new THREE.CylinderGeometry(2, 2.3, 8, low ? 10 : 16)); towerGeo.translate(0, 4, 0);
      const roofGeo = own(new THREE.ConeGeometry(2.6, 3.4, low ? 10 : 16)); roofGeo.translate(0, 9.7, 0);
      const roofMat = own(new THREE.MeshStandardMaterial({ color: '#7a1f1f', roughness: 0.6 }));
      const tw: THREE.Matrix4[] = [];
      ring(6, WR, (x, z, ang) => tw.push(M(x, 0, z, -ang)));
      inst(towerGeo, stone, tw); inst(roofGeo, roofMat, tw);
      const tex = bannerTexture('#8a1c1c', '#f5c542'); this.trash.push(tex);
      const bannerMat = own(new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.8, emissive: new THREE.Color('#3a0808'), emissiveIntensity: 0.4 }));
      const bannerGeo = own(new THREE.PlaneGeometry(2.2, 4.2)); bannerGeo.translate(0, -2.1, 0);
      ring(6, WR - 2.35, (x, z, ang) => { const b = new THREE.Mesh(bannerGeo, bannerMat); b.position.set(x, 7.2, z); b.rotation.y = -ang - Math.PI / 2; this.group.add(b); });
      const fl: THREE.Matrix4[] = [];
      ring(6, WR, (x, z, ang) => fl.push(M(x, 11.6, z, -ang)));
      const flame = inst(own(new THREE.SphereGeometry(0.45, 10, 8)), glow('#ffb020', 2.4), fl); flame.renderOrder = 5;
      // shrubs and grass tufts break up the ground
      if (!low) {
        const tufts: THREE.Matrix4[] = []; let s = 7;
        const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
        for (let k = 0; k < 140; k++) { const ang = rnd() * Math.PI * 2, d = 9 + rnd() * (R - 10); tufts.push(M(Math.cos(ang) * d, 0.18, Math.sin(ang) * d, rnd() * 3, 0.5 + rnd() * 0.6, 0.4 + rnd() * 0.5, 0.5 + rnd() * 0.6)); }
        inst(own(new THREE.IcosahedronGeometry(0.6, 0)), own(new THREE.MeshStandardMaterial({ color: '#3a5a2a', roughness: 0.9, flatShading: true })), tufts);
      }
    } else if (a.type === 'hunt') {
      // compound: lamp posts with red light bars and floodlit gantries
      const poles: THREE.Matrix4[] = [], bars: THREE.Matrix4[] = [];
      ring(16, R + 1.6, (x, z, ang) => { poles.push(M(x, 3, z, -ang, 1, 1, 1)); bars.push(M(x - Math.cos(ang) * 0.6, 5.8, z - Math.sin(ang) * 0.6, -ang, 1, 1, 1)); });
      inst(own(new THREE.CylinderGeometry(0.12, 0.16, 6, 8)), own(new THREE.MeshStandardMaterial({ color: '#2a2e38', metalness: 0.8, roughness: 0.35 })), poles);
      inst(own(new THREE.BoxGeometry(1.4, 0.12, 0.3)), glow('#ff3b3b', 2.6), bars);
      const fence: THREE.Matrix4[] = [];
      ring(64, R + 3, (x, z, ang) => fence.push(M(x, 1.2, z, -ang + Math.PI / 2, (2 * Math.PI * (R + 3)) / 64, 2.4, 0.08)));
      inst(own(new THREE.BoxGeometry(1, 1, 1)), own(new THREE.MeshStandardMaterial({ color: '#3a404c', metalness: 0.6, roughness: 0.5, transparent: true, opacity: 0.55 })), fence);
    } else if (a.type === 'shrink') {
      // storm pylons: tall obelisks with glowing cores that feed the wall
      const pyl: THREE.Matrix4[] = [], core: THREE.Matrix4[] = [];
      ring(8, R + 2.4, (x, z, ang) => { pyl.push(M(x, 0, z, -ang)); core.push(M(x, 6.5, z, -ang)); });
      const pg = own(new THREE.CylinderGeometry(0.5, 1.3, 11, 4)); pg.translate(0, 5.5, 0);
      inst(pg, own(new THREE.MeshStandardMaterial({ color: '#2a2430', metalness: 0.7, roughness: 0.4 })), pyl);
      inst(own(new THREE.OctahedronGeometry(0.9, 0)), glow('#ff2a4a', 2.8), core);
    } else {
      // colosseum arcade: columns, a gold capital ring and braziers
      const cols: THREE.Matrix4[] = [], caps: THREE.Matrix4[] = [];
      const CR = R + 3, N = low ? 24 : 36;
      ring(N, CR, (x, z, ang) => { cols.push(M(x, 0, z, -ang)); caps.push(M(x, 6.2, z, -ang)); });
      const cg = own(new THREE.CylinderGeometry(0.55, 0.65, 6, 12)); cg.translate(0, 3, 0);
      inst(cg, own(new THREE.MeshStandardMaterial({ color: '#cfc2a6', roughness: 0.7 })), cols);
      inst(own(new THREE.BoxGeometry(1.5, 0.4, 1.5)), gold, caps);
      const band = new THREE.Mesh(own(new THREE.TorusGeometry(CR, 0.35, 6, low ? 64 : 128)), gold); band.rotation.x = Math.PI / 2; band.position.y = 6.6; this.group.add(band);
      const br: THREE.Matrix4[] = [], fire: THREE.Matrix4[] = [];
      ring(8, R + 1.2, (x, z, ang) => { br.push(M(x, 0, z, -ang)); fire.push(M(x, 1.9, z, -ang)); });
      const bg = own(new THREE.CylinderGeometry(0.6, 0.25, 1.6, 10)); bg.translate(0, 0.8, 0);
      inst(bg, gold, br);
      const f = inst(own(new THREE.SphereGeometry(0.55, 10, 8)), glow('#ff9a3d', 2.6), fire); f.renderOrder = 5;
    }
    void L;
  }

  /** rt = seconds since the round's go (null before go), taken = gear ids picked up, owners = uplink id → slot */
  update(rt: number | null, wall: number, taken: Set<number>, owners: Map<number, number>, colors: string[], crownMeter: number, crownSlot: number) {
    const a = this.arena;
    this.floorMat.uniforms.uTime.value = wall;
    const zone = scZoneAt(a, Math.max(0, rt ?? 0));
    this.floorMat.uniforms.uZone.value = zone && rt !== null && zone.r < a.R - 0.05 ? zone.r : 0;
    if (this.storm && this.stormMat) {
      const r = zone?.r ?? a.R;
      this.storm.scale.set(r, 1, r);
      this.storm.visible = rt !== null && r < a.R + 0.01;
      this.stormMat.uniforms.uTime.value = wall;
    }
    for (const p of this.pickups) {
      const vis = !taken.has(p.id) && (p.at === 0 || (rt !== null && rt >= p.at));
      p.obj.visible = vis;
      if (vis) { const it = p.obj.getObjectByName('item')!; it.rotation.y = wall * 1.6 + p.base; it.position.y = 1 + Math.sin(wall * 2.2 + p.base) * 0.12; }
    }
    for (const m of this.meteors) {
      const on = rt !== null && rt >= m.warn && rt < m.impact + 0.05;
      m.ring.visible = on;
      if (on) {
        const k = (rt! - m.warn) / (m.impact - m.warn);
        const mat = m.ring.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.35 + 0.35 * Math.abs(Math.sin(wall * 10)) * (0.5 + k);
        // falling rock from high up, slanted
        const h = 60 * (1 - k);
        m.rock.visible = m.trail.visible = k < 1;
        m.rock.position.set(m.x - h * 0.35, h + 0.8, m.z - h * 0.2);
        m.rock.rotation.set(wall * 3, wall * 2, 0);
        m.trail.position.copy(m.rock.position);
        m.trail.lookAt(m.x - (h + 10) * 0.35, h + 10, m.z - (h + 10) * 0.2);
        m.trail.rotateX(Math.PI / 2);
      } else { m.rock.visible = false; m.trail.visible = false; }
    }
    for (const u of this.uplinks) {
      const o = owners.get(u.id) ?? -1;
      const col = o >= 0 ? colors[o] ?? '#ffffff' : '#c8d0dc';
      u.mat.color.set(col); u.rmat.color.set(col).multiplyScalar(o >= 0 ? 1.8 : 1);
      u.mat.opacity = (o >= 0 ? 0.3 : 0.12) + Math.sin(wall * 3 + u.id) * 0.05;
    }
    if (this.crown) {
      this.crown.gem.rotation.y = wall * 0.8;
      this.crown.gem.position.y = 3.2 + Math.sin(wall * 1.5) * 0.15;
      const v = Math.max(0, Math.min(1, crownMeter));
      const R = this.meterGeoR;
      if (Math.abs(v - this.meterShown) > 0.004) {
        this.meterShown = v;
        this.crown.meter.geometry.dispose();
        this.crown.meter.geometry = new THREE.RingGeometry(R - 0.25, R, 64, 1, Math.PI / 2, Math.max(0.0001, v * Math.PI * 2));
      }
      this.crown.meterMat.color.set(crownSlot >= 0 ? colors[crownSlot] ?? '#f5c542' : '#f5c542').multiplyScalar(2);
    }
  }

  dispose() {
    for (const t of this.trash) t.dispose();
    this.crown?.meter.geometry.dispose();
  }
}

/** crimson banner with a gold crown emblem (canvas texture) */
function bannerTexture(bg: string, fg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, 128, 256);
  g.fillStyle = fg; g.fillRect(0, 0, 128, 10); g.fillRect(0, 246, 128, 10);
  // swallowtail
  g.fillStyle = '#000'; g.globalCompositeOperation = 'destination-out'; g.beginPath(); g.moveTo(40, 256); g.lineTo(64, 214); g.lineTo(88, 256); g.fill();
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = fg; g.beginPath();
  g.moveTo(30, 130); g.lineTo(36, 82); g.lineTo(50, 108); g.lineTo(64, 70); g.lineTo(78, 108); g.lineTo(92, 82); g.lineTo(98, 130); g.closePath(); g.fill();
  g.fillRect(30, 136, 68, 12);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
