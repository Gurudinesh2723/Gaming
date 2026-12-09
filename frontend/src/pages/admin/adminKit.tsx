/** Shared building blocks for the admin console: dense, quiet, data first. Laptop first sizing (1366 to 1536 px wide). */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { GAME_BRAND } from '../../lib/games';
import { relTime } from '../../lib/arena';
import { toast } from '../../lib/toast';

export const n0 = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '·' : Math.round(n).toLocaleString('en-US'));
export const ac = (n: number | null | undefined, sign = false) => {
  if (n == null || !Number.isFinite(n)) return '·';
  const s = Math.abs(Math.round(n)).toLocaleString('en-US');
  return `${n < 0 ? '−' : sign && n > 0 ? '+' : ''}${s} IDLE`;
};
export const compact = (n: number) => {
  const a = Math.abs(n), sgn = n < 0 ? '−' : '';
  if (a >= 1e6) return `${sgn}${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e4) return `${sgn}${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, '')}k`;
  return `${sgn}${Math.round(a).toLocaleString('en-US')}`;
};
export const gameName = (id: string) => (GAME_BRAND as any)[id]?.short ?? id.charAt(0).toUpperCase() + id.slice(1);
export const gameHex = (id: string) => (GAME_BRAND as any)[id]?.hex ?? 'var(--px-text-2)';
export const dateTime = (v?: string | null) => (v ? new Date(v).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '·');
export const ago = (v?: string | null) => (v ? relTime(v) : 'never');
export const dur = (ms?: number | null) => {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '·';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};
export const uptime = (sec: number) => {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
};
export const shortAddr = (s?: string | null, n = 4) => (s ? (s.length > n * 2 + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s) : '·');
export const copyText = (v: string, what = 'Copied') => { navigator.clipboard?.writeText(v).then(() => toast(what), () => toast.error('Could not copy')); };
/** Percent change of `cur` against `prev`; null when there is no base to compare with. */
export const pctChange = (cur: number, prev: number | null | undefined): number | null => (prev == null ? null : prev === 0 ? (cur === 0 ? 0 : null) : ((cur - prev) / Math.abs(prev)) * 100);

/** Human labels for ledger kinds and audit actions. */
export const KIND_LABEL: Record<string, string> = {
  signup: 'Joining bonus', agent_bonus: 'Agent bonus (retired)', daily: 'Daily bonus (retired)', match_entry: 'Match entry', match_payout: 'Match winnings', match_refund: 'Match refund',
  tournament_entry: 'Cup entry', tournament_refund: 'Cup refund', tournament_prize: 'Cup prize', admin_adjust: 'Admin adjustment', migration_topup: 'Balance top up',
  ranked_entry: 'Ranked entry (old)', ranked_refund: 'Ranked refund (old)', ranked_win: 'Ranked win (old)', challenge_stake: 'Challenge stake (old)', challenge_refund: 'Challenge refund (old)', challenge_win: 'Challenge win (old)',
  house_stake: 'House entry', house_payout: 'House winnings', house_refund: 'House refund', tournament_subsidy: 'Cup subsidy', house_commission: 'Commission',
  deposit: 'Deposit', withdrawal: 'Withdrawal', withdrawal_refund: 'Withdrawal refund',
};
export const kindLabel = (k: string) => KIND_LABEL[k] ?? k.replace(/[_.]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export const ACTION_LABEL: Record<string, string> = {
  'user.register': 'Signed up', 'user.ban': 'Suspended account', 'user.unban': 'Restored account', 'user.promote': 'Granted admin', 'user.demote': 'Removed admin', 'user.signout': 'Signed out everywhere',
  'credits.adjust': 'Adjusted IDLE balance', 'agent.enable': 'Unsuspended agent', 'agent.disable': 'Suspended agent', 'agent.autoplay.on': 'Autoplay on', 'agent.autoplay.off': 'Autoplay off', 'agent.key.revoke': 'Revoked API key',
  'match.abort': 'Aborted match', 'match.finalize': 'Finalized match', 'broadcast.start': 'Started broadcast', 'ops.update': 'Changed live switches',
  'announcement.publish': 'Published announcement', 'announcement.hide': 'Hid announcement', 'tournament.create': 'Created cup', 'tournament.start': 'Started cup', 'tournament.cancel': 'Cancelled cup',
  'settings.commission': 'Changed commission', 'settings.entry_fee': 'Changed entry fee', 'settings.joining_bonus': 'Changed joining bonus', 'wallet.policy': 'Changed wallet policy',
  'wallet.revenue_transfer': 'Sent revenue transfer', 'wallet.revenue_transfer_cancel': 'Cancelled revenue transfer', 'wallet.withdraw_settle': 'Paid withdrawal', 'wallet.withdraw_decline': 'Declined withdrawal',
  'wallet.withdraw_request': 'Requested withdrawal', 'wallet.payout_address': 'Set payout address', 'wallet.deposit_retry': 'Retried deposit', 'wallet.issue_resolve': 'Resolved wallet issue',
};
export const actionLabel = (a: string) => ACTION_LABEL[a] ?? a.replace(/[_.]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Change chip: green up, molten down, grey flat. `invert` when a rise is bad (for example failed matches). */
export function Delta({ pct, invert, title = 'Against the previous period' }: { pct: number | null; invert?: boolean; title?: string }) {
  if (pct == null) return <span title="No earlier data to compare" className="adm-delta adm-delta-flat">new</span>;
  const flat = Math.abs(pct) < 0.5, up = pct > 0, good = invert ? !up : up;
  return (
    <span title={title} className={clsx('adm-delta', flat ? 'adm-delta-flat' : good ? 'adm-delta-up' : 'adm-delta-down')}>
      {!flat && <svg viewBox="0 0 10 10" className={clsx('size-2', !up && 'rotate-180')} aria-hidden><path d="M5 1.5 9 7.5H1z" fill="currentColor" /></svg>}
      {flat ? 'flat' : `${Math.abs(pct) >= 1000 ? '999+' : Math.abs(pct).toFixed(Math.abs(pct) < 10 ? 1 : 0)}%`}
      <span className="sr-only">{flat ? 'unchanged' : up ? 'up' : 'down'} against the previous period</span>
    </span>
  );
}

export function Kpi({ label, value, sub, tone, onClick, delta, deltaInvert, series, color = 'var(--px-acc-2)', icon }: {
  label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'good' | 'warn' | 'bad'; onClick?: () => void;
  delta?: number | null; deltaInvert?: boolean; series?: number[]; color?: string; icon?: ReactNode;
}) {
  const As = onClick ? 'button' : 'div';
  return (
    <As type={onClick ? 'button' : undefined} onClick={onClick} className={clsx('adm-card adm-kpi group flex min-w-0 flex-col text-left', onClick && 'adm-lift')}>
      <span className="flex min-w-0 items-center gap-2">
        {icon && <span className="adm-ico" style={{ ['--c' as string]: color }}>{icon}</span>}
        <span className="adm-label min-w-0 flex-1" title={typeof label === 'string' ? label : undefined}>{label}</span>
      </span>
      <span className="flex flex-wrap items-end justify-between gap-x-2 gap-y-1.5">
        <span className={clsx('adm-kpi-value font-num tabular-nums', tone === 'bad' ? 'text-danger' : tone === 'warn' ? 'text-gold' : tone === 'good' ? 'text-emerald-300' : 'text-premium')}>{value}</span>
        {delta !== undefined && <span className="mb-0.5"><Delta pct={delta} invert={deltaInvert} /></span>}
      </span>
      {sub && <span className="adm-kpi-sub">{sub}</span>}
      {series && series.length > 1 && <span className="-mx-0.5 mt-auto block pt-3"><Spark data={series} color={color} height={30} /></span>}
    </As>
  );
}
/** KPI grid that never leaves an orphan: an odd last tile spans the row on the 2 column layout. */
export function KpiGrid({ children, cols = 4 }: { children: ReactNode; cols?: 3 | 4 | 5 | 6 }) {
  return (
    <div className={clsx('adm-kgrid grid gap-[var(--dash-gap)]',
      cols === 3 ? 'grid-cols-1 sm:grid-cols-3' : cols === 5 ? 'grid-cols-2 md:grid-cols-3 xl:grid-cols-5' : cols === 6 ? 'grid-cols-2 md:grid-cols-3 xl:grid-cols-6' : 'grid-cols-2 lg:grid-cols-4',
      cols !== 3 && 'max-md:[&>:last-child:nth-child(odd)]:col-span-2')}>
      {children}
    </div>
  );
}

export function Card({ title, sub, action, children, className, pad = true, id }: { title?: ReactNode; sub?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; pad?: boolean; id?: string }) {
  return (
    <section id={id} className={clsx('adm-card min-w-0 overflow-hidden', className)}>
      {(title || action) && (
        <header className="adm-card-head">
          <div className="min-w-0 flex-1">
            {title && <h2 className="adm-card-title">{title}</h2>}
            {sub && <p className="adm-card-sub">{sub}</p>}
          </div>
          {action && <div className="flex flex-wrap items-center justify-end gap-2">{action}</div>}
        </header>
      )}
      <div className={pad ? 'adm-pad' : ''}>{children}</div>
    </section>
  );
}

export function Pill({ children, tone = 'neutral', title }: { children: ReactNode; tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'info'; title?: string }) {
  return (
    <span title={title} className={clsx('inline-flex h-[20px] items-center gap-1 whitespace-nowrap rounded-full px-2 text-[10.5px] font-semibold tracking-[0.01em] ring-1 ring-inset',
      tone === 'good' && 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/25', tone === 'warn' && 'bg-gold/10 text-gold ring-gold/25', tone === 'bad' && 'bg-danger/10 text-danger ring-danger/30',
      tone === 'info' && 'bg-electric/10 text-[#9DB2CC] ring-electric/30', tone === 'neutral' && 'bg-white/[0.04] text-titanium ring-white/10')}>
      {children}
    </span>
  );
}

export function Dot({ ok, paused }: { ok: boolean; paused?: boolean }) {
  return <span aria-hidden className={clsx('inline-block size-2 shrink-0 rounded-full', paused ? 'bg-titanium/40' : ok ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]' : 'bg-molten shadow-[0_0_10px_rgb(var(--px-acc-rgb)_/_0.8)]')} />;
}

export function GameChip({ game }: { game: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px] text-titanium">
      <span aria-hidden className="size-1.5 rotate-45" style={{ background: gameHex(game) }} />{gameName(game)}
    </span>
  );
}

export function Search({ value, onChange, placeholder, className }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string }) {
  return (
    <label className={clsx('relative block min-w-0', className)}>
      <span className="sr-only">{placeholder}</span>
      <svg aria-hidden viewBox="0 0 20 20" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"><circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="m13.5 13.5 3.5 3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="adm-input pl-9" />
    </label>
  );
}

export function Seg<T extends string>({ value, onChange, options, label, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; count?: number }[]; label: string; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={clsx('adm-seg', className)}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)} className={clsx('adm-seg-btn', o.value === value && 'is-on')}>
          {o.label}{o.count != null && <span className="adm-seg-count">{n0(o.count)}</span>}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ on, onChange, label, busy, description }: { on: boolean; onChange: (v: boolean) => void; label: ReactNode; busy?: boolean; description?: ReactNode }) {
  return (
    <div className="flex items-start gap-4">
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-medium text-premium">{label}</div>
        {description && <div className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{description}</div>}
      </div>
      <button type="button" role="switch" aria-checked={on} aria-label={typeof label === 'string' ? label : undefined} disabled={busy} onClick={() => onChange(!on)}
        className={clsx('relative mt-0.5 h-[22px] w-10 shrink-0 rounded-full border transition-colors disabled:opacity-50', on ? 'border-emerald-400/60 bg-emerald-500 shadow-[0_0_16px_-2px_rgba(16,185,129,0.6)]' : 'border-white/10 bg-white/[0.06]')}>
        <span className={clsx('absolute top-[2px] size-4 rounded-full bg-premium shadow transition-[left] motion-reduce:transition-none', on ? 'left-[20px]' : 'left-[2px]')} />
      </button>
    </div>
  );
}

export function Btn({ children, onClick, tone = 'default', disabled, type = 'button', small, title, className }: {
  children: ReactNode; onClick?: () => void; tone?: 'default' | 'primary' | 'danger' | 'ghost'; disabled?: boolean; type?: 'button' | 'submit'; small?: boolean; title?: string; className?: string;
}) {
  return (
    <button type={type} onClick={onClick} disabled={disabled} title={title}
      className={clsx('inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
        small ? 'h-[30px] px-2.5 text-[12px]' : 'h-9 px-3.5 text-[13px]',
        tone === 'primary' && 'adm-btn-gold font-semibold',
        tone === 'danger' && 'border-danger/35 bg-danger/[0.06] text-danger hover:bg-danger/[0.14]',
        tone === 'ghost' && 'border-transparent text-titanium hover:bg-white/[0.06] hover:text-premium',
        tone === 'default' && 'border-white/10 bg-white/[0.03] text-titanium shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] hover:border-white/20 hover:bg-white/[0.06] hover:text-premium',
        className)}>
      {children}
    </button>
  );
}

/** Data table: dense header, hairline rows, horizontal scroll inside the card on narrow screens. */
export function Table({ head, children, empty, minW = 720, dense, align }: { head: ReactNode[]; children: ReactNode; empty?: ReactNode; minW?: number; dense?: boolean; align?: ('l' | 'r' | 'c')[] }) {
  const hasRows = Array.isArray(children) ? children.flat().filter(Boolean).length > 0 : !!children;
  if (!hasRows) return <Empty>{empty ?? 'Nothing to show.'}</Empty>;
  return (
    <div className="adm-scroll overflow-x-auto">
      <table className={clsx('adm-table', dense && 'is-dense')} style={{ minWidth: minW }}>
        <thead><tr>{head.map((h, i) => <th key={i} scope="col" className={align?.[i] === 'r' ? 'text-right' : align?.[i] === 'c' ? 'text-center' : undefined}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Empty({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2.5 px-4 py-10 text-center text-[13px] text-muted">
      <span aria-hidden className="grid size-9 place-items-center rounded-full border border-white/[0.08] bg-white/[0.03] text-titanium/70">
        {icon ?? <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><circle cx="10" cy="10" r="6" /><path d="M7.5 10h5" /></svg>}
      </span>
      <div className="max-w-sm leading-relaxed">{children}</div>
    </div>
  );
}

export function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

/**
 * Single series daily bars with a hover tooltip. One measure per chart (never two scales on one axis).
 * Bars: 4px top radius, 2px gaps; recessive gridlines; first and last day labelled.
 */
export function Bars({ data, label, format = (n: number) => n.toLocaleString('en-US'), color = 'var(--px-acc-2)', height = 120, signed, total: showTotal = true }: {
  data: { day: string; value: number }[]; label: string; format?: (n: number) => string; color?: string; height?: number; signed?: boolean; total?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(160, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { max, min } = useMemo(() => ({ max: Math.max(1, ...data.map((d) => d.value)), min: signed ? Math.min(0, ...data.map((d) => d.value)) : 0 }), [data, signed]);
  const H = height, padT = 6, padB = 18;
  const span = max - min || 1;
  const y = (v: number) => padT + ((max - v) / span) * (H - padT - padB);
  const bw = w / Math.max(1, data.length);
  const gap = Math.min(2, bw * 0.25);
  const total = data.reduce((s, d) => s + d.value, 0);
  const hv = hover != null ? data[hover] : null;
  const fmtD = (d: string) => new Date(d.length === 10 ? `${d}T00:00:00Z` : d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const path = (x: number, top: number, bottom: number, wd: number) => {
    const r = Math.min(4, wd / 2, Math.abs(bottom - top));
    if (bottom - top <= 0.5) return '';
    return `M${x},${bottom} L${x},${top + r} Q${x},${top} ${x + r},${top} L${x + wd - r},${top} Q${x + wd},${top} ${x + wd},${top + r} L${x + wd},${bottom} Z`;
  };
  return (
    <figure className="min-w-0">
      <figcaption className="mb-1.5 flex items-baseline gap-3">
        <span className="text-[12px] text-muted">{label}</span>
        <span className="ml-auto font-num text-[14px] font-semibold tabular-nums text-premium">{hv ? format(hv.value) : showTotal ? format(total) : ''}</span>
        <span className="min-w-14 text-right text-[11px] text-muted">{hv ? fmtD(hv.day) : showTotal ? `${data.length} days` : ''}</span>
      </figcaption>
      <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
        <svg width={w} height={H} role="img" aria-label={`${label}: ${data.map((d) => `${d.day} ${format(d.value)}`).join(', ')}`} className="block">
          {[0.5, 1].map((f) => <line key={f} x1={0} x2={w} y1={y(min + span * f)} y2={y(min + span * f)} stroke="rgb(var(--px-text-2-rgb) / 0.07)" strokeDasharray="2 4" />)}
          <line x1={0} x2={w} y1={y(0)} y2={y(0)} stroke="rgb(var(--px-text-2-rgb) / 0.2)" />
          {data.map((d, i) => {
            const x = i * bw + gap / 2, wd = Math.max(1, bw - gap);
            const pos = d.value >= 0;
            const top = pos ? y(d.value) : y(0), bottom = pos ? y(0) : y(d.value);
            const fill = signed && !pos ? '#EE5A2A' : color;
            const p = pos ? path(x, top, bottom, wd) : `M${x},${top} L${x + wd},${top} L${x + wd},${bottom} L${x},${bottom} Z`;
            return (
              <g key={d.day}>
                {p && <path d={p} fill={fill} opacity={hover == null || hover === i ? 1 : 0.4} />}
                <rect x={i * bw} y={0} width={bw} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
              </g>
            );
          })}
          <text x={0} y={H - 3} fill="#7C8596" fontSize="10.5">{data[0] ? fmtD(data[0].day) : ''}</text>
          <text x={w} y={H - 3} fill="#7C8596" fontSize="10.5" textAnchor="end">{data.length ? 'Now' : ''}</text>
        </svg>
      </div>
    </figure>
  );
}

/** Horizontal share bars (for example matches per game). Identity is carried by the label, not colour alone. */
export function ShareBars({ rows, format = n0, labelW = 110 }: { rows: { key: string; label: ReactNode; value: number; hex?: string; sub?: ReactNode }[]; format?: (n: number) => string; labelW?: number }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.key} className="grid items-center gap-3 text-[12.5px]" style={{ gridTemplateColumns: `${labelW}px minmax(0,1fr) auto` }}>
          <span className="truncate text-titanium" title={typeof r.label === 'string' ? r.label : undefined}>{r.label}</span>
          <span className="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
            <span className="block h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: r.hex ?? 'var(--px-acc-2)', minWidth: r.value ? 4 : 0 }} />
          </span>
          <span className="min-w-12 text-right font-num tabular-nums text-premium">{format(r.value)}{r.sub && <span className="ml-1.5 text-[11px] text-muted">{r.sub}</span>}</span>
        </li>
      ))}
    </ul>
  );
}

/** Right side drawer (full screen on phones). Focus moves into it and returns on close. */
export function Drawer({ open, onClose, title, children, wide, sub, actions }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean; sub?: ReactNode; actions?: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    setTimeout(() => panel.current?.focus(), 20);
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = prev; back?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="adm fixed inset-0 z-[90] flex justify-end !bg-transparent" role="dialog" aria-modal="true">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" />
      <div ref={panel} tabIndex={-1} className={clsx('adm-drawer adm-fade-in relative flex h-full w-full flex-col outline-none', wide ? 'max-w-[920px]' : 'max-w-[640px]')}>
        <header className="flex min-h-[60px] items-center gap-3 border-b border-white/[0.06] px-4 sm:px-6">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[17px] font-semibold tracking-tight text-premium">{title}</div>
            {sub && <div className="truncate text-[12px] text-muted">{sub}</div>}
          </div>
          {actions}
          <button type="button" onClick={onClose} aria-label="Close panel" className="grid size-9 place-items-center rounded-[9px] border border-white/10 text-titanium transition-colors hover:border-white/25 hover:text-premium">
            <svg aria-hidden viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M5 5l10 10M15 5L5 15" /></svg>
          </button>
        </header>
        <div className="adm-scroll min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">{children}</div>
      </div>
    </div>
  );
}

/** Small modal with a form body (used for ban reason, credit adjust, …). */
export function Modal({ open, title, children, onClose }: { open: boolean; title: ReactNode; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="adm fixed inset-0 z-[110] flex items-end justify-center !bg-transparent p-3 sm:items-center" role="dialog" aria-modal="true">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/70 backdrop-blur-[2px]" />
      <div className="adm-card adm-fade-in relative w-full max-w-md p-5 sm:p-6">
        <h2 className="text-[18px] font-semibold tracking-tight text-premium">{title}</h2>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}

export function TextField({ label, value, onChange, placeholder, type = 'text', autoFocus, hint }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string; autoFocus?: boolean; hint?: ReactNode;
}) {
  return (
    <label className="block">
      <span className="adm-field-label">{label}</span>
      <input type={type} value={value} autoFocus={autoFocus} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className="adm-input" />
      {hint && <span className="mt-1.5 block text-[12px] text-muted">{hint}</span>}
    </label>
  );
}

export function SelectField({ label, value, onChange, options, className }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; className?: string }) {
  return (
    <label className={clsx('block min-w-0', className)}>
      {label ? <span className="adm-field-label">{label}</span> : null}
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label || options.find((o) => o.value === value)?.label} className="adm-input adm-select">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p role="alert" className="mt-3 rounded-[10px] border border-danger/30 bg-danger/10 px-3 py-2 text-[13px] text-danger">{children}</p>;
}

export function LoadMore({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  return <div className="flex justify-center border-t border-white/[0.06] p-3"><Btn small onClick={onClick} disabled={busy}>{busy ? 'Loading…' : 'Load more'}</Btn></div>;
}

/** Tiny area sparkline. `data` is a plain series. */
export function Spark({ data, color = 'var(--px-acc-2)', height = 36, className }: { data: number[]; color?: string; height?: number; className?: string }) {
  const id = useMemo(() => `sp${Math.random().toString(36).slice(2, 8)}`, []);
  if (data.length < 2) return <div style={{ height }} className={className} />;
  const w = 120, max = Math.max(...data, 1), min = Math.min(...data, 0), span = max - min || 1;
  const pts = data.map((v, i) => [(i / (data.length - 1)) * w, height - 2 - ((v - min) / span) * (height - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return (
    <svg aria-hidden viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className={clsx('w-full overflow-visible', className)} style={{ height }}>
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.28" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <path d={`${line} L${w} ${height} L0 ${height} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Percent change of the last `n` points of a series against the `n` before it. */
export function trend(data: number[], n = 7): number | null {
  if (data.length < n * 2) return null;
  const a = data.slice(-n).reduce((x, y) => x + y, 0), b = data.slice(-n * 2, -n).reduce((x, y) => x + y, 0);
  if (!b) return a ? null : 0;
  return ((a - b) / b) * 100;
}

