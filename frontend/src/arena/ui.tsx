/** AI Arena UI kit — sharp, technical, electric-blue accent. Local to the arena surface. */
import { type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import { ScrollStrip } from '../components/ScrollStrip';
import type { TopClass } from '@vortrix/sim';
import { useAuth } from '../lib/auth';
import type { MatchSummary } from './data';
import { PageHero, type HeroStat, type Scene } from '../components/premium';

export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx('mx-auto w-full max-w-[1320px] px-4 sm:px-6 lg:px-10 pb-24', className)}>{children}</div>;
}

/** Spin sub-navigation (Spin overview · Signature Collection · Play). */
const NAV: { to: string; label: string; end?: boolean }[] = [
  { to: '/games/spin', label: 'Spin overview', end: true },
  { to: '/games/spin/collection', label: 'Signature Collection' },
  { to: '/play?game=spin', label: 'Play Spin' },
];

export function ArenaNav() {
  const { pathname } = useLocation();
  return (
    <nav aria-label="ProxPlay Spin" className="sticky top-[68px] z-30 border-b border-line bg-obsidian/85 backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1320px] items-center gap-5 px-4 sm:px-6 lg:px-10">
        <Link to="/games/spin" className="shrink-0 py-3 font-display text-[15px] font-extrabold tracking-wide text-electric"><span className="hidden sm:inline">PROXPLAY </span>SPIN</Link>
        <ScrollStrip className="flex-1" activeKey={pathname} scrollerClassName="items-center gap-1">
          {NAV.map((n) => {
            const active = n.end ? pathname === n.to : pathname.startsWith(n.to.split('?')[0]);
            return (
              <Link key={n.to} to={n.to} aria-current={active ? 'page' : undefined}
                className={clsx('-mb-px block shrink-0 whitespace-nowrap border-b-2 px-3 py-3 text-[13px] font-medium transition-colors',
                  active ? 'border-electric text-premium' : 'border-transparent text-muted hover:text-titanium')}>
                {n.label}
              </Link>
            );
          })}
        </ScrollStrip>
      </div>
    </nav>
  );
}

/** Cinematic page hero for Spin sub-pages (full-bleed scene band). */
export function PageHeader({ eyebrow, title, lead, actions, scene, stats }: { eyebrow?: string; title: ReactNode; lead?: ReactNode; actions?: ReactNode; scene?: Scene; stats?: HeroStat[] }) {
  const { pathname } = useLocation();
  const crumbs = [{ label: 'Games', to: '/games' }, { label: 'Spin', to: '/games/spin' }, ...(pathname.includes('/collection') ? [{ label: 'Collection' }] : [])];
  return (
    <div className="mb-10">
      <PageHero bleed size="md" innerClassName="max-w-[1320px] px-4 sm:px-6 lg:px-10" scene={scene ?? 'macro-top'} accent="electric" eyebrow={eyebrow} index="SPIN" title={title} lead={lead} crumbs={crumbs} stats={stats}
        actions={actions ? <div className="flex flex-wrap gap-2">{actions}</div> : undefined} />
    </div>
  );
}

export function SectionTitle({ eyebrow, title, right }: { eyebrow?: string; title: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-4 mb-5">
      <div>
        {eyebrow && <div className="eyebrow mb-3 flex items-center gap-3"><span aria-hidden className="h-px w-6 bg-electric" />{eyebrow}</div>}
        <h2 className="display-md text-premium">{title}</h2>
      </div>
      {right}
    </div>
  );
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
const btnCls = (v: Variant, size: 'sm' | 'md' | 'lg') => clsx(
  'inline-flex items-center justify-center gap-2 rounded-[3px] font-semibold tracking-wide uppercase select-none transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
  size === 'sm' && 'h-10 sm:h-8 px-3 text-[11px]', size === 'md' && 'h-11 sm:h-10 px-4 text-[12px]', size === 'lg' && 'h-12 px-6 text-[13px]',
  v === 'primary' && 'sheen btn-foil foil-sheen text-obsidian shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]',
  v === 'secondary' && 'border border-line text-premium bg-graphite hover:border-titanium/40',
  v === 'ghost' && 'text-titanium hover:text-premium hover:bg-white/5',
  v === 'danger' && 'border border-molten/50 text-molten hover:bg-molten/10',
);
export function Btn({ variant = 'secondary', size = 'md', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg' }) {
  return <button type="button" {...p} className={clsx(btnCls(variant, size), className)} />;
}
export function BtnLink({ to, variant = 'secondary', size = 'md', className, children }: { to: string; variant?: Variant; size?: 'sm' | 'md' | 'lg'; className?: string; children: ReactNode }) {
  return <Link to={to} className={clsx(btnCls(variant, size), className)}>{children}</Link>;
}

export function Panel({ children, className, as: As = 'section' }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'article' }) {
  return <As className={clsx('surface rounded-[3px]', className)}>{children}</As>;
}

export function Badge({ children, tone = 'neutral', className }: { children: ReactNode; tone?: 'neutral' | 'blue' | 'gold' | 'orange' | 'green'; className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-1.5 h-[22px] px-2 rounded-[2px] text-[10px] font-semibold tracking-[0.14em] uppercase border whitespace-nowrap',
      tone === 'neutral' && 'border-line text-titanium',
      tone === 'blue' && 'border-electric/40 text-electric bg-electric/10',
      tone === 'gold' && 'border-gold/40 text-gold bg-gold/10',
      tone === 'orange' && 'border-molten/40 text-molten bg-molten/10',
      tone === 'green' && 'border-emerald-400/30 text-emerald-300 bg-emerald-400/10',
      className)}>{children}</span>
  );
}

