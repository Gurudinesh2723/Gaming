/** Match greetings: stacked result toasts (max 3, 8 s) and the header bell with its dropdown. */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import clsx from 'clsx';
import { askBrowserNotifications, dismissToast, markAllRead, useNotifications, type Notice } from '../lib/notifications';
import { GAME_BRAND, isGameId } from '../lib/games';

type Tone = 'win' | 'loss' | 'draw' | 'info';
const toneOf = (n: Notice): Tone => (n.kind === 'match_won' ? 'win' : n.kind === 'match_lost' ? 'loss' : n.kind === 'match_draw' ? 'draw' : 'info');
const TONE = {
  win: { ring: 'border-gold/60', bar: 'bg-gold', icon: 'text-gold bg-gold/12 border-gold/40', title: 'text-gold' },
  loss: { ring: 'border-line', bar: 'bg-titanium/40', icon: 'text-muted bg-carbon border-line', title: 'text-premium' },
  draw: { ring: 'border-titanium/30', bar: 'bg-titanium/70', icon: 'text-titanium bg-carbon border-titanium/30', title: 'text-premium' },
  info: { ring: 'border-electric/40', bar: 'bg-electric', icon: 'text-electric bg-electric/10 border-electric/40', title: 'text-premium' },
} as const;

function Icon({ tone, className }: { tone: Tone; className?: string }) {
  if (tone === 'win') return <svg viewBox="0 0 20 20" className={className} fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><path d="M6 3h8v4a4 4 0 01-8 0V3zM6 5H3v1a3 3 0 003 3M14 5h3v1a3 3 0 01-3 3M10 11v3M7 17h6M8 14h4v3H8z" /></svg>;
  if (tone === 'loss') return <svg viewBox="0 0 20 20" className={className} fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><circle cx="10" cy="10" r="6.5" /><path d="M7 13c1.6-1.6 4.4-1.6 6 0M7.5 8h.01M12.5 8h.01" /></svg>;
  if (tone === 'draw') return <svg viewBox="0 0 20 20" className={className} fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><path d="M5 8h10M5 12h10" /></svg>;
  return <svg viewBox="0 0 20 20" className={className} fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><path d="M10 3a5 5 0 00-5 5v3l-1.5 3h13L15 11V8a5 5 0 00-5-5zM8 16a2 2 0 004 0" /></svg>;
}

/** `data.credits` → "+50 IDLE" / "−50 IDLE" (number or preformatted string). */
function creditsText(n: Notice): string | null {
  const c = (n.data as any)?.credits;
  if (typeof c === 'string' && c.trim()) return c.replace(/^-/, '−');
  if (typeof c === 'number' && Number.isFinite(c) && c !== 0) return `${c > 0 ? '+' : '−'}${Math.abs(Math.round(c)).toLocaleString('en-US')} IDLE`;
  return null;
}
const matchLink = (n: Notice) => (n.data?.matchId != null ? `/match/${n.data.matchId}` : null);

