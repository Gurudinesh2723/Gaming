/** Money primitives for the Transactions command view: USD with IDLE in brackets, period deltas, the price chip and the flow chart. */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import clsx from 'clsx';

export type Period = 'day' | 'week' | 'month' | 'all';
export const PERIODS: { value: Period; label: string; prev: string }[] = [
  { value: 'day', label: '1 Day', prev: 'previous 24 hours' },
  { value: 'week', label: '1 Week', prev: 'previous 7 days' },
  { value: 'month', label: '1 Month', prev: 'previous 30 days' },
  { value: 'all', label: 'All time', prev: '' },
];

export interface Totals {
  gamesPlayed: number; agentsPlayed: number; paidIn: number; paidOut: number; revenue: number;
  deposits: number; depositCount: number; withdrawals: number; withdrawalCount: number; netWalletFlow: number; volume: number; txCount: number;
}
export interface GameSeg {
  game: string; name: string; gamesPlayed: number; agentsPlayed: number; agentsActiveNow: number; paidIn: number; paidOut: number; revenue: number; volume: number;
  previous: { gamesPlayed: number; paidIn: number; revenue: number; volume: number } | null;
}
export interface SeriesPoint { t: string; paidIn: number; paidOut: number; revenue: number; deposits: number; withdrawals: number; volume: number }
export interface Overview {
  period: Period; cluster: string | null; generatedAt: string;
  range: { from: string | null; to: string; previousFrom: string | null; previousTo: string | null };
  totals: { current: Totals; previous: Totals | null };
  live: { agentsActiveNow: number; agentsEverPlayed: number; activeWindowMinutes: number; liveMatches: number };
  games: GameSeg[];
  tournaments: { entries: number; paidIn: number; paidOut: number; volume: number; previous: { paidIn: number; volume: number } | null };
  wallet: {
    deposits: number; depositCount: number; withdrawals: number; withdrawalCount: number; net: number; volume: number;
    pendingDeposits: number; pendingWithdrawals: number; pendingWithdrawalAc: number; previous: { deposits: number; withdrawals: number; volume: number } | null;
  };
  series: { unit: 'hour' | '6h' | 'day' | 'week'; bucketMs: number; points: SeriesPoint[] };
  price: { usd: number | null; source: string | null; quotedAt: string | null };
}

const MINUS = '−';
export const fmtIdle = (n: number, sign = false) => `${n < 0 ? MINUS : sign && n > 0 ? '+' : ''}${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
export function fmtUsd(n: number, sign = false) {
  const a = Math.abs(n);
  const s = n < 0 ? MINUS : sign && n > 0 ? '+' : '';
  if (a === 0) return '$0';
  if (a < 0.01) return `${s}<$0.01`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(a >= 1e8 ? 0 : 2)}M`;
  if (a >= 1e4) return `${s}$${Math.round(a).toLocaleString('en-US')}`;
  return `${s}$${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export const fmtPrice = (p: number) => `$${p >= 1 ? p.toLocaleString('en-US', { maximumFractionDigits: 4 }) : p.toPrecision(4).replace(/0+$/, '').replace(/\.$/, '')}`;
/** Short value for chart axes: USD when a price exists, else IDLE. */
export const axisFmt = (price: number | null) => (n: number) => {
  const v = price ? n * price : n;
  const a = Math.abs(v);
  const body = a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}k` : price && a < 10 && a > 0 ? a.toFixed(2) : Math.round(a).toLocaleString('en-US');
  return `${v < 0 ? MINUS : ''}${price ? '$' : ''}${body}`;
};

/** USD headline with the IDLE amount in brackets; IDLE only when no price is available. */
export function Money({ idle, price, size = 'md', sign, className }: { idle: number; price: number | null; size?: 'sm' | 'md' | 'lg' | 'xl'; sign?: boolean; className?: string }) {
  const big = size === 'xl' ? 'text-[clamp(34px,3.4vw,56px)]' : size === 'lg' ? 'text-[clamp(24px,2vw,32px)]' : size === 'md' ? 'text-[clamp(19px,1.4vw,23px)]' : 'text-[15px]';
  return (
    <span className={clsx('flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5', className)}>
      <span className={clsx('font-num font-semibold leading-none tabular-nums text-premium', big)}>
        {price ? fmtUsd(idle * price, sign) : `${fmtIdle(idle, sign)} IDLE`}
      </span>
      {price != null && price > 0 && <span className={clsx('font-num tabular-nums text-muted', size === 'sm' ? 'text-[11.5px]' : 'text-[12.5px]')}>({fmtIdle(idle, sign)} IDLE)</span>}
    </span>
  );
}

