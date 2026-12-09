/**
 * Dashboard shell shared by the player dashboard and the admin console: a floating rounded sidebar (collapsible, sectioned,
 * account card at the bottom) with a centred page header and pill tabs in the content area. ProxPlay colours:
 * obsidian surfaces, molten orange for the active state.
 */
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { BrandLockup, BrandMascot } from '../brand/BrandMark';
import ThemeSwitch from '../ThemeSwitch';
import { useApplyDashTheme, useDashTheme } from '../../lib/theme';

const SunIcon = ({ className = 'size-[15px]' }: { className?: string }) => <svg viewBox="0 0 20 20" className={className} aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><circle cx="10" cy="10" r="3.4" /><path d="M10 2.2v2M10 15.8v2M2.2 10h2M15.8 10h2M4.5 4.5l1.4 1.4M14.1 14.1l1.4 1.4M4.5 15.5l1.4-1.4M14.1 5.9l1.4-1.4" /></svg>;
const MoonIcon = ({ className = 'size-[15px]' }: { className?: string }) => <svg viewBox="0 0 20 20" className={className} aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><path d="M16.2 12.3A6.6 6.6 0 0 1 7.7 3.8a6.6 6.6 0 1 0 8.5 8.5Z" /></svg>;

/**
 * Light or dark for the dashboards: a two state switch (sun, moon). The choice is remembered on this browser and composes
 * with the colour palette (Teal Ocean or Arctic Ice, see ThemeSwitch). `compact` (phone top bar): one round button that
 * flips the mode, showing the mode it switches to.
 */
export function ModeSwitch({ className, compact }: { className?: string; compact?: boolean }) {
  const [theme, setTheme] = useDashTheme();
  if (compact) {
    const next = theme === 'light' ? 'dark' : 'light';
    return (
      <button type="button" onClick={() => setTheme(next)} aria-label={`Switch to the ${next} theme`} title={`Switch to the ${next} theme`}
        className={clsx('grid size-10 shrink-0 place-items-center rounded-[12px] border border-line text-titanium transition-colors hover:text-premium', className)}>
        {next === 'light' ? <SunIcon className="size-[18px]" /> : <MoonIcon className="size-[18px]" />}
      </button>
    );
  }
  const opt = (t: 'light' | 'dark', label: string, icon: ReactNode) => (
    <button type="button" role="radio" aria-checked={theme === t} aria-label={label} title={label} onClick={() => setTheme(t)}
      className={clsx('grid size-[calc(var(--dash-ctl,38px)-10px)] place-items-center rounded-full transition-colors duration-200',
        theme === t ? 'bg-premium text-obsidian shadow-[0_1px_3px_rgba(0,0,0,0.25)]' : 'text-muted hover:text-premium')}>
      {icon}
    </button>
  );
  return (
    <div role="radiogroup" aria-label="Light or dark" className={clsx('inline-flex shrink-0 items-center gap-0.5 rounded-full border border-line bg-white/[0.03] p-[3px]', className)}>
      {opt('light', 'Light theme', <SunIcon />)}
      {opt('dark', 'Dark theme', <MoonIcon />)}
    </div>
  );
}

/** Media query hook (SSR safe). */
export function useMedia(q: string) {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const f = () => setOn(m.matches);
    f(); m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [q]);
  return on;
}

const TopSlotCtx = createContext<HTMLElement | null>(null);
/**
 * Renders its children in the shell's sticky desktop top bar (left of the account controls), so page level tabs stay
 * visible while scrolling and do not cost a row of height. Below 1024 px (or outside a shell) it renders inline, wrapped
 * in a div with `inlineClassName`.
 */
export function DashTopSlot({ children, inlineClassName }: { children: ReactNode; inlineClassName?: string }) {
  const slot = useContext(TopSlotCtx);
  const desktop = useMedia('(min-width: 1024px)');
  if (slot && desktop) return createPortal(children, slot);
  return <div className={inlineClassName}>{children}</div>;
}

export interface DashItem { id: string; label: string; icon: ReactNode; to?: string; onClick?: () => void; active?: boolean; badge?: ReactNode; external?: boolean }
export interface DashGroup { title?: string; items: DashItem[] }

