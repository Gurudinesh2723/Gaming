/** Live transactions feed: direction, status and category filters, agent search, auto refresh, CSV export and a row detail drawer. */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { errMsg } from '../../lib/arena';
import { GAME_BRAND } from '../../lib/games';
import { ErrorState, Skeleton } from '../../components/ui';
import { CopyButton } from '../../components/kit';
import { AgentAvatar } from '../../components/AgentAvatar';
import { SignedAmount, SolanaLink, SolanaLogo, explorerTx } from '../../components/dash/txkit';
import { AgentMonogram } from '../dashboard/Deck';
import { Btn, Drawer, kindLabel, LoadMore, Pill, useDebounced } from './adminKit';
import { normTx, SOURCE_LABEL, statusGroup, type StatusGroup, type Tx } from './TxList';
import { DirIcon, directionOf, fmtIdle, fmtUsd, type GameSeg } from './txKit';
import type { Go } from './AdminDashboard';

const PAGE = 50;
const POLL_MS = 5000;
type Dir = 'all' | 'in' | 'out';
type StatusTab = 'all' | StatusGroup;
const TOURNAMENT_KINDS = 'tournament_entry,tournament_prize,tournament_refund';
const WALLET_KINDS = 'deposit,withdrawal,withdrawal_refund,chain_deposit,chain_withdrawal,chain_sweep';
const gameHex = (id?: string | null) => (id ? (GAME_BRAND as Record<string, { hex: string }>)[id]?.hex : null) ?? 'var(--px-text-2)';
const gameShort = (id?: string | null) => (id ? (GAME_BRAND as Record<string, { short: string }>)[id]?.short ?? id : '');
const STATUS_TONE = (s: string): 'good' | 'warn' | 'bad' | 'info' | 'neutral' => {
  const g = statusGroup(s);
  return g === 'failed' ? 'bad' : g === 'pending' ? (s === 'processing' || s === 'sweeping' ? 'info' : 'warn') : 'good';
};
const label = (t: Tx) => t.label || kindLabel(t.kind);
const clock = (v: string | null) => (v ? new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '·');
const day = (v: string | null) => {
  if (!v) return '';
  const d = new Date(v), now = new Date();
  const same = d.toDateString() === now.toDateString();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  return same ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
};
const typing = (el: Element | null) => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el as HTMLElement).isContentEditable);

/* ---------------------------------------------------------------- small parts */
function Who({ t, size = 32 }: { t: Tx; size?: number }) {
  if (t.agentName) {
    return (
      <span className="flex min-w-0 items-center gap-2.5">
        <AgentAvatar name={t.agentName} avatar={t.agentAvatar} size={size} animate={false} />
        <span className="min-w-0">
          <span className="block truncate text-[13px] font-medium text-premium">{t.agentName}</span>
          <span className="block truncate text-[11.5px] text-muted">{t.source === 'house' ? 'House bank' : t.userName ?? 'Unclaimed'}</span>
        </span>
      </span>
    );
  }
  const house = t.source === 'house';
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span aria-hidden className={clsx('grid shrink-0 place-items-center rounded-full text-[11px] font-bold ring-1 ring-inset', house ? 'bg-molten/15 text-molten ring-molten/30' : 'bg-white/[0.05] text-titanium ring-white/10')} style={{ width: size, height: size }}>
        {house ? 'H' : (t.userName ?? '?').slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-medium text-premium">{house ? 'House bank' : t.userName ?? 'Unknown'}</span>
        <span className="block truncate text-[11.5px] text-muted">{house ? 'Platform account' : 'Player account'}</span>
      </span>
    </span>
  );
}
function GameRef({ t, stop }: { t: Tx; stop?: boolean }) {
  const s = stop ? (e: { stopPropagation: () => void }) => e.stopPropagation() : undefined;
  if (t.game || t.matchId) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5 text-[12.5px] text-titanium">
        {t.game && <span aria-hidden className="size-1.5 shrink-0 rotate-45" style={{ background: gameHex(t.game) }} />}
        <span className="truncate">{t.game ? gameShort(t.game) : 'Match'}</span>
        {t.matchId && <Link to={`/match/${t.matchId}`} onClick={s} className="shrink-0 text-muted hover:text-premium hover:underline">#{t.matchId}</Link>}
      </span>
    );
  }
  if (t.tournamentId) return <a href={`/tournaments/${t.tournamentId}`} onClick={s} className="text-[12.5px] text-titanium hover:text-premium hover:underline">Cup #{t.tournamentId}</a>;
  if (t.source === 'chain' || t.signature) return <span className="inline-flex items-center gap-1.5 text-[12.5px] text-gold-300"><SolanaLogo className="size-3" />Wallet</span>;
  return <span className="text-[12.5px] text-muted">·</span>;
}
function Usd({ t, price, className }: { t: Tx; price: number | null; className?: string }) {
  if (!price || !t.amount) return null;
  return <span className={clsx('font-num text-[11.5px] tabular-nums text-muted', className)}>{fmtUsd(t.amount * price, true)}</span>;
}

