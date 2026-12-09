/**
 * The Stormcaller: ProxPlay's own drop carrier. A lens shaped twin envelope in white and storm blue with an
 * amber keel, a glass bridge gondola, four ducted lift rotors on outriggers, swept tail fins, a glowing drop bay and
 * running lights. It flies the board's airship line at the height from the replay while agents jump out of the bay.
 */
import * as THREE from 'three';

export class Airship {
  readonly group = new THREE.Group();
  private rotors: THREE.Object3D[] = [];
  private bay: THREE.Mesh;
  private beacons: THREE.Mesh[] = [];
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];

  constructor() {
    const g = <T extends THREE.BufferGeometry>(x: T) => { this.geos.push(x); return x; };
    const m = <T extends THREE.Material>(x: T) => { this.mats.push(x); return x; };
    const white = m(new THREE.MeshStandardMaterial({ color: '#eef2f8', roughness: 0.35, metalness: 0.25 }));
    const blue = m(new THREE.MeshStandardMaterial({ color: '#3FA9FF', roughness: 0.3, metalness: 0.4, emissive: '#0a2a50', emissiveIntensity: 0.5 }));
    const amber = m(new THREE.MeshStandardMaterial({ color: '#FFB23F', roughness: 0.35, metalness: 0.5 }));
    const dark = m(new THREE.MeshStandardMaterial({ color: '#1a2230', roughness: 0.5, metalness: 0.7 }));
    const glass = m(new THREE.MeshStandardMaterial({ color: '#0d2a44', roughness: 0.05, metalness: 0.9, emissive: '#3FA9FF', emissiveIntensity: 0.8 }));
    const glow = m(new THREE.MeshBasicMaterial({ color: '#9fe0ff', toneMapped: false }));
    const S = 0.8;
    const fs = new THREE.Shape();
    fs.moveTo(0, 0); fs.lineTo(7 * S, 0); fs.lineTo(2.5 * S, 7.5 * S); fs.lineTo(-1.5 * S, 7.5 * S); fs.closePath();
    const finGeo = g(new THREE.ExtrudeGeometry(fs, { depth: 0.6 * S, bevelEnabled: true, bevelSize: 0.25 * S, bevelThickness: 0.25 * S, bevelSegments: 2 }));
    finGeo.translate(-3.5 * S, 0, 0); finGeo.rotateY(Math.PI);
    const env = g(new THREE.SphereGeometry(1, 32, 18));
    for (const side of [-1, 1]) {
      const e = new THREE.Mesh(env, white);
      e.scale.set(26 * S, 6.2 * S, 6 * S);
      e.position.set(0, 3 * S, side * 6.2 * S);
      this.group.add(e);
      const band = new THREE.Mesh(g(new THREE.CylinderGeometry(6.3 * S, 6.3 * S, 2.2 * S, 28, 1, true)), blue);
      band.rotation.z = Math.PI / 2; band.scale.set(1, 1, 1);
      band.position.set(6 * S, 3 * S, side * 6.2 * S);
      band.scale.set(0.97, 1, 0.97);
      this.group.add(band);
      const nose = new THREE.Mesh(g(new THREE.SphereGeometry(1, 16, 10)), amber);
      nose.scale.set(2.2 * S, 2.6 * S, 2.6 * S);
      nose.position.set(25 * S, 3 * S, side * 6.2 * S);
      this.group.add(nose);
      // swept tail fin and a glowing running stripe along the envelope
      const fin = new THREE.Mesh(finGeo, amber);
      fin.position.set(-20 * S, 6.5 * S, side * 6.2 * S - 0.3 * S);
      this.group.add(fin);
      const fin2 = new THREE.Mesh(finGeo, amber);
      fin2.rotation.x = side * Math.PI / 2; fin2.position.set(-20 * S, 3 * S, side * 6.2 * S + side * 3.2 * S);
      fin2.scale.set(0.8, 0.8, 1);
      this.group.add(fin2);
      const strip = new THREE.Mesh(g(new THREE.BoxGeometry(30 * S, 0.25 * S, 0.25 * S)), glow);
      strip.position.set(-2 * S, 3 * S, side * 12.25 * S);
      this.group.add(strip);
    }
    // central wing / keel joining the envelopes
    const keel = new THREE.Mesh(g(new THREE.BoxGeometry(34 * S, 1.2 * S, 12 * S)), dark);
    keel.position.set(-2 * S, 0.6 * S, 0);
    this.group.add(keel);
    const stripe = new THREE.Mesh(g(new THREE.BoxGeometry(34.2 * S, 0.35 * S, 12.2 * S)), amber);
    stripe.position.set(-2 * S, 1.25 * S, 0);
    this.group.add(stripe);
    const tailWing = new THREE.Mesh(g(new THREE.BoxGeometry(5 * S, 0.6 * S, 26 * S)), white);
    tailWing.position.set(-24 * S, 3 * S, 0);
    this.group.add(tailWing);
    // gondola with the glass bridge and the drop bay
    const gond = new THREE.Mesh(g(new THREE.CapsuleGeometry(2.6 * S, 14 * S, 4, 12)), white);
    gond.rotation.z = Math.PI / 2; gond.position.set(2 * S, -1.6 * S, 0);
    this.group.add(gond);
    const bridge = new THREE.Mesh(g(new THREE.SphereGeometry(2.4 * S, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2)), glass);
    bridge.rotation.z = -Math.PI / 2; bridge.position.set(9.5 * S, -1.6 * S, 0);
    this.group.add(bridge);
    for (let k = 0; k < 6; k++) {
      const w = new THREE.Mesh(g(new THREE.BoxGeometry(1.2 * S, 0.6 * S, 0.1)), glow);
      w.position.set((-4 + k * 2) * S, -1.2 * S, 2.62 * S);
      const w2 = w.clone(); w2.position.z = -2.62 * S;
      this.group.add(w, w2);
    }
    this.bay = new THREE.Mesh(g(new THREE.BoxGeometry(6 * S, 0.3 * S, 3 * S)), m(new THREE.MeshBasicMaterial({ color: '#FFB23F', toneMapped: false })));
    this.bay.position.set(-1 * S, -4.2 * S, 0);
    this.group.add(this.bay);
    // ducted rotors on outriggers
    const duct = g(new THREE.TorusGeometry(3 * S, 0.45 * S, 8, 24));
    const blade = g(new THREE.BoxGeometry(5.6 * S, 0.12 * S, 0.7 * S));
    for (const [x, z] of [[12, 15], [12, -15], [-14, 15], [-14, -15]]) {
      const arm = new THREE.Mesh(g(new THREE.BoxGeometry(1 * S, 0.8 * S, 6 * S)), dark);
      arm.position.set(x * S, 1.2 * S, (z - Math.sign(z) * 3) * S);
      const d = new THREE.Mesh(duct, blue);
      d.rotation.x = Math.PI / 2; d.position.set(x * S, 1.2 * S, z * S);
      const hub = new THREE.Object3D();
      hub.position.set(x * S, 1.2 * S, z * S);
      const b1 = new THREE.Mesh(blade, dark), b2 = new THREE.Mesh(blade, dark);
      b2.rotation.y = Math.PI / 2;
      hub.add(b1, b2);
      this.rotors.push(hub);
      const bc = new THREE.Mesh(g(new THREE.SphereGeometry(0.5 * S, 8, 6)), m(new THREE.MeshBasicMaterial({ color: z > 0 ? '#5cf2a0' : '#ff4d6d', toneMapped: false })));
      bc.position.set(x * S, 2.2 * S, z * S);
      this.beacons.push(bc);
      this.group.add(arm, d, hub, bc);
    }
    this.group.visible = false;
  }

  /** place along the line: from/to in scene coords, progress 0..1 (< 0 hidden) */
  update(fx: number, fz: number, tx: number, tz: number, y: number, p: number, wall: number) {
    const on = p >= 0 && p <= 1;
    this.group.visible = on;
    if (!on) return;
    const x = fx + (tx - fx) * p, z = fz + (tz - fz) * p;
    // ride a little above the replay drop height so the bay sits just over the jumping agents
    this.group.position.set(x, y + 4 + Math.sin(wall * 0.8) * 0.5, z);
    this.group.rotation.set(Math.sin(wall * 0.6) * 0.02, -Math.atan2(tz - fz, tx - fx), 0);
    for (const r of this.rotors) r.rotation.y = wall * 14;
    const blink = Math.sin(wall * 6) > 0.6;
    for (const b of this.beacons) b.visible = blink;
    (this.bay.material as THREE.MeshBasicMaterial).color.setScalar(1).set(Math.sin(wall * 4) > 0 ? '#FFB23F' : '#ffe0a0');
  }

  dispose() { for (const g of this.geos) g.dispose(); for (const m of this.mats) m.dispose(); }
}