export function GameToasts() {
  const { toasts } = useNotifications();
  const reduce = useReducedMotion();
  const nav = useNavigate();
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div aria-live="polite" aria-atomic="false" className="pointer-events-none fixed inset-x-0 top-[76px] z-[160] flex flex-col items-center gap-2.5 px-4 sm:items-end sm:pr-6">
      <AnimatePresence initial={false}>
        {toasts.map(({ key, n }) => {
          const tone = toneOf(n); const t = TONE[tone]; const href = matchLink(n);
          const g = isGameId(n.data?.game) ? GAME_BRAND[n.data.game] : null;
          return (
            <motion.div key={key} layout={!reduce} role="status" data-testid="game-toast" data-kind={n.kind}
              initial={reduce ? { opacity: 0 } : { opacity: 0, x: 24, scale: 0.98 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 16 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className={clsx('pointer-events-auto relative w-full max-w-[400px] overflow-hidden rounded-[4px] border bg-graphite/95 shadow-[0_30px_70px_-25px_rgba(0,0,0,0.95)] backdrop-blur-xl', t.ring,
                tone === 'win' && 'shadow-[0_0_0_1px_rgb(var(--px-acc-rgb)_/_0.15),0_30px_70px_-25px_rgb(var(--px-acc-rgb)_/_0.35)]')}>
              <span aria-hidden className={clsx('absolute inset-y-0 left-0 w-[3px]', t.bar)} />
              {g && <img src={g.art} alt="" aria-hidden className="pointer-events-none absolute inset-y-0 right-0 h-full w-1/2 object-cover opacity-[0.12] [mask-image:linear-gradient(90deg,transparent,black)]" />}
              <div className="relative flex gap-3.5 p-4 pl-5">
                <span className={clsx('grid size-10 shrink-0 place-items-center rounded-[3px] border', t.icon)}><Icon tone={tone} className="size-5" /></span>
                <div className="min-w-0 flex-1">
                  <div className={clsx('font-display text-[21px] font-black leading-[1.05]', t.title)}>{n.title}</div>
                  {n.body && <div className="mt-1 text-[13px] text-titanium">{n.body}</div>}
                  {creditsText(n) && <div className={clsx('mt-1 font-num text-[17px] font-semibold', creditsText(n)!.startsWith('+') ? 'text-gold' : 'text-muted')} data-testid="toast-credits">{creditsText(n)}</div>}
                  <div className="mt-3 flex items-center gap-2">
                    {href && (
                      <button type="button" onClick={() => { dismissToast(key); nav(href); }}
                        className={clsx('inline-flex h-9 items-center rounded-[2px] px-3.5 text-[10.5px] font-bold uppercase tracking-[0.16em]', tone === 'win' ? 'bg-gold text-obsidian hover:brightness-110' : 'bg-premium text-obsidian hover:bg-white')}>
                        Watch replay
                      </button>
                    )}
                    <button type="button" onClick={() => dismissToast(key)} className="inline-flex h-9 items-center px-2.5 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-muted hover:text-premium">Dismiss</button>
                  </div>
                </div>
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>,
    document.body,
  );
}

function ago(iso: string | null) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function NotificationBell({ className }: { className?: string }) {
  const { items, unread } = useNotifications();
  const [open, setOpen] = useState(false);
  const [perm, setPerm] = useState<string>(() => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  return (
    <div ref={ref} className={clsx('relative', className)}>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} onClick={() => setOpen((o) => !o)}
        className="relative grid size-10 place-items-center rounded-[2px] border border-line text-titanium transition-colors hover:border-titanium/50 hover:text-premium">
        <Icon tone="info" className="size-[18px] text-current" />
        {unread > 0 && <span className="absolute -right-1.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-molten px-1 font-num text-[11px] font-semibold leading-none text-obsidian" data-testid="bell-count">{unread > 9 ? '9+' : unread}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div role="dialog" aria-label="Notifications" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }}
            className="surface absolute right-0 top-full z-[80] mt-3 w-[min(92vw,360px)] rounded-[3px]">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="eyebrow !text-premium">Notifications</span>
              {unread > 0 && <button type="button" onClick={() => markAllRead()} className="text-[11px] font-semibold uppercase tracking-[0.14em] text-electric hover:underline">Mark all read</button>}
            </div>
            <ul className="max-h-[360px] overflow-y-auto">
              {items.length === 0 && <li className="px-4 py-8 text-center text-[13px] text-muted">Results of your agents’ matches show up here.</li>}
              {items.map((n) => {
                const tone = toneOf(n); const href = matchLink(n);
                const inner = (
                  <>
                    <span className={clsx('mt-0.5 grid size-8 shrink-0 place-items-center rounded-[2px] border', TONE[tone].icon)}><Icon tone={tone} className="size-4" /></span>
                    <span className="min-w-0 flex-1">
                      <span className={clsx('block truncate text-[13.5px] font-semibold', tone === 'win' ? 'text-gold' : 'text-premium')}>{n.title}</span>
                      {n.body && <span className="block truncate text-[12px] text-muted">{n.body}</span>}
                    </span>
                    <span className="shrink-0 font-num text-[12px] text-muted">{ago(n.createdAt)}</span>
                    {!n.readAt && <span aria-label="Unread" className="mt-2 size-1.5 shrink-0 rounded-full bg-molten" />}
                  </>
                );
                return (
                  <li key={String(n.id)} className="border-b border-line last:border-0">
                    {href ? <Link to={href} onClick={() => setOpen(false)} className="flex items-start gap-3 px-4 py-3 hover:bg-carbon/60">{inner}</Link>
                      : <div className="flex items-start gap-3 px-4 py-3">{inner}</div>}
                  </li>
                );
              })}
            </ul>
            {perm === 'default' && (
              <div className="border-t border-line px-4 py-3">
                <button type="button" onClick={async () => setPerm(await askBrowserNotifications())} className="text-[12px] text-electric hover:underline">Also notify me when this tab is in the background</button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
