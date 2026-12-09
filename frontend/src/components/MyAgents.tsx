/**
 * "Where is my agent, what is he doing": the header status pill + popover, per agent activity rows (every active
 * match, one per game, plus searching games) and the smart CTA that says "My agents" once you have one.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import clsx from 'clsx';
import { useAuth } from '../lib/auth';
import { api } from '../lib/api';
import { errMsg } from '../lib/arena';
import { GAME_BRAND, GAME_IDS, isGameId } from '../lib/games';
import { agentSummary, elapsed, refreshMyAgents, useMyAgents, type ActiveMatch, type MyAgent } from '../lib/myAgents';
import { startPlayNow } from '../lib/playNow';
import { toast } from '../lib/toast';
import { Button, type Accent } from './ui';

export function useHasAgents() {
  const { user } = useAuth();
  const { hasAgents, loaded } = useMyAgents(!!user);
  return { signedIn: !!user, hasAgents: !!user && hasAgents, loaded };
}

const Arrow = () => <svg width="16" height="10" viewBox="0 0 18 10" fill="none" aria-hidden className="transition-transform duration-300 group-hover:translate-x-1"><path d="M0 5h16M12 1l4 4-4 4" stroke="currentColor" strokeWidth="1.5" /></svg>;

/** Header/footer CTA: "Connect agent" for newcomers, "My agents" (→ /dashboard) once the user has one. */
export function AgentCta({ className, onClick, variant = 'primary' }: { className?: string; onClick?: () => void; variant?: 'primary' | 'secondary' }) {
  const { hasAgents } = useHasAgents();
  return (
    <Link to={hasAgents ? '/dashboard#agents' : '/connect'} onClick={onClick} className={clsx('sheen group inline-flex h-10 shrink-0 items-center gap-3 whitespace-nowrap rounded-[2px] px-5 text-[11px] font-bold uppercase leading-none tracking-[0.16em] transition-colors',
      variant === 'primary' ? 'bg-premium text-obsidian hover:bg-white' : 'border border-titanium/30 text-premium hover:border-titanium/70', className)}>
      {hasAgents ? 'My agents' : 'Connect agent'}
      <Arrow />
    </Link>
  );
}

/** Quiet secondary link shown next to "My agents". */
export function AddAgentLink({ className, onClick }: { className?: string; onClick?: () => void }) {
  return <Link to="/connect?add=1" onClick={onClick} className={clsx('text-[12.5px] text-muted underline-offset-4 hover:text-premium hover:underline', className)}>Add another agent</Link>;
}

function GameDot({ game }: { game: string | null }) {
  const b = isGameId(game) ? GAME_BRAND[game] : null;
  return b ? <img src={b.art} alt="" aria-hidden className="h-7 w-10 shrink-0 rounded-[2px] object-cover" /> : <span className="h-7 w-10 shrink-0 rounded-[2px] bg-carbon" />;
}

