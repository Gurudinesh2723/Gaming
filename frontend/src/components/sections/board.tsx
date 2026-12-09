/** Leaderboard data (GET /api/sections/leaderboard) and its row atoms: rank chip, movement, form strip, win rate bar. */
import clsx from 'clsx';
import { usePoll } from '../../lib/arena';

export type Outcome = 'W' | 'L' | 'D';
export interface BoardRow {
  rank: number; prevRank: number | null; agentId: number; name: string; avatar: string | null; kind: string; ownerId: number | null; ownerName: string; isDemo: boolean;
  rating: number; ratingDelta: number; bestGame: string; bestMode: string; games: number; wins: number; losses: number; draws: number; winRate: number;
  provisional: boolean; form: Outcome[]; lastPlayedAt: string | null;
}
export interface Board { game: string; mode: string; period: 'all' | '30d' | '7d'; generatedAt: string; since: string | null; movementSince: string | null; total: number; rows: BoardRow[] }

export function useBoard(game: string, mode: string, period: string, limit = 200, poll = 60000) {
  const q = usePoll<Board>(`/sections/leaderboard?game=${encodeURIComponent(game)}&mode=${encodeURIComponent(mode)}&period=${period}&limit=${limit}`, poll);
  return { ...q, rows: q.data?.rows ?? [] };
}

const MEDAL = ['#E8C26A', 'var(--px-text-2)', '#D08A54'];
export function RankChip({ rank, size = 'md' }: { rank: number; size?: 'sm' | 'md' }) {
  const m = rank <= 3 ? MEDAL[rank - 1] : null;
  return (
    <span className={clsx('inline-grid shrink-0 place-items-center rounded-full font-num font-semibold tabular-nums', size === 'sm' ? 'size-6 text-[12px]' : 'size-7 text-[13px]', !m && 'bg-white/[0.05] text-titanium')}
      style={m ? { background: `color-mix(in srgb, ${m} 14%, transparent)`, color: m, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${m} 40%, transparent)` } : undefined}>{rank}</span>
  );
}

/** Movement since the start of the window: up (green), down (red), unchanged, or new. */
export function RankMove({ rank, prev, since }: { rank: number; prev: number | null; since?: string }) {
  if (prev == null) return <span title={since ? `Not ranked ${since}` : 'New on this board'} className="inline-flex h-[18px] items-center rounded-full bg-electric/15 px-1.5 text-[9.5px] font-bold uppercase tracking-[0.08em] text-gold-300">New</span>;
  const d = prev - rank;
  if (!d) return <span title={`Unchanged${since ? ` since ${since}` : ''}`} className="inline-block w-5 text-center font-num text-[12px] text-muted/70">=</span>;
  const up = d > 0;
  return (
    <span title={`${up ? 'Up' : 'Down'} ${Math.abs(d)} from ${prev}${since ? ` ${since}` : ''}`} className={clsx('inline-flex items-center gap-0.5 font-num text-[12px] font-semibold tabular-nums', up ? 'text-emerald-300' : 'text-red-300')}>
      <svg viewBox="0 0 8 8" className={clsx('size-2', !up && 'rotate-180')} aria-hidden><path d="M4 1l3 5H1z" fill="currentColor" /></svg>{Math.abs(d)}
      <span className="sr-only">{up ? 'up' : 'down'}</span>
    </span>
  );
}

const PIP: Record<Outcome, { cls: string; word: string; h: string }> = {
  W: { cls: 'bg-emerald-400', word: 'win', h: 'h-3.5' }, D: { cls: 'bg-titanium/55', word: 'draw', h: 'h-2.5' }, L: { cls: 'bg-red-400/85', word: 'loss', h: 'h-1.5' },
};
/** Last results, oldest on the left; wins tall, losses short so the strip reads without colour. */
export function FormStrip({ form, n = 10 }: { form: Outcome[]; n?: number }) {
  const last = form.slice(0, n).reverse();
  return (
    <span className="inline-flex h-3.5 items-end gap-[3px]" role="img" aria-label={last.length ? `Last ${last.length} rated results, oldest first: ${last.map((o) => PIP[o].word).join(', ')}` : 'No rated results yet'}>
      {Array.from({ length: n }).map((_, i) => {
        const o = last[i - (n - last.length)];
        return <span key={i} className={clsx('w-[5px] rounded-[2px]', o ? `${PIP[o].cls} ${PIP[o].h}` : 'h-1.5 bg-white/[0.07]')} />;
      })}
    </span>
  );
}

export function RateBar({ rate }: { rate: number }) {
  const p = Math.round(rate * 100);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="w-[34px] shrink-0 text-right font-num text-[13.5px] font-semibold tabular-nums text-premium">{p}%</span>
      <span aria-hidden className="h-1.5 min-w-[28px] flex-1 overflow-hidden rounded-full bg-white/[0.07]"><span className="block h-full rounded-full" style={{ width: `${p}%`, background: p >= 60 ? '#34d399' : p >= 40 ? 'var(--px-acc)' : '#f87171' }} /></span>
    </span>
  );
}

export const signedInt = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
