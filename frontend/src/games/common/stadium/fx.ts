/** Stadium effects: sky dome, victory confetti, camera flashes, floodlight glows + beams, spotlight cone, big screens. */
import * as THREE from 'three';
import type { Seat } from './layout';
import type { VenueTheme } from './venues';
import type { Fixture } from './arch';

const ENVL = /* glsl */`
float envl(float t, float a, float h, float r) {
  if (t <= 0.0) return 0.0;
  float k = t < a ? t / a : (t < a + h ? 1.0 : max(0.0, 1.0 - (t - a - h) / r));
  return k * k * (3.0 - 2.0 * k);
}
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
`;

export function skyMaterial(th: VenueTheme) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: { uTop: { value: new THREE.Color(th.sky.top) }, uHor: { value: new THREE.Color(th.sky.horizon) }, uGlow: { value: new THREE.Color(th.sky.glow) }, uStars: { value: th.sky.stars }, uTime: { value: 0 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }`,
    fragmentShader: /* glsl */`
      uniform vec3 uTop, uHor, uGlow; uniform float uStars, uTime; varying vec3 vDir;
      float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.3, 1.0);
        vec3 c = mix(uHor, uTop, smoothstep(-0.02, 0.55, h));
        c += uGlow * exp(-abs(h - 0.02) * 14.0) * 0.35;
        if (uStars > 0.0 && h > 0.05) {
          vec3 q = floor(d * 260.0);
          float s = h3(q);
          float tw = 0.6 + 0.4 * sin(uTime * 2.0 + s * 60.0);
          c += vec3(step(1.0 - 0.012 * uStars, s) * tw * smoothstep(0.05, 0.3, h));
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

export function confetti(n: number, center: { x: number; z: number }, radius: number, top: number, s: number) {
  const pos = new Float32Array(n * 3), r = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * radius;
    pos[i * 3] = center.x + Math.cos(a) * d; pos[i * 3 + 1] = top + Math.random() * 4 * s; pos[i * 3 + 2] = center.z + Math.sin(a) * d;
    r[i * 4] = Math.random(); r[i * 4 + 1] = Math.random() * 1.6; r[i * 4 + 2] = (0.9 + Math.random() * 0.8) * s; r[i * 4 + 3] = Math.floor(Math.random() * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aR', new THREE.BufferAttribute(r, 4));
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uVic: { value: new THREE.Vector4(-99, 0, -1, 6) }, uC: { value: [new THREE.Color('#ffffff'), new THREE.Color('#f5c542'), new THREE.Color('#2478FF'), new THREE.Color('#FF632D')] }, uSize: { value: 0.2 * s }, uPx: { value: 600 }, uTop: { value: top }, uMax: { value: 14 } },
    vertexShader: /* glsl */`
      attribute vec4 aR; uniform float uTime, uSize, uPx, uTop, uMax; uniform vec4 uVic; uniform vec3 uC[4];
      varying vec3 vC; varying float vF;
      ${ENVL}
      void main() {
        float t = uTime - uVic.x - aR.y;
        float a = uVic.y * envl(uTime - uVic.x, 0.2, uVic.w + 1.0, 2.0);
        float tt = mod(max(t, 0.0), 5.0);
        vec3 p = position;
        p.y -= tt * aR.z * 1.6;
        p.x += sin(tt * 2.7 + aR.x * 40.0) * 0.5 * aR.z;
        p.z += cos(tt * 2.1 + aR.x * 23.0) * 0.5 * aR.z;
        vF = abs(sin(tt * 7.0 + aR.x * 30.0));
        int ci = int(aR.w);
        vC = ci == 0 ? uC[0] : ci == 1 ? uC[1] : ci == 2 ? uC[2] : uC[3];
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float alive = step(0.0, t) * step(0.02, a) * step(0.0, p.y);
        gl_PointSize = alive * min(uMax, uSize * uPx / max(0.5, -mv.z));
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vC; varying float vF;
      void main() {
        vec2 q = abs(gl_PointCoord - 0.5);
        if (q.x > 0.42 || q.y > 0.12 + 0.3 * vF) discard;
        gl_FragColor = vec4(vC * (0.55 + 0.6 * vF), 1.0);
      }`,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  return pts;
}

export function flashes(seats: Seat[], n: number, s: number) {
  const k = Math.min(n, seats.length);
  const pos = new Float32Array(k * 3), ph = new Float32Array(k);
  for (let i = 0; i < k; i++) {
    const st = seats[Math.floor(Math.random() * seats.length)];
    pos[i * 3] = st.x; pos[i * 3 + 1] = st.y + 1.0 * s; pos[i * 3 + 2] = st.z; ph[i] = Math.random();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aPh', new THREE.BufferAttribute(ph, 1));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { uTime: { value: 0 }, uHype: { value: 0 }, uSize: { value: 0.9 * s }, uPx: { value: 600 } },
    vertexShader: /* glsl */`
      attribute float aPh; uniform float uTime, uHype, uSize, uPx; varying float vA;
      ${ENVL}
      void main() {
        float slot = floor(uTime * 7.0 + aPh * 97.0);
        float r = hash11(slot * 1.37 + aPh * 311.0);
        float on = step(1.0 - (0.006 + 0.09 * uHype), r);
        float f = fract(uTime * 7.0 + aPh * 97.0);
        vA = on * (1.0 - f);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = on * uSize * uPx / max(0.5, -mv.z);
      }`,
    fragmentShader: /* glsl */`
      varying float vA;
      void main() { vec2 q = gl_PointCoord - 0.5; float d = length(q); float k = exp(-d * d * 40.0) + exp(-abs(q.x) * 30.0) * exp(-abs(q.y) * 4.0) * 0.25; gl_FragColor = vec4(vec3(1.0, 0.97, 0.92) * k * vA * 2.0, 1.0); }`,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  return pts;
}

export function lampGlows(lamps: Fixture[], color: string, tex: THREE.Texture) {
  const pos = new Float32Array(lamps.length * 3);
  lamps.forEach((l, i) => { pos[i * 3] = l.x; pos[i * 3 + 1] = l.y; pos[i * 3 + 2] = l.z; });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const m = new THREE.PointsMaterial({ map: tex, color: new THREE.Color(color).multiplyScalar(2.2), size: (lamps[0]?.size ?? 1) * 2.6, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  return p;
}

/** soft additive light cones (floodlight beams and the hall spotlight), merged into one mesh; aV: 0 apex .. 1 base */
export function beams(list: { from: THREE.Vector3; to: THREE.Vector3; r: number }[], color: string, intensity: number) {
  const parts: THREE.BufferGeometry[] = [];
  for (const b of list) {
    const dir = new THREE.Vector3().subVectors(b.to, b.from);
    const len = dir.length();
    const g = new THREE.CylinderGeometry(b.r * 0.06, b.r, len, 24, 1, true);
    g.translate(0, -len / 2, 0);
    const n = g.getAttribute('position').count;
    const v = new Float32Array(n);
    const pa = g.getAttribute('position');
    for (let i = 0; i < n; i++) v[i] = -pa.getY(i) / len;
    g.setAttribute('aV', new THREE.BufferAttribute(v, 1));
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.normalize()));
    g.translate(b.from.x, b.from.y, b.from.z);
    g.deleteAttribute('uv');
    parts.push(g);
  }
  if (!parts.length) return null;
  const merged = parts.length === 1 ? parts[0] : mergeAll(parts);
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false, fog: false,
    uniforms: { uColor: { value: new THREE.Color(color) }, uI: { value: intensity }, uPulse: { value: 0 } },
    vertexShader: `attribute float aV; varying float vV; varying vec3 vN; varying vec3 vVw; void main(){ vV = aV; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vVw = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uI, uPulse; varying float vV; varying vec3 vN; varying vec3 vVw; void main(){ float edge = pow(abs(dot(vN, vVw)), 2.0); float fade = smoothstep(0.0, 0.12, vV) * (1.0 - smoothstep(0.55, 1.0, vV)); gl_FragColor = vec4(uColor * uI * (1.0 + uPulse) * edge * fade, 1.0); }`,
  });
  const mesh = new THREE.Mesh(merged, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}

function mergeAll(parts: THREE.BufferGeometry[]) {
  // tiny local merge (all parts share attributes position/normal/aV, indexed)
  let vCount = 0, iCount = 0;
  for (const p of parts) { vCount += p.getAttribute('position').count; iCount += p.index!.count; }
  const pos = new Float32Array(vCount * 3), nor = new Float32Array(vCount * 3), av = new Float32Array(vCount), idx = new Uint32Array(iCount);
  let vo = 0, io = 0;
  for (const p of parts) {
    const n = p.getAttribute('position').count;
    pos.set(p.getAttribute('position').array as Float32Array, vo * 3);
    nor.set(p.getAttribute('normal').array as Float32Array, vo * 3);
    av.set(p.getAttribute('aV').array as Float32Array, vo);
    const ix = p.index!.array;
    for (let i = 0; i < ix.length; i++) idx[io + i] = ix[i] + vo;
    vo += n; io += ix.length;
    p.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('aV', new THREE.BufferAttribute(av, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

export function screenMaterial() {
  return new THREE.ShaderMaterial({
    toneMapped: false, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uHype: { value: 0 }, uA: { value: new THREE.Color('#2478FF') }, uB: { value: new THREE.Color('#FF632D') }, uWin: { value: new THREE.Color('#ffffff') }, uWinK: { value: 0 }, uI: { value: 1.3 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uHype, uWinK, uI; uniform vec3 uA, uB, uWin; varying vec2 vUv;
      void main() {
        vec2 uv = vUv;
        vec3 bg = mix(vec3(0.02, 0.03, 0.06), vec3(0.05, 0.06, 0.1), uv.y);
        // equaliser bars: left half team A, right half team B, height follows the crowd
        float cols = 28.0;
        float ci = floor(uv.x * cols);
        float fx = fract(uv.x * cols);
        float hgt = 0.12 + (0.25 + 0.55 * uHype) * abs(sin(ci * 1.7 + uTime * (1.5 + 6.0 * uHype))) * (0.6 + 0.4 * sin(ci * 0.37 + uTime));
        float bar = step(0.15, fx) * step(fx, 0.85) * step(uv.y, hgt + 0.08) * step(0.08, uv.y);
        vec3 tc = uv.x < 0.5 ? uA : uB;
        vec3 c = bg + tc * bar * (0.8 + 0.4 * step(fract(uv.y * 30.0), 0.7));
        // ticker band
        float band = step(0.82, uv.y) * step(uv.y, 0.92);
        c = mix(c, vec3(0.9) * (0.6 + 0.4 * step(0.5, fract(uv.x * 14.0 - uTime * 0.8))), band * 0.35);
        // victory: winner colour floods the board with a pulsing ring
        float d = length((uv - 0.5) * vec2(1.8, 1.0));
        float ring = smoothstep(0.06, 0.0, abs(d - fract(uTime * 0.7) * 0.9));
        c = mix(c, uWin * (0.55 + 0.45 * sin(uTime * 6.0)) + ring * 0.8, uWinK);
        float frame = step(0.97, max(abs(uv.x - 0.5), abs(uv.y - 0.5)) * 2.0);
        c += frame * 0.4;
        c *= 1.0 - 0.15 * step(0.5, fract(uv.y * 120.0));
        gl_FragColor = vec4(c * uI, 1.0);
      }`,
  });
}