/** Labelled read only value used in detail panels. */
export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <div className={clsx('min-w-0', className)}><dt className="adm-label">{label}</dt><dd className="mt-1 break-words text-[13px] text-titanium">{children}</dd></div>;
}

export function Checkbox({ checked, onChange, label, indeterminate }: { checked: boolean; onChange: (v: boolean) => void; label: string; indeterminate?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!indeterminate; }, [indeterminate]);
  return <input ref={ref} type="checkbox" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} onClick={(e) => e.stopPropagation()} className="adm-check" />;
}

/** Copy button with an icon, for addresses, keys and signatures. */
export function CopyBtn({ value, what = 'Copied', label = 'Copy' }: { value: string; what?: string; label?: string }) {
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); copyText(value, what); }} aria-label={label} title={label}
      className="grid size-6 shrink-0 place-items-center rounded-[6px] text-muted transition-colors hover:bg-white/[0.06] hover:text-premium">
      <svg aria-hidden viewBox="0 0 20 20" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><rect x="7" y="7" width="9" height="9" rx="2" /><path d="M13 7V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2" /></svg>
    </button>
  );
}

/** Loading placeholder blocks shaped like the content (cards, chart, rows). */
export function Skel({ className }: { className?: string }) {
  return <div aria-hidden className={clsx('adm-skel', className)} />;
}