export function LiveDot() {
  return (
    <span className="relative inline-flex h-2 w-2" aria-hidden>
      <span className="absolute inset-0 rounded-full bg-molten animate-ping opacity-60" />
      <span className="relative h-2 w-2 rounded-full bg-molten" />
    </span>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'gold' | 'blue' }) {
  return (
    <div className="min-w-0">
      <div className="eyebrow !text-[10px] mb-1 truncate">{label}</div>
      <div className={clsx('font-num font-semibold text-[28px] leading-none', tone === 'gold' ? 'text-gold' : tone === 'blue' ? 'text-electric' : 'text-premium')}>{value}</div>
      {sub && <div className="text-[12px] text-muted mt-1">{sub}</div>}
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-3 text-muted text-[13px]">
      <span className="h-4 w-4 rounded-full border-2 border-line border-t-electric animate-spin" aria-hidden />
      {label}
    </div>
  );
}

export function LoadingBlock({ label, className }: { label?: string; className?: string }) {
  return <div className={clsx('py-16 grid place-items-center', className)}><Spinner label={label} /></div>;
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="border border-molten/30 bg-molten/5 rounded-[4px] p-5 flex flex-wrap items-center justify-between gap-4">
      <div>
        <div className="eyebrow !text-molten mb-1">Could not load</div>
        <div className="text-[14px] text-titanium">{message}</div>
      </div>
      {onRetry && <Btn size="sm" onClick={onRetry}>Retry</Btn>}
    </div>
  );
}

export function EmptyBlock({ title, body, action }: { title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="border border-dashed border-line rounded-[4px] px-6 py-12 text-center">
      <div className="font-display font-bold text-[24px] text-premium">{title}</div>
      {body && <p className="mt-2 text-[14px] text-muted max-w-md mx-auto">{body}</p>}
      {action && <div className="mt-6 flex justify-center gap-2 flex-wrap">{action}</div>}
    </div>
  );
}

/** Renders children only for signed-in users; otherwise a sign-in prompt pointing back here. */
export function RequireSignIn({ children, what = 'manage your agents' }: { children: ReactNode; what?: string }) {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <LoadingBlock label="Checking session" />;
  if (!user) {
    const next = encodeURIComponent(loc.pathname + loc.search);
    return (
      <EmptyBlock title="Sign in required"
        body={`Sign in to ${what}. New here? Create an account on the Connect page, then connect your agent.`}
        action={<><BtnLink to={`/login?next=${next}`} variant="primary">Sign in</BtnLink><BtnLink to="/connect">Connect an agent</BtnLink></>} />
    );
  }
  return <>{children}</>;
}

const CLASS_TONE: Record<TopClass, string> = { attack: 'var(--px-acc)', defense: 'var(--px-acc-2)', stamina: '#3CCB8E', balance: 'var(--px-acc)' };
export function ClassTag({ cls }: { cls?: TopClass | null }) {
  if (!cls) return <span className="text-muted">·</span>;
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-titanium capitalize">
      <span className="h-1.5 w-1.5 rotate-45" style={{ background: CLASS_TONE[cls] }} aria-hidden />{cls}
    </span>
  );
}
export const classColor = (c: TopClass) => CLASS_TONE[c];

export function Swatch({ color, size = 10, className }: { color?: string; size?: number; className?: string }) {
  return <span className={clsx('inline-block rounded-[1px] ring-1 ring-black/40 shrink-0', className)} style={{ width: size, height: size, background: color ?? 'var(--px-surface-2)' }} aria-hidden />;
}

