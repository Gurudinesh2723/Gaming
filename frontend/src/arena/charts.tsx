/** Hand-built SVG charts and stat bars (no chart library). */
import { useId, useState } from 'react';
import clsx from 'clsx';
import type { TopStats } from '@vortrix/sim';

export interface Series { key: string; label: string; color: string; values: { x: number; y: number }[] }

/** Single-metric line chart with hover crosshair. Values assumed 0..1 unless `domain` given. */
export function LineChart({ series, height = 180, domain, xLabel = 'Episode', format = (v: number) => `${Math.round(v * 100)}%`, title }: {
  series: Series[]; height?: number; domain?: [number, number]; xLabel?: string; format?: (v: number) => string; title: string;
}) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const W = 560, H = height, P = { l: 40, r: 12, t: 12, b: 26 };
  const all = series.flatMap((s) => s.values);
  const xs = all.map((p) => p.x);
  const xMin = xs.length ? Math.min(...xs) : 0, xMax = xs.length ? Math.max(...xs) : 1;
  let [yMin, yMax] = domain ?? [0, 1];
  if (!domain && all.length) {
    const ys = all.map((p) => p.y);
    yMin = Math.min(0, ...ys); yMax = Math.max(1, ...ys);
  }
  if (yMax === yMin) yMax = yMin + 1;
  const sx = (x: number) => P.l + ((x - xMin) / Math.max(1e-9, xMax - xMin)) * (W - P.l - P.r);
  const sy = (y: number) => P.t + (1 - (y - yMin) / (yMax - yMin)) * (H - P.t - P.b);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => yMin + f * (yMax - yMin));
  const primary = series[0]?.values ?? [];
  const hp = hover != null ? primary[hover] : null;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!primary.length) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    let best = 0, bd = Infinity;
    primary.forEach((p, i) => { const d = Math.abs(sx(p.x) - x); if (d < bd) { bd = d; best = i; } });
    setHover(best);
  };

  return (
    <figure className="m-0">
      <figcaption className="flex items-baseline justify-between mb-2">
        <span className="eyebrow !text-[10px]">{title}</span>
        <span className="font-num text-[20px] font-semibold text-premium tabular-nums">
          {hp ? format(hp.y) : primary.length ? format(primary[primary.length - 1].y) : 'N/A'}
          {hp && <span className="text-muted text-[13px] ml-2">{xLabel.toLowerCase()} {hp.x}</span>}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block touch-none" role="img"
        aria-label={`${title} over ${xLabel.toLowerCase()}s${primary.length ? `, latest ${format(primary[primary.length - 1].y)}` : ', no data yet'}`}
        onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <defs>
          {series.map((s) => (
            <linearGradient key={s.key} id={`${id}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity="0.22" />
              <stop offset="100%" stopColor={s.color} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={P.l} x2={W - P.r} y1={sy(t)} y2={sy(t)} stroke="rgb(var(--px-text-2-rgb) / 0.08)" />
            <text x={P.l - 6} y={sy(t) + 3} textAnchor="end" fontSize="10" fill="var(--px-muted)" fontFamily="Barlow Condensed">{format(t)}</text>
          </g>
        ))}
        <text x={P.l} y={H - 6} fontSize="10" fill="var(--px-muted)" fontFamily="Barlow Condensed">{xMin}</text>
        <text x={W - P.r} y={H - 6} textAnchor="end" fontSize="10" fill="var(--px-muted)" fontFamily="Barlow Condensed">{xMax}</text>
        {series.map((s) => {
          if (!s.values.length) return null;
          const d = s.values.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
          const area = `${d}L${sx(s.values[s.values.length - 1].x).toFixed(1)},${sy(yMin)}L${sx(s.values[0].x).toFixed(1)},${sy(yMin)}Z`;
          return (
            <g key={s.key}>
              {s === series[0] && <path d={area} fill={`url(#${id}-${s.key})`} />}
              <path d={d} fill="none" stroke={s.color} strokeWidth={s === series[0] ? 2 : 1.25} strokeDasharray={s === series[0] ? undefined : '4 3'} strokeLinejoin="round" />
            </g>
          );
        })}
        {hp && (
          <g>
            <line x1={sx(hp.x)} x2={sx(hp.x)} y1={P.t} y2={H - P.b} stroke="rgb(var(--px-text-rgb) / 0.3)" />
            <circle cx={sx(hp.x)} cy={sy(hp.y)} r="3.5" fill="var(--px-text)" stroke={series[0].color} strokeWidth="2" />
          </g>
        )}
        {!primary.length && <text x={W / 2} y={H / 2} textAnchor="middle" fontSize="12" fill="var(--px-muted)">Waiting for first episodes…</text>}
      </svg>
    </figure>
  );
}

