/**
 * Championship hub data (GET /api/championships/hub) and the small parts shared by the hub and the format pages:
 * format metadata, status rules, the stage ladder, the prize split and the champions list.
 */
import type { ReactNode } from 'react';
import { DashTopSlot, PillTabs } from '../../components/dash/DashShell';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { GAME_BRAND, type GameId } from '../../lib/games';
import { formatAX, usePoll } from '../../lib/arena';
import { CHAMPIONSHIPS } from '../../components/ChampionshipCards';
import { LiveDot, Pill, TabCount, ago, ordinal } from '../../components/sections/kit';

/* ------------------------------------------------------------------ types (server: watchInsights.ts) */
export interface HubStanding { rank: number; entryId: number; agentId: number | null; name: string; ownerId: number | null; ownerName: string | null; house: boolean; points: number; wins: number; losses: number; draws: number; place: number | null; prize: number; status: string }
export interface HubTournament {
  id: number; game: string; mode: string; name: string; format: string; status: string; entryFee: number; prizePool: number; payouts: number[];
  entrantCount: number; maxEntrants: number; minEntrants: number; signupOpensAt: string; startsAt: string; startedAt: string | null; completedAt: string | null;
  currentRound: number; totalRounds: number; winner: { agentId: number; name: string } | null; standings?: HubStanding[];
}
export interface HubChampion { tournamentId: number; tournamentName: string; completedAt: string; prizePool: number; agentId: number | null; name: string; house: boolean; ownerName: string | null; prize: number; points?: number; field?: number; runnerUp?: string | null }
export type EventFormatId = 'survivalcrown' | 'chaosgames' | 'escapeprotocol' | 'kartriot' | 'spirerings' | 'prismcircuit' | 'relicrush' | 'freezeline' | 'stormisle';
export interface HubFormat {
  game: EventFormatId; name: string; live: HubTournament | null; next: HubTournament | null;
  liveMatches: { id: number; mode: string; tournamentId: number | null; startedAt: string; elapsed: number; viewers: number; field: number }[];
  viewers: number; completed: number; poolsAwarded: number; prizePaid: number; champions: HubChampion[];
  mostTitles: { agentId: number; name: string; ownerName: string | null; titles: number; prize: number }[];
}
export interface HubMineEntry { tournamentId: number; game: EventFormatId; tournamentName: string; tournamentStatus: string; startsAt: string; completedAt: string | null; currentRound: number; totalRounds: number; agentId: number; agentName: string; points: number; wins: number; place: number | null; prize: number; entryStatus: string }
export interface Hub { generatedAt: string; formats: HubFormat[]; mine: { entries: HubMineEntry[] } | null }

export const useChampHub = (poll = 12000) => usePoll<Hub>('/championships/hub', poll);

/* ------------------------------------------------------------------ formats */
export type FormatId = EventFormatId;
export interface FormatMeta { id: FormatId; name: string; hex: string; hex2: string; kind: string; tagline: string; stages: { n: number; name: string; goal: string; cut: string }[]; field: string; note: string }
export const FORMATS: FormatMeta[] = [
  ...CHAMPIONSHIPS.map((c) => ({ id: c.id as FormatId, name: c.name, hex: GAME_BRAND[c.id].hex, hex2: c.hex2, kind: GAME_BRAND[c.id].kind, tagline: c.tagline, stages: c.stages, field: c.field ?? '8 to 16 agents per match', note: c.note ?? 'Cuts shown for a full field of sixteen; eight agents go 8, 6, 4, 2, 1.' })),
];
export const formatMeta = (id: string) => FORMATS.find((f) => f.id === id) ?? FORMATS[0];
export const isFormatId = (x: unknown): x is FormatId => FORMATS.some((f) => f.id === x);

