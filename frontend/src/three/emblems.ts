/**
 * Cap emblems: a distinct, original vector mark per decal id (falls back to the procedural
 * emblemTex for unknown ids). Drawn once to a canvas and cached per decal + colourway.
 */
import * as THREE from 'three';
import { emblemTex } from './materials';

type Ctx = CanvasRenderingContext2D;
type Draw = (g: Ctx, fg: string, ac: string) => void;

const TAU = Math.PI * 2;
const radial = (g: Ctx, n: number, fn: (i: number) => void, offset = 0) => {
  for (let i = 0; i < n; i++) { g.save(); g.rotate(offset + (i / n) * TAU); fn(i); g.restore(); }
};
const poly = (g: Ctx, pts: [number, number][]) => {
  g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill();
};
const dot = (g: Ctx, r: number, c: string) => { g.fillStyle = c; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); };

/** Coordinates: origin at centre, usable radius ≈ 200 (canvas 512). */
const MARKS: Record<string, Draw> = {
  bolt: (g, fg, ac) => {
    g.fillStyle = ac; radial(g, 3, () => poly(g, [[-14, -120], [14, -120], [6, -168], [-6, -168]]));
    g.fillStyle = fg;
    poly(g, [[30, -150], [-58, 14], [-8, 14], [-32, 150], [62, -24], [10, -24], [44, -150]]);
  },
  talon: (g, fg, ac) => {
    g.fillStyle = fg;
    for (let k = -1; k <= 1; k++) {
      g.save(); g.translate(k * 52, 0); g.rotate(0.28);
      g.beginPath(); g.moveTo(-10, -150); g.quadraticCurveTo(34, -20, -6, 150); g.quadraticCurveTo(6, -10, -26, -140); g.closePath(); g.fill();
      g.restore();
    }
    g.strokeStyle = ac; g.lineWidth = 10; g.beginPath(); g.arc(0, 0, 172, -2.6, -0.5); g.stroke();
    g.beginPath(); g.arc(0, 0, 172, 0.55, 2.6); g.stroke();
  },
  fang: (g, fg, ac) => {
    g.fillStyle = fg;
    poly(g, [[-120, -70], [120, -70], [100, -40], [-100, -40]]);
    poly(g, [[-90, -40], [-40, -40], [-62, 120]]);
    poly(g, [[40, -40], [90, -40], [62, 120]]);
    g.fillStyle = ac; poly(g, [[-22, -40], [22, -40], [0, 40]]);
  },
  wing: (g, fg, ac) => {
    for (const s of [-1, 1]) {
      g.save(); g.scale(s, 1);
      g.fillStyle = fg;
      for (let k = 0; k < 4; k++) poly(g, [[14, -30 + k * 26], [170 - k * 22, -110 + k * 38], [150 - k * 26, -84 + k * 40], [14, -6 + k * 26]]);
      g.restore();
    }
    g.fillStyle = ac; poly(g, [[0, -96], [22, -20], [0, 120], [-22, -20]]);
  },
  flake: (g, fg, ac) => {
    g.strokeStyle = fg; g.lineCap = 'square';
    radial(g, 6, () => {
      g.lineWidth = 20; g.beginPath(); g.moveTo(0, -20); g.lineTo(0, -170); g.stroke();
      g.lineWidth = 12;
      for (const y of [-80, -126]) { g.beginPath(); g.moveTo(-36, y - 34); g.lineTo(0, y); g.lineTo(36, y - 34); g.stroke(); }
    });
    g.fillStyle = ac; poly(g, Array.from({ length: 6 }, (_, i) => [Math.cos((i / 6) * TAU) * 34, Math.sin((i / 6) * TAU) * 34] as [number, number]));
  },
  crest: (g, fg, ac) => {
    g.fillStyle = fg;
    g.beginPath(); g.moveTo(-110, -120); g.lineTo(110, -120); g.lineTo(110, 10); g.quadraticCurveTo(100, 110, 0, 160); g.quadraticCurveTo(-100, 110, -110, 10); g.closePath(); g.fill();
    g.fillStyle = ac;
    poly(g, [[-70, -40], [-70, -100], [-35, -60], [0, -110], [35, -60], [70, -100], [70, -40]]);
    poly(g, [[-60, 0], [0, 40], [60, 0], [60, 30], [0, 74], [-60, 30]]);
  },
  lotus: (g, fg, ac) => {
    g.fillStyle = ac;
    radial(g, 8, () => { g.beginPath(); g.ellipse(0, -110, 26, 64, 0, 0, TAU); g.fill(); }, TAU / 16);
    g.fillStyle = fg;
    radial(g, 8, () => { g.beginPath(); g.ellipse(0, -84, 30, 70, 0, 0, TAU); g.fill(); });
    dot(g, 40, ac);
  },
  shield: (g, fg, ac) => {
    g.fillStyle = fg;
    g.beginPath(); g.moveTo(0, -160); g.lineTo(130, -110); g.lineTo(118, 30); g.quadraticCurveTo(90, 120, 0, 165); g.quadraticCurveTo(-90, 120, -118, 30); g.lineTo(-130, -110); g.closePath(); g.fill();
    g.fillStyle = ac;
    g.beginPath(); g.moveTo(0, -112); g.lineTo(84, -78); g.lineTo(76, 22); g.quadraticCurveTo(58, 86, 0, 116); g.closePath(); g.fill();
  },
  eclipse: (g, fg, ac) => {
    dot(g, 150, fg);
    g.fillStyle = '#0b0c10'; g.beginPath(); g.arc(46, -30, 132, 0, TAU); g.fill();
    g.strokeStyle = ac; g.lineWidth = 6; g.beginPath(); g.arc(0, 0, 176, 0, TAU); g.stroke();
    radial(g, 12, () => { g.fillStyle = ac; poly(g, [[-5, -186], [5, -186], [0, -206]]); });
  },
  seraph: (g, fg, ac) => {
    radial(g, 6, (i) => {
      g.fillStyle = i % 2 ? ac : fg;
      g.beginPath(); g.moveTo(0, -24); g.quadraticCurveTo(70, -90, 18, -178); g.quadraticCurveTo(10, -100, -20, -60); g.closePath(); g.fill();
    });
    dot(g, 32, fg);
  },
  orbit: (g, fg, ac) => {
    g.strokeStyle = fg; g.lineWidth = 14;
    for (const r of [0.2, -0.9]) { g.save(); g.rotate(r); g.beginPath(); g.ellipse(0, 0, 170, 62, 0, 0, TAU); g.stroke(); g.restore(); }
    dot(g, 46, ac);
    g.save(); g.rotate(0.2); g.translate(150, -30); dot(g, 20, ac); g.restore();
  },
  wave: (g, fg, ac) => {
    g.lineCap = 'round';
    [[-70, fg, 22], [0, ac, 16], [70, fg, 22]].forEach(([y, c, w]) => {
      g.strokeStyle = c as string; g.lineWidth = w as number; g.beginPath();
      for (let x = -160; x <= 160; x += 4) { const yy = (y as number) + Math.sin(x / 34) * 26; x === -160 ? g.moveTo(x, yy) : g.lineTo(x, yy); }
      g.stroke();
    });
  },
  scythe: (g, fg, ac) => {
    g.fillStyle = fg;
    g.beginPath(); g.arc(0, 0, 160, -2.9, 0.4); g.arc(-30, 22, 118, 0.5, -2.7, true); g.closePath(); g.fill();
    g.fillStyle = ac; g.save(); g.rotate(0.6); g.fillRect(-9, -40, 18, 200); g.restore();
    dot(g, 22, ac);
  },
  chevron: (g, fg, ac) => {
    for (let k = 0; k < 3; k++) {
      g.fillStyle = k === 1 ? ac : fg;
      const y = -90 + k * 70;
      poly(g, [[-140, y + 40], [0, y - 40], [140, y + 40], [140, y + 82], [0, y + 2], [-140, y + 82]]);
    }
  },
  sun: (g, fg, ac) => {
    radial(g, 16, (i) => { g.fillStyle = i % 2 ? ac : fg; poly(g, [[-16, -70], [16, -70], [0, i % 2 ? -150 : -190]]); });
    dot(g, 70, fg); dot(g, 44, ac); dot(g, 22, fg);
  },
  vortex: (g, fg, ac) => {
    radial(g, 4, (i) => {
      g.fillStyle = i % 2 ? ac : fg;
      g.beginPath(); g.moveTo(0, -20); g.quadraticCurveTo(120, -40, 60, -170); g.quadraticCurveTo(70, -80, -10, -40); g.closePath(); g.fill();
    });
    dot(g, 26, fg);
  },
  strike: (g, fg, ac) => {
    g.fillStyle = fg; poly(g, [[-150, 80], [110, -150], [150, -120], [-110, 120]]);
    g.fillStyle = ac; poly(g, [[-90, 130], [140, -70], [150, -40], [-60, 150]]);
  },
};

