/** Shared data layer and small UI parts for the dashboard money views: activity feed, CSV export, filters, daily P/L chart. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { errMsg, isNotReady } from '../../lib/arena';

/* ------------------------------------------------------------------ kinds */
export type KindGroup = 'entry' | 'payout' | 'refund' | 'bonus' | 'tournament' | 'deposit' | 'withdrawal' | 'other';
export const GROUP_LABEL: Record<KindGroup, string> = { entry: 'Entries', payout: 'Payouts', refund: 'Refunds', bonus: 'Bonuses', tournament: 'Tournaments', deposit: 'Deposits', withdrawal: 'Withdrawals', other: 'Other' };
export const GROUP_COLOR: Record<KindGroup, string> = { entry: 'var(--px-acc)', payout: '#34d399', refund: '#9DB2CC', bonus: 'var(--px-acc)', tournament: 'var(--px-acc)', deposit: '#00FFA3', withdrawal: '#f87171', other: '#8A94A6' };

export function kindGroup(kind?: string | null): KindGroup {
  const k = String(kind ?? '').toLowerCase();
  if (k.includes('tournament')) return 'tournament';
  if (k.includes('refund')) return 'refund';
  if (k.startsWith('deposit') || k === 'sweep') return 'deposit';
  if (k.startsWith('withdraw')) return 'withdrawal';
  if (k.endsWith('entry') || k.endsWith('stake')) return 'entry';
  if (k.endsWith('win') || k.endsWith('payout') || k.includes('prize')) return 'payout';
  if (k === 'signup' || k === 'daily' || k.includes('bonus') || k.includes('topup') || k.includes('adjust')) return 'bonus';
  return 'other';
}
export const isPlayGroup = (g: KindGroup) => g === 'entry' || g === 'payout' || g === 'refund' || g === 'tournament';
export const kindLabel = (kind?: string | null) => { const s = String(kind ?? 'transaction').replace(/[-_]/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };

/* ------------------------------------------------------------------ rows */
export interface ActivityRow {
  id: string; kind: string; label: string; group: KindGroup; amount: number; balanceAfter: number | null; createdAt: string | null; memo: string;
  status: string; agentId: string | null; agentName: string | null; matchId: string | null; game: string | null; signature: string | null; cluster: string | null; address: string | null;
}
export interface ActivitySummary { inflow: number; outflow: number; net: number; count: number; counts?: { all: number; settled: number; pending: number; failed: number }; byAgent: { agentId: string | null; name: string; inflow: number; outflow: number; net: number; count: number; wins?: number; entries?: number }[] }

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const str = (v: unknown) => (v == null || v === '' ? null : String(v));

export function normRow(r: any): ActivityRow {
  const kind = String(r?.kind ?? r?.type ?? 'transaction');
  const ref = typeof r?.ref === 'string' ? r.ref : '';
  const refMatch = /^(?:match|m)[:#-]?(\d+)/i.exec(ref)?.[1];
  return {
    id: String(r?.id ?? `${kind}-${r?.createdAt ?? Math.random()}`), kind, label: String(r?.label ?? kindLabel(kind)), group: kindGroup(kind),
    amount: num(r?.amount ?? r?.delta ?? r?.acAmount), balanceAfter: r?.balanceAfter != null ? num(r.balanceAfter) : r?.balance_after != null ? num(r.balance_after) : null,
    createdAt: r?.createdAt ?? r?.created_at ?? null, memo: String(r?.memo ?? r?.description ?? ''),
    status: String(r?.status ?? 'settled').toLowerCase(), agentId: str(r?.agentId ?? r?.agent?.id), agentName: str(r?.agentName ?? r?.agent?.name),
    matchId: str(r?.matchId ?? r?.match?.id ?? refMatch), game: str(r?.game ?? r?.match?.game),
    signature: str(r?.signature ?? r?.txSignature ?? r?.chain?.signature), cluster: str(r?.cluster ?? r?.chain?.cluster), address: str(r?.address),
  };
}

export function summarise(rows: ActivityRow[]): ActivitySummary {
  const by = new Map<string, ActivitySummary['byAgent'][number]>();
  let inflow = 0, outflow = 0;
  for (const r of rows) {
    if (r.amount > 0) inflow += r.amount; else outflow += -r.amount;
    const key = r.agentId ?? r.agentName ?? '';
    if (!key) continue;
    const e = by.get(key) ?? { agentId: r.agentId, name: r.agentName ?? 'Agent', inflow: 0, outflow: 0, net: 0, count: 0 };
    if (r.amount > 0) e.inflow += r.amount; else e.outflow += -r.amount;
    e.net += r.amount; e.count += 1; by.set(key, e);
  }
  return { inflow, outflow, net: inflow - outflow, count: rows.length, byAgent: [...by.values()].sort((a, b) => b.net - a.net) };
}

function normSummary(s: any): ActivitySummary | null {
  if (!s || typeof s !== 'object') return null;
  const src = Array.isArray(s.byAgent) ? s.byAgent : s.byAgent && typeof s.byAgent === 'object' ? Object.entries(s.byAgent).map(([k, v]: [string, any]) => ({ agentId: k, ...(typeof v === 'object' ? v : { net: v }) })) : [];
  const byAgent = src.map((a: any) => {
    const inflow = num(a.inflow ?? a.in), outflow = Math.abs(num(a.outflow ?? a.out));
    return { agentId: str(a.agentId ?? a.id), name: String(a.name ?? a.agentName ?? 'Agent'), inflow, outflow, net: a.net != null ? num(a.net) : inflow - outflow, count: num(a.count), wins: a.wins != null ? num(a.wins) : undefined, entries: a.entries != null ? num(a.entries) : undefined };
  });
  const inflow = num(s.inflow), outflow = Math.abs(num(s.outflow));
  const c = s.counts && typeof s.counts === 'object' ? { all: num(s.counts.all), settled: num(s.counts.settled), pending: num(s.counts.pending), failed: num(s.counts.failed) } : undefined;
  return { inflow, outflow, net: s.net != null ? num(s.net) : inflow - outflow, count: num(s.count), counts: c, byAgent };
}

/** Unified activity feed with cursor paging. Falls back to /me/transactions when /me/activity is not available yet. */
export function useActivity(pageSize = 100) {
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [serverSummary, setSummary] = useState<ActivitySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const legacy = useRef(false);
  const alive = useRef(true);
  // reset on (re)mount: React StrictMode runs mount, cleanup, mount, and a stale `false` would drop every response
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const fetchPage = useCallback(async (before?: string) => {
    const qs = `limit=${pageSize}${before ? `&before=${encodeURIComponent(before)}` : ''}`;
    if (!legacy.current) {
      try {
        const r = await api<any>(`/me/activity?${qs}`);
        const list: any[] = Array.isArray(r) ? r : r?.items ?? r?.rows ?? r?.activity ?? [];
        return { list, summary: normSummary(r?.summary), next: r?.nextBefore ?? r?.next ?? null };
      } catch (e) { if (!isNotReady(e)) throw e; legacy.current = true; }
    }
    const r = await api<any>(`/me/transactions?${qs}`);
    const list: any[] = Array.isArray(r) ? r : r?.transactions ?? r?.items ?? [];
    return { list, summary: null, next: null };
  }, [pageSize]);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const p = await fetchPage();
      if (!alive.current) return;
      setRows(p.list.map(normRow)); setSummary(p.summary); setHasMore(p.list.length >= pageSize); setError(null);
    } catch (e) { if (alive.current) setError(errMsg(e)); } finally { if (alive.current) setLoading(false); }
  }, [fetchPage, pageSize]);
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, 30000); return () => clearInterval(t); }, [load]);

  const loadMore = async () => {
    const last = rows[rows.length - 1]; if (!last) return;
    setMore(true);
    try {
      const p = await fetchPage(last.id.replace(/^\D+/, '') || last.id);
      const fresh = p.list.map(normRow);
      setRows((cur) => { const seen = new Set(cur.map((r) => r.id)); return [...cur, ...fresh.filter((r) => !seen.has(r.id))]; });
      setHasMore(p.list.length >= pageSize);
    } catch (e) { setError(errMsg(e)); } finally { setMore(false); }
  };
  return { rows, serverSummary, loading, error, more, hasMore, loadMore, reload: () => load(true), legacy: legacy.current };
}

