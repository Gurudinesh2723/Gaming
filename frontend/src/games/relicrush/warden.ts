/**
 * The Relic Warden: an original hovering sentinel of basalt plates bound by molten amber seams, with a single great
 * eye in a wedge mask, a crown of orbiting rune shards, two floating stone hands that reach for the runners and a dust
 * vortex for legs. It chases down the causeway, reaches for the straggler and claims relics with an eye beam (no
 * violence: a caught runner is wrapped in light and teleported to the stands).
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const AMBER = new THREE.Color('#FFB347');

function runeTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 256);
  g.strokeStyle = '#ffffff'; g.lineWidth = 6; g.lineCap = 'round';
  const glyph = (x: number, y: number, k: number) => {
    g.beginPath();
    if (k % 3 === 0) { g.moveTo(x, y - 22); g.lineTo(x, y + 22); g.moveTo(x - 14, y - 8); g.lineTo(x + 14, y + 8); }
    else if (k % 3 === 1) { g.moveTo(x - 16, y + 18); g.lineTo(x, y - 20); g.lineTo(x + 16, y + 18); g.moveTo(x - 8, y + 4); g.lineTo(x + 8, y + 4); }
    else { g.arc(x, y, 14, 0.3, Math.PI * 1.7); g.moveTo(x, y - 24); g.lineTo(x, y + 24); }
    g.stroke();
  };
  glyph(64, 50, 0); glyph(64, 128, 1); glyph(64, 206, 2);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Warden {
  readonly group = new THREE.Group();
  private body = new THREE.Group();
  private mask = new THREE.Group();
  private eye: THREE.Mesh;
  private eyeMat: THREE.MeshBasicMaterial;
  private eyeHalo: THREE.Mesh;
  private edgeMat!: THREE.LineBasicMaterial;
  private seamMat: THREE.MeshBasicMaterial;
  private crown = new THREE.Group();
  private hands: THREE.Group[] = [];
  private vortex: THREE.Mesh;
  private vortexMat: THREE.ShaderMaterial;
  private debris: THREE.InstancedMesh;
  private beam: THREE.Mesh;
  private beamMat: THREE.MeshBasicMaterial;
  private beamT = -1;
  private beamTo = new THREE.Vector3();
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private texs: THREE.Texture[] = [];
  /** current reach 0..1 (hands forward) and eye intensity, eased */
  private reach = 0;
  private bright = 0.2;
  readonly eyeWorld = new THREE.Vector3();

  constructor(low: boolean) {
    const G = <T extends THREE.BufferGeometry>(g: T) => { this.geos.push(g); return g; };
    const stone = new THREE.MeshStandardMaterial({ color: '#2a2622', roughness: 0.42, metalness: 0.35, envMapIntensity: 1.0 });
    const plate = new THREE.MeshStandardMaterial({ color: '#4a4038', roughness: 0.55, metalness: 0.25, envMapIntensity: 0.9 });
    this.seamMat = new THREE.MeshBasicMaterial({ color: AMBER.clone().multiplyScalar(2.2), toneMapped: false });
    this.eyeMat = new THREE.MeshBasicMaterial({ color: AMBER.clone().multiplyScalar(3), toneMapped: false });
    const rune = runeTexture(); this.texs.push(rune);
    const runeMat = new THREE.MeshBasicMaterial({ map: rune, transparent: true, color: AMBER.clone().multiplyScalar(2.4), toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending });
    this.mats.push(stone, plate, this.seamMat, this.eyeMat, runeMat);
    // torso: a tapering six sided basalt column
    const torso = new THREE.Mesh(G(new THREE.CylinderGeometry(1.15, 0.55, 2.7, 6, 1)), stone); torso.position.y = 0.2; this.body.add(torso);
    const chestRune = new THREE.Mesh(G(new THREE.PlaneGeometry(0.62, 1.24)), runeMat); chestRune.position.set(0, 0.35, 0.99); chestRune.rotation.x = -0.12; this.body.add(chestRune);
    for (const y of [-0.55, 0.95]) { const ring = new THREE.Mesh(G(new THREE.TorusGeometry(y > 0 ? 1.06 : 0.75, 0.05, 6, 6)), this.seamMat); ring.rotation.x = Math.PI / 2; ring.position.y = y; this.body.add(ring); }
    // pauldrons
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(G(new RoundedBoxGeometry(1.25, 0.55, 1.15, 2, 0.12)), plate); p.position.set(sx * 1.25, 1.25, 0); p.rotation.z = sx * -0.35; this.body.add(p);
      const s = new THREE.Mesh(G(new THREE.BoxGeometry(1.1, 0.05, 0.05)), this.seamMat); s.position.set(sx * 1.25, 1.02, 0.56); s.rotation.z = sx * -0.35; this.body.add(s);
    }
    // glowing seams outlining the basalt plates
    const edgeMat = new THREE.LineBasicMaterial({ color: AMBER.clone().multiplyScalar(2), toneMapped: false, transparent: true, opacity: 0.9 });
    this.mats.push(edgeMat);
    this.edgeMat = edgeMat;
    for (const m of [torso, ...this.body.children.filter((o) => o instanceof THREE.Mesh && o.material === plate)] as THREE.Mesh[]) {
      const e = new THREE.LineSegments(G(new THREE.EdgesGeometry(m.geometry, 35)), edgeMat);
      e.position.copy(m.position); e.rotation.copy(m.rotation); e.scale.copy(m.scale);
      this.body.add(e);
    }
    // the mask: a wedge with one great eye
    const face = new THREE.Mesh(G(new THREE.OctahedronGeometry(0.85, 0)), plate); face.scale.set(0.95, 1.15, 0.7); this.mask.add(face);
    const brow = new THREE.Mesh(G(new RoundedBoxGeometry(1.4, 0.2, 0.4, 2, 0.06)), stone); brow.position.set(0, 0.28, 0.42); brow.rotation.x = 0.3; this.mask.add(brow);
    this.eye = new THREE.Mesh(G(new THREE.SphereGeometry(0.34, 18, 12)), this.eyeMat); this.eye.position.set(0, 0.05, 0.62); this.eye.scale.set(1.3, 0.75, 0.6); this.mask.add(this.eye);
    this.eyeHalo = new THREE.Mesh(G(new THREE.SphereGeometry(0.75, 16, 10)), new THREE.MeshBasicMaterial({ color: AMBER.clone(), transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.mats.push(this.eyeHalo.material as THREE.Material);
    this.eyeHalo.position.set(0, 0.05, 0.7); this.eyeHalo.scale.set(1.3, 0.8, 0.4); this.mask.add(this.eyeHalo);
    const slit = new THREE.Mesh(G(new THREE.BoxGeometry(0.04, 0.9, 0.05)), this.seamMat); slit.position.set(0, -0.35, 0.5); this.mask.add(slit);
    const faceEdge = new THREE.LineSegments(G(new THREE.EdgesGeometry(face.geometry, 20)), this.seamMat); faceEdge.scale.copy(face.scale); this.mask.add(faceEdge);
    this.mask.position.set(0, 2.05, 0.15);
    this.body.add(this.mask);
    // crown of rune shards
    const shard = G(new THREE.TetrahedronGeometry(0.28, 0));
    for (let k = 0; k < 7; k++) { const m = new THREE.Mesh(shard, this.seamMat); const a = (k / 7) * Math.PI * 2; m.position.set(Math.cos(a) * 1.55, 0, Math.sin(a) * 1.55); m.scale.set(0.7, 1.8, 0.7); this.crown.add(m); }
    this.crown.position.y = 3.15;
    this.body.add(this.crown);
    // floating hands
    const palm = G(new RoundedBoxGeometry(0.75, 0.95, 0.28, 2, 0.08));
    const finger = G(new THREE.CapsuleGeometry(0.085, 0.45, 3, 6));
    for (const sx of [-1, 1]) {
      const h = new THREE.Group();
      h.add(new THREE.Mesh(palm, plate));
      for (let f = 0; f < 4; f++) { const m = new THREE.Mesh(finger, stone); m.position.set(-0.27 + f * 0.18, 0.72, 0); m.rotation.x = -0.35; h.add(m); }
      const th = new THREE.Mesh(finger, stone); th.position.set(sx * -0.42, 0.15, 0.08); th.rotation.z = sx * 0.9; h.add(th);
      const sm = new THREE.Mesh(G(new THREE.BoxGeometry(0.5, 0.04, 0.04)), this.seamMat); sm.position.set(0, 0.0, 0.15); h.add(sm);
      h.scale.setScalar(1.25);
      this.body.add(h);
      this.hands.push(h);
    }
    // vortex of dust and amber light below (no legs)
    this.vortexMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uCol: { value: new THREE.Color('#ffb060') }, uI: { value: 0.6 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform float uTime, uI; uniform vec3 uCol; varying vec2 vUv; void main(){ float s = sin(vUv.x * 37.7 + vUv.y * 9.0 - uTime * 7.0) * 0.5 + 0.5; float a = s * smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.55, vUv.y) * uI; gl_FragColor = vec4(uCol * (0.6 + s), a * 0.55); }',
    });
    this.mats.push(this.vortexMat);
    this.vortex = new THREE.Mesh(G(new THREE.CylinderGeometry(0.5, 2.1, 2.6, 24, 1, true)), this.vortexMat);
    this.vortex.position.y = -1.9;
    this.body.add(this.vortex);
    const rock = G(new THREE.DodecahedronGeometry(0.22, 0));
    this.debris = new THREE.InstancedMesh(rock, stone, low ? 8 : 16);
    this.debris.frustumCulled = false;
    this.body.add(this.debris);
    // eye beam
    this.beamMat = new THREE.MeshBasicMaterial({ color: AMBER.clone().multiplyScalar(2.6), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.mats.push(this.beamMat);
    const bg = G(new THREE.CylinderGeometry(0.09, 0.22, 1, 10, 1, true)); bg.translate(0, 0.5, 0); bg.rotateX(Math.PI / 2);
    this.beam = new THREE.Mesh(bg, this.beamMat);
    this.beam.frustumCulled = false;
    this.beam.renderOrder = 12;
    this.group.add(this.body, this.beam);
    this.body.position.y = 3.0;
    this.group.scale.setScalar(1.25);
  }

  /** claim a relic: an eye beam to the target for 0.7 s */
  zap(target: THREE.Vector3, wall: number) { this.beamT = wall; this.beamTo.copy(target); }

  /**
   * pose at (x, z) facing yaw; state 0 waiting (dim, inside the gate), 1 chasing, 2 drawing in a relic; reach 0..1
   * (how close the straggler is).
   */
  update(x: number, z: number, yaw: number, state: number, reach: number, wall: number, dt: number) {
    const g = this.group;
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    const k = Math.min(1, dt * 4);
    this.reach += ((state === 1 ? reach : state === 2 ? 0.3 : 0) - this.reach) * k;
    this.bright += ((state === 0 ? 0.25 : state === 2 ? 1.4 : 0.8 + reach * 0.6) - this.bright) * k;
    const flick = 0.9 + Math.sin(wall * 23) * 0.05 + Math.sin(wall * 7.3) * 0.05;
    this.eyeMat.color.copy(AMBER).multiplyScalar(1.2 + this.bright * 2.2 * flick);
    this.seamMat.color.copy(AMBER).multiplyScalar(0.8 + this.bright * 1.5);
    this.edgeMat.color.copy(AMBER).multiplyScalar(0.9 + this.bright * 1.4);
    (this.eyeHalo.material as THREE.MeshBasicMaterial).opacity = 0.15 + this.bright * 0.25 * flick;
    this.eyeHalo.scale.set(1.3 + this.bright * 0.3, 0.8 + this.bright * 0.2, 0.4);
    this.body.position.y = 3.0 + Math.sin(wall * 1.7) * 0.18;
    this.body.rotation.x = 0.12 + this.reach * 0.22;
    this.body.rotation.z = Math.sin(wall * 1.1) * 0.04;
    this.mask.rotation.y = Math.sin(wall * 0.7) * 0.15;
    this.crown.rotation.y = wall * (0.8 + this.bright * 0.6);
    this.crown.children.forEach((m, i) => { m.position.y = Math.sin(wall * 2.2 + i) * 0.15; });
    this.hands.forEach((h, i) => {
      const sx = i === 0 ? -1 : 1;
      const sway = Math.sin(wall * 1.6 + i * 1.7);
      h.position.set(sx * (2.25 - this.reach * 0.6), 0.6 + sway * 0.18 + this.reach * 0.4, 0.4 + this.reach * 2.3);
      h.rotation.set(-0.6 - this.reach * 0.9, sx * 0.25, sx * (0.25 + sway * 0.08));
    });
    this.vortexMat.uniforms.uTime.value = wall;
    this.vortexMat.uniforms.uI.value = 0.35 + this.bright * 0.5;
    const n = this.debris.count;
    for (let i = 0; i < n; i++) {
      const a = wall * (0.9 + (i % 3) * 0.25) + (i / n) * Math.PI * 2;
      const r = 1.2 + (i % 4) * 0.35;
      M4.compose(V.set(Math.cos(a) * r, -2.3 + ((i * 0.37 + wall * 0.4) % 1) * 1.6, Math.sin(a) * r), Q.setFromEuler(E.set(a, a * 1.3, 0)), S.setScalar(0.6 + (i % 3) * 0.3));
      this.debris.setMatrixAt(i, M4);
    }
    this.debris.instanceMatrix.needsUpdate = true;
    g.updateMatrixWorld(true);
    this.eye.getWorldPosition(this.eyeWorld);
    // beam
    const bt = wall - this.beamT;
    if (this.beamT >= 0 && bt < 0.75) {
      this.beamMat.opacity = Math.min(1, bt * 8) * Math.max(0, 1 - bt / 0.75);
      const from = this.eyeWorld, to = this.beamTo;
      const len = from.distanceTo(to);
      this.beam.position.copy(from);
      this.group.worldToLocal(this.beam.position);
      this.beam.scale.set(1 + Math.sin(wall * 60) * 0.2, 1 + Math.sin(wall * 60) * 0.2, len / this.group.scale.x);
      const lt = this.group.worldToLocal(to.clone());
      this.beam.lookAt(this.group.localToWorld(lt.clone()));
      this.beam.visible = true;
    } else { this.beam.visible = false; this.beamMat.opacity = 0; }
  }

  dispose() {
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
    this.debris.dispose();
  }
}
const M4 = new THREE.Matrix4(), V = new THREE.Vector3(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), E = new THREE.Euler();