const ico = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
export const dashIcons: Record<string, ReactNode> = {
  home: <g {...ico}><path d="M3.5 9.5L10 4l6.5 5.5V16a1 1 0 0 1-1 1H12v-4.5H8V17H4.5a1 1 0 0 1-1-1z" /></g>,
  grid: <g {...ico}><rect x="3" y="3" width="6" height="6" rx="1.4" /><rect x="11" y="3" width="6" height="6" rx="1.4" /><rect x="3" y="11" width="6" height="6" rx="1.4" /><rect x="11" y="11" width="6" height="6" rx="1.4" /></g>,
  bot: <g {...ico}><rect x="4" y="6.5" width="12" height="9" rx="2.5" /><path d="M10 3.5v3M7.5 10.5h.01M12.5 10.5h.01M8 13.2h4" /></g>,
  play: <g {...ico}><path d="M7 4.5l8 5.5-8 5.5z" /></g>,
  watch: <g {...ico}><rect x="3" y="4.5" width="14" height="9" rx="2" /><path d="M7 17h6M10 13.5V17" /></g>,
  games: <g {...ico}><path d="M6 6h8a3.5 3.5 0 0 1 3.4 4.4l-.7 3a2 2 0 0 1-3.4.8L12 12.6H8L6.7 14.2a2 2 0 0 1-3.4-.8l-.7-3A3.5 3.5 0 0 1 6 6zM7 8.5v2M6 9.5h2M13 9.2h.01M14.5 10.5h.01" /></g>,
  trophy: <g {...ico}><path d="M6 3.5h8v4a4 4 0 0 1-8 0zM6 5H3.5c0 2 1 3.2 2.7 3.5M14 5h2.5c0 2-1 3.2-2.7 3.5M8.5 12.5h3V15h2v2h-7v-2h2z" /></g>,
  crown: <g {...ico}><path d="M3 15.5l1.4-8 3.6 3 2-5 2 5 3.6-3 1.4 8zM4 17.5h12" /></g>,
  rank: <g {...ico}><path d="M4 16.5V11M8.7 16.5V6M13.4 16.5V9M18 16.5H2" /></g>,
  wallet: <g {...ico}><rect x="3" y="5.5" width="14" height="10.5" rx="2" /><path d="M3 8.5h14M13.5 12.4h.01" /></g>,
  docs: <g {...ico}><path d="M5 3.5h7l3 3v10H5zM12 3.5v3h3M7.5 10h5M7.5 13h5" /></g>,
  plug: <g {...ico}><path d="M7.5 3v4M12.5 3v4M5.5 7h9v2.5a4.5 4.5 0 0 1-9 0zM10 14v3" /></g>,
  swords: <g {...ico}><path d="M4 4l5.5 5.5M16 4l-5.5 5.5M5 12l3 3M15 12l-3 3M3 14l2.5 2.5M17 14l-2.5 2.5" /></g>,
  users: <g {...ico}><circle cx="8" cy="7.5" r="3" /><path d="M2.5 16.5c.5-3 2.7-4.7 5.5-4.7s5 1.7 5.5 4.7M13.5 5a2.7 2.7 0 0 1 0 5.2M14.8 12.2c1.8.5 2.9 2 3.2 4.3" /></g>,
  signal: <g {...ico}><circle cx="10" cy="10" r="2" /><path d="M5.5 5.5a6.4 6.4 0 0 0 0 9M14.5 5.5a6.4 6.4 0 0 1 0 9" /></g>,
  coin: <g {...ico}><circle cx="10" cy="10" r="6.5" /><path d="M10 6.5v7M8 8.3h3.2a1.3 1.3 0 0 1 0 2.6H8.8a1.3 1.3 0 0 0 0 2.6H12" /></g>,
  log: <g {...ico}><path d="M5 3.5h10v13H5zM7.5 7h5M7.5 10h5M7.5 13h3" /></g>,
  gear: <g {...ico}><circle cx="10" cy="10" r="2.5" /><path d="M10 2.8v2.4M10 14.8v2.4M2.8 10h2.4M14.8 10h2.4M4.9 4.9l1.7 1.7M13.4 13.4l1.7 1.7M15.1 4.9l-1.7 1.7M6.6 13.4l-1.7 1.7" /></g>,
  out: <g {...ico}><path d="M8 4H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3M12 6.5l3.5 3.5-3.5 3.5M15.5 10H8" /></g>,
  chev: <g {...ico}><path d="M12.5 5L7.5 10l5 5" /></g>,
  globe: <g {...ico}><circle cx="10" cy="10" r="7" /><path d="M3 10h14M10 3c2.2 2 3.2 4.4 3.2 7s-1 5-3.2 7c-2.2-2-3.2-4.4-3.2-7S7.8 5 10 3z" /></g>,
  menu: <g {...ico}><path d="M3.5 6h13M3.5 10h13M3.5 14h13" /></g>,
  bell: <g {...ico}><path d="M5.5 14.5V9a4.5 4.5 0 0 1 9 0v5.5l1 1.5h-11zM8.5 17.5h3" /></g>,
};
export const DashIcon = ({ k, className = 'size-[19px]' }: { k: string; className?: string }) => <svg viewBox="0 0 20 20" className={className} aria-hidden>{dashIcons[k] ?? null}</svg>;

