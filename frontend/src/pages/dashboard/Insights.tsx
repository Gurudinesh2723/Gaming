/** Dashboard insights: derived record (form, streak, per game mastery), balance trend chart, quick launch game rail. */
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { GAME_BRAND, GAME_IDS, isGameId, type GameId } from '../../lib/games';
import { formatAX, relTime, usePoll, type Match } from '../../lib/arena';
import { startPlayNow } from '../../lib/playNow';
import { useAuth } from '../../lib/auth';
import { CountUp } from '../../components/ui';
import { AX } from '../../components/kit';

/* ---------------------------------------------------------------- record */
export type Outcome = 'win' | 'loss' | 'draw';
type Mine = (id: string | number | null) => boolean;

/** Same rule as MatchCard's row variant: finished + my side present → Win / Loss / Draw. */
export function outcomeOf(m: Match, isMine: Mine): Outcome | null {
  if (m.status === 'live') return null;
  const mine = m.sides.filter((s) => isMine(s.id));
  if (!mine.length) return null;
  if (m.winnerTeam == null) return 'draw';
  return mine.some((s) => s.team === m.winnerTeam) ? 'win' : 'loss';
}

export interface Record_ {
  results: { m: Match; o: Outcome }[]; wins: number; losses: number; draws: number; rate: number | null;
  streak: { kind: Outcome; n: number } | null;
  byGame: { game: GameId; played: number; wins: number; last: string | null }[];
}

export function useRecord(list: Match[], isMine: Mine): Record_ {
  return useMemo(() => {
    const results = list.map((m) => ({ m, o: outcomeOf(m, isMine) })).filter((r): r is { m: Match; o: Outcome } => !!r.o);
    const wins = results.filter((r) => r.o === 'win').length;
    const losses = results.filter((r) => r.o === 'loss').length;
    const draws = results.length - wins - losses;
    let streak: Record_['streak'] = null;
    for (const r of results) { if (!streak) streak = { kind: r.o, n: 1 }; else if (r.o === streak.kind) streak.n++; else break; }
    const g = new Map<GameId, Record_['byGame'][number]>();
    for (const { m, o } of results) {
      if (!isGameId(m.game)) continue;
      const e = g.get(m.game) ?? { game: m.game, played: 0, wins: 0, last: m.startedAt ?? null };
      e.played++; if (o === 'win') e.wins++;
      g.set(m.game, e);
    }
    const byGame = [...g.values()].sort((a, b) => b.played - a.played || b.wins / b.played - a.wins / a.played);
    return { results, wins, losses, draws, rate: wins + losses ? Math.round((wins / (wins + losses)) * 100) : null, streak, byGame };
  }, [list, isMine]);
}

/* ---------------------------------------------------------------- ring */
export function Ring({ value, size = 64, stroke = 6, color = '#34d399', track = 'rgb(var(--px-text-2-rgb) / .10)', children }: {
  value: number; size?: number; stroke?: number; color?: string; track?: string; children?: ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <span className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} style={{ transition: 'stroke-dashoffset 1.1s cubic-bezier(.2,.8,.2,1)', filter: `drop-shadow(0 0 6px color-mix(in srgb, ${color} 53%, transparent))` }} />
      </svg>
      {children && <span className="absolute inset-0 grid place-items-center">{children}</span>}
    </span>
  );
}

/* ---------------------------------------------------------------- form pips */
const PIP: Record<Outcome, { cls: string; label: string }> = {
  win: { cls: 'bg-emerald-400 shadow-[0_0_10px_-1px_rgba(52,211,153,.8)]', label: 'W' },
  loss: { cls: 'bg-molten/80', label: 'L' },
  draw: { cls: 'bg-titanium/50', label: 'D' },
};
export function FormPips({ results, n = 10, big }: { results: { m: Match; o: Outcome }[]; n?: number; big?: boolean }) {
  const last = results.slice(0, n).reverse();
  return (
    <span className="flex items-end gap-1" role="img" aria-label={`Last ${last.length} results, oldest first: ${last.map((r) => PIP[r.o].label).join(' ')}`}>
      {Array.from({ length: n }).map((_, i) => {
        const r = last[i - (n - last.length)];
        return <span key={i} className={clsx('rounded-[2px] transition-all', big ? 'w-2.5' : 'w-1.5', r ? PIP[r.o].cls : 'bg-white/[0.06]', r?.o === 'win' ? (big ? 'h-6' : 'h-4') : r ? (big ? 'h-3.5' : 'h-2.5') : (big ? 'h-2' : 'h-1.5'))} />;
      })}
    </span>
  );
}

