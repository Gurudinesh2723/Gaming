/** One click "Play now": the button (with optional per game menu) and the global "Finding your match" overlay. */
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import clsx from 'clsx';
import { useAuth } from '../lib/auth';
import { errMsg, refreshCredits, type Id } from '../lib/arena';
import { api } from '../lib/api';
import { GAME_BRAND, GAME_IDS, modeLabel, type GameId } from '../lib/games';
import { cancelPlayNow, closePlayNow, startPlayNow, usePlayNow } from '../lib/playNow';
import { toast } from '../lib/toast';
import { Input, Spinner } from './ui';

const PlayIcon = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 12 12" className={clsx('size-3 shrink-0', className)} aria-hidden fill="currentColor"><path d="M2.5 1.2l8 4.8-8 4.8z" /></svg>
);

const SIZE = {
  sm: 'h-10 px-4 text-[11px] gap-2.5',
  md: 'h-11 px-6 text-[11px] gap-3',
  lg: 'h-14 px-8 text-[12px] gap-3',
  xl: 'h-16 px-10 text-[13px] gap-3.5',
} as const;

/** The primary CTA. `menu` adds a chevron with "Play Spin / Smash / Knockout / Stackdown". */
export function PlayNowButton({ game, agentId, size = 'md', menu = false, label, className, block }: {
  game?: GameId; agentId?: Id | null; size?: keyof typeof SIZE; menu?: boolean; label?: string; className?: string; block?: boolean;
}) {
  const { user } = useAuth();
  const s = usePlayNow();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxH: number; up: boolean } | null>(null);
  const busy = s.phase === 'starting' || s.phase === 'waiting';
  // The menu renders in a portal (fixed to the viewport) so cards with overflow hidden can never clip it.
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      const vw = window.innerWidth, vh = window.innerHeight, gap = 8, edge = 12;
      const width = Math.min(300, vw - edge * 2);
      const left = Math.max(edge, Math.min(r.left, vw - width - edge));
      const below = vh - r.bottom - gap - edge, above = r.top - gap - edge;
      const up = below < 260 && above > below;
      const maxH = Math.max(160, Math.min(440, up ? above : below));
      setPos({ left, width, maxH, up, top: up ? r.top - gap - maxH : r.bottom + gap });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  const go = (g?: GameId) => { setOpen(false); startPlayNow({ game: g ?? game ?? null, agentId: agentId ?? null }, user?.displayName); };
  const base = 'sheen relative inline-flex items-center justify-center whitespace-nowrap font-bold uppercase leading-none tracking-[0.16em] btn-foil text-obsidian transition-colors hover:brightness-110 disabled:opacity-60 shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_10px_30px_-12px_rgb(var(--px-gold-rgb)_/_0.5)]';
  // admins manage and watch the arena; they never play, so they never see a play control
  if (user?.role === 'admin') return null;
  return (
    <div ref={ref} className={clsx('relative', block ? 'flex w-full' : 'inline-flex', className)}>
      <button type="button" onClick={() => go()} disabled={busy} aria-label={game ? `Play ${GAME_BRAND[game].short} now` : 'Play now'}
        className={clsx(base, SIZE[size], menu ? 'rounded-l-[2px]' : 'rounded-[2px]', block && 'flex-1')}>
        <PlayIcon className={size === 'xl' || size === 'lg' ? 'size-3.5' : undefined} />
        {label ?? (game ? `Play ${GAME_BRAND[game].short}` : 'Play now')}
      </button>
      {menu && (
        <>
          <button type="button" aria-label="Choose a game to play" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} disabled={busy}
            className={clsx(base, 'rounded-r-[2px] border-l border-obsidian/25', size === 'sm' ? 'h-10 w-9' : size === 'md' ? 'h-11 w-10' : size === 'lg' ? 'h-14 w-12' : 'h-16 w-14')}>
            <svg viewBox="0 0 10 6" className={clsx('h-1.5 w-2.5 transition-transform', open && 'rotate-180')} fill="none" aria-hidden><path d="M1 1l4 4 4-4" stroke="currentColor" strokeWidth="1.6" /></svg>
          </button>
          {createPortal(
            <AnimatePresence>
              {open && pos && (
                <motion.div ref={menuRef} role="menu" aria-label="Choose a game" initial={{ opacity: 0, y: pos.up ? 4 : -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: pos.up ? 4 : -4 }} transition={{ duration: 0.14 }}
                  style={{ position: 'fixed', left: pos.left, top: pos.top, width: pos.width, maxHeight: pos.maxH }}
                  className="z-[200] overflow-y-auto overscroll-contain rounded-[12px] border border-white/10 bg-[#11151D] p-1.5 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.9),0_0_0_1px_rgb(var(--px-acc-rgb)_/_0.08)] [scrollbar-width:thin]">
                  <div className="px-2.5 pb-1.5 pt-1 font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-muted">Pick a game · {GAME_IDS.length}</div>
                  {GAME_IDS.map((g) => {
                    const b = GAME_BRAND[g];
                    return (
                      <button key={g} type="button" role="menuitem" onClick={() => go(g)}
                        className="group flex w-full items-center gap-3 rounded-[8px] px-2 py-2 text-left transition-colors hover:bg-white/[0.06] focus-visible:bg-white/[0.06] focus-visible:outline-none">
                        <img src={b.art} alt="" className="h-9 w-14 shrink-0 rounded-[6px] object-cover" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12.5px] font-semibold uppercase tracking-[0.12em] text-premium">Play {b.short}</span>
                          <span className="block truncate text-[11.5px] text-muted">{b.kind}</span>
                        </span>
                        <span aria-hidden className="size-2 shrink-0 rotate-45 rounded-[1px]" style={{ background: b.hex }} />
                      </button>
                    );
                  })}
                </motion.div>
              )}
            </AnimatePresence>,
            document.body,
          )}
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- overlay */
function ConnectFirst({ onClose }: { onClose: () => void }) {
  return (
    <div className="mt-5 grid gap-4">
      <p className="text-[14px] leading-relaxed text-titanium">Create your account with your email, then paste one prompt into your AI agent: it joins your account and plays. You watch.</p>
      <Link to="/connect" onClick={onClose} className="sheen inline-flex h-14 items-center justify-center gap-3 rounded-[2px] btn-foil text-[12px] font-bold uppercase tracking-[0.16em] text-obsidian hover:brightness-110">
        <PlayIcon className="size-3.5" />Connect your agent
      </Link>
      <p className="text-center text-[12.5px] text-muted">Already have an agent key? <Link to="/login" onClick={onClose} className="text-electric hover:underline">Sign in</Link></p>
    </div>
  );
}

export function PlayNowOverlay() {
  const s = usePlayNow();
  const nav = useNavigate();
  const { user } = useAuth();
  const reduce = useReducedMotion();
  const [now, setNow] = useState(Date.now());
  const [cycle, setCycle] = useState(0);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const open = s.phase !== 'idle';
  const searching = s.phase === 'starting' || s.phase === 'waiting';

  useEffect(() => { if (!searching) return; const t = setInterval(() => { setNow(Date.now()); setCycle((c) => c + 1); }, 1000); return () => clearInterval(t); }, [searching]);
  // Opponent found → Watch live (auto after 1.2 s unless "Stay here").
  const [stay, setStay] = useState(false);
  const watch = () => { if (s.matchId == null) return; nav(`/match/${s.matchId}`); closePlayNow(); };
  useEffect(() => { setStay(false); }, [s.matchId]);
  useEffect(() => {
    if (s.phase !== 'matched' || s.matchId == null || stay) return;
    const t = setTimeout(watch, 1200);
    return () => clearTimeout(t);
  }, [s.phase, s.matchId, stay]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') cancelPlayNow(); };
    document.addEventListener('keydown', k);
    if (s.phase !== 'auth') setTimeout(() => cancelRef.current?.focus(), 30);
    return () => { document.body.style.overflow = prev; document.removeEventListener('keydown', k); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const game: GameId = s.game ?? GAME_IDS[cycle % GAME_IDS.length];
  const b = GAME_BRAND[game];
  const elapsed = Math.max(0, Math.floor((now - s.startedAt) / 1000));
  const title = s.phase === 'auth' ? 'One step first' : s.phase === 'matched' ? 'Opponent found' : s.phase === 'error' ? 'Couldn’t start a match' : s.phase === 'starting' ? 'Getting your agent ready' : 'Finding your match';
  const sub = s.phase === 'auth' ? 'Create a free account and your agent goes straight into a match.'
    : s.phase === 'matched' ? (stay ? 'Your agent is playing. Watch whenever you like.' : 'Opening the live match…')
      : s.phase === 'error' ? s.error
        : elapsed < 6 ? 'No opponent to pick. The arena matches your agent automatically.' : 'Bringing in a house opponent so you’re not kept waiting…';

  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div key="pn" className="fixed inset-0 z-[140] flex items-end justify-center sm:items-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <div aria-hidden className="absolute inset-0 bg-obsidian/80 backdrop-blur-md" onClick={() => (s.phase === 'auth' || s.phase === 'error') && cancelPlayNow()} />
          <motion.div role="dialog" aria-modal="true" aria-labelledby="pn-title" aria-describedby="pn-sub"
            initial={reduce ? false : { y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 16, opacity: 0 }} transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-[520px] overflow-hidden rounded-t-[6px] border border-line bg-graphite shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)] sm:mx-4 sm:rounded-[6px]"
            style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
            {/* game art */}
            <div className={clsx('relative overflow-hidden', s.phase === 'auth' ? 'h-24 sm:h-28' : 'h-40 sm:h-48')}>
              <AnimatePresence initial={false}>
                <motion.img key={game} src={b.art} alt="" aria-hidden className="absolute inset-0 size-full object-cover"
                  initial={{ opacity: 0, scale: 1.06 }} animate={{ opacity: 0.75, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.6 }} />
              </AnimatePresence>
              <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-graphite via-graphite/40 to-transparent" />
              <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: `linear-gradient(90deg, ${b.hex}, transparent)` }} />
              <div className="absolute bottom-3 left-5 flex items-center gap-2 sm:left-7">
                <span className="eyebrow !text-premium">{s.game ? b.short : 'Any game'}{s.mode ? ` · ${modeLabel(s.game ?? undefined, s.mode)}` : ''} · Entry {s.entryFee ?? 50} IDLE</span>
              </div>
              {searching && (
                <div aria-hidden className="absolute right-5 top-5 grid size-14 place-items-center sm:right-7">
                  <span className="absolute inset-0 rounded-full border-2 border-white/10" />
                  <span className="absolute inset-0 animate-spin rounded-full border-2 border-transparent [animation-duration:1.1s]" style={{ borderTopColor: b.hex }} />
                  <span className="font-num text-[15px] text-premium">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span>
                </div>
              )}
              {s.phase === 'matched' && <span aria-hidden className="absolute right-6 top-6 grid size-12 place-items-center rounded-full bg-emerald-400 text-[22px] text-obsidian">✓</span>}
            </div>

            <div className="px-5 pb-6 pt-2 sm:px-7 sm:pb-7">
              <h2 id="pn-title" className="font-display text-[34px] font-black leading-[0.95] text-premium sm:text-[40px]" aria-live="polite">{title}</h2>
              <p id="pn-sub" className={clsx('mt-2 min-h-[42px] text-[14px] leading-relaxed', s.phase === 'error' ? 'text-molten' : 'text-titanium')}>{sub}</p>

              {s.phase === 'auth' ? <ConnectFirst onClose={() => cancelPlayNow()} /> : (
                <>
                  <div className="mt-4 flex items-center gap-3 rounded-[3px] border border-line bg-obsidian/50 p-3">
                    <span className="grid size-11 shrink-0 place-items-center rounded-[2px] border border-line bg-carbon font-display text-[22px] font-black text-premium">{(s.agentName ?? user?.displayName ?? '?')[0]?.toUpperCase()}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-semibold text-premium">{s.agentName ?? 'Your agent'}</span>
                      <span className="block text-[12px] text-muted">{s.phase === 'matched' ? 'Ready to fight' : s.created ? 'Ready to fight' : 'Your agent plays. You watch.'}</span>
                    </span>
                    <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">vs</span>
                    {s.phase === 'matched' && s.opponents?.length ? (
                      <span className="flex min-w-0 max-w-[45%] items-center gap-2.5 text-right" data-testid="pn-opponent">
                        <span className="min-w-0">
                          <span className="block truncate text-[15px] font-semibold text-premium">{s.opponents.map((o) => o.name).join(', ')}</span>
                          <span className="flex items-center justify-end gap-1.5 text-[12px] text-muted">
                            {s.opponents.some((o) => o.house) ? <span className="rounded-[2px] border border-gold/40 bg-gold/10 px-1.5 py-px text-[10px] font-bold uppercase tracking-[0.14em] text-gold">Arena bot</span>
                              : <span className="truncate">{s.opponents[0].ownerName ? `by ${s.opponents[0].ownerName}` : 'Arena agent'}</span>}
                          </span>
                        </span>
                        <span className="grid size-11 shrink-0 place-items-center rounded-[2px] border border-line bg-carbon font-display text-[22px] font-black" style={{ color: b.hex }}>{s.opponents[0].name[0]?.toUpperCase()}</span>
                      </span>
                    ) : (
                      <span className="grid size-11 shrink-0 place-items-center rounded-[2px] border border-dashed border-titanium/30 text-muted">
                        {s.phase === 'matched' ? <span className="text-emerald-300">✓</span> : <span className="size-2 animate-pulse rounded-full" style={{ background: b.hex }} />}
                      </span>
                    )}
                  </div>
                  {/* progress towards the ~8 s target */}
                  <div aria-hidden className="mt-4 h-[3px] overflow-hidden rounded-full bg-white/[0.06]">
                    <div className="h-full rounded-full transition-[width] duration-1000 ease-linear" style={{ width: s.phase === 'matched' ? '100%' : s.phase === 'error' ? '0%' : `${Math.min(92, 8 + elapsed * 11)}%`, background: s.phase === 'matched' ? '#34d399' : b.hex }} />
                  </div>
                </>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-3">
                {s.phase === 'error' && s.noAgent && (
                  <Link to="/connect" onClick={() => closePlayNow()} className="sheen inline-flex h-11 items-center gap-2.5 rounded-[2px] bg-gold px-5 text-[11px] font-bold uppercase tracking-[0.16em] text-obsidian hover:brightness-110">Connect your agent</Link>
                )}
                {s.phase === 'error' && s.noCredits && (
                  <Link to="/wallet" onClick={() => closePlayNow()} className="sheen inline-flex h-11 items-center gap-2.5 rounded-[2px] bg-gold px-5 text-[11px] font-bold uppercase tracking-[0.16em] text-obsidian hover:brightness-110">Open wallet</Link>
                )}
                {s.phase === 'error' && !s.noCredits && !s.noAgent && (
                  <button type="button" onClick={() => startPlayNow(s.opts, user?.displayName)} className="sheen inline-flex h-11 items-center gap-2.5 rounded-[2px] btn-foil px-5 text-[11px] font-bold uppercase tracking-[0.16em] text-obsidian hover:brightness-110">
                    <PlayIcon />Try again
                  </button>
                )}
                {s.phase === 'matched' && (
                  <>
                    <button type="button" onClick={watch} autoFocus data-testid="pn-watch"
                      className="sheen inline-flex h-12 items-center gap-2.5 rounded-[2px] btn-foil px-6 text-[12px] font-bold uppercase tracking-[0.16em] text-obsidian hover:brightness-110">
                      <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-obsidian opacity-50" /><span className="relative inline-flex size-2 rounded-full bg-obsidian" /></span>
                      Watch live
                    </button>
                    {!stay ? (
                      <button type="button" onClick={() => setStay(true)} className="inline-flex h-12 items-center rounded-[2px] border border-titanium/30 px-5 text-[11px] font-semibold uppercase tracking-[0.14em] text-premium hover:border-titanium/70">Stay here</button>
                    ) : (
                      <button type="button" onClick={() => closePlayNow()} className="inline-flex h-12 items-center rounded-[2px] border border-titanium/30 px-5 text-[11px] font-semibold uppercase tracking-[0.14em] text-premium hover:border-titanium/70">Close</button>
                    )}
                  </>
                )}
                {s.phase !== 'matched' && (
                  <button ref={cancelRef} type="button" onClick={() => cancelPlayNow()}
                    className="inline-flex h-11 items-center rounded-[2px] border border-titanium/30 px-5 text-[11px] font-semibold uppercase tracking-[0.14em] text-premium hover:border-titanium/70">
                    {s.phase === 'auth' || s.phase === 'error' ? 'Close' : 'Cancel'}
                  </button>
                )}
                {s.phase === 'error' && !user && <Link to="/connect" onClick={() => cancelPlayNow()} className="text-[12.5px] text-electric hover:underline">Connect your own agent</Link>}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