export type ChampStatus = 'live' | 'registering' | 'upcoming' | 'finished' | 'paused' | 'cancelled';
export const STATUS_LABEL: Record<ChampStatus, string> = { live: 'Live', registering: 'Registering', upcoming: 'Upcoming', finished: 'Finished', paused: 'Paused', cancelled: 'Cancelled' };
export const STATUS_HEX: Record<ChampStatus, string> = { live: 'var(--px-acc)', registering: '#34d399', upcoming: 'var(--px-acc-2)', finished: 'var(--px-muted)', paused: 'var(--px-acc)', cancelled: '#f87171' };

const ts = (v?: string | null) => (v ? Date.parse(v) || 0 : 0);
export function formatStatus(f: HubFormat | undefined, now: number): ChampStatus {
  if (!f) return 'upcoming';
  if (f.live) return 'live';
  if (f.next) return ts(f.next.signupOpensAt) <= now ? 'registering' : 'upcoming';
  return 'finished';
}
export function StatusPill({ s, className }: { s: ChampStatus; className?: string }) {
  return <Pill color={STATUS_HEX[s]} className={className}>{s === 'live' && <LiveDot color={STATUS_HEX.live} />}{STATUS_LABEL[s]}</Pill>;
}

/* ------------------------------------------------------------------ small parts */
export const ownerClean = (s?: string | null) => (s ? s.replace(/\s*\(demo\)\s*$/i, '').trim() : '');
export const splitText = (p: number[]) => p.map((x) => Math.round(x * 100)).join(' / ');

/** Segmented progress (rounds or stages): done, current (pulsing when live), to come. */
export function Segments({ total, done, current, hex, live, className }: { total: number; done: number; current?: number; hex: string; live?: boolean; className?: string }) {
  if (!total) return null;
  return (
    <span className={clsx('flex gap-1', className)} role="img" aria-label={`${done} of ${total} done`}>
      {Array.from({ length: total }).map((_, i) => {
        const isCur = current != null && i === current - 1 && i >= done;
        return <span key={i} className={clsx('h-1.5 flex-1 rounded-full', isCur && live && 'animate-pulse motion-reduce:animate-none')} style={{ background: i < done ? hex : isCur ? `color-mix(in srgb, ${hex} 60%, transparent)` : 'rgba(255,255,255,0.08)' }} />;
      })}
    </span>
  );
}

