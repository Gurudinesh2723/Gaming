/**
 * Procedural materials + generated textures (no external assets).
 * Textures are module-level singletons (shared, tiny); materials are per-instance and disposed by owners.
 */
import * as THREE from 'three';
import type { FinishId } from '@vortrix/sim';

const cache = new Map<string, THREE.Texture>();

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!] as const;
}

/** Deterministic tiny PRNG so textures are stable between reloads. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Horizontal streak noise. On lathe geometry (u = around) this reads as circular machining marks. */
export function brushedRoughnessTex(): THREE.Texture {
  const k = 'brushed';
  if (cache.has(k)) return cache.get(k)!;
  const [c, g] = canvas(512, 256);
  const r = rng(7);
  g.fillStyle = 'rgb(120,120,120)';
  g.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 1400; i++) {
    const y = r() * 256;
    const v = 70 + r() * 120;
    g.strokeStyle = `rgba(${v},${v},${v},${0.15 + r() * 0.35})`;
    g.lineWidth = 0.5 + r() * 1.2;
    g.beginPath();
    const x = r() * 512;
    g.moveTo(x - 200, y);
    g.lineTo(x + 200 + r() * 200, y + (r() - 0.5) * 0.6);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  cache.set(k, t);
  return t;
}

/** Fine concentric "turned" rings for the arena bowl (v axis of lathe = radius). */
export function turnedTex(): THREE.Texture {
  const k = 'turned';
  if (cache.has(k)) return cache.get(k)!;
  const [c, g] = canvas(16, 1024);
  const r = rng(11);
  for (let y = 0; y < 1024; y++) {
    const v = 110 + Math.sin(y * 0.9) * 18 + (r() - 0.5) * 50;
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(0, y, 16, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  cache.set(k, t);
  return t;
}

/** 2x2 twill carbon weave (colour map, greyscale — tinted by material colour). */
export function carbonTex(): THREE.Texture {
  const k = 'carbon';
  if (cache.has(k)) return cache.get(k)!;
  const S = 256, N = 16, cell = S / N;
  const [c, g] = canvas(S, S);
  g.fillStyle = '#111';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const horiz = ((i + j) >> 1) % 2 === 0;
      const x = i * cell, y = j * cell;
      const grad = horiz
        ? g.createLinearGradient(x, y, x, y + cell)
        : g.createLinearGradient(x, y, x + cell, y);
      grad.addColorStop(0, '#2a2a2a');
      grad.addColorStop(0.5, horiz ? '#8a8a8a' : '#5c5c5c');
      grad.addColorStop(1, '#202020');
      g.fillStyle = grad;
      g.fillRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set(k, t);
  return t;
}

/** Soft radial glow sprite. */
export function glowTex(): THREE.Texture {
  const k = 'glow';
  if (cache.has(k)) return cache.get(k)!;
  const [c, g] = canvas(128, 128);
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.08)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  cache.set(k, t);
  return t;
}

/** Diagonal hazard stripes (gold / near-black). */
export function hazardTex(): THREE.Texture {
  const k = 'hazard';
  if (cache.has(k)) return cache.get(k)!;
  const [c, g] = canvas(256, 64);
  g.fillStyle = '#0c0d10';
  g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#D9AD59';
  for (let x = -64; x < 320; x += 40) {
    g.beginPath();
    g.moveTo(x, 64); g.lineTo(x + 20, 64); g.lineTo(x + 52, 0); g.lineTo(x + 32, 0);
    g.closePath(); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  cache.set(k, t);
  return t;
}

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Original geometric emblem derived from the decal id + colours. */
export function emblemTex(decal: string, primary: string, secondary: string): THREE.Texture {
  const k = `emblem:${decal}:${primary}:${secondary}`;
  if (cache.has(k)) return cache.get(k)!;
  const [c, g] = canvas(256, 256);
  const r = rng(hash(decal || 'vx'));
  g.fillStyle = '#0d0f14';
  g.fillRect(0, 0, 256, 256);
  g.translate(128, 128);
  // machined rings
  for (let i = 0; i < 3; i++) {
    g.strokeStyle = `rgba(200,208,220,${0.18 + i * 0.08})`;
    g.lineWidth = 2;
    g.beginPath(); g.arc(0, 0, 118 - i * 9, 0, Math.PI * 2); g.stroke();
  }
  const n = 3 + Math.floor(r() * 4); // 3..6 fold symmetry
  const inner = 18 + r() * 18, outer = 70 + r() * 28, sweep = (r() - 0.5) * 0.9;
  g.fillStyle = secondary;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    g.save(); g.rotate(a);
    g.beginPath();
    g.moveTo(-inner * 0.45, -inner);
    g.lineTo(0, -outer);
    g.lineTo(outer * 0.18 + sweep * 30, -outer * 0.62);
    g.lineTo(inner * 0.45, -inner);
    g.closePath(); g.fill();
    g.restore();
  }
  g.fillStyle = primary;
  g.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2;
    const rr = i % 2 ? inner * 0.7 : inner * 1.35;
    g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  g.closePath(); g.fill();
  g.fillStyle = '#F5F7FA';
  g.beginPath(); g.arc(0, 0, 6, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set(k, t);
  return t;
}

/** Bright twill weave used as a *tint* map on extruded parts (uv = model xy): keeps the colourway saturated. */
export function carbonFineTex(): THREE.Texture {
  const k = 'carbonFine';
  if (cache.has(k)) return cache.get(k)!;
  const S = 256, N = 16, cell = S / N;
  const [c, g] = canvas(S, S);
  g.fillStyle = '#9a9a9a';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const horiz = ((i + j) >> 1) % 2 === 0;
      const x = i * cell, y = j * cell;
      const grad = horiz ? g.createLinearGradient(x, y, x, y + cell) : g.createLinearGradient(x, y, x + cell, y);
      grad.addColorStop(0, '#a6a6a6');
      grad.addColorStop(0.5, horiz ? '#ffffff' : '#e2e2e2');
      grad.addColorStop(1, '#a0a0a0');
      g.fillStyle = grad;
      g.fillRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 10);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set(k, t);
  return t;
}

/** Fine metallic-flake normal map (tiny random facets) — gives painted/anodized metal a sparkle under clearcoat. */
export function flakeNormalTex(): THREE.Texture {
  const k = 'flake';
  if (cache.has(k)) return cache.get(k)!;
  const S = 256;
  const [c, g] = canvas(S, S);
  const img = g.createImageData(S, S);
  const r = rng(23);
  for (let i = 0; i < S * S; i++) {
    const nx = (r() - 0.5) * 0.9, ny = (r() - 0.5) * 0.9;
    const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    img.data[i * 4] = (nx * 0.5 + 0.5) * 255;
    img.data[i * 4 + 1] = (ny * 0.5 + 0.5) * 255;
    img.data[i * 4 + 2] = (nz * 0.5 + 0.5) * 255;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 6);
  cache.set(k, t);
  return t;
}

/**
 * Static textures baked offline by scripts/bake-textures.mts (public/textures/*.webp). Loaded asynchronously,
 * one shared instance per file for the whole session; the material's shader program does not depend on whether
 * the image has arrived yet, so nothing recompiles when it does. Never generated on the main thread.
 */
const loader = new THREE.TextureLoader();
function bakedTex(name: string, centred = true): THREE.Texture {
  const k = `baked:${name}`;
  const hit = cache.get(k);
  if (hit) return hit;
  const t = loader.load(`/textures/${name}.webp`);
  // extrude uvs are model-space xy (≈ -0.5..0.5) → centre the map on the spin axis
  if (centred) t.offset.set(0.5, 0.5);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 8;
  cache.set(k, t);
  return t;
}

/** Concentric lathe-turned roughness rings centred on the shape origin (for extruded parts, uv = model xy). */
export function radialBrushedTex(): THREE.Texture {
  return bakedTex('radial-brushed');
}

/**
 * Main colourway material for a finish. `radial` = the part is extruded (uv = model xy) so brushed
 * marks are drawn as concentric turning rings; otherwise lathe streaks are used.
 */
export function finishMaterial(finish: FinishId, color: string, opts: { radial?: boolean } = {}): THREE.MeshPhysicalMaterial {
  const c = new THREE.Color(color);
  const brush = opts.radial ? radialBrushedTex() : brushedRoughnessTex();
  const flake = flakeNormalTex();
  switch (finish) {
    case 'polished': // candy-chrome: coloured metal under a deep clear coat
      return new THREE.MeshPhysicalMaterial({
        color: c, metalness: 0.82, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.02,
        normalMap: flake, normalScale: new THREE.Vector2(0.06, 0.06), envMapIntensity: 1.5,
      });
    case 'brushed':
      return new THREE.MeshPhysicalMaterial({
        color: c, metalness: 1, roughness: 0.38, roughnessMap: brush, anisotropy: 0.85, anisotropyRotation: 0,
        clearcoat: 0.25, clearcoatRoughness: 0.3, envMapIntensity: 1.35,
      });
    case 'matte': // satin powder coat
      return new THREE.MeshPhysicalMaterial({
        // sheen tinted only slightly toward white so dark matte liveries (obsidian) stay dark
        color: c, metalness: 0.08, roughness: 0.58, sheen: 0.4, sheenRoughness: 0.5, sheenColor: c.clone().lerp(new THREE.Color('#ffffff'), 0.1),
        clearcoat: 0.25, clearcoatRoughness: 0.5, envMapIntensity: 0.9,
      });
    case 'anodized': // metallic flake + slight interference shift
      return new THREE.MeshPhysicalMaterial({
        color: c, metalness: 0.78, roughness: 0.3, roughnessMap: brush, normalMap: flake, normalScale: new THREE.Vector2(0.22, 0.22),
        clearcoat: 0.8, clearcoatRoughness: 0.12, iridescence: 0.35, iridescenceIOR: 1.45, iridescenceThicknessRange: [200, 500], envMapIntensity: 1.35,
      });
    case 'carbon':
    default:
      return new THREE.MeshPhysicalMaterial({
        color: opts.radial ? c : c.clone().lerp(new THREE.Color('#ffffff'), 0.3), map: opts.radial ? carbonFineTex() : carbonTex(), metalness: 0.35, roughness: 0.34,
        clearcoat: 0.55, clearcoatRoughness: 0.18, envMapIntensity: 1.0,
      });
  }
}

export function steelMaterial(tint = '#C8D0DC', rough = 0.26) {
  return new THREE.MeshPhysicalMaterial({
    color: tint, metalness: 1, roughness: rough, roughnessMap: brushedRoughnessTex(), anisotropy: 0.6, envMapIntensity: 1.2,
  });
}

/** Mirror chrome for bolts, bezels, frame posts. */
export function chromeMaterial() {
  return new THREE.MeshPhysicalMaterial({ color: '#eef2f7', metalness: 1, roughness: 0.06, clearcoat: 0.6, envMapIntensity: 1.6 });
}

/** Dark machined forge-disc metal (contrast so the colourway pops). */
export function forgeMaterial(radial = true) {
  return new THREE.MeshPhysicalMaterial({
    color: '#69717e', metalness: 1, roughness: 0.28, roughnessMap: radial ? radialBrushedTex() : brushedRoughnessTex(), anisotropy: 0.7, envMapIntensity: 1.25,
  });
}

/** Glossy tinted polycarbonate. High detail uses real transmission; battle uses cheap alpha. */
export function polycarbonateMaterial(color: string, high: boolean) {
  const tint = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.12);
  // Real `transmission` needs an extra full-scene render pass per frame and froze pages
  // (Garage/Builder) on weaker GPUs, so both detail levels use cheap glossy alpha.
  return new THREE.MeshPhysicalMaterial({
    color: tint, metalness: 0.1, roughness: high ? 0.06 : 0.1, transparent: true, opacity: high ? 0.5 : 0.55,
    clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: high ? 1.4 : 1.3,
  });
}

