/**
 * Instanced crowd: thousands of low-poly spectators in ONE draw call. Bobbing / cheering (arms up) is done in the
 * vertex shader from a per-instance phase, so there is no CPU cost per frame besides two uniforms.
 */
import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useDisposeLater } from './dispose';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

let personGeo: THREE.BufferGeometry | null = null;
/** ~130 triangles: torso, head, two arms (marked with aArm = ±1 for the shader), hips. */
function person() {
  if (personGeo) return personGeo;
  const parts: THREE.BufferGeometry[] = [];
  const tag = (g: THREE.BufferGeometry, arm: number) => {
    const n = g.getAttribute('position').count;
    g.setAttribute('aArm', new THREE.BufferAttribute(new Float32Array(n).fill(arm), 1));
    return g.toNonIndexed();
  };
  const torso = new THREE.CylinderGeometry(0.17, 0.21, 0.55, 7, 1); torso.translate(0, 0.62, 0); parts.push(tag(torso, 0));
  const head = new THREE.IcosahedronGeometry(0.115, 1); head.translate(0, 1.0, 0); parts.push(tag(head, 0));
  const hips = new THREE.BoxGeometry(0.4, 0.3, 0.42); hips.translate(0, 0.25, 0.06); parts.push(tag(hips, 0));
  for (const s of [-1, 1]) {
    const arm = new THREE.CylinderGeometry(0.05, 0.045, 0.55, 5, 1);
    arm.translate(0, -0.27, 0); // pivot at shoulder (origin), hangs down
    arm.translate(s * 0.22, 0.86, 0);
    parts.push(tag(arm, s));
  }
  for (const p of parts) { p.deleteAttribute('uv'); }
  personGeo = mergeGeometries(parts)!;
  return personGeo;
}

export interface CrowdPlacement { x: number; y: number; z: number; ry: number }

/** Seats on concentric tiers of a circle (smash bowl) — rows step up and back. */
export function circleTiers(r0: number, rows: number, rowDepth: number, rowRise: number, y0: number, spacing = 0.75, gaps: number[] = []): CrowdPlacement[] {
  const out: CrowdPlacement[] = [];
  for (let row = 0; row < rows; row++) {
    const r = r0 + row * rowDepth;
    const n = Math.floor((Math.PI * 2 * r) / spacing);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + row * 0.13;
      if (gaps.some((g) => Math.abs(Math.atan2(Math.sin(a - g), Math.cos(a - g))) < 0.12)) continue;
      if (Math.random() < 0.08) continue; // empty seats break up the pattern
      out.push({ x: Math.cos(a) * r, y: y0 + row * rowRise, z: Math.sin(a) * r, ry: -a - Math.PI / 2 });
    }
  }
  return out;
}

/** Seats on the four sides of a square hall (knockout) facing the centre. */
export function squareTiers(half: number, rows: number, rowDepth: number, rowRise: number, y0: number, spacing = 0.7): CrowdPlacement[] {
  const out: CrowdPlacement[] = [];
  for (let row = 0; row < rows; row++) {
    const h = half + row * rowDepth;
    const n = Math.floor((h * 2) / spacing);
    for (let side = 0; side < 4; side++) {
      for (let i = 0; i < n; i++) {
        if (Math.random() < 0.06) continue;
        const u = -h + (i + 0.5) * spacing + (Math.random() - 0.5) * 0.12;
        let x = 0, z = 0;
        if (side === 0) { x = u; z = -h; } else if (side === 1) { x = h; z = u; } else if (side === 2) { x = -u; z = h; } else { x = -h; z = -u; }
        out.push({ x, y: y0 + row * rowRise, z, ry: Math.atan2(-x, -z) });
      }
    }
  }
  return out;
}

export function Crowd({ seats, palette, excite, lights = 0, lightColors = ['#ffffff'], scale = 1 }: {
  seats: CrowdPlacement[]; palette: string[]; excite: { current: number }; lights?: number; lightColors?: string[]; scale?: number;
}) {
  const { mesh, mat, pts } = useMemo(() => {
    const geo = person();
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.0 });
    const uniforms = { uTime: { value: 0 }, uExcite: { value: 0 } };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uniforms.uTime;
      sh.uniforms.uExcite = uniforms.uExcite;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
attribute float aArm;
uniform float uTime; uniform float uExcite;
float crowdPhase() { return fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453); }`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float ph = crowdPhase();
  float hype = clamp(uExcite + step(0.82, ph) * 0.6, 0.0, 1.0);
  float bob = abs(sin(uTime * (3.0 + ph * 3.0) + ph * 40.0)) * (0.03 + 0.09 * hype);
  if (abs(aArm) > 0.5) {
    // arms rotate up around the shoulder (x axis) when cheering
    float up = clamp(hype * (0.6 + 0.4 * sin(uTime * 6.0 + ph * 20.0)) + step(0.9, ph) * 0.8, 0.0, 1.0) * 2.7;
    vec3 sh = vec3(aArm * 0.22, 0.86, 0.0);
    vec3 q = transformed - sh;
    float c = cos(up), s = sin(up);
    q = vec3(q.x * c - q.y * s * aArm * 0.25, q.y * c - q.z * s, q.z * c + q.y * s);
    transformed = sh + q;
  }
  transformed.y += bob;
}`);
    };
    mat.customProgramCacheKey = () => 'axion-crowd-v1';
    mat.userData.uniforms = uniforms;
    const m = new THREE.InstancedMesh(geo, mat, seats.length);
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    const cols = palette.map((p) => new THREE.Color(p));
    seats.forEach((s, i) => {
      o.position.set(s.x, s.y, s.z);
      o.rotation.set(0, s.ry, 0);
      o.scale.setScalar(scale * (0.9 + Math.random() * 0.2));
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      c.copy(cols[i % cols.length]).multiplyScalar(0.5 + Math.random() * 0.7);
      m.setColorAt(i, c);
    });
    m.instanceMatrix.needsUpdate = true;
    m.frustumCulled = false;
    // phone lights / glow sticks
    let pts: THREE.Points | null = null;
    if (lights > 0) {
      const n = Math.min(lights, seats.length);
      const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
      const lc = lightColors.map((l) => new THREE.Color(l));
      for (let i = 0; i < n; i++) {
        const s = seats[Math.floor(Math.random() * seats.length)];
        pos[i * 3] = s.x + (Math.random() - 0.5) * 0.3; pos[i * 3 + 1] = s.y + 1.35 + Math.random() * 0.3; pos[i * 3 + 2] = s.z + (Math.random() - 0.5) * 0.3;
        const k = lc[i % lc.length];
        col[i * 3] = k.r * 3; col[i * 3 + 1] = k.g * 3; col[i * 3 + 2] = k.b * 3;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.09, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      pts.frustumCulled = false;
    }
    return { mesh: m, mat, pts };
  }, [seats, palette, lights, lightColors, scale]);
  useDisposeLater(() => { mesh.dispose(); mat.dispose(); if (pts) { pts.geometry.dispose(); (pts.material as THREE.Material).dispose(); } }, [mesh, mat, pts]);
  const u = mat.userData.uniforms as { uTime: { value: number }; uExcite: { value: number } };
  useFrame((s, dt) => {
    u.uTime.value = s.clock.elapsedTime;
    u.uExcite.value += (Math.min(1, excite.current) - u.uExcite.value) * Math.min(1, dt * 4);
  });
  return (
    <>
      <primitive object={mesh} />
      {pts && <primitive object={pts} />}
    </>
  );
}
