/** Console charts: one measure per chart, recessive grid, crosshair + tooltip on hover, keyboard reachable. */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';

function useWidth<T extends HTMLElement>(min = 240) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(800);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(min, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [min]);
  return [ref, w] as const;
}

/** "Nice" axis ticks (1, 2, 2.5, 5 × 10^n). */
function ticks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/** Monotone cubic path through points (no overshoot, so a zero day never dips below the axis). */
function smooth(pts: [number, number][]): string {
  if (pts.length < 2) return '';
  const n = pts.length, d: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0] || 1));
  m.push(d[0]);
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  let p = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const dx = (pts[i + 1][0] - pts[i][0]) / 3;
    p += ` C${pts[i][0] + dx},${pts[i][1] + m[i] * dx} ${pts[i + 1][0] - dx},${pts[i + 1][1] - m[i + 1] * dx} ${pts[i + 1][0]},${pts[i + 1][1]}`;
  }
  return p;
}

const asDate = (d: string) => new Date(d.length === 10 ? `${d}T00:00:00Z` : d);
const fmtDay = (d: string, long = false) => asDate(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(long ? { weekday: 'short' } : {}), timeZone: 'UTC' });
/** Axis and tooltip labels for a bucket start: hours for hourly buckets, day and hour for 6 hour buckets, the day otherwise. */
export function bucketLabel(d: string, unit: 'hour' | '6h' | 'day' = 'day', long = false) {
  const t = asDate(d);
  if (unit === 'hour') return t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (unit === '6h') return long ? `${fmtDay(d, true)}, ${t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : fmtDay(d);
  return fmtDay(d, long);
}

export function AreaChart({ data, color = 'var(--px-acc-2)', format = (n) => n.toLocaleString('en-US'), height = 300, label, unit = 'day', axisFormat }: {
  data: { day: string; value: number }[]; color?: string; format?: (n: number) => string; height?: number; label: string; unit?: 'hour' | '6h' | 'day'; axisFormat?: (n: number) => string;
}) {
  const id = useId().replace(/:/g, '');
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 48, padR = 12, padT = 14, padB = 26;
  const values = data.map((d) => d.value);
  const yt = useMemo(() => ticks(Math.min(0, ...values), Math.max(1, ...values)), [values.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const lo = yt[0], hi = yt[yt.length - 1];
  const x = (i: number) => padL + (data.length <= 1 ? 0 : (i / (data.length - 1)) * (w - padL - padR));
  const y = (v: number) => padT + ((hi - v) / (hi - lo || 1)) * (height - padT - padB);
  const pts = data.map((d, i) => [x(i), y(d.value)] as [number, number]);
  const line = smooth(pts);
  const base = y(Math.max(lo, 0));
  const area = pts.length > 1 ? `${line} L${pts[pts.length - 1][0]},${base} L${pts[0][0]},${base} Z` : '';
  const every = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor((w - padL) / 84))));
  const h = hover != null ? data[hover] : null;

  const pick = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || data.length < 2) return;
    const i = Math.round(((clientX - r.left - padL) / (w - padL - padR)) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); setHover((v) => Math.max(0, (v ?? data.length) - 1)); }
    if (e.key === 'ArrowRight') { e.preventDefault(); setHover((v) => Math.min(data.length - 1, (v ?? -1) + 1)); }
  };

  return (
    <div ref={ref} className="relative select-none outline-none focus-visible:ring-2 focus-visible:ring-electric/40 rounded-[10px]" tabIndex={0} onKeyDown={onKey}
      onPointerMove={(e) => pick(e.clientX)} onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)}
      role="img" aria-label={`${label}. ${data.map((d) => `${bucketLabel(d.day, unit)} ${format(d.value)}`).join(', ')}`}>
      <svg width={w} height={height} className="block overflow-visible">
        <defs>
          <linearGradient id={`g${id}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.32" />
            <stop offset="0.7" stopColor={color} stopOpacity="0.06" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
          <filter id={`s${id}`} x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="6" /></filter>
        </defs>
        {yt.map((t) => (
          <g key={t}>
            <line x1={padL} x2={w - padR} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)'} strokeDasharray={t === 0 ? undefined : '2 4'} />
            <text x={padL - 10} y={y(t)} dy="0.32em" textAnchor="end" fill="#7C8596" fontSize="10.5" style={{ fontVariantNumeric: 'tabular-nums' }}>{(axisFormat ?? format)(t)}</text>
          </g>
        ))}
        {data.map((d, i) => (i % every === 0 || i === data.length - 1) && (i === data.length - 1 || data.length - 1 - i >= every * 0.6) ? (
          <text key={d.day} x={x(i)} y={height - 8} textAnchor={i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'} fill="#7C8596" fontSize="10.5">{i === data.length - 1 ? 'Now' : bucketLabel(d.day, unit)}</text>
        ) : null)}
        {area && <path d={area} fill={`url(#g${id})`} />}
        {line && <path d={line} fill="none" stroke={color} strokeWidth="6" opacity="0.35" filter={`url(#s${id})`} />}
        {line && <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
        {h && hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={padT - 6} y2={height - padB} stroke="rgba(255,255,255,0.22)" />
            <circle cx={x(hover)} cy={y(h.value)} r="9" fill={color} opacity="0.18" />
            <circle cx={x(hover)} cy={y(h.value)} r="4.5" fill={color} stroke="#0B0F16" strokeWidth="2" />
          </g>
        )}
      </svg>
      {h && hover != null && (
        <div className="pointer-events-none absolute top-1 z-10 min-w-[132px] rounded-[10px] border border-white/10 bg-[#11161F]/95 px-3 py-2 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.9)] backdrop-blur"
          style={{ left: Math.min(Math.max(x(hover) - 66, padL), w - 150) }}>
          <div className="font-num text-[17px] font-semibold text-premium">{format(h.value)}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-[color:var(--adm-ink-2)]"><span className="h-0.5 w-3 rounded-full" style={{ background: color }} />{bucketLabel(h.day, unit, true)}</div>
        </div>
      )}
    </div>
  );
}