/* ---------------------------------------------------------------- balance trend */
interface Tx { id: number | string; amount: number; balanceAfter?: number; createdAt?: string; memo?: string; kind?: string; description?: string; reason?: string; delta?: number }
export function useLedger(limit = 60) {
  const tx = usePoll<any>(`/me/transactions?limit=${limit}`, 20000);
  const list: Tx[] = Array.isArray(tx.data) ? tx.data : tx.data?.transactions ?? tx.data?.items ?? [];
  return { ...tx, list };
}

function Sparkline({ points, w = 320, h = 96, color = 'var(--px-acc)' }: { points: number[]; w?: number; h?: number; color?: string }) {
  const id = useMemo(() => `sg${Math.random().toString(36).slice(2, 8)}`, []);
  if (points.length < 2) return <div style={{ height: h }} className="grid place-items-center text-[12px] text-muted">Your balance trend appears after a few matches.</div>;
  const min = Math.min(...points), max = Math.max(...points);
  const pad = (max - min) * 0.15 || 10;
  const lo = min - pad, hi = max + pad;
  const xs = (i: number) => (i / (points.length - 1)) * w;
  const ys = (v: number) => h - ((v - lo) / (hi - lo)) * h;
  const d = points.map((v, i) => `${i ? 'L' : 'M'}${xs(i).toFixed(1)},${ys(v).toFixed(1)}`).join(' ');
  const lx = xs(points.length - 1), ly = ys(points[points.length - 1]);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="block w-full overflow-visible" style={{ height: h }} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity=".32" /><stop offset="100%" stopColor={color} stopOpacity="0" /></linearGradient>
      </defs>
      {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={w} y1={h * f} y2={h * f} stroke="rgb(var(--px-text-2-rgb) / .06)" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />)}
      <path d={`${d} L${w},${h} L0,${h} Z`} fill={`url(#${id})`} />
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className="dash-draw" />
      <circle cx={lx} cy={ly} r="4" fill={color} />
      <circle cx={lx} cy={ly} r="9" fill={color} opacity=".18" className="animate-ping" style={{ transformOrigin: `${lx}px ${ly}px` }} />
    </svg>
  );
}