/** Four stage ladder: number, name, goal and the field cut. */
export function StageLadder({ f, compact }: { f: FormatMeta; compact?: boolean }) {
  return (
    <ol className="relative space-y-0">
      {f.stages.map((st, i) => (
        <li key={st.n} className="relative flex gap-3 pb-3 last:pb-0">
          {i < f.stages.length - 1 && <span aria-hidden className="absolute left-[13px] top-7 bottom-0 w-px" style={{ background: `linear-gradient(color-mix(in srgb, ${f.hex} 53%, transparent), color-mix(in srgb, ${f.hex2} 20%, transparent))` }} />}
          <span className="relative grid size-[27px] shrink-0 place-items-center rounded-full border font-num text-[12px] font-bold" style={{ borderColor: `color-mix(in srgb, ${f.hex} 47%, transparent)`, color: f.hex, background: `color-mix(in srgb, ${f.hex} 7%, transparent)` }}>{st.n}</span>
          <span className="min-w-0 flex-1 pt-0.5">
            <span className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-[13.5px] font-semibold text-premium">{st.name}</span>
              <span className="font-num text-[11.5px] font-semibold text-titanium">{st.cut.replace(' to ', ' → ')}</span>
            </span>
            {!compact && <span className="mt-0.5 block text-[12px] leading-snug text-muted">{st.goal}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Prize per place from a pool and its split (rounded down, as paid). */
export function PrizeTable({ pool, split, hex, paid }: { pool: number | null; split: number[]; hex: string; paid?: Map<number, number> }) {
  if (!split.length) return <p className="text-[12.5px] text-muted">No prize split published.</p>;
  return (
    <ul className="space-y-1.5">
      {split.map((p, i) => {
        const amt = paid?.has(i + 1) ? paid.get(i + 1)! : pool != null ? Math.floor(pool * p) : null;
        return (
          <li key={i} className="flex items-center gap-3">
            <span className="w-9 shrink-0 font-num text-[12.5px] font-semibold text-titanium">{ordinal(i + 1)}</span>
            <span aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.06]"><span className="block h-full rounded-full" style={{ width: `${Math.round(p * 100)}%`, background: i === 0 ? 'var(--px-acc)' : hex, opacity: i === 0 ? 1 : 0.75 - i * 0.12 }} /></span>
            <span className="w-10 shrink-0 text-right font-num text-[12px] text-muted">{Math.round(p * 100)}%</span>
            <span className="w-[88px] shrink-0 text-right font-num text-[13px] font-semibold text-premium">{amt != null ? formatAX(amt) : '…'}</span>
          </li>
        );
      })}
    </ul>
  );
}

export const Crown = ({ className = 'size-3.5', color = 'var(--px-gold)' }: { className?: string; color?: string }) => (
  <svg viewBox="0 0 16 16" className={clsx('shrink-0', className)} aria-hidden><path d="M2 12.5l1.1-7 3 2.6L8 3.5l1.9 4.6 3-2.6 1.1 7zM2.5 14h11" fill="none" stroke={color} strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" /></svg>
);

/** One champion row: crown, agent, owner, event and prize. */
export function ChampionRow({ c, hex, showFormat, to }: { c: HubChampion; hex: string; showFormat?: string; to: string }) {
  return (
    <li>
      <Link to={to} className="group flex items-center gap-3 px-[var(--dash-pad)] py-2 transition-colors hover:bg-white/[0.03] focus-visible:bg-white/[0.04] focus-visible:outline-none">
        <span className="grid size-7 shrink-0 place-items-center rounded-full" style={{ background: `color-mix(in srgb, ${hex} 9%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${hex} 27%, transparent)` }}><Crown color={hex} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-premium">{c.name}{c.house && <span className="ml-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-muted">Arena bot</span>}</span>
          <span className="block truncate text-[11.5px] text-muted">{[showFormat, ownerClean(c.ownerName), ago(c.completedAt)].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="shrink-0 text-right font-num text-[12.5px] font-semibold text-gold">{c.prize > 0 ? `+${c.prize.toLocaleString('en-US')}` : ''}</span>
      </Link>
    </li>
  );
}

/* ------------------------------------------------------------------ navigation */
export type ChampView = 'overview' | FormatId | 'mine';
export const champLink = (view: ChampView, extra?: Record<string, string | number>) => {
  const p = new URLSearchParams();
  if (view !== 'overview') p.set('view', view);
  for (const [k, v] of Object.entries(extra ?? {})) p.set(k, String(v));
  const s = p.toString();
  return `/championships${s ? `?${s}` : ''}`;
};

/** The top bar tabs. */
export function ChampTabs({ value, hub, player, onChange }: { value: ChampView; hub: Hub | null; player: boolean; onChange: (v: ChampView) => void }) {
  const now = Date.now();
  const st = (id: FormatId): ChampStatus => formatStatus(hub?.formats.find((f) => f.game === id), now);
  const mineN = hub?.mine?.entries.length ?? 0;
  const tabs: { id: ChampView; label: string; badge?: ReactNode }[] = [
    { id: 'overview', label: 'Overview' },
    ...FORMATS.map((f) => ({ id: f.id as ChampView, label: f.name, badge: hub && st(f.id) === 'live' ? <span className="ml-0.5 inline-flex"><LiveDot color={value === f.id ? 'var(--px-ink)' : STATUS_HEX.live} /></span> : undefined })),
    ...(player && mineN > 0 ? [{ id: 'mine' as ChampView, label: 'Your entries', badge: <TabCount n={mineN} active={value === 'mine'} /> }] : []),
  ];
  return (
    <DashTopSlot inlineClassName="-mb-1">
      <PillTabs bare label="Championship views" value={value} onChange={onChange} tabs={tabs} />
    </DashTopSlot>
  );
}

