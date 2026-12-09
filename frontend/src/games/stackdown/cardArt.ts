/**
 * Stackdown card art: every face and back is painted ONCE into a single canvas atlas (built in small slices so no
 * long task), then three.js textures index into it with offset/repeat (all clones share one GPU upload).
 * Original design: dark card body, coloured frame, a faceted diamond emblem with a bold geometric numeral.
 */
export const SD_HEX = ['#2478FF', '#FF632D', '#19C37D', '#E8B931'] as const; // blue, orange, green, gold
const SD_DEEP = ['#0B2A66', '#6B1E05', '#06452A', '#5C430A'];
const VALUES = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'skip', 'reverse', 'draw2'] as const;
export const BACK_STYLES = ['obsidian', 'circuit', 'chevron', 'halo'] as const;
export type BackStyle = (typeof BACK_STYLES)[number];

export const COLS = 10;
export const ROWS = 6;
export const CW = 192;
export const CH = 288;
export const FACE_WILD = 52;
export const FACE_WILD4 = 53;
export const FACE_BACK0 = 54;

/** atlas cell for a card index of the canonical 108 deck (see packages/sim stackdown/cards.ts). */
export function faceOfIndex(index: number): number {
  if (index < 0) return FACE_BACK0;
  if (index >= 100) return index >= 104 ? FACE_WILD4 : FACE_WILD;
  const c = Math.floor(index / 25), k = index % 25;
  // per colour: 0, then 1..9 ×2, then skip×2, reverse×2, draw2×2
  const v = k === 0 ? 0 : k <= 18 ? Math.ceil(k / 2) : 10 + Math.floor((k - 19) / 2);
  return c * 13 + v;
}
export const backFace = (style: string | undefined) => FACE_BACK0 + Math.max(0, BACK_STYLES.indexOf((style ?? 'obsidian') as BackStyle));

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

const FONT = (px: number) => `900 ${px}px "Arial Black", "Inter", Arial, sans-serif`;

/** small vector icons, centred at (0,0), unit size s */
function icon(g: CanvasRenderingContext2D, kind: string, s: number, color = '#ffffff') {
  g.save();
  g.strokeStyle = color; g.fillStyle = color; g.lineCap = 'round'; g.lineJoin = 'round';
  if (kind === 'skip') {
    // a chevron stopped by a wall
    g.lineWidth = s * 0.16;
    g.beginPath(); g.moveTo(-s * 0.55, -s * 0.42); g.lineTo(-s * 0.1, 0); g.lineTo(-s * 0.55, s * 0.42); g.stroke();
    g.beginPath(); g.moveTo(-s * 0.05, -s * 0.42); g.lineTo(s * 0.32, 0); g.lineTo(-s * 0.05, s * 0.42); g.stroke();
    g.fillRect(s * 0.45, -s * 0.55, s * 0.16, s * 1.1);
  } else if (kind === 'reverse') {
    g.lineWidth = s * 0.15;
    for (const k of [0, 1]) {
      g.save(); g.rotate(k * Math.PI);
      g.beginPath(); g.arc(0, 0, s * 0.46, Math.PI * 1.08, Math.PI * 1.85); g.stroke();
      const a = Math.PI * 1.85, x = Math.cos(a) * s * 0.46, y = Math.sin(a) * s * 0.46;
      g.beginPath(); g.moveTo(x + s * 0.2, y - s * 0.08); g.lineTo(x - s * 0.05, y - s * 0.22); g.lineTo(x - s * 0.02, y + s * 0.12); g.closePath(); g.fill();
      g.restore();
    }
  } else if (kind === 'draw2') {
    g.lineWidth = s * 0.08;
    for (const [dx, dy] of [[-0.18, -0.16], [0.14, 0.12]]) {
      rr(g, dx * s - s * 0.24, dy * s - s * 0.34, s * 0.48, s * 0.68, s * 0.08);
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fill(); g.stroke();
    }
  } else if (kind === 'wheel' || kind === 'wheel4') {
    const R = s * 0.6, r = s * 0.3;
    for (let q = 0; q < 4; q++) {
      g.beginPath();
      g.arc(0, 0, R, -Math.PI / 2 + q * Math.PI / 2 + 0.06, q * Math.PI / 2 - 0.06);
      g.arc(0, 0, r, q * Math.PI / 2 - 0.06, -Math.PI / 2 + q * Math.PI / 2 + 0.06, true);
      g.closePath(); g.fillStyle = SD_HEX[q]; g.fill();
    }
    g.lineWidth = s * 0.04; g.strokeStyle = 'rgba(255,255,255,0.8)';
    g.beginPath(); g.arc(0, 0, R + s * 0.05, 0, Math.PI * 2); g.stroke();
  }
  g.restore();
}

