/** Chaos Run loadout preview: a mid stride robot runner in the agent's livery (SVG, no three.js). */
export const CR_FRAME_OPTS = [
  { id: 'strider', label: 'Strider', d: 'Balanced runner frame.' },
  { id: 'bolt', label: 'Bolt', d: 'Light and quick: 4% faster, knocked back 15% further.' },
  { id: 'anvil', label: 'Anvil', d: 'Heavy chassis: 4% slower, knocked back 25% less, wins shoves.' },
  { id: 'spring', label: 'Spring', d: 'Long legs: jumps 12% higher and further, 2% slower.' },
];

export function RunnerPreview({ frame, c1, c2, number }: { frame: string; c1: string; c2: string; number: number }) {
  const heavy = frame === 'anvil', light = frame === 'bolt', leggy = frame === 'spring';
  const tw = heavy ? 46 : light ? 34 : 40;
  const leg = leggy ? 64 : 54;
  return (
    <div className="relative aspect-[4/5] w-full overflow-hidden border border-line bg-[radial-gradient(ellipse_at_50%_35%,#1c1430,var(--px-ink)_70%)]">
      <svg viewBox="0 0 200 250" className="absolute inset-0 size-full" aria-label={`Runner frame ${frame}`}>
        <defs>
          <linearGradient id="crg" x1="0" x2="1"><stop offset="0" stopColor={c1} stopOpacity="0.95" /><stop offset="1" stopColor={c1} stopOpacity="0.65" /></linearGradient>
        </defs>
        {/* floor glow */}
        <ellipse cx="100" cy="228" rx="54" ry="7" fill="#000" opacity="0.5" />
        <path d="M14 232 H186" stroke="#FF4FD8" strokeWidth="2" opacity="0.7" />
        {/* back leg */}
        <g transform={`translate(96 ${150 - (leg - 54)}) rotate(28)`}>
          <rect x="-7" y="0" width="14" height={leg / 2 + 4} rx="7" fill={c1} opacity="0.75" />
          <g transform={`translate(0 ${leg / 2}) rotate(-60)`}><rect x="-6" y="0" width="12" height={leg / 2 + 6} rx="6" fill={c2} opacity="0.8" /></g>
        </g>
        {/* back arm */}
        <g transform="translate(112 92) rotate(-38)"><rect x="-5" y="0" width="10" height="30" rx="5" fill={c2} opacity="0.7" /><g transform="translate(0 28) rotate(70)"><rect x="-5" y="0" width="10" height="26" rx="5" fill={c1} opacity="0.7" /></g></g>
        {/* torso + pack */}
        <g transform="rotate(14 100 120)">
          <rect x={100 - tw / 2 - 14} y="86" width="14" height="40" rx="4" fill={c1} />
          <rect x={100 - tw / 2} y="80" width={tw} height="70" rx="12" fill="url(#crg)" stroke="#0a0c12" strokeWidth="2" />
          <rect x={100 - tw / 2 + 6} y="92" width={tw - 12} height="4" rx="2" fill="#fff" opacity="0.35" />
          <text x="100" y="132" textAnchor="middle" fontSize="20" fontWeight="800" fontStyle="italic" fill={c2} opacity="0.9" fontFamily="Inter, system-ui">{String(number).padStart(2, '0')}</text>
          {/* head + visor */}
          <rect x="84" y="44" width="40" height="34" rx="10" fill="#1d222c" stroke="#0a0c12" strokeWidth="2" />
          <rect x="104" y="54" width="22" height="10" rx="5" fill={c1} />
          <rect x="104" y="54" width="22" height="10" rx="5" fill="#fff" opacity="0.35" />
        </g>
        {/* front leg */}
        <g transform={`translate(102 ${150 - (leg - 54)}) rotate(-34)`}>
          <rect x="-8" y="0" width="16" height={leg / 2 + 4} rx="8" fill={c1} />
          <g transform={`translate(0 ${leg / 2}) rotate(30)`}><rect x="-7" y="0" width="14" height={leg / 2 + 6} rx="7" fill={c2} /></g>
        </g>
        {/* front arm */}
        <g transform="translate(92 94) rotate(42)"><rect x="-6" y="0" width="12" height="30" rx="6" fill={c2} /><g transform="translate(0 28) rotate(-80)"><rect x="-6" y="0" width="12" height="26" rx="6" fill={c1} /></g></g>
      </svg>
      <div className="absolute left-3 bottom-3 text-[10px] font-bold uppercase tracking-[0.24em] text-[var(--px-text-2)]">{frame}</div>
    </div>
  );
}