const KEY = 'sax.dash.collapsed';
/** Auto collapses to the icon rail below 1280 px. A manual toggle is remembered for the current size class only. */
function useCollapsed() {
  const q = '(max-width: 1279px)';
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  const [pref, setPref] = useState<{ v: boolean; narrow: boolean } | null>(() => {
    try { const raw = localStorage.getItem(KEY); if (raw === '1' || raw === '0') return { v: raw === '1', narrow: typeof window !== 'undefined' && window.matchMedia(q).matches }; } catch { /* ignore */ }
    return null;
  });
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  // a saved choice only applies while the viewport is in the size class it was made in; otherwise follow the automatic rule
  const c = pref && pref.narrow === narrow ? pref.v : narrow;
  const set = (v: boolean) => { setPref({ v, narrow }); try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* ignore */ } };
  return [c, set] as const;
}

function Row({ it, collapsed, onNavigate }: { it: DashItem; collapsed: boolean; onNavigate?: () => void }) {
  const cls = clsx('dash-row group relative flex w-full items-center rounded-[12px] border font-medium transition-all duration-200',
    collapsed ? 'justify-center px-0' : 'gap-3 px-3',
    it.active ? 'border-molten/55 bg-molten/[0.12] text-molten shadow-[0_0_0_1px_rgb(var(--px-acc-rgb)_/_0.06),0_8px_30px_-14px_rgb(var(--px-acc-rgb)_/_0.55)]' : 'border-transparent text-titanium/80 hover:border-line hover:bg-white/[0.04] hover:text-premium');
  const inner = (
    <>
      {it.active && <span aria-hidden className="absolute -left-[11px] top-2 bottom-2 w-[3px] rounded-r-full bg-molten shadow-[0_0_14px_rgb(var(--px-acc-rgb)_/_0.9)]" />}
      <span className={clsx('shrink-0 transition-colors [&_svg]:size-[18px]', it.active ? 'text-molten' : 'text-muted group-hover:text-titanium')}>{it.icon}</span>
      {!collapsed && <span className="min-w-0 flex-1 truncate text-left">{it.label}</span>}
      {!collapsed && it.badge}
      {collapsed && it.badge && <span className="absolute right-2 top-2 size-2 rounded-full bg-molten" aria-hidden />}
    </>
  );
  const click = () => { it.onClick?.(); onNavigate?.(); };
  if (it.to && it.external) return <a href={it.to} className={cls} title={collapsed ? it.label : undefined}>{inner}</a>;
  if (it.to) return <Link to={it.to} onClick={click} aria-current={it.active ? 'page' : undefined} title={collapsed ? it.label : undefined} className={cls}>{inner}</Link>;
  return <button type="button" onClick={click} aria-current={it.active ? 'page' : undefined} title={collapsed ? it.label : undefined} className={cls}>{inner}</button>;
}

export interface DashUser { name: string; sub: string; role: string; avatarHue?: number }