function paintFace(g: CanvasRenderingContext2D, face: number) {
  const w = CW, h = CH, m = 5;
  const wild = face === FACE_WILD || face === FACE_WILD4;
  const ci = wild ? -1 : Math.floor(face / 13);
  const v = wild ? (face === FACE_WILD ? 'wild' : 'wild4') : VALUES[face % 13];
  const col = ci >= 0 ? SD_HEX[ci] : '#F5F7FA';
  // body
  rr(g, m, m, w - 2 * m, h - 2 * m, 20);
  const bg = g.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#171B24'); bg.addColorStop(1, '#07090D');
  g.fillStyle = bg; g.fill();
  g.save(); g.clip();
  // diagonal pinstripes
  g.globalAlpha = 0.08; g.strokeStyle = ci >= 0 ? col : '#ffffff'; g.lineWidth = 2;
  for (let x = -h; x < w; x += 14) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + h, 0); g.stroke(); }
  g.globalAlpha = 1;
  g.restore();
  // frame
  if (wild) {
    const fg = g.createLinearGradient(0, 0, w, h);
    SD_HEX.forEach((c, i) => fg.addColorStop(i / 3, c));
    g.strokeStyle = fg;
  } else g.strokeStyle = col;
  g.lineWidth = 9;
  rr(g, m + 8, m + 8, w - 2 * m - 16, h - 2 * m - 16, 14); g.stroke();
  // emblem: faceted diamond
  const cx = w / 2, cy = h / 2, R = 74;
  if (!wild) {
    g.save(); g.translate(cx, cy);
    const eg = g.createLinearGradient(-R, -R, R, R);
    eg.addColorStop(0, col); eg.addColorStop(1, SD_DEEP[ci]);
    g.beginPath(); g.moveTo(0, -R * 1.18); g.lineTo(R, 0); g.lineTo(0, R * 1.18); g.lineTo(-R, 0); g.closePath();
    g.fillStyle = eg; g.fill();
    // facets
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.beginPath(); g.moveTo(0, -R * 1.18); g.lineTo(R, 0); g.lineTo(0, 0); g.closePath(); g.fill();
    g.fillStyle = 'rgba(0,0,0,0.18)';
    g.beginPath(); g.moveTo(0, R * 1.18); g.lineTo(-R, 0); g.lineTo(0, 0); g.closePath(); g.fill();
    g.restore();
  } else {
    g.save(); g.translate(cx, cy);
    g.beginPath(); g.arc(0, 0, R * 0.98, 0, Math.PI * 2); g.fillStyle = '#05070A'; g.fill();
    g.restore();
  }
  // centre mark
  g.save(); g.translate(cx, cy);
  g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 8; g.shadowOffsetY = 3;
  if (/^\d$/.test(v)) {
    g.fillStyle = '#FFFFFF'; g.font = FONT(96); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(v, 0, 6);
    if (v === '6' || v === '9') g.fillRect(-22, 52, 44, 7);
  } else if (v === 'skip' || v === 'reverse' || v === 'draw2') {
    icon(g, v, 92);
    if (v === 'draw2') { g.fillStyle = '#fff'; g.font = FONT(40); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('+2', 0, 4); }
  } else {
    icon(g, 'wheel', 120);
    if (v === 'wild4') { g.fillStyle = '#fff'; g.font = FONT(44); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('+4', 0, 3); }
  }
  g.restore();
  // corner indices
  const corner = (x: number, y: number, rot: number) => {
    g.save(); g.translate(x, y); g.rotate(rot);
    g.fillStyle = ci >= 0 ? col : '#fff';
    if (/^\d$/.test(v)) { g.font = FONT(30); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(v, 0, 2); }
    else if (v === 'draw2') { g.font = FONT(24); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('+2', 0, 2); }
    else if (v === 'wild4') { icon(g, 'wheel', 28); }
    else if (v === 'wild') icon(g, 'wheel', 28);
    else icon(g, v, 26, col);
    g.restore();
  };
  corner(34, 38, 0);
  corner(w - 34, h - 38, Math.PI);
}

