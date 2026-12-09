/**
 * Prism Circuit light tracks. One TrackShape per stage kind maps (lane, s) to a local position: the Classic Neon Oval
 * (two straights and two caps), the Figure Eight Interchange (a lemniscate whose second pass flies over the centre
 * crossing on a bridge) and the Triple Ring Megadome (three stacked rings of two lanes, a stepped holo ziggurat).
 *
 * A TrackView is one board: a glass deck ribbon whose single shader draws every tile as an inset light panel from a
 * tiny tile texture (colours, white prisms, speed pad chevrons, ramp arrows, the chequered line, crossover hazard
 * borders) plus the recolour wave of the final; a mirrored copy of the deck under the glossy floor fakes the reflection.
 * Floating faceted prism crystals, glowing ramp planks between the rings and the big light arch of the finish gate
 * complete it. Everything of a board is a handful of draw calls.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PrismKind, PrismStageInfo } from '@vortrix/sim';
import { COLOUR_HEX, PT } from './frames';
import { DECK_Y, LANE_W, TrackShape } from './trackShape';
export { DECK_Y, LANE_W, TrackShape };
const TAU = Math.PI * 2;

/* ---------------------------------------------------------------- deck ribbon geometry */
function deckGeometry(sh: TrackShape): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const steps = Math.round(sh.lap * (sh.kind === 'eight' ? 10 : 8));
  const v = new THREE.Vector3(), w = new THREE.Vector3();
  const TH = 0.22;
  for (const [l0, l1] of sh.bands()) {
    const lv = sh.levelOf(l0);
    const pos: number[] = [], uv: number[] = [], kind: number[] = [], idx: number[] = [];
    const lo = l0 - 0.5, hi = l1 + 0.5;
    // top surface: 4 lateral columns per lane for smooth caps
    const cols = (l1 - l0 + 1) * 2;
    for (let i = 0; i <= steps; i++) {
      const s = -0.5 + (i / steps) * sh.lap;
      for (let j = 0; j <= cols; j++) {
        const ln = lo + ((hi - lo) * j) / cols;
        sh.pos(ln, s, v, lv);
        pos.push(v.x, v.y, v.z); uv.push(ln + 0.5, s + 0.5); kind.push(0);
      }
    }
    const row = cols + 1;
    for (let i = 0; i < steps; i++) for (let j = 0; j < cols; j++) {
      const a = i * row + j, b = a + 1, c = a + row, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    // side walls (glowing rims) on both edges
    const base = pos.length / 3;
    for (const [edge, side] of [[lo, -1], [hi, 1]] as const) {
      const start = pos.length / 3;
      for (let i = 0; i <= steps; i++) {
        const s = -0.5 + (i / steps) * sh.lap;
        sh.pos(edge, s, v, lv);
        w.copy(v); w.y -= TH;
        pos.push(v.x, v.y + 0.005, v.z, w.x, w.y, w.z);
        uv.push(edge + 0.5, s + 0.5, edge + 0.5, s + 0.5);
        kind.push(1 + (side > 0 ? 0.5 : 0), 1 + (side > 0 ? 0.5 : 0));
      }
      for (let i = 0; i < steps; i++) {
        const a = start + i * 2, b = a + 1, c = a + 2, d = a + 3;
        if (side < 0) idx.push(a, b, c, c, b, d); else idx.push(a, c, b, c, d, b);
      }
    }
    // underside (dark)
    const ub = pos.length / 3;
    for (let i = 0; i <= steps; i++) {
      const s = -0.5 + (i / steps) * sh.lap;
      sh.pos(lo, s, v, lv); pos.push(v.x, v.y - TH, v.z); uv.push(lo + 0.5, s + 0.5); kind.push(2);
      sh.pos(hi, s, v, lv); pos.push(v.x, v.y - TH, v.z); uv.push(hi + 0.5, s + 0.5); kind.push(2);
    }
    for (let i = 0; i < steps; i++) { const a = ub + i * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, b, c, c, b, d); }
    void base;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
    g.setIndex(idx);
    parts.push(g);
  }
  const out = parts.length > 1 ? mergeGeometries(parts, false) : parts[0];
  if (parts.length > 1) parts.forEach((p) => p.dispose());
  out.computeBoundingSphere();
  return out;
}