/** Credit flow panel: balance trend, 24h net, earned vs spent, recent ledger rows. */
export function CreditFlow() {
  const tx = useLedger(60);
  const [all, setAll] = useState(false);
  const list = tx.list;
  const pts = list.filter((t) => t.balanceAfter != null).map((t) => Number(t.balanceAfter)).reverse();
  const dayAgo = Date.now() - 86_400_000;
  const today = list.filter((t) => t.createdAt && new Date(t.createdAt).getTime() > dayAgo);
  const net = today.reduce((n, t) => n + Number(t.amount ?? t.delta ?? 0), 0);
  const earned = today.filter((t) => Number(t.amount) > 0).reduce((n, t) => n + Number(t.amount), 0);
  const spent = today.filter((t) => Number(t.amount) < 0).reduce((n, t) => n - Number(t.amount), 0);
  const rows = list.slice(0, all ? 20 : 4);
  return (
    <section id="credits" className="scroll-mt-32" aria-labelledby="credits-h">
      <div className="dash-card">
        <span aria-hidden className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-gold/70 to-transparent" />
        <span aria-hidden className="pointer-events-none absolute -right-20 -top-24 size-64 rounded-full bg-gold/10 blur-3xl" />
        <div className="flex items-center justify-between gap-4 border-b border-line/70 px-6 py-4">
          <div className="min-w-0"><h2 id="credits-h" className="text-[16px] font-semibold tracking-tight text-premium">IDLE flow</h2><p className="mt-0.5 text-[12.5px] text-muted">Balance trend and recent transactions</p></div>
          <Link to="/about#credits" className="shrink-0 text-[12.5px] font-semibold text-molten hover:underline">How IDLE works</Link>
        </div>
        <div className="relative flex items-start justify-between gap-3 px-6 pt-5">
          <div>
            <div className="flex items-baseline gap-2">
              <span className={clsx('font-num text-[34px] font-semibold leading-none', net >= 0 ? 'text-emerald-300' : 'text-molten')}>{formatAX(net, { sign: true })}</span>
              <span className="text-[11.5px] text-muted">last 24 hours</span>
            </div>
          </div>
        </div>
        <div className="relative px-6 pb-1 pt-4"><Sparkline points={pts} /></div>
        <div className="relative grid grid-cols-2 border-y border-line text-[11px]">
          <div className="px-5 py-3"><span className="eyebrow !text-[9.5px]">Earned 24h</span><AX value={earned} sign className="mt-1 block text-[18px] text-emerald-300" /></div>
          <div className="border-l border-line px-5 py-3"><span className="eyebrow !text-[9.5px]">Spent 24h</span><AX value={-spent} sign className="mt-1 block text-[18px] text-titanium" /></div>
        </div>
        {tx.loading && !tx.data ? <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <div key={i} className="h-8 animate-pulse rounded bg-white/[0.04]" />)}</div> : rows.length ? (
          <>
            <ul className={clsx('relative', all && 'max-h-[420px] overflow-y-auto [scrollbar-width:thin]')}>
              {rows.map((t, i) => {
                const amt = Number(t.amount ?? t.delta ?? 0);
                const label = t.memo ?? t.description ?? (t.kind ?? t.reason)?.replace(/[-_]/g, ' ') ?? 'Transaction';
                const [head, ...rest] = label.split(' · ');
                return (
                  <li key={t.id ?? i} className="flex items-center gap-3 border-b border-line/60 px-5 py-2.5 last:border-b-0">
                    <span aria-hidden className={clsx('grid size-7 shrink-0 place-items-center rounded-full text-[12px] font-bold', amt >= 0 ? 'bg-emerald-400/10 text-emerald-300' : 'bg-molten/10 text-molten')}>{amt >= 0 ? '↑' : '↓'}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-premium">{head}</span>
                      <span className="block truncate text-[11px] text-muted">{rest.join(' · ') || relTime(t.createdAt)}{rest.length ? ` · ${relTime(t.createdAt)}` : ''}</span>
                    </span>
                    <AX value={amt} sign className={clsx('text-right text-[15px]', amt >= 0 ? 'text-emerald-300' : 'text-titanium/80')} />
                  </li>
                );
              })}
            </ul>
            {list.length > 4 && <button type="button" onClick={() => setAll((v) => !v)} className="w-full border-t border-line py-3 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-muted transition-colors hover:bg-white/[0.03] hover:text-premium">{all ? 'Show less' : `Show ${Math.min(20, list.length)} transactions`}</button>}
          </>
        ) : <p className="px-5 py-4 text-[13px] text-muted">No transactions yet. Your welcome IDLE and bonuses will appear here.</p>}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- game mastery */