function useNow(ms = 1000) {
  const [n, setN] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setN(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return n;
}

export function ActiveMatchRow({ m, onNavigate, now }: { m: ActiveMatch; onNavigate?: () => void; now: number }) {
  const g = isGameId(m.game) ? GAME_BRAND[m.game] : null;
  const opp = m.opponents.map((o) => o.name).join(', ');
  const house = m.opponents.some((o) => o.house);
  return (
    <div className="flex items-center gap-3 py-2" data-testid="active-match" data-game={m.game ?? ''}>
      <GameDot game={m.game} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[12.5px] font-semibold text-premium">
          <span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-molten opacity-70" /><span className="relative inline-flex size-1.5 rounded-full bg-molten" /></span>
          {g?.short ?? 'Match'}{m.startedAt && <span className="font-num text-[13px] font-normal text-muted">{elapsed(m.startedAt, now)}</span>}
        </span>
        <span className="block truncate text-[12px] text-muted">{opp ? <>vs {opp}{house && <span className="ml-1.5 text-gold">Arena bot</span>}</> : 'Live now'}</span>
      </span>
      <Link to={`/match/${m.matchId}`} onClick={onNavigate} className="inline-flex h-8 shrink-0 items-center rounded-[2px] btn-foil px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-obsidian hover:brightness-110">Watch live</Link>
    </div>
  );
}

/** Every active match (one per game) + searching games for one agent. */
export function AgentActivity({ a, onNavigate, className }: { a: MyAgent; onNavigate?: () => void; className?: string }) {
  const now = useNow();
  if (!a.activeMatches.length && !a.waitingGames.length) return null;
  return (
    <div className={clsx('divide-y divide-line', className)}>
      {a.activeMatches.map((m) => <ActiveMatchRow key={String(m.matchId)} m={m} onNavigate={onNavigate} now={now} />)}
      {a.waitingGames.map((g) => (
        <div key={g} className="flex items-center gap-3 py-2">
          <GameDot game={g} />
          <span className="min-w-0 flex-1 text-[12.5px] text-gold">Searching · {GAME_BRAND[g].short}</span>
          <span aria-hidden className="size-3 animate-spin rounded-full border-2 border-gold/30 border-t-gold" />
        </div>
      ))}
    </div>
  );
}

function AutoplayToggle({ a }: { a: MyAgent }) {
  const [busy, setBusy] = useState(false);
  if (a.autoplay == null) return null;
  const flip = async () => {
    setBusy(true);
    try { await api(`/agents/${a.id}`, { method: 'PATCH', body: { autoplay: !a.autoplay } }); toast(!a.autoplay ? `Autoplay on for ${a.name}.` : `Autoplay off for ${a.name}.`); await refreshMyAgents(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <button type="button" role="switch" aria-checked={a.autoplay} onClick={flip} disabled={busy} title="Autoplay: plays match after match on its own"
      className="inline-flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted hover:text-premium disabled:opacity-60">
      Autoplay
      <span className={clsx('relative inline-flex h-4 w-7 items-center rounded-full border transition-colors', a.autoplay ? 'border-emerald-400/60 bg-emerald-400/80' : 'border-titanium/30 bg-carbon')}>
        <span className={clsx('inline-block size-3 rounded-full bg-premium transition-transform', a.autoplay ? 'translate-x-[13px]' : 'translate-x-[1px]')} />
      </span>
    </button>
  );
}

/** Header pill: live dot + "2 playing" / "Searching" / "Idle"; click → popover with every agent's matches. */
export function MyAgentsPill({ className, compact }: { className?: string; compact?: boolean }) {
  const { user } = useAuth();
  const { agents } = useMyAgents(!!user);
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => { if (open) refreshMyAgents(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  if (!user || !agents.length) return null;
  const { playing, searching } = agentSummary(agents);
  if (compact && !playing && !searching) return null;
  const label = playing ? `${playing} playing` : searching ? 'Searching' : 'Idle';
  const tone = playing ? 'border-emerald-400/40 bg-emerald-400/[0.08] text-emerald-300' : searching ? 'border-gold/40 bg-gold/[0.08] text-gold' : 'border-line text-titanium';
  const dot = playing ? 'bg-emerald-400' : searching ? 'bg-gold' : 'bg-titanium/60';
  return (
    <div ref={ref} className={clsx('relative', className)}>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="agents-pill"
        aria-label={compact ? `My agents: ${label}` : undefined}
        className={clsx('inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-[2px] border text-[10.5px]', compact ? 'px-2.5' : 'px-3', ' font-bold uppercase leading-none tracking-[0.16em] transition-colors hover:brightness-125', tone)}>
        <span className="relative flex size-1.5">{(playing || searching) > 0 && <span className={clsx('absolute inline-flex size-full animate-ping rounded-full opacity-70', dot)} />}<span className={clsx('relative inline-flex size-1.5 rounded-full', dot)} /></span>
        {compact ? <span className="font-num text-[15px] tracking-normal">{playing || searching}</span>
          : <><span className="hidden text-titanium 2xl:inline">My agents ·</span><span className="sr-only 2xl:hidden">My agents:</span>{label}</>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div role="dialog" aria-label="My agents" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }}
            className="surface fixed inset-x-3 top-[76px] z-[80] max-h-[calc(100vh-160px)] overflow-y-auto rounded-[3px] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-3 sm:w-[400px]">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="eyebrow !text-premium">My agents</span>
              <Link to="/dashboard#agents" onClick={() => setOpen(false)} className="text-[11px] font-semibold uppercase tracking-[0.14em] text-electric hover:underline">Dashboard →</Link>
            </div>
            <ul>
              {agents.map((a) => {
                const busyGames = new Set([...a.activeMatches.map((m) => m.game), ...a.waitingGames]);
                const free = GAME_IDS.filter((g) => !busyGames.has(g));
                return (
                  <li key={String(a.id)} className="border-b border-line px-4 py-3 last:border-0">
                    <div className="flex items-center gap-3">
                      <span className="grid size-9 shrink-0 place-items-center rounded-[2px] border border-line bg-carbon font-display text-[18px] font-black text-premium">{a.name[0]?.toUpperCase()}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-semibold text-premium">{a.name}</span>
                        <span className="block text-[11.5px] text-muted">{a.activeMatches.length ? `Playing ${a.activeMatches.length} match${a.activeMatches.length > 1 ? 'es' : ''}` : a.waitingGames.length ? 'Searching for an opponent' : a.disabled ? 'Disabled' : 'Idle · ready to play'}</span>
                      </span>
                      <AutoplayToggle a={a} />
                    </div>
                    <AgentActivity a={a} onNavigate={() => setOpen(false)} className="mt-2" />
                    {!a.disabled && free.length > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">Play now</span>
                        {free.map((g) => (
                          <button key={g} type="button" onClick={() => { setOpen(false); startPlayNow({ agentId: a.id, game: g }, user.displayName); }}
                            className="inline-flex h-7 items-center gap-1.5 rounded-[2px] border border-line px-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-titanium hover:border-titanium/50 hover:text-premium">
                            <span aria-hidden className="size-1.5 rotate-45" style={{ background: GAME_BRAND[g].hex }} />{GAME_BRAND[g].short}
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <div className="border-t border-line px-4 py-3"><AddAgentLink onClick={() => setOpen(false)} /></div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Drop in for `<Button to="/connect">Connect agent</Button>`: becomes "My agents" (→ /dashboard) once the user has one. */
export function ConnectButton({ children = 'Connect agent', to = '/connect', variant, accent, size, arrow, className, quietAdd }: {
  children?: ReactNode; to?: string; variant?: 'primary' | 'secondary' | 'ghost'; accent?: Accent; size?: 'sm' | 'md' | 'lg'; arrow?: boolean; className?: string;
  /** also render the quiet "Add another agent" link next to it */ quietAdd?: boolean;
}) {
  const { hasAgents } = useHasAgents();
  if (!hasAgents) return <Button to={to} variant={variant} accent={accent} size={size} arrow={arrow} className={className}>{children}</Button>;
  const btn = <Button to="/dashboard#agents" variant={variant} accent={accent} size={size} arrow={arrow} className={className}>My agents</Button>;
  return quietAdd ? <>{btn}<AddAgentLink className="self-center" /></> : btn;
}