function paintBack(g: CanvasRenderingContext2D, style: BackStyle) {
  const w = CW, h = CH, m = 5;
  rr(g, m, m, w - 2 * m, h - 2 * m, 20);
  const bg = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, h * 0.7);
  bg.addColorStop(0, '#3A404C'); bg.addColorStop(1, '#0C0E13');
  g.fillStyle = bg; g.fill();
  g.save(); g.clip();
  g.strokeStyle = 'rgba(235,240,250,0.55)'; g.fillStyle = 'rgba(235,240,250,0.55)';
  if (style === 'obsidian') {
    g.lineWidth = 2;
    for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2; g.beginPath(); g.moveTo(w / 2, h / 2); g.lineTo(w / 2 + Math.cos(a) * h, h / 2 + Math.sin(a) * h); g.globalAlpha = 0.15 + (i % 3) * 0.08; g.stroke(); }
    g.globalAlpha = 1;
  } else if (style === 'circuit') {
    g.lineWidth = 3; g.globalAlpha = 0.5;
    for (let y = 22; y < h; y += 26) { g.beginPath(); g.moveTo(10, y); g.lineTo(60 + ((y * 7) % 50), y); g.lineTo(80 + ((y * 7) % 50), y + 13); g.lineTo(w - 10, y + 13); g.stroke(); g.beginPath(); g.arc(60 + ((y * 7) % 50), y, 4, 0, Math.PI * 2); g.fill(); }
    g.globalAlpha = 1;
  } else if (style === 'chevron') {
    g.lineWidth = 6; g.globalAlpha = 0.4;
    for (let y = -20; y < h + 20; y += 28) { g.beginPath(); g.moveTo(0, y + 20); g.lineTo(w / 2, y); g.lineTo(w, y + 20); g.stroke(); }
    g.globalAlpha = 1;
  } else {
    g.lineWidth = 3;
    for (let r = 18; r < h; r += 18) { g.globalAlpha = 0.5 - r / (h * 2.2); g.beginPath(); g.arc(w / 2, h / 2, r, 0, Math.PI * 2); g.stroke(); }
    g.globalAlpha = 1;
  }
  g.restore();
  // border + monogram (stacked chevrons)
  g.lineWidth = 6; g.strokeStyle = '#E9EEF6';
  rr(g, m + 9, m + 9, w - 2 * m - 18, h - 2 * m - 18, 14); g.stroke();
  g.save(); g.translate(w / 2, h / 2);
  g.beginPath(); g.moveTo(0, -56); g.lineTo(46, 0); g.lineTo(0, 56); g.lineTo(-46, 0); g.closePath();
  g.fillStyle = '#0A0C11'; g.fill(); g.lineWidth = 4; g.stroke();
  g.lineWidth = 7; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#FFFFFF';
  for (const dy of [-16, 0, 16]) { g.beginPath(); g.moveTo(-20, dy + 9); g.lineTo(0, dy - 6); g.lineTo(20, dy + 9); g.stroke(); }
  g.restore();
}

let atlas: HTMLCanvasElement | null = null;
let building: Promise<HTMLCanvasElement> | null = null;

/** Build (once) the 10×6 atlas in idle slices: 6 rows, one per macrotask (each slice ≈ 5–15 ms). */
export function buildAtlas(): Promise<HTMLCanvasElement> {
  if (atlas) return Promise.resolve(atlas);
  if (building) return building;
  building = (async () => {
    const c = document.createElement('canvas');
    c.width = COLS * CW; c.height = ROWS * CH;
    const g = c.getContext('2d')!;
    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < COLS; col++) {
        const cell = row * COLS + col;
        if (cell > FACE_BACK0 + BACK_STYLES.length - 1) continue;
        g.save(); g.translate(col * CW, row * CH);
        if (cell >= FACE_BACK0) paintBack(g, BACK_STYLES[cell - FACE_BACK0]); else paintFace(g, cell);
        g.restore();
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    atlas = c;
    return c;
  })();
  return building;
}

/** Atlas UV rect for a cell (three.js texture offset/repeat; flipY = true). */
export function cellUV(cell: number): { ox: number; oy: number; rx: number; ry: number } {
  const col = cell % COLS, row = Math.floor(cell / COLS);
  return { rx: 1 / COLS, ry: 1 / ROWS, ox: col / COLS, oy: 1 - (row + 1) / ROWS };
}

/** Data URL of a single cell (for 2D HUD / loadout previews). */
const urlCache = new Map<number, string>();
export function cellDataUrl(cell: number): string | null {
  if (!atlas) return null;
  let u = urlCache.get(cell);
  if (!u) {
    const c = document.createElement('canvas');
    c.width = CW; c.height = CH;
    c.getContext('2d')!.drawImage(atlas, (cell % COLS) * CW, Math.floor(cell / COLS) * CH, CW, CH, 0, 0, CW, CH);
    u = c.toDataURL('image/png');
    urlCache.set(cell, u);
  }
  return u;
}
