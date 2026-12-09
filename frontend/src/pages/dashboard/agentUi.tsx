/** Small shared agent parts for the player dashboard: live status, status chip, autoplay switch, form pips. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { GAME_BRAND, isGameId } from '../../lib/games';
import { errMsg, type Agent } from '../../lib/arena';
import { toast } from '../../lib/toast';
import { toMine } from '../../lib/myAgents';
import type { Outcome } from './insightsData';

export type LiveStatus = 'playing' | 'searching' | 'idle' | 'offline';
export function liveStatus(a: Agent): LiveStatus {
  const s = String(a.raw?.status ?? '').toLowerCase();
  if (s === 'playing' || s === 'in-match' || s === 'in_match' || a.activeMatchId != null) return 'playing';
  if (s === 'searching' || s === 'queued' || a.raw?.queuedGame) return 'searching';
  if (s === 'idle' || s === 'offline') return s;
  if (a.kind === 'external') {
    const seen = a.lastSeenAt ? Date.now() - new Date(a.lastSeenAt).getTime() : Infinity;
    return seen < 10 * 60_000 ? 'idle' : 'offline';
  }
  return 'idle';
}
export const STATUS_DOT: Record<LiveStatus, string> = { playing: '#3dffb0', searching: '#FFB020', idle: '#9DB2CC', offline: '#6E7787' };

export function StatusChip({ a, className }: { a: Agent; className?: string }) {
  const s = liveStatus(a);
  const q = a.raw?.queuedGame;
  const n = toMine(a).activeMatches.length;
  const map = {
    playing: { cls: 'border-emerald-400/40 bg-emerald-400/[0.08] text-emerald-300', label: n > 1 ? `Playing ${n} matches` : 'Playing' },
    searching: { cls: 'border-gold/40 bg-gold/[0.08] text-gold', label: `Searching${q && isGameId(q) ? ` · ${GAME_BRAND[q].short}` : ''}` },
    idle: { cls: 'border-line bg-white/[0.03] text-titanium', label: 'Ready' },
    offline: { cls: 'border-line bg-transparent text-muted', label: 'Offline' },
  }[s];
  return (
    <span className={clsx('inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-[10.5px] font-semibold uppercase tracking-[0.12em]', map.cls, className)}>
      <span className="relative flex size-1.5">{(s === 'playing' || s === 'searching') && <span className="absolute inline-flex size-full animate-ping rounded-full opacity-70 motion-reduce:hidden" style={{ background: STATUS_DOT[s] }} />}<span className="relative inline-flex size-1.5 rounded-full" style={{ background: STATUS_DOT[s] }} /></span>
      {map.label}
    </span>
  );
}

export function AutoplaySwitch({ a, onSaved, compact }: { a: Agent; onSaved: () => void; compact?: boolean }) {
  const server = typeof a.raw?.autoplay === 'boolean' ? (a.raw.autoplay as boolean) : null;
  const [local, setLocal] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (server != null && !busy) setLocal(null); }, [server]); // eslint-disable-line react-hooks/exhaustive-deps
  const on = local ?? server ?? false;
  const id = `ap-${a.id}`;
  const flip = async () => {
    const next = !on;
    setLocal(next); setBusy(true);
    try {
      await api(`/agents/${a.id}`, { method: 'PATCH', body: { autoplay: next } });
      toast(next ? `Autoplay on. ${a.name} gets matched automatically.` : `Autoplay off for ${a.name}.`);
      onSaved();
    } catch (e) { setLocal(null); toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0">
        <span id={`${id}-l`} className="block text-[12.5px] font-semibold text-premium">Autoplay</span>
        {!compact && <span id={`${id}-d`} className={clsx('block text-[11.5px] leading-snug', a.raw?.autoplayPaused ? 'text-molten' : 'text-muted')}>{a.raw?.autoplayPaused ? <>Paused: not enough IDLE. <Link to="/wallet" className="text-electric hover:underline">Open wallet</Link></> : on ? 'Plays match after match on its own' : 'Plays only when you press Play now'}</span>}
      </span>
      <button type="button" role="switch" aria-checked={on} aria-labelledby={`${id}-l`} aria-describedby={compact ? undefined : `${id}-d`} onClick={flip} disabled={busy}
        className={clsx('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-60', on ? 'border-emerald-400/60 bg-emerald-400/80' : 'border-titanium/30 bg-carbon')}>
        <span aria-hidden className={clsx('inline-block size-[18px] rounded-full bg-premium shadow transition-transform duration-200', on ? 'translate-x-[21px]' : 'translate-x-[2px]')} />
      </button>
    </div>
  );
}

const PIP: Record<Outcome, { cls: string; word: string }> = {
  W: { cls: 'bg-emerald-400', word: 'win' }, L: { cls: 'bg-red-400/85', word: 'loss' }, D: { cls: 'bg-titanium/55', word: 'draw' },
};
/** Last results, oldest on the left. Wins stand tall, losses short, so form reads without colour too. */
export function Pips({ form, n = 10, size = 'md' }: { form: Outcome[]; n?: number; size?: 'sm' | 'md' }) {
  const last = form.slice(0, n).reverse();
  const tall = size === 'sm' ? 'h-3.5' : 'h-[18px]', mid = size === 'sm' ? 'h-2.5' : 'h-3', low = size === 'sm' ? 'h-1.5' : 'h-2';
  return (
    <span className="inline-flex items-end gap-[3px]" role="img" aria-label={last.length ? `Last ${last.length} results, oldest first: ${last.map((o) => PIP[o].word).join(', ')}` : 'No results yet'}>
      {Array.from({ length: n }).map((_, i) => {
        const o = last[i - (n - last.length)];
        return <span key={i} className={clsx('rounded-[2px]', size === 'sm' ? 'w-[5px]' : 'w-1.5', o ? PIP[o].cls : 'bg-white/[0.07]', o === 'W' ? tall : o === 'D' ? mid : o ? low : low)} />;
      })}
    </span>
  );
}

export const streakText = (s: { kind: 'win' | 'loss' | 'draw'; n: number } | null) =>
  !s ? 'No results yet' : `${s.n} ${s.kind === 'win' ? (s.n === 1 ? 'win' : 'wins') : s.kind === 'loss' ? (s.n === 1 ? 'loss' : 'losses') : (s.n === 1 ? 'draw' : 'draws')}`;
