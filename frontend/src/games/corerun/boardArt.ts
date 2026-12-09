/**
 * Core Run board art (canvas 2D, no three.js). A port of the approved prototype's board drawing: Sun Temple ivory and
 * gold, Star Spiral night sky with arc bridges, Neon Circuit PCB with chips, Jade Garden sand, lily pond and wooden
 * bridges, Honey Hive hex cells and wax walls. Geometry always comes from coreRunBoard (engine), never re-derived.
 * The 3D stage paints this once into the dais texture; pawns, flag, path and effects live in 3D on top.
 */
import type { CoreRunArena, CoreRunBoard, CoreRunNode } from '@vortrix/sim';

const TAU = Math.PI * 2;
export type BoardShape = 'square' | 'circle' | 'hex';
/** dais outline per arena, in board units (half extent / radius / hex apothem) */
export const ARENA_BASE: Record<CoreRunArena, { shape: BoardShape; B: number }> = {
  temple: { shape: 'square', B: 0.8 },
  spiral: { shape: 'circle', B: 0.86 },
  circuit: { shape: 'square', B: 0.82 },
  garden: { shape: 'circle', B: 0.86 },
  hive: { shape: 'hex', B: 0.83 },
};
/** corner radius of the square boards (board units) */
export const SQUARE_CORNER = 0.07;

export const EMBLEM_PATHS: Record<string, string> = {
  bolt: 'M0.18,-1 L-0.62,0.14 L-0.06,0.14 L-0.22,1 L0.62,-0.2 L0.06,-0.2 Z',
  star: starPath(),
  crown: 'M-0.92,0.62 L-0.92,-0.5 L-0.46,0.02 L0,-0.78 L0.46,0.02 L0.92,-0.5 L0.92,0.62 Z',
  leaf: 'M0.05,-0.98 C0.82,-0.5 0.78,0.5 0.02,0.98 C-0.74,0.5 -0.78,-0.48 0.05,-0.98 Z',
};
function starPath() {
  let d = '';
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5, r = k % 2 ? 0.42 : 1;
    d += `${k ? 'L' : 'M'}${(Math.cos(a) * r).toFixed(3)},${(Math.sin(a) * r + 0.08).toFixed(3)} `;
  }
  return d + 'Z';
}
const P2D = new Map<string, Path2D>();
export function drawEmblem(ctx: CanvasRenderingContext2D, kind: string, x: number, y: number, r: number, fill: string) {
  const d = EMBLEM_PATHS[kind] ?? EMBLEM_PATHS.bolt;
  let p = P2D.get(d);
  if (!p) { p = new Path2D(d); P2D.set(d, p); }
  ctx.save(); ctx.translate(x, y); ctx.scale(r, r); ctx.fillStyle = fill; ctx.fill(p); ctx.restore();
}

export const tint = (hex: string, a: number) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const SPC: Record<string, [string, string]> = { boost: ['#f0c75a', '#a87d1e'], trap: ['#2d241d', '#ff7a66'], portal: ['#6b5bd6', '#3d3196'], swap: ['#16a394', '#0b6b60'] };
export const SPECIAL_COLORS = SPC;

export interface BoardSeat { color: string; name: string; emblem: string }

export const DISPLAY_FONT = '"Big Shoulders Display", "Inter", system-ui, sans-serif';

