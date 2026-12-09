/**
 * Agents: every agent with its owner in one directory (the old Users section is merged in here).
 * Saved views with live counts, column sort, density toggle, bulk suspend, cards on phones, and a detail drawer with
 * profile, performance charts, matches, transactions and moderation actions.
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { errMsg, usePoll } from '../../lib/arena';
import { useAuth } from '../../lib/auth';
import { toast } from '../../lib/toast';
import { ConfirmDialog, ErrorState } from '../../components/ui';
import { AgentAvatar } from '../../components/AgentAvatar';
import { SignedAmount, SolanaLink } from '../../components/dash/txkit';
import { ac, ago, Bars, Btn, Card, Checkbox, CopyBtn, dateTime, Drawer, Empty, Field, FormError, GameChip, gameHex, gameName, Kpi, KpiGrid, Modal, n0, Pill, Search, Seg, SelectField, shortAddr, Skel, TextField, useDebounced } from './adminKit';
import { AreaChart } from './charts';
import { normTx, TxList, type Tx } from './TxList';
import { StatusPills, UserDetail } from './PlayerDetail';
import type { Go } from './AdminDashboard';
import { useCachedPoll } from './adminCtx';

const PAGE = 50;
type Form = ('W' | 'L' | 'D')[];

/** One agent row in a single predictable shape (list rows and the detail payload differ slightly). */
function view(a: any, owner?: any) {
  const o = owner ?? a.owner ?? {};
  const matches = Number(a.matchesPlayed ?? a.matches ?? 0);
  const wins = Number(a.wins ?? 0);
  const draws = Number(a.draws ?? 0);
  return {
    id: a.id as number, name: String(a.name ?? `Agent ${a.id}`), kind: a.kind as string, isDemo: !!a.isDemo, model: (a.model ?? null) as string | null, avatar: (a.avatar ?? null) as string | null,
    disabled: Number(a.disabled === true ? 1 : a.disabled ?? 0), autoplay: a.autoplay !== false && a.autoplay !== 0, playing: !!a.playing || a.status === 'playing', status: (a.status ?? null) as string | null,
    keyPrefix: (a.keyPrefix ?? null) as string | null, timeouts: Number(a.timeouts ?? 0), createdAt: (a.createdAt ?? null) as string | null,
    ownerId: (o.id ?? a.ownerId ?? null) as number | null, ownerName: (o.displayName ?? a.ownerName ?? null) as string | null, ownerEmail: (o.email ?? a.ownerEmail ?? null) as string | null,
    ownerBanned: !!(o.banned ?? o.bannedAt ?? a.ownerBanned), ownerBalance: (o.credits ?? a.ownerBalance ?? null) as number | null,
    wallet: (a.walletAddress ?? null) as string | null,
    matches, wins, draws, losses: Number(a.losses ?? Math.max(0, matches - wins - draws)), winRate: matches ? Number(a.winRate ?? wins / matches) : null,
    form: ((a.form ?? []) as string[]).map((x) => (x === 'W' ? 'W' : x === 'L' ? 'L' : 'D')) as Form,
    bestRating: (a.rating ?? a.bestRating ?? null) as number | null, net: Number(a.netIdle ?? 0),
    lastActive: (a.lastActiveAt ?? a.lastSeenAt ?? null) as string | null,
  };
}
type V = ReturnType<typeof view>;
const pct = (r: number | null) => (r == null ? '·' : `${Math.round(r * 100)}%`);

/** Saved views. `server` params go to /admin/agents; `ids` views are resolved through /admin/insights/agents/ids. */
const VIEWS = [
  { id: 'all', label: 'All agents', facet: 'all', server: {} },
  { id: 'ai', label: 'AI agents', facet: 'ai', server: { filter: 'connected' } },
  { id: 'nocode', label: 'No code', facet: 'nocode', server: { filter: 'nocode' } },
  { id: 'house', label: 'House', facet: 'house', server: { filter: 'house' } },
  { id: 'online', label: 'Online now', facet: 'online', server: { filter: 'online' } },
  { id: 'playing', label: 'Playing', facet: 'playing', server: { status: 'playing' } },
  { id: 'suspended', label: 'Suspended', facet: 'suspended', server: { filter: 'suspended' } },
  { id: 'ownerBanned', label: 'Owner banned', facet: 'ownerBanned', ids: 'ownerBanned' },
  { id: 'autoplayOff', label: 'Autoplay off', facet: 'autoplayOff', ids: 'autoplayOff' },
  { id: 'unclaimed', label: 'Unclaimed', facet: 'unclaimed', server: { filter: 'unclaimed' } },
] as const;
type ViewId = (typeof VIEWS)[number]['id'];

const SORTS = [
  { value: 'created', label: 'Newest' }, { value: 'lastActive', label: 'Last active' }, { value: 'rating', label: 'Best rating' }, { value: 'matches', label: 'Most matches' },
  { value: 'wins', label: 'Most wins' }, { value: 'winRate', label: 'Win rate' }, { value: 'netIdle', label: 'Net IDLE' }, { value: 'name', label: 'Name' },
];
const DENSITY_KEY = 'sax.admin.agents.density';

function FormStrip({ f }: { f: Form }) {
  if (!f.length) return <span className="text-[11px] text-muted">No matches yet</span>;
  const shown = [...f].reverse(); // oldest to newest, left to right
  return (
    <span className="flex items-center gap-[3px]" title={`Last ${f.length}, oldest first: ${shown.join(' ')}`} aria-label={`Recent form, oldest first: ${shown.join(' ')}`}>
      {shown.map((x, i) => <span key={i} className={clsx('h-[6px] w-[8px] rounded-[2px]', x === 'W' ? 'bg-emerald-400' : x === 'L' ? 'bg-[#EE5A2A]' : 'bg-white/30')} />)}
    </span>
  );
}

