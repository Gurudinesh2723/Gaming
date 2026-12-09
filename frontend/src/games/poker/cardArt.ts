/**
 * Poker card atlas: 52 faces + 1 back painted once into a single canvas (original minimalist futuristic design).
 * Cell layout: 13 columns (rank 2..A) x 4 rows (suits s h d c) + one extra row whose first cell is the back.
 */
export const CW = 160, CH = 224, COLS = 13, ROWS = 5;
export const RANK_CH = '23456789TJQKA';
export const SUIT_CH = 'shdc';
const SUIT_GLYPH = ['♠', '♥', '♦', '♣'];
export const SUIT_HEX = ['#1d2433', '#e0384f', '#2f7bff', '#14a36b'];
const RANK_TXT = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const BACK_CELL = 52;

export const cardLabel = (c: number) => `${RANK_TXT[c % 13]}${SUIT_GLYPH[Math.floor(c / 13)]}`;
export const cardIdOf = (c: number) => RANK_CH[c % 13] + SUIT_CH[Math.floor(c / 13)];
export const suitColor = (c: number) => SUIT_HEX[Math.floor(c / 13)];
export const glyph = (c: number) => SUIT_GLYPH[Math.floor(c / 13)];
export const rankTxt = (c: number) => RANK_TXT[c % 13];

/** UV rect of a cell (flipY texture convention) */
export function cellUV(cell: number) {
  const col = cell % COLS, row = Math.floor(cell / COLS);
  return { ox: col / COLS, oy: 1 - (row + 1) / ROWS, rx: 1 / COLS, ry: 1 / ROWS };
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

let atlas: HTMLCanvasElement | null = null;
export function buildAtlas(): HTMLCanvasElement {
  if (atlas) return atlas;
  const c = document.createElement('canvas');
  c.width = CW * COLS; c.height = CH * ROWS;
  const g = c.getContext('2d')!;
  const font = '"Big Shoulders Display", "Arial Narrow", Arial, sans-serif';
  for (let s = 0; s < 4; s++) for (let r = 0; r < 13; r++) {
    const x = r * CW, y = s * CH;
    const col = SUIT_HEX[s];
    g.save();
    rr(g, x + 3, y + 3, CW - 6, CH - 6, 16); g.clip();
    const bg = g.createLinearGradient(x, y, x, y + CH);
    bg.addColorStop(0, '#fbfcfe'); bg.addColorStop(1, '#e6eaf1');
    g.fillStyle = bg; g.fillRect(x, y, CW, CH);
    // accent bar + faint circuit lines
    g.fillStyle = col; g.globalAlpha = 0.9; g.fillRect(x, y + CH - 16, CW, 16); g.globalAlpha = 0.07;
    g.strokeStyle = col; g.lineWidth = 2;
    for (let k = 0; k < 4; k++) { g.beginPath(); g.moveTo(x + 20 + k * 34, y + 40); g.lineTo(x + 20 + k * 34, y + 110 + k * 12); g.lineTo(x + 50 + k * 34, y + 140 + k * 12); g.stroke(); }
    g.globalAlpha = 1;
    // corner index
    g.fillStyle = col; g.textAlign = 'left'; g.textBaseline = 'top';
    g.font = `800 ${r === 8 ? 46 : 54}px ${font}`;
    g.fillText(RANK_TXT[r], x + 14, y + 10);
    g.font = `400 38px Arial, sans-serif`;
    g.fillText(SUIT_GLYPH[s], x + 16, y + 66);
    // big centre glyph
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `400 ${r >= 9 ? 70 : 92}px Arial, sans-serif`;
    g.fillText(SUIT_GLYPH[s], x + CW * 0.6, y + CH * 0.56);
    if (r >= 9) { g.font = `900 64px ${font}`; g.globalAlpha = 0.16; g.fillText(RANK_TXT[r], x + CW * 0.6, y + CH * 0.56); g.globalAlpha = 1; }
    g.restore();
    g.strokeStyle = 'rgba(20,26,36,0.25)'; g.lineWidth = 2; rr(g, x + 3, y + 3, CW - 6, CH - 6, 16); g.stroke();
  }
  // back
  {
    const x = 0, y = 4 * CH;
    g.save(); rr(g, x + 3, y + 3, CW - 6, CH - 6, 16); g.clip();
    const bg = g.createLinearGradient(x, y, x + CW, y + CH);
    bg.addColorStop(0, '#0b1220'); bg.addColorStop(1, '#152238');
    g.fillStyle = bg; g.fillRect(x, y, CW, CH);
    g.strokeStyle = 'rgba(217,173,89,0.55)'; g.lineWidth = 2;
    rr(g, x + 14, y + 14, CW - 28, CH - 28, 10); g.stroke();
    g.strokeStyle = 'rgba(127,212,255,0.18)'; g.lineWidth = 1.5;
    for (let k = -8; k < 14; k++) { g.beginPath(); g.moveTo(x + k * 18, y + 14); g.lineTo(x + k * 18 + 120, y + CH - 14); g.stroke(); }
    g.fillStyle = '#D9AD59'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `900 40px ${font}`; g.fillText('PX', x + CW / 2, y + CH / 2 - 8);
    g.font = `700 14px ${font}`; g.fillStyle = 'rgba(232,237,245,0.75)'; g.fillText('PROXPLAY', x + CW / 2, y + CH / 2 + 24);
    g.restore();
  }
  atlas = c;
  return c;
}
