/**
 * Dashboard charts, hand built in SVG so text never scales with the plot.
 * Mark specs: columns <= 24 px with a 4 px rounded data end and a square baseline, 2 px lines, end dots r 4 with a 2 px
 * surface ring, solid hairline grid, values in text tokens (never in the series colour), a hover and keyboard tooltip on
 * every chart and a table view twin for the main one.
 */
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import clsx from 'clsx';
import { GAME_BRAND, isGameId } from '../../lib/games';
import { dayFmt, lastDays, pct, type Day, type GameRow, type RatingPoint } from './insightsData';

export const C = {
  surface: 'var(--px-surface)', grid: 'rgb(var(--px-text-2-rgb) / 0.08)', axis: 'var(--px-muted)', ink: 'var(--px-text)', ink2: 'var(--px-text-2)',
  up: '#34d399', down: '#f87171', accent: 'var(--px-acc)', gold: 'var(--px-acc)', blue: 'var(--px-acc-2)', mute: 'rgb(var(--px-text-2-rgb) / 0.28)',
};

/* ------------------------------------------------------------------ helpers */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceStep(span: number, count: number) {
  const raw = span / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
}
/** Clean ticks spanning [lo, hi] (and zero when the span crosses it). */
export function niceTicks(lo: number, hi: number, count = 4) {
  if (lo === hi) { lo -= 1; hi += 1; }
  const step = niceStep(hi - lo, count);
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step;
  const out: number[] = [];
  for (let v = a; v <= b + step / 2; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}
export const compact = (n: number) => {
  const a = Math.abs(n);
  const s = a >= 1e6 ? `${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M` : a >= 1e4 ? `${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K` : Math.round(a).toLocaleString('en-US');
  return `${n < 0 ? '−' : ''}${s}`;
};
export const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(Math.round(n)).toLocaleString('en-US')}`;

/** Column path: square at the baseline, 4 px rounded data end. */
function colPath(x: number, w: number, y0: number, y1: number) {
  const h = Math.abs(y1 - y0);
  if (h < 0.5) return '';
  const r = Math.min(4, h, w / 2);
  if (y1 < y0) return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
  return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
}

function Tip({ x, w, children }: { x: number; w: number; children: ReactNode }) {
  const left = Math.max(8, Math.min(w - 8, x));
  return (
    <div role="status" className="pointer-events-none absolute top-1 z-10 min-w-[150px] -translate-x-1/2 rounded-[10px] border border-line bg-[#11151D]/95 px-3 py-2 text-[12px] shadow-[0_12px_30px_-12px_rgba(0,0,0,.9)] backdrop-blur" style={{ left }}>
      {children}
    </div>
  );
}

export function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { id: T; label: string }[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 rounded-full border border-line bg-white/[0.03] p-[2px]">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className={clsx('h-7 whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-semibold transition-colors', value === o.id ? 'bg-white/[0.12] text-premium' : 'text-muted hover:text-premium')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const keyNav = (n: number, set: (f: (i: number | null) => number | null) => void) => (e: KeyboardEvent) => {
  if (e.key === 'ArrowRight') { e.preventDefault(); set((i) => Math.min(n - 1, (i ?? n - 1) + (i == null ? 0 : 1))); }
  if (e.key === 'ArrowLeft') { e.preventDefault(); set((i) => Math.max(0, (i ?? n - 1) - (i == null ? 0 : 1))); }
  if (e.key === 'Home') { e.preventDefault(); set(() => 0); }
  if (e.key === 'End') { e.preventDefault(); set(() => n - 1); }
  if (e.key === 'Escape') set(() => null);
};

/* ------------------------------------------------------------------ earnings */
type Period = '7d' | '30d' | 'all';
type Mode = 'daily' | 'cumulative';

/** Net IDLE from play over time: daily columns or the running total, with period switch, tooltip and table view. */
export function EarningsChart({ daily, height = 200 }: { daily: Day[]; height?: number }) {
  // a short history reads best on the "All" scale; longer ones open on the last 30 days
  const [period, setPeriod] = useState<Period>(() => (daily.length >= 21 ? '30d' : daily.length > 7 ? '7d' : 'all'));
  const [mode, setMode] = useState<Mode>('daily');
  const [table, setTable] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const [ref, w] = useWidth<HTMLDivElement>();

  const prefix = useMemo(() => { let s = 0; return daily.map((d) => (s += d.net)); }, [daily]);
  const days = period === 'all' ? daily.map((d) => ({ ...d, empty: false as boolean | undefined })) : lastDays(daily, period === '7d' ? 7 : 30);
  const offset = daily.length - days.filter((d) => !d.empty).length; // index in `daily` of the first real day shown
  let k = 0;
  const cum = days.map((d) => (d.empty ? null : prefix[offset + k++]));
  const real = days.filter((d) => !d.empty);
  const sum = real.reduce((s, d) => ({ net: s.net + d.net, m: s.m + d.matches, w: s.w + d.wins }), { net: 0, m: 0, w: 0 });

  const vals = mode === 'daily' ? days.map((d) => d.net) : (cum.filter((v) => v != null) as number[]);
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const ticks = niceTicks(lo, hi, 4);
  const yMin = ticks[0], yMax = ticks[ticks.length - 1];
  const tickW = Math.max(...ticks.map((t) => compact(t).length)) * 6.6 + 10;
  const M = { l: tickW, r: 14, t: 10, b: 24 };
  const pw = Math.max(10, w - M.l - M.r), ph = height - M.t - M.b;
  const band = pw / Math.max(1, days.length);
  const xc = (i: number) => M.l + band * (i + 0.5);
  const y = (v: number) => M.t + ((yMax - v) / (yMax - yMin || 1)) * ph;
  const bw = Math.max(2, Math.min(24, band * 0.62));
  const labelEvery = Math.ceil(days.length / Math.max(2, Math.floor(pw / 70)));
  const onKey = keyNav(days.length, setActive);
  const nothing = !real.length || (mode === 'daily' && real.every((d) => d.net === 0 && d.matches === 0));

  const linePts = cum.map((v, i) => (v == null ? null : [xc(i), y(v)] as const)).filter(Boolean) as (readonly [number, number])[];
  const line = linePts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
  const area = linePts.length ? `${line}L${linePts[linePts.length - 1][0]},${y(0)}L${linePts[0][0]},${y(0)}Z` : '';
  const a = active != null ? days[active] : null;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
          <div>
            <div className="dz-cap font-medium uppercase tracking-[0.14em] text-muted">{period === 'all' ? 'All time' : `Last ${period === '7d' ? 7 : 30} days`}</div>
            <div className={clsx('font-num text-[clamp(22px,1.7vw,30px)] font-semibold leading-none', sum.net > 0 ? 'text-emerald-300' : sum.net < 0 ? 'text-red-300' : 'text-premium')}>{signed(sum.net)} <span className="text-[13px] font-medium text-muted">IDLE</span></div>
          </div>
          <div className="dz-cap text-muted"><span className="font-num text-[15px] text-titanium">{sum.m.toLocaleString('en-US')}</span> matches · <span className="font-num text-[15px] text-titanium">{sum.m ? Math.round((sum.w / sum.m) * 100) : 0}%</span> won</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Seg label="Chart type" value={mode} onChange={setMode} options={[{ id: 'daily', label: 'Daily' }, { id: 'cumulative', label: 'Running total' }]} />
          <Seg label="Period" value={period} onChange={(p) => { setPeriod(p); setActive(null); }} options={[{ id: '7d', label: '7D' }, { id: '30d', label: '30D' }, { id: 'all', label: 'All' }]} />
          <button type="button" onClick={() => setTable((t) => !t)} aria-pressed={table} className={clsx('h-8 rounded-full border px-3 text-[11.5px] font-semibold transition-colors', table ? 'border-molten/60 text-premium' : 'border-line text-muted hover:text-premium')}>Table</button>
        </div>
      </div>

      {table ? (
        <div className="dash-scroll mt-4 max-h-[240px] overflow-auto rounded-[12px] border border-line/70">
          <table className="w-full text-left text-[12.5px]">
            <thead className="sticky top-0 bg-[#0E1219] text-[10.5px] uppercase tracking-[0.12em] text-muted"><tr><th className="px-3 py-2 font-semibold">Day</th><th className="px-3 py-2 text-right font-semibold">Net IDLE</th><th className="px-3 py-2 text-right font-semibold">Running total</th><th className="px-3 py-2 text-right font-semibold">Matches</th><th className="px-3 py-2 text-right font-semibold">W L D</th></tr></thead>
            <tbody className="font-num tabular-nums">
              {days.map((d, i) => d.empty ? null : (
                <tr key={d.day} className="border-t border-line/50">
                  <td className="px-3 py-1.5 font-sans text-titanium">{dayFmt(d.day, { weekday: 'short', day: 'numeric', month: 'short' })}</td>
                  <td className={clsx('px-3 py-1.5 text-right', d.net > 0 ? 'text-emerald-300' : d.net < 0 ? 'text-red-300' : 'text-muted')}>{signed(d.net)}</td>
                  <td className="px-3 py-1.5 text-right text-titanium">{cum[i] != null ? signed(cum[i]!) : ''}</td>
                  <td className="px-3 py-1.5 text-right text-titanium">{d.matches}</td>
                  <td className="px-3 py-1.5 text-right text-muted">{d.wins} {d.losses} {d.draws}</td>
                </tr>
              )).reverse()}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className="relative mt-3" style={{ height }} onMouseLeave={() => setActive(null)}>
          {nothing ? (
            <div className="grid h-full place-items-center rounded-[12px] border border-dashed border-line text-center text-[13px] text-muted">No play in this period yet. Press Play now and your results land here.</div>
          ) : w > 0 && (
            <>
              <svg width={w} height={height} role="img" tabIndex={0} onKeyDown={onKey} onFocus={() => setActive((i) => i ?? days.length - 1)} onBlur={() => setActive(null)}
                aria-label={`${mode === 'daily' ? 'Daily net IDLE' : 'Running total of net IDLE'}, ${period === 'all' ? 'all time' : `last ${period === '7d' ? 7 : 30} days`}. Total ${signed(sum.net)} IDLE. Use the arrow keys to read each day, or open the table.`}
                className="block overflow-visible rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-molten/70">
                {ticks.map((t) => (
                  <g key={t}>
                    <line x1={M.l} x2={w - M.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'rgb(var(--px-text-2-rgb) / 0.22)' : C.grid} strokeWidth={1} shapeRendering="crispEdges" />
                    <text x={M.l - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={10.5} fill={C.axis} className="font-num">{compact(t)}</text>
                  </g>
                ))}
                {days.map((d, i) => (i % labelEvery === (days.length - 1) % labelEvery) && (
                  <text key={d.day} x={xc(i)} y={height - 6} textAnchor="middle" fontSize={10.5} fill={C.axis}>{i === days.length - 1 && period !== 'all' ? 'Today' : dayFmt(d.day)}</text>
                ))}
                {active != null && <rect x={xc(active) - band / 2} y={M.t} width={band} height={ph} fill="rgba(255,255,255,0.035)" rx={4} />}
                {mode === 'daily' ? days.map((d, i) => d.net !== 0 && (
                  <path key={d.day} d={colPath(xc(i) - bw / 2, bw, y(0), y(d.net))} fill={d.net > 0 ? C.up : C.down} opacity={active == null || active === i ? 1 : 0.45} />
                )) : (
                  <>
                    <path d={area} fill={C.accent} opacity={0.1} />
                    <path d={line} fill="none" stroke={C.accent} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                    {linePts.length > 0 && <circle cx={linePts[linePts.length - 1][0]} cy={linePts[linePts.length - 1][1]} r={4} fill={C.accent} stroke={C.surface} strokeWidth={2} />}
                    {active != null && cum[active] != null && <>
                      <line x1={xc(active)} x2={xc(active)} y1={M.t} y2={M.t + ph} stroke="rgb(var(--px-text-2-rgb) / 0.3)" strokeWidth={1} />
                      <circle cx={xc(active)} cy={y(cum[active]!)} r={4.5} fill={C.accent} stroke={C.surface} strokeWidth={2} />
                    </>}
                  </>
                )}
                {days.map((d, i) => <rect key={`h${d.day}`} x={xc(i) - band / 2} y={0} width={band} height={height} fill="transparent" onMouseEnter={() => setActive(i)} />)}
              </svg>
              {a && (
                <Tip x={xc(active!)} w={w}>
                  <div className="font-semibold text-premium">{dayFmt(a.day, { weekday: 'short', day: 'numeric', month: 'short' })}</div>
                  {a.empty ? <div className="text-muted">Before your first match</div> : <>
                    <div className="mt-1 flex justify-between gap-4"><span className="text-muted">Net</span><span className="font-num text-[13px] text-premium">{signed(a.net)} IDLE</span></div>
                    {mode === 'cumulative' && cum[active!] != null && <div className="flex justify-between gap-4"><span className="text-muted">Running total</span><span className="font-num text-[13px] text-premium">{signed(cum[active!]!)}</span></div>}
                    <div className="flex justify-between gap-4"><span className="text-muted">Matches</span><span className="font-num text-[13px] text-premium">{a.matches} <span className="text-muted">({a.wins}W {a.losses}L{a.draws ? ` ${a.draws}D` : ''})</span></span></div>
                  </>}
                </Tip>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ win rate by game */
type GameSort = 'matches' | 'rate' | 'net';
export function WinRateByGame({ rows, onPlay, limit = 7 }: { rows: GameRow[]; onPlay?: (game: string) => void; limit?: number }) {
  const [sort, setSort] = useState<GameSort>('matches');
  const [all, setAll] = useState(false);
  const list = [...rows].sort((a, b) => sort === 'rate' ? (b.winRate ?? -1) - (a.winRate ?? -1) || b.matches - a.matches : sort === 'net' ? b.net - a.net : b.matches - a.matches || b.net - a.net);
  const shown = all ? list : list.slice(0, limit);
  if (!rows.length) return <p className="py-8 text-center text-[13px] text-muted">Win rates per game appear after your first finished match.</p>;
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="dz-cap text-muted">{rows.length} game{rows.length === 1 ? '' : 's'} played · 50 % marked</span>
        <Seg label="Sort games by" value={sort} onChange={setSort} options={[{ id: 'matches', label: 'Played' }, { id: 'rate', label: 'Win %' }, { id: 'net', label: 'Net' }]} />
      </div>
      <ul className="space-y-0.5">
        {shown.map((g) => {
          const b = isGameId(g.game) ? GAME_BRAND[g.game] : null;
          const r = pct(g.winRate) ?? 0;
          return (
            <li key={g.game}>
              <button type="button" onClick={() => onPlay?.(g.game)} disabled={!onPlay || !b} title={b ? `Play ${b.short} now` : undefined}
                className="group grid w-full grid-cols-[28px_minmax(84px,0.9fr)_minmax(60px,1.5fr)_42px] items-center gap-3 rounded-[10px] px-2 py-[7px] text-left transition-colors hover:bg-white/[0.035] disabled:cursor-default sm:grid-cols-[28px_minmax(96px,0.9fr)_minmax(80px,1.5fr)_42px_64px]">
                {b ? <img src={b.art} alt="" className="size-7 rounded-[7px] object-cover ring-1 ring-white/10" /> : <span className="size-7 rounded-[7px] bg-white/5" />}
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold leading-tight text-premium">{b?.short ?? g.game}</span>
                  <span className="block font-num text-[11.5px] leading-tight text-muted">{g.wins}W {g.losses}L{g.draws ? ` ${g.draws}D` : ''} · {g.matches}</span>
                </span>
                <span className="relative h-2 rounded-[4px] bg-white/[0.06]" role="img" aria-label={`${b?.short ?? g.game} win rate ${r} percent`}>
                  <span className="absolute inset-y-0 left-0 rounded-r-[4px]" style={{ width: `${Math.max(r ? 2 : 0, r)}%`, background: C.accent }} />
                  <span aria-hidden className="absolute -inset-y-1 left-1/2 w-px bg-white/25" />
                </span>
                <span className="text-right font-num text-[14px] font-semibold tabular-nums text-premium">{r}%</span>
                <span className={clsx('hidden text-right font-num text-[12.5px] tabular-nums sm:block', g.net > 0 ? 'text-emerald-300' : g.net < 0 ? 'text-red-300' : 'text-muted')}>{signed(g.net)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {rows.length > limit && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 w-full rounded-[10px] py-2 text-[12px] font-semibold text-muted transition-colors hover:bg-white/[0.03] hover:text-premium">{all ? 'Show fewer' : `Show all ${rows.length} games`}</button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ rating trend */
export function RatingTrend({ points, names, height = 168 }: { points: RatingPoint[]; names: Map<number, string>; height?: number }) {
  const series = useMemo(() => {
    const m = new Map<string, RatingPoint[]>();
    for (const p of points) { const key = `${p.agentId}:${p.game}`; (m.get(key) ?? (m.set(key, []), m.get(key)!)).push(p); }
    return [...m.entries()].map(([key, pts]) => ({ key, pts, game: pts[0].game, agentId: pts[0].agentId })).sort((a, b) => b.pts[b.pts.length - 1].at.localeCompare(a.pts[a.pts.length - 1].at));
  }, [points]);
  const [pick, setPick] = useState<string | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const [ref, w] = useWidth<HTMLDivElement>();
  const s = series.find((x) => x.key === pick) ?? series[0];
  if (!s) return <div className="grid h-[180px] place-items-center rounded-[12px] border border-dashed border-line px-6 text-center text-[13px] text-muted">Ratings move with ranked and tournament matches. Your trend appears after the first one.</div>;
  // the curve starts from the rating before the first change shown
  const vals = [s.pts[0].rating - s.pts[0].delta, ...s.pts.map((p) => p.rating)].map((v) => Math.round(v));
  const ticks = niceTicks(Math.min(...vals), Math.max(...vals), 3);
  const yMin = ticks[0], yMax = ticks[ticks.length - 1];
  const M = { l: 40, r: 44, t: 10, b: 22 };
  const pw = Math.max(10, w - M.l - M.r), ph = height - M.t - M.b;
  const x = (i: number) => M.l + (vals.length === 1 ? pw / 2 : (i / (vals.length - 1)) * pw);
  const y = (v: number) => M.t + ((yMax - v) / (yMax - yMin || 1)) * ph;
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const b = isGameId(s.game) ? GAME_BRAND[s.game] : null;
  const onKey = keyNav(vals.length, setActive);
  const first = vals[0], last = vals[vals.length - 1];
  const step = Math.max(1, Math.round(vals.length / 3));
  const sameDay = new Date(s.pts[0].at).toDateString() === new Date(s.pts[s.pts.length - 1].at).toDateString();
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-semibold text-premium">{b?.short ?? s.game}<span className="font-normal text-muted"> · {names.get(s.agentId) ?? 'Agent'}</span></div>
          <div className="dz-cap text-muted"><span className="font-num text-[15px] text-premium">{last.toLocaleString('en-US')}</span> now · <span className={clsx('font-num', last - first > 0 ? 'text-emerald-300' : last - first < 0 ? 'text-red-300' : '')}>{signed(last - first)}</span> over {s.pts.length} rated match{s.pts.length === 1 ? '' : 'es'}</div>
        </div>
        {series.length > 1 && (
          <label className="flex items-center gap-2 text-[11.5px] text-muted">
            <span className="sr-only">Rating series</span>
            <select value={s.key} onChange={(e) => { setPick(e.target.value); setActive(null); }} className="h-8 max-w-[180px] rounded-full border border-line bg-[#0E1219] px-3 text-[12px] font-semibold text-premium">
              {series.map((x) => <option key={x.key} value={x.key}>{(isGameId(x.game) ? GAME_BRAND[x.game].short : x.game)}{names.size > 1 ? ` · ${names.get(x.agentId) ?? ''}` : ''}</option>)}
            </select>
          </label>
        )}
      </div>
      <div ref={ref} className="relative" style={{ height }} onMouseLeave={() => setActive(null)}>
        {w > 0 && (
          <svg width={w} height={height} role="img" tabIndex={0} onKeyDown={onKey} onFocus={() => setActive((i) => i ?? vals.length - 1)} onBlur={() => setActive(null)}
            aria-label={`${b?.short ?? s.game} rating, from ${first} to ${last} over ${s.pts.length} rated matches`} className="block overflow-visible rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-molten/70">
            {ticks.map((t) => (
              <g key={t}>
                <line x1={M.l} x2={w - M.r} y1={y(t)} y2={y(t)} stroke={C.grid} strokeWidth={1} shapeRendering="crispEdges" />
                <text x={M.l - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={10.5} fill={C.axis} className="font-num">{t.toLocaleString('en-US')}</text>
              </g>
            ))}
            {vals.map((_, i) => i > 0 && (i % step === 0 || i === vals.length - 1) && i - 1 < s.pts.length && (
              <text key={i} x={x(i)} y={height - 5} textAnchor="middle" fontSize={10.5} fill={C.axis}>{sameDay ? new Date(s.pts[i - 1].at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : new Date(s.pts[i - 1].at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</text>
            ))}
            <path d={d} fill="none" stroke={C.blue} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            <circle cx={x(vals.length - 1)} cy={y(last)} r={4} fill={C.blue} stroke={C.surface} strokeWidth={2} />
            <text x={x(vals.length - 1) + 9} y={y(last)} dy="0.32em" fontSize={12} fill={C.ink} className="font-num" fontWeight={600}>{last}</text>
            {active != null && <>
              <line x1={x(active)} x2={x(active)} y1={M.t} y2={M.t + ph} stroke="rgb(var(--px-text-2-rgb) / 0.3)" strokeWidth={1} />
              <circle cx={x(active)} cy={y(vals[active])} r={4.5} fill={C.blue} stroke={C.surface} strokeWidth={2} />
            </>}
            {vals.map((_, i) => <rect key={`h${i}`} x={x(i) - pw / Math.max(1, vals.length - 1) / 2} y={0} width={Math.max(12, pw / Math.max(1, vals.length - 1))} height={height} fill="transparent" onMouseEnter={() => setActive(i)} />)}
          </svg>
        )}
        {active != null && w > 0 && (
          <Tip x={x(active)} w={w}>
            {active === 0 ? <div className="text-muted">Starting rating <span className="font-num text-[13px] text-premium">{vals[0]}</span></div> : <>
              <div className="font-semibold text-premium">Match #{s.pts[active - 1].matchId}</div>
              <div className="text-muted">{new Date(s.pts[active - 1].at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
              <div className="mt-1 flex justify-between gap-4"><span className="text-muted">Rating</span><span className="font-num text-[13px] text-premium">{vals[active]} <span className={s.pts[active - 1].delta >= 0 ? 'text-emerald-300' : 'text-red-300'}>({s.pts[active - 1].delta >= 0 ? '+' : '−'}{Math.abs(s.pts[active - 1].delta)})</span></span></div>
            </>}
          </Tip>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ KPI sparks */
/** 14 day mini columns: the earlier week de-emphasised, the latest week in the accent. Signed values grow from a mid baseline. */
export function SparkCols({ values, accent = C.accent, signedValues, label }: { values: number[]; accent?: string; signedValues?: boolean; label: string }) {
  const W = 100, H = 30, n = values.length;
  const max = Math.max(1, ...values.map(Math.abs));
  const band = W / Math.max(1, n), bw = Math.min(5, band * 0.6);
  const base = signedValues ? H / 2 : H;
  const half = signedValues ? H / 2 - 1 : H - 1;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-[30px] w-full" role="img" aria-label={label}>
      {signedValues && <line x1={0} x2={W} y1={base} y2={base} stroke="rgb(var(--px-text-2-rgb) / 0.14)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      {values.map((v, i) => {
        if (!v) return <rect key={i} x={band * i + (band - bw) / 2} y={base - 0.5} width={bw} height={1} fill="rgb(var(--px-text-2-rgb) / 0.18)" />;
        const h = Math.max(1.5, (Math.abs(v) / max) * half);
        const recent = i >= n - 7;
        const fill = signedValues ? (v > 0 ? C.up : C.down) : accent;
        return <rect key={i} x={band * i + (band - bw) / 2} y={v > 0 || !signedValues ? base - h : base} width={bw} height={h} rx={1} fill={fill} opacity={recent ? 1 : 0.32} />;
      })}
    </svg>
  );
}

export function SparkLine({ values, color = C.accent, label }: { values: (number | null)[]; color?: string; label: string }) {
  const W = 100, H = 30;
  const pts = values.map((v, i) => (v == null ? null : ([(i / Math.max(1, values.length - 1)) * W, v] as const))).filter(Boolean) as (readonly [number, number])[];
  if (pts.length < 2) return <div className="h-[30px]" aria-hidden />;
  const lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
  const y = (v: number) => H - 3 - ((v - lo) / (hi - lo || 1)) * (H - 6);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
  const last = pts[pts.length - 1];
  return (
    <div className="relative h-[30px] w-full" role="img" aria-label={label}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
        <path d={d} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      <span aria-hidden className="absolute size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--px-surface)]" style={{ left: `${(last[0] / W) * 100}%`, top: `${(y(last[1]) / H) * 100}%`, background: color }} />
    </div>
  );
}