/* ------------------------------------------------------------------ status */
export type StatusBucket = 'settled' | 'pending' | 'failed';
export function statusBucket(s?: string | null): StatusBucket {
  const k = String(s ?? '').toLowerCase();
  if (/(fail|reject|declin|cancel|error|expired)/.test(k)) return 'failed';
  if (/(detect|verif|sweeping|request|queue|process|pend|submit|await)/.test(k)) return 'pending';
  return 'settled';
}
export const BUCKET_LABEL: Record<StatusBucket, string> = { settled: 'Settled', pending: 'Pending', failed: 'Failed' };
export const BUCKET_COLOR: Record<StatusBucket, string> = { settled: '#34d399', pending: '#FFB020', failed: '#f87171' };

/** Small segmented tabs: All, Settled, Pending, Failed, each with a count. */
export function StatusTabs({ value, onChange, counts }: { value: StatusBucket | 'all'; onChange: (v: StatusBucket | 'all') => void; counts: Record<StatusBucket | 'all', number> }) {
  const tabs: (StatusBucket | 'all')[] = ['all', 'settled', 'pending', 'failed'];
  return (
    <div role="tablist" aria-label="Status" className="dash-scroll inline-flex max-w-full gap-0.5 overflow-x-auto rounded-full border border-line bg-white/[0.03] p-0.5">
      {tabs.map((t) => (
        <button key={t} type="button" role="tab" aria-selected={value === t} onClick={() => onChange(t)}
          className={clsx('inline-flex h-[calc(var(--dash-ctl,38px)-8px)] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[12.5px] font-semibold transition-colors', value === t ? 'bg-molten text-obsidian' : 'text-titanium/80 hover:bg-white/[0.05] hover:text-premium')}>
          {t === 'all' ? 'All' : BUCKET_LABEL[t]}
          <span className={clsx('rounded-full px-1.5 font-num text-[11px]', value === t ? 'bg-black/25' : 'bg-white/[0.07] text-muted')}>{counts[t] ?? 0}</span>
        </button>
      ))}
    </div>
  );
}
export function bucketCounts<T>(list: T[], get: (x: T) => string): Record<StatusBucket | 'all', number> {
  const c = { all: list.length, settled: 0, pending: 0, failed: 0 };
  list.forEach((x) => { c[statusBucket(get(x))]++; });
  return c;
}

