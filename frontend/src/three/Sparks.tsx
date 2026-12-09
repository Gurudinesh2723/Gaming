import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

export interface SparksHandle {
  /** Emit a burst. normal (optional) biases the direction in the XZ plane. */
  emit(x: number, y: number, z: number, count: number, opts?: { speed?: number; color?: THREE.ColorRepresentation; spread?: number; nx?: number; nz?: number; life?: number; gravity?: number }): void;
}

/**
 * GPU-friendly spark pool: one InstancedMesh of stretched quads-boxes, additive, CPU-integrated.
 * timeScale ref lets scenes apply slow motion.
 */
export const Sparks = forwardRef<SparksHandle, { max?: number; timeScale?: { current: number } }>(function Sparks({ max = 700, timeScale }, ref) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const st = useMemo(() => ({
    pos: new Float32Array(max * 3), vel: new Float32Array(max * 3), life: new Float32Array(max), maxLife: new Float32Array(max),
    grav: new Float32Array(max), col: new Float32Array(max * 3), cursor: 0, active: 0,
  }), [max]);
  const geo = useMemo(() => { const g = new THREE.BoxGeometry(0.012, 1, 0.012); g.translate(0, -0.5, 0); return g; }, []);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }), []);
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);

  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), q: new THREE.Quaternion(), v: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0), s: new THREE.Vector3(), p: new THREE.Vector3(), c: new THREE.Color() }), []);

  useEffect(() => {
    const m = mesh.current!;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < max; i++) { m.setMatrixAt(i, zero); m.setColorAt(i, new THREE.Color(0, 0, 0)); }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }, [max]);

  useImperativeHandle(ref, () => ({
    emit(x, y, z, count, o = {}) {
      const speed = o.speed ?? 3.5, spread = o.spread ?? 1, life = o.life ?? 0.55, g = o.gravity ?? 9;
      tmp.c.set(o.color ?? '#ffb66b');
      for (let k = 0; k < count; k++) {
        const i = st.cursor; st.cursor = (st.cursor + 1) % max;
        let dx = Math.random() * 2 - 1, dz = Math.random() * 2 - 1;
        if (o.nx !== undefined && o.nz !== undefined) { dx = dx * spread + o.nx; dz = dz * spread + o.nz; }
        const dy = Math.random() * 0.9 + 0.15;
        const len = Math.hypot(dx, dy, dz) || 1;
        const s = speed * (0.35 + Math.random() * 0.9);
        st.pos[i * 3] = x; st.pos[i * 3 + 1] = y; st.pos[i * 3 + 2] = z;
        st.vel[i * 3] = (dx / len) * s; st.vel[i * 3 + 1] = (dy / len) * s * 0.8; st.vel[i * 3 + 2] = (dz / len) * s;
        const l = life * (0.5 + Math.random() * 0.8);
        st.life[i] = l; st.maxLife[i] = l; st.grav[i] = g;
        const w = 0.75 + Math.random() * 0.5;
        st.col[i * 3] = tmp.c.r * w * 3; st.col[i * 3 + 1] = tmp.c.g * w * 3; st.col[i * 3 + 2] = tmp.c.b * w * 3;
      }
      st.active = max;
    },
  }), [st, max, tmp]);

  useFrame((_, rdt) => {
    const m = mesh.current;
    if (!m || st.active === 0) return;
    const dt = Math.min(rdt, 0.05) * (timeScale?.current ?? 1);
    let alive = 0;
    for (let i = 0; i < max; i++) {
      if (st.life[i] <= 0) continue;
      st.life[i] -= dt;
      if (st.life[i] <= 0) { tmp.m.makeScale(0, 0, 0); m.setMatrixAt(i, tmp.m); continue; }
      alive++;
      const i3 = i * 3;
      st.vel[i3 + 1] -= st.grav[i] * dt;
      st.vel[i3] *= 1 - 1.2 * dt; st.vel[i3 + 2] *= 1 - 1.2 * dt;
      st.pos[i3] += st.vel[i3] * dt; st.pos[i3 + 1] += st.vel[i3 + 1] * dt; st.pos[i3 + 2] += st.vel[i3 + 2] * dt;
      if (st.pos[i3 + 1] < 0.01) { st.pos[i3 + 1] = 0.01; st.vel[i3 + 1] *= -0.35; }
      tmp.v.set(st.vel[i3], st.vel[i3 + 1], st.vel[i3 + 2]);
      const sp = tmp.v.length();
      tmp.v.divideScalar(sp || 1);
      tmp.q.setFromUnitVectors(tmp.up, tmp.v);
      const f = st.life[i] / st.maxLife[i];
      tmp.s.set(1 + f, Math.min(0.32, sp * 0.028 + 0.01), 1 + f);
      tmp.p.set(st.pos[i3], st.pos[i3 + 1], st.pos[i3 + 2]);
      // stretched toward the velocity: box is translated to extend backward along -dir
      tmp.m.compose(tmp.p, tmp.q, tmp.s);
      m.setMatrixAt(i, tmp.m);
      const fade = f * f;
      tmp.c.setRGB(st.col[i3] * fade, st.col[i3 + 1] * fade * (0.6 + 0.4 * f), st.col[i3 + 2] * fade * f);
      m.setColorAt(i, tmp.c);
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    if (alive === 0) st.active = 0;
  });

  return <instancedMesh ref={mesh} args={[geo, mat, max]} frustumCulled={false} />;
});
