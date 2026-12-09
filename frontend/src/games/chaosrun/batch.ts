/** Knockdown Dash static geometry batching: many boxes merged into one geometry (one draw call per material). */
import * as THREE from 'three';

/* ---------------------------------------------------------------- batched boxes */
export class BoxBatch {
  private pos: number[] = []; private nrm: number[] = []; private uv: number[] = []; private idx: number[] = [];
  private static tpl = new THREE.BoxGeometry(1, 1, 1);
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler(); private v = new THREE.Vector3(); private n = new THREE.Vector3(); private s = new THREE.Vector3();
  add(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, rx = 0, ry = 0, rz = 0) {
    const t = BoxBatch.tpl;
    this.m.compose(this.v.set(cx, cy, cz), this.q.setFromEuler(this.e.set(rx, ry, rz)), this.s.set(sx, sy, sz));
    const nm = new THREE.Matrix3().getNormalMatrix(this.m);
    const P = t.attributes.position, N = t.attributes.normal;
    const base = this.pos.length / 3;
    for (let i = 0; i < P.count; i++) {
      this.v.set(P.getX(i), P.getY(i), P.getZ(i)).applyMatrix4(this.m);
      this.n.set(N.getX(i), N.getY(i), N.getZ(i)).applyMatrix3(nm).normalize();
      this.pos.push(this.v.x, this.v.y, this.v.z);
      this.nrm.push(this.n.x, this.n.y, this.n.z);
      const ax = Math.abs(this.n.x), ay = Math.abs(this.n.y);
      if (ay > 0.5) this.uv.push(this.v.x * 0.25, this.v.z * 0.25);
      else if (ax > 0.5) this.uv.push(this.v.z * 0.25, this.v.y * 0.25);
      else this.uv.push(this.v.x * 0.25, this.v.y * 0.25);
    }
    const I = t.index!;
    for (let i = 0; i < I.count; i++) this.idx.push(base + I.getX(i));
  }
  get empty() { return this.idx.length === 0; }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}
