/**
 * Shared parts for the player sections (Games, Tournaments, Leaderboards, Wallet): page frame, compact header, stat strip,
 * search, game taxonomy, live economy values and the small status atoms. Built on the dashboard shell (Card, PillTabs,
 * tokens) so every section reads as part of the same product.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import './sections.css';
import { usePoll } from '../../lib/arena';
import { GAME_BRAND, isGameId, type GameId, type ModeDef } from '../../lib/games';
import { DashIcon } from '../dash/DashShell';

/* ------------------------------------------------------------------ page frame */
/** Page wrapper: a container query root with the shell's vertical rhythm. Outside the shell it adds its own frame. */
export function SxPage({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return <div className={clsx('sx-page dash-page', className)} aria-label={label}>{children}</div>;
}

/** Compact page header: icon tile, display title, one line of context; actions on the right. */
export function SxHead({ icon, title, sub, right, accent = 'var(--px-acc)', crumb }: { icon: string; title: ReactNode; sub?: ReactNode; right?: ReactNode; accent?: string; crumb?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="flex min-w-0 flex-[1_1_320px] items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-[12px] border" style={{ color: accent, background: `color-mix(in srgb, ${accent} 8%, transparent)`, borderColor: `color-mix(in srgb, ${accent} 25%, transparent)` }}><DashIcon k={icon} className="size-[19px]" /></span>
        <div className="min-w-0">
          {crumb && <div className="mb-0.5 truncate text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">{crumb}</div>}
          <h1 className="sx-title dash-display font-display font-black uppercase tracking-tight text-premium">{title}</h1>
          {sub && <p className="mt-1 text-[12.5px] leading-snug text-titanium/75">{sub}</p>}
        </div>
      </div>
      {right && <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">{right}</div>}
    </header>
  );
}

/** One card holding several key figures in a row, divided by hairlines; wraps to two columns on narrow screens. */
export function StatStrip({ items, className }: { items: { k: string; v: ReactNode; sub?: ReactNode; accent?: string; to?: string; onClick?: () => void }[]; className?: string }) {
  const n = items.length;
  return (
    <div role="list" className={clsx('dash-card grid grid-cols-2', n >= 4 ? '@min-[640px]:grid-cols-4' : n === 3 ? '@min-[520px]:grid-cols-3' : '', n >= 5 && '@min-[900px]:grid-cols-5', className)}>
      {items.map((it, i) => {
        const body = (
          <>
            <span aria-hidden className="absolute inset-x-0 top-0 h-px" style={{ background: `linear-gradient(90deg, ${it.accent ?? 'var(--px-acc)'}, transparent 70%)` }} />
            <span className="block truncate text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">{it.k}</span>
            <span className="mt-1 block truncate font-num text-[clamp(19px,calc(10px+0.75vw),26px)] font-semibold leading-none tracking-tight text-premium">{it.v}</span>
            {it.sub && <span className="mt-1 block truncate text-[11.5px] text-muted">{it.sub}</span>}
          </>
        );
        const cls = clsx('relative min-w-0 px-[var(--dash-pad)] py-3 text-left', i % 2 === 1 && 'border-l border-line/70', i >= 2 && 'border-t border-line/70',
          n >= 4 && '@min-[640px]:border-t-0 @min-[640px]:border-l', n >= 4 && i === 0 && '@min-[640px]:border-l-0', n === 3 && '@min-[520px]:border-t-0 @min-[520px]:border-l', n === 3 && i === 0 && '@min-[520px]:border-l-0',
          (it.to || it.onClick) && 'transition-colors hover:bg-white/[0.03]');
        if (it.to) return <Link key={it.k} role="listitem" to={it.to} className={cls}>{body}</Link>;
        if (it.onClick) return <button key={it.k} role="listitem" type="button" onClick={it.onClick} className={cls}>{body}</button>;
        return <div key={it.k} role="listitem" className={cls}>{body}</div>;
      })}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder = 'Search', label = 'Search', className }: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string; className?: string }) {
  return (
    <label className={clsx('relative block min-w-0', className)}>
      <span className="sr-only">{label}</span>
      <svg viewBox="0 0 16 16" aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="sx-input !pl-8" autoComplete="off" spellCheck={false} />
    </label>
  );
}

/** Native select in the shell style (keyboard and screen reader friendly by default). */
export function SxSelect<T extends string>({ value, onChange, options, label, className }: { value: T; onChange: (v: T) => void; options: { id: T; label: string }[]; label: string; className?: string }) {
  return (
    <label className={clsx('relative block min-w-0', className)}>
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className="sx-input cursor-pointer" aria-label={label}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  );
}

/** Small toggle chip used for boolean filters ("Entered only", "My agents"). */
export function ToggleChip({ on, onChange, children, tone = 'var(--px-acc)' }: { on: boolean; onChange: (v: boolean) => void; children: ReactNode; tone?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)}
      className={clsx('inline-flex h-[var(--dash-ctl)] shrink-0 items-center gap-2 whitespace-nowrap rounded-[11px] border px-3 text-[12.5px] font-semibold transition-colors', on ? 'text-obsidian' : 'border-line text-titanium hover:border-titanium/40 hover:text-premium')}
      style={on ? { background: tone, borderColor: tone } : undefined}>
      <span aria-hidden className="size-1.5 rounded-full" style={{ background: on ? 'currentColor' : tone }} />{children}
    </button>
  );
}

/** Count badge for tabs. */
export const TabCount = ({ n, active }: { n: number; active?: boolean }) => <span className={clsx('rounded-full px-1.5 font-num text-[11px] leading-[18px]', active ? 'bg-black/25' : 'bg-white/[0.08] text-muted')}>{n}</span>;

