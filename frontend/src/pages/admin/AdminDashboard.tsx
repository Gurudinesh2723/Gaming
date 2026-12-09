/**
 * /admin · ProxPlay control console. Admin role only.
 * The admin is the controller and monitor of the platform: this is a self contained app shell (no player chrome, no games,
 * no credits). Sections are deep linkable (?s=agents&agent=12). Ctrl/Cmd+K opens the command palette.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { useAuth } from '../../lib/auth';
import { usePoll } from '../../lib/arena';
import { AccessDenied, Skeleton } from '../../components/ui';
import { RowsSkeleton } from '../../components/kit';
import { DashShell, PageHeader, type DashGroup } from '../../components/dash/DashShell';
import Overview from './Overview';
import CommandPalette, { type PaletteItem } from './CommandPalette';
import { AdminCtx, attentionItems, prefetch } from './adminCtx';
import './admin.css';

const Agents = lazy(() => import('./Agents'));
const Transactions = lazy(() => import('./Transactions'));
const Matches = lazy(() => import('./Matches'));
const LiveOps = lazy(() => import('./LiveOps'));
const Economy = lazy(() => import('./Economy'));
const AdminWallet = lazy(() => import('./Wallet'));
const Tournaments = lazy(() => import('./Tournaments'));
const House = lazy(() => import('./House'));
const Audit = lazy(() => import('./Audit'));
const Settings = lazy(() => import('./Settings'));

export type Section = 'overview' | 'agents' | 'matches' | 'live' | 'economy' | 'transactions' | 'wallet' | 'tournaments' | 'house' | 'audit' | 'settings';

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
interface NavItem { id: Section; label: string; blurb: string; icon: ReactNode }
const GROUPS: { title: string; items: NavItem[] }[] = [
  { title: 'Command', items: [
    { id: 'overview', label: 'Command center', blurb: 'Everything on the platform at a glance', icon: <g {...stroke}><rect x="3" y="3" width="6" height="7" rx="1" /><rect x="11" y="3" width="6" height="4" rx="1" /><rect x="3" y="12" width="6" height="5" rx="1" /><rect x="11" y="9" width="6" height="8" rx="1" /></g> },
    { id: 'live', label: 'Live ops', blurb: 'Switches, queue, broadcasts and announcements', icon: <g {...stroke}><circle cx="10" cy="10" r="2" /><path d="M5.5 5.5a6.4 6.4 0 0 0 0 9M14.5 5.5a6.4 6.4 0 0 1 0 9" /></g> },
  ] },
  { title: 'People', items: [
    { id: 'agents', label: 'Agents', blurb: 'Every agent with its owner, performance, wallet and moderation', icon: <g {...stroke}><rect x="4" y="6" width="12" height="9" rx="2" /><path d="M10 3v3M7.5 10.5h.01M12.5 10.5h.01" /></g> },
  ] },
  { title: 'Arena', items: [
    { id: 'matches', label: 'Matches', blurb: 'Browse, abort and finalize', icon: <g {...stroke}><path d="M4 4l5 5-5 5M16 4l-5 5 5 5" /></g> },
    { id: 'tournaments', label: 'Cups', blurb: 'Tournaments and prizes', icon: <g {...stroke}><path d="M6 3h8v4a4 4 0 0 1-8 0zM8.5 13h3v2h2v2h-7v-2h2z" /></g> },
    { id: 'house', label: 'House agents', blurb: 'How many house agents play, their limits and the house bank', icon: <g {...stroke}><path d="M3.5 9.5 10 4l6.5 5.5M5 8.5V16h10V8.5M8.5 16v-4h3v4" /></g> },
  ] },
  { title: 'Money', items: [
    { id: 'economy', label: 'Economy', blurb: 'Circulation, house bank and ledgers', icon: <g {...stroke}><circle cx="10" cy="10" r="6.5" /><path d="M10 6.5v7M8 8.3h3.2a1.3 1.3 0 0 1 0 2.6H8.8a1.3 1.3 0 0 0 0 2.6H12" /></g> },
    { id: 'transactions', label: 'Transactions', blurb: 'Every player ledger and on-chain movement in one feed', icon: <g {...stroke}><path d="M4 7h11l-3-3M16 13H5l3 3" /></g> },
    { id: 'wallet', label: 'Treasury', blurb: 'Deposits, withdrawals and platform wallets', icon: <g {...stroke}><path d="M3 6h13a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM3 6l11-3v3M13 11h3" /></g> },
  ] },
  { title: 'System', items: [
    { id: 'audit', label: 'Audit log', blurb: 'Every admin action, who and when', icon: <g {...stroke}><path d="M5 3h10v14H5zM7.5 7h5M7.5 10h5M7.5 13h3" /></g> },
    { id: 'settings', label: 'Settings', blurb: 'Configuration, health and backups', icon: <g {...stroke}><circle cx="10" cy="10" r="2.5" /><path d="M10 2.5v2.4M10 15.1v2.4M2.5 10h2.4M15.1 10h2.4M4.7 4.7l1.7 1.7M13.6 13.6l1.7 1.7M4.7 15.3l1.7-1.7M13.6 6.4l1.7-1.7" /></g> },
  ] },
];
const NAV = GROUPS.flatMap((g) => g.items);
/** Press g, then the letter, to jump to a section. */
export const SHORTCUTS: { key: string; id: Section }[] = [
  { key: 'o', id: 'overview' }, { key: 'l', id: 'live' }, { key: 'a', id: 'agents' }, { key: 'm', id: 'matches' }, { key: 'c', id: 'tournaments' }, { key: 'h', id: 'house' },
  { key: 'e', id: 'economy' }, { key: 't', id: 'transactions' }, { key: 'w', id: 'wallet' }, { key: 'u', id: 'audit' }, { key: 's', id: 'settings' },
];