/* ------------------------------------------------------------------ helpers */
export function dayLabel(iso: string | null) {
  if (!iso) return 'Earlier';
  const d = new Date(iso), t = new Date();
  const sod = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((sod(t) - sod(d)) / 86_400_000);
  return diff <= 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === t.getFullYear() ? undefined : 'numeric' });
}
export function groupByDayRows<T extends { createdAt: string | null }>(list: T[]) {
  const out: { label: string; items: T[] }[] = [];
  for (const r of list) { const label = dayLabel(r.createdAt); const g = out[out.length - 1]; if (g && g.label === label) g.items.push(r); else out.push({ label, items: [r] }); }
  return out;
}
export const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
export const fmtDateTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

export function downloadCsv(filename: string, header: string[], lines: (string | number | null | undefined)[][]) {
  const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = [header, ...lines].map((l) => l.map(esc).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ------------------------------------------------------------------ UI */
export function Chip({ children, color = '#8A94A6', className }: { children: ReactNode; color?: string; className?: string }) {
  return <span className={clsx('inline-flex h-6 items-center whitespace-nowrap rounded-full border px-2.5 text-[10.5px] font-semibold uppercase tracking-[0.12em]', className)} style={{ color, borderColor: `color-mix(in srgb, ${color} 33%, transparent)`, background: `color-mix(in srgb, ${color} 8%, transparent)` }}>{children}</span>;
}

export function FilterPills<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { id: T; label: string; count?: number }[]; label: string }) {
  return (
    <div role="group" aria-label={label} className="dash-scroll flex max-w-full gap-1 overflow-x-auto pb-0.5">
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}
          className={clsx('inline-flex h-[calc(var(--dash-ctl,38px)-8px)] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[12.5px] font-semibold transition-colors',
            value === o.id ? 'border-molten bg-molten/15 text-premium' : 'border-line text-titanium/80 hover:border-molten/40 hover:text-premium')}>
          {o.label}{o.count != null && <span className="font-num text-[11px] text-muted">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function CsvButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} className="dash-btn">
    <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden><path d="M8 1.5v8m0 0L5 6.5m3 3 3-3M2.5 11.5v2h11v-2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>Export CSV</button>;
}

export function MiniStat({ label, value, sub, accent }: { label: string; value: ReactNode; sub?: ReactNode; accent?: string }) {
  return (
    <div className="dash-card px-[var(--dash-pad)] py-3.5">
      <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">{label}</div>
      <div className={clsx('mt-1.5 truncate font-num dz-kpi font-semibold leading-none tracking-tight', !accent && 'text-premium')} style={accent ? { color: accent } : undefined}>{value}</div>
      {sub && <div className="mt-1.5 text-[12px] leading-snug text-muted">{sub}</div>}
    </div>
  );
}

/** Daily net bars for the last N days. Real rows only; days with no activity render as an empty slot. */
export function DailyNetChart({ rows, days = 14, height = 150 }: { rows: ActivityRow[]; days?: number; height?: number }) {
  const buckets: { key: string; label: string; v: number }[] = [];
  for (let i = days - 1; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); buckets.push({ key: d.toDateString(), label: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), v: 0 }); }
  let seen = 0;
  for (const r of rows) { if (!r.createdAt || !isPlayGroup(r.group)) continue; const b = buckets.find((x) => x.key === new Date(r.createdAt!).toDateString()); if (b) { b.v += r.amount; seen++; } }
  if (!seen) return <div style={{ height }} className="grid place-items-center text-center text-[13px] text-muted">Your daily profit and loss appears after your first matches.</div>;
  const max = Math.max(1, ...buckets.map((b) => Math.abs(b.v)));
  const half = height / 2;
  return (
    <div>
      <div className="relative flex items-stretch gap-1.5" style={{ height }}>
        <span aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-line" />
        {buckets.map((b) => {
          const h = Math.max(b.v ? 3 : 0, (Math.abs(b.v) / max) * (half - 6));
          return (
            <div key={b.key} className="group relative flex-1" title={`${b.label}: ${b.v > 0 ? '+' : ''}${b.v.toLocaleString()} IDLE`}>
              <span className="absolute inset-x-0.5 rounded-[3px] transition-opacity group-hover:opacity-80" style={{ height: h, [b.v >= 0 ? 'bottom' : 'top']: half, background: b.v >= 0 ? 'linear-gradient(0deg,#34d39988,#34d399)' : 'linear-gradient(180deg,#f8717188,#f87171)' } as any} />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex justify-between text-[10.5px] text-muted"><span>{buckets[0].label}</span><span>{buckets[Math.floor(days / 2)].label}</span><span>Today</span></div>
    </div>
  );
}