/** Radial gauge for a ratio (0 to 1). The label carries the meaning; the arc only shows proportion. */
export function Ring({ value, size = 132, stroke = 10, color = 'var(--px-acc-2)', children }: { value: number; size?: number; stroke?: number; color?: string; children?: React.ReactNode }) {
  const id = useId().replace(/:/g, '');
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <defs><linearGradient id={`r${id}`} x1="0" x2="1" y1="0" y2="1"><stop offset="0" stopColor={color} /><stop offset="1" stopColor={color} stopOpacity="0.55" /></linearGradient></defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={`url(#r${id})`} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${c * v} ${c}`}
          style={{ transition: 'stroke-dasharray .8s cubic-bezier(.16,1,.3,1)', filter: `drop-shadow(0 0 6px color-mix(in srgb, ${color} 40%, transparent))` }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

/** Donut with a 2px surface gap between segments; identity is carried by the legend beside it, never colour alone. */
export function Donut({ rows, size = 168, stroke = 18, center }: { rows: { key: string; value: number; hex: string }[]; size?: number; stroke?: number; center?: React.ReactNode }) {
  const [hover, setHover] = useState<string | null>(null);
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, gap = rows.length > 1 ? 2.5 : 0;
  let acc = 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth={stroke} />
        {rows.filter((x) => x.value > 0).map((x) => {
          const len = (x.value / total) * c;
          const el = (
            <circle key={x.key} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={x.hex} strokeWidth={hover === x.key ? stroke + 4 : stroke}
              strokeDasharray={`${Math.max(0, len - gap)} ${c}`} strokeDashoffset={-acc} opacity={hover && hover !== x.key ? 0.35 : 1}
              style={{ transition: 'stroke-width .2s, opacity .2s' }} onPointerEnter={() => setHover(x.key)} onPointerLeave={() => setHover(null)} />
          );
          acc += len;
          return el;
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">{center}</div>
    </div>
  );
}
