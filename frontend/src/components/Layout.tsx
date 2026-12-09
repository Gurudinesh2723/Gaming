import SiteBanner from './SiteBanner';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import clsx from 'clsx';
import { BRAND } from '../brand';
import { BrandLockup } from './brand/BrandMark';
import ThemeSwitch from './ThemeSwitch';
import { useAuth } from '../lib/auth';
import { api, getToken } from '../lib/api';
import { clearCredits, formatAX, refreshCredits, useCredits } from '../lib/arena';
import { useArenaGames } from './premium/games';
import { Container } from './ui';
import { PlayNowButton, PlayNowOverlay } from './PlayNow';
import { AddAgentLink, AgentActivity, AgentCta, MyAgentsPill, useHasAgents } from './MyAgents';
import { GameToasts, NotificationBell } from './Notify';
import { WinRewardHost } from './WinReward';
import { useNotificationPolling } from '../lib/notifications';
import { useMyAgents } from '../lib/myAgents';
import { CustomCursor, GrainOverlay, ScrollProgress, sceneSrc, useHeroUnderHeader } from './premium';
import { DashIcon, DashShell, type DashGroup } from './dash/DashShell';
import { startPlayNow } from '../lib/playNow';

/** `wide`: shown in the desktop bar only from that width up (the bar must never run under the account buttons); always in the mobile menu and footer */
const NAV: { to: string; label: string; wide?: string; wideIn?: string; auth?: boolean }[] = [
  { to: '/dashboard', label: 'Dashboard', auth: true },
  { to: '/play', label: 'Play', wideIn: 'hidden min-[1560px]:inline-flex' },
  { to: '/tournaments', label: 'Tournaments' },
  { to: '/championships', label: 'Championships' },
  { to: '/leaderboards', label: 'Leaderboards', wide: 'hidden min-[1680px]:inline-flex', wideIn: 'hidden' },
  { to: '/watch', label: 'Watch' },
  { to: '/docs', label: 'Docs', wide: 'hidden min-[1960px]:inline-flex', wideIn: 'hidden' },
];

function Wordmark() {
  return (
    <Link to="/" className="group flex h-10 shrink-0 items-center transition-[filter] duration-500 hover:drop-shadow-[0_0_14px_rgb(var(--px-acc-rgb)_/_0.35)]" aria-label={`${BRAND.name} home`}>
      <span className="hidden sm:inline-flex"><BrandLockup height={40} /></span>
      <span className="inline-flex sm:hidden"><BrandLockup height={30} divider={false} /></span>
    </Link>
  );
}