function SidebarBody({ groups, user, onLogout, collapsed, setCollapsed, onNavigate, siteLabel, drawer }: {
  groups: DashGroup[]; user: DashUser; onLogout: () => void; collapsed: boolean; setCollapsed: (v: boolean) => void; onNavigate?: () => void; siteLabel: string; drawer?: boolean;
}) {
  const initials = user.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'U';
  const hue = user.avatarHue ?? [...user.name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 17);
  const ring = `conic-gradient(from 210deg, hsl(${hue} 90% 60%), var(--px-acc), hsl(${(hue + 120) % 360} 90% 62%), hsl(${hue} 90% 60%))`;
  const c = collapsed && !drawer;
  return (
    <div className="flex h-full flex-col">
      <div className={clsx('dash-brand-bar flex shrink-0 items-center border-b border-line', c ? 'justify-center px-2' : 'justify-between gap-2 px-4')}>
        <Link to="/" className="flex min-w-0 items-center" title="ProxPlay website" aria-label="ProxPlay website" onClick={onNavigate}>
          {c ? <BrandMascot size={38} /> : <BrandLockup height={38} />}
        </Link>
        {!c && !drawer && (
          <button type="button" onClick={() => setCollapsed(true)} aria-label="Collapse sidebar" title="Collapse sidebar" className="grid size-8 shrink-0 place-items-center rounded-[9px] border border-line text-muted transition-colors hover:border-titanium/40 hover:text-premium">
            <DashIcon k="chev" className="size-[16px]" />
          </button>
        )}
      </div>
      {c && (
        <button type="button" onClick={() => setCollapsed(false)} aria-label="Expand sidebar" title="Expand sidebar" className="mx-auto mt-3 grid size-9 place-items-center rounded-[10px] border border-line text-muted transition-colors hover:border-titanium/40 hover:text-premium">
          <DashIcon k="chev" className="size-[17px] rotate-180" />
        </button>
      )}
      <nav aria-label="Dashboard" className={clsx('dash-scroll min-h-0 flex-1 overflow-y-auto py-2', c ? 'px-2.5' : 'px-3')}>
        {groups.map((g, gi) => (
          <div key={g.title ?? gi} className="dash-nav-group">
            {g.title && !c && <div className="dash-nav-title px-3 pb-1 font-mono text-[10px] font-medium uppercase tracking-[0.24em] text-muted/80">{g.title}</div>}
            {g.title && c && gi > 0 && <div aria-hidden className="mx-3 mb-2 h-px bg-line" />}
            <ul className="space-y-0.5">{g.items.map((it) => <li key={it.id}><Row it={it} collapsed={c} onNavigate={onNavigate} /></li>)}</ul>
          </div>
        ))}
      </nav>
      <div className={clsx('shrink-0 border-t border-line', c ? 'p-2.5' : 'p-2.5')}>
        {!c && (
          <div className="dash-acct mb-2 flex items-center gap-2.5 rounded-[12px] border border-line bg-white/[0.025] p-2">
            <span className="relative grid size-9 shrink-0 place-items-center rounded-full p-[2px]" style={{ background: ring }}>
              <span className="grid size-full place-items-center rounded-full bg-obsidian font-display text-[13px] font-black text-premium">{initials}</span>
              <span aria-hidden className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-obsidian bg-[#3dffb0]" />
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[13px] font-semibold text-premium">{user.name}</div>
              <div className="truncate text-[11px] text-muted" title={user.sub}>{user.sub}</div>
            </div>
            <span className="shrink-0 rounded-full border border-molten/40 bg-molten/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.12em] text-molten">{user.role}</span>
          </div>
        )}
        <div className={clsx('flex items-center gap-2', c && 'flex-col')}>
          <button type="button" onClick={onLogout} title="Sign out" className={clsx('flex h-9 items-center justify-center gap-2 rounded-[11px] border border-line bg-white/[0.03] font-semibold text-molten transition-colors hover:border-molten/50 hover:bg-molten/[0.08]', c ? 'w-full' : 'flex-1')}>
            <DashIcon k="out" className="size-[17px]" /> {!c && <span className="text-[13.5px]">Sign out</span>}
          </button>
          <Link to="/" onClick={onNavigate} title={siteLabel} aria-label={siteLabel} className="grid size-9 shrink-0 place-items-center rounded-full border border-line bg-white/[0.03] text-titanium transition-colors hover:border-titanium/50 hover:text-premium">
            <DashIcon k="globe" className="size-[17px]" />
          </Link>
        </div>
      </div>
    </div>
  );
}

export function DashShell({ groups, user, onLogout, children, topRight, siteLabel = 'Open the website', className }: {
  groups: DashGroup[]; user: DashUser; onLogout: () => void; children: ReactNode; topRight?: ReactNode; siteLabel?: string; className?: string;
}) {
  const [collapsed, setCollapsed] = useCollapsed();
  // The rail animates its width. Labels only appear once the expand transition has finished (and vanish at once on
  // collapse), so a half open rail never shows truncated labels ("Com…") and the collapsed rail never shows any.
  const [labels, setLabels] = useState(!collapsed);
  useEffect(() => {
    if (collapsed) { setLabels(false); return; }
    const t = setTimeout(() => setLabels(true), 320); // fallback when no transitionend fires (reduced motion, hidden aside)
    return () => clearTimeout(t);
  }, [collapsed]);
  const [drawer, setDrawer] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { document.body.style.overflow = drawer ? 'hidden' : ''; return () => { document.body.style.overflow = ''; }; }, [drawer]);
  useEffect(() => {
    if (!drawer) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawer(false); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [drawer]);
  const sbw = collapsed ? 84 : 'clamp(248px, 16.8vw, 284px)';
  useApplyDashTheme();
  return (
    <div className={clsx('dash-root relative min-h-screen bg-[var(--px-ink)] text-premium', className)} style={{ ['--sbw' as string]: typeof sbw === 'number' ? `${sbw}px` : sbw }}>
      <div aria-hidden className="pointer-events-none fixed inset-0" style={{ background: 'radial-gradient(1000px 520px at 78% -8%, rgb(var(--px-acc-rgb) / 0.10), transparent 62%), radial-gradient(800px 460px at -5% 105%, rgb(var(--px-acc-2-rgb) / 0.08), transparent 60%)' }} />
      <aside className="fixed bottom-3 left-3 top-3 z-40 hidden overflow-hidden rounded-[22px] border border-line bg-gradient-to-b from-[#12161F] to-[#0B0E14] shadow-[0_30px_80px_-30px_rgba(0,0,0,0.95),inset_0_1px_0_rgba(255,255,255,0.05)] transition-[width] duration-300 lg:block" style={{ width: typeof sbw === 'number' ? sbw - 12 : 'calc(var(--sbw) - 12px)' }}
        onTransitionEnd={(e) => { if (e.target === e.currentTarget && e.propertyName === 'width' && !collapsed) setLabels(true); }}>
        <SidebarBody groups={groups} user={user} onLogout={onLogout} collapsed={collapsed || !labels} setCollapsed={setCollapsed} siteLabel={siteLabel} />
      </aside>
      {drawer && (
        <div className="fixed inset-0 z-[90] lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-black/70" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-3 left-3 w-[300px] max-w-[88vw] overflow-hidden rounded-[24px] border border-line bg-gradient-to-b from-[#12161F] to-[#0B0E14] shadow-2xl">
            <SidebarBody groups={groups} user={user} onLogout={onLogout} collapsed={false} setCollapsed={() => {}} onNavigate={() => setDrawer(false)} siteLabel={siteLabel} drawer />
          </div>
        </div>
      )}
      <div className="dash-main relative transition-[padding] duration-300">
        <div className="dash-sticky-top flex h-[60px] lg:hidden">
          <button type="button" onClick={() => setDrawer(true)} aria-label="Open menu" aria-expanded={drawer} className="grid size-10 shrink-0 place-items-center rounded-[12px] border border-line text-titanium"><DashIcon k="menu" /></button>
          <Link to="/" className="flex min-w-0 items-center" aria-label="ProxPlay home"><BrandLockup height={30} divider={false} /></Link>
          <div className="ml-auto flex shrink-0 items-center gap-2"><ThemeSwitch compact /><ModeSwitch compact />{topRight}</div>
        </div>
        <div className="dash-sticky-top hidden lg:flex">
          <div className="dash-bar-inner">
            <div ref={setSlot} className="flex min-w-0 flex-1 items-center" />
            <div className="flex shrink-0 items-center gap-2"><ThemeSwitch compact /><ModeSwitch />{topRight}</div>
          </div>
        </div>
        <TopSlotCtx.Provider value={slot}>
          <div className="dash-content">{children}</div>
        </TopSlotCtx.Provider>
      </div>
    </div>
  );
}

/** Page title bar: small mono eyebrow, display title, one line of context on the left, actions on the right. */
export function PageHeader({ eyebrow, title, sub, actions }: { eyebrow: string; title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4 pb-[clamp(16px,3vh,32px)] pt-[clamp(4px,1.5vh,20px)]">
      <div className="min-w-0 max-w-full">
        <div className="flex items-center gap-3 font-mono text-[11.5px] font-semibold uppercase tracking-[0.3em] text-molten"><span aria-hidden className="h-px w-8 bg-molten/70" />{eyebrow}</div>
        <h1 className="dash-display dash-title mt-2 break-words font-display font-black uppercase leading-[0.95] tracking-tight text-premium">{title}</h1>
        {sub && <p className="mt-3 max-w-2xl text-[14.5px] leading-relaxed text-titanium/80">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
    </header>
  );
}

/** Segmented tab switcher: a quiet rounded track, the active tab filled in orange. */
export function PillTabs<T extends string>({ tabs, value, onChange, className, bare, label = 'Sections' }: { tabs: { id: T; label: string; badge?: ReactNode }[]; value: T; onChange: (v: T) => void; className?: string; bare?: boolean; label?: string }) {
  const listRef = useRef<HTMLDivElement>(null);
  // keep the active tab visible when the strip scrolls sideways (phones)
  useEffect(() => { const el = listRef.current?.querySelector('[aria-selected="true"]') as HTMLElement | null; const box = listRef.current; if (el && box && box.scrollWidth > box.clientWidth) box.scrollTo({ left: el.offsetLeft - box.clientWidth / 2 + el.clientWidth / 2, behavior: 'smooth' }); }, [value]);
  // roving focus: arrow keys move between tabs, Home and End jump to the ends
  const onKey = (e: import('react').KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((t) => t.id === value);
    const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (n == null) return;
    e.preventDefault();
    const next = tabs[(n + tabs.length) % tabs.length];
    onChange(next.id);
    requestAnimationFrame(() => (e.currentTarget.querySelector(`[data-tab="${next.id}"]`) as HTMLElement | null)?.focus());
  };
  return (
    <div className={clsx(!bare && 'mb-[clamp(14px,2.2vh,24px)]', 'flex w-full min-w-0 max-w-full', className)}>
      <div ref={listRef} role="tablist" aria-label={label} onKeyDown={onKey} className="dash-scroll inline-flex max-w-full gap-0.5 overflow-x-auto rounded-full border border-line bg-white/[0.03] p-[3px] [scrollbar-width:none]">
        {tabs.map((t) => (
          <button key={t.id} data-tab={t.id} type="button" role="tab" aria-selected={value === t.id} tabIndex={value === t.id ? 0 : -1} onClick={() => onChange(t.id)}
            className={clsx('inline-flex h-[calc(var(--dash-ctl,40px)-6px)] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-[clamp(11px,0.95vw,18px)] text-[13px] font-semibold transition-all duration-200',
              value === t.id ? 'bg-molten text-obsidian shadow-[0_6px_22px_-8px_rgb(var(--px-acc-rgb)_/_0.95)]' : 'text-titanium/80 hover:bg-white/[0.05] hover:text-premium')}>
            {t.label}{t.badge}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Section title used inside the dashboard: sentence case, one size, optional description and action. */
export function SecTitle({ title, sub, action, className }: { title: ReactNode; sub?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={clsx('mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-3', className)}>
      <div className="min-w-0"><h2 className="dash-fluid-h2 font-semibold leading-tight tracking-tight text-premium">{title}</h2>{sub && <p className="mt-1 text-[13px] text-muted">{sub}</p>}</div>
      {action && <div className="ml-auto shrink-0 text-[13px]">{action}</div>}
    </div>
  );
}

/** The one card used across the dashboard. */
export function Card({ children, className, title, sub, action, pad = true }: { children: ReactNode; className?: string; title?: ReactNode; sub?: ReactNode; action?: ReactNode; pad?: boolean }) {
  return (
    <section className={clsx('dash-card', className)}>
      {title && (
        <div className="flex items-center justify-between gap-4 border-b border-line/70 px-[var(--dash-pad,24px)] py-[clamp(10px,0.8vw,14px)]">
          <div className="min-w-0"><h2 className="dz-card-title font-semibold tracking-tight text-premium">{title}</h2>{sub && <p className="mt-0.5 text-[12px] leading-snug text-muted">{sub}</p>}</div>
          {action && <div className="shrink-0 text-[12.5px]">{action}</div>}
        </div>
      )}
      <div className={pad ? 'dash-pad' : undefined}>{children}</div>
    </section>
  );
}

/** A panel with a header row, in the style of the reference's standings card. */
export function Panel({ title, tag, children, className, action }: { title: string; tag?: ReactNode; children: ReactNode; className?: string; action?: ReactNode }) {
  return (
    <section className={clsx('overflow-hidden rounded-[20px] border border-line bg-gradient-to-b from-white/[0.035] to-white/[0.012]', className)}>
      <div className="flex items-center justify-between gap-3 px-6 pb-3 pt-5">
        <h2 className="font-display text-[19px] font-extrabold uppercase tracking-[0.08em] text-premium">{title}</h2>
        <div className="flex items-center gap-2">{action}{tag && <span className="rounded-full border border-electric/40 bg-electric/10 px-3 py-1 font-mono text-[12px] font-semibold text-gold-300">{tag}</span>}</div>
      </div>
      <div className="px-4 pb-4">{children}</div>
    </section>
  );
}

/** One ranked row: rank, colour dot, name, value, like the standings list. */
export function RankRow({ rank, color, name, sub, value, to, onClick }: { rank?: number | string; color?: string; name: ReactNode; sub?: ReactNode; value?: ReactNode; to?: string; onClick?: () => void }) {
  const inner = (
    <>
      {rank !== undefined && <span className="w-9 shrink-0 font-mono text-[14px] text-muted">#{rank}</span>}
      {color && <span className="size-3.5 shrink-0 rounded-[4px]" style={{ background: color, boxShadow: `0 0 10px color-mix(in srgb, ${color} 47%, transparent)` }} />}
      <span className="min-w-0 flex-1"><span className="block truncate text-[16px] font-semibold text-premium">{name}</span>{sub && <span className="block truncate text-[12px] text-muted">{sub}</span>}</span>
      {value !== undefined && <span className="font-num text-[20px] font-bold tabular-nums text-premium">{value}</span>}
    </>
  );
  const cls = 'flex w-full items-center gap-3.5 rounded-[12px] border border-line/60 bg-black/25 px-4 py-3.5 text-left transition-colors hover:border-molten/40 hover:bg-white/[0.03]';
  if (to) return <Link to={to} className={cls}>{inner}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={cls}>{inner}</button>;
  return <div className={cls}>{inner}</div>;
}

export function StatCard({ label, value, sub, accent = 'var(--px-acc)', icon, extra }: { label: string; value: ReactNode; sub?: ReactNode; accent?: string; icon?: string; extra?: ReactNode }) {
  return (
    <div className="relative flex flex-col overflow-hidden rounded-[18px] border border-line bg-gradient-to-b from-white/[0.04] to-white/[0.012] p-5">
      <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: `linear-gradient(90deg, ${accent}, transparent)` }} />
      <div className="flex items-start justify-between gap-3">
        <div className="font-mono text-[11.5px] font-semibold uppercase tracking-[0.22em] text-muted">{label}</div>
        {icon && <span className="grid size-9 place-items-center rounded-[10px]" style={{ background: `color-mix(in srgb, ${accent} 12%, transparent)`, color: accent }}><DashIcon k={icon} className="size-[18px]" /></span>}
      </div>
      <div className="mt-3 font-num text-[36px] font-bold leading-none tabular-nums text-premium">{value}</div>
      {sub && <div className="mt-2 text-[12.5px] text-muted">{sub}</div>}
      {extra && <div className="mt-auto pt-4">{extra}</div>}
    </div>
  );
}
