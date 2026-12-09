/** Lightweight (no three.js) preview of a Core Run loadout: the glossy pawn on a Sun Temple tile next to its house emblem. */
import { EMBLEM_PATHS } from './boardArt';

export const CORERUN_EMBLEM_OPTIONS = [
  { id: 'bolt', label: 'Bolt', d: 'A lightning bolt on your house' },
  { id: 'star', label: 'Star', d: 'A five point star' },
  { id: 'crown', label: 'Crown', d: 'A three point crown' },
  { id: 'leaf', label: 'Leaf', d: 'A single jade leaf' },
];

export function CoreRunEmblemIcon({ emblem, color = 'currentColor', size = 16 }: { emblem: string; color?: string; size?: number }) {
  return (
    <svg viewBox="-1.1 -1.1 2.2 2.2" width={size} height={size} aria-hidden="true">
      <path d={EMBLEM_PATHS[emblem] ?? EMBLEM_PATHS.bolt} fill={color} />
    </svg>
  );
}

export function CoreRunPawnPreview({ emblem, accent, initial = 'A' }: { emblem: string; accent: string; initial?: string }) {
  const id = 'crp' + accent.replace('#', '');
  return (
    <div className="border border-line bg-[#0e0c0b] p-5">
      <div className="eyebrow mb-3">Pawn preview</div>
      <svg viewBox="0 0 200 150" className="w-full max-w-[300px]" aria-label={`${emblem} emblem pawn`}>
        <defs>
          <radialGradient id={id + 'b'} cx="50%" cy="45%" r="60%"><stop offset="0" stopColor="#fbf5e9" /><stop offset="1" stopColor="#e2d5bb" /></radialGradient>
          <radialGradient id={id + 'h'} cx="35%" cy="30%" r="70%"><stop offset="0" stopColor="#ffffff" /><stop offset="0.28" stopColor={accent} /><stop offset="1" stopColor={accent} /></radialGradient>
          <linearGradient id={id + 's'} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="rgba(255,255,255,0.32)" /><stop offset="1" stopColor="rgba(0,0,0,0.18)" /></linearGradient>
        </defs>
        <rect x="6" y="6" width="188" height="138" rx="12" fill={`url(#${id}b)`} stroke="#c9a24a" strokeWidth="2" />
        <line x1="40" y1="96" x2="150" y2="96" stroke="#b9a685" strokeWidth="7" strokeLinecap="round" />
        <line x1="40" y1="96" x2="150" y2="96" stroke="#e8dcc4" strokeWidth="3" strokeLinecap="round" />
        {/* house */}
        <rect x="18" y="66" width="56" height="56" rx="14" fill={accent} />
        <rect x="18" y="66" width="56" height="56" rx="14" fill={`url(#${id}s)`} />
        <g transform="translate(46 90) scale(15)"><path d={EMBLEM_PATHS[emblem] ?? EMBLEM_PATHS.bolt} fill="#fff" /></g>
        {/* tile + pawn */}
        <circle cx="142" cy="98" r="18" fill={accent} fillOpacity="0.32" stroke={accent} strokeWidth="2" />
        <ellipse cx="146" cy="108" rx="20" ry="8" fill="rgba(10,6,2,0.35)" />
        <ellipse cx="142" cy="100" rx="20" ry="10" fill={accent} />
        <path d="M128 99 Q134 80 136 70 L148 70 Q150 80 156 99 Z" fill={accent} />
        <circle cx="142" cy="60" r="18" fill={`url(#${id}h)`} stroke="rgba(255,255,255,0.8)" strokeWidth="1" />
        <text x="142" y="61" textAnchor="middle" dominantBaseline="middle" fill="#fff" fontWeight="900" fontSize="18" fontFamily="'Big Shoulders Display', Inter, sans-serif">{initial.slice(0, 1).toUpperCase()}</text>
      </svg>
    </div>
  );
}