export const EMBLEM_IDS = Object.keys(MARKS);

function lum(hex: string) {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

const cache = new Map<string, THREE.Texture>();

/** Emblem texture for a decal; unknown decals use the procedural generator. */
export function emblemTexture(decal: string, primary: string, secondary: string): THREE.Texture {
  const draw = MARKS[decal];
  if (!draw) return emblemTex(decal, primary, secondary);
  const k = `${decal}:${primary}:${secondary}`;
  const hit = cache.get(k);
  if (hit) return hit;
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  // dark enamel field with a machined bezel ring in the accent colour
  const grad = g.createRadialGradient(S / 2, S / 2 - 40, 20, S / 2, S / 2, S / 2);
  grad.addColorStop(0, '#1b1f27'); grad.addColorStop(1, '#07080b');
  g.fillStyle = grad; g.fillRect(0, 0, S, S);
  g.translate(S / 2, S / 2);
  // very dark primaries (e.g. obsidian) let the secondary carry the mark
  const darkP = lum(primary) < 0.06;
  const fg = darkP ? secondary : primary;
  const ac = darkP ? '#E8ECF2' : secondary === primary ? '#F5F7FA' : secondary;
  g.strokeStyle = ac; g.globalAlpha = 0.85; g.lineWidth = 8;
  g.beginPath(); g.arc(0, 0, 236, 0, TAU); g.stroke();
  g.globalAlpha = 0.25; g.lineWidth = 2;
  g.beginPath(); g.arc(0, 0, 220, 0, TAU); g.stroke();
  g.globalAlpha = 1;
  // contrast halo so the mark reads even when fg ≈ field
  g.save(); g.shadowColor = 'rgba(0,0,0,0.9)'; g.shadowBlur = 14;
  draw(g, fg, ac);
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set(k, t);
  return t;
}