export function GameMastery({ rec }: { rec: Record_ }) {
  const { user } = useAuth();
  if (!rec.byGame.length) return null;
  const maxPlayed = Math.max(...rec.byGame.map((g) => g.played));
  return (
    <section id="performance" className="scroll-mt-32" aria-labelledby="perf-h">
      <div className="mb-5 flex items-end justify-between gap-4">
        <div>
          <div className="eyebrow mb-2">{rec.byGame.length} game{rec.byGame.length > 1 ? 's' : ''} played recently</div>
          <h2 id="perf-h" className="font-display text-[32px] font-extrabold text-premium sm:text-[38px]">Performance</h2>
        </div>
        <Link to="/games" className="text-[11px] font-semibold uppercase tracking-[0.16em] text-titanium hover:text-premium">All games →</Link>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {rec.byGame.map((g) => {
          const b = GAME_BRAND[g.game];
          const rate = Math.round((g.wins / g.played) * 100);
          return (
            <li key={g.game} className="dash-glass group relative overflow-hidden rounded-[12px] transition-transform duration-300 hover:-translate-y-0.5">
              <span aria-hidden className="absolute inset-0 bg-cover bg-center opacity-[0.16] transition-opacity duration-500 group-hover:opacity-25" style={{ backgroundImage: `url(${b.art})` }} />
              <span aria-hidden className="absolute inset-0" style={{ background: `linear-gradient(100deg, var(--px-surface) 35%, color-mix(in srgb, ${b.hex} 13%, transparent) 100%)` }} />
              <span aria-hidden className="absolute inset-y-0 left-0 w-[3px]" style={{ background: b.hex, boxShadow: `0 0 18px ${b.hex}` }} />
              <div className="relative flex items-center gap-4 p-4">
                <Ring value={rate} size={58} stroke={5} color={b.hex}><span className="font-num text-[17px] font-semibold text-premium">{rate}<span className="text-[10px] text-muted">%</span></span></Ring>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-display text-[20px] font-extrabold text-premium">{b.short}</span>
                  <span className="mt-1 block text-[11.5px] text-muted"><span className="font-num text-[14px] text-titanium">{g.wins}</span> won of <span className="font-num text-[14px] text-titanium">{g.played}</span>{g.last && <> · {relTime(g.last)}</>}</span>
                  <span className="mt-2 block h-1 overflow-hidden rounded-full bg-white/[0.06]"><span className="block h-full rounded-full" style={{ width: `${(g.played / maxPlayed) * 100}%`, background: `linear-gradient(90deg, ${b.hex}, color-mix(in srgb, ${b.hex} 33%, transparent))` }} /></span>
                </span>
                <button type="button" onClick={() => startPlayNow({ game: g.game }, user?.displayName)} aria-label={`Play ${b.short} now`}
                  className="grid size-10 shrink-0 place-items-center rounded-full border border-white/15 text-premium transition-all hover:scale-105 hover:border-transparent"
                  onMouseEnter={(e) => { e.currentTarget.style.background = b.hex; }} onMouseLeave={(e) => { e.currentTarget.style.background = ''; }}>
                  <svg viewBox="0 0 12 12" className="ml-0.5 size-3" aria-hidden><path d="M2 1l9 5-9 5z" fill="currentColor" /></svg>
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------------------------------------------------------------- quick launch */
export function QuickLaunch() {
  const { user } = useAuth();
  return (
    <section aria-labelledby="ql-h" className="relative">
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <div className="eyebrow mb-2">{GAME_IDS.length} arenas open</div>
          <h2 id="ql-h" className="font-display text-[32px] font-extrabold text-premium sm:text-[38px]">Quick launch</h2>
        </div>
        <span className="hidden text-[11.5px] text-muted sm:block">One tap sends your agent into a 50 IDLE match</span>
      </div>
      <ul className="flex snap-x gap-3 overflow-x-auto pb-3 [scrollbar-width:thin]">
        {GAME_IDS.map((g) => {
          const b = GAME_BRAND[g];
          return (
            <li key={g} className="snap-start">
              <button type="button" onClick={() => startPlayNow({ game: g }, user?.displayName)}
                className="group relative block h-[164px] w-[210px] overflow-hidden rounded-[12px] border border-white/10 text-left transition-all duration-300 hover:-translate-y-1 focus-visible:-translate-y-1"
                style={{ boxShadow: `0 18px 40px -26px ${b.hex}` }}>
                <span aria-hidden className="absolute inset-0 bg-cover bg-center transition-transform duration-700 group-hover:scale-110" style={{ backgroundImage: `url(${b.art})` }} />
                <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-obsidian from-[18%] via-obsidian/70 via-[48%] to-transparent" />
                <span aria-hidden className="absolute inset-x-0 bottom-0 h-[2px] origin-left scale-x-0 transition-transform duration-500 group-hover:scale-x-100" style={{ background: b.hex }} />
                <span className="absolute inset-x-0 bottom-0 p-3.5">
                  <span className="block truncate text-[9.5px] font-semibold uppercase tracking-[0.18em]" style={{ color: b.hex }}>{b.kind}</span>
                  <span className="mt-1 flex items-center justify-between gap-2">
                    <span className="font-display text-[22px] font-extrabold text-premium">{b.short}</span>
                    <span className="grid size-7 place-items-center rounded-full bg-white/10 text-premium opacity-0 backdrop-blur transition-all duration-300 group-hover:opacity-100" style={{ background: b.hex }}>
                      <svg viewBox="0 0 12 12" className="ml-0.5 size-2.5" aria-hidden><path d="M2 1l9 5-9 5z" fill="currentColor" /></svg>
                    </span>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------------------------------------------------------------- history */
type Filter = 'all' | 'win' | 'loss';
function dayLabel(v?: string | null) {
  if (!v) return 'Earlier';
  const d = new Date(v); const t = new Date();
  const k = (x: Date) => x.toDateString();
  if (k(d) === k(t)) return 'Today';
  const y = new Date(t); y.setDate(t.getDate() - 1);
  if (k(d) === k(y)) return 'Yesterday';
  return d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });
}
export function HistoryFilter({ value, onChange, rec }: { value: Filter; onChange: (f: Filter) => void; rec: Record_ }) {
  const opts: { id: Filter; label: string; n: number }[] = [{ id: 'all', label: 'All', n: rec.results.length }, { id: 'win', label: 'Wins', n: rec.wins }, { id: 'loss', label: 'Losses', n: rec.losses }];
  return (
    <div role="tablist" aria-label="Filter results" className="inline-flex rounded-full border border-line bg-white/[0.02] p-1">
      {opts.map((o) => (
        <button key={o.id} role="tab" type="button" aria-selected={value === o.id} onClick={() => onChange(o.id)}
          className={clsx('inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[10.5px] font-semibold uppercase tracking-[0.14em] transition-colors', value === o.id ? 'bg-premium text-obsidian' : 'text-muted hover:text-premium')}>
          {o.label}<span className={clsx('font-num text-[12px]', value === o.id ? 'text-obsidian/60' : 'text-titanium/50')}>{o.n}</span>
        </button>
      ))}
    </div>
  );
}
/** Groups matches by day, preserving order. */
export function groupByDay(list: Match[]) {
  const out: { label: string; items: Match[] }[] = [];
  for (const m of list) {
    const l = dayLabel(m.startedAt);
    const last = out[out.length - 1];
    if (last && last.label === l) last.items.push(m); else out.push({ label: l, items: [m] });
  }
  return out;
}
export type { Filter as HistoryFilterValue };

/* ---------------------------------------------------------------- stat tile */
export function StatTile({ label, value, sub, accent, visual, to }: { label: string; value: ReactNode; sub?: ReactNode; accent: string; visual?: ReactNode; to?: string }) {
  const inner = (
    <>
      <span aria-hidden className="absolute inset-x-0 top-0 h-px" style={{ background: `linear-gradient(90deg, transparent, ${accent}, transparent)` }} />
      <span aria-hidden className="absolute -right-10 -top-10 size-32 rounded-full opacity-25 blur-3xl transition-opacity duration-500 group-hover:opacity-45" style={{ background: accent }} />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="eyebrow !text-[10px]">{label}</div>
          <div className="mt-2.5 font-num text-[36px] font-semibold leading-none text-premium sm:text-[40px]">{value}</div>
        </div>
        {visual}
      </div>
      {sub && <div className="relative mt-3 truncate text-[11.5px] text-muted">{sub}</div>}
    </>
  );
  const cls = 'dash-glass group relative block overflow-hidden rounded-[14px] p-4 transition-all duration-300 hover:-translate-y-0.5 sm:p-5';
  return to ? <Link to={to} className={cls}>{inner}</Link> : <div className={cls}>{inner}</div>;
}

export { CountUp };
