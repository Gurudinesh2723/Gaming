/** Tournament building blocks shared by the list and the detail page: clock, status helpers, prize split, quick register. */
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { errMsg, formatAX, refreshCredits, type Agent, type Tournament } from '../../lib/arena';
import { toast } from '../../lib/toast';

export interface MyEntry { tournamentId: number; agentId: number | null; agentName: string; place: number | null; prize: number; entryStatus: string }

/* ---------------------------------------------------------------- time */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(i); }, [ms]);
  return now;
}
/** 4:07 under an hour, 2h 05m under a day, 3d 4h beyond. */
export function countdown(to: string | null | undefined, now: number): string {
  if (!to) return 'TBA';
  const s = Math.floor((Date.parse(to) - now) / 1000);
  if (!Number.isFinite(s)) return 'TBA';
  if (s <= 0) return 'Starting';
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}:${String(x).padStart(2, '0')}`;
}

export const isLive = (t: Tournament) => t.status === 'live' || t.status === 'running';
export const isUpcoming = (t: Tournament) => ['upcoming', 'open', 'signup', 'scheduled'].includes(t.status);
export const isDone = (t: Tournament) => t.status === 'finished' || t.status === 'cancelled';
const ts = (v?: string | null) => (v ? Date.parse(v) || 0 : 0);
/** Entries are taken now: sign up has opened, the start is ahead and seats are left. */
export const isOpen = (t: Tournament, now: number) => isUpcoming(t) && ts(t.raw?.signupOpensAt) <= now && (!t.startsAt || ts(t.startsAt) > now) && (t.capacity == null || t.entrantCount < t.capacity);
export const capOf = (t: Tournament) => t.capacity ?? t.raw?.maxEntrants ?? null;

/** Payout fractions for the top places (from the tournament, never assumed). */
export const payoutsOf = (t: Tournament): number[] => (Array.isArray(t.raw?.payouts) ? (t.raw.payouts as unknown[]).map(Number).filter((x) => Number.isFinite(x) && x > 0) : []);
export const splitText = (p: number[]) => p.map((x) => Math.round(x * 100)).join(' / ');
/** Prize per place: the recorded prizes once finished, else the pool times the payout fractions (rounded down, as paid). */
export function prizeTable(t: Tournament): { place: number; pct: number | null; amount: number | null }[] {
  const p = payoutsOf(t);
  if (isDone(t) && t.standings.some((s: any) => s.place != null)) {
    const paid = new Map<number, number>();
    for (const s of t.standings as any[]) if (s.place != null && s.prize > 0) paid.set(s.place, (paid.get(s.place) ?? 0) + s.prize);
    const places = p.length ? p.map((_, i) => i + 1) : [...paid.keys()].sort((a, b) => a - b);
    return places.map((place) => ({ place, pct: p[place - 1] ?? null, amount: paid.get(place) ?? 0 }));
  }
  return p.map((pct, i) => ({ place: i + 1, pct, amount: t.prizePool != null ? Math.floor(t.prizePool * pct) : null }));
}

export const STATUS_TONE = { live: 'var(--px-acc)', open: '#34d399', upcoming: 'var(--px-acc-2)', done: 'var(--px-muted)', cancelled: '#f87171' } as const;

/* ---------------------------------------------------------------- quick register */
/**
 * Register from a list row. One eligible agent: a two step button (Register, then Confirm with the fee) so a stray
 * click never spends IDLE. Several agents: a link to the detail page to choose. Already in: an "Entered" mark.
 */
export function QuickRegister({ t, agents, mine, fee, balance, signedIn, onDone, className }: {
  t: Tournament; agents: Agent[]; mine: MyEntry[]; fee: number | null; balance: number | null; signedIn: boolean; onDone: () => void; className?: string;
}) {
  const [arm, setArm] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const btn = 'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] px-3 text-[12px] font-semibold transition-colors';
  if (!signedIn) return <Link to={`/login?next=/tournaments/${t.id}`} className={clsx(btn, 'border border-line text-titanium hover:border-titanium/40 hover:text-premium', className)}>Sign in to enter</Link>;
  const entered = mine.filter((e) => String(e.tournamentId) === String(t.id));
  const eligible = agents.filter((a) => !a.disabled && !entered.some((e) => String(e.agentId) === String(a.id)));
  if (!eligible.length) {
    if (entered.length) return <span className={clsx(btn, 'border border-gold/40 bg-gold/10 text-gold', className)} title={`Entered with ${entered.map((e) => e.agentName).join(', ')}`}><Tick />Entered</span>;
    return <Link to="/connect" className={clsx(btn, 'border border-line text-titanium hover:text-premium', className)}>Add an agent</Link>;
  }
  if (eligible.length > 1) return <Link to={`/tournaments/${t.id}#register`} className={clsx(btn, 'btn-foil text-obsidian hover:brightness-110', className)}>Register</Link>;
  const price = fee ?? t.entryFee ?? 0;
  const short = price > 0 && balance != null && balance < price;
  const go = async () => {
    if (!arm) { setArm(true); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setArm(false), 4000); return; }
    window.clearTimeout(timer.current);
    setBusy(true);
    try {
      await api(`/tournaments/${t.id}/join`, { body: { agentId: Number(eligible[0].id) } });
      toast(`${eligible[0].name} is in. Good luck!`); refreshCredits(); onDone();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); setArm(false); }
  };
  return (
    <button type="button" onClick={go} disabled={busy || short} title={short ? `Entry is ${formatAX(price)}; your balance is ${formatAX(balance)}` : `Enter ${eligible[0].name}`}
      className={clsx(btn, arm ? 'bg-gold text-obsidian hover:brightness-110' : 'btn-foil text-obsidian hover:brightness-110', (busy || short) && 'opacity-50', className)}>
      {busy ? 'Entering…' : arm ? `Confirm ${price ? formatAX(price) : 'free entry'}` : short ? 'Not enough IDLE' : 'Register'}
    </button>
  );
}

export const Tick = () => <svg viewBox="0 0 12 12" className="size-3 shrink-0" aria-hidden><path d="M2.5 6.5l2.2 2.2L9.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
