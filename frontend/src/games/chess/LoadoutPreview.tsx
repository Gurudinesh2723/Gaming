/** Lightweight (no three.js) preview of a chess loadout for the dashboard: piece silhouettes in the set finish. */
const FINISH: Record<string, { light: string; dark: string; label: string }> = {
  nova: { light: '#EEF3FA', dark: '#1B2230', label: 'Nova: pearl and graphite with glowing seams' },
  monolith: { light: '#D9DCE2', dark: '#0C0E13', label: 'Monolith: brushed stone, sharp facets' },
  prism: { light: '#E8F7FF', dark: '#2A1C46', label: 'Prism: glass bodies with a light core' },
  forge: { light: '#F2D7A6', dark: '#3A1E12', label: 'Forge: hammered brass and dark bronze' },
};
export const CHESS_STYLE_OPTIONS = Object.entries(FINISH).map(([id, f]) => ({ id, label: id[0].toUpperCase() + id.slice(1), d: f.label.split(': ')[1] }));

const KING = 'M18 14h4v5h5v4h-5v5h6l3 32H12l3-32h6v-5h-5v-4h5z';
const QUEEN = 'M10 22l5 6 5-10 5 10 5-10 5 10 5-6-4 38H14z';
const KNIGHT = 'M14 60h28l-3-20c4-6 3-14-4-20l-12-4-3 6 4 2-9 12 3 4 8-4-6 10z';
const PAWN = 'M22 22a6 6 0 1 1 12 0 6 6 0 0 1-3 5l5 33H20l5-33a6 6 0 0 1-3-5z';

export function ChessSetPreview({ style, accent }: { style: string; accent: string }) {
  const f = FINISH[style] ?? FINISH.nova;
  const piece = (x: number, fill: string, d: string) => (
    <path d={d} transform={'translate(' + x + ' 0)'} fill={fill} stroke={accent} strokeWidth={1.2} style={{ filter: 'drop-shadow(0 0 6px ' + accent + '88)' }} />
  );
  return (
    <div className="border border-line bg-[#07090e] p-5">
      <div className="eyebrow mb-3">Set preview</div>
      <svg viewBox="0 0 220 80" className="w-full" aria-label={style + ' chess set'}>
        <defs><linearGradient id="chfloor" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={accent} stopOpacity="0.18" /><stop offset="1" stopColor={accent} stopOpacity="0" /></linearGradient></defs>
        <rect x="0" y="62" width="220" height="18" fill="url(#chfloor)" />
        {piece(0, f.light, KING)}{piece(52, f.light, QUEEN)}{piece(110, f.dark, KNIGHT)}{piece(160, f.dark, PAWN)}
      </svg>
      <div className="mt-3 text-[12px] text-muted">{f.label}</div>
    </div>
  );
}
