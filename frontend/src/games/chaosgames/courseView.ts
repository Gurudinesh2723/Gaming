/**
 * Chaos Games course visuals: bright glossy inflatables over a cyan splash pool. Built from the same deterministic
 * cgCourse() the server uses; every moving part is animated with the shared time functions (platPos, obsAngle, obsX,
 * bumperPos) and the tile states (lava, rings, cracks) from the round clock and events. Nothing is re-simulated.
 *
 * Obstacle Dash runs along the sim +z axis; it is turned to the stadium's long axis: three.x = z - mid, three.z = x.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { cgBumperPos, cgLavaState, cgObsActive, cgObsAngle, cgObsX, cgPlatPos, cgRingState, type CgCourse } from '@vortrix/sim';

type Disp = { dispose(): void };
const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');

function stripeTex(a: string, b: string, n = 8, vertical = false) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const g = c.getContext('2d')!;
  for (let i = 0; i < n; i++) { g.fillStyle = i % 2 ? b : a; if (vertical) g.fillRect(0, (i * 128) / n, 128, 128 / n + 1); else g.fillRect((i * 128) / n, 0, 128 / n + 1, 128); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
function chevronTex(base: string, mark: string) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = base; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = mark; g.lineWidth = 14; g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(34, 88); g.lineTo(64, 52); g.lineTo(94, 88); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
function checkerTex() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 32;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#fff'; g.fillRect(i * 8, j * 8, 8, 8); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class CourseView {
  readonly group = new THREE.Group();
  readonly mid: number;
  readonly turned: boolean;
  private trash: Disp[] = [];
  private movers: { obj: THREE.Object3D; id: number }[] = [];
  private bars: { obj: THREE.Object3D; id: number }[] = [];
  private hammers: { pivot: THREE.Object3D; id: number }[] = [];
  private walls: { obj: THREE.Object3D; id: number }[] = [];
  private bumpers: { obj: THREE.Object3D; id: number }[] = [];
  private tiles: THREE.InstancedMesh | null = null;
  private tileBase: THREE.Color[] = [];
  private tileFall: number[] = [];
  private rings: { obj: THREE.Object3D; ring: number; mat: THREE.MeshPhysicalMaterial; base: THREE.Color; fallT: number }[] = [];
  private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private s = new THREE.Vector3(); private col = new THREE.Color();

  constructor(readonly course: CgCourse, low: boolean) {
    const c = course;
    this.turned = c.type === 'dash';
    this.mid = this.turned ? c.length / 2 : 0;
    const own = <T extends Disp>(x: T) => { this.trash.push(x); return x; };
    const inflate = (color: string, extra: Partial<THREE.MeshPhysicalMaterialParameters> = {}) => own(new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, metalness: 0.02, clearcoat: low ? 0 : 0.8, clearcoatRoughness: 0.25, sheen: 0.4, sheenColor: new THREE.Color('#ffffff'), ...extra }));
    const W = (x: number, z: number) => (this.turned ? { x: z - this.mid, z: x } : { x, z });
    // ---------------- platforms
    const ringMeshes: THREE.Mesh[] = [];
    let hexCount = 0;
    for (const p of c.plats) if (p.kind === 'hex') hexCount++;
    if (hexCount) {
      const g = own(new THREE.CylinderGeometry(c.hexR * 0.97, c.hexR * 0.9, 0.8, 6)); g.translate(0, -0.4, 0);
      const mat = own(new THREE.MeshPhysicalMaterial({ roughness: 0.3, clearcoat: low ? 0 : 0.7, clearcoatRoughness: 0.2, emissive: '#000000' }));
      this.tiles = new THREE.InstancedMesh(g, mat, hexCount);
      this.tiles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      let k = 0;
      for (const p of c.plats) if (p.kind === 'hex') {
        const base = new THREE.Color(['#b45cff', '#21e6ff', '#ff4fa8', '#ffd23f', '#7a5cff'][p.ring % 5]);
        this.tileBase.push(base); this.tileFall.push(-1);
        this.m4.makeTranslation(p.x, 0, p.z); this.tiles.setMatrixAt(k, this.m4); this.tiles.setColorAt(k, base); k++;
      }
      this.group.add(this.tiles);
      // glowing rim around the hex field
      const rim = new THREE.Mesh(own(new THREE.TorusGeometry(c.hexR * 1.5 * 4 + c.hexR * 1.6, 0.18, 8, 96)), own(new THREE.MeshBasicMaterial({ color: new THREE.Color('#21e6ff').multiplyScalar(2), toneMapped: false })));
      rim.rotation.x = Math.PI / 2; rim.position.y = -0.6; this.group.add(rim);
    }
    const chev = own(chevronTex('#ffe8f4', '#ff4fa8'));
    for (const p of c.plats) {
      if (p.kind === 'hex' || p.kind === 'goal') continue;
      const color = hex(p.color);
      let obj: THREE.Object3D;
      if (p.shape === 'box') {
        const grp = new THREE.Group();
        const body = new THREE.Mesh(own(new RoundedBoxGeometry(this.turned ? p.d : p.w, 1, this.turned ? p.w : p.d, 3, 0.3)), inflate(color));
        body.position.y = -0.5; grp.add(body);
        if (this.turned) {
          const t = chev.clone(); t.needsUpdate = true; t.repeat.set(p.d / 3, p.w / 3); t.rotation = -Math.PI / 2; t.center.set(0.5, 0.5); this.trash.push(t);
          const mat = own(new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, transparent: true, opacity: 0.55 }));
          const top = new THREE.Mesh(own(new THREE.PlaneGeometry(p.d - 0.5, p.w - 0.5)), mat); top.rotation.x = -Math.PI / 2; top.position.y = 0.012; grp.add(top);
        }
        // padded bumper rails along the sides of floats and sliders
        if (p.kind !== 'pad' && !low) {
          const railG = own(new THREE.CapsuleGeometry(0.16, (this.turned ? p.d : p.w) - 0.4, 4, 8)); railG.rotateZ(Math.PI / 2);
          for (const sgn of [-1, 1]) { const r = new THREE.Mesh(railG, inflate('#ffffff')); r.position.set(0, 0.05, sgn * ((this.turned ? p.w : p.d) / 2 - 0.1)); grp.add(r); }
        }
        obj = grp;
      } else if (p.shape === 'disc') {
        const grp = new THREE.Group();
        const body = new THREE.Mesh(own(new THREE.CylinderGeometry(p.r, p.r * 0.85, 0.7, 32)), inflate(color)); body.position.y = -0.35; grp.add(body);
        const rim = new THREE.Mesh(own(new THREE.TorusGeometry(p.r, 0.14, 8, 32)), inflate('#ffffff')); rim.rotation.x = Math.PI / 2; grp.add(rim);
        obj = grp;
      } else {
        const shape = new THREE.Shape(); shape.absarc(0, 0, p.r, 0, Math.PI * 2, false);
        if (p.r0 > 0) { const hole = new THREE.Path(); hole.absarc(0, 0, p.r0, 0, Math.PI * 2, true); shape.holes.push(hole); }
        const g = own(new THREE.ExtrudeGeometry(shape, { depth: 0.8, bevelEnabled: !low, bevelThickness: 0.12, bevelSize: 0.12, bevelSegments: 2, curveSegments: low ? 32 : 64 }));
        g.rotateX(Math.PI / 2); g.translate(0, 0, 0);
        const mat = inflate(color);
        const m = new THREE.Mesh(g, mat);
        ringMeshes.push(m);
        obj = m;
        if (p.ring >= 0) this.rings.push({ obj: m, ring: p.ring, mat, base: new THREE.Color(color), fallT: -1 });
      }
      const w = W(p.x, p.z);
      obj.position.set(w.x, p.y, w.z);
      this.group.add(obj);
      if (p.motion) this.movers.push({ obj, id: p.id });
    }
    // tower goal: a golden crown platform with a trophy hologram
    const goal = c.plats.find((p) => p.kind === 'goal');
    if (goal && c.type === 'tower') {
      const top = new THREE.Mesh(own(new THREE.CylinderGeometry(goal.r, goal.r * 0.9, 0.8, 48)), own(new THREE.MeshStandardMaterial({ color: '#ffd23f', metalness: 0.6, roughness: 0.3, emissive: '#5a3a00', emissiveIntensity: 0.6 })));
      top.position.set(0, goal.y - 0.4, 0); this.group.add(top);
      const ring = new THREE.Mesh(own(new THREE.TorusGeometry(goal.r, 0.2, 8, 48)), own(new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd23f').multiplyScalar(2), toneMapped: false }))); ring.rotation.x = Math.PI / 2; ring.position.y = goal.y + 0.05; this.group.add(ring);
    }
    // ---------------- obstacles
    const barTex = own(stripeTex('#ffd23f', '#2a6bff', 10));
    for (const o of c.obs) {
      if (o.kind === 'bar' || o.kind === 'sweeper') {
        const len = o.kind === 'bar' ? o.len * 2 : o.len;
        const t = barTex.clone(); t.needsUpdate = true; t.repeat.set(len / 1.6, 1); this.trash.push(t);
        const g = own(new THREE.CylinderGeometry(0.3, 0.3, len, 16, 1)); g.rotateZ(Math.PI / 2); if (o.kind === 'sweeper') g.translate(len / 2, 0, 0);
        const mat = own(new THREE.MeshPhysicalMaterial({ map: t, roughness: 0.3, clearcoat: 0.6, color: o.high ? '#ff8080' : '#ffffff' }));
        const arm = new THREE.Mesh(g, mat);
        const pivot = new THREE.Group(); pivot.add(arm);
        const w = W(o.x, o.z);
        pivot.position.set(w.x, o.y, w.z);
        const capG = own(new THREE.SphereGeometry(0.42, 16, 12));
        const caps = o.kind === 'bar' ? [-len / 2, len / 2] : [len];
        for (const x of caps) { const cp = new THREE.Mesh(capG, inflate('#ff4fa8')); cp.position.x = x; arm.add(cp); }
        // hub post
        const post = new THREE.Mesh(own(new THREE.CylinderGeometry(o.kind === 'sweeper' && c.type === 'grand' ? 1.2 : 0.38, o.kind === 'sweeper' && c.type === 'grand' ? 1.5 : 0.5, o.y + 0.4, 20)), inflate(c.type === 'grand' ? '#b45cff' : '#ff4fa8'));
        post.position.set(w.x, (o.y + 0.4) / 2 - 0.4 + (c.type === 'tower' ? o.y - 0.55 - (o.y - 0.55) : 0), w.z);
        if (c.type !== 'tower') this.group.add(post);
        this.group.add(pivot);
        this.bars.push({ obj: pivot, id: o.id });
      } else if (o.kind === 'hammer') {
        const w = W(o.x, o.z);
        const gantry = new THREE.Group(); gantry.position.set(w.x, 0, w.z);
        const postG = own(new THREE.CylinderGeometry(0.26, 0.32, 13, 12)); postG.translate(0, 6.5, 0);
        const gm = inflate('#b45cff');
        for (const sgn of [-1, 1]) { const pst = new THREE.Mesh(postG, gm); if (this.turned) pst.position.z = sgn * 6.4; else pst.position.x = sgn * 6.4; gantry.add(pst); }
        const beam = new THREE.Mesh(own(new THREE.CylinderGeometry(0.2, 0.2, 13, 12)), gm); beam.rotation.set(this.turned ? Math.PI / 2 : 0, 0, this.turned ? 0 : Math.PI / 2); beam.position.y = 13; gantry.add(beam);
        this.group.add(gantry);
        const pivot = new THREE.Group(); pivot.position.set(w.x, 13, w.z);
        const rod = new THREE.Mesh(own(new THREE.CylinderGeometry(0.1, 0.1, 11.6, 8)), own(new THREE.MeshStandardMaterial({ color: '#d0d4e0', metalness: 0.8, roughness: 0.3 }))); rod.position.y = -5.8; pivot.add(rod);
        const headT = stripeTex('#ff4fa8', '#ffd23f', 6, true); this.trash.push(headT);
        const head = new THREE.Mesh(own(new THREE.CylinderGeometry(o.hx * 0.95, o.hx * 0.95, o.hz * 2 + 0.6, 24)), own(new THREE.MeshPhysicalMaterial({ map: headT, roughness: 0.3, clearcoat: 0.7 })));
        // the head lies along the running direction and sweeps across the lane
        if (this.turned) head.rotation.z = Math.PI / 2; else head.rotation.x = Math.PI / 2;
        head.position.y = -11.6; pivot.add(head);
        this.group.add(pivot);
        this.hammers.push({ pivot, id: o.id });
      } else if (o.kind === 'wall') {
        const w = W(o.x, o.z);
        const g = own(new RoundedBoxGeometry(this.turned ? o.hz * 2 : o.hx * 2, 2, this.turned ? o.hx * 2 : o.hz * 2, 3, 0.25)); g.translate(0, 1, 0);
        const t = stripeTex('#ff7a3d', '#ffffff', 8, true); this.trash.push(t);
        const m = new THREE.Mesh(g, own(new THREE.MeshPhysicalMaterial({ map: t, roughness: 0.35, clearcoat: 0.6 })));
        m.position.set(w.x, 0, w.z); this.group.add(m);
        this.walls.push({ obj: m, id: o.id });
      } else if (o.kind === 'bumper') {
        const t = stripeTex('#ff4fa8', '#ffffff', 6, true); this.trash.push(t);
        const g = own(new THREE.CylinderGeometry(o.r, o.r, 1.8, 24)); g.translate(0, 0.9, 0);
        const m = new THREE.Mesh(g, own(new THREE.MeshPhysicalMaterial({ map: t, roughness: 0.3, clearcoat: 0.7 })));
        const top = new THREE.Mesh(own(new THREE.SphereGeometry(o.r, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2)), inflate('#ffd23f')); top.position.y = 1.8; m.add(top);
        this.group.add(m); this.bumpers.push({ obj: m, id: o.id });
      } else if (o.kind === 'column') {
        const t = chevronTex('#6a2bd8', '#ffd23f'); t.repeat.set(4, o.len / 2.5); this.trash.push(t);
        const col = new THREE.Mesh(own(new THREE.CylinderGeometry(o.r, o.r * 1.05, o.len, 32, 1)), own(new THREE.MeshStandardMaterial({ map: t, roughness: 0.4, emissive: '#2a0a5a', emissiveIntensity: 0.5 })));
        col.position.set(0, o.len / 2, 0); this.group.add(col);
      }
    }
    // ---------------- gates: start and finish arches on the dash, a crown hologram over the grand
    if (c.type === 'dash') {
      const arch = (zSim: number, finish: boolean) => {
        const w = W(0, zSim);
        const g = new THREE.Group(); g.position.set(w.x, 0, w.z);
        const legG = own(new THREE.CapsuleGeometry(0.55, 6, 6, 12)); legG.translate(0, 3.4, 0);
        const m = inflate(finish ? '#ffd23f' : '#21e6ff');
        for (const sgn of [-1, 1]) { const l = new THREE.Mesh(legG, m); l.position.z = sgn * 7.4; g.add(l); }
        const top = new THREE.Mesh(own(new THREE.CapsuleGeometry(0.6, 14, 6, 12)), m); top.rotation.x = Math.PI / 2; top.position.y = 7.2; g.add(top);
        const bannerMat = own(new THREE.MeshBasicMaterial({ map: finish ? own(checkerTex()) : null, color: finish ? '#ffffff' : '#ff4fa8', side: THREE.DoubleSide }));
        const banner = new THREE.Mesh(own(new THREE.PlaneGeometry(13, 1.3)), bannerMat); banner.rotation.y = Math.PI / 2; banner.position.y = 6.1; g.add(banner);
        this.group.add(g);
      };
      arch(-4, false); arch(c.length, true);
      // finish line strip
      const fl = new THREE.Mesh(own(new THREE.PlaneGeometry(1, 14)), own(new THREE.MeshBasicMaterial({ map: own(checkerTex()) })));
      fl.rotation.x = -Math.PI / 2; const w = W(0, c.length); fl.position.set(w.x, 0.02, w.z); this.group.add(fl);
    }
    if (c.type === 'grand' || c.type === 'arena') {
      const holo = new THREE.Group();
      const gold = own(new THREE.MeshBasicMaterial({ color: new THREE.Color(c.type === 'grand' ? '#ff4fd8' : '#21e6ff').multiplyScalar(1.6), toneMapped: false, transparent: true, opacity: 0.85 }));
      const band = new THREE.Mesh(own(new THREE.CylinderGeometry(1.2, 1.1, 0.5, 24, 1, true)), gold); holo.add(band);
      const sp = own(new THREE.ConeGeometry(0.22, 0.8, 6));
      for (let k = 0; k < 5; k++) { const s = new THREE.Mesh(sp, gold); const a = (k / 5) * Math.PI * 2; s.position.set(Math.cos(a) * 1.1, 0.6, Math.sin(a) * 1.1); holo.add(s); }
      holo.position.y = 9; holo.scale.setScalar(1.6); holo.name = 'holo';
      this.group.add(holo);
    }
  }

  /** rt: round time since go (null before go), wall: render clock, mi/mt: mini game clock, cracks: tile id → crack time, now: source time */
  update(rt: number | null, wall: number, mi: number, mt: number, cracks: Map<number, number>, now: number) {
    const c = this.course;
    const t = rt ?? 0;
    const W = (x: number, z: number) => (this.turned ? { x: z - this.mid, z: x } : { x, z });
    for (const mv of this.movers) { const p = c.plats[mv.id]; const pp = cgPlatPos(p, t); const w = W(pp.x, pp.z); mv.obj.position.set(w.x, pp.y, w.z); }
    for (const b of this.bars) { const o = c.obs[b.id]; const a = cgObsAngle(o, t); b.obj.rotation.y = this.turned ? -(Math.PI / 2 - a) : -a; b.obj.visible = cgObsActive(o, t) || rt === null; }
    for (const h of this.hammers) { const o = c.obs[h.id]; const x = cgObsX(o, t) - o.x; const ang = Math.asin(Math.max(-1, Math.min(1, x / 11.6))); if (this.turned) h.pivot.rotation.set(-ang, 0, 0); else h.pivot.rotation.set(0, 0, ang); }
    for (const wl of this.walls) { const o = c.obs[wl.id]; const w = W(cgObsX(o, t), o.z); wl.obj.position.set(w.x, 0, w.z); }
    for (const b of this.bumpers) { const o = c.obs[b.id]; const p = cgBumperPos(o, t); b.obj.position.set(p.x, 0, p.z); b.obj.visible = cgObsActive(o, t) || rt === null; }
    const holo = this.group.getObjectByName('holo'); if (holo) { holo.rotation.y = wall * 0.7; holo.position.y = 9 + Math.sin(wall * 1.3) * 0.3; }
    // hex tiles: lava, rings, cracks
    if (this.tiles) {
      let k = 0;
      for (const p of c.plats) {
        if (p.kind !== 'hex') continue;
        const lv = rt === null ? 0 : cgLavaState(c, p.tile, mi, mt);
        const rs = rt === null ? 0 : cgRingState(c, p.ring, mi, mt);
        const ct = cracks.get(p.tile);
        const gone = rs === 2 || (ct !== undefined && now >= ct + 1.4);
        let y = 0, shake = 0;
        const base = this.tileBase[k];
        this.col.copy(base);
        if (gone) { if (this.tileFall[k] < 0) this.tileFall[k] = now; y = -Math.min(20, 0.5 * 18 * (now - this.tileFall[k]) ** 2); }
        else {
          this.tileFall[k] = -1;
          if (lv === 2) { this.col.set('#ff4a12').multiplyScalar(1.6 + Math.sin(wall * 8 + k) * 0.2); y = -0.35; }
          else if (lv === 1 || rs === 1) { const pulse = 0.5 + 0.5 * Math.sin(wall * 14); this.col.lerp(new THREE.Color('#ff9a1d'), 0.4 + pulse * 0.5); }
          if (ct !== undefined) { this.col.multiplyScalar(0.6); shake = (now - ct) * 0.06; }
        }
        const jx = shake ? Math.sin(wall * 60 + k) * shake : 0, jz = shake ? Math.cos(wall * 53 + k) * shake : 0;
        this.m4.compose(this.v.set(p.x + jx, y, p.z + jz), this.q.identity(), this.s.set(1, 1, 1));
        this.tiles.setMatrixAt(k, y < -19 ? this.m4.makeScale(0, 0, 0) : this.m4);
        this.tiles.setColorAt(k, this.col);
        k++;
      }
      this.tiles.instanceMatrix.needsUpdate = true;
      if (this.tiles.instanceColor) this.tiles.instanceColor.needsUpdate = true;
    }
    for (const r of this.rings) {
      const st = rt === null ? 0 : cgRingState(c, r.ring, c.type === 'arena' ? mi : -1, c.type === 'arena' ? mt : t);
      if (st === 2) { if (r.fallT < 0) r.fallT = now; r.obj.position.y = -0.5 * 18 * (now - r.fallT) ** 2; r.obj.visible = r.obj.position.y > -20; }
      else { r.fallT = -1; r.obj.position.y = 0; r.obj.visible = true; r.mat.color.copy(r.base); if (st === 1) r.mat.color.lerp(new THREE.Color('#ff3b1d'), 0.5 + 0.5 * Math.sin(wall * 14)); }
    }
  }

  dispose() { for (const d of this.trash) d.dispose(); this.tiles?.dispose(); }
}