/** Change against the previous period. Direction is shown by an arrow and words, never colour alone. */
export function Delta({ cur, prev, label, goodWhenDown, neutral }: { cur: number; prev: number | null | undefined; label?: string; goodWhenDown?: boolean; neutral?: boolean }) {
  if (prev == null) return null;
  let text: string, dir: 'up' | 'down' | 'flat';
  if (prev === 0 && cur === 0) { text = 'No change'; dir = 'flat'; }
  else if (prev === 0) { text = 'New'; dir = cur > 0 ? 'up' : 'down'; }
  else {
    const pct = ((cur - prev) / Math.abs(prev)) * 100;
    dir = Math.abs(pct) < 0.05 ? 'flat' : pct > 0 ? 'up' : 'down';
    text = dir === 'flat' ? 'No change' : `${Math.abs(pct) >= 100 ? Math.round(Math.abs(pct)).toLocaleString('en-US') : Math.abs(pct).toFixed(1)}%`;
  }
  const good = dir === 'flat' || neutral ? null : (dir === 'up') !== !!goodWhenDown;
  return (
    <span className={clsx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums',
      good === true && 'bg-emerald-400/10 text-emerald-300', good === false && 'bg-danger/10 text-danger', good === null && 'bg-white/[0.05] text-muted')}
      title={label}>
      {dir !== 'flat' && <svg aria-hidden viewBox="0 0 10 10" className={clsx('size-2.5', dir === 'down' && 'rotate-180')}><path d="M5 1.5 9 7H1z" fill="currentColor" /></svg>}
      <span className="sr-only">{dir === 'up' ? 'Up' : dir === 'down' ? 'Down' : ''} </span>{text}
      {label && <span className="sr-only"> {label}</span>}
    </span>
  );
}

