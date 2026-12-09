/** Lightweight 2D kart preview for the loadout editor (SVG, no three.js). Original Turbo Drift kart silhouette. */
const SHAPE: Record<string, { body: string; pod: string; wing: string }> = {
  volt: { body: 'M30 58 L66 44 L150 40 L214 48 L236 58 L214 68 L150 76 L66 72 Z', pod: 'M92 36 L150 34 L162 44 L92 46 Z M92 70 L162 72 L150 82 L92 80 Z', wing: 'M210 30 L232 30 L236 86 L214 86 Z' },
  razor: { body: 'M20 58 L70 46 L160 42 L220 50 L240 58 L220 66 L160 74 L70 70 Z', pod: 'M100 38 L160 36 L170 44 L100 46 Z M100 70 L170 72 L160 80 L100 78 Z', wing: 'M218 34 L236 34 L240 82 L222 82 Z' },
  flux: { body: 'M36 58 L64 42 L146 38 L206 46 L232 58 L206 70 L146 78 L64 74 Z', pod: 'M86 32 L146 30 L160 42 L86 44 Z M86 72 L160 74 L146 86 L86 84 Z', wing: 'M204 26 L230 26 L234 90 L208 90 Z' },
  surge: { body: 'M34 58 L64 42 L150 38 L210 46 L234 58 L210 70 L150 78 L64 74 Z', pod: 'M88 34 L156 32 L168 44 L88 46 Z M88 70 L168 72 L156 84 L88 82 Z', wing: 'M206 28 L232 28 L236 88 L210 88 Z' },
};

export function KartPreview({ chassis, c1, c2, livery, number }: { chassis: string; c1: string; c2: string; livery: string; number: number }) {
  const s = SHAPE[chassis] ?? SHAPE.volt;
  const id = `kp-${chassis}-${c1.slice(1)}-${c2.slice(1)}-${livery}`;
  return (
    <div className="rounded-[4px] border border-line bg-[#07080d] p-4">
      <svg viewBox="0 0 260 116" className="w-full" role="img" aria-label={`Kart preview, ${chassis}`}>
        <defs>
          <linearGradient id={`${id}-g`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={c1} /><stop offset="1" stopColor={c1} stopOpacity="0.75" /></linearGradient>
          <filter id={`${id}-glow`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="5" /></filter>
          <clipPath id={`${id}-clip`}><path d={s.body} /></clipPath>
        </defs>
        <ellipse cx="132" cy="60" rx="112" ry="30" fill={c1} opacity="0.35" filter={`url(#${id}-glow)`} />
        {[[70, 30], [70, 86], [196, 30], [196, 86]].map(([x, y], i) => <rect key={i} x={x - 13} y={y - 7} width="26" height="14" rx="4" fill="#111318" stroke="#2a2e36" />)}
        <path d={s.pod} fill={c2} opacity="0.9" />
        <path d={s.body} fill={`url(#${id}-g)`} stroke="#05060a" strokeWidth="1.5" />
        <g clipPath={`url(#${id}-clip)`}>
          {livery === 'split' && <rect x="0" y="58" width="260" height="30" fill={c2} opacity="0.9" />}
          {livery === 'chevron' && [0, 1, 2].map((k) => <path key={k} d={`M${60 + k * 34} 40 L${82 + k * 34} 58 L${60 + k * 34} 76 L${70 + k * 34} 76 L${92 + k * 34} 58 L${70 + k * 34} 40 Z`} fill={c2} />)}
          {livery === 'pulse' && <path d="M20 58 L80 58 L92 46 L104 70 L116 50 L126 58 L240 58" stroke={c2} strokeWidth="5" fill="none" />}
          {livery === 'circuit' && <path d="M40 50 H100 L110 44 H170 M50 66 H120 L130 72 H200 M100 50 V66" stroke={c2} strokeWidth="2.5" fill="none" />}
        </g>
        <path d={s.wing} fill={c2} stroke="#05060a" />
        <ellipse cx="132" cy="58" rx="18" ry="11" fill="#0b1018" stroke={c2} strokeWidth="1.5" />
        <circle cx="132" cy="58" r="5" fill="#9ff3ff" filter={`url(#${id}-glow)`} />
        <circle cx="132" cy="58" r="3.5" fill="#e9fdff" />
        <text x="52" y="63" fontSize="15" fontWeight="800" fill={c2} fontFamily="Bahnschrift, Arial, sans-serif" textAnchor="middle" transform="rotate(90 52 58)">{String(number).padStart(2, '0')}</text>
      </svg>
      <div className="mt-2 flex justify-between text-[11px] uppercase tracking-[0.18em] text-muted"><span>{chassis}</span><span>#{number}</span></div>
    </div>
  );
}

export default KartPreview;