export function LiveDot({ color = '#3DDC97', size = 'size-1.5' }: { color?: string; size?: string }) {
  return (
    <span className={clsx('relative inline-flex shrink-0', size)} aria-hidden>
      <span className="absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:hidden" style={{ background: color }} />
      <span className="relative inline-flex size-full rounded-full" style={{ background: color }} />
    </span>
  );
}

export function Pill({ children, color, className }: { children: ReactNode; color?: string; className?: string }) {
  return <span className={clsx('inline-flex h-[22px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 text-[10.5px] font-semibold uppercase leading-none tracking-[0.1em]', !color && 'border-white/10 text-muted', className)}
    style={color ? { color, borderColor: `color-mix(in srgb, ${color} 33%, transparent)`, background: `color-mix(in srgb, ${color} 8%, transparent)` } : undefined}>{children}</span>;
}

/* ------------------------------------------------------------------ states */
export function EmptyCard({ title, copy, action, icon = 'grid', className }: { title: string; copy?: ReactNode; action?: ReactNode; icon?: string; className?: string }) {
  return (
    <div className={clsx('dash-card flex flex-col items-center justify-center gap-2 px-6 py-10 text-center', className)}>
      <span className="grid size-10 place-items-center rounded-full border border-line text-muted"><DashIcon k={icon} className="size-[18px]" /></span>
      <p className="text-[14px] font-semibold text-premium">{title}</p>
      {copy && <p className="max-w-md text-[12.5px] leading-relaxed text-muted">{copy}</p>}
      {action && <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
export function ErrorCard({ error, onRetry, className }: { error: ReactNode; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={clsx('flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-red-400/30 bg-red-400/[0.06] px-4 py-3 text-[13px] text-titanium', className)}>
      <span>{error}</span>
      {onRetry && <button type="button" onClick={onRetry} className="dash-btn dash-btn-sm">Try again</button>}
    </div>
  );
}
export const Skel = ({ className }: { className?: string }) => <div aria-hidden className={clsx('dash-skel', className)} />;

/* ------------------------------------------------------------------ data */
/** Live economy values from GET /api/site (the entry fee is configurable, never assumed). */
export function useEconomy() {
  const q = usePoll<any>('/site', 120000);
  const fee = Number(q.data?.economy?.entryFee);
  return { entryFee: Number.isFinite(fee) ? fee : null, commissionPct: q.data?.economy?.commissionPct ?? null, loading: q.loading && !q.data };
}

/** Width of an element, tracked with a ResizeObserver. */
export function useBoxWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    setW(Math.round(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/* ------------------------------------------------------------------ games */
export type ModeKind = 'duel' | 'ffa' | 'team';
/** Duel: two sides of one. Team: several agents per side. Free for all: three or more sides of one. */
export const modeKind = (m: Pick<ModeDef, 'teams' | 'perTeam'>): ModeKind => (m.perTeam > 1 ? 'team' : m.teams > 2 ? 'ffa' : 'duel');
export const MODE_KIND_LABEL: Record<ModeKind, string> = { duel: '1v1', ffa: 'Free for all', team: 'Team' };
/** Short mode tag for chips: 1v1, FFA 6, 3v3, Open 2 to 10, 2 overs. */
export function modeTag(m: ModeDef): string {
  if (m.id === 'open') return m.minPlayers && m.maxPlayers ? `Open ${m.minPlayers} to ${m.maxPlayers}` : 'Open';
  if (/^ffa\d+$/.test(m.id)) return `FFA ${m.id.slice(3)}`;
  if (/^\d+v\d+$/.test(m.id)) return m.id;
  if (/^(\d)over$/.test(m.id)) return `${m.id[0]} over${m.id[0] === '1' ? '' : 's'}`;
  return m.label;
}

export type GameCategory = 'combat' | 'racing' | 'strategy' | 'cards';
/** Catalogue shelves. UI only: groups the arenas the way players browse them. */
export const CATEGORY_OF: Partial<Record<GameId, GameCategory>> = {
  spin: 'combat', smash: 'combat', knockout: 'combat', tankriot: 'combat',
  turbodrift: 'racing', chaosrun: 'racing', corerun: 'racing',
  chess: 'strategy', dotsboxes: 'strategy', quaddrop: 'strategy', chainburst: 'strategy', fleetstrike: 'strategy',
  stackdown: 'cards', poker: 'cards', cricket: 'cards',
};
export const CATEGORY_LABEL: Record<GameCategory, string> = { combat: 'Combat', racing: 'Racing', strategy: 'Board and strategy', cards: 'Cards and sport' };
export const categoryOf = (g: GameId): GameCategory => CATEGORY_OF[g] ?? 'strategy';

export function GameThumb({ game, size = 36, className }: { game: string; size?: number; className?: string }) {
  if (!isGameId(game)) return <span className={clsx('shrink-0 rounded-[9px] bg-white/5', className)} style={{ width: size, height: size }} />;
  return <img src={GAME_BRAND[game].art} alt="" loading="lazy" className={clsx('shrink-0 rounded-[9px] object-cover ring-1 ring-white/10', className)} style={{ width: size, height: size }} />;
}

/* ------------------------------------------------------------------ numbers */
export const n0 = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '…' : Math.round(n).toLocaleString('en-US'));
export const pct0 = (r: number | null | undefined) => (r == null || !Number.isFinite(r) ? null : Math.round(r * 100));
/** Placing words: 1st, 2nd, 3rd, 4th. */
export const ordinal = (n: number) => { const v = n % 100; return `${n}${['th', 'st', 'nd', 'rd'][(v - 20) % 10] || ['th', 'st', 'nd', 'rd'][v] || 'th'}`; };
/** Short relative time: just now, 5m ago, 3h ago, 2d ago. */
export function ago(v?: string | null): string {
  const t = v ? Date.parse(v) : NaN;
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`;
}
