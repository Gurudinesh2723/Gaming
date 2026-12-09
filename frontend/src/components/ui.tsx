/**
 * ProxPlay shared UI primitives. Imported by site + arena pages.
 * Rules: 1px hairlines (border-line), radii <= 4px, accents used deliberately
 * (electric = agents/API, molten = live/action, gold = credits/winners).
 */
import type React from 'react';
import {
  forwardRef, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode,
  type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { Link } from 'react-router-dom';
import { motion, useInView, useReducedMotion } from 'motion/react';
import clsx from 'clsx';
import { ScrollStrip } from './ScrollStrip';
import BrandMark from './brand/BrandMark';

export type Accent = 'electric' | 'molten' | 'gold' | 'neutral';

const ACCENT_BG: Record<Accent, string> = {
  electric: 'btn-foil foil-sheen text-obsidian',
  molten: 'btn-foil foil-sheen text-obsidian',
  gold: 'bg-gold text-obsidian hover:brightness-110',
  neutral: 'bg-premium text-obsidian hover:bg-white',
};
const ACCENT_TEXT: Record<Accent, string> = {
  electric: 'text-electric', molten: 'text-molten', gold: 'text-gold', neutral: 'text-premium',
};
const ACCENT_BORDER: Record<Accent, string> = {
  electric: 'border-electric', molten: 'border-molten', gold: 'border-gold', neutral: 'border-titanium',
};
const SECONDARY_HOVER: Record<Accent, string> = {
  electric: 'hover:text-electric hover:border-electric/60', molten: 'hover:text-molten hover:border-molten/60', gold: 'hover:text-gold hover:border-gold/60', neutral: '',
};
const OUTLINE: Record<Accent, string> = {
  electric: 'border-electric/50 text-electric', molten: 'border-molten/50 text-molten', gold: 'border-gold/50 text-gold', neutral: 'border-line text-titanium',
};
const SOLID: Record<Accent, string> = {
  electric: 'bg-electric text-obsidian', molten: 'bg-molten text-obsidian', gold: 'bg-gold text-obsidian', neutral: 'bg-premium text-obsidian',
};
export const accentText = (a: Accent) => ACCENT_TEXT[a];
export const accentBorder = (a: Accent) => ACCENT_BORDER[a];

/* ---------------------------------------------------------------- Layout */

export function Container({ children, className, wide, style }: { children: ReactNode; className?: string; wide?: boolean; style?: CSSProperties }) {
  return <div style={style} className={clsx('mx-auto w-full px-5 sm:px-8', wide ? 'max-w-[1600px]' : 'max-w-[1360px]', className)}>{children}</div>;
}

/* ---------------------------------------------------------------- Button */

type ButtonBase = {
  variant?: 'primary' | 'secondary' | 'ghost';
  accent?: Accent;
  size?: 'sm' | 'md' | 'lg';
  arrow?: boolean;
  className?: string;
  children: ReactNode;
};
export type ButtonProps = ButtonBase & (
  | ({ to: string; href?: never } & { onClick?: () => void; replace?: boolean })
  | ({ href: string; to?: never } & { onClick?: () => void })
  | ({ to?: undefined; href?: undefined } & ButtonHTMLAttributes<HTMLButtonElement>)
);

function buttonClasses(variant: ButtonBase['variant'], accent: Accent, size: ButtonBase['size']) {
  return clsx(
    'group/btn relative inline-flex items-center justify-center gap-3 rounded-[2px] font-semibold uppercase tracking-[0.14em] whitespace-nowrap select-none',
    'transition-[background-color,color,border-color,transform] duration-200 ease-out active:translate-y-px',
    'disabled:opacity-40 disabled:cursor-not-allowed disabled:active:translate-y-0',
    size === 'sm' ? 'h-11 px-4 text-[10.5px] sm:h-9' : size === 'lg' ? 'h-14 px-8 text-[12px]' : 'h-11 px-6 text-[11px]',
    variant === 'primary' && clsx('sheen shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_10px_30px_-12px_rgba(0,0,0,0.6)]', ACCENT_BG[accent]),
    variant === 'secondary' && clsx('sheen border border-titanium/30 text-premium hover:border-titanium/70 bg-obsidian/30 backdrop-blur-sm', SECONDARY_HOVER[accent]),
    variant === 'ghost' && clsx('text-titanium hover:text-premium px-0 h-auto', size === 'sm' && 'px-0'),
  );
}

function Arrow() {
  return (
    <svg width="18" height="10" viewBox="0 0 18 10" fill="none" aria-hidden className="transition-transform duration-300 group-hover/btn:translate-x-1">
      <path d="M0 5h16M12 1l4 4-4 4" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

export function Button(props: ButtonProps) {
  const { variant = 'primary', accent = 'neutral', size = 'md', arrow, className, children } = props;
  const cls = clsx(buttonClasses(variant, accent, size), className);
  const inner = <>{children}{arrow && <Arrow />}</>;
  if ('to' in props && props.to !== undefined) {
    return <Link to={props.to} replace={(props as { replace?: boolean }).replace} onClick={props.onClick} className={cls}>{inner}</Link>;
  }
  if ('href' in props && props.href !== undefined) {
    return <a href={props.href} onClick={props.onClick} className={cls}>{inner}</a>;
  }
  const { variant: _v, accent: _a, size: _s, arrow: _ar, className: _c, children: _ch, to: _to, href: _h, ...rest } = props as ButtonBase & ButtonHTMLAttributes<HTMLButtonElement> & { to?: string; href?: string };
  return <button type="button" {...rest} className={cls}>{inner}</button>;
}

/* ---------------------------------------------------------------- Typography */

export function Eyebrow({ children, accent, className, index }: { children: ReactNode; accent?: Accent; className?: string; index?: string }) {
  return (
    <div className={clsx('eyebrow flex items-center gap-3', accent && ACCENT_TEXT[accent], className)}>
      {index && <span className="font-num text-[13px] tracking-[0.08em] text-muted">{index}</span>}
      {index && <span aria-hidden className="h-px w-6 bg-current opacity-50" />}
      <span>{children}</span>
    </div>
  );
}

export function SectionHeader({
  eyebrow, title, copy, accent, index, align = 'left', action, className, as: As = 'h2', size = 'lg',
}: {
  eyebrow?: ReactNode; title: ReactNode; copy?: ReactNode; accent?: Accent; index?: string;
  align?: 'left' | 'center'; action?: ReactNode; className?: string; as?: 'h1' | 'h2' | 'h3'; size?: 'md' | 'lg' | 'xl';
}) {
  return (
    <div className={clsx('flex flex-col gap-6 md:flex-row md:items-end md:justify-between', align === 'center' && 'md:flex-col md:items-center text-center', className)}>
      <div className={clsx('max-w-3xl', align === 'center' && 'mx-auto')}>
        {eyebrow && <Eyebrow accent={accent} index={index} className={clsx('mb-5', align === 'center' && 'justify-center')}>{eyebrow}</Eyebrow>}
        <As className={clsx('font-display font-extrabold text-premium',
          size === 'xl' ? 'display-xl' : size === 'lg' ? 'display-lg' : 'display-md')}>
          {title}
        </As>
        {copy && <p className="mt-5 max-w-xl text-[15px] leading-relaxed text-titanium/80">{copy}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/* ---------------------------------------------------------------- Badges */

export function Badge({ children, accent = 'neutral', variant = 'outline', className, dot, title }: {
  children: ReactNode; accent?: Accent; variant?: 'outline' | 'solid' | 'subtle'; className?: string; dot?: boolean; title?: string;
}) {
  return (
    <span title={title} className={clsx(
      'inline-flex h-6 items-center gap-1.5 rounded-[2px] px-2 text-[10px] font-semibold uppercase tracking-[0.16em] whitespace-nowrap',
      variant === 'outline' && clsx('border', OUTLINE[accent]),
      variant === 'solid' && SOLID[accent],
      variant === 'subtle' && clsx('bg-carbon/70', accent === 'neutral' ? 'text-titanium' : ACCENT_TEXT[accent]),
      className,
    )}>
      {dot && <span aria-hidden className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

/** Must be shown on any record with isDemo = true. */
export function DemoBadge({ className }: { className?: string }) {
  return (
    <span title="Demonstration data, not a real event or result"
      className={clsx('inline-flex h-6 items-center rounded-[2px] border border-dashed border-titanium/40 px-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-titanium', className)}>
      Demo
    </span>
  );
}

/** Pulsing LIVE pill — only render for genuinely live matches/broadcasts. */
export function LiveBadge({ className, label = 'Live' }: { className?: string; label?: string }) {
  return (
    <span className={clsx('inline-flex h-6 items-center gap-2 rounded-[2px] bg-molten/12 px-2 text-[10px] font-bold uppercase tracking-[0.2em] text-molten', className)}>
      <span className="relative flex size-1.5">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-molten opacity-70" />
        <span className="relative inline-flex size-1.5 rounded-full bg-molten" />
      </span>
      {label}
    </span>
  );
}

const STATUS_MAP: Record<string, { label: string; accent: Accent }> = {
  upcoming: { label: 'Upcoming', accent: 'neutral' },
  live: { label: 'Live', accent: 'molten' },
  completed: { label: 'Completed', accent: 'gold' },
  pending: { label: 'Pending', accent: 'neutral' },
  approved: { label: 'Approved', accent: 'electric' },
  rejected: { label: 'Rejected', accent: 'molten' },
  cancelled: { label: 'Cancelled', accent: 'neutral' },
  waitlisted: { label: 'Waitlisted', accent: 'neutral' },
  final: { label: 'Final', accent: 'gold' },
  scheduled: { label: 'Scheduled', accent: 'neutral' },
  open: { label: 'Open', accent: 'electric' },
  running: { label: 'Running', accent: 'electric' },
  queued: { label: 'Queued', accent: 'neutral' },
  failed: { label: 'Failed', accent: 'molten' },
  done: { label: 'Done', accent: 'gold' },
};
export function StatusBadge({ status, className }: { status: string | null | undefined; className?: string }) {
  const s = (status ?? 'unknown').toLowerCase();
  if (s === 'live') return <LiveBadge className={className} />;
  const m = STATUS_MAP[s] ?? { label: s, accent: 'neutral' as Accent };
  return <Badge accent={m.accent} className={className}>{m.label}</Badge>;
}

/* ---------------------------------------------------------------- Stats & panels */

export function StatBlock({ label, value, sub, accent, size = 'md', className }: {
  label: ReactNode; value: ReactNode; sub?: ReactNode; accent?: Accent; size?: 'sm' | 'md' | 'lg'; className?: string;
}) {
  return (
    <div className={clsx('flex flex-col gap-2', className)}>
      <span className="eyebrow">{label}</span>
      <span className={clsx('font-num font-semibold leading-none', accent ? ACCENT_TEXT[accent] : 'text-premium',
        size === 'lg' ? 'text-[56px]' : size === 'sm' ? 'text-[24px]' : 'text-[38px]')}>{value}</span>
      {sub && <span className="text-[12px] text-muted">{sub}</span>}
    </div>
  );
}

export function Panel({ children, className, title, eyebrow, action, accent, padded = true, as: As = 'section' }: {
  children: ReactNode; className?: string; title?: ReactNode; eyebrow?: ReactNode; action?: ReactNode;
  accent?: Accent; padded?: boolean; as?: 'section' | 'div' | 'article';
}) {
  return (
    <As className={clsx('surface relative rounded-[3px]', className)}>
      {accent && <span aria-hidden className={clsx('absolute left-0 top-0 h-px w-16', {
        electric: 'bg-electric', molten: 'bg-molten', gold: 'bg-gold', neutral: 'bg-titanium',
      }[accent])} />}
      {(title || eyebrow || action) && (
        <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
          <div>
            {eyebrow && <div className="eyebrow mb-1.5">{eyebrow}</div>}
            {title && <h3 className="font-display text-[22px] font-bold text-premium">{title}</h3>}
          </div>
          {action}
        </header>
      )}
      <div className={clsx(padded && 'p-5 sm:p-6')}>{children}</div>
    </As>
  );
}

/* ---------------------------------------------------------------- States */

export function Spinner({ className, label = 'Loading' }: { className?: string; label?: string }) {
  return (
    <span role="status" aria-label={label} className={clsx('inline-block size-5', className)}>
      <TopGlyph className="size-full" />
    </span>
  );
}

/** Spinning-top glyph: a 3-blade disc that spins on a tilted axis with a precession sway and a blur arc. */
export function TopGlyph({ className, color = 'currentColor', accent = 'var(--px-acc-2)' }: { className?: string; color?: string; accent?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={clsx('vx-top-sway overflow-visible', className)} fill="none" aria-hidden>
      <ellipse cx="20" cy="36.5" rx="7" ry="1.4" fill={color} fillOpacity=".18" />
      <path d="M20 36 L17.6 27 h4.8 Z" fill={color} fillOpacity=".7" />
      <g transform="translate(20 20) scale(1 0.42)">
        <g className="vx-top-spin">
          <circle r="15" stroke={color} strokeOpacity=".22" />
          {[0, 120, 240].map((a) => (
            <path key={a} transform={`rotate(${a})`} d="M0 -15 A15 15 0 0 1 13 -7.5 L6 -3.5 A7 7 0 0 0 0 -7 Z" fill={color} fillOpacity=".85" />
          ))}
          <path d="M0 -15 A15 15 0 0 1 15 0" stroke={accent} strokeWidth="2.6" strokeLinecap="round" />
          <circle r="4.5" fill={color} />
        </g>
      </g>
      <path d="M15.5 17.5 h9 v-3 h-9 Z" fill={color} fillOpacity=".9" />
    </svg>
  );
}

/** Loading indicator: spinning-top glyph + label. */
export function SpinLoader({ label = 'Loading', className, accent }: { label?: string; className?: string; accent?: string }) {
  return (
    <span role="status" className={clsx('inline-flex flex-col items-center gap-3 text-titanium', className)}>
      <TopGlyph className="size-12" accent={accent} />
      <span className="eyebrow">{label}</span>
    </span>
  );
}

export function LoadingBlock({ label = 'Loading', className }: { label?: string; className?: string }) {
  return (
    <div className={clsx('flex min-h-[180px] items-center justify-center gap-3 text-titanium', className)}>
      <Spinner /> <span className="eyebrow">{label}</span>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('animate-pulse rounded-[2px] bg-carbon/50', className)} />;
}

export function EmptyState({ title, copy, action, className, icon }: {
  title: ReactNode; copy?: ReactNode; action?: ReactNode; className?: string; icon?: ReactNode;
}) {
  return (
    <div className={clsx('surface relative flex flex-col items-center justify-center overflow-hidden rounded-[3px] px-6 py-16 text-center', className)}>
      <div className="mb-5 text-titanium/40">{icon ?? <RingMark className="size-12" />}</div>
      <h3 className="font-display text-[26px] font-bold text-premium">{title}</h3>
      {copy && <p className="mt-3 max-w-md text-[14px] leading-relaxed text-muted">{copy}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, className, title = 'Could not load' }: {
  error: ReactNode; onRetry?: () => void; className?: string; title?: ReactNode;
}) {
  return (
    <div role="alert" className={clsx('flex flex-col items-start gap-3 rounded-[3px] border border-molten/30 bg-molten/[0.04] p-5', className)}>
      <span className="eyebrow text-molten">{title}</span>
      <p className="text-[14px] text-titanium">{error}</p>
      {onRetry && <Button variant="secondary" size="sm" onClick={onRetry}>Retry</Button>}
    </div>
  );
}

export function Notice({ children, accent = 'neutral', className, title }: { children: ReactNode; accent?: Accent; className?: string; title?: ReactNode }) {
  return (
    <div className={clsx('border-l-2 bg-graphite/60 px-4 py-3 text-[13px] leading-relaxed text-titanium', ACCENT_BORDER[accent], className)}>
      {title && <div className={clsx('eyebrow mb-1', ACCENT_TEXT[accent])}>{title}</div>}
      {children}
    </div>
  );
}

/* ---------------------------------------------------------------- Forms */

export function Field({ label, hint, error, required, children, className, htmlFor }: {
  label: ReactNode; hint?: ReactNode; error?: ReactNode; required?: boolean; children: ReactNode; className?: string; htmlFor?: string;
}) {
  return (
    <div className={clsx('flex flex-col gap-2', className)}>
      <label htmlFor={htmlFor} className="eyebrow text-titanium">
        {label}{required && <span className="ml-1 text-molten" aria-hidden>*</span>}
      </label>
      {children}
      {error ? <p className="text-[12px] text-molten" role="alert">{error}</p> : hint ? <p className="text-[12px] text-muted">{hint}</p> : null}
    </div>
  );
}

const inputBase = 'h-12 w-full rounded-[2px] border bg-obsidian px-4 text-[15px] text-premium placeholder:text-muted/60 transition-colors duration-150 focus:outline-none focus-visible:outline-none focus:border-electric disabled:opacity-50';

type InputProps = InputHTMLAttributes<HTMLInputElement> & { label?: ReactNode; hint?: ReactNode; error?: ReactNode; containerClassName?: string };
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ label, hint, error, className, containerClassName, id, required, ...rest }, ref) {
  const auto = useId();
  const iid = id ?? auto;
  const el = (
    <input ref={ref} id={iid} required={required} aria-invalid={!!error || undefined}
      aria-describedby={error || hint ? `${iid}-d` : undefined}
      className={clsx(inputBase, error ? 'border-molten/70' : 'border-line hover:border-titanium/30', className)} {...rest} />
  );
  if (!label) return el;
  return <Field label={label} hint={hint && <span id={`${iid}-d`}>{hint}</span>} error={error && <span id={`${iid}-d`}>{error}</span>} required={required} htmlFor={iid} className={containerClassName}>{el}</Field>;
});

/** Password field with an eye button that shows or hides what was typed. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputProps, 'type'>>(function PasswordInput({ label, hint, error, className, containerClassName, id, required, ...rest }, ref) {
  const auto = useId();
  const iid = id ?? auto;
  const [shown, setShown] = useState(false);
  const el = (
    <div className="relative">
      <input ref={ref} id={iid} type={shown ? 'text' : 'password'} required={required} aria-invalid={!!error || undefined}
        aria-describedby={error || hint ? `${iid}-d` : undefined} autoCapitalize="none" spellCheck={false}
        className={clsx(inputBase, 'pr-12', error ? 'border-molten/70' : 'border-line hover:border-titanium/30', className)} {...rest} />
      <button type="button" onClick={() => setShown((s) => !s)} aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} aria-controls={iid}
        className="absolute inset-y-0 right-0 grid w-12 place-items-center text-muted transition-colors hover:text-premium focus:outline-none focus-visible:text-electric">
        {shown ? (
          <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M3 3l18 18" /><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c5.5 0 9.3 4.6 10 7-.3 1-1.1 2.4-2.3 3.7" /><path d="M6.6 6.6C4.3 8 2.6 10.2 2 12c.8 2.6 4.6 7 10 7 1.9 0 3.6-.5 5-1.3" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M2 12c.8-2.6 4.6-7 10-7s9.2 4.4 10 7c-.8 2.6-4.6 7-10 7S2.8 14.6 2 12z" /><circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>
    </div>
  );
  if (!label) return el;
  return <Field label={label} hint={hint && <span id={`${iid}-d`}>{hint}</span>} error={error && <span id={`${iid}-d`}>{error}</span>} required={required} htmlFor={iid} className={containerClassName}>{el}</Field>;
});

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: ReactNode; hint?: ReactNode; error?: ReactNode; containerClassName?: string };
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ label, hint, error, className, containerClassName, id, required, ...rest }, ref) {
  const auto = useId();
  const iid = id ?? auto;
  const el = (
    <textarea ref={ref} id={iid} required={required} aria-invalid={!!error || undefined}
      className={clsx(inputBase, 'h-auto min-h-[110px] py-3 leading-relaxed', error ? 'border-molten/70' : 'border-line hover:border-titanium/30', className)} {...rest} />
  );
  if (!label) return el;
  return <Field label={label} hint={hint} error={error} required={required} htmlFor={iid} className={containerClassName}>{el}</Field>;
});

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  label?: ReactNode; hint?: ReactNode; error?: ReactNode; containerClassName?: string;
  options?: { value: string; label: string }[]; placeholder?: string;
};
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ label, hint, error, className, containerClassName, id, required, options, placeholder, children, ...rest }, ref) {
  const auto = useId();
  const iid = id ?? auto;
  const el = (
    <div className="relative">
      <select ref={ref} id={iid} required={required} aria-invalid={!!error || undefined}
        className={clsx(inputBase, 'appearance-none pr-10', error ? 'border-molten/70' : 'border-line hover:border-titanium/30', className)} {...rest}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        {children}
      </select>
      <svg aria-hidden viewBox="0 0 10 6" className="pointer-events-none absolute right-4 top-1/2 h-1.5 w-2.5 -translate-y-1/2 text-titanium" fill="none">
        <path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    </div>
  );
  if (!label) return el;
  return <Field label={label} hint={hint} error={error} required={required} htmlFor={iid} className={containerClassName}>{el}</Field>;
});

export function Checkbox({ label, checked, onChange, error, id, className, description, disabled }: {
  label: ReactNode; checked: boolean; onChange: (v: boolean) => void; error?: ReactNode; id?: string;
  className?: string; description?: ReactNode; disabled?: boolean;
}) {
  const auto = useId();
  const iid = id ?? auto;
  return (
    <div className={clsx('flex flex-col gap-1.5', className)}>
      <label htmlFor={iid} className={clsx('group flex cursor-pointer items-start gap-3', disabled && 'cursor-not-allowed opacity-50')}>
        <span className="relative mt-0.5 shrink-0">
          <input id={iid} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)}
            aria-invalid={!!error || undefined}
            className={clsx('peer size-[18px] cursor-pointer appearance-none rounded-[2px] border bg-obsidian transition-colors checked:border-electric checked:bg-electric',
              error ? 'border-molten' : 'border-titanium/40 group-hover:border-titanium/70')} />
          <svg aria-hidden viewBox="0 0 12 10" className="pointer-events-none absolute left-[3px] top-[4px] h-2.5 w-3 text-white opacity-0 peer-checked:opacity-100" fill="none">
            <path d="M1 5l3.5 3.5L11 1" stroke="currentColor" strokeWidth="1.8" />
          </svg>
        </span>
        <span className="text-[14px] leading-snug text-titanium">
          {label}
          {description && <span className="mt-1 block text-[12px] text-muted">{description}</span>}
        </span>
      </label>
      {error && <p className="pl-[30px] text-[12px] text-molten" role="alert">{error}</p>}
    </div>
  );
}

/* ---------------------------------------------------------------- Segmented controls */

export function Tabs<T extends string>({ value, onChange, options, className, accent = 'neutral', label }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; count?: number }[]; className?: string; accent?: Accent; label?: string;
}) {
  return (
    <ScrollStrip activeKey={value} className={clsx('border-b border-line', className)}>
      <div role="tablist" aria-label={label} className="flex shrink-0 gap-6">
        {options.map((o) => {
          const active = o.value === value;
          return (
            <button key={o.value} role="tab" type="button" aria-selected={active} onClick={() => onChange(o.value)}
              className={clsx('relative -mb-px flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b py-3 text-[12px] font-semibold uppercase tracking-[0.16em] transition-colors',
                active ? clsx('text-premium', ACCENT_BORDER[accent]) : 'border-transparent text-muted hover:text-titanium')}>
              {o.label}
              {o.count !== undefined && <span className="font-num text-[13px] text-muted">{o.count}</span>}
            </button>
          );
        })}
      </div>
    </ScrollStrip>
  );
}

/** Filter chips. `scroll`: one edge-faded, swipeable row on phones (wraps from `sm` up). */
export function Chips<T extends string>({ value, onChange, options, className, label, scroll }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; className?: string; label?: string; scroll?: boolean;
}) {
  const group = (
    <div role="radiogroup" aria-label={label} className={clsx('flex gap-2', scroll ? 'shrink-0 sm:flex-wrap sm:shrink' : clsx('flex-wrap', className))}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={active} onClick={() => onChange(o.value)}
            className={clsx('h-11 shrink-0 whitespace-nowrap rounded-[2px] border px-4 text-[11px] font-semibold uppercase tracking-[0.14em] transition-colors sm:h-9',
              active ? 'border-premium bg-premium text-obsidian' : 'border-line text-titanium hover:border-titanium/50 hover:text-premium')}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
  if (!scroll) return group;
  return <ScrollStrip activeKey={value} bleed="px-5" className={className}>{group}</ScrollStrip>;
}

/* ---------------------------------------------------------------- DataTable */

export interface Column<T> {
  key: string;
  header: ReactNode;
  render: (row: T, index: number) => ReactNode;
  align?: 'left' | 'right' | 'center';
  className?: string;
  /** hide below md */
  hideMobile?: boolean;
  /** role in the phone card layout (default: 1st column = meta, 2nd = title, header-less = action, others = labelled field) */
  mobile?: 'meta' | 'title' | 'field' | 'action' | 'hide';
  width?: string;
}

function mobileRole<T>(c: Column<T>, i: number): NonNullable<Column<T>['mobile']> {
  if (c.mobile) return c.mobile;
  if (i === 0) return 'meta';
  if (i === 1) return 'title';
  if (c.header === '' || c.header == null) return 'action';
  return 'field';
}

/** Phone layout for DataTable: one card per row (title + meta on top, labelled fields in a 2-col grid, actions last). */
function DataCards<T>({ columns, rows, rowKey, onRowClick, highlight, caption }: {
  columns: Column<T>[]; rows: T[]; rowKey: (row: T, i: number) => string | number; onRowClick?: (row: T) => void;
  highlight?: (row: T, i: number) => Accent | null | undefined | false; caption?: string;
}) {
  const roles = columns.map((c, i) => mobileRole(c, i));
  const pick = (r: NonNullable<Column<T>['mobile']>) => columns.filter((_, i) => roles[i] === r);
  const meta = pick('meta'); const title = pick('title'); const fields = pick('field'); const actions = pick('action');
  return (
    <ul className="space-y-2" aria-label={caption}>
      {rows.map((r, i) => {
        const hl = highlight?.(r, i);
        return (
          <li key={rowKey(r, i)}
            {...(onRowClick ? { role: 'button', tabIndex: 0, onClick: () => onRowClick(r), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowClick(r); } } } : {})}
            className={clsx('surface relative rounded-[3px] p-4 text-[14px] text-titanium', onRowClick && 'cursor-pointer transition-colors active:bg-carbon/60',
              hl && clsx('border-l-2', ACCENT_BORDER[hl]))}>
            <div className="flex items-start gap-3">
              {meta.length > 0 && <div className="shrink-0 pt-0.5 text-[13px] text-muted">{meta.map((c) => <div key={c.key}>{c.render(r, i)}</div>)}</div>}
              <div className="min-w-0 flex-1 text-[15px] leading-snug text-premium">{title.map((c) => <div key={c.key}>{c.render(r, i)}</div>)}</div>
              {onRowClick && actions.length === 0 && <span aria-hidden className="pt-0.5 text-muted">→</span>}
            </div>
            {fields.length > 0 && (
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-3">
                {fields.map((c) => (
                  <div key={c.key} className="min-w-0">
                    <dt className="eyebrow !text-[9.5px]">{c.header}</dt>
                    <dd className="mt-1 break-words">{c.render(r, i)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {actions.length > 0 && <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">{actions.map((c) => <div key={c.key}>{c.render(r, i)}</div>)}</div>}
          </li>
        );
      })}
    </ul>
  );
}

export function DataTable<T>({ columns, rows, rowKey, onRowClick, empty, className, highlight, dense, caption, mobileCards = true }: {
  columns: Column<T>[]; rows: T[]; rowKey: (row: T, i: number) => string | number; onRowClick?: (row: T) => void;
  empty?: ReactNode; className?: string; highlight?: (row: T, i: number) => Accent | null | undefined | false; dense?: boolean; caption?: string;
  /** below md, render rows as cards instead of a squeezed table (default on; turn off for compact 3–5 column tables) */
  mobileCards?: boolean;
}) {
  if (!rows.length) return <>{empty ?? <EmptyState title="Nothing here yet" />}</>;
  return (
    <>
    {mobileCards && <div className={clsx('md:hidden', className)}><DataCards columns={columns} rows={rows} rowKey={rowKey} onRowClick={onRowClick} highlight={highlight} caption={caption} /></div>}
    <div className={clsx('surface w-full overflow-x-auto rounded-[3px]', mobileCards && 'hidden md:block', className)}>
      <table className="w-full border-collapse text-left">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr className="border-b border-titanium/25">
            {columns.map((c) => (
              <th key={c.key} scope="col" style={c.width ? { width: c.width } : undefined}
                className={clsx('eyebrow !text-[10px] whitespace-nowrap px-3 py-4 font-semibold first:pl-3 last:pr-3', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.hideMobile && 'hidden md:table-cell')}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const hl = highlight?.(r, i);
            return (
              <tr key={rowKey(r, i)} onClick={onRowClick ? () => onRowClick(r) : undefined}
                className={clsx('bc-row border-b border-line', onRowClick && 'cursor-pointer', hl && 'bg-gradient-to-r from-gold/[0.07] to-transparent')}>
                {columns.map((c, ci) => (
                  <td key={c.key}
                    className={clsx('px-3 first:pl-3 last:pr-3 text-[14px] text-titanium', dense ? 'py-2.5' : 'py-4',
                      c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.hideMobile && 'hidden md:table-cell', c.className,
                      ci === 0 && hl && clsx('border-l-2', ACCENT_BORDER[hl]))}>
                    {c.render(r, i)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    </>
  );
}

/* ---------------------------------------------------------------- Dialog */

export function ConfirmDialog({ open, title, body, confirmLabel = 'Confirm', accent = 'molten', onConfirm, onCancel, busy }: {
  open: boolean; title: ReactNode; body?: ReactNode; confirmLabel?: string; accent?: Accent;
  onConfirm: () => void; onCancel: () => void; busy?: boolean;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-obsidian/80 p-3 pb-[max(12px,env(safe-area-inset-bottom))] backdrop-blur-sm sm:items-center sm:p-4" role="dialog" aria-modal="true"
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}
        className="w-full max-w-md rounded-[3px] border border-line bg-graphite p-6 sm:p-8">
        <h2 className="font-display text-[30px] font-extrabold text-premium">{title}</h2>
        {body && <div className="mt-4 text-[14px] leading-relaxed text-titanium">{body}</div>}
        <div className="mt-8 grid grid-cols-2 gap-3 sm:flex sm:justify-end">
          <Button variant="secondary" size="sm" onClick={onCancel} autoFocus>Cancel</Button>
          <Button accent={accent} size="sm" onClick={onConfirm} disabled={busy}>{busy ? <Spinner className="size-4" /> : confirmLabel}</Button>
        </div>
      </motion.div>
    </div>
  );
}

/* ---------------------------------------------------------------- Motion */

export function Reveal({ children, delay = 0, className, y = 24, as = 'div' }: { children: ReactNode; delay?: number; className?: string; y?: number; as?: 'div' | 'section' | 'li' }) {
  const reduce = useReducedMotion();
  const M = as === 'section' ? motion.section : as === 'li' ? motion.li : motion.div;
  return (
    <M className={className}
      initial={reduce ? false : { opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.7, delay, ease: [0.16, 1, 0.3, 1] }}>
      {children}
    </M>
  );
}

/** Counts up to a real number (from the API) when scrolled into view. Renders the final value for reduced motion. */
export function CountUp({ value, className, duration = 1.4, format = (n: number) => Math.round(n).toLocaleString('en-IN') }: {
  value: number; className?: string; duration?: number; format?: (n: number) => string;
}) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: '-40px' });
  const [n, setN] = useState(reduce ? value : 0);
  useEffect(() => {
    if (reduce) { setN(value); return; }
    if (!inView) return;
    let raf = 0; const t0 = performance.now();
    const step = (t: number) => {
      const u = Math.max(0, Math.min(1, (t - t0) / (duration * 1000)));
      setN(value * (1 - Math.pow(1 - u, 3)));
      if (u < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [inView, value, duration, reduce]);
  return <span ref={ref} className={className}>{format(n)}</span>;
}

/* ---------------------------------------------------------------- Graphic elements (original SVG) */

/**
 * Subtle animated machined-ring motif for section backgrounds: engraved concentric rings, tick marks and two
 * accent arcs rotating slowly in opposite directions (CSS transforms only; static under reduced motion).
 */
export function MachinedRings({ className, accent = 'var(--px-acc-2)', accent2 = 'var(--px-acc)' }: { className?: string; accent?: string; accent2?: string }) {
  const ticks = [];
  for (let i = 0; i < 180; i++) {
    const a = (i / 180) * Math.PI * 2;
    const long = i % 15 === 0;
    const r0 = long ? 176 : 186;
    ticks.push(<line key={i} x1={200 + Math.cos(a) * r0} y1={200 + Math.sin(a) * r0} x2={200 + Math.cos(a) * 194} y2={200 + Math.sin(a) * 194}
      stroke="currentColor" strokeOpacity={long ? 0.4 : 0.14} strokeWidth={long ? 0.8 : 0.5} />);
  }
  return (
    <div aria-hidden className={clsx('pointer-events-none', className)}>
      <svg viewBox="0 0 400 400" className="size-full text-titanium" fill="none">
        <g className="vx-rot-slow" style={{ transformOrigin: '200px 200px' }}>
          {ticks}
          <path d="M200 6 A194 194 0 0 1 368 103" stroke={accent} strokeWidth="1.6" />
        </g>
        {[150, 122, 96, 64].map((r, i) => <circle key={r} cx="200" cy="200" r={r} stroke="currentColor" strokeOpacity={i % 2 ? 0.07 : 0.12} strokeDasharray={i === 2 ? '1 5' : undefined} strokeWidth="0.6" />)}
        <g className="vx-rot-rev" style={{ transformOrigin: '200px 200px' }}>
          <path d="M200 350 A150 150 0 0 1 70 275" stroke={accent2} strokeOpacity=".8" strokeWidth="1.2" />
          <circle cx="200" cy="50" r="2" fill={accent2} />
        </g>
        <g className="vx-rot-mid" style={{ transformOrigin: '200px 200px' }}>
          <path d="M296 200 A96 96 0 0 1 200 296" stroke="currentColor" strokeOpacity=".35" strokeWidth="1" />
        </g>
      </svg>
    </div>
  );
}



/** Brand mark: the ProxPlay "Tension Field" emblem with its quiet idle motion (sized by className). */
export function Mark({ className }: { className?: string }) {
  return <BrandMark size={40} animated className={className} />;
}

/** Simple arena ring glyph used for empty states. */
export function RingMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden>
      <circle cx="24" cy="24" r="22" stroke="currentColor" />
      <circle cx="24" cy="24" r="14" stroke="currentColor" strokeDasharray="2 3" />
      <circle cx="24" cy="24" r="2" fill="currentColor" />
    </svg>
  );
}

/** Machined radial line pattern — fine radial spokes + concentric rings. Purely decorative. */
export function RadialLines({ className, spokes = 120, rings = 7, color = 'currentColor', accentArc }: {
  className?: string; spokes?: number; rings?: number; color?: string; accentArc?: string;
}) {
  const lines = [];
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2;
    const r0 = i % 10 === 0 ? 120 : i % 5 === 0 ? 150 : 170;
    lines.push(<line key={i} x1={200 + Math.cos(a) * r0} y1={200 + Math.sin(a) * r0} x2={200 + Math.cos(a) * 196} y2={200 + Math.sin(a) * 196}
      stroke={color} strokeOpacity={i % 10 === 0 ? 0.5 : 0.18} strokeWidth={i % 10 === 0 ? 0.8 : 0.5} />);
  }
  return (
    <svg viewBox="0 0 400 400" className={className} fill="none" aria-hidden>
      {Array.from({ length: rings }, (_, i) => (
        <circle key={i} cx="200" cy="200" r={30 + i * (160 / rings)} stroke={color} strokeOpacity={0.08 + (i % 2) * 0.07} strokeWidth="0.6" />
      ))}
      {lines}
      {accentArc && <path d="M200 4 A196 196 0 0 1 396 200" stroke={accentArc} strokeWidth="1.5" />}
      <circle cx="200" cy="200" r="3" fill={color} fillOpacity=".6" />
    </svg>
  );
}

/** Thin horizontal rule with mono index label */
export function Rule({ label, className }: { label?: ReactNode; className?: string }) {
  return (
    <div className={clsx('flex items-center gap-4', className)}>
      {label && <span className="eyebrow shrink-0">{label}</span>}
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

/** Horizontal meter (capacity, progress). value 0..1 */
export function Meter({ value, accent = 'neutral', className, label }: { value: number; accent?: Accent; className?: string; label?: string }) {
  const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <div className={clsx('h-[3px] w-full bg-carbon', className)} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} aria-label={label}>
      <div className={clsx('h-full transition-[width] duration-700', {
        electric: 'bg-electric', molten: 'bg-molten', gold: 'bg-gold', neutral: 'bg-titanium',
      }[accent])} style={{ width: `${v * 100}%` }} />
    </div>
  );
}

/** Access-denied block for role-gated pages. */
export function AccessDenied({ title = 'Restricted area', copy, signedIn }: { title?: ReactNode; copy?: ReactNode; signedIn: boolean }) {
  return (
    <Container className="py-24">
      <EmptyState title={title}
        copy={copy ?? (signedIn ? 'Your account does not have permission to view this page.' : 'Sign in with an authorised account to continue.')}
        action={signedIn ? <Button to="/" variant="secondary">Back to home</Button> : <Button to={`/login?next=${encodeURIComponent(location.pathname)}`} accent="electric" arrow>Sign in</Button>} />
    </Container>
  );
}