export const STAT_KEYS: { key: keyof TopStats; label: string; help: string }[] = [
  { key: 'attack', label: 'Attack', help: 'Impulse delivered on contact' },
  { key: 'defense', label: 'Defense', help: 'Knockback absorbed when hit' },
  { key: 'stamina', label: 'Stamina', help: 'How slowly spin decays' },
  { key: 'speed', label: 'Speed', help: 'Acceleration and top speed' },
  { key: 'stability', label: 'Stability', help: 'Resistance to wobble and tilt' },
  { key: 'burstResist', label: 'Burst resist', help: 'Resistance to burst KOs (3 pts)' },
];

/** Horizontal stat bars with optional delta vs a previous stat set. */
export function StatBars({ stats, prev, compact }: { stats: TopStats; prev?: TopStats | null; compact?: boolean }) {
  return (
    <dl className={clsx('grid gap-x-6', compact ? 'gap-y-2' : 'gap-y-3', 'grid-cols-1 sm:grid-cols-2')}>
      {STAT_KEYS.map(({ key, label, help }) => {
        const v = stats[key];
        const d = prev ? v - prev[key] : 0;
        const show = prev && Math.abs(d) >= 0.005;
        return (
          <div key={key} title={help}>
            <div className="flex items-baseline justify-between">
              <dt className="text-[12px] text-titanium">{label}</dt>
              <dd className="font-num text-[16px] font-semibold tabular-nums text-premium">
                {Math.round(v * 100)}
                {show && <span className={clsx('ml-1.5 text-[12px]', d > 0 ? 'text-emerald-300' : 'text-molten')}>{d > 0 ? '+' : '−'}{Math.round(Math.abs(d) * 100)}</span>}
              </dd>
            </div>
            <div className="relative h-[3px] bg-carbon mt-1 overflow-hidden" aria-hidden>
              <div className="absolute inset-y-0 left-0 bg-electric transition-[width] duration-300" style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%` }} />
              {show && d < 0 && <div className="absolute inset-y-0 bg-molten/70" style={{ left: `${v * 100}%`, width: `${-d * 100}%` }} />}
              {show && d > 0 && <div className="absolute inset-y-0 bg-emerald-300" style={{ left: `${(v - d) * 100}%`, width: `${d * 100}%` }} />}
            </div>
          </div>
        );
      })}
      {!compact && (
        <div className="flex items-baseline justify-between sm:col-span-2 border-t border-line pt-2 mt-1">
          <dt className="text-[12px] text-titanium">Mass</dt>
          <dd className="font-num text-[16px] font-semibold tabular-nums text-premium">
            {stats.mass.toFixed(2)}
            {prev && Math.abs(stats.mass - prev.mass) >= 0.005 && <span className={clsx('ml-1.5 text-[12px]', stats.mass > prev.mass ? 'text-emerald-300' : 'text-molten')}>{stats.mass > prev.mass ? '+' : '−'}{Math.abs(stats.mass - prev.mass).toFixed(2)}</span>}
          </dd>
        </div>
      )}
    </dl>
  );
}

/** Hexagonal radar of the 6 normalised stats. */
export function StatRadar({ stats, prev, size = 220 }: { stats: TopStats; prev?: TopStats | null; size?: number }) {
  const c = size / 2, R = size / 2 - 28;
  const pt = (i: number, v: number) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / STAT_KEYS.length;
    return [c + Math.cos(a) * R * v, c + Math.sin(a) * R * v];
  };
  const poly = (s: TopStats) => STAT_KEYS.map((k, i) => pt(i, Math.max(0.02, Math.min(1, s[k.key]))).join(',')).join(' ');
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="w-full max-w-[260px] h-auto" role="img"
      aria-label={`Stat radar: ${STAT_KEYS.map((k) => `${k.label} ${Math.round(stats[k.key] * 100)}`).join(', ')}`}>
      {[0.25, 0.5, 0.75, 1].map((f) => (
        <polygon key={f} points={STAT_KEYS.map((_, i) => pt(i, f).join(',')).join(' ')} fill="none" stroke="rgb(var(--px-text-2-rgb) / 0.1)" />
      ))}
      {STAT_KEYS.map((k, i) => {
        const [x, y] = pt(i, 1); const [lx, ly] = pt(i, 1.2);
        return (
          <g key={k.key}>
            <line x1={c} y1={c} x2={x} y2={y} stroke="rgb(var(--px-text-2-rgb) / 0.08)" />
            <text x={lx} y={ly + 3} textAnchor="middle" fontSize="9" letterSpacing="1" fill="var(--px-muted)" fontFamily="Inter" style={{ textTransform: 'uppercase' }}>{k.label.split(' ')[0]}</text>
          </g>
        );
      })}
      {prev && <polygon points={poly(prev)} fill="none" stroke="rgb(var(--px-text-2-rgb) / 0.45)" strokeDasharray="3 3" />}
      <polygon points={poly(stats)} fill="rgb(var(--px-acc-2-rgb) / 0.18)" stroke="var(--px-acc-2)" strokeWidth="1.5" style={{ transition: 'all .3s' }} />
    </svg>
  );
}