/* ---------------------------------------------------------------- detail drawer */
function Field({ k, children, mono }: { k: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(110px,34%)_minmax(0,1fr)] items-start gap-3 border-b border-white/[0.05] py-2.5 text-[13px] last:border-0">
      <dt className="text-muted">{k}</dt>
      <dd className={clsx('min-w-0 break-words text-titanium', mono && 'font-mono text-[12px]')}>{children}</dd>
    </div>
  );
}
function TxDrawer({ t, price, onClose, go }: { t: Tx | null; price: number | null; onClose: () => void; go: Go }) {
  if (!t) return <Drawer open={false} onClose={onClose} title="">{null}</Drawer>;
  const dir = directionOf(t.kind);
  const before = t.balanceAfter != null && t.source !== 'chain' ? t.balanceAfter - t.amount : null;
  const ex = t.signature ? explorerTx(t.signature, t.cluster) : null;
  return (
    <Drawer open onClose={onClose} title={label(t)}>
      <div className="space-y-6">
        <div className="relative overflow-hidden rounded-[16px] border border-white/[0.08] bg-[linear-gradient(160deg,rgb(var(--px-acc-rgb)_/_0.08),rgb(var(--px-acc-2-rgb)_/_0.05))] p-5">
          <div className="flex items-start gap-3">
            <DirIcon dir={dir} className="size-10 rounded-[12px]" />
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--adm-ink-3)]">{dir === 'in' ? 'Pay-in' : dir === 'out' ? 'Pay-out' : 'Movement'} · {SOURCE_LABEL[t.source]}</div>
              <SignedAmount value={t.amount} unit="IDLE" className="mt-1 block text-[30px] leading-tight" />
              {price && t.amount ? <div className="font-num text-[14px] tabular-nums text-muted">{fmtUsd(t.amount * price, true)} at 1 IDLE = ${price}</div> : null}
            </div>
            <Pill tone={STATUS_TONE(t.status)}>{t.status}</Pill>
          </div>
          {before != null && (
            <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-[12px] border border-white/[0.06] bg-black/25 p-3">
              <div><div className="text-[10.5px] uppercase tracking-[0.16em] text-[color:var(--adm-ink-3)]">Balance before</div><div className="font-num text-[18px] font-semibold tabular-nums text-titanium">{fmtIdle(before)}</div></div>
              <span aria-hidden className="text-muted">→</span>
              <div className="text-right"><div className="text-[10.5px] uppercase tracking-[0.16em] text-[color:var(--adm-ink-3)]">Balance after</div><div className="font-num text-[18px] font-semibold tabular-nums text-premium">{fmtIdle(t.balanceAfter!)}</div></div>
            </div>
          )}
        </div>

        {(t.agentName || t.userName) && (
          <div className="flex items-center gap-4 rounded-[14px] border border-white/[0.07] bg-white/[0.02] p-4">
            {t.agentName ? <AgentMonogram name={t.agentName} avatar={t.agentAvatar} size={52} /> : null}
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-semibold text-premium">{t.agentName ?? t.userName}</div>
              <div className="truncate text-[12.5px] text-muted">{t.agentName ? `Owner ${t.source === 'house' ? 'House bank' : t.userName ?? 'unclaimed'}` : 'Player account'}</div>
            </div>
            <div className="flex flex-col gap-1.5">
              {t.agentId && <Btn small onClick={() => { onClose(); go('agents', { agent: String(t.agentId) }); }}>Open agent</Btn>}
              {t.userId && <Btn small tone="ghost" onClick={() => { onClose(); go('agents', { owner: String(t.userId) }); }}>Owner</Btn>}
            </div>
          </div>
        )}

        <section>
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-[color:var(--adm-ink-3)]">Ledger entry</h3>
          <dl>
            <Field k="When">{t.at ? new Date(t.at).toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'medium' }) : '·'}</Field>
            <Field k="Type">{label(t)} <span className="text-muted">({t.kind})</span></Field>
            {t.id && <Field k="Entry id" mono><span className="inline-flex flex-wrap items-center gap-2">{t.id}<CopyButton text={t.id} size="sm" label="Copy" /></span></Field>}
            <Field k="Source">{SOURCE_LABEL[t.source]}</Field>
            {(t.game || t.matchId || t.tournamentId) && <Field k="Game"><GameRef t={t} /></Field>}
            {t.matchId && <Field k="Match"><Link to={`/match/${t.matchId}`} className="text-[#9DB2CC] hover:underline">Open match #{t.matchId} replay</Link></Field>}
            {t.memo && <Field k="Memo">{t.memo}</Field>}
            {t.ref && <Field k="Reference" mono>{t.ref}</Field>}
            {t.asset && t.assetAmount != null && <Field k="On chain amount">{t.assetAmount.toLocaleString('en-US', { maximumFractionDigits: 9 })} {t.asset}{t.usdValue != null ? <span className="text-muted"> (valued at {fmtUsd(t.usdValue)})</span> : null}</Field>}
            {t.balanceAfter != null && before == null && <Field k="Balance after">{fmtIdle(t.balanceAfter)} IDLE</Field>}
          </dl>
        </section>

        {(t.signature || t.address) && (
          <section>
            <h3 className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-[color:var(--adm-ink-3)]"><SolanaLogo className="size-3.5" />Solana</h3>
            <dl>
              {t.signature && <Field k="Signature" mono><span className="block break-all">{t.signature}</span><span className="mt-2 flex flex-wrap gap-2"><CopyButton text={t.signature} size="sm" label="Copy" />{ex && <a href={ex} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-[2px] border border-electric/40 px-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#9DB2CC] hover:bg-electric/10">Explorer ↗</a>}</span></Field>}
              {t.address && <Field k="Address"><SolanaLink address={t.address} cluster={t.cluster} label={t.address} className="break-all" /></Field>}
              <Field k="Network">{t.cluster === 'sim' ? 'Simulated (no real transaction)' : t.cluster ?? '·'}</Field>
            </dl>
          </section>
        )}
      </div>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- CSV */
function exportCsv(rows: Tx[], price: number | null) {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['time', 'direction', 'type', 'kind', 'source', 'status', 'agent_id', 'agent', 'user_id', 'user', 'game', 'match_id', 'amount_idle', ...(price ? ['amount_usd'] : []), 'balance_after', 'asset', 'asset_amount', 'signature', 'cluster', 'memo'];
  const lines = rows.map((t) => [t.at, directionOf(t.kind) ?? '', label(t), t.kind, t.source, t.status, t.agentId, t.agentName, t.userId, t.userName, t.game, t.matchId, t.amount, ...(price ? [(t.amount * price).toFixed(4)] : []), t.balanceAfter, t.asset, t.assetAmount, t.signature, t.cluster, t.memo].map(esc).join(','));
  const url = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `transactions-${new Date().toISOString().slice(0, 16).replace(':', '')}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------------------------------------------------------------- feed */
export interface FeedInit { status?: string | null; q?: string | null; agent?: string | null; user?: string | null; kind?: string | null; source?: string | null }

export function TxFeed({ go, price, games, category, setCategory, init }: {
  go: Go; price: number | null; games: GameSeg[]; category: string; setCategory: (c: string) => void; init: FeedInit;
}) {
  const [dir, setDir] = useState<Dir>('all');
  const [tab, setTab] = useState<StatusTab>(((['settled', 'pending', 'failed'] as const).includes(init.status as StatusGroup) ? init.status : 'all') as StatusTab);
  const [q, setQ] = useState(init.q ?? '');
  const [agent, setAgent] = useState(init.agent ?? '');
  const [user, setUser] = useState(init.user ?? '');
  const [kind, setKind] = useState(init.kind ?? '');
  const [source, setSource] = useState(init.source === 'ledger' || init.source === 'house' ? init.source : '');
  const dq = useDebounced(q);
  const [rows, setRows] = useState<Tx[]>([]);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [counts, setCounts] = useState<Record<StatusTab, number> | null>(null);
  const [next, setNext] = useState<string | number | null>(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<Tx | null>(null);
  const [live, setLive] = useState(true);
  const [real, setReal] = useState(true); // real accounts only: demo users and demo match house rows are hidden
  const [lastSync, setLastSync] = useState<number | null>(null);
  const seq = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const closeDrawer = useCallback(() => setOpen(null), []);

  const query = useMemo(() => {
    const p = new URLSearchParams({ limit: String(PAGE) });
    if (dir !== 'all') p.set('dir', dir);
    if (tab !== 'all') p.set('status', tab);
    if (dq.trim()) p.set('q', dq.trim());
    if (agent) p.set('agent', agent);
    if (user) p.set('user', user);
    if (category.startsWith('game:')) p.set('game', category.slice(5));
    const k = category === 'tournaments' ? TOURNAMENT_KINDS : category === 'wallet' ? WALLET_KINDS : kind;
    if (k) p.set('kind', k);
    return p.toString();
  }, [dir, tab, dq, agent, user, category, kind]);

  const pull = useCallback(async (mode: 'reset' | 'poll' | 'more', before?: string | number | null) => {
    const id = ++seq.current;
    if (mode === 'reset') setLoading(true);
    if (mode === 'more') setMore(true);
    try {
      // real accounts only is a SQL filter on the same feed, so paging and the status counts stay exact
      const r = await api<any>(`/admin/transactions?${query}${real ? '&real=1' : ''}${mode === 'more' && before != null ? `&before=${encodeURIComponent(String(before))}` : ''}`);
      if (id !== seq.current) return;
      const list: Tx[] = (r.items ?? r.rows ?? []).map(normTx);
      if (mode === 'more') setRows((prev) => [...prev, ...list.filter((x) => !prev.some((p) => p.key === x.key))]);
      else if (mode === 'reset') { setRows(list); setFresh(new Set()); }
      else {
        setRows((prev) => {
          const have = new Set(prev.map((x) => x.key));
          const added = list.filter((x) => !have.has(x.key));
          if (added.length) setFresh(new Set(added.map((x) => x.key)));
          const byKey = new Map(list.map((x) => [x.key, x]));
          return [...added, ...prev.map((x) => byKey.get(x.key) ?? x)];
        });
      }
      if (mode !== 'poll') setNext(r.nextBefore ?? null);
      else setNext((n) => n ?? r.nextBefore ?? null);
      if (r.summary?.counts) setCounts(r.summary.counts);
      setErr(null);
      setLastSync(Date.now());
    } catch (e) {
      if (id === seq.current && mode !== 'poll') setErr(errMsg(e));
    } finally {
      if (id === seq.current) { setLoading(false); setMore(false); }
    }
  }, [query, real]);

  useEffect(() => { pull('reset'); }, [pull]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible' && !open) pull('poll'); }, POLL_MS);
    return () => clearInterval(t);
  }, [pull, live, open]);
  useEffect(() => { if (!fresh.size) return; const t = setTimeout(() => setFresh(new Set()), 2400); return () => clearTimeout(t); }, [fresh]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === '/' && !typing(document.activeElement)) { e.preventDefault(); searchRef.current?.focus(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const shown = useMemo(() => (source ? rows.filter((r) => r.source === source) : rows), [rows, source]);
  const anyFilter = dir !== 'all' || tab !== 'all' || !!q || !!agent || !!user || !!kind || !!source || category !== 'all';
  const clearAll = () => { setDir('all'); setTab('all'); setQ(''); setAgent(''); setUser(''); setKind(''); setSource(''); setCategory('all'); };
  const rowKey = (e: RKeyboardEvent<HTMLElement>, t: Tx) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(t); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const all = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-txrow]:not([hidden])') ?? []).filter((el) => el.offsetParent !== null);
      const i = all.indexOf(e.currentTarget as HTMLElement);
      all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    }
  };
  const chips: { id: string; label: string; hex?: string; icon?: 'sol' | 'cup' }[] = [
    { id: 'all', label: 'All' },
    ...games.map((g) => ({ id: `game:${g.game}`, label: gameShort(g.game) || g.name, hex: gameHex(g.game) })),
    { id: 'tournaments', label: 'Tournaments', hex: 'var(--px-acc)', icon: 'cup' as const },
    { id: 'wallet', label: 'Wallet', icon: 'sol' as const },
  ];
  const tabs: [StatusTab, string][] = [['all', 'All'], ['settled', 'Settled'], ['pending', 'Pending'], ['failed', 'Failed']];

  return (
    <section aria-labelledby="tx-feed-title" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="tx-feed-title" className="adm-serif flex items-center gap-3 text-[clamp(20px,1.6vw,24px)] text-premium">
            Live transactions
            <button type="button" onClick={() => setLive((v) => !v)} aria-pressed={live} title={live ? 'Pause auto refresh' : 'Resume auto refresh'}
              className={clsx('inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 font-sans text-[11px] font-semibold normal-case tracking-normal', live ? 'border-emerald-400/30 bg-emerald-400/[0.08] text-emerald-300' : 'border-white/10 bg-white/[0.03] text-muted')}>
              <span className={clsx('size-1.5 rounded-full', live ? 'animate-pulse bg-emerald-400' : 'bg-muted')} />{live ? 'Live' : 'Paused'}
            </button>
            <button type="button" onClick={() => setReal((v) => !v)} aria-pressed={real} title={real ? 'Showing real accounts only. Click to include demo accounts.' : 'Including demo accounts. Click to show real accounts only.'}
              className={clsx('inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 font-sans text-[11px] font-semibold normal-case tracking-normal', real ? 'border-molten/40 bg-molten/10 text-[var(--px-acc-hi)]' : 'border-white/10 bg-white/[0.03] text-muted')}>
              <span aria-hidden className={clsx('grid size-3 place-items-center rounded-[3px] border', real ? 'border-molten bg-molten text-obsidian' : 'border-white/30')}>{real && <svg viewBox="0 0 10 10" className="size-2" fill="none" stroke="currentColor" strokeWidth="2"><path d="m2 5.2 2 2 4-4.4" /></svg>}</span>Real accounts only
            </button>
          </h2>
          <p className="text-[12.5px] text-muted">Every player ledger and on chain movement, newest first (the house bank has its own list in House agents){real ? ', demo accounts hidden' : ', demo accounts included'}{live ? `, refreshing every ${POLL_MS / 1000} seconds` : ''}{lastSync ? `. Synced ${new Date(lastSync).toLocaleTimeString('en-GB')}` : ''}. Press / to search, arrow keys to move, Enter to open.</p>
        </div>
        <Btn small disabled={!shown.length} onClick={() => exportCsv(shown, price)}>
          <svg aria-hidden viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M8 2v8m0 0 3-3m-3 3L5 7M3 13h10" /></svg>Export CSV
        </Btn>
      </div>

      {/* sticky filter bar */}
      <div className="relative z-20 rounded-[16px] border border-white/[0.07] bg-[#090C12]/85 p-2.5 shadow-[0_18px_40px_-24px_rgba(0,0,0,0.9)] backdrop-blur-xl lg:sticky lg:top-[57px] lg:-mx-1">
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="Direction" className="flex rounded-[11px] border border-white/[0.07] bg-black/30 p-[3px]">
            {([['all', 'All'], ['in', 'Pay-ins'], ['out', 'Pay-outs']] as const).map(([v, l]) => (
              <button key={v} type="button" role="radio" aria-checked={dir === v} onClick={() => setDir(v)}
                className={clsx('inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-[8px] px-3 text-[12.5px] font-semibold transition-all', dir === v ? 'bg-molten text-obsidian shadow-[0_6px_18px_-8px_rgb(var(--px-acc-rgb)_/_0.9)]' : 'text-titanium/80 hover:text-premium')}>
                {v !== 'all' && <svg aria-hidden viewBox="0 0 16 16" className={clsx('size-3', v === 'out' && 'rotate-180')} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 4 4 12M4 6v6h6" /></svg>}{l}
              </button>
            ))}
          </div>
          <div role="tablist" aria-label="Status" className="flex max-w-full overflow-x-auto rounded-[11px] border border-white/[0.07] bg-black/30 p-[3px] [scrollbar-width:none]">
            {tabs.map(([k, l]) => {
              const n = counts?.[k];
              return (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                  className={clsx('inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[8px] px-3 text-[12.5px] font-medium transition-all', tab === k ? 'bg-white/[0.10] text-premium shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]' : 'text-muted hover:text-titanium')}>
                  {l}
                  {n != null && <span className={clsx('rounded-full px-1.5 font-num text-[10.5px] leading-[17px] tabular-nums', k === 'failed' && n ? 'bg-molten/15 text-[var(--px-acc-hi)]' : k === 'pending' && n ? 'bg-gold/15 text-gold' : 'bg-white/[0.06] text-muted')}>{n.toLocaleString('en-US')}</span>}
                </button>
              );
            })}
          </div>
          <label className="relative ml-auto block min-w-[200px] flex-1 sm:max-w-[340px]">
            <span className="sr-only">Search by agent, player, note or signature</span>
            <svg aria-hidden viewBox="0 0 20 20" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"><circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="m13.5 13.5 3.5 3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
            <input ref={searchRef} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search agent, player or signature"
              className="h-9 w-full rounded-[10px] border border-white/[0.08] bg-white/[0.03] pl-9 pr-9 text-[13.5px] text-premium placeholder:text-muted focus:border-molten/60 focus:bg-white/[0.05] focus:outline-none" />
            <kbd aria-hidden className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-[5px] border border-white/10 px-1.5 text-[10.5px] text-muted">/</kbd>
          </label>
        </div>
        <div className="relative mt-2">
          <div role="radiogroup" aria-label="Category" className="dash-scroll flex gap-1.5 overflow-x-auto pb-0.5 [mask-image:linear-gradient(90deg,#000_92%,transparent)]">
            {chips.map((c) => (
              <button key={c.id} type="button" role="radio" aria-checked={category === c.id} onClick={() => setCategory(c.id)}
                className={clsx('inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[12px] font-medium transition-colors',
                  category === c.id ? 'border-molten/50 bg-molten/[0.14] text-premium' : 'border-white/[0.08] bg-white/[0.02] text-titanium/80 hover:border-white/20 hover:text-premium')}>
                {c.icon === 'sol' ? <SolanaLogo className="size-3" /> : c.hex ? <span aria-hidden className="size-1.5 rotate-45" style={{ background: c.hex }} /> : null}{c.label}
              </button>
            ))}
          </div>
        </div>
        {(agent || user || kind || source) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px]">
            <span className="text-muted">Also filtered by</span>
            {agent && <button type="button" onClick={() => setAgent('')} className="rounded-full border border-white/10 px-2.5 py-0.5 text-titanium hover:text-premium">Agent #{agent} ×</button>}
            {user && <button type="button" onClick={() => setUser('')} className="rounded-full border border-white/10 px-2.5 py-0.5 text-titanium hover:text-premium">Player #{user} ×</button>}
            {kind && category !== 'tournaments' && category !== 'wallet' && <button type="button" onClick={() => setKind('')} className="rounded-full border border-white/10 px-2.5 py-0.5 text-titanium hover:text-premium">{kindLabel(kind)} ×</button>}
            {source && <button type="button" onClick={() => setSource('')} className="rounded-full border border-white/10 px-2.5 py-0.5 text-titanium hover:text-premium">{SOURCE_LABEL[source as Tx['source']]} only ×</button>}
          </div>
        )}
      </div>

      <div ref={listRef} className={clsx('adm-card overflow-hidden transition-opacity', loading && rows.length > 0 && 'opacity-60')} aria-busy={loading}>
        {loading && !rows.length ? (
          <div className="space-y-2 p-4" aria-label="Loading transactions">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-[52px] w-full" />)}</div>
        ) : err && !rows.length ? (
          <div className="p-4"><ErrorState error={err} onRetry={() => pull('reset')} /></div>
        ) : !shown.length ? (
          <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
            <span aria-hidden className="grid size-12 place-items-center rounded-full border border-white/10 bg-white/[0.03] text-muted"><svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M4 7h11l-3-3M16 13H5l3 3" /></svg></span>
            <div className="text-[15px] font-medium text-premium">{anyFilter ? 'Nothing matches these filters' : 'No transactions yet'}</div>
            <p className="max-w-sm text-[13px] text-muted">{anyFilter ? 'Try another category or direction, or clear the search.' : 'Entry fees, prizes and wallet movements will stream in here as soon as agents play.'}</p>
            {anyFilter && <Btn small onClick={clearAll}>Clear all filters</Btn>}
          </div>
        ) : (
          <>
            {/* table: 768 px and up; extra columns appear as width allows */}
            <table className="hidden w-full table-fixed border-collapse text-left md:table">
              <caption className="sr-only">Transactions, newest first</caption>
              <thead>
                <tr className="border-b border-white/[0.06] text-[10px] font-semibold uppercase tracking-[0.18em] text-[color:var(--adm-ink-3)]">
                  <th scope="col" className="w-[104px] py-3 pl-5 pr-3 font-semibold">Time</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Agent</th>
                  <th scope="col" className="w-[30%] px-3 py-3 font-semibold xl:w-[22%]">Type</th>
                  <th scope="col" className="hidden w-[15%] px-3 py-3 font-semibold xl:table-cell">Game</th>
                  <th scope="col" className="w-[136px] px-3 py-3 text-right font-semibold">Amount</th>
                  <th scope="col" className="hidden w-[120px] px-3 py-3 text-right font-semibold 2xl:table-cell">Balance after</th>
                  <th scope="col" className="w-[108px] px-3 py-3 font-semibold">Status</th>
                  <th scope="col" className="hidden w-[170px] py-3 pl-3 pr-5 font-semibold 2xl:table-cell">Chain</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((t) => {
                  const d = directionOf(t.kind);
                  return (
                    <tr key={t.key} data-txrow tabIndex={0} onClick={() => setOpen(t)} onKeyDown={(e) => rowKey(e, t)} aria-label={`${label(t)}, ${fmtIdle(t.amount, true)} IDLE, ${t.agentName ?? t.userName ?? ''}. Open details`}
                      className={clsx('cursor-pointer border-b border-white/[0.045] outline-none transition-colors last:border-0 hover:bg-white/[0.03] focus-visible:bg-molten/[0.06] focus-visible:shadow-[inset_3px_0_0_var(--px-acc)]', fresh.has(t.key) && 'tx-row-new')}>
                      <td className="py-2.5 pl-5 pr-3 align-middle"><div className="font-num text-[13.5px] font-semibold tabular-nums text-titanium">{clock(t.at)}</div><div className="text-[11px] text-muted">{day(t.at)}</div></td>
                      <td className="px-3 py-2.5 align-middle"><Who t={t} /></td>
                      <td className="px-3 py-2.5 align-middle">
                        <span className="flex min-w-0 items-center gap-2.5"><DirIcon dir={d} /><span className="min-w-0"><span className="block truncate text-[13px] text-premium">{label(t)}</span><span className="block truncate text-[11.5px] text-muted xl:hidden"><GameRef t={t} stop /></span></span></span>
                      </td>
                      <td className="hidden px-3 py-2.5 align-middle xl:table-cell"><GameRef t={t} stop /></td>
                      <td className="px-3 py-2.5 text-right align-middle"><SignedAmount value={t.amount} unit="IDLE" className="block text-[13.5px]" /><Usd t={t} price={price} /></td>
                      <td className="hidden px-3 py-2.5 text-right align-middle font-num text-[13px] tabular-nums text-titanium 2xl:table-cell">{t.balanceAfter != null ? fmtIdle(t.balanceAfter) : <span className="text-muted">·</span>}</td>
                      <td className="px-3 py-2.5 align-middle"><Pill tone={STATUS_TONE(t.status)}>{t.status}</Pill></td>
                      <td className="hidden py-2.5 pl-3 pr-5 align-middle 2xl:table-cell" onClick={(e) => t.signature && e.stopPropagation()}>{t.signature ? <SolanaLink sig={t.signature} cluster={t.cluster} className="max-w-full truncate" /> : <span className="text-[12px] text-muted">Off chain</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {/* cards: below 768 px */}
            <ul className="divide-y divide-white/[0.05] md:hidden">
              {shown.map((t) => (
                <li key={t.key}>
                  <button type="button" data-txrow onClick={() => setOpen(t)} onKeyDown={(e) => (e.key === 'ArrowDown' || e.key === 'ArrowUp') && rowKey(e, t)}
                    className={clsx('flex w-full flex-col gap-2.5 px-4 py-3.5 text-left transition-colors hover:bg-white/[0.03]', fresh.has(t.key) && 'tx-row-new')}>
                    <span className="flex w-full items-start gap-3">
                      <DirIcon dir={directionOf(t.kind)} className="mt-0.5" />
                      <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-medium text-premium">{label(t)}</span><span className="block text-[11.5px] text-muted">{day(t.at)} · {clock(t.at)}</span></span>
                      <span className="shrink-0 text-right"><SignedAmount value={t.amount} unit="IDLE" className="block text-[15px]" /><Usd t={t} price={price} /></span>
                    </span>
                    <span className="flex w-full flex-wrap items-center justify-between gap-2 pl-10">
                      <span className="min-w-0 max-w-full"><Who t={t} size={26} /></span>
                      <span className="flex items-center gap-2">{t.signature && <SolanaLogo className="size-3.5" />}<Pill tone={STATUS_TONE(t.status)}>{t.status}</Pill></span>
                    </span>
                    {(t.game || t.matchId || t.balanceAfter != null) && (
                      <span className="flex w-full items-center justify-between gap-2 pl-10 text-[11.5px] text-muted">
                        <span className="min-w-0 truncate">{t.game ? gameShort(t.game) : ''}{t.matchId ? ` · match #${t.matchId}` : ''}</span>
                        {t.balanceAfter != null && <span className="shrink-0 font-num tabular-nums">Balance {fmtIdle(t.balanceAfter)}</span>}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
            {next != null && <LoadMore busy={more} onClick={() => pull('more', next)} />}
          </>
        )}
      </div>
      <TxDrawer t={open} price={price} onClose={closeDrawer} go={go} />
    </section>
  );
}