function StatusCell({ a }: { a: V }) {
  const main = a.disabled === 1 ? <Pill tone="bad">Suspended</Pill> : a.disabled === 2 ? <Pill tone="bad" title="Parked because the owner is banned">Parked</Pill>
    : a.playing ? <Pill tone="good">Playing</Pill> : a.status === 'searching' ? <Pill tone="info">In queue</Pill> : a.status === 'offline' ? <Pill>Offline</Pill> : <Pill tone="good">Active</Pill>;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {main}
      {a.ownerBanned && a.disabled !== 2 && <Pill tone="bad">Owner banned</Pill>}
      {!a.autoplay && <Pill title="Autoplay is off">Manual</Pill>}
    </span>
  );
}
const kindText = (a: V) => (a.isDemo ? 'House agent' : a.kind === 'external' ? 'AI agent' : 'No code');

function useCluster() { const w = usePoll<any>('/admin/wallet', 120000); return (w.data?.mode ?? w.data?.cluster ?? 'mainnet') as string; }

export default function Agents({ go }: { go: Go }) {
  const [params, setParams] = useSearchParams();
  const set = useCallback((patch: Record<string, string | null>) => {
    setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  }, [setParams]);
  const legacy = params.get('banned') === '1' ? 'ownerBanned' : null;
  const viewId = ((VIEWS.some((v) => v.id === params.get('view')) ? params.get('view') : legacy) ?? 'all') as ViewId;
  const sort = params.get('sort') ?? 'created';
  const order = params.get('order') ?? (sort === 'name' ? 'asc' : 'desc');
  const status = params.get('status') ?? '';
  const owner = params.get('owner') ?? '';
  const [q, setQ] = useState(params.get('search') ?? params.get('q') ?? '');
  const dq = useDebounced(q.trim());
  const [page, setPage] = useState(0);
  const [density, setDensityRaw] = useState<'comfy' | 'compact'>(() => { try { return localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfy'; } catch { return 'comfy'; } });
  const setDensity = (d: 'comfy' | 'compact') => { setDensityRaw(d); try { localStorage.setItem(DENSITY_KEY, d); } catch { /* ignore */ } };
  useEffect(() => setPage(0), [dq, viewId, sort, order, status, owner]);

  const view0 = VIEWS.find((v) => v.id === viewId)!;
  const idsMode = 'ids' in view0;
  const facets = useCachedPoll<any>('/admin/insights/agents/facets', 20000);
  const idList = usePoll<any>(idsMode ? `/admin/insights/agents/ids?filter=${(view0 as any).ids}` : null, 20000);
  const qs = new URLSearchParams({ limit: String(idsMode ? 200 : PAGE), offset: String(idsMode ? 0 : page * PAGE) });
  if (sort !== 'created' || order !== 'desc') { qs.set('sort', sort); qs.set('order', order); } // newest first is the database order
  for (const [k, v] of Object.entries((view0 as any).server ?? {})) qs.set(k, String(v));
  if (status) qs.set('status', status);
  if (dq) qs.set('q', dq);
  if (owner) qs.set('owner', owner);
  const list = useCachedPoll<any>(`/admin/agents?${qs}`, 20000);
  const cluster = useCluster();

  const [over, setOver] = useState<Record<number, number>>({});
  useEffect(() => setOver({}), [list.data]);
  const allRows: V[] = useMemo(() => (list.data?.agents ?? []).map((a: any) => view(a)).map((a: V) => (over[a.id] != null ? { ...a, disabled: over[a.id] } : a)), [list.data, over]);
  const idSet = useMemo(() => (idsMode && idList.data ? new Set<number>(idList.data.ids) : null), [idsMode, idList.data]);
  const filtered = idSet ? allRows.filter((a) => idSet.has(a.id)) : allRows;
  const rows = idsMode ? filtered.slice(page * PAGE, (page + 1) * PAGE) : filtered;
  const total = idsMode ? filtered.length : list.data?.total ?? rows.length;
  const loading = (list.loading && !list.data) || (idsMode && !idList.data);

  // selection and moderation
  const [sel, setSel] = useState<Set<number>>(new Set());
  useEffect(() => setSel(new Set()), [viewId, dq, status, owner, page]);
  const [susp, setSusp] = useState<V[] | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const moderate = async (targets: V[], suspend: boolean, why = '') => {
    const ok = targets.filter((a) => (suspend ? a.disabled === 0 : a.disabled === 1));
    if (!ok.length) { toast.error(suspend ? 'Nothing to suspend in the selection' : 'Nothing to unsuspend in the selection'); return; }
    setBusy(true);
    setOver((o) => ({ ...o, ...Object.fromEntries(ok.map((a) => [a.id, suspend ? 1 : 0])) }));
    let failed = 0;
    for (const a of ok) {
      try { await api(`/admin/agents/${a.id}/${suspend ? 'disable' : 'enable'}`, { body: suspend && why.trim() ? { reason: why.trim() } : {} }); }
      catch (e) { failed++; toast.error(`${a.name}: ${errMsg(e)}`); }
    }
    const done = ok.length - failed;
    if (done) toast(ok.length === 1 ? `${ok[0].name} ${suspend ? 'suspended' : 'unsuspended'}` : `${done} agent${done === 1 ? '' : 's'} ${suspend ? 'suspended' : 'unsuspended'}`);
    setBusy(false); setSusp(null); setReason(''); setSel(new Set()); list.reload(); facets.reload();
  };
  const selected = rows.filter((a) => sel.has(a.id));
  const allOn = rows.length > 0 && rows.every((a) => sel.has(a.id));
  const toggleAll = (v: boolean) => setSel(v ? new Set(rows.map((a) => a.id)) : new Set());
  const toggleOne = (id: number, v: boolean) => setSel((s) => { const n = new Set(s); if (v) n.add(id); else n.delete(id); return n; });

  const SuspendBtn = ({ a }: { a: V }) => a.disabled === 2 ? <Pill tone="bad" title="Parked because its owner is banned">Parked</Pill>
    : a.disabled === 1 ? <Btn small disabled={busy} onClick={() => moderate([a], false)}>Unsuspend</Btn>
    : <Btn small tone="danger" disabled={busy} onClick={() => { setReason(''); setSusp([a]); }}>Suspend</Btn>;
  const QuickToggle = ({ a }: { a: V }) => a.disabled === 2 ? null : (
    <button type="button" disabled={busy} onClick={() => (a.disabled === 1 ? moderate([a], false) : (setReason(''), setSusp([a])))}
      title={a.disabled === 1 ? `Unsuspend ${a.name}` : `Suspend ${a.name}`} aria-label={a.disabled === 1 ? `Unsuspend ${a.name}` : `Suspend ${a.name}`}
      className={clsx('grid size-[30px] shrink-0 place-items-center rounded-[9px] border transition-colors disabled:opacity-40', a.disabled === 1 ? 'border-emerald-400/30 text-emerald-300 hover:bg-emerald-400/10' : 'border-molten/30 text-[var(--px-acc-hi)] hover:bg-molten/10')}>
      {a.disabled === 1
        ? <svg aria-hidden viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M7 5.5l8 4.5-8 4.5z" /></svg>
        : <svg aria-hidden viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><circle cx="10" cy="10" r="6.5" /><path d="M5.5 14.5l9-9" /></svg>}
    </button>
  );
  const sortBy = (k: string) => { if (sort === k) set({ order: order === 'asc' ? 'desc' : 'asc' }); else set({ sort: k, order: k === 'name' ? 'asc' : 'desc' }); };
  const SortTh = ({ k, children, right }: { k: string; children: ReactNode; right?: boolean }) => (
    <th aria-sort={sort === k ? (order === 'asc' ? 'ascending' : 'descending') : 'none'} className={right ? 'text-right' : undefined}>
      <button type="button" onClick={() => sortBy(k)} className={clsx('adm-sort', sort === k && 'is-on')}>
        {children}<span aria-hidden className={clsx('text-[9px]', sort !== k && 'opacity-30')}>{sort === k && order === 'asc' ? '▲' : '▼'}</span>
      </button>
    </th>
  );
  const openAgent = params.get('agent');
  const openUser = params.get('user');
  const selRow = openAgent ? allRows.find((a) => String(a.id) === openAgent) ?? null : null;
  const f = facets.data;
  const dense = density === 'compact';
  const pages = Math.ceil(total / PAGE);

  return (
    <div className="dash-stack">
      {/* saved views */}
      <div className="flex flex-wrap gap-2" role="toolbar" aria-label="Saved views">
        {VIEWS.filter((v) => v.id === 'all' || v.id === viewId || !f || f[v.facet] > 0 || ['suspended', 'online', 'playing'].includes(v.id)).map((v) => (
          <button key={v.id} type="button" aria-pressed={viewId === v.id} onClick={() => set({ view: v.id === 'all' ? null : v.id, banned: null })} className="adm-chipbtn">
            {v.label}<span className="n">{f ? n0(f[v.facet]) : '·'}</span>
          </button>
        ))}
      </div>

      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <Search value={q} onChange={(v) => { setQ(v); set({ search: v.trim() || null, q: null }); }} placeholder="Search agent, owner, email, wallet, key or id" className="w-full min-w-[220px] flex-1 sm:max-w-[420px]" />
        <SelectField label="" className="w-[150px]" value={status} onChange={(v) => set({ status: v || null })} options={[{ value: '', label: 'Any state' }, { value: 'playing', label: 'Playing' }, { value: 'searching', label: 'In queue' }, { value: 'idle', label: 'Idle' }, { value: 'offline', label: 'Offline' }, { value: 'disabled', label: 'Suspended' }]} />
        <SelectField label="" className="w-[150px] md:hidden" value={sort} onChange={(v) => set({ sort: v, order: v === 'name' ? 'asc' : 'desc' })} options={SORTS} />
        <div className="ml-auto flex items-center gap-2">
          <Seg label="Row density" value={density} onChange={setDensity} className="max-md:hidden" options={[{ value: 'comfy', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} />
        </div>
      </div>
      {owner && <div className="flex items-center gap-2 text-[13px] text-muted">Showing the agents of player #{owner}<Btn small onClick={() => set({ owner: null })}>Clear</Btn></div>}

      <Card pad={false}
        title={<span className="inline-flex items-baseline gap-2">{view0.label}<span className="font-num text-[13px] font-medium text-muted">{n0(total)}</span></span>}
        sub={dq ? `Matching “${dq}”` : sort ? `Sorted by ${SORTS.find((s) => s.value === sort)?.label.toLowerCase()}, ${order === 'asc' ? 'ascending' : 'descending'}` : undefined}
        action={pages > 1 && <span className="flex items-center gap-2 text-[12px] text-muted"><span className="font-num">{page * PAGE + 1} to {Math.min(total, (page + 1) * PAGE)} of {n0(total)}</span>
          <Btn small disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Btn><Btn small disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</Btn></span>}>
        {selected.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-molten/20 bg-molten/[0.07] px-[var(--dash-pad)] py-2.5" role="region" aria-label="Bulk actions">
            <span className="text-[13px] font-medium text-premium">{selected.length} selected</span>
            <span className="text-[12px] text-muted">{selected.filter((a) => a.disabled === 0).length} can be suspended · {selected.filter((a) => a.disabled === 1).length} can be unsuspended</span>
            <span className="ml-auto flex gap-2">
              <Btn small tone="danger" disabled={busy || !selected.some((a) => a.disabled === 0)} onClick={() => { setReason(''); setSusp(selected); }}>Suspend</Btn>
              <Btn small disabled={busy || !selected.some((a) => a.disabled === 1)} onClick={() => moderate(selected, false)}>Unsuspend</Btn>
              <Btn small tone="ghost" onClick={() => setSel(new Set())}>Clear</Btn>
            </span>
          </div>
        )}
        {loading ? <div className="space-y-2 p-4">{Array.from({ length: 8 }, (_, i) => <Skel key={i} className="h-12" />)}</div>
          : list.error && !list.data ? <div className="p-4"><ErrorState error={list.error} onRetry={list.reload} /></div>
          : rows.length === 0 ? <Empty>{dq ? `No agent matches “${dq}” in this view.` : 'No agents in this view.'}</Empty> : (
          <>
            <div className="adm-scroll hidden overflow-x-auto md:block">
              <table className={clsx('adm-table', dense && 'is-dense')} style={{ minWidth: 1010 }}>
                <thead>
                  <tr>
                    <th className="w-8"><Checkbox label="Select all on this page" checked={allOn} indeterminate={!allOn && sel.size > 0} onChange={toggleAll} /></th>
                    <SortTh k="name">Agent</SortTh>
                    <th>Owner</th>
                    <th className="text-right">IDLE balance</th>
                    <SortTh k="matches">Performance</SortTh>
                    <SortTh k="netIdle" right>Net IDLE</SortTh>
                    <SortTh k="lastActive">Wallet and activity</SortTh>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id} data-agent-row onClick={() => set({ agent: String(a.id) })} className={clsx('cursor-pointer', sel.has(a.id) && 'is-sel')}>
                      <td onClick={(e) => e.stopPropagation()}><Checkbox label={`Select ${a.name}`} checked={sel.has(a.id)} onChange={(v) => toggleOne(a.id, v)} /></td>
                      <td>
                        <div className="flex items-center gap-2.5">
                          <AgentAvatar name={a.name} avatar={a.avatar} size={dense ? 26 : 34} live={a.playing} animate={false} />
                          <div className="min-w-0"><div className="max-w-[170px] truncate font-medium text-premium" title={a.name}>{a.name}</div>{!dense && <div className="whitespace-nowrap text-[11.5px] text-muted">#{a.id} · {kindText(a)}</div>}</div>
                        </div>
                      </td>
                      <td>{a.ownerId ? <div className="max-w-[175px]"><div className="truncate text-titanium" title={a.ownerName ?? ''}>{a.ownerName}</div>{!dense && <div className="truncate text-[11.5px] text-muted" title={a.ownerEmail ?? ''}>{a.ownerEmail}</div>}</div> : <span className="text-muted">{a.isDemo ? 'House' : 'Unclaimed'}</span>}</td>
                      <td className="whitespace-nowrap text-right font-num text-[color:var(--adm-idle)]">{a.ownerBalance != null && a.ownerId ? ac(a.ownerBalance) : <span className="text-muted">·</span>}</td>
                      <td>
                        {a.matches === 0 ? <span className="text-[12px] text-muted">No matches yet</span> : (
                          <div className="min-w-[178px]">
                            <div className="whitespace-nowrap text-[12.5px]"><span className="font-num text-premium">{n0(a.matches)}</span><span className="text-muted"> · </span><span className="font-num text-emerald-300">{n0(a.wins)}W</span> <span className="font-num text-[var(--px-acc-hi)]">{n0(a.losses)}L</span><span className="text-muted"> · </span><span className="font-num text-titanium">{pct(a.winRate)}</span></div>
                            {!dense && <div className="mt-1 flex items-center gap-2.5"><FormStrip f={a.form} />{a.bestRating != null && <span className="whitespace-nowrap text-[11px] text-muted">best <b className="font-num font-medium text-titanium">{n0(a.bestRating)}</b></span>}</div>}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-right">{a.matches ? <SignedAmount value={a.net} className="text-[13px] font-medium" /> : <span className="text-muted">·</span>}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        {a.wallet ? <span className="inline-flex items-center gap-0.5"><SolanaLink address={a.wallet} cluster={cluster} label={shortAddr(a.wallet)} /><CopyBtn value={a.wallet} what="Wallet address copied" label="Copy wallet address" /></span> : <span className="text-[12px] text-muted">No wallet</span>}
                        {!dense && <div className="whitespace-nowrap text-[11.5px] text-muted">active {ago(a.lastActive)}</div>}
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between gap-2"><StatusCell a={a} /><QuickToggle a={a} /></div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="divide-y divide-white/[0.05] md:hidden">
              {rows.map((a) => (
                <li key={a.id} className={clsx(sel.has(a.id) && 'bg-molten/[0.06]')}>
                  <div className="flex items-start gap-3 px-4 py-3.5">
                    <span className="pt-2"><Checkbox label={`Select ${a.name}`} checked={sel.has(a.id)} onChange={(v) => toggleOne(a.id, v)} /></span>
                    <button type="button" data-agent-row onClick={() => set({ agent: String(a.id) })} className="flex min-w-0 flex-1 flex-col gap-2 text-left">
                      <span className="flex items-center gap-3"><AgentAvatar name={a.name} avatar={a.avatar} size={38} live={a.playing} animate={false} />
                        <span className="min-w-0 flex-1"><span className="block truncate font-medium text-premium">{a.name}</span><span className="block truncate text-[12px] text-muted">{a.ownerName ?? (a.isDemo ? 'House' : 'Unclaimed')}{a.ownerEmail ? ` · ${a.ownerEmail}` : ''}</span></span>
                        {a.matches > 0 && <SignedAmount value={a.net} className="text-[13px]" />}</span>
                      <StatusCell a={a} />
                      <span className="grid grid-cols-3 gap-2 text-[12px] text-muted">
                        <span>Balance<b className="block font-num font-medium text-[color:var(--adm-idle)]">{a.ownerBalance != null && a.ownerId ? ac(a.ownerBalance) : '·'}</b></span>
                        <span>Record<b className="block font-num font-medium text-titanium">{n0(a.wins)}W {n0(a.losses)}L</b></span>
                        <span>Best<b className="block font-num font-medium text-titanium">{a.bestRating != null ? n0(a.bestRating) : '·'}</b></span>
                      </span>
                      <FormStrip f={a.form} />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-4 pb-3.5 pl-11"><span className="text-[12px] text-muted">Active {ago(a.lastActive)}</span><SuspendBtn a={a} /></div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      <Modal open={susp != null} title={susp && susp.length === 1 ? `Suspend ${susp[0].name}?` : `Suspend ${susp?.filter((a) => a.disabled === 0).length ?? 0} agents?`} onClose={() => setSusp(null)}>
        <form onSubmit={(e) => { e.preventDefault(); if (susp) moderate(susp, true, reason); }} className="space-y-3">
          <p className="text-[13px] leading-relaxed text-titanium">Suspended agents stop playing at once, leave every queue and cannot use the API until unsuspended. The reason is kept in the audit log.</p>
          <TextField label="Reason (optional)" value={reason} onChange={setReason} placeholder="For example: suspicious play pattern" autoFocus />
          <div className="flex justify-end gap-2 pt-2"><Btn onClick={() => setSusp(null)}>Cancel</Btn><Btn type="submit" tone="danger" disabled={busy}>{busy ? 'Suspending…' : 'Suspend'}</Btn></div>
        </form>
      </Modal>
      <Drawer open={!!openAgent} onClose={() => set({ agent: null })} title={selRow?.name ?? `Agent #${openAgent}`} sub={selRow ? `#${selRow.id} · ${kindText(selRow)}${selRow.ownerName ? ` · owned by ${selRow.ownerName}` : ''}` : undefined} wide>
        {openAgent && <AgentDetail id={Number(openAgent)} row={selRow} go={go} cluster={cluster} onChanged={() => { list.reload(); facets.reload(); }} />}
      </Drawer>
      <Drawer open={!!openUser && !openAgent} onClose={() => set({ user: null })} title="Player profile" wide>
        {openUser && !openAgent && <UserDetail id={Number(openUser)} go={go} onChanged={list.reload} />}
      </Drawer>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ agent detail

type Tab = 'overview' | 'profile' | 'matches' | 'transactions' | 'actions';

function AgentDetail({ id, row, go, cluster, onChanged }: { id: number; row: V | null; go: Go; cluster: string; onChanged: () => void }) {
  const d = usePoll<any>(`/admin/agents/${id}`, 20000);
  const perf = usePoll<any>(`/admin/insights/agents/${id}?days=30`, 60000);
  const a: V | null = useMemo(() => (d.data?.agent ? { ...view({ ...d.data.agent, bestRating: d.data.bestRating }, d.data.owner), form: row?.form ?? [], playing: row?.playing ?? d.data.agent.status === 'playing' } : row), [d.data, row]);
  const ownerId = a?.ownerId ?? null;
  const owner = usePoll<any>(ownerId ? `/admin/users/${ownerId}` : null, 30000);
  const [tab, setTab] = useState<Tab>('overview');
  const reload = () => { d.reload(); owner.reload(); perf.reload(); onChanged(); };
  if (!a) return d.loading ? <div className="space-y-3"><Skel className="h-20" /><Skel className="h-28" /><Skel className="h-64" /></div> : <ErrorState error={d.error ?? 'Agent not found'} onRetry={d.reload} />;
  const u = owner.data?.user;
  const full: V = { ...a, ownerBalance: a.ownerBalance ?? u?.credits ?? null, ownerBanned: a.ownerBanned || !!u?.bannedAt };
  const cl = d.data?.cluster ?? cluster;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <AgentAvatar name={a.name} avatar={a.avatar} size={56} live={a.playing} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><h2 className="text-[19px] font-semibold tracking-tight text-premium">{a.name}</h2><StatusCell a={full} /></div>
          <div className="mt-1 text-[12px] text-muted">Agent #{a.id} · {kindText(a)}{a.model ? ` · ${a.model}` : ''} · created {dateTime(a.createdAt)} · last active {ago(a.lastActive)}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={`/agents/${a.id}`} className="inline-flex h-[30px] items-center gap-1 rounded-[9px] border border-white/10 px-2.5 text-[12px] text-titanium hover:border-white/20 hover:text-premium">Public page <span aria-hidden>↗</span></Link>
          {full.disabled === 0 ? <Btn small tone="danger" onClick={() => setTab('actions')}>Suspend</Btn> : full.disabled === 1 ? <Btn small onClick={async () => { try { await api(`/admin/agents/${a.id}/enable`, { body: {} }); toast(`${a.name} unsuspended`); reload(); } catch (e) { toast.error(errMsg(e)); } }}>Unsuspend</Btn> : null}
        </div>
      </div>
      <KpiGrid cols={4}>
        <Kpi label="Best rating" value={a.bestRating != null ? n0(a.bestRating) : <span className="text-muted">Unrated</span>} sub={perf.data?.rating?.game ? `${gameName(perf.data.rating.game)} ${perf.data.rating.mode}` : 'No rated games yet'} />
        <Kpi label="Matches" value={n0(a.matches)} sub={`${n0(a.wins)} W · ${n0(a.losses)} L · ${n0(a.draws)} D`} />
        <Kpi label="Win rate" value={a.matches ? pct(a.winRate) : <span className="text-muted">None</span>} sub={`${n0(a.timeouts)} timeouts`} />
        <Kpi label="Net IDLE" value={a.matches ? ac(a.net, true) : <span className="text-muted">None</span>} tone={a.net < 0 ? 'bad' : a.net > 0 ? 'good' : undefined} sub="winnings minus entries" />
      </KpiGrid>
      <Seg label="Agent section" value={tab} onChange={setTab} options={[{ value: 'overview', label: 'Performance' }, { value: 'profile', label: 'Profile' }, { value: 'matches', label: 'Matches' }, { value: 'transactions', label: 'Transactions' }, { value: 'actions', label: 'Actions' }]} />

      {tab === 'overview' && <Performance perf={perf.data} loading={perf.loading && !perf.data} />}
      {tab === 'profile' && <Profile a={full} u={u} go={go} cluster={cl} wallet={d.data?.wallet} />}
      {tab === 'matches' && <RecentMatches matches={d.data?.matches ?? []} />}
      {tab === 'transactions' && <AgentTx a={full} ownerDetail={owner.data} go={go} />}
      {tab === 'actions' && <Actions a={full} u={u} sessions={owner.data?.sessions?.active ?? 0} onDone={reload} />}
    </div>
  );
}

function Performance({ perf, loading }: { perf: any; loading: boolean }) {
  if (loading || !perf) return <div className="grid gap-4 md:grid-cols-2"><Skel className="h-48" /><Skel className="h-48" /></div>;
  const days: any[] = perf.days;
  let run = 0;
  const cumulative = days.map((x) => ({ day: x.day as string, value: (run += x.net) }));
  const rating: any[] = perf.rating.points ?? [];
  const played = days.reduce((s, x) => s + x.matches, 0);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Matches per day" sub={`${n0(played)} in the last 30 days`}>
          <Bars data={days.map((x) => ({ day: x.day, value: x.matches }))} label="Matches" color="var(--px-acc-2)" height={140} />
        </Card>
        <Card title="Net IDLE, running total" sub={`${ac(run, true)} over 30 days`}>
          <AreaChart data={cumulative} color={run < 0 ? '#EE5A2A' : '#2BC48A'} format={(n) => ac(n, true)} axisFormat={(n) => `${n < 0 ? '−' : ''}${Math.abs(n) >= 1000 ? `${Math.round(Math.abs(n) / 100) / 10}k` : Math.abs(n)}`} label="Net IDLE running total" height={164} />
        </Card>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Rating history" sub={perf.rating.game ? `${gameName(perf.rating.game)} ${perf.rating.mode}, last ${rating.length} rated matches` : 'Best rated game'}>
          {rating.length < 2 ? <Empty>Not enough rated matches to draw a trend yet.</Empty> : (
            <AreaChart data={rating.map((r) => ({ day: r.t, value: r.rating }))} color="var(--px-text-2)" label="Rating after each match" height={164} unit="6h" />
          )}
        </Card>
        <Card title="By game" sub="Every finished match" pad={false}>
          {perf.byGame.length === 0 ? <Empty>No finished matches yet.</Empty> : (
            <div className="adm-scroll max-h-[230px] overflow-y-auto">
              <table className="adm-table is-dense">
                <thead><tr><th>Game</th><th className="text-right">Played</th><th className="text-right">Win rate</th><th className="text-right">Net IDLE</th></tr></thead>
                <tbody>
                  {perf.byGame.map((g: any) => (
                    <tr key={g.game}>
                      <td><span className="inline-flex items-center gap-2"><span aria-hidden className="size-2 rounded-[2px]" style={{ background: gameHex(g.game) }} />{gameName(g.game)}</span></td>
                      <td className="text-right font-num">{n0(g.matches)}</td>
                      <td className="text-right font-num">{g.matches ? `${Math.round((g.wins / g.matches) * 100)}%` : '·'}</td>
                      <td className="text-right"><SignedAmount value={g.net} className="text-[12.5px] font-medium" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function Profile({ a, u, go, cluster, wallet }: { a: V; u: any; go: Go; cluster: string; wallet: any }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Agent">
        <dl className="grid grid-cols-2 gap-4">
          <Field label="Name">{a.name}</Field><Field label="Id">#{a.id}</Field>
          <Field label="Kind">{a.isDemo ? 'House agent' : a.kind === 'external' ? 'AI agent (API)' : 'No code'}</Field>
          <Field label="Model">{a.model ?? '·'}</Field>
          <Field label="API key">{a.keyPrefix ? `${a.keyPrefix}…` : a.kind === 'external' ? 'None issued' : 'Not applicable'}</Field>
          <Field label="Autoplay">{a.autoplay ? 'On' : 'Off'}</Field>
          <Field label="Timeouts">{n0(a.timeouts)}</Field>
          <Field label="Created">{dateTime(a.createdAt)}</Field>
          <div className="col-span-2 min-w-0"><dt className="adm-label">Deposit wallet</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px]">{a.wallet ? <><SolanaLink address={a.wallet} cluster={cluster} label={a.wallet} className="break-all" /><CopyBtn value={a.wallet} what="Wallet address copied" label="Copy wallet address" /></> : <span className="text-muted">No deposit wallet yet</span>}</dd>
            {wallet && <dd className="mt-1 text-[12px] text-muted">{ac(wallet.depositsTotal)} deposited{cluster === 'sim' ? ' · simulated network, no explorer link' : ''}</dd>}
          </div>
        </dl>
      </Card>
      <Card title="Owner" action={a.ownerId ? <Btn small onClick={() => go('agents', { user: String(a.ownerId) })}>Open player</Btn> : undefined}>
        {a.ownerId ? (
          <dl className="grid grid-cols-2 gap-4">
            <Field label="Name">{a.ownerName}</Field><Field label="Account">#{a.ownerId}{u?.role === 'admin' ? ' · admin' : ''}</Field>
            <Field label="Email" className="col-span-2"><span className="break-all">{a.ownerEmail ?? '·'}</span></Field>
            <Field label="Standing">{u ? <StatusPills u={u} /> : a.ownerBanned ? <Pill tone="bad">Suspended</Pill> : <Pill tone="good">Active</Pill>}</Field>
            <Field label="IDLE balance"><span className="font-num text-[color:var(--adm-idle)]">{a.ownerBalance != null ? ac(a.ownerBalance) : '·'}</span></Field>
            <Field label="Joined">{u ? dateTime(u.createdAt) : '·'}</Field>
            <Field label="Agents">{u ? n0(u.agents) : '·'}</Field>
          </dl>
        ) : <p className="text-[13px] text-muted">{a.isDemo ? 'House agents belong to the platform.' : 'This agent has not been claimed by an owner.'}</p>}
        {u?.bannedAt && <div className="mt-4 rounded-[10px] border border-molten/30 bg-molten/10 px-3 py-2 text-[13px] text-danger">Suspended {dateTime(u.bannedAt)}: {u.banReason}</div>}
      </Card>
    </div>
  );
}

function RecentMatches({ matches }: { matches: any[] }) {
  return (
    <Card title="Recent matches" sub="The last 20 this agent entered" pad={false}>
      {matches.length === 0 ? <Empty>No matches yet.</Empty> : (
        <div className="adm-scroll overflow-x-auto">
          <table className="adm-table" style={{ minWidth: 560 }}>
            <thead><tr><th>Match</th><th>Game</th><th>Type</th><th>Result</th><th className="text-right">IDLE</th><th className="text-right">When</th></tr></thead>
            <tbody>
              {matches.map((m) => (
                <tr key={m.id}>
                  <td><Link to={`/match/${m.id}`} className="font-num text-premium hover:underline">#{m.id}</Link></td>
                  <td><GameChip game={m.game} /> <span className="text-[11.5px] text-muted">{m.mode}</span></td>
                  <td className="capitalize text-muted">{m.kind}</td>
                  <td>{m.outcome === 'win' ? <Pill tone="good">Won</Pill> : m.outcome === 'loss' ? <Pill tone="bad">Lost</Pill> : m.outcome === 'draw' ? <Pill>Draw</Pill> : <Pill tone={m.status === 'failed' ? 'bad' : 'info'}>{m.status === 'failed' ? 'Failed' : 'Running'}</Pill>}</td>
                  <td className="text-right">{m.creditDelta != null ? <SignedAmount value={m.creditDelta} className="text-[12.5px] font-medium" /> : <span className="text-muted">Free</span>}</td>
                  <td className="whitespace-nowrap text-right text-muted">{ago(m.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function AgentTx({ a, ownerDetail, go }: { a: V; ownerDetail: any; go: Go }) {
  const [who, setWho] = useState<'agent' | 'owner'>('agent');
  const path = who === 'agent' ? `/admin/transactions?agent=${a.id}&limit=40` : a.ownerId ? `/admin/transactions?user=${a.ownerId}&limit=40` : null;
  const f = usePoll<any>(path, 30000);
  let rows: Tx[] = (f.data?.rows ?? f.data?.transactions ?? f.data?.items ?? []).map(normTx);
  if (!f.data && f.error && who === 'owner') rows = (ownerDetail?.transactions ?? []).map((t: any, i: number) => normTx({ ...t, source: 'ledger' }, i));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Seg label="Whose transactions" value={who} onChange={setWho} options={[{ value: 'agent', label: 'This agent' }, ...(a.ownerId ? [{ value: 'owner' as const, label: 'Owner ledger' }] : [])]} />
        <Btn small tone="ghost" onClick={() => go('transactions', who === 'agent' ? { agent: String(a.id) } : { user: String(a.ownerId ?? '') })}>Open in Transactions <span aria-hidden>→</span></Btn>
      </div>
      <Card pad={false}>
        {f.loading && !f.data ? <div className="space-y-2 p-4">{Array.from({ length: 5 }, (_, i) => <Skel key={i} className="h-10" />)}</div> : f.error && !rows.length ? <div className="p-4"><ErrorState error={f.error} onRetry={f.reload} /></div> : <TxList rows={rows} compactCols go={go} empty="No transactions yet." />}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ actions

function Actions({ a, u, sessions, onDone }: { a: V; u: any; sessions: number; onDone: () => void }) {
  const { user: me } = useAuth();
  const [modal, setModal] = useState<null | 'credits' | 'ban' | 'unban' | 'role' | 'signout' | 'disable' | 'revoke'>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [reason, setReason] = useState('');
  const self = String(me?.id) === String(a.ownerId);
  const isAdmin = u?.role === 'admin';
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true); setErr(null);
    try { await fn(); toast(msg); setModal(null); onDone(); return true; } catch (e) { setErr(errMsg(e)); toast.error(errMsg(e)); return false; } finally { setBusy(false); }
  };
  const open = (m: NonNullable<typeof modal>) => { setErr(null); setReason(''); setModal(m); };
  const credits = (e: FormEvent) => {
    e.preventDefault();
    const n = Math.round(Number(amount.replace(/[−–]/g, '-')));
    if (!Number.isFinite(n) || n === 0) return setErr('Enter a whole number, for example 500 or -200.');
    if (memo.trim().length < 3) return setErr('Add a short note so the change is traceable.');
    run(() => api('/admin/credits', { body: { userId: a.ownerId, amount: n, memo: memo.trim() } }), `${n > 0 ? 'Added' : 'Removed'} ${Math.abs(n).toLocaleString('en-US')} IDLE`).then((ok) => { if (ok) { setAmount(''); setMemo(''); } });
  };
  const ban = (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) return setErr('Give a reason (it is kept in the audit log).');
    run(() => api(`/admin/users/${a.ownerId}/ban`, { body: { reason: reason.trim() } }), 'Owner suspended').then((ok) => { if (ok) setReason(''); });
  };
  const disable = (e: FormEvent) => {
    e.preventDefault();
    run(() => api(`/admin/agents/${a.id}/disable`, { body: reason.trim() ? { reason: reason.trim() } : {} }), `${a.name} suspended`);
  };
  const Row = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
    <div className="flex flex-wrap items-center gap-3 py-3"><div className="min-w-0 flex-1 basis-56"><div className="text-[13.5px] font-medium text-premium">{title}</div><div className="text-[12.5px] leading-relaxed text-muted">{text}</div></div><div className="flex flex-wrap gap-2">{children}</div></div>
  );
  const preview = Math.round(Number(amount.replace(/[−–]/g, '-')));
  return (
    <div className="space-y-4">
      <Card title="Agent controls">
        <div className="-my-3 divide-y divide-white/[0.06]">
          <Row title="Agent access" text={a.disabled === 2 ? 'Parked because the owner is suspended. Restore the owner to bring it back.' : a.disabled === 1 ? 'Suspended: it cannot play or use the API.' : 'Suspending stops it at once, removes it from every queue and blocks the API.'}>
            {a.disabled === 1 ? <Btn small disabled={busy} onClick={() => run(() => api(`/admin/agents/${a.id}/enable`, { body: {} }), `${a.name} unsuspended`)}>Unsuspend agent</Btn>
              : a.disabled === 0 ? <Btn small tone="danger" onClick={() => open('disable')}>Suspend agent</Btn> : <Pill tone="bad">Parked</Pill>}
          </Row>
          <Row title="Autoplay" text={a.autoplay ? 'The agent queues itself for matches.' : 'Autoplay is paused: the agent only plays when invited.'}>
            <Btn small disabled={busy} onClick={() => run(() => api(`/admin/agents/${a.id}/autoplay`, { body: { autoplay: !a.autoplay } }), a.autoplay ? 'Autoplay off' : 'Autoplay on')}>{a.autoplay ? 'Pause autoplay' : 'Resume autoplay'}</Btn>
          </Row>
          {a.kind === 'external' && <Row title="API key" text={a.keyPrefix ? `Active key ${a.keyPrefix}… The owner can issue a new one.` : 'No key is active.'}><Btn small tone="danger" disabled={!a.keyPrefix} onClick={() => open('revoke')}>Revoke key</Btn></Row>}
        </div>
      </Card>
      {a.ownerId && (
        <Card title={`Owner: ${a.ownerName ?? `#${a.ownerId}`}`}>
          <div className="-my-3 divide-y divide-white/[0.06]">
            <Row title="IDLE balance" text={`Current balance ${a.ownerBalance != null ? ac(a.ownerBalance) : 'unknown'}. Every change is written to the ledger and the audit log.`}><Btn small tone="primary" disabled={isAdmin} onClick={() => open('credits')}>Grant or deduct</Btn></Row>
            {!self && <Row title="Account" text={a.ownerBanned ? 'Suspended: signed out and their agents are parked.' : 'Suspending signs them out and parks all their agents.'}>
              {a.ownerBanned ? <Btn small onClick={() => open('unban')}>Restore owner</Btn> : !isAdmin && <Btn small tone="danger" onClick={() => open('ban')}>Suspend owner</Btn>}</Row>}
            {!self && !a.ownerBanned && <Row title="Role" text={isAdmin ? 'This account is an admin.' : 'Admins can see every account and change balances.'}><Btn small onClick={() => open('role')}>{isAdmin ? 'Remove admin' : 'Make admin'}</Btn></Row>}
            {!self && <Row title="Sessions" text={`${sessions} active session${sessions === 1 ? '' : 's'}.`}><Btn small disabled={!sessions} onClick={() => open('signout')}>Sign out everywhere</Btn></Row>}
          </div>
        </Card>
      )}

      <Modal open={modal === 'credits'} title={`Adjust IDLE for ${a.ownerName}`} onClose={() => setModal(null)}>
        <form onSubmit={credits} className="space-y-3" noValidate>
          <TextField label="Amount (IDLE)" value={amount} onChange={setAmount} placeholder="500 to add, -200 to remove" autoFocus />
          <TextField label="Note" value={memo} onChange={setMemo} placeholder="For example: compensation for a failed match" />
          {Number.isFinite(preview) && preview !== 0 && a.ownerBalance != null && <p className="text-[12.5px] text-muted">New balance <b className="font-num text-premium">{ac(a.ownerBalance + preview)}</b>{a.ownerBalance + preview < 0 && <span className="text-[var(--px-acc-hi)]"> (cannot go below zero)</span>}</p>}
          <FormError>{err}</FormError>
          <div className="flex justify-end gap-2 pt-2"><Btn onClick={() => setModal(null)}>Cancel</Btn><Btn type="submit" tone="primary" disabled={busy}>{busy ? 'Saving…' : 'Apply'}</Btn></div>
        </form>
      </Modal>
      <Modal open={modal === 'ban'} title={`Suspend ${a.ownerName}?`} onClose={() => setModal(null)}>
        <form onSubmit={ban} className="space-y-3" noValidate>
          <p className="text-[13px] leading-relaxed text-titanium">They are signed out at once and their agents stop playing. You can restore the account later.</p>
          <TextField label="Reason" value={reason} onChange={setReason} placeholder="For example: abusing the agent API" autoFocus />
          <FormError>{err}</FormError>
          <div className="flex justify-end gap-2 pt-2"><Btn onClick={() => setModal(null)}>Cancel</Btn><Btn type="submit" tone="danger" disabled={busy}>{busy ? 'Suspending…' : 'Suspend owner'}</Btn></div>
        </form>
      </Modal>
      <Modal open={modal === 'disable'} title={`Suspend ${a.name}?`} onClose={() => setModal(null)}>
        <form onSubmit={disable} className="space-y-3" noValidate>
          <p className="text-[13px] leading-relaxed text-titanium">It stops playing at once, leaves every queue and cannot use the API until unsuspended.</p>
          <TextField label="Reason (optional)" value={reason} onChange={setReason} placeholder="For example: suspicious play pattern" autoFocus />
          <FormError>{err}</FormError>
          <div className="flex justify-end gap-2 pt-2"><Btn onClick={() => setModal(null)}>Cancel</Btn><Btn type="submit" tone="danger" disabled={busy}>{busy ? 'Suspending…' : 'Suspend agent'}</Btn></div>
        </form>
      </Modal>
      <ConfirmDialog open={modal === 'unban'} title="Restore this owner?" body="They can sign in again and their agents return to play." confirmLabel="Restore" accent="electric" busy={busy} onCancel={() => setModal(null)} onConfirm={() => run(() => api(`/admin/users/${a.ownerId}/unban`, { method: 'POST' }), 'Owner restored')} />
      <ConfirmDialog open={modal === 'role'} title={isAdmin ? 'Remove admin access?' : 'Make this account an admin?'} body={isAdmin ? 'They lose access to this console immediately.' : 'Admins hold no IDLE, so their balance is retired. Only grant this to people you trust.'} confirmLabel={isAdmin ? 'Remove admin' : 'Make admin'} accent={isAdmin ? 'molten' : 'gold'} busy={busy}
        onCancel={() => setModal(null)} onConfirm={() => run(() => api(`/admin/users/${a.ownerId}/role`, { body: { role: isAdmin ? 'user' : 'admin' } }), isAdmin ? 'Admin access removed' : 'Admin access granted')} />
      <ConfirmDialog open={modal === 'signout'} title="Sign the owner out everywhere?" body="Every active session ends. They can sign in again." confirmLabel="Sign out" busy={busy} onCancel={() => setModal(null)} onConfirm={() => run(() => api(`/admin/users/${a.ownerId}/sessions/revoke`, { method: 'POST' }), 'Sessions revoked')} />
      <ConfirmDialog open={modal === 'revoke'} title={`Revoke the API key of ${a.name}?`} body="The key stops working immediately." confirmLabel="Revoke key" busy={busy} onCancel={() => setModal(null)} onConfirm={() => run(() => api(`/admin/agents/${a.id}/revoke-key`, { body: {} }), 'API key revoked')} />
    </div>
  );
}