export function gunmetalMaterial() {
  return new THREE.MeshPhysicalMaterial({ color: '#23272f', metalness: 0.92, roughness: 0.26, clearcoat: 0.7, clearcoatRoughness: 0.08, envMapIntensity: 1.2 });
}

export function rubberMaterial() {
  return new THREE.MeshPhysicalMaterial({ color: '#16181c', metalness: 0, roughness: 0.92 });
}

// ---------------------------------------------------------------- engraved detail normal maps (baked)
/** Skeleton-frame detail: engraved "|||" vent groups on the rim band + concentric machining grooves. */
export function frameDetailTex(weight: string, core: string) { return bakedTex(`frame-${weight}-${core}`); }
/** Blade detail: engraved panel line inside each blade + vent grooves. */
export function bladeDetailTex(blade: string) { return bakedTex(`blade-${blade}`); }
/** Hub crown detail: machining rings around the medallion + radial vent slots. */
export function hubDetailTex(sides: number) { return bakedTex(`hub-${sides}`); }

/** Dark machined skeleton frame (gunmetal), with an engraved-detail normal map. */
export function frameMaterial(detail: THREE.Texture, blackened = false) {
  return new THREE.MeshPhysicalMaterial({
    // satin, not mirror: a mirror-metal frame only reflects the dark arena and reads black
    color: blackened ? '#3b3f46' : '#80868f', metalness: 0.78, roughness: 0.4, roughnessMap: radialBrushedTex(), normalMap: detail, normalScale: new THREE.Vector2(0.9, 0.9),
    envMapIntensity: 1.4,
  });
}

/** Bright machined steel for the hub (brushed, lightly clear-coated in showcase detail). */
export function hubSteelMaterial(detail: THREE.Texture, high: boolean, blackened = false) {
  return new THREE.MeshPhysicalMaterial({
    color: blackened ? '#5a5f67' : '#d8dce2', metalness: 0.72, roughness: 0.3, roughnessMap: radialBrushedTex(), normalMap: detail, normalScale: new THREE.Vector2(0.9, 0.9),
    clearcoat: high ? 0.6 : 0, clearcoatRoughness: 0.08, envMapIntensity: 1.6,
  });
}