const DECK_VERT = /* glsl */ `
attribute float aKind; varying vec2 vUv; varying float vKind; varying vec3 vW;
void main(){ vUv = uv; vKind = aKind; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

const DECK_FRAG = /* glsl */ `
uniform sampler2D uTex, uPrev; uniform float uLap, uTime, uWave, uDim, uFlash, uBands; uniform vec3 uCols[8]; uniform vec3 uEdgeA, uEdgeB;
uniform vec4 uHit[8]; uniform vec3 uHitC[8]; uniform float uNH;
varying vec2 vUv; varying float vKind; varying vec3 vW;
float box(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
void main(){
  float flow = 0.5 + 0.5 * sin(vUv.y * 0.7 - uTime * 2.4);
  if (vKind > 1.9) { gl_FragColor = vec4(vec3(0.012, 0.014, 0.03) * uDim, 1.0); return; }
  if (vKind > 0.5) {
    vec3 e = mix(uEdgeA, uEdgeB, vKind > 1.2 ? flow : 1.0 - flow);
    float stripe = smoothstep(0.35, 0.0, abs(fract(vUv.y * 0.5 - uTime * 0.6) - 0.5)) * 0.6;
    gl_FragColor = vec4(e * (1.25 + stripe + uFlash * 1.5) * uDim, 1.0); return;
  }
  float lane = floor(clamp(vUv.x, 0.0, 5.999));
  float s = vUv.y;
  float idx = mod(floor(s), uLap);
  vec2 f = fract(vec2(vUv.x, s)) - 0.5;
  vec2 tuv = vec2((idx + 0.5) / uLap, (lane + 0.5) / 6.0);
  float front = uWave * (uLap + 2.0) - 1.0;
  vec4 tx = (uWave > 1.5 || floor(s) < front) ? texture2D(uTex, tuv) : texture2D(uPrev, tuv);
  float code = floor(tx.r * 255.0 + 0.5);
  float cross = tx.g;
  // deck glass
  vec3 col = vec3(0.018, 0.022, 0.05);
  float d = box(f, vec2(0.43, 0.45), 0.08);
  float inside = smoothstep(0.012, -0.012, d);
  float rim = smoothstep(0.045, 0.0, abs(d + 0.02));
  if (code < 5.5) {
    vec3 c = uCols[int(code)];
    float g = 1.0 - smoothstep(0.0, 0.5, length(f * vec2(1.0, 0.8)));
    float gem = smoothstep(0.02, -0.02, abs(f.x) + abs(f.y) * 0.8 - 0.16);
    col = mix(col, c * (0.3 + 0.32 * g) + c * gem * 0.6, inside);
    col += c * rim * 1.9;
  } else if (code < 6.5) {
    col += vec3(0.16, 0.22, 0.34) * rim * 0.55;
    col += vec3(0.04, 0.05, 0.09) * inside;
  } else if (code < 7.5) {
    float h = fract((f.x * 0.8 + f.y) * 0.9 + uTime * 0.15);
    vec3 irid = clamp(abs(fract(h + vec3(0.0, 0.33, 0.67)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
    float facet = smoothstep(0.02, -0.02, abs(f.x) + abs(f.y) - 0.34);
    vec3 w = vec3(0.92, 0.96, 1.0);
    col = mix(col, mix(w * 0.55, irid * 0.75 + 0.25, 0.35) + w * facet * 0.45, inside);
    col += mix(w, irid, 0.3) * rim * 1.8;
  } else if (code < 8.5) {
    float ch = fract((f.y - abs(f.x) * 0.9) * 3.0 - uTime * 2.2);
    float on = smoothstep(0.55, 0.6, ch) * smoothstep(0.95, 0.9, ch);
    vec3 pc = mix(uEdgeA, uEdgeB, step(0.0, f.x));
    col = mix(col, vec3(0.03, 0.03, 0.06) + pc * on * 1.6, inside);
    col += pc * rim * 1.6;
  } else if (code < 10.5) {
    float dir = code < 9.5 ? 1.0 : -1.0;
    float ch = fract((f.x * dir * -1.0 - abs(f.y) * 0.9) * 2.5 + uTime * 1.6);
    float on = smoothstep(0.55, 0.6, ch) * smoothstep(0.95, 0.9, ch);
    vec3 gc = vec3(1.0, 0.82, 0.32);
    col = mix(col, vec3(0.05, 0.04, 0.02) + gc * on * 1.5, inside);
    col += gc * rim * 1.7;
  } else {
    vec2 q = floor((f + 0.5) * vec2(6.0, 3.0));
    float chk = mod(q.x + q.y, 2.0);
    col = mix(col, mix(vec3(0.05), vec3(0.95), chk), inside);
    col += uEdgeA * rim * 2.0 * (1.0 + uFlash * 2.0);
  }
  if (cross > 0.5) {
    float hz = step(0.5, fract((f.x + f.y) * 4.0 + uTime * 0.8));
    float band = smoothstep(0.08, 0.02, -d) * (1.0 - inside * 0.0);
    col += vec3(1.0, 0.62, 0.12) * band * hz * 1.4;
  }
  // lane band edges glow
  float ex = min(vUv.x - (uBands > 1.5 ? floor(vUv.x / 2.0) * 2.0 : 0.0), (uBands > 1.5 ? floor(vUv.x / 2.0) * 2.0 + 2.0 : 6.0) - vUv.x);
  col += mix(uEdgeA, uEdgeB, flow) * smoothstep(0.06, 0.0, ex) * 1.4;
  // recolour wave
  if (uWave < 1.5) col += vec3(1.0) * exp(-pow((s - front) / 1.2, 2.0)) * 1.2;
  // landings, collects and bumps: the tile flares and a light ripple runs out over the deck
  for (int k = 0; k < 8; k++) {
    if (float(k) >= uNH) break;
    vec4 h = uHit[k];
    if (h.w <= 0.0) continue;
    if (uBands > 1.5 && floor(vUv.x / 2.0) != floor(h.x / 2.0)) continue;
    float ds = mod(vUv.y - h.y + uLap * 0.5, uLap) - uLap * 0.5, dl = vUv.x - h.x;
    float r = length(vec2(dl, ds * 0.85)), age = h.z;
    float ring = smoothstep(0.18, 0.0, abs(r - age * 3.6)) * (1.0 - smoothstep(0.1, 1.0, age));
    float tile = step(abs(dl), 0.5) * step(abs(ds), 0.5) * exp(-age * 3.5) * (0.4 + inside);
    col += uHitC[k] * (ring * 1.5 + tile * 1.6) * h.w;
  }
  // slow light sweep over the whole deck
  col *= 1.0 + 0.18 * smoothstep(0.9, 1.0, sin(s * 0.35 - uTime * 1.7));
  gl_FragColor = vec4(col * uDim, 1.0);
}`;

/** texture of tile codes: R = code, G = crossover flag (index along x, lane along y) */
function tileTexture(lap: number): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(lap * 6 * 4), lap, 6, THREE.RGBAFormat);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
function fillTexture(t: THREE.DataTexture, track: number[][], cross: Set<number>) {
  const lap = t.image.width, d = t.image.data as Uint8Array;
  for (let lane = 0; lane < 6; lane++) for (let i = 0; i < lap; i++) {
    const k = (lane * lap + i) * 4;
    d[k] = track[lane]?.[i] ?? PT.Plain; d[k + 1] = cross.has(i) ? 255 : 0; d[k + 2] = 0; d[k + 3] = 255;
  }
  t.needsUpdate = true;
}

/* ---------------------------------------------------------------- gate */
/** the finish gate: twin light arches (a portal at the line and a lower one before it), pylons with light columns and a header beam */
function gateGeometry(sh: TrackShape): { glow: THREE.BufferGeometry; frame: THREE.BufferGeometry } {
  const glow: THREE.BufferGeometry[] = [], frame: THREE.BufferGeometry[] = [];
  const v = new THREE.Vector3(), w = new THREE.Vector3(), mid = new THREE.Vector3();
  const one = (l0: number, l1: number, hgt: number, s: number, main: boolean) => {
    const lv = sh.levelOf(l0);
    sh.pos(l0 - 0.85, s, v, lv); sh.pos(l1 + 0.85, s, w, lv);
    mid.copy(v).add(w).multiplyScalar(0.5);
    const r = v.distanceTo(w) / 2, yaw = Math.atan2(w.x - v.x, w.z - v.z);
    const m = new THREE.Matrix4().makeRotationY(yaw).premultiply(new THREE.Matrix4().makeTranslation(mid.x, mid.y, mid.z));
    const arch = (rad: number, tube: number, h: number, dx: number) => { const t = new THREE.TorusGeometry(rad, tube, 10, 56, Math.PI); t.scale(1, h / rad, 1); t.rotateY(Math.PI / 2); t.translate(dx, 0, 0); return t.applyMatrix4(m); };
    glow.push(arch(r, main ? 0.2 : 0.12, hgt, 0));
    if (main) { glow.push(arch(r * 0.9, 0.06, hgt * 0.9, 0.3)); glow.push(arch(r * 1.08, 0.05, hgt * 1.08, -0.3)); }
    for (const side of [-1, 1]) {
      const p = new THREE.BoxGeometry(0.7, 1.6, 0.7); p.translate(0, -0.8, side * r); frame.push(p.applyMatrix4(m));
      const cap = new THREE.CylinderGeometry(0.46, 0.46, 0.14, 14); cap.translate(0, 0.04, side * r); glow.push(cap.applyMatrix4(m));
      if (main) {
        const strip = new THREE.BoxGeometry(0.14, hgt * 0.8, 0.14); strip.translate(0, hgt * 0.4, side * (r + 0.75)); glow.push(strip.applyMatrix4(m));
        const crown = new THREE.OctahedronGeometry(0.34, 0); crown.scale(1, 1.6, 1); crown.translate(0, hgt * 0.8 + 0.5, side * (r + 0.75)); glow.push(crown.applyMatrix4(m));
      }
    }
    if (main) {
      const bl = new THREE.BoxGeometry(0.12, 0.12, 2 * r + 1.5); bl.translate(0, hgt * 0.8 + 0.1, 0); glow.push(bl.applyMatrix4(m));
    }
  };
  if (sh.kind === 'triple') { one(0, 1, 2.6, 0, false); one(2, 3, 2.4, 0, false); one(4, 5, 2.2, 0, false); }
  else { one(0, 5, 5.6, 0, true); one(0, 5, 4.4, -0.9, false); one(0, 5, 3.4, -1.8, false); }
  const g = mergeGeometries(glow.map((x) => (x.index ? x.toNonIndexed() : x)), false), f = mergeGeometries(frame.map((x) => (x.index ? x.toNonIndexed() : x)), false);
  glow.forEach((x) => x.dispose()); frame.forEach((x) => x.dispose());
  return { glow: g, frame: f };
}

/* ---------------------------------------------------------------- per stage shared parts */
export class StageKit {
  readonly shape: TrackShape;
  readonly deck: THREE.BufferGeometry;
  readonly gate: { glow: THREE.BufferGeometry; frame: THREE.BufferGeometry };
  readonly cross: Set<number>;
  readonly prismGeo = new THREE.OctahedronGeometry(0.17, 0);
  readonly prismMat = new THREE.MeshStandardMaterial({ color: '#eaf6ff', emissive: '#9fdcff', emissiveIntensity: 0.55, roughness: 0.05, metalness: 0.2, flatShading: true, transparent: true, opacity: 0.92, envMapIntensity: 2 });
  readonly plankGeo = new THREE.BoxGeometry(1, 0.06, 0.62);
  readonly plankMat = new THREE.MeshBasicMaterial({ color: '#ffd25a', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  readonly frameMat = new THREE.MeshStandardMaterial({ color: '#1a1d2a', roughness: 0.3, metalness: 0.8 });
  /** energy fins over speed pads and ramps: vertical light sheets with chevrons racing up */
  readonly finGeo = (() => { const g = new THREE.PlaneGeometry(1, 1); g.translate(0, 0.5, 0); return g; })();
  readonly finMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vC;
      void main(){ vUv = uv; vC = vec3(1.0);
      #ifdef USE_INSTANCING_COLOR
        vC = instanceColor;
      #endif
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform float uTime; varying vec2 vUv; varying vec3 vC;
      void main(){ float ch = fract(vUv.y * 3.0 - abs(vUv.x - 0.5) * 1.6 - uTime * 2.4);
        float on = smoothstep(0.0, 0.12, ch) * smoothstep(0.45, 0.3, ch);
        float a = pow(max(1.0 - vUv.y, 0.0), 1.6) * (0.25 + on * 0.85) * smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
        gl_FragColor = vec4(vC * a * 1.8, a); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  });
  constructor(readonly info: PrismStageInfo, readonly variant = 0) {
    this.shape = new TrackShape(info.kind, info.lap, info.cross, variant);
    this.deck = deckGeometry(this.shape);
    this.gate = gateGeometry(this.shape);
    this.cross = new Set(info.cross ?? []);
  }
  dispose() {
    this.deck.dispose(); this.gate.glow.dispose(); this.gate.frame.dispose();
    this.prismGeo.dispose(); this.prismMat.dispose(); this.finGeo.dispose(); this.finMat.dispose(); this.plankGeo.dispose(); this.plankMat.dispose(); this.frameMat.dispose();
  }
}

const tm = new THREE.Matrix4(), tq = new THREE.Quaternion(), tv = new THREE.Vector3(), ts = new THREE.Vector3(), te = new THREE.Euler();

/** one board's track */
export class TrackView {
  readonly root = new THREE.Group();
  readonly kit: StageKit;
  private mat: THREE.ShaderMaterial;
  private mirror: THREE.ShaderMaterial;
  private gateMat: THREE.MeshBasicMaterial;
  private gateMirror: THREE.MeshBasicMaterial;
  private tex: THREE.DataTexture;
  private prev: THREE.DataTexture;
  private prisms: THREE.InstancedMesh;
  private prismAt: THREE.Vector3[] = [];
  private shown: number[][] | null = null;
  private shownPrev: number[][] | null = null;
  readonly textures: THREE.Texture[];
  constructor(kit: StageKit, readonly board: number, edgeA: string, edgeB: string) {
    this.kit = kit;
    const sh = kit.shape, lap = sh.lap;
    this.tex = tileTexture(lap); this.prev = tileTexture(lap);
    fillTexture(this.tex, kit.info.track, kit.cross); fillTexture(this.prev, kit.info.track, kit.cross);
    this.shown = kit.info.track;
    this.textures = [this.tex, this.prev];
    const cols = COLOUR_HEX.map((h) => new THREE.Color(h)).concat([new THREE.Color('#ffffff'), new THREE.Color('#ffffff')]);
    const uniforms = {
      uTex: { value: this.tex }, uPrev: { value: this.prev }, uLap: { value: lap }, uTime: { value: 0 }, uWave: { value: 2 }, uDim: { value: 1 }, uFlash: { value: 0 },
      uBands: { value: sh.kind === 'triple' ? 3 : 1 }, uCols: { value: cols }, uEdgeA: { value: new THREE.Color(edgeA) }, uEdgeB: { value: new THREE.Color(edgeB) },
      uHit: { value: this.hits }, uHitC: { value: this.hitC }, uNH: { value: 0 },
    };
    this.mat = new THREE.ShaderMaterial({ uniforms, vertexShader: DECK_VERT, fragmentShader: DECK_FRAG, toneMapped: false, side: THREE.DoubleSide });
    this.mirror = new THREE.ShaderMaterial({ uniforms: { ...uniforms, uDim: { value: 0.5 } }, vertexShader: DECK_VERT, fragmentShader: DECK_FRAG, toneMapped: false, side: THREE.DoubleSide });
    const deck = new THREE.Mesh(kit.deck, this.mat); deck.renderOrder = 2;
    const mdeck = new THREE.Mesh(kit.deck, this.mirror); mdeck.scale.y = -1; mdeck.renderOrder = -2;
    this.root.add(deck, mdeck);
    this.gateMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(edgeA).multiplyScalar(2.2), toneMapped: false });
    this.gateMirror = new THREE.MeshBasicMaterial({ color: new THREE.Color(edgeA).multiplyScalar(0.8), toneMapped: false });
    const gate = new THREE.Mesh(kit.gate.glow, this.gateMat); gate.renderOrder = 3;
    const gframe = new THREE.Mesh(kit.gate.frame, kit.frameMat);
    const mgate = new THREE.Mesh(kit.gate.glow, this.gateMirror); mgate.scale.y = -1; mgate.renderOrder = -2;
    this.root.add(gate, gframe, mgate);
    // prism crystals: one per prism tile of the start track (recolours never move prisms)
    kit.info.track.forEach((row, lane) => row.forEach((code, i) => { if (code === PT.Prism) this.prismAt.push(sh.pos(lane, i, new THREE.Vector3())); }));
    this.prisms = new THREE.InstancedMesh(kit.prismGeo, kit.prismMat, Math.max(1, this.prismAt.length));
    this.prisms.count = this.prismAt.length; this.prisms.frustumCulled = false; this.prisms.renderOrder = 4;
    this.root.add(this.prisms);
    // energy fins on the outer edges of speed pads (cyan) and ramps (gold)
    const fins: [THREE.Vector3, number, number][] = [];
    kit.info.track.forEach((row, lane) => row.forEach((code, i) => {
      if (code !== PT.Pad && code !== PT.RampUp && code !== PT.RampDown) return;
      for (const side of [-0.48, 0.48]) fins.push([sh.pos(lane + side, i, new THREE.Vector3(), sh.levelOf(lane)), sh.heading(lane, i), code === PT.Pad ? 0 : 1]);
    }));
    if (fins.length) {
      const fm = new THREE.InstancedMesh(kit.finGeo, kit.finMat, fins.length);
      const ca = new THREE.Color(edgeB).multiplyScalar(1.2), cb = new THREE.Color('#ffd25a');
      fins.forEach(([p, yaw, k], j) => {
        fm.setMatrixAt(j, tm.compose(tv.set(p.x, p.y + 0.01, p.z), tq.setFromAxisAngle(ts.set(0, 1, 0), yaw + Math.PI / 2), ts.set(0.92, 0.55, 1)));
        fm.setColorAt(j, k ? cb : ca);
      });
      fm.renderOrder = 6; this.root.add(fm); this.fins = fm;
    }
    // ramp planks (triple): from each ramp tile to the matching lane one level up / down
    if (sh.kind === 'triple') {
      const list: THREE.Matrix4[] = [];
      const a = new THREE.Vector3(), b = new THREE.Vector3();
      kit.info.track.forEach((row, lane) => row.forEach((code, i) => {
        if (code !== PT.RampUp && code !== PT.RampDown) return;
        const to = lane + (code === PT.RampUp ? 2 : -2);
        if (to < 0 || to > 5) return;
        sh.pos(lane, i, a); sh.pos(to, i, b);
        const mid = a.clone().add(b).multiplyScalar(0.5); mid.y += 0.04;
        const len = a.distanceTo(b);
        const dir = b.clone().sub(a).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), dir);
        list.push(new THREE.Matrix4().compose(mid, q, new THREE.Vector3(len, 1, 1)));
      }));
      const planks = new THREE.InstancedMesh(kit.plankGeo, kit.plankMat, Math.max(1, list.length));
      list.forEach((m, k) => planks.setMatrixAt(k, m)); planks.count = list.length; planks.renderOrder = 5;
      this.root.add(planks);
      // support pillars under the rings
      const pg = new THREE.CylinderGeometry(0.16, 0.22, 1, 8);
      const pm = new THREE.InstancedMesh(pg, kit.frameMat, 36);
      let k = 0;
      for (let lv = 0; lv < 3; lv++) for (let j = 0; j < 12; j++) {
        const s = ((j + 0.5) / 12) * lap;
        sh.pos(2 * lv + 0.5, s, a, lv);
        const h = a.y - 0.22;
        pm.setMatrixAt(k++, tm.compose(tv.set(a.x, h / 2, a.z), tq.identity(), ts.set(1, h, 1)));
      }
      this.root.add(pm);
      this.disp.push(pg);
    } else {
      // slim light pylons holding the deck over the floor
      const pg = new THREE.CylinderGeometry(0.1, 0.18, 1, 8);
      const n = 18;
      const pm = new THREE.InstancedMesh(pg, kit.frameMat, n);
      const near = (s: number) => [...kit.cross].some((c) => Math.abs(((s - c + lap * 1.5) % lap) - lap / 2) < 2.2);
      for (let j = 0; j < n; j++) {
        const s = ((j + 0.5) / n) * lap;
        if (near(s)) { pm.setMatrixAt(j, tm.makeScale(0, 0, 0)); continue; }
        sh.pos(2.5, s, tv);
        const h = tv.y - 0.22;
        pm.setMatrixAt(j, tm.compose(tv.set(tv.x, h / 2, tv.z), tq.identity(), ts.set(1, h, 1)));
      }
      this.root.add(pm);
      this.disp.push(pg);
    }
  }
  private disp: THREE.BufferGeometry[] = [];
  private fins: THREE.InstancedMesh | null = null;
  /** tile hits for the deck shader: (lane centre, tile centre, age, strength) and colour */
  readonly hits = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0));
  readonly hitC = Array.from({ length: 8 }, () => new THREE.Color());
  private nHits = 0;
  beginHits() { this.nHits = 0; }
  hit(lane: number, index: number, age: number, w: number, col: THREE.Color | string) {
    if (this.nHits >= 8) return;
    this.hits[this.nHits].set(lane + 0.5, index + 0.5, age, w); this.hitC[this.nHits].set(col as THREE.Color); this.nHits++;
  }
  endHits() { for (let k = this.nHits; k < 8; k++) this.hits[k].w = 0; this.mat.uniforms.uNH.value = this.nHits; }

  /** current tiles (recolours) and the recolour wave progress (2 = none) */
  setTrack(track: number[][] | null, prev: number[][] | null, wave: number) {
    if (track && track !== this.shown) { fillTexture(this.tex, track, this.kit.cross); this.shown = track; }
    const p = prev ?? track;
    if (p && p !== this.shownPrev) { fillTexture(this.prev, p, this.kit.cross); this.shownPrev = p; }
    this.mat.uniforms.uWave.value = wave;
  }
  update(wall: number, flash: number, low: boolean) {
    this.mat.uniforms.uTime.value = wall;
    this.mat.uniforms.uFlash.value = flash;
    this.mirror.uniforms.uTime.value = wall;
    this.kit.finMat.uniforms.uTime.value = wall;
    this.gateMat.color.set(this.mat.uniforms.uEdgeA.value).lerp(this.mat.uniforms.uEdgeB.value, 0.5 + 0.5 * Math.sin(wall * 1.3)).multiplyScalar(1.05 + flash * 1.1);
    if (!low || Math.floor(wall * 30) % 2 === 0) {
      for (let k = 0; k < this.prismAt.length; k++) {
        const p = this.prismAt[k];
        te.set(0.3, wall * 1.4 + k, 0.2);
        this.prisms.setMatrixAt(k, tm.compose(tv.set(p.x, p.y + 0.42 + Math.sin(wall * 2 + k) * 0.06, p.z), tq.setFromEuler(te), ts.set(1, 1.45, 1)));
      }
      this.prisms.instanceMatrix.needsUpdate = true;
    }
  }
  dispose() {
    this.tex.dispose(); this.prev.dispose(); this.mat.dispose(); this.mirror.dispose(); this.gateMat.dispose(); this.gateMirror.dispose();
    this.prisms.dispose(); this.fins?.dispose(); this.disp.forEach((d) => d.dispose());
  }
}
