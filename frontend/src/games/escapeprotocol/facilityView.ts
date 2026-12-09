/**
 * Escape Protocol facilities in 3D. One view per stage, built from the same deterministic epLayout() the server uses:
 * panelled walls with floor light strips, sliding blast doors, the exit gate, moving walls that rise and sink on their
 * schedule, laser grids that fire on their timers, terminals with symbol screens, keycards, energy cells, pressure plates
 * and, on the roof, the helipad with a hovering helicopter and red smoke. Nothing is re-simulated: timers come from the
 * stage clock, door and gate states from events.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EP_CELL, EpTile, epCellCenter, epDoorAt, epLaserOn, epMoverClosed, type EpLayout } from '@vortrix/sim';
import { DOOR_HEX, GATE_LETTER, SYMBOL_HEX, type FacilityModel } from './frames';

export interface Look { floorA: string; floorB: string; seam: string; wall: string; accent: string; strip: string; amb: number; key: number; keyColor: string; fill: string }
export const LOOKS: Record<string, Look> = {
  lockdown: { floorA: '#141b26', floorB: '#1b2433', seam: '#21e6ff', wall: '#202a3a', accent: '#21e6ff', strip: '#21e6ff', amb: 0.5, key: 1.5, keyColor: '#c8dcff', fill: '#21e6ff' },
  maze: { floorA: '#221a30', floorB: '#2e2440', seam: '#ff4f8a', wall: '#2e2640', accent: '#ff4f8a', strip: '#c07cff', amb: 0.62, key: 1.8, keyColor: '#f0d8ff', fill: '#ff4f8a' },
  override: { floorA: '#0f1a18', floorB: '#152420', seam: '#19e39a', wall: '#1a2a28', accent: '#19e39a', strip: '#19e39a', amb: 0.48, key: 1.5, keyColor: '#c8ffe8', fill: '#2478ff' },
  final: { floorA: '#3a3836', floorB: '#4a4642', seam: '#ffb020', wall: '#4a4e58', accent: '#ffb020', strip: '#19e39a', amb: 0.55, key: 2.2, keyColor: '#ffc890', fill: '#7a5aff' },
};

const floorVert = 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }';
const floorFrag = `
uniform vec3 uA; uniform vec3 uB; uniform vec3 uSeam; uniform float uTime; uniform float uRoof;
varying vec2 vP;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
void main(){
  vec2 cell = floor(vP / ${EP_CELL.toFixed(2)} + 0.5);
  vec2 f = fract(vP / ${EP_CELL.toFixed(2)} + 0.5);
  vec3 c = mix(uA, uB, h(cell) * 0.6);
  // four plates per cell with fine seams
  vec2 q = abs(fract(f * 2.0) - 0.5);
  float plate = smoothstep(0.47, 0.5, max(q.x, q.y));
  c *= 1.0 - plate * 0.35;
  // glowing cell seams, a slow scan pulse travelling across the floor
  vec2 e = abs(f - 0.5);
  float seam = smoothstep(0.475, 0.5, max(e.x, e.y));
  float scan = 0.55 + 0.45 * sin(vP.x * 0.35 + vP.y * 0.2 - uTime * 1.6);
  c += uSeam * seam * (uRoof > 0.5 ? 0.25 : 0.5) * scan;
  if (uRoof > 0.5) c *= 0.9 + 0.2 * h(floor(vP * 3.0));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const panelTex = (base: string, line: string) => canvasTex(256, 256, (g) => {
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 4; g.strokeRect(8, 8, 240, 240); g.strokeRect(8, 8, 240, 118);
  g.strokeStyle = line; g.globalAlpha = 0.18; g.lineWidth = 2; g.strokeRect(14, 14, 228, 106); g.strokeRect(14, 134, 228, 108);
  g.globalAlpha = 1; g.fillStyle = 'rgba(255,255,255,0.05)'; for (let k = 0; k < 6; k++) g.fillRect(24 + k * 36, 150, 20, 4);
});
const stripeTex = () => canvasTex(128, 128, (g) => {
  g.fillStyle = '#1a1a1a'; g.fillRect(0, 0, 128, 128); g.fillStyle = '#ffb020';
  for (let k = -4; k < 8; k++) { g.beginPath(); g.moveTo(k * 32, 0); g.lineTo(k * 32 + 16, 0); g.lineTo(k * 32 + 16 + 128, 128); g.lineTo(k * 32 + 128, 128); g.fill(); }
});
const screenTex = (sym: string, color: string) => canvasTex(256, 160, (g) => {
  g.fillStyle = '#04080c'; g.fillRect(0, 0, 256, 160);
  g.strokeStyle = color; g.lineWidth = 6; g.strokeRect(6, 6, 244, 148);
  g.fillStyle = color; g.font = '700 22px Inter, system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(sym === 'UPLINK' ? 'SAT UPLINK' : 'SECURITY NODE', 128, 40);
  g.font = '900 52px Inter, system-ui, sans-serif'; g.fillText(sym, 128, 104);
  g.globalAlpha = 0.35; for (let k = 0; k < 8; k++) g.fillRect(24 + k * 27, 124, 18, 14);
});
const exitTex = (txt: string, color: string) => canvasTex(256, 96, (g) => {
  g.fillStyle = '#03100a'; g.fillRect(0, 0, 256, 96); g.fillStyle = color; g.font = '900 64px Inter, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 128, 50);
});
const heliTex = () => canvasTex(256, 256, (g) => {
  g.fillStyle = '#2a2c30'; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#ffd23f'; g.lineWidth = 14; g.beginPath(); g.arc(128, 128, 104, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#e8ecf2'; g.font = '900 150px Inter, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('H', 128, 136);
});

type D = { dispose(): void };
export class FacilityView {
  readonly group = new THREE.Group();
  readonly look: Look;
  private trash: D[] = [];
  private floorMat: THREE.ShaderMaterial;
  private doors: { id: number; l: THREE.Object3D; r: THREE.Object3D; axis: 'x' | 'z'; lamp: THREE.MeshBasicMaterial; open: number }[] = [];
  private exitFields: THREE.MeshBasicMaterial[] = [];
  private gateBeams: THREE.MeshBasicMaterial[] = [];
  private plateField: { mat: THREE.MeshBasicMaterial; open: number }[] = [];
  private movers: { mesh: THREE.Mesh; id: number; h: number }[] = [];
  private lasers: { beams: THREE.MeshBasicMaterial; id: number; emit: THREE.MeshBasicMaterial }[] = [];
  private spinners: THREE.Object3D[] = [];
  private switches: { mat: THREE.MeshBasicMaterial; door: number }[] = [];
  private heli: { body: THREE.Group; rotor: THREE.Object3D; tail: THREE.Object3D; smoke: THREE.Mesh[] } | null = null;
  private board: { tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D; key: string } | null = null;

  constructor(readonly layout: EpLayout, low: boolean) {
    const L = layout, n = L.n, C = EP_CELL;
    this.look = LOOKS[L.type];
    const K = this.look;
    const own = <T extends D>(x: T) => { this.trash.push(x); return x; };
    const at = (c: number, r: number) => epCellCenter(n, c, r);
    const tile = (c: number, r: number) => (c < 0 || r < 0 || c >= n || r >= n ? EpTile.Wall : L.tiles[r * n + c]);
    const isWall = (c: number, r: number) => tile(c, r) === EpTile.Wall;
    const roof = L.type === 'final';
    // ---- floor
    this.floorMat = own(new THREE.ShaderMaterial({ vertexShader: floorVert, fragmentShader: floorFrag, uniforms: { uA: { value: new THREE.Color(K.floorA) }, uB: { value: new THREE.Color(K.floorB) }, uSeam: { value: new THREE.Color(K.seam) }, uTime: { value: 0 }, uRoof: { value: roof ? 1 : 0 } } }));
    const fg = own(new THREE.PlaneGeometry(n * C + 8, n * C + 8)); fg.rotateX(-Math.PI / 2);
    this.group.add(new THREE.Mesh(fg, this.floorMat));
    // ---- walls: panelled blocks, glowing caps, floor light strips facing every corridor
    const wallTex = own(panelTex(K.wall, K.accent));
    const wallMat = own(new THREE.MeshStandardMaterial({ map: wallTex, color: '#ffffff', metalness: 0.55, roughness: 0.5, envMapIntensity: 0.8 }));
    const capTex = own(canvasTex(128, 128, (g) => {
      g.fillStyle = roof ? '#3a3e46' : '#0b1118'; g.fillRect(0, 0, 128, 128);
      g.strokeStyle = K.accent; g.globalAlpha = 0.9; g.lineWidth = 5; g.strokeRect(3, 3, 122, 122);
      g.globalAlpha = 0.25; g.lineWidth = 2; g.strokeRect(18, 18, 92, 92);
      g.globalAlpha = 0.5; g.fillStyle = K.accent; g.fillRect(56, 56, 16, 16);
    }));
    const capMat = own(new THREE.MeshBasicMaterial({ map: capTex, color: new THREE.Color(1, 1, 1).multiplyScalar(roof ? 0.9 : 1.15), toneMapped: false }));
    const stripMat = own(new THREE.MeshBasicMaterial({ color: new THREE.Color(K.strip).multiplyScalar(1.8), toneMapped: false }));
    const walls: THREE.Matrix4[] = [], caps: THREE.Matrix4[] = [], strips: THREE.Matrix4[] = [];
    const H = (c: number, r: number) => (c === 0 || r === 0 || c === n - 1 || r === n - 1 ? (roof ? 1.2 : 3) : roof ? 1.6 : 2.3);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (!isWall(c, r)) continue;
      const [x, z] = at(c, r), h = H(c, r);
      walls.push(new THREE.Matrix4().compose(new THREE.Vector3(x, h / 2, z), new THREE.Quaternion(), new THREE.Vector3(C, h, C)));
      caps.push(new THREE.Matrix4().compose(new THREE.Vector3(x, h + 0.01, z), new THREE.Quaternion(), new THREE.Vector3(C * 0.98, 1, C * 0.98)));
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        if (isWall(c + dc, r + dr)) continue;
        const sx = x + dc * (C / 2 + 0.01), sz = z + dr * (C / 2 + 0.01);
        strips.push(new THREE.Matrix4().compose(new THREE.Vector3(sx, 0.22, sz), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dc !== 0 ? Math.PI / 2 : 0), new THREE.Vector3(C * 0.92, 1, 1)));
        if (!low) strips.push(new THREE.Matrix4().compose(new THREE.Vector3(sx, h - 0.25, sz), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dc !== 0 ? Math.PI / 2 : 0), new THREE.Vector3(C * 0.5, 0.6, 1)));
      }
    }
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, ms: THREE.Matrix4[]) => { const m = new THREE.InstancedMesh(geo, mat, Math.max(1, ms.length)); ms.forEach((x, i) => m.setMatrixAt(i, x)); m.count = ms.length; this.group.add(m); return m; };
    inst(own(new RoundedBoxGeometry(1, 1, 1, 2, 0.03)), wallMat, walls);
    inst(own(new THREE.BoxGeometry(1, 0.04, 1)), capMat, caps);
    inst(own(new THREE.BoxGeometry(1, 0.05, 0.03)), stripMat, strips);
    const corridorAxis = (c: number, r: number): 'x' | 'z' => (isWall(c - 1, r) && isWall(c + 1, r) ? 'z' : 'x');
    const dark = own(new THREE.MeshStandardMaterial({ color: '#141820', metalness: 0.8, roughness: 0.35 }));
    const stripeMat = own(new THREE.MeshStandardMaterial({ map: own(stripeTex()), metalness: 0.3, roughness: 0.6 }));
    const glowOf = (c: string, k = 2) => own(new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), toneMapped: false }));
    const beamOf = (c: string, o = 0.18) => own(new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
    const frame = (x: number, z: number, axis: 'x' | 'z', h: number, mat: THREE.Material) => {
      const g = new THREE.Group(); g.position.set(x, 0, z); if (axis === 'z') g.rotation.y = Math.PI / 2;
      const post = own(new THREE.BoxGeometry(0.22, h, 0.3));
      for (const s of [-1, 1]) { const p = new THREE.Mesh(post, mat); p.position.set(s * (C / 2 - 0.1), h / 2, 0); g.add(p); }
      const top = new THREE.Mesh(own(new THREE.BoxGeometry(C, 0.24, 0.32)), mat); top.position.y = h; g.add(top);
      this.group.add(g); return g;
    };
    // ---- tiles with machinery
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const t = tile(c, r);
      const [x, z] = at(c, r);
      if (t === EpTile.Door) {
        // the corridor runs along `axis`; the door spans across it
        // the corridor runs along `axis`; the door spans across it. Door and switch share a colour (amber, cyan, magenta, lime)
        const axis = corridorAxis(c, r) === 'z' ? 'x' : 'z';
        const id = Math.max(0, epDoorAt(L, c, r)), hex = DOOR_HEX[id % DOOR_HEX.length];
        const g = frame(x, z, axis, 2.5, dark);
        const half = own(new RoundedBoxGeometry(C / 2 - 0.12, 2.3, 0.16, 2, 0.03));
        const l = new THREE.Mesh(half, stripeMat), rr = new THREE.Mesh(half, stripeMat);
        l.position.set(-C / 4 + 0.05, 1.15, 0); rr.position.set(C / 4 - 0.05, 1.15, 0); g.add(l, rr);
        if (L.doors.length > 1) {
          const band = new THREE.Mesh(own(new THREE.BoxGeometry(C - 0.1, 0.1, 0.36)), glowOf(hex, 1.7)); band.position.y = 2.36; g.add(band);
          const ring = new THREE.Mesh(own(new THREE.RingGeometry(0.55, 0.7, 4, 1)), glowOf(hex, 1.3)); ring.rotation.set(-Math.PI / 2, 0, Math.PI / 4); ring.position.set(x, 0.03, z); this.group.add(ring);
        }
        const lampMat = own(new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2e5b').multiplyScalar(2), toneMapped: false }));
        const lamp = new THREE.Mesh(own(new THREE.SphereGeometry(0.12, 10, 8)), lampMat); lamp.position.set(0, 2.62, 0.18); g.add(lamp);
        this.doors.push({ id, l, r: rr, axis, lamp: lampMat, open: 0 });
      } else if (t === EpTile.Exit && !roof) {
        const axis = corridorAxis(c, r) === 'z' ? 'x' : 'z';
        const g = frame(x, z, axis, 3, glowOf('#19e39a', 0.9));
        const fieldMat = beamOf('#ff2e5b', 0.35); this.exitFields.push(fieldMat);
        const field = new THREE.Mesh(own(new THREE.PlaneGeometry(C - 0.4, 2.7)), fieldMat); field.position.y = 1.4; g.add(field);
        const signMat = own(new THREE.MeshBasicMaterial({ map: own(exitTex('EXIT', '#19e39a')), toneMapped: false }));
        const sign = new THREE.Mesh(own(new THREE.PlaneGeometry(1.6, 0.6)), signMat); sign.position.set(0, 3.55, 0); g.add(sign);
        const sign2 = sign.clone(); sign2.rotation.y = Math.PI; g.add(sign2);
        const pad = new THREE.Mesh(own(new THREE.RingGeometry(0.7, 1.05, 32)), glowOf('#19e39a', 1.4)); pad.rotation.x = -Math.PI / 2; pad.position.set(x, 0.03, z); this.group.add(pad);
      } else if (t === EpTile.PlateDoor) {
        const axis = corridorAxis(c, r) === 'z' ? 'x' : 'z';
        const g = frame(x, z, axis, 2.4, dark);
        const mat = beamOf('#ffb020', 0.5);
        for (let k = 0; k < 6; k++) { const b = new THREE.Mesh(own(new THREE.BoxGeometry(C - 0.4, 0.03, 0.03)), mat); b.position.y = 0.3 + k * 0.36; g.add(b); }
        const sheet = new THREE.Mesh(own(new THREE.PlaneGeometry(C - 0.4, 2.2)), mat); sheet.position.y = 1.15; g.add(sheet);
        this.plateField.push({ mat, open: 0 });
      } else if (t === EpTile.Mover) {
        const id = L.movers.findIndex((m) => m.c === c && m.r === r);
        const m = new THREE.Mesh(own(new RoundedBoxGeometry(C * 0.96, 2.2, C * 0.96, 2, 0.05)), stripeMat);
        m.position.set(x, -1.1, z); this.group.add(m);
        const slot = new THREE.Mesh(own(new THREE.PlaneGeometry(C * 0.98, C * 0.98)), glowOf('#ffb020', 0.6)); slot.rotation.x = -Math.PI / 2; slot.position.set(x, 0.02, z); slot.scale.setScalar(0.98);
        const frameRing = new THREE.Mesh(own(new THREE.RingGeometry(C * 0.44, C * 0.49, 4, 1)), glowOf('#ffb020', 1.6)); frameRing.rotation.set(-Math.PI / 2, 0, Math.PI / 4); frameRing.position.set(x, 0.03, z); this.group.add(frameRing);
        this.movers.push({ mesh: m, id, h: 0 });
      }
    }
    // ---- lasers
    for (const l of L.lasers) {
      const [x, z] = at(l.c, l.r);
      const axis = corridorAxis(l.c, l.r) === 'z' ? 'x' : 'z';
      const g = new THREE.Group(); g.position.set(x, 0, z); if (axis === 'z') g.rotation.y = Math.PI / 2;
      const emit = own(new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff2e5b').multiplyScalar(2), toneMapped: false }));
      for (const s of [-1, 1]) { const p = new THREE.Mesh(own(new THREE.BoxGeometry(0.16, 1.9, 0.16)), dark); p.position.set(s * (C / 2 - 0.12), 0.95, 0); g.add(p); for (let k = 0; k < 4; k++) { const e = new THREE.Mesh(own(new THREE.SphereGeometry(0.05, 8, 6)), emit); e.position.set(s * (C / 2 - 0.2), 0.35 + k * 0.42, 0); g.add(e); } }
      const beams = own(new THREE.MeshBasicMaterial({ color: '#ff2e5b', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      for (let k = 0; k < 4; k++) { const b = new THREE.Mesh(own(new THREE.CylinderGeometry(0.025, 0.025, C - 0.3, 6)), beams); b.rotation.z = Math.PI / 2; b.position.y = 0.35 + k * 0.42; g.add(b); }
      this.group.add(g);
      this.lasers.push({ beams, id: l.id, emit });
    }
    // ---- objects
    for (const b of L.objs) {
      const [x, z] = at(b.c, b.r);
      if (b.kind === 'switch') {
        const door = b.door ?? 0, hex = L.doors.length > 1 ? DOOR_HEX[door % DOOR_HEX.length] : '#ffb020';
        const base = new THREE.Mesh(own(new RoundedBoxGeometry(0.7, 1.1, 0.5, 2, 0.06)), dark); base.position.set(x, 0.55, z); this.group.add(base);
        const mat = own(new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(2), toneMapped: false }));
        const panel = new THREE.Mesh(own(new THREE.BoxGeometry(0.5, 0.36, 0.06)), mat); panel.position.set(x, 1.18, z); panel.rotation.x = -0.5; this.group.add(panel);
        const halo = new THREE.Mesh(own(new THREE.RingGeometry(0.75, 0.9, 32)), glowOf(hex, 1.2)); halo.rotation.x = -Math.PI / 2; halo.position.set(x, 0.03, z); this.group.add(halo);
        const pillar = new THREE.Mesh(own(new THREE.CylinderGeometry(0.08, 0.3, 4, 8, 1, true)), beamOf(hex, 0.14)); pillar.position.set(x, 2, z); this.group.add(pillar);
        this.switches.push({ mat, door });
      } else if (b.kind === 'keycard' || b.kind === 'cell') {
        const col = b.kind === 'keycard' ? '#21e6ff' : '#3dffb0';
        const holder = new THREE.Group(); holder.position.set(x, 1.1, z);
        const item = b.kind === 'keycard' ? new THREE.Mesh(own(new RoundedBoxGeometry(0.55, 0.36, 0.04, 2, 0.02)), glowOf(col, 1.8)) : new THREE.Mesh(own(new THREE.CapsuleGeometry(0.16, 0.42, 4, 12)), glowOf(col, 2));
        holder.add(item);
        if (b.kind === 'cell') for (const yy of [-0.32, 0.32]) { const rg = new THREE.Mesh(own(new THREE.TorusGeometry(0.26, 0.03, 6, 20)), dark); rg.rotation.x = Math.PI / 2; rg.position.y = yy; holder.add(rg); }
        this.group.add(holder); this.spinners.push(holder);
        const beam = new THREE.Mesh(own(new THREE.CylinderGeometry(0.12, 0.4, 6, 10, 1, true)), beamOf(col, 0.16)); beam.position.set(x, 3, z); this.group.add(beam);
        const ped = new THREE.Mesh(own(new THREE.CylinderGeometry(0.45, 0.55, 0.2, 16)), dark); ped.position.set(x, 0.1, z); this.group.add(ped);
      } else if (b.kind === 'terminal') {
        const sym = b.sym ?? 'NODE', col = SYMBOL_HEX[sym] ?? '#19e39a';
        const desk = new THREE.Mesh(own(new RoundedBoxGeometry(1.3, 0.9, 0.7, 2, 0.06)), dark); desk.position.set(x, 0.45, z); this.group.add(desk);
        const scr = new THREE.Mesh(own(new THREE.PlaneGeometry(1.3, 0.82)), own(new THREE.MeshBasicMaterial({ map: own(screenTex(sym, col)), toneMapped: false, side: THREE.DoubleSide })));
        scr.position.set(x, 1.45, z); scr.rotation.x = -0.25; this.group.add(scr); this.spinners.push(scr);
        const halo = new THREE.Mesh(own(new THREE.RingGeometry(0.85, 1.0, 32)), glowOf(col, 1.3)); halo.rotation.x = -Math.PI / 2; halo.position.set(x, 0.03, z); this.group.add(halo);
        const beam = new THREE.Mesh(own(new THREE.CylinderGeometry(0.2, 0.6, 7, 10, 1, true)), beamOf(col, 0.12)); beam.position.set(x, 3.5, z); this.group.add(beam);
      } else if (b.kind === 'plate') {
        const ring = new THREE.Mesh(own(new THREE.RingGeometry(0.6, 0.95, 6)), glowOf('#ffb020', 1.5)); ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0.03, z); this.group.add(ring);
        const disc = new THREE.Mesh(own(new THREE.CylinderGeometry(0.58, 0.62, 0.08, 6)), stripeMat); disc.position.set(x, 0.04, z); this.group.add(disc);
      }
    }
    // ---- entry gates: a breach pad with the gate letter and a light column that fades once the stage is under way
    L.starts.forEach(([sc, sr], k) => {
      const [x, z] = at(sc, sr);
      const pad = new THREE.Mesh(own(new THREE.RingGeometry(1.0, 1.15, 48)), glowOf(K.accent, 1.2)); pad.rotation.x = -Math.PI / 2; pad.position.set(x, 0.03, z); this.group.add(pad);
      if (L.starts.length < 2) return;
      const letter = GATE_LETTER[k] ?? String(k + 1);
      const decal = new THREE.Mesh(own(new THREE.PlaneGeometry(1.7, 1.7)), own(new THREE.MeshBasicMaterial({ map: own(canvasTex(128, 128, (g) => {
        g.clearRect(0, 0, 128, 128);
        g.strokeStyle = K.accent; g.lineWidth = 6; g.beginPath(); g.moveTo(64, 6); g.lineTo(122, 64); g.lineTo(64, 122); g.lineTo(6, 64); g.closePath(); g.stroke();
        g.fillStyle = K.accent; g.font = '900 66px Inter, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(letter, 64, 68);
      })), transparent: true, depthWrite: false, toneMapped: false })));
      // the letter reads upright from the facility centre (where the broadcast camera usually sits)
      decal.rotation.set(-Math.PI / 2, 0, Math.atan2(x, z) + Math.PI); decal.position.set(x, 0.04, z); this.group.add(decal);
      const beam = beamOf(K.accent, 0.2); this.gateBeams.push(beam);
      const col = new THREE.Mesh(own(new THREE.CylinderGeometry(0.9, 1.1, 9, 24, 1, true)), beam); col.position.set(x, 4.5, z); this.group.add(col);
    });
    // ---- clue board above the start room (System Override)
    if (L.type === 'override') {
      const c = document.createElement('canvas'); c.width = 512; c.height = 256;
      const tex = own(new THREE.CanvasTexture(c)); tex.colorSpace = THREE.SRGBColorSpace;
      const [x, z] = at(L.start[0], L.start[1]);
      const m = new THREE.Mesh(own(new THREE.PlaneGeometry(6, 3)), own(new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, transparent: true, side: THREE.DoubleSide })));
      m.position.set(x * 0.55, 6.5, z * 0.55); m.lookAt(0, 6.5, 0); m.rotateY(Math.PI);
      this.group.add(m);
      this.board = { tex, ctx: c.getContext('2d')!, key: '' };
    }
    // ---- rooftop helipad, helicopter, smoke
    if (roof) {
      const [x, z] = at(L.exit[0], L.exit[1]);
      const pad = new THREE.Mesh(own(new THREE.CylinderGeometry(1.25, 1.3, 0.1, 40)), own(new THREE.MeshStandardMaterial({ map: own(heliTex()), roughness: 0.7 }))); pad.position.set(x, 0.05, z); this.group.add(pad);
      const ringL = new THREE.Mesh(own(new THREE.TorusGeometry(1.35, 0.05, 6, 40)), glowOf('#ffd23f', 1.8)); ringL.rotation.x = Math.PI / 2; ringL.position.set(x, 0.12, z); this.group.add(ringL);
      const fieldMat = beamOf('#ff2e5b', 0.25); this.exitFields.push(fieldMat);
      const fieldC = new THREE.Mesh(own(new THREE.CylinderGeometry(1.3, 1.3, 2.5, 32, 1, true)), fieldMat); fieldC.position.set(x, 1.25, z); this.group.add(fieldC);
      const body = new THREE.Group(); body.position.set(x, 7, z);
      const hull = own(new THREE.MeshStandardMaterial({ color: '#2a3140', metalness: 0.7, roughness: 0.35 }));
      const cab = new THREE.Mesh(own(new THREE.CapsuleGeometry(0.9, 1.6, 6, 16)), hull); cab.rotation.z = Math.PI / 2; body.add(cab);
      const glass = new THREE.Mesh(own(new THREE.SphereGeometry(0.75, 16, 12, 0, Math.PI)), own(new THREE.MeshStandardMaterial({ color: '#7fd4ff', metalness: 0.9, roughness: 0.1, emissive: new THREE.Color('#103040') }))); glass.rotation.y = -Math.PI / 2; glass.position.set(1.15, 0.15, 0); body.add(glass);
      const boom = new THREE.Mesh(own(new THREE.CylinderGeometry(0.12, 0.28, 3.4, 10)), hull); boom.rotation.z = Math.PI / 2; boom.position.set(-2.6, 0.25, 0); body.add(boom);
      const fin = new THREE.Mesh(own(new THREE.BoxGeometry(0.5, 0.9, 0.08)), hull); fin.position.set(-4.2, 0.6, 0); body.add(fin);
      const rotor = new THREE.Group(); rotor.position.y = 1.0;
      for (let k = 0; k < 4; k++) { const bl = new THREE.Mesh(own(new THREE.BoxGeometry(5.2, 0.04, 0.22)), dark); bl.rotation.y = (k / 4) * Math.PI; rotor.add(bl); }
      body.add(rotor);
      const tail = new THREE.Group(); tail.position.set(-4.2, 0.6, 0.12);
      for (let k = 0; k < 2; k++) { const bl = new THREE.Mesh(own(new THREE.BoxGeometry(1.1, 0.1, 0.03)), dark); bl.rotation.z = k * Math.PI / 2; tail.add(bl); }
      body.add(tail);
      const nav = new THREE.Mesh(own(new THREE.SphereGeometry(0.1, 8, 6)), glowOf('#ff2e5b', 3)); nav.position.set(-4.3, 1.1, 0); body.add(nav);
      body.rotation.y = Math.atan2(z, -x);
      this.group.add(body);
      const smokeMat = own(new THREE.MeshStandardMaterial({ color: '#b83a34', transparent: true, opacity: 0.16, depthWrite: false, roughness: 1, emissive: new THREE.Color('#5a1010') }));
      const smoke: THREE.Mesh[] = [];
      const sg = own(new THREE.IcosahedronGeometry(0.5, 1));
      for (let k = 0; k < (low ? 10 : 22); k++) { const s = new THREE.Mesh(sg, smokeMat); s.userData.k = k; this.group.add(s); smoke.push(s); }
      const [flx, flz] = this.flareAt();
      const flare = new THREE.Mesh(own(new THREE.CylinderGeometry(0.08, 0.1, 0.4, 8)), glowOf('#ff3b3b', 3)); flare.position.set(flx, 0.2, flz); this.group.add(flare);
      this.heli = { body, rotor, tail, smoke };
    }
  }

  /** the red smoke flare: beside the helipad, on its wall side (a pad in the middle of the roof uses the deck corner) */
  private flareAt(): [number, number] {
    const L = this.layout, [x, z] = epCellCenter(L.n, L.exit[0], L.exit[1]);
    if (Math.abs(x) < 1 && Math.abs(z) < 1) return [x + 2.1, z + 2.1];
    return [x - Math.sign(x) * 0.9, z - Math.sign(z) * 0.9];
  }

  update(rt: number | null, t: number, wall: number, model: FacilityModel, extra: { overrideBest: number; exitOpen: boolean }) {
    const L = this.layout;
    this.floorMat.uniforms.uTime.value = wall;
    const play = rt !== null;
    const gateFade = play ? Math.max(0, 1 - rt! / 4) : 1;
    for (const b of this.gateBeams) b.opacity = 0.05 + 0.2 * gateFade + (play ? 0 : Math.sin(wall * 3) * 0.04);
    for (const d of this.doors) {
      // each blast door slides open the first time any operative opens it (in its own run)
      const at = model.doorAt.get(d.id);
      const target = at !== undefined && t >= at ? 1 : 0;
      d.open += (target - d.open) * 0.08;
      d.l.position.x = -EP_CELL / 4 + 0.05 - d.open * (EP_CELL / 2 - 0.15);
      d.r.position.x = EP_CELL / 4 - 0.05 + d.open * (EP_CELL / 2 - 0.15);
      d.lamp.color.set(target ? '#3dffb0' : '#ff2e5b').multiplyScalar(2);
    }
    for (const s of this.switches) {
      const at = model.doorAt.get(s.door);
      const on = at !== undefined && t >= at;
      s.mat.color.set(on ? '#3dffb0' : L.doors.length > 1 ? DOOR_HEX[s.door % DOOR_HEX.length] : '#ffb020').multiplyScalar(2);
    }
    const exitOpen = extra.exitOpen || L.type === 'maze';
    for (const f of this.exitFields) { f.color.set(exitOpen ? '#19e39a' : '#ff2e5b'); f.opacity = (exitOpen ? 0.12 : 0.32) + Math.sin(wall * 4) * 0.05; }
    for (const p of this.plateField) {
      const target = model.plateUntil > t ? 1 : 0;
      p.open += (target - p.open) * 0.1;
      p.mat.opacity = 0.5 * (1 - p.open) + 0.04;
    }
    for (const m of this.movers) {
      const timed = L.movers[m.id];
      const closed = play && timed ? epMoverClosed(timed, rt!) : false;
      m.h += ((closed ? 1 : 0) - m.h) * 0.12;
      m.mesh.position.y = -1.1 + m.h * 2.2;
    }
    for (const l of this.lasers) {
      const timed = L.lasers[l.id];
      const on = play && epLaserOn(timed, rt!);
      l.beams.opacity = on ? 0.75 + Math.sin(wall * 40 + l.id) * 0.2 : 0.06;
      l.emit.color.set(on ? '#ff2e5b' : '#5a1020').multiplyScalar(on ? 2.4 : 1);
    }
    for (const s of this.spinners) { if (s.type === 'Group') { s.rotation.y = wall * 1.4; s.position.y = 1.1 + Math.sin(wall * 2) * 0.1; } }
    if (this.heli) {
      const h = this.heli;
      h.rotor.rotation.y = wall * 22; h.tail.rotation.z = wall * 30;
      const land = model.firstEscape !== null && t >= model.firstEscape ? Math.min(1, (t - model.firstEscape) / 3) : 0;
      h.body.position.y = 7 - land * 1.5 + Math.sin(wall * 1.3) * 0.2;
      const [fx, fz] = this.flareAt();
      for (const s of h.smoke) {
        const k = s.userData.k as number, life = ((wall * 0.35 + k / h.smoke.length) % 1);
        s.position.set(fx + Math.sin(k * 7) * life * 1.4 + life * 1.5, 0.3 + life * 6, fz + Math.cos(k * 5) * life * 1.0);
        s.scale.setScalar(0.3 + life * 1.1);
        (s.material as THREE.MeshStandardMaterial).opacity = 0.16;
      }
    }
    if (this.board) {
      const key = `${extra.overrideBest}`;
      if (key !== this.board.key) {
        this.board.key = key;
        const g = this.board.ctx;
        g.clearRect(0, 0, 512, 256);
        g.fillStyle = 'rgba(4,12,10,0.86)'; g.fillRect(0, 0, 512, 256);
        g.strokeStyle = '#19e39a'; g.lineWidth = 6; g.strokeRect(4, 4, 504, 248);
        g.fillStyle = '#19e39a'; g.font = '900 54px Inter, system-ui, sans-serif'; g.textAlign = 'center';
        g.fillText(`OVERRIDE ${extra.overrideBest}/3`, 256, 72);
        g.font = '600 24px Inter, system-ui, sans-serif'; g.fillStyle = '#c8ffe8';
        L.clues.forEach((cl, k) => g.fillText(cl, 256, 140 + k * 40));
        this.board.tex.needsUpdate = true;
      }
    }
  }

  dispose() { for (const d of this.trash) d.dispose(); }
}