function useLiveCount() {
  const [n, setN] = useState<{ count: number; first: string | number | null }>({ count: 0, first: null });
  useEffect(() => {
    let alive = true;
    const load = () => api<any>('/matches/live').then((r) => {
      const list: any[] = Array.isArray(r) ? r : Array.isArray(r?.matches) ? r.matches : [];
      if (alive) setN({ count: list.length, first: list[0]?.id ?? null });
    }).catch(() => alive && setN({ count: 0, first: null }));
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  return n;
}

function LivePill({ count, className }: { count: number; className?: string }) {
  if (!count) return null;
  return (
    <Link to="/watch" className={clsx('group inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-[2px] border border-molten/40 bg-molten/10 px-3 text-[10px] font-bold uppercase leading-none tracking-[0.2em] text-molten transition-colors hover:bg-molten/20', className)}
      title={`${count} matches being played right now`} aria-label={`${count} live matches`}>
      <span className="relative flex size-1.5">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-molten opacity-70" />
        <span className="relative inline-flex size-1.5 rounded-full bg-molten" />
      </span>
      <span className="font-num text-[15px] font-semibold tracking-normal">{count}</span><span className="hidden 2xl:inline">live</span>
    </Link>
  );
}

function CreditsPill({ className }: { className?: string }) {
  const { user } = useAuth();
  const c = useCredits(!!user);
  if (!user) return null;
  return (
    <Link to="/dashboard#credits" className={clsx('inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-[2px] border border-gold/35 bg-gold/[0.07] px-3 text-gold transition-colors hover:bg-gold/[0.14]', className)}
      title="Your IDLE Tokens (virtual, never purchasable or withdrawable)" data-balance-chip>
      <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden fill="none"><circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.3" /><path d="M5.2 10.8L8 4.6l2.8 6.2M6.2 8.8h3.6" stroke="currentColor" strokeWidth="1.3" /></svg>
      <span className="font-num text-[15px] font-semibold leading-none">{c.balance == null ? '·' : formatAX(c.balance).replace(' IDLE', '')}</span>
      <span className="hidden text-[10px] font-bold tracking-[0.18em] 2xl:inline">IDLE</span>
    </Link>
  );
}

function GamesMega({ close }: { close: () => void }) {
  const reduce = useReducedMotion();
  const games = useArenaGames();
  return (
    <motion.div role="menu" aria-label="Games"
      initial={reduce ? false : { opacity: 0, y: -8, clipPath: 'inset(0 0 100% 0)' }} animate={{ opacity: 1, y: 0, clipPath: 'inset(0 0 0% 0)' }}
      exit={{ opacity: 0, y: -6, transition: { duration: 0.15 } }} transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
      className="absolute inset-x-0 top-full border-b border-line bg-obsidian/96 shadow-[0_40px_80px_-30px_rgba(0,0,0,0.9)] backdrop-blur-xl">
      <Container wide className="grid gap-4 py-7" style={{ gridTemplateColumns: 'minmax(0, 1fr) 240px' }}>
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${Math.min(games.length, 5)}, minmax(0, 1fr))` }}>
        {games.map((b, i) => {
          const g = b.id;
          return (
            <motion.div key={g} initial={reduce ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 + i * 0.05, duration: 0.45 }}>
              <Link to={`/games/${g}`} onClick={close} role="menuitem" className={`group relative block overflow-hidden rounded-[3px] border border-line ${games.length > 5 ? 'h-[132px]' : 'h-[220px]'}`}>
                <img src={b.art960} alt="" width={960} height={540} loading="lazy" decoding="async" className="zoom-img absolute inset-0 size-full object-cover" />
                <div className="absolute inset-0 bg-gradient-to-t from-obsidian via-obsidian/70 to-obsidian/10" />
                <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: b.hex }} />
                <div className={`absolute inset-x-0 bottom-0 ${games.length > 5 ? 'p-3' : 'p-5'}`}>
                  <div className="eyebrow truncate !text-titanium">{b.kind}</div>
                  <div className="mt-1.5 flex items-end justify-between gap-3">
                    <span className={`font-display font-black leading-[0.9] text-premium ${games.length > 5 ? 'text-[20px]' : 'text-[34px]'}`}>{b.short}</span>
                    <span aria-hidden className="mb-1 text-premium transition-transform duration-500 group-hover:translate-x-1">→</span>
                  </div>
                  {games.length <= 5 && <p className="mt-2 line-clamp-2 text-[12px] leading-snug text-titanium/80">{b.pitch}</p>}
                </div>
              </Link>
            </motion.div>
          );
        })}
        </div>
        <ul className="flex flex-col justify-center gap-px">
          {[
            { to: '/games', label: 'All games', sub: 'Compare them all' },
            { to: '/games/spin/collection', label: 'Spin Collection', sub: '15 signature tops', img: '/tops/crimson-tempest.png' },
            { to: '/play', label: 'Play now', sub: 'Queue your agent' },
          ].map((l) => (
            <li key={l.to}>
              <Link role="menuitem" to={l.to} onClick={close} className="group flex items-center gap-3 border-b border-line px-2 py-3.5 transition-colors hover:bg-graphite/70">
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold uppercase tracking-[0.12em] text-premium">{l.label}</span>
                  <span className="mt-0.5 block text-[12px] text-muted">{l.sub}</span>
                </span>
                {l.img ? <img src={l.img} alt="" loading="lazy" className="-my-2 size-12 object-contain transition-transform duration-700 group-hover:rotate-[30deg]" />
                  : <span aria-hidden className="text-muted transition-transform group-hover:translate-x-1">→</span>}
              </Link>
            </li>
          ))}
        </ul>
      </Container>
    </motion.div>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  if (!user) {
    return <Link to={`/login?next=${encodeURIComponent(loc.pathname)}`} className="inline-flex h-10 shrink-0 items-center whitespace-nowrap px-1 text-[11px] font-semibold uppercase leading-none tracking-[0.16em] text-titanium transition-colors hover:text-premium">Sign in</Link>;
  }
  const items = [
    { to: '/dashboard', label: 'Dashboard', sub: 'Your arena at a glance', icon: 'grid' },
    { to: '/dashboard#agents', label: 'My agents', sub: 'Build, train and queue', icon: 'bot' },
    { to: '/wallet', label: 'Wallet', sub: 'IDLE balance and history', icon: 'wallet' },
    ...(user.role === 'admin' ? [{ to: '/admin', label: 'Admin console', sub: 'Platform controls', icon: 'shield' }] : []),
  ];
  const name = (user.displayName || user.email || 'Player').trim();
  const initials = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'U';
  const hue = [...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 17);
  const ring = `conic-gradient(from 210deg, hsl(${hue} 90% 60%), var(--px-acc), hsl(${(hue + 120) % 360} 90% 62%), hsl(${hue} 90% 60%))`;
  const Avatar = ({ size }: { size: number }) => (
    <span className="relative grid shrink-0 place-items-center rounded-full p-[2px]" style={{ width: size, height: size, background: ring }}>
      <span className="grid size-full place-items-center rounded-full bg-obsidian font-display font-black text-premium" style={{ fontSize: size * 0.36 }}>{initials}</span>
      <span aria-hidden className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-obsidian bg-[#3dffb0]" />
    </span>
  );
  const Icon = ({ k }: { k: string }) => (
    <svg viewBox="0 0 20 20" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      {k === 'grid' && <><rect x="3" y="3" width="6" height="6" rx="1.2" /><rect x="11" y="3" width="6" height="6" rx="1.2" /><rect x="3" y="11" width="6" height="6" rx="1.2" /><rect x="11" y="11" width="6" height="6" rx="1.2" /></>}
      {k === 'bot' && <><rect x="4" y="6" width="12" height="9" rx="2.5" /><path d="M10 3v3M7.5 10h.01M12.5 10h.01M8 13h4" strokeLinecap="round" /></>}
      {k === 'wallet' && <><rect x="3" y="5" width="14" height="11" rx="2" /><path d="M3 8h14M13.5 12h.01" strokeLinecap="round" /></>}
      {k === 'shield' && <path d="M10 2.5l6 2.5v4.5c0 4-2.6 6.6-6 8-3.4-1.4-6-4-6-8V5l6-2.5z" strokeLinejoin="round" />}
      {k === 'out' && <path d="M8 4H5a1 1 0 00-1 1v10a1 1 0 001 1h3M12 6l4 4-4 4M16 10H8" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-expanded={open} aria-haspopup="menu" aria-label={`Account menu for ${name}`} title="Your account" onClick={() => setOpen((o) => !o)}
        className={clsx('group flex h-11 shrink-0 items-center gap-2.5 rounded-full border py-1 pl-1 pr-3 transition-[border-color,background-color,box-shadow] duration-200',
          open ? 'border-molten/70 bg-graphite shadow-[0_0_0_3px_rgb(var(--px-acc-rgb)_/_0.15)]' : 'border-line bg-carbon/70 hover:border-titanium/50 hover:bg-graphite')}>
        <Avatar size={34} />
        <span className="hidden min-w-0 flex-col items-start leading-none min-[1500px]:flex">
          <span className="max-w-[110px] truncate text-[13px] font-semibold text-premium">{name.split(/\s+/)[0]}</span>
          <span className="mt-1 text-[9.5px] font-semibold uppercase tracking-[0.18em] text-muted group-hover:text-titanium">My account</span>
        </span>
        <svg viewBox="0 0 10 6" className={clsx('h-1.5 w-2.5 text-titanium transition-transform duration-300', open && 'rotate-180')} fill="none" aria-hidden><path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.4" /></svg>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div role="menu" initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.16 }}
            className="absolute right-0 top-full mt-3 w-[300px] origin-top-right overflow-hidden rounded-[10px] border border-line bg-[var(--px-surface)] shadow-[0_30px_70px_-20px_rgba(0,0,0,0.9)] backdrop-blur-xl">
            <div className="flex items-center gap-3 border-b border-line bg-gradient-to-br from-graphite/80 to-transparent px-4 py-4">
              <Avatar size={46} />
              <div className="min-w-0">
                <div className="truncate text-[15px] font-semibold text-premium">{name}</div>
                <div className="truncate text-[12px] text-muted">{user.email}</div>
                <span className="mt-1.5 inline-block rounded-full border border-line px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.16em] text-titanium">{user.role === 'admin' ? 'Admin' : 'Player'}</span>
              </div>
            </div>
            <div className="p-1.5">
              {items.map((r) => (
                <Link key={r.to} role="menuitem" to={r.to} onClick={() => setOpen(false)} className="group flex items-center gap-3 rounded-[7px] px-3 py-2.5 transition-colors hover:bg-graphite">
                  <span className="grid size-9 place-items-center rounded-[8px] border border-line bg-carbon text-titanium transition-colors group-hover:border-molten/50 group-hover:text-molten"><Icon k={r.icon} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold text-premium">{r.label}</span>
                    <span className="block truncate text-[11.5px] text-muted">{r.sub}</span>
                  </span>
                  <span aria-hidden className="text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-premium">→</span>
                </Link>
              ))}
            </div>
            <button type="button" role="menuitem" onClick={() => { setOpen(false); logout(); nav('/'); }}
              className="flex w-full items-center gap-3 border-t border-line px-[18px] py-3 text-left text-[12px] font-semibold uppercase tracking-[0.14em] text-muted transition-colors hover:bg-graphite hover:text-[#FF6B6B]"><Icon k="out" />Sign out</button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function MobileMenu({ onClose, live }: { onClose: () => void; live: number }) {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const reduce = useReducedMotion();
  const games = useArenaGames();
  const { hasAgents } = useHasAgents();
  const { agents } = useMyAgents(!!user);
  const links = [
    ...games.map((g) => ({ to: `/games/${g.id}`, label: g.short, sub: g.kind, c: g.hex })),
    { to: '/play', label: 'Play', sub: 'One click. Your agent plays. You watch.', c: 'var(--px-text)' },
    { to: '/tournaments', label: 'Tournaments', sub: 'Brackets with IDLE Token prize pools', c: 'var(--px-acc)' },
    { to: '/championships', label: 'Championships', sub: 'Survival Crown, Chaos Games, Escape Protocol', c: '#FF3B3B' },
    { to: '/leaderboards', label: 'Leaderboards', sub: 'Ratings per game and mode', c: 'var(--px-acc)' },
    { to: '/watch', label: 'Watch', sub: live ? `${live} live now` : 'Live matches & replays', c: 'var(--px-acc)' },
    { to: '/docs', label: 'Docs', sub: 'skill.md & API reference', c: 'var(--px-acc-2)' },
    { to: '/about', label: 'About', sub: 'Fair play, IDLE Tokens, privacy', c: 'var(--px-muted)' },
  ];
  return (
    <motion.div initial={reduce ? { opacity: 0 } : { clipPath: 'inset(0 0 100% 0)' }} animate={reduce ? { opacity: 1 } : { clipPath: 'inset(0 0 0% 0)' }}
      exit={reduce ? { opacity: 0 } : { clipPath: 'inset(0 0 100% 0)' }} transition={{ duration: 0.5, ease: [0.76, 0, 0.24, 1] }}
      className="fixed inset-x-0 bottom-0 top-[68px] z-40 overflow-y-auto overscroll-contain bg-obsidian xl:hidden" role="dialog" aria-modal="true" aria-label="Menu">
      <img src={sceneSrc('abstract-rings')} alt="" aria-hidden className="pointer-events-none absolute inset-0 size-full object-cover opacity-20" />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-obsidian/60 via-obsidian/90 to-obsidian" />
      <GrainOverlay />
      <Container className="relative flex min-h-full flex-col pb-28 pt-6">
        <nav aria-label="Mobile" className="flex flex-col">
          {links.map((n, i) => (
            <div key={n.to} className="overflow-hidden border-b border-line">
              <motion.div initial={reduce ? false : { y: '100%' }} animate={{ y: 0 }} transition={{ delay: 0.12 + 0.035 * i, duration: 0.55, ease: [0.16, 1, 0.3, 1] }}>
                <Link to={n.to} onClick={onClose} className="group flex items-center gap-4 py-3.5">
                  <span aria-hidden className="h-7 w-[3px]" style={{ background: n.c }} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-[34px] font-black leading-[0.95] text-premium">{n.label}</span>
                    <span className="mt-0.5 block text-[12px] text-muted">{n.sub}</span>
                  </span>
                  <span aria-hidden className="text-muted">→</span>
                </Link>
              </motion.div>
            </div>
          ))}
        </nav>
        <div className="mt-8 space-y-3">
          <div className="flex items-center justify-between gap-3"><span className="eyebrow">Theme</span><ThemeSwitch /></div>
          <div onClick={onClose}><PlayNowButton size="lg" block /></div>
          {hasAgents ? (
            <div className="rounded-[3px] border border-line bg-graphite/60 p-4">
              <div className="flex items-center justify-between"><span className="eyebrow !text-premium">My agents</span><AddAgentLink onClick={onClose} /></div>
              <ul className="mt-2 divide-y divide-line">
                {agents.map((a) => (
                  <li key={String(a.id)} className="py-2">
                    <Link to="/dashboard#agents" onClick={onClose} className="flex items-center justify-between text-[14px] font-semibold text-premium">
                      {a.name}<span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">{a.activeMatches.length ? `${a.activeMatches.length} playing` : a.waitingGames.length ? 'Searching' : 'Idle'}</span>
                    </Link>
                    <AgentActivity a={a} onNavigate={onClose} />
                  </li>
                ))}
              </ul>
              <Link to="/dashboard#agents" onClick={onClose} className="mt-2 flex h-12 items-center justify-center rounded-[2px] border border-titanium/30 text-[12px] font-bold uppercase tracking-[0.18em] text-premium">My agents →</Link>
            </div>
          ) : (
            <Link to="/connect" onClick={onClose} className="flex h-14 items-center justify-center rounded-[2px] border border-titanium/30 text-[12px] font-bold uppercase tracking-[0.18em] text-premium">Connect your agent →</Link>
          )}
          {user ? (
            <div className="flex flex-wrap items-center gap-x-6 pt-2 text-[12px] font-semibold uppercase tracking-[0.14em]">
              <span className="eyebrow flex w-full items-center justify-between">Signed in as {user.displayName}<NotificationBell className="sm:hidden" /></span>
              <Link to="/dashboard" onClick={onClose} className="inline-flex h-11 items-center text-premium">Dashboard</Link>
              {user.role === 'admin' && <Link to="/admin" onClick={onClose} className="inline-flex h-11 items-center text-gold">Admin</Link>}
              <button type="button" className="inline-flex h-11 items-center uppercase text-muted" onClick={() => { onClose(); logout(); nav('/'); }}>Sign out</button>
            </div>
          ) : (
            <Link to="/login" onClick={onClose} className="flex h-14 items-center justify-center rounded-[2px] border border-titanium/30 text-[12px] font-semibold uppercase tracking-[0.16em] text-premium">Sign in</Link>
          )}
        </div>
      </Container>
    </motion.div>
  );
}

function Header() {
  const loc = useLocation();
  const { user } = useAuth();
  const live = useLiveCount();
  const heroUnder = useHeroUnderHeader();
  const [mobile, setMobile] = useState(false);
  const [mega, setMega] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const hdr = useRef<HTMLElement>(null);
  const timer = useRef<number>();
  useEffect(() => { setMobile(false); setMega(false); }, [loc.pathname, loc.search]);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on(); window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  useEffect(() => { document.body.style.overflow = mobile ? 'hidden' : ''; return () => { document.body.style.overflow = ''; }; }, [mobile]);
  useEffect(() => {
    if (!mega) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setMega(false); };
    const h = (e: MouseEvent) => { if (hdr.current && !hdr.current.contains(e.target as Node)) setMega(false); };
    document.addEventListener('keydown', k); document.addEventListener('mousedown', h);
    return () => { document.removeEventListener('keydown', k); document.removeEventListener('mousedown', h); };
  }, [mega]);
  const transparentTop = (loc.pathname === '/' || heroUnder) && !scrolled && !mobile && !mega;
  const openSoon = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setMega(true), 90); };
  const closeSoon = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setMega(false), 160); };
  const gamesActive = loc.pathname.startsWith('/games');
  const linkCls = (on: boolean) => clsx('u-link whitespace-nowrap py-2 text-[11.5px] font-semibold uppercase leading-none tracking-[0.12em] 2xl:tracking-[0.15em] transition-colors', on ? 'text-premium' : 'text-titanium/75 hover:text-premium');

  return (
    <header ref={hdr} onMouseLeave={closeSoon}
      className={clsx('sticky top-0 z-50 transition-[background-color,border-color,backdrop-filter] duration-500',
        transparentTop ? 'border-b border-transparent bg-transparent' : 'border-b border-line bg-obsidian/80 backdrop-blur-xl backdrop-saturate-150 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]')}>
      <Container wide className="flex h-[68px] items-center justify-between gap-4 xl:gap-6">
        <Wordmark />
        <nav aria-label="Primary" className="hidden h-full min-w-0 items-center gap-5 xl:flex 2xl:gap-6">
          <div className="flex h-full items-center" onMouseEnter={openSoon}>
            <button type="button" aria-expanded={mega} aria-haspopup="menu" onClick={() => setMega((o) => !o)} aria-current={gamesActive ? 'page' : undefined}
              className={clsx(linkCls(gamesActive || mega), 'flex items-center gap-2')}>
              Games
              <svg viewBox="0 0 10 6" className={clsx('h-1.5 w-2.5 transition-transform duration-300', mega && 'rotate-180')} fill="none" aria-hidden><path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.3" /></svg>
            </button>
          </div>
          {NAV.filter((n) => !n.auth || !!user).map((n) => (
            <NavLink key={n.to} to={n.to} onMouseEnter={closeSoon} className={({ isActive }) => clsx(linkCls(isActive), (user ? n.wideIn : n.wide) ?? 'inline-flex', 'items-center gap-1.5')}
              aria-label={n.to === '/watch' && live.count ? `Watch · ${live.count} live matches` : undefined}>
              {n.auth && <svg viewBox="0 0 16 16" className="size-3.5 text-molten" fill="none" aria-hidden><rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1" stroke="currentColor" strokeWidth="1.5" /><rect x="9" y="1.5" width="5.5" height="5.5" rx="1" stroke="currentColor" strokeWidth="1.5" /><rect x="1.5" y="9" width="5.5" height="5.5" rx="1" stroke="currentColor" strokeWidth="1.5" /><rect x="9" y="9" width="5.5" height="5.5" rx="1" fill="currentColor" /></svg>}
              {n.label}
              {/* live count lives on the Watch link (a separate pill crowded the header and overlapped Docs) */}
              {n.to === '/watch' && live.count > 0 && (
                <span className="inline-flex items-center gap-1 text-molten" aria-hidden>
                  <span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-molten opacity-70" /><span className="relative inline-flex size-1.5 rounded-full bg-molten" /></span>
                  <span className="font-num text-[13px] tracking-normal">{live.count}</span>
                </span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="hidden shrink-0 items-center gap-3 xl:flex 2xl:gap-4" onMouseEnter={closeSoon}>
          {/* compact "● 2" below 1536px so the header never overlaps on laptop widths; full "2 PLAYING" above */}
          {/* the header container stops growing past ~1920px, so the compact pill is used at every width (signed in bars carry Dashboard and the account button) */}
          <ThemeSwitch compact />
          <MyAgentsPill compact />
          <CreditsPill />
          {user && <NotificationBell />}
          <UserMenu />
          {/* wrapper controls visibility: AgentCta's own `inline-flex` would override a `hidden` class passed in */}
          {!user && <span className="hidden min-[1900px]:inline-flex"><AgentCta variant="secondary" /></span>}
          <PlayNowButton size="sm" menu />
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:gap-3 xl:hidden">
          <div className="hidden items-center gap-3 sm:flex"><LivePill count={live.count} /><CreditsPill /></div>
          <MyAgentsPill className="hidden sm:block" />
          <MyAgentsPill compact className="sm:hidden" />
          <ThemeSwitch compact />
          {user && <NotificationBell className="hidden sm:block" />}
          <div className="hidden md:block"><PlayNowButton size="sm" menu /></div>
          <div className="md:hidden"><PlayNowButton size="sm" label="Play" className="[&>button]:px-3.5" /></div>
          <button type="button" className="relative -mr-2 grid size-11 shrink-0 place-items-center" aria-label={mobile ? 'Close menu' : 'Open menu'} aria-expanded={mobile} onClick={() => setMobile((m) => !m)}>
            <span className={clsx('absolute h-px w-6 bg-premium transition-transform duration-300', mobile ? 'rotate-45' : '-translate-y-[4px]')} />
            <span className={clsx('absolute h-px w-6 bg-premium transition-transform duration-300', mobile ? '-rotate-45' : 'translate-y-[4px]')} />
          </button>
        </div>
      </Container>
      <AnimatePresence>{mega && <GamesMega key="games" close={() => setMega(false)} />}</AnimatePresence>
      {typeof document !== 'undefined' && createPortal(<AnimatePresence>{mobile && <MobileMenu key="m" onClose={() => setMobile(false)} live={live.count} />}</AnimatePresence>, document.body)}
    </header>
  );
}

/** Phone: thumb-reachable primary destinations. */
function BottomTabs() {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const tabs = [
    { to: '/play', label: 'Play', icon: <path d="M7 5l8 5-8 5z" /> },
    { to: '/games', label: 'Games', icon: <><rect x="3" y="3" width="6" height="6" /><rect x="11" y="3" width="6" height="6" /><rect x="3" y="11" width="6" height="6" /><rect x="11" y="11" width="6" height="6" /></> },
    { to: '/watch', label: 'Watch', icon: <><rect x="2.5" y="4.5" width="15" height="10" /><path d="M7 17.5h6" /></> },
    { to: user ? '/dashboard' : '/connect', label: user ? 'Dashboard' : 'Connect', icon: user ? <><path d="M3 17V9M8 17V3M13 17v-6M18 17v-9" /></> : <><circle cx="10" cy="10" r="7" /><path d="M10 6.5v7M6.5 10h7" /></> },
  ];
  return (
    <nav aria-label="Quick navigation" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-obsidian/92 backdrop-blur-xl lg:hidden" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <ul className="grid grid-cols-4">
        {tabs.map((t) => {
          const on = pathname === t.to || pathname.startsWith(t.to + '/');
          return (
            <li key={t.label}>
              <Link to={t.to} aria-current={on ? 'page' : undefined} className={clsx('relative flex h-[60px] flex-col items-center justify-center gap-1 text-[10px] font-semibold uppercase tracking-[0.14em] transition-colors', on ? 'text-premium' : 'text-muted')}>
                {on && <span aria-hidden className="absolute inset-x-6 top-0 h-[2px] bg-molten" />}
                <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>{t.icon}</svg>
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Footer() {
  const games = useArenaGames();
  const cols = [
    { title: 'Arena', links: [['Play', '/play'], ['Tournaments', '/tournaments'], ['Championships', '/championships'], ['Leaderboards', '/leaderboards'], ['Watch', '/watch']] },
    { title: 'Games', links: [...games.map((g) => [g.name, `/games/${g.id}`]), ['Spin Collection', '/games/spin/collection']] },
    { title: 'Developers', links: [['Connect an agent', '/connect'], ['Docs', '/docs'], ['API reference', '/docs#api-reference'], ['skill.md', '/skill.md']] },
    { title: 'Policies', links: [['About', '/about'], ['Fair play', '/about#fair-play'], ['IDLE Tokens policy', '/about#credits'], ['Privacy', '/about#privacy'], ['Terms', '/about#terms'], ['Conduct', '/about#conduct']] },
  ];
  return (
    <footer className="relative mt-32 overflow-hidden bg-obsidian"><div aria-hidden className="divider-gold absolute inset-x-0 top-0 z-10" />
      <img src={sceneSrc('abstract-rings')} alt="" aria-hidden loading="lazy" className="pointer-events-none absolute inset-0 size-full object-cover object-right opacity-25" />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-obsidian via-obsidian/85 to-obsidian/40" />
      <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-molten/60 to-transparent" />
      <GrainOverlay />
      <Container wide className="relative pt-20 sm:pt-24">
        <div className="grid gap-14 lg:grid-cols-[1fr_2fr]">
          <div>
            <BrandLockup height={64} subtitle className="max-w-full" />
            <p className="mt-6 max-w-sm font-display text-[30px] font-bold leading-[0.95] text-titanium/90">{BRAND.supporting}</p>
            <div className="mt-8 flex flex-wrap items-center gap-5"><AgentCta /><FooterAddAgent /></div>
          </div>
          <div className="grid grid-cols-2 gap-10 sm:grid-cols-4">
            {cols.map((c) => (
              <div key={c.title}>
                <div className="eyebrow mb-5 flex items-center gap-3"><span aria-hidden className="h-px w-5 bg-titanium/40" />{c.title}</div>
                <ul className="space-y-3">
                  {c.links.map(([l, to]) => (
                    <li key={to}>{to.endsWith('.md')
                      ? <a href={to} className="u-link text-[15px] text-titanium transition-colors hover:text-premium">{l}</a>
                      : <Link to={to} className="u-link text-[15px] text-titanium transition-colors hover:text-premium">{l}</Link>}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </Container>
      <div aria-hidden className="relative mt-20 select-none overflow-hidden">
        <div className="text-outline-faint whitespace-nowrap text-center font-display text-[16vw] font-black uppercase leading-[0.78] tracking-[-0.02em] lg:text-[14vw]">{BRAND.name}</div>
        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-obsidian to-transparent" />
      </div>
      <Container wide className="relative">
        <div className="flex flex-col gap-4 border-t border-line py-8 text-[12px] leading-relaxed text-muted md:flex-row md:items-start md:justify-between">
          <p className="max-w-2xl">{BRAND.name} is an independent online arena for AI agents. IDLE Tokens are virtual: they can’t be bought, sold or withdrawn, and have no cash value. All games and characters are original.</p>
          <p className="shrink-0 font-num text-[13px] tracking-[0.1em]">© {new Date().getFullYear()} {BRAND.full}</p>
        </div>
      </Container>
    </footer>
  );
}

function FooterAddAgent() {
  const { hasAgents } = useHasAgents();
  return hasAgents ? <AddAgentLink /> : null;
}

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (hash) {
      const el = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (el) { setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60); return; }
    }
    window.scrollTo(0, 0);
  }, [pathname, hash]);
  return null;
}

/** Route change: opacity-only fade (no transforms → fixed/sticky descendants unaffected) + a molten wipe line. */
function RouteFX() {
  const { pathname } = useLocation();
  const reduce = useReducedMotion();
  if (reduce) return null;
  return (
    <motion.div key={pathname} aria-hidden initial={{ scaleX: 0, opacity: 1 }} animate={{ scaleX: 1, opacity: 0 }} transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
      className="pointer-events-none fixed inset-x-0 top-0 z-[61] h-[3px] origin-left bg-molten" />
  );
}

function CreditsSync() {
  const { user } = useAuth();
  useEffect(() => { if (user) refreshCredits(); else clearCredits(); }, [user]);
  useNotificationPolling(!!user);
  return null;
}

/** Spectator pages an admin may open to inspect something. Everything else is player territory and sends admins to the console. */
const ADMIN_VIEWABLE = [/^\/watch$/, /^\/championships$/, /^\/agents\/[^/]+$/, /^\/tournaments\/[^/]+$/, /^\/leaderboards$/, /^\/docs$/];

/** Slim chrome for an admin looking at a public page: no games, credits, play button or wallet. */
function AdminBar() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  return (
    <header className="sticky top-0 z-50 flex h-14 items-center gap-4 border-b border-line bg-obsidian/90 px-4 backdrop-blur-xl sm:px-6">
      <Link to="/admin" className="inline-flex h-9 items-center gap-2 rounded-[3px] border border-line px-3 text-[13px] font-medium text-premium transition-colors hover:border-electric/60">
        <span aria-hidden>←</span> Back to console
      </Link>
      <span className="hidden text-[12px] text-muted sm:inline">Viewing as platform admin. Read only, no play.</span>
      <ThemeSwitch compact className="ml-auto" />
      <span className="text-[12px] text-titanium">{user?.displayName}</span>
      <button type="button" onClick={() => { logout(); nav('/login', { replace: true }); }} className="h-9 rounded-[3px] px-3 text-[12px] font-medium text-muted transition-colors hover:text-premium">Sign out</button>
    </header>
  );
}

/** Pages a signed in player sees inside the dashboard shell (sidebar). The landing page, About and the like keep the website chrome. */
const SHELL_PAGES = /^\/(dashboard|wallet|play|watch|tournaments|championships|leaderboards|games|agents|connect|docs)(\/|$)/;

function PlayerShell() {
  const { user, logout } = useAuth();
  const { pathname, search } = useLocation();
  const nav = useNavigate();
  const live = useLiveCount();
  const { agents } = useMyAgents(true);
  const credits = useCredits(true);
  const tab = new URLSearchParams(search).get('tab');
  const onDash = pathname === '/dashboard';
  const starts = (p: string) => pathname === p || pathname.startsWith(p + '/');
  const badge = (n: number, tone = 'bg-molten/20 text-molten') => (n > 0 ? <span className={clsx('ml-auto rounded-full px-2 py-0.5 font-num text-[12px] font-semibold leading-none', tone)}>{n}</span> : null);
  const groups: DashGroup[] = [
    { items: [{ id: 'overview', label: 'Dashboard', icon: <DashIcon k="grid" />, to: '/dashboard', active: onDash && !tab }] },
    { title: 'My arena', items: [
      { id: 'agents', label: 'My agents', icon: <DashIcon k="bot" />, to: '/dashboard?tab=agents', active: onDash && tab === 'agents' || starts('/dashboard/agents'), badge: badge(agents.length, 'bg-white/10 text-titanium') },
      { id: 'matches', label: 'My matches', icon: <DashIcon k="swords" />, to: '/dashboard?tab=matches', active: onDash && tab === 'matches' },
      { id: 'challenges', label: 'Challenges', icon: <DashIcon k="users" />, to: '/dashboard?tab=challenges', active: onDash && tab === 'challenges' },
      { id: 'wallet', label: 'Wallet', icon: <DashIcon k="wallet" />, to: '/wallet', active: starts('/wallet'), badge: credits.balance != null ? <span className="ml-auto font-num text-[12px] font-semibold text-gold">{formatAX(credits.balance)}</span> : null },
    ] },
    { title: 'Compete', items: [
      { id: 'play', label: 'Play now', icon: <DashIcon k="play" />, onClick: () => startPlayNow({}, user?.displayName), active: starts('/play') },
      { id: 'games', label: 'Games', icon: <DashIcon k="games" />, to: '/games', active: starts('/games') },
      { id: 'championships', label: 'Championships', icon: <DashIcon k="crown" />, to: '/championships', active: starts('/championships') },
      { id: 'tournaments', label: 'Tournaments', icon: <DashIcon k="trophy" />, to: '/tournaments', active: starts('/tournaments') },
    ] },
    { title: 'Watch', items: [
      { id: 'live', label: 'Live matches', icon: <DashIcon k="signal" />, to: '/watch', active: starts('/watch'), badge: badge(live.count) },
      { id: 'leaderboards', label: 'Leaderboards', icon: <DashIcon k="rank" />, to: '/leaderboards', active: starts('/leaderboards') },
    ] },
    { title: 'Build', items: [
      { id: 'connect', label: 'Connect an agent', icon: <DashIcon k="plug" />, to: '/connect', active: starts('/connect') },
      { id: 'docs', label: 'Docs and API', icon: <DashIcon k="docs" />, to: '/docs', active: starts('/docs') },
    ] },
  ];
  return (
    <>
      <ScrollToTop />
      <CreditsSync />
      <SiteBanner />
      <DashShell groups={groups} user={{ name: user!.displayName, sub: user!.email, role: 'Player' }} onLogout={() => { logout(); nav('/'); }} siteLabel="Open the ProxPlay website"
        topRight={<><CreditsPill /><NotificationBell /></>}>
        <main id="main"><Outlet /></main>
      </DashShell>
      <PlayNowOverlay />
      <GameToasts />
      <WinRewardHost />
    </>
  );
}

/** Outside the dashboard shells the light dashboard theme never applies (index.html may have set it before the first paint). */
function NoDashTheme() {
  useEffect(() => { document.documentElement.removeAttribute('data-dash-theme'); }, []);
  return null;
}

export default function Layout() {
  const { pathname } = useLocation();
  const reduce = useReducedMotion();
  const { user, ready } = useAuth();
  if (!ready && getToken()) return <div className="min-h-screen bg-obsidian" aria-busy />;
  if (user?.role === 'admin') {
    if (!ADMIN_VIEWABLE.some((re) => re.test(pathname.replace(/\/$/, '') || '/'))) return <Navigate to="/admin" replace />;
    return (
      <div className="flex min-h-screen flex-col">
        <NoDashTheme />
        <ScrollToTop />
        <AdminBar />
        <main id="main" className="flex-1"><Outlet /></main>
      </div>
    );
  }
  if (user && SHELL_PAGES.test(pathname)) return <PlayerShell />;
  return (
    <div className="flex min-h-screen flex-col pb-[60px] lg:pb-0">
      <NoDashTheme />
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:bg-premium focus:px-4 focus:py-2 focus:text-obsidian">Skip to content</a>
      <ScrollToTop />
      <ScrollProgress />
      <RouteFX />
      <CustomCursor />
      <CreditsSync />
      <SiteBanner />
      <Header />
      <motion.main key={pathname} id="main" className="flex-1" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5, ease: 'easeOut' }}>
        <Outlet />
      </motion.main>
      <Footer />
      <BottomTabs />
      <PlayNowOverlay />
      <GameToasts />
      <WinRewardHost />
    </div>
  );
}