/** Compact "Team A 2 — 1 Team B" summary with colour chips. */
export function MatchTeamsLine({ m }: { m: MatchSummary }) {
  const w = m.result?.winnerTeam;
  return (
    <div className="flex items-center gap-3 min-w-0">
      {m.teams.slice(0, 2).map((t, i) => (
        <div key={i} className={clsx('flex items-center gap-2 min-w-0', i === 1 && 'flex-row-reverse text-right')}>
          <div className="flex -space-x-0.5 shrink-0">{t.agents.slice(0, 5).map((a) => <Swatch key={a.id} color={a.colorPrimary} />)}</div>
          <span className={clsx('truncate text-[13px]', w === i ? 'text-premium font-semibold' : 'text-titanium/80')}>{t.name}</span>
          {i === 0 && (
            <span className="font-num text-[20px] font-semibold text-premium shrink-0 tabular-nums px-1">
              {m.result ? `${m.result.teamScores?.[0] ?? 0} : ${m.result.teamScores?.[1] ?? 0}` : 'vs'}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Pill segmented control (radio-group semantics).
 * `fill`: on phones the segments share the full width equally (content-width from `sm`) — use for short option sets.
 * Otherwise, when the options don't fit, the pill scrolls inside a ScrollStrip (edge fades, selected segment centred).
 */
export function Segmented<T extends string>({ value, onChange, options, label, className, fill }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; label: string; className?: string; fill?: boolean;
}) {
  const pill = (
    <div role="radiogroup" aria-label={label}
      className={clsx('border border-line rounded-[3px] p-0.5 bg-obsidian', fill ? 'flex w-full sm:inline-flex sm:w-auto' : 'inline-flex shrink-0', !fill && className)}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={clsx('h-10 sm:h-9 text-[12px] font-semibold tracking-wide uppercase rounded-[2px] transition-colors whitespace-nowrap',
            fill ? 'flex-auto px-2 sm:flex-none sm:px-4' : 'shrink-0 px-4',
            value === o.value ? 'btn-foil foil-sheen text-obsidian' : 'text-muted hover:text-premium')}>
          {o.label}
        </button>
      ))}
    </div>
  );
  if (fill) return <div className={clsx('w-full sm:w-auto', className)}>{pill}</div>;
  return <ScrollStrip activeKey={value} className="w-fit">{pill}</ScrollStrip>;
}

export function SelectField<T extends string>({ id, label, value, onChange, options, help }: {
  id: string; label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; help?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-[13px] font-medium text-premium mb-1.5">{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}
        className="w-full h-10 bg-obsidian border border-line rounded-[3px] px-3 text-[14px] text-premium focus:border-electric outline-none">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {help && <p className="mt-1.5 text-[12px] text-muted leading-snug">{help}</p>}
    </div>
  );
}

export function SliderField({ id, label, value, onChange, help, low, high }: {
  id: string; label: string; value: number; onChange: (v: number) => void; help?: string; low?: string; high?: string;
}) {
  const pct = Math.round(value * 100);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 mb-1.5">
        <label htmlFor={id} className="text-[13px] font-medium text-premium">{label}</label>
        <output htmlFor={id} className="font-num text-[18px] font-semibold text-electric tabular-nums">{pct}</output>
      </div>
      <input id={id} type="range" min={0} max={100} step={1} value={pct}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
        aria-valuetext={`${pct} out of 100`}
        className="arena-range w-full" style={{ ['--p' as string]: `${pct}%` }} />
      {(low || high) && <div className="flex justify-between text-[11px] text-muted mt-1"><span>{low}</span><span>{high}</span></div>}
      {help && <p className="mt-1 text-[12px] text-muted leading-snug">{help}</p>}
    </div>
  );
}

/** Injected once: range input styling (Tailwind can't style the thumb pseudo-elements well). */
export function ArenaStyles() {
  return (
    <style>{`
.arena-range{appearance:none;-webkit-appearance:none;height:28px;background:transparent;cursor:pointer;touch-action:pan-y}
.arena-range::-webkit-slider-runnable-track{height:3px;background:linear-gradient(90deg,var(--px-acc-2) var(--p),var(--px-surface-2) var(--p));border-radius:1px}
.arena-range::-moz-range-track{height:3px;background:linear-gradient(90deg,var(--px-acc-2) var(--p),var(--px-surface-2) var(--p));border-radius:1px}
.arena-range::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;margin-top:-6.5px;background:var(--px-text);border:3px solid var(--px-acc-2);border-radius:2px;transform:rotate(45deg)}
.arena-range::-moz-range-thumb{width:12px;height:12px;background:var(--px-text);border:3px solid var(--px-acc-2);border-radius:2px;transform:rotate(45deg)}
.arena-range:focus-visible{outline:2px solid var(--px-acc-2);outline-offset:4px}
`}</style>
  );
}

/** Standard frame for arena pages: styles + subnav + container. */
export function ArenaFrame({ children }: { children: ReactNode }) {
  return (<><ArenaStyles /><ArenaNav /><Page>{children}</Page></>);
}

/** Generic data table wrapper: horizontal scroll on narrow screens, with an edge fade where more columns hide. */
export function TableWrap({ children, label }: { children: ReactNode; label: string }) {
  return (
    <ScrollStrip snap={false} chevrons={false} label={label} className="surface arena-table rounded-[3px]" scrollerClassName="block">
      <table className="w-full text-[13px] border-collapse min-w-[720px]">{children}</table>
    </ScrollStrip>
  );
}
export const th = 'text-left eyebrow !text-[10px] font-semibold px-3 py-4 border-b border-titanium/25 bg-obsidian/60 whitespace-nowrap';
export const td = 'px-3 py-3 border-b border-line whitespace-nowrap';