export function PriceChip({ price }: { price: Overview['price'] | null }) {
  const src = price?.source ?? null;
  const srcLabel = !src ? null : src.startsWith('raydium') ? 'Raydium live' : src.startsWith('helius') ? 'Helius live' : src.startsWith('test') ? 'Test network price' : src;
  const ok = price?.usd != null && price.usd > 0;
  return (
    <div className="flex h-11 min-w-0 items-center gap-2.5 rounded-full border border-white/[0.09] bg-white/[0.03] pl-2 pr-4 text-[12.5px]" title={price?.quotedAt ? `Quoted ${new Date(price.quotedAt).toLocaleTimeString()}` : undefined}>
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-molten to-[#B83A12] font-num text-[11px] font-bold text-obsidian shadow-[0_0_16px_-4px_rgb(var(--px-acc-rgb)_/_0.9)]" aria-hidden>ID</span>
      {price == null ? <span className="h-3 w-28 animate-pulse rounded bg-white/[0.08]" aria-label="Loading price" /> : ok ? (
        <>
          <span className="whitespace-nowrap font-num text-[14px] font-semibold tabular-nums text-premium">1 IDLE = {fmtPrice(price.usd!)}</span>
          {srcLabel && <span className="hidden items-center gap-1.5 whitespace-nowrap text-muted sm:inline-flex"><span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" /><span className="relative inline-flex size-1.5 rounded-full bg-emerald-400" /></span>{srcLabel}</span>}
        </>
      ) : <span className="whitespace-nowrap text-muted">Price unavailable, amounts in IDLE</span>}
    </div>
  );
}

/* ---------------------------------------------------------------- flow chart */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(220, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}
function niceTicks(max: number, count = 3) {
  if (max <= 0) return [0, 1];
  const raw = max / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.999; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}
export function bucketLabel(t: string, unit: Overview['series']['unit'], long = false) {
  const d = new Date(t);
  if (unit === 'hour') return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + (long ? `, ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : '');
  if (unit === '6h') return d.toLocaleDateString('en-GB', { weekday: 'short', day: long ? 'numeric' : undefined, month: long ? 'short' : undefined }) + ` ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  if (unit === 'week') return `${long ? 'Week of ' : ''}${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: long ? 'numeric' : undefined })}`;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', weekday: long ? 'short' : undefined });
}

/** One measure per chart: area + 2px line, recessive grid, crosshair and tooltip on hover or arrow keys. */
export function FlowChart({ points, unit, color, format, tip, label, height = 190 }: {
  points: { t: string; value: number }[]; unit: Overview['series']['unit']; color: string; format: (n: number) => string; tip: (n: number) => ReactNode; label: string; height?: number;
}) {
  const gid = useId().replace(/:/g, '');
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 48, padR = 10, padT = 12, padB = 26;
  const max = Math.max(0, ...points.map((p) => p.value));
  const yt = useMemo(() => niceTicks(max), [max]);
  const hi = yt[yt.length - 1] || 1;
  const n = points.length;
  const x = (i: number) => padL + (n <= 1 ? 0 : (i / (n - 1)) * (w - padL - padR));
  const y = (v: number) => padT + (1 - v / hi) * (height - padT - padB);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const area = n > 1 ? `${line} L${x(n - 1)},${y(0)} L${x(0)},${y(0)} Z` : '';
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((w - padL) / 84))));
  const h = hover != null ? points[hover] : null;
  const pick = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || n < 2) return;
    setHover(Math.max(0, Math.min(n - 1, Math.round(((clientX - r.left - padL) / (w - padL - padR)) * (n - 1)))));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); setHover((v) => Math.max(0, (v ?? n) - 1)); }
    if (e.key === 'ArrowRight') { e.preventDefault(); setHover((v) => Math.min(n - 1, (v ?? -1) + 1)); }
    if (e.key === 'Escape') setHover(null);
  };
  const empty = max === 0;
  return (
    <div ref={ref} tabIndex={0} onKeyDown={onKey} onPointerMove={(e) => pick(e.clientX)} onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)}
      role="img" aria-label={`${label}. Use the left and right arrow keys to read each point.`} className="relative select-none rounded-[12px] outline-none focus-visible:ring-2 focus-visible:ring-molten/50">
      <svg width={w} height={height} className="block overflow-visible" aria-hidden>
        <defs>
          <linearGradient id={`fg${gid}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity="0.30" /><stop offset="0.75" stopColor={color} stopOpacity="0.05" /><stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {yt.map((t) => (
          <g key={t}>
            <line x1={padL} x2={w - padR} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)'} strokeDasharray={t === 0 ? undefined : '2 5'} />
            <text x={padL - 10} y={y(t)} dy="0.32em" textAnchor="end" fill="#6E7787" fontSize="10.5" style={{ fontVariantNumeric: 'tabular-nums' }}>{format(t)}</text>
          </g>
        ))}
        {points.map((p, i) => (i % every === 0 && n - 1 - i >= every * 0.6) || i === n - 1 ? (
          <text key={p.t} x={x(i)} y={height - 7} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} fill="#6E7787" fontSize="10.5">{i === n - 1 ? 'Now' : bucketLabel(p.t, unit)}</text>
        ) : null)}
        {area && !empty && <path d={area} fill={`url(#fg${gid})`} />}
        {n > 1 && <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" opacity={empty ? 0.35 : 1} />}
        {h && hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={padT - 4} y2={height - padB} stroke="rgba(255,255,255,0.24)" />
            <circle cx={x(hover)} cy={y(h.value)} r="5" fill={color} stroke="#0B0D14" strokeWidth="2" />
          </g>
        )}
      </svg>
      {empty && <div className="pointer-events-none absolute inset-x-0 top-[38%] text-center text-[12.5px] text-muted">No movement in this period yet</div>}
      {h && hover != null && (
        <div className="pointer-events-none absolute top-0 z-10 min-w-[150px] rounded-[10px] border border-white/10 bg-[#11161F]/95 px-3 py-2 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.9)] backdrop-blur"
          style={{ left: Math.min(Math.max(x(hover) - 75, 0), w - 170) }}>
          <div className="text-[13px]">{tip(h.value)}</div>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[color:var(--adm-ink-2)]"><span className="h-0.5 w-3 rounded-full" style={{ background: color }} />{bucketLabel(h.t, unit, true)}</div>
        </div>
      )}
    </div>
  );
}

/** Kinds by direction (mirrors the server's DIR_KINDS). */
export const PAY_IN = new Set(['match_entry', 'tournament_entry', 'ranked_entry', 'challenge_stake', 'deposit', 'chain_deposit']);
export const PAY_OUT = new Set(['match_payout', 'match_refund', 'tournament_prize', 'tournament_refund', 'ranked_win', 'ranked_refund', 'challenge_win', 'challenge_refund', 'withdrawal', 'chain_withdrawal']);
export const directionOf = (kind: string): 'in' | 'out' | null => (PAY_IN.has(kind) ? 'in' : PAY_OUT.has(kind) ? 'out' : null);

export function DirIcon({ dir, className }: { dir: 'in' | 'out' | null; className?: string }) {
  return (
    <span aria-hidden className={clsx('grid size-7 shrink-0 place-items-center rounded-[9px] ring-1 ring-inset',
      dir === 'in' && 'bg-electric/12 text-[#9DB2CC] ring-electric/30', dir === 'out' && 'bg-molten/12 text-[var(--px-acc-hi)] ring-molten/30', !dir && 'bg-white/[0.04] text-muted ring-white/10', className)}>
      {dir ? (
        <svg viewBox="0 0 16 16" className={clsx('size-3.5', dir === 'out' && 'rotate-180')} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4 4 12M4 6v6h6" /></svg>
      ) : <svg viewBox="0 0 16 16" className="size-3" fill="currentColor"><circle cx="8" cy="8" r="2.5" /></svg>}
    </span>
  );
}