/** paints the whole static board into a size x size canvas; board space -1..1 maps to the full canvas */
export function drawBoard(ctx: CanvasRenderingContext2D, size: number, board: CoreRunBoard, seats: BoardSeat[]) {
  const S = size / 2, u = S / 350, arena = board.arena, nodes = board.nodes;
  const px = (x: number, y: number): [number, number] => [S + x * S, S + y * S];
  const { shape, B } = ARENA_BASE[arena];
  const rr = (x: number, y: number, w: number, h: number, r: number) => { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); };
  const hexPath = (x: number, y: number, r: number, flat: boolean) => { ctx.beginPath(); for (let k = 0; k < 6; k++) { const a = (flat ? 0 : Math.PI / 6) + (k * Math.PI) / 3; const xx = x + Math.cos(a) * r, yy = y + Math.sin(a) * r; if (k) ctx.lineTo(xx, yy); else ctx.moveTo(xx, yy); } ctx.closePath(); };
  const shapePath = (sh: BoardShape, h: number) => { if (sh === 'circle') { ctx.beginPath(); ctx.arc(S, S, h * S, 0, TAU); } else if (sh === 'hex') hexPath(S, S, (h / Math.cos(Math.PI / 6)) * S, true); else rr(S - h * S, S - h * S, 2 * h * S, 2 * h * S, S * SQUARE_CORNER); };
  const seatCol = (i: number) => seats[i]?.color ?? '#94A3B8';
  const lw = (v: number) => { ctx.lineWidth = v; };

  // the whole canvas gets the board's edge colour (mip maps near the dais rim stay clean)
  const edgeCol = { temple: '#e2d5bb', spiral: '#0a0d26', circuit: '#041719', garden: '#d8cfb3', hive: '#2c1e0a' }[arena];
  ctx.fillStyle = edgeCol; ctx.fillRect(0, 0, size, size);
  let g: CanvasGradient;
  // ---------------- board base
  if (arena === 'temple') {
    g = ctx.createRadialGradient(S, S * 0.85, S * 0.1, S, S, S * 1.1); g.addColorStop(0, '#fbf5e9'); g.addColorStop(1, '#e2d5bb');
    ctx.fillStyle = g; shapePath('square', 1.2); ctx.fill();
    // faint carved sun rays and a double gold border
    ctx.strokeStyle = 'rgba(185,150,80,0.10)'; lw(u * 1.2);
    for (let k = 0; k < 48; k++) { const a = (k / 48) * TAU; ctx.beginPath(); ctx.moveTo(S + Math.cos(a) * S * 0.6, S + Math.sin(a) * S * 0.6); ctx.lineTo(S + Math.cos(a) * S * 0.74, S + Math.sin(a) * S * 0.74); ctx.stroke(); }
    ctx.strokeStyle = '#c9a24a'; lw(S * 0.008); rr(S - 0.765 * S, S - 0.765 * S, 1.53 * S, 1.53 * S, S * 0.05); ctx.stroke();
    ctx.strokeStyle = 'rgba(201,162,74,0.45)'; lw(S * 0.003); rr(S - 0.745 * S, S - 0.745 * S, 1.49 * S, 1.49 * S, S * 0.04); ctx.stroke();
  }
  if (arena === 'spiral') {
    g = ctx.createRadialGradient(S, S, 0, S, S, B * S); g.addColorStop(0, '#2a2f7a'); g.addColorStop(0.45, '#161a48'); g.addColorStop(1, '#0a0d26');
    ctx.fillStyle = g; shapePath('circle', 1.4); ctx.fill();
    const neb = ctx.createRadialGradient(S * 0.7, S * 0.75, 0, S * 0.7, S * 0.75, S * 0.6); neb.addColorStop(0, 'rgba(168,85,247,.18)'); neb.addColorStop(1, 'rgba(168,85,247,0)'); ctx.fillStyle = neb; shapePath('circle', B); ctx.fill();
    const neb2 = ctx.createRadialGradient(S * 1.3, S * 1.25, 0, S * 1.3, S * 1.25, S * 0.6); neb2.addColorStop(0, 'rgba(20,184,196,.14)'); neb2.addColorStop(1, 'rgba(20,184,196,0)'); ctx.fillStyle = neb2; shapePath('circle', B); ctx.fill();
    let sd = 7;
    const rnd = () => { sd = (sd * 16807) % 2147483647; return sd / 2147483647; };
    for (let i = 0; i < 420; i++) { const a = rnd() * TAU, r = Math.sqrt(rnd()) * B * 0.98, s = rnd(); ctx.fillStyle = `rgba(230,236,255,${0.18 + 0.55 * rnd()})`; ctx.fillRect(S + Math.cos(a) * r * S, S + Math.sin(a) * r * S, u * (0.8 + s * 1.2), u * (0.8 + s * 1.2)); }
    ctx.strokeStyle = 'rgba(143,179,255,.5)'; lw(S * 0.006); shapePath('circle', B - 0.015); ctx.stroke();
  }
  if (arena === 'circuit') {
    g = ctx.createRadialGradient(S, S, 0, S, S, S * 1.1); g.addColorStop(0, '#0b3338'); g.addColorStop(1, '#041719');
    ctx.fillStyle = g; shapePath('square', 1.2); ctx.fill();
    ctx.strokeStyle = 'rgba(34,211,238,.06)'; lw(u);
    for (let k = -18; k <= 18; k++) { const v = S + k * 0.0465 * S; ctx.beginPath(); ctx.moveTo(v, S - B * S); ctx.lineTo(v, S + B * S); ctx.stroke(); ctx.beginPath(); ctx.moveTo(S - B * S, v); ctx.lineTo(S + B * S, v); ctx.stroke(); }
    ctx.strokeStyle = '#c08a3e'; lw(S * 0.006); rr(S - (B - 0.03) * S, S - (B - 0.03) * S, 2 * (B - 0.03) * S, 2 * (B - 0.03) * S, S * 0.05); ctx.stroke();
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const [x, y] = px(a * (B - 0.03), b * (B - 0.03)); ctx.fillStyle = '#02090a'; ctx.beginPath(); ctx.arc(x, y, S * 0.018, 0, TAU); ctx.fill(); ctx.strokeStyle = '#c08a3e'; lw(2 * u); ctx.stroke(); }
  }
  if (arena === 'garden') {
    g = ctx.createRadialGradient(S * 0.9, S * 0.85, S * 0.1, S, S, B * S); g.addColorStop(0, '#f1ebd8'); g.addColorStop(1, '#d8cfb3');
    ctx.fillStyle = g; shapePath('circle', 1.4); ctx.fill();
    ctx.strokeStyle = 'rgba(150,128,88,.22)'; lw(u);
    for (let r = 0.38; r < B - 0.01; r += 0.018) { ctx.beginPath(); ctx.arc(S, S, r * S, 0, TAU); ctx.stroke(); }
    ctx.beginPath(); ctx.arc(S, S, 0.365 * S, 0, TAU); ctx.arc(S, S, 0.105 * S, 0, TAU, true);
    const wg = ctx.createRadialGradient(S, S, 0.1 * S, S, S, 0.37 * S); wg.addColorStop(0, '#2f8a7e'); wg.addColorStop(1, '#1d5f5a'); ctx.fillStyle = wg; ctx.fill();
    ctx.strokeStyle = 'rgba(220,245,235,.25)'; lw(u);
    for (let k = 0; k < 10; k++) { const a = (k / 10) * TAU, r = (0.15 + (k % 4) * 0.05) * S; ctx.beginPath(); ctx.arc(S, S, r, a, a + 0.5); ctx.stroke(); }
    ctx.strokeStyle = '#8e9a86'; lw(S * 0.012); ctx.beginPath(); ctx.arc(S, S, 0.368 * S, 0, TAU); ctx.stroke();
    ctx.strokeStyle = '#5e7a62'; lw(S * 0.008); shapePath('circle', B - 0.012); ctx.stroke();
  }
  if (arena === 'hive') {
    g = ctx.createRadialGradient(S, S, 0, S, S, B * S * 1.1); g.addColorStop(0, '#5a3e14'); g.addColorStop(1, '#2c1e0a');
    ctx.fillStyle = g; shapePath('hex', 1.2); ctx.fill();
    ctx.strokeStyle = '#f2b632'; lw(S * 0.008); shapePath('hex', B - 0.02); ctx.stroke();
  }
  // ---------------- territory tints
  const NP = board.players;
  board.houses.forEach((h, i) => {
    const hn = nodes[h], a = Math.atan2(hn.y, hn.x), w = (TAU / Math.max(NP, 4)) * 0.42;
    ctx.beginPath(); ctx.moveTo(S, S); ctx.arc(S, S, S * 0.76, a - w, a + w); ctx.closePath();
    const tg = ctx.createRadialGradient(S, S, S * 0.3, S, S, S * 0.76); tg.addColorStop(0, tint(seatCol(i), 0)); tg.addColorStop(1, tint(seatCol(i), arena === 'temple' ? 0.15 : 0.2));
    ctx.fillStyle = tg; ctx.fill();
  });
  // ---------------- edges
  if (arena !== 'hive') {
    ctx.lineCap = 'round';
    const passes: [string, number][] = arena === 'temple' ? [['#b9a685', 0.018], ['#e8dcc4', 0.008]]
      : arena === 'circuit' ? [['rgba(34,211,238,.12)', 0.026], ['#0f5b66', 0.012], ['rgba(110,235,250,.85)', 0.0035]]
      : arena === 'garden' ? [['rgba(140,120,80,.35)', 0.012], ['rgba(255,250,235,.6)', 0.004]]
      : [['rgba(143,179,255,.18)', 0.022], ['rgba(160,190,255,.75)', 0.005]];
    for (const [col, wd] of passes) {
      ctx.strokeStyle = col; lw(S * wd);
      for (const n of nodes) for (const m of n.adj) {
        if (m < n.id) continue;
        const o = nodes[m];
        const [x1, y1] = px(n.x, n.y), [x2, y2] = px(o.x, o.y);
        ctx.beginPath();
        if (arena === 'spiral' && n.ring && o.ring && Math.abs(n.ring - o.ring) < 0.001) {
          const a1 = Math.atan2(n.y, n.x), a2 = Math.atan2(o.y, o.x);
          let da = a2 - a1; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
          ctx.arc(S, S, n.ring * S, a1, a1 + da, da < 0);
        } else { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
        ctx.stroke();
      }
    }
  }
  if (arena === 'garden') for (const nd of nodes) {
    if (!nd.bridge) continue;
    for (const m of nd.adj) {
      const o = nodes[m];
      if (!o.bridge || m < nd.id) continue;
      const [x1, y1] = px(nd.x, nd.y), [x2, y2] = px(o.x, o.y);
      ctx.strokeStyle = '#7a4f2c'; lw(S * 0.022); ctx.lineCap = 'butt'; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,220,170,.35)'; lw(u);
      const Ln = Math.hypot(x2 - x1, y2 - y1), kk = Math.floor(Ln / (S * 0.014));
      for (let i = 1; i < kk; i++) { const f = i / kk, x = x1 + (x2 - x1) * f, y = y1 + (y2 - y1) * f, nx = (-(y2 - y1) / Ln) * S * 0.011, ny = ((x2 - x1) / Ln) * S * 0.011; ctx.beginPath(); ctx.moveTo(x - nx, y - ny); ctx.lineTo(x + nx, y + ny); ctx.stroke(); }
      ctx.lineCap = 'round';
    }
  }
  if (arena === 'circuit') for (const [rx, ry] of board.rocks) {
    const [x, y] = px(rx, ry), h = S * 0.04;
    ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(x - h + 2 * u, y - h + 3 * u, 2 * h, 2 * h);
    ctx.fillStyle = '#0d1417'; rr(x - h, y - h, 2 * h, 2 * h, 3 * u); ctx.fill(); ctx.strokeStyle = '#1f6b74'; lw(u); ctx.stroke();
    ctx.fillStyle = '#9aa7ad'; for (let k = -1; k <= 1; k++) { ctx.fillRect(x + k * h * 0.5 - u, y - h - 3 * u, 2 * u, 3 * u); ctx.fillRect(x + k * h * 0.5 - u, y + h, 2 * u, 3 * u); }
    ctx.fillStyle = 'rgba(34,211,238,.35)'; ctx.beginPath(); ctx.arc(x - h * 0.55, y - h * 0.55, 1.5 * u, 0, TAU); ctx.fill();
  }
  if (arena === 'hive') for (const [rx, ry] of board.rocks) {
    const [x, y] = px(rx, ry), r = board.cellSize * 0.95 * S;
    hexPath(x + r * 0.06, y + r * 0.14, r, false); ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.fill();
    hexPath(x, y, r, false); const rg = ctx.createLinearGradient(x, y - r, x, y + r); rg.addColorStop(0, '#6b4c22'); rg.addColorStop(1, '#3a2810'); ctx.fillStyle = rg; ctx.fill();
    ctx.strokeStyle = 'rgba(255,210,140,.18)'; lw(u); ctx.stroke();
  }
  // ---------------- tiles
  for (const n of nodes) {
    if (n.type !== 'tile') continue;
    const [x, y] = px(n.x, n.y), r = n.r * S, spc = n.special ? SPC[n.special] : undefined;
    const tcol = n.tint !== undefined ? seatCol(n.tint) : undefined;
    if (arena === 'circuit') {
      const col = spc ? spc[0] : tcol, h = r * 1.05;
      if (col) { const gl = ctx.createRadialGradient(x, y, 0, x, y, r * 2.2); gl.addColorStop(0, tint(col, 0.4)); gl.addColorStop(1, tint(col, 0)); ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(x, y, r * 2.2, 0, TAU); ctx.fill(); }
      const pg2 = ctx.createLinearGradient(x - h, y - h, x + h, y + h); pg2.addColorStop(0, col || '#f0c27a'); pg2.addColorStop(1, col ? tint(col, 0.75) : '#9a6a2a'); ctx.fillStyle = pg2; rr(x - h, y - h, 2 * h, 2 * h, h * 0.35); ctx.fill();
      if (!spc) { ctx.fillStyle = '#041719'; ctx.beginPath(); ctx.arc(x, y, h * 0.38, 0, TAU); ctx.fill(); }
    } else if (arena === 'garden') {
      if (n.lily) {
        ctx.fillStyle = 'rgba(0,40,30,.25)'; ctx.beginPath(); ctx.arc(x + r * 0.08, y + r * 0.15, r * 1.05, 0, TAU); ctx.fill();
        const lc = spc ? spc[0] : '#4f9a5c'; ctx.fillStyle = lc; const a0 = Math.atan2(n.y, n.x) + Math.PI;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, r * 1.05, a0 + 0.35, a0 + TAU - 0.35); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.25)'; lw(u);
        for (let k = 0; k < 5; k++) { const a = a0 + 0.6 + k * 1.05; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * r * 0.85, y + Math.sin(a) * r * 0.85); ctx.stroke(); }
      } else {
        ctx.fillStyle = 'rgba(70,60,40,.3)'; ctx.beginPath(); ctx.ellipse(x + r * 0.1, y + r * 0.2, r * 1.08, r * 0.92, 0.3, 0, TAU); ctx.fill();
        const base2 = spc ? spc[0] : tcol ?? '#9ea697';
        const sg = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.1); sg.addColorStop(0, '#ffffff'); sg.addColorStop(0.3, base2); sg.addColorStop(1, spc ? spc[1] : tcol ? tint(base2, 0.8) : '#6c7566');
        ctx.fillStyle = sg; ctx.beginPath(); ctx.ellipse(x, y, r * 1.06, r * 0.9, 0.3, 0, TAU); ctx.fill();
      }
    } else if (arena === 'hive') {
      hexPath(x + r * 0.05, y + r * 0.12, r, false); ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fill();
      hexPath(x, y, r, false); const base = spc ? spc[0] : tcol ?? '#f2b632';
      const hg = ctx.createLinearGradient(x, y - r, x, y + r); hg.addColorStop(0, spc || tcol ? base : '#ffd76a'); hg.addColorStop(1, spc || tcol ? base : '#d9921a'); ctx.fillStyle = hg; ctx.fill();
      if (!spc) { hexPath(x, y, r * 0.62, false); ctx.fillStyle = tcol ? 'rgba(255,255,255,.35)' : 'rgba(255,240,200,.35)'; ctx.fill(); }
      ctx.strokeStyle = spc ? spc[1] : 'rgba(120,70,10,.6)'; lw(u); hexPath(x, y, r, false); ctx.stroke();
    } else if (arena === 'spiral') {
      const col = spc ? spc[0] : tcol ?? '#9fb8ff';
      const gl = ctx.createRadialGradient(x, y, 0, x, y, r * 2); gl.addColorStop(0, tint(col, 0.45)); gl.addColorStop(1, tint(col, 0)); ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(x, y, r * 2, 0, TAU); ctx.fill();
      const og = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r); og.addColorStop(0, '#ffffff'); og.addColorStop(0.4, spc ? spc[0] : tcol ? col : '#c8d6ff'); og.addColorStop(1, spc ? spc[1] : tcol ? col : '#5a6fc0');
      ctx.fillStyle = og; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(60,40,20,.28)'; ctx.beginPath(); ctx.arc(x + r * 0.08, y + r * 0.18, r, 0, TAU); ctx.fill();
      let fill = '#fdf9f0', stroke = '#bba783';
      if (tcol) { fill = tint(tcol, 0.32); stroke = tcol; }
      if (spc) { fill = spc[0]; stroke = spc[1]; }
      const tg = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r); tg.addColorStop(0, '#ffffff'); tg.addColorStop(0.35, fill); tg.addColorStop(1, fill);
      ctx.fillStyle = tcol && !spc ? fill : tg; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
      if (tcol && !spc) { ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.beginPath(); ctx.arc(x, y, r * 0.55, 0, TAU); ctx.fill(); }
      ctx.strokeStyle = stroke; lw(Math.max(u, S * 0.004)); ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
    }
    if (spc) drawIcon(ctx, n, x, y, r, S);
  }
  // ---------------- houses
  board.houses.forEach((h, i) => {
    const n = nodes[h], [x, y] = px(n.x, n.y), s = S * board.houseSize, seat = seats[i], col = seatCol(i);
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = S * 0.02; ctx.shadowOffsetY = S * 0.008; ctx.fillStyle = col;
    if (arena === 'hive') hexPath(x, y, s, false); else if (arena === 'spiral' || arena === 'garden') { ctx.beginPath(); ctx.arc(x, y, s, 0, TAU); } else rr(x - s, y - s, 2 * s, 2 * s, s * (arena === 'circuit' ? 0.18 : 0.3));
    ctx.fill(); ctx.restore();
    const hg = ctx.createLinearGradient(x, y - s, x, y + s); hg.addColorStop(0, 'rgba(255,255,255,.32)'); hg.addColorStop(1, 'rgba(0,0,0,.18)'); ctx.fillStyle = hg; ctx.fill();
    if (arena === 'spiral') { ctx.strokeStyle = tint(col, 0.6); lw(2 * u); ctx.beginPath(); ctx.ellipse(x, y, s * 1.45, s * 0.45, -0.4, 0, TAU); ctx.stroke(); }
    if (arena === 'garden') { ctx.strokeStyle = '#e9f5ec'; lw(2 * u); ctx.beginPath(); ctx.arc(x, y, s * 0.82, 0, TAU); ctx.stroke(); }
    drawEmblem(ctx, seat?.emblem ?? 'bolt', x, y - s * 0.2, s * 0.38, 'rgba(255,255,255,0.95)');
    if (seat?.name) {
      const label = seat.name.toUpperCase();
      let fs = s * 0.42;
      ctx.font = `800 ${fs}px ${DISPLAY_FONT}`;
      const maxW = s * 1.75, w = ctx.measureText(label).width;
      if (w > maxW) { fs *= maxW / w; ctx.font = `800 ${fs}px ${DISPLAY_FONT}`; }
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillText(label, x + u, y + s * 0.5 + u);
      ctx.fillStyle = '#fff'; ctx.fillText(label, x, y + s * 0.5);
    }
  });
  // ---------------- flag core (the flag itself is a 3D object on top)
  {
    const x = S, y = S, r = nodes[board.core].r * S, acc = arena === 'spiral' ? '#8fb3ff' : arena === 'circuit' ? '#22d3ee' : arena === 'garden' ? '#3cc391' : '#e9b949';
    const cg = ctx.createRadialGradient(x, y, 0, x, y, r * 2.8); cg.addColorStop(0, tint(acc, 0.45)); cg.addColorStop(1, tint(acc, 0)); ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(x, y, r * 2.8, 0, TAU); ctx.fill();
    if (arena === 'circuit') {
      const h = r * 1.05; ctx.fillStyle = '#9aa7ad';
      for (let k = -2; k <= 2; k++) for (const sg of [-1, 1]) { ctx.fillRect(x + k * h * 0.38 - 1.5 * u, y + sg * h - (sg < 0 ? 5 * u : 0), 3 * u, 5 * u); ctx.fillRect(x + sg * h - (sg < 0 ? 5 * u : 0), y + k * h * 0.38 - 1.5 * u, 5 * u, 3 * u); }
      ctx.fillStyle = '#0d1417'; rr(x - h, y - h, 2 * h, 2 * h, 4 * u); ctx.fill(); ctx.strokeStyle = '#22d3ee'; lw(2 * u); ctx.shadowColor = '#22d3ee'; ctx.shadowBlur = 14 * u; ctx.stroke(); ctx.shadowBlur = 0;
      const cg2 = ctx.createLinearGradient(x - h * 0.6, y - h * 0.6, x + h * 0.6, y + h * 0.6); cg2.addColorStop(0, '#f6d48b'); cg2.addColorStop(1, '#b07a26'); ctx.fillStyle = cg2; rr(x - h * 0.55, y - h * 0.55, 1.1 * h, 1.1 * h, 3 * u); ctx.fill();
    } else if (arena === 'garden') {
      for (let ring = 0; ring < 2; ring++) {
        const pr2 = r * (ring ? 0.72 : 1.15), cnt = ring ? 6 : 8;
        for (let k = 0; k < cnt; k++) {
          const a = (k / cnt) * TAU + (ring ? 0.3 : 0);
          ctx.save(); ctx.translate(x, y); ctx.rotate(a);
          const pg3 = ctx.createLinearGradient(0, 0, pr2, 0); pg3.addColorStop(0, ring ? '#ffd3df' : '#f6a5bd'); pg3.addColorStop(1, ring ? '#ff9fbd' : '#e0708f');
          ctx.fillStyle = pg3; ctx.beginPath(); ctx.ellipse(pr2 * 0.55, 0, pr2 * 0.55, pr2 * 0.24, 0, 0, TAU); ctx.fill(); ctx.restore();
        }
      }
      ctx.fillStyle = '#f5c84c'; ctx.beginPath(); ctx.arc(x, y, r * 0.3, 0, TAU); ctx.fill();
    } else if (arena === 'spiral') {
      ctx.strokeStyle = 'rgba(255,240,200,.5)'; lw(1.5 * u);
      for (let k = 0; k < 12; k++) { const a = (k / 12) * TAU; ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r * 1.05, y + Math.sin(a) * r * 1.05); ctx.lineTo(x + Math.cos(a) * r * (1.5 + 0.2 * Math.sin(k * 1.7)), y + Math.sin(a) * r * (1.5 + 0.2 * Math.sin(k * 1.7))); ctx.stroke(); }
      const sg = ctx.createRadialGradient(x - r * 0.2, y - r * 0.25, 0, x, y, r); sg.addColorStop(0, '#ffffff'); sg.addColorStop(0.4, '#ffe7a3'); sg.addColorStop(1, '#f59e0b'); ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    } else {
      ctx.save(); ctx.shadowColor = 'rgba(40,25,5,.5)'; ctx.shadowBlur = S * 0.02; ctx.shadowOffsetY = S * 0.008;
      const mg = ctx.createRadialGradient(x - r * 0.3, y - r * 0.4, r * 0.1, x, y, r); mg.addColorStop(0, '#fff1c4'); mg.addColorStop(0.5, '#e9b949'); mg.addColorStop(1, '#a87a1c'); ctx.fillStyle = mg;
      if (arena === 'hive') hexPath(x, y, r * 1.05, false); else { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); }
      ctx.fill(); ctx.restore();
      ctx.strokeStyle = 'rgba(90,60,10,.5)'; lw(1.2 * u); ctx.beginPath();
      for (let k = 0; k <= 16; k++) { const a = (k / 16) * TAU - Math.PI / 2, r2 = k % 2 ? r * 0.42 : r * 0.8; const xx = x + Math.cos(a) * r2, yy = y + Math.sin(a) * r2; if (k) ctx.lineTo(xx, yy); else ctx.moveTo(xx, yy); }
      ctx.stroke();
    }
  }
}

