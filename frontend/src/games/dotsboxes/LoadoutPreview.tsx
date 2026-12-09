/** Lightweight (no three.js) preview of a Dots and Boxes loadout: a 3 x 3 neon grid with the glyph in claimed boxes. */
export const DOTS_GLYPH_OPTIONS = [
  { id: 'core', label: 'Core', d: 'A glowing energy core fills each box' },
  { id: 'hex', label: 'Hex', d: 'A hexagon crest' },
  { id: 'star', label: 'Star', d: 'A four point star' },
  { id: 'ring', label: 'Ring', d: 'A double ring' },
];

export function glyphPath(g: string, cx: number, cy: number, r: number) {
  if (g === 'hex') {
    const p = Array.from({ length: 6 }, (_, i) => { const a = Math.PI / 6 + (i * Math.PI) / 3; return (cx + Math.cos(a) * r) + ',' + (cy + Math.sin(a) * r); });
    return <polygon points={p.join(' ')} />;
  }
  if (g === 'star') {
    const k = r * 0.28;
    const pts = [[cx, cy - r], [cx + k, cy - k], [cx + r, cy], [cx + k, cy + k], [cx, cy + r], [cx - k, cy + k], [cx - r, cy], [cx - k, cy - k]];
    return <polygon points={pts.map((q) => q.join(',')).join(' ')} />;
  }
  if (g === 'ring') return <><circle cx={cx} cy={cy} r={r} fill="none" strokeWidth={2.4} /><circle cx={cx} cy={cy} r={r * 0.45} fill="none" strokeWidth={2.4} /></>;
  return <circle cx={cx} cy={cy} r={r * 0.75} />;
}

export function DotsGridPreview({ glyph, accent }: { glyph: string; accent: string }) {
  const S = 40, O = 20;
  const owned = [[0, 0], [1, 0], [1, 1]];
  return (
    <div className="border border-line bg-[var(--px-ink)] p-5">
      <div className="eyebrow mb-3">Grid preview</div>
      <svg viewBox="0 0 160 160" className="w-full max-w-[260px]" aria-label={glyph + ' glyph'}>
        {owned.map(([r, c]) => (
          <g key={'b' + r + c}>
            <rect x={O + c * S + 3} y={O + r * S + 3} width={S - 6} height={S - 6} fill={accent} fillOpacity={0.18} />
            <g fill={accent} stroke={accent} style={{ filter: 'drop-shadow(0 0 5px ' + accent + ')' }}>{glyphPath(glyph, O + c * S + S / 2, O + r * S + S / 2, 10)}</g>
          </g>
        ))}
        {Array.from({ length: 4 }, (_, i) => <line key={'h' + i} x1={O} x2={O + 3 * S} y1={O + i * S} y2={O + i * S} stroke={i < 3 ? accent : '#2a3140'} strokeWidth={3} strokeLinecap="round" opacity={i < 3 ? 0.95 : 0.6} />)}
        {Array.from({ length: 4 }, (_, i) => <line key={'v' + i} y1={O} y2={O + 3 * S} x1={O + i * S} x2={O + i * S} stroke={i < 2 ? accent : '#2a3140'} strokeWidth={3} strokeLinecap="round" opacity={i < 2 ? 0.95 : 0.6} />)}
        {Array.from({ length: 16 }, (_, k) => <circle key={k} cx={O + (k % 4) * S} cy={O + Math.floor(k / 4) * S} r={4} fill="#F5F7FA" />)}
      </svg>
    </div>
  );
}