function UtcClock() {
  const [t, setT] = useState(() => new Date());
  useEffect(() => { const i = setInterval(() => setT(new Date()), 1000); return () => clearInterval(i); }, []);
  return <span className="hidden font-num text-[12px] tabular-nums text-muted xl:inline" title="Server clock (UTC)">{t.toISOString().slice(11, 19)} UTC</span>;
}

function SearchIcon() {
  return <svg aria-hidden viewBox="0 0 20 20" className="size-4"><circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="m13.5 13.5 3.5 3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
}

export default function AdminDashboard() {
  const { user, ready, logout } = useAuth();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const rawS = params.get('s') === 'users' ? 'agents' : params.get('s'); // legacy links: the users section was merged into agents
  const section = (NAV.some((n) => n.id === rawS) ? rawS : 'overview') as Section;
  useEffect(() => { if (params.get('s') === 'users') { const n = new URLSearchParams(params); n.set('s', 'agents'); setParams(n, { replace: true }); } }, [params, setParams]);
  const go = useCallback((s: Section | 'users', extra: Record<string, string> = {}) => {
    const t = s === 'users' ? 'agents' : s;
    setParams({ ...(t === 'overview' ? {} : { s: t }), ...extra });
    window.scrollTo({ top: 0 });
  }, [setParams]);
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const current = NAV.find((n) => n.id === section)!;

  useEffect(() => { document.title = `${current.label} · Admin · ProxPlay`; }, [current.label]);
  useEffect(() => { setDrawer(false); }, [section]);
  useEffect(() => {
    let pendingG = 0;
    const typing = (el: Element | null) => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el as HTMLElement).isContentEditable);
    const k = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((o) => !o); return; }
      if (e.ctrlKey || e.metaKey || e.altKey || typing(document.activeElement) || document.querySelector('[role="dialog"]')) return;
      if (e.key === '?') { e.preventDefault(); setPalette(true); return; }
      if (e.key.toLowerCase() === 'g') { pendingG = Date.now(); return; }
      if (pendingG && Date.now() - pendingG < 1200) {
        const hit = SHORTCUTS.find((x) => x.key === e.key.toLowerCase());
        pendingG = 0;
        if (hit) { e.preventDefault(); go(hit.id); }
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [go]);
  useEffect(() => { document.body.style.overflow = drawer ? 'hidden' : ''; return () => { document.body.style.overflow = ''; }; }, [drawer]);

  const isAdmin = user?.role === 'admin';
  // warm the heaviest list in the background so the Agents section opens instantly
  useEffect(() => { if (!isAdmin) return; const t = setTimeout(() => { prefetch('/admin/agents?limit=50&offset=0'); prefetch('/admin/insights/agents/facets'); import('./Agents'); }, 1200); return () => clearTimeout(t); }, [isAdmin]);
  const summary = usePoll<any>(isAdmin ? '/admin/summary' : null, 10000);
  const live = usePoll<any>(isAdmin ? '/admin/live' : null, 10000);
  const pulse = usePoll<any>(isAdmin ? '/admin/pulse' : null, 20000);
  const reloadAll = useCallback(() => { summary.reload(); live.reload(); pulse.reload(); }, [summary.reload, live.reload, pulse.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = useMemo(() => ({ summary: summary.data, live: live.data, pulse: pulse.data, reload: reloadAll }), [summary.data, live.data, pulse.data, reloadAll]);
  const attention = useMemo(() => attentionItems(summary.data, pulse.data), [summary.data, pulse.data]);

  const palItems = useMemo<PaletteItem[]>(() => [
    ...NAV.map((n) => ({ key: `n-${n.id}`, group: 'Go to', label: n.label, hint: n.blurb, kbd: SHORTCUTS.find((x) => x.id === n.id)?.key, run: () => go(n.id) })),
    { key: 'q-maint', group: 'Quick', label: 'Maintenance and live switches', hint: 'Live ops', run: () => go('live') },
    { key: 'q-ann', group: 'Quick', label: 'Publish a site announcement', hint: 'Live ops', run: () => go('live') },
    { key: 'q-fail', group: 'Quick', label: 'Failed matches', hint: 'Matches', run: () => go('matches', { status: 'failed' }) },
    { key: 'q-ban', group: 'Quick', label: 'Agents with banned owners', hint: 'Agents', run: () => go('agents', { view: 'ownerBanned' }) },
    { key: 'q-susp', group: 'Quick', label: 'Suspended agents', hint: 'Agents', run: () => go('agents', { view: 'suspended' }) },
    { key: 'q-wd', group: 'Quick', label: 'Withdrawals waiting for payment', hint: 'Treasury', run: () => go('wallet', { tab: 'withdrawals' }) },
    { key: 'q-eco', group: 'Quick', label: 'Change commission, entry fee or joining bonus', hint: 'Economy', run: () => go('economy') },
    { key: 'q-tx', group: 'Quick', label: 'Pending transactions', hint: 'Transactions', run: () => go('transactions', { status: 'pending' }) },
    { key: 'q-ledger', group: 'Quick', label: 'IDLE ledger', hint: 'Transactions', run: () => go('transactions', { source: 'ledger' }) },
  ], [go]);

  if (!ready) return <div className="mx-auto max-w-[1440px] px-5 pt-14"><Skeleton className="h-64" /></div>;
  if (!isAdmin) return <AccessDenied signedIn={!!user} title="Admin access only" />;

  const s = summary.data;
  const ops = live.data?.ops ?? s?.ops;
  const critical = attention.filter((a) => a.tone === 'bad').length;
  const badge = (id: Section): ReactNode => {
    if (id === 'overview' && attention.length) return <span className={clsx('ml-auto rounded-full px-1.5 text-[10px] font-semibold leading-[16px]', critical ? 'bg-molten/20 text-molten' : 'bg-gold/20 text-gold')}>{attention.length}</span>;
    if (id === 'live' && live.data?.live?.length) return <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300"><span className="size-1.5 animate-pulse rounded-full bg-emerald-400" />{live.data.live.length}</span>;
    if (id === 'transactions' && pulse.data?.withdrawals?.pending) return <span className="ml-auto rounded-full bg-gold/20 px-1.5 text-[10px] font-semibold leading-[16px] text-gold" title="Pending withdrawals">{pulse.data.withdrawals.pending}</span>;
    if (id === 'wallet' && pulse.data?.withdrawals?.pending) return <span className="ml-auto rounded-full bg-electric/20 px-1.5 text-[10px] font-semibold leading-[16px] text-gold-300">{pulse.data.withdrawals.pending}</span>;
    return null;
  };
  const tone = critical ? 'molten' : attention.length ? 'gold' : 'emerald';

  const dashGroups: DashGroup[] = GROUPS.map((g) => ({
    title: g.title,
    items: g.items.map((n) => ({
      id: n.id, label: n.label, onClick: () => go(n.id), active: section === n.id,
      icon: <svg aria-hidden viewBox="0 0 20 20" className="size-[19px]">{n.icon}</svg>,
      badge: badge(n.id),
    })),
  }));

  const topRight = (
    <>
      <button type="button" onClick={() => setPalette(true)} className="hidden h-11 items-center gap-3 rounded-full border border-line bg-white/[0.03] px-4 text-[13px] text-muted transition-colors hover:border-titanium/40 hover:text-premium md:flex md:w-[280px]">
        <SearchIcon /><span className="flex-1 text-left">Search or jump to</span>
        <kbd className="rounded-[6px] border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-sans text-[10.5px]">Ctrl K</kbd>
      </button>
      <button type="button" onClick={() => setPalette(true)} aria-label="Search" className="grid size-11 place-items-center rounded-full border border-line text-titanium md:hidden"><SearchIcon /></button>
      {s && (
        <button type="button" onClick={() => go('overview')} className={clsx('hidden h-11 items-center gap-2 rounded-full border px-4 text-[12.5px] font-medium sm:inline-flex',
          tone === 'molten' && 'border-molten/40 bg-molten/10 text-molten', tone === 'gold' && 'border-gold/40 bg-gold/10 text-gold', tone === 'emerald' && 'border-emerald-400/25 bg-emerald-400/[0.07] text-emerald-300')}>
          <span className="relative flex size-2">
            <span className={clsx('absolute inline-flex size-full animate-ping rounded-full opacity-60', tone === 'molten' && 'bg-molten', tone === 'gold' && 'bg-gold', tone === 'emerald' && 'bg-emerald-400')} />
            <span className={clsx('relative inline-flex size-2 rounded-full', tone === 'molten' && 'bg-molten', tone === 'gold' && 'bg-gold', tone === 'emerald' && 'bg-emerald-400')} />
          </span>
          {critical ? `${critical} critical` : attention.length ? `${attention.length} to review` : 'All systems normal'}
        </button>
      )}
      <UtcClock />
    </>
  );

  return (
    <AdminCtx.Provider value={data}>
      <div className="adm relative">
        <DashShell groups={dashGroups} user={{ name: user!.displayName, sub: 'Platform admin', role: 'Admin' }} onLogout={() => { logout(); nav('/login', { replace: true }); }} siteLabel="Open the website" topRight={topRight} className="!bg-transparent">
          {ops?.maintenance && (
            <button type="button" onClick={() => go('live')} className="mb-4 flex w-full items-center justify-center gap-2 rounded-[14px] border border-gold/30 bg-gold/10 px-4 py-2.5 text-[12.5px] font-medium text-gold">
              <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-gold" />Maintenance mode is on. Players cannot start new matches. Open Live ops to turn it off.
            </button>
          )}
          {section !== 'overview' && section !== 'transactions' && <PageHeader eyebrow={GROUPS.find((g) => g.items.some((i) => i.id === section))?.title ?? 'Control room'} title={current.label} sub={current.blurb} />}
          <Suspense fallback={<RowsSkeleton n={6} />}>
            {section === 'overview' && <Overview go={go} attention={attention} />}
            {section === 'agents' && <Agents go={go} />}
            {section === 'matches' && <Matches go={go} />}
            {section === 'live' && <LiveOps onChange={data.reload} />}
            {section === 'economy' && <Economy go={go} />}
            {section === 'transactions' && <Transactions go={go} />}
            {section === 'wallet' && <AdminWallet />}
            {section === 'tournaments' && <Tournaments />}
            {section === 'house' && <House />}
            {section === 'audit' && <Audit go={go} />}
            {section === 'settings' && <Settings go={go} />}
          </Suspense>
        </DashShell>
        <div aria-hidden className="adm-backdrop pointer-events-none fixed inset-0 -z-0 opacity-70" />
        <CommandPalette open={palette} onClose={() => setPalette(false)} base={palItems} go={go} />
      </div>
    </AdminCtx.Provider>
  );
}

export type Go = (s: Section | 'users', extra?: Record<string, string>) => void;