function drawIcon(ctx: CanvasRenderingContext2D, n: CoreRunNode, x: number, y: number, r: number, S: number) {
  ctx.lineWidth = Math.max(1.1, S * 0.0045) * 1.3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (n.special === 'boost') { ctx.strokeStyle = '#5a3d05'; const s = r * 0.34; ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan2(-n.y, -n.x)); for (const o of [-0.28, 0.28]) { ctx.beginPath(); ctx.moveTo(o * r - s * 0.5, -s); ctx.lineTo(o * r + s * 0.5, 0); ctx.lineTo(o * r - s * 0.5, s); ctx.stroke(); } ctx.restore(); }
  if (n.special === 'trap') { ctx.strokeStyle = '#ff7a66'; const s = r * 0.38; ctx.beginPath(); ctx.moveTo(x - s, y - s); ctx.lineTo(x + s, y + s); ctx.moveTo(x + s, y - s); ctx.lineTo(x - s, y + s); ctx.stroke(); }
  if (n.special === 'portal') { ctx.strokeStyle = '#fff'; ctx.beginPath(); for (let k = 0; k < 40; k++) { const a = (k / 40) * TAU * 2, r2 = r * 0.12 + (k / 40) * r * 0.55; const xx = x + Math.cos(a) * r2, yy = y + Math.sin(a) * r2; if (k) ctx.lineTo(xx, yy); else ctx.moveTo(xx, yy); } ctx.stroke(); }
  if (n.special === 'swap') { ctx.strokeStyle = '#fff'; const s = r * 0.4; ctx.beginPath(); ctx.moveTo(x - s, y - s * 0.35); ctx.lineTo(x + s, y - s * 0.35); ctx.lineTo(x + s * 0.55, y - s * 0.8); ctx.moveTo(x + s, y + s * 0.35); ctx.lineTo(x - s, y + s * 0.35); ctx.lineTo(x - s * 0.55, y + s * 0.8); ctx.stroke(); }
}
