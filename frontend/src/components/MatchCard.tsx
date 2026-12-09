/**
 * MatchCard: the one broadcast style match card used everywhere a match is listed.
 * - `variant="card"` (default): fixed height scoreboard card for grids (live / replay / upcoming).
 *   Two sides → "A vs B" scoreboard. Three or more sides (free for all) → ranked mini leaderboard.
 * - `variant="row"` (or `compact`): slim fixed height row for lists (recent matches, dashboards, agent history).
 * Data comes from `normMatch` (lib/arena). Every field is optional at render time; nothing prints "undefined".
 */
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { GAME_BRAND, fallbackGame, gameShort, isGameId, modeLabel } from '../lib/games';
import { fmtInt, relTime, teamsOf, type Match, type MatchSide } from '../lib/arena';

type Phase = 'live' | 'replay' | 'upcoming';
const TEAM_FALLBACK = ['#B88C47', '#E2C285', '#E2C285', '#5BD16A', '#C33CFF', '#C8D0DC'];

const phaseOf = (m: Match): Phase => (m.status === 'live' ? 'live' : m.status === 'finished' ? 'replay' : 'upcoming');
const clean = (s: string) => s.replace(/\s+[-–—]\s+/g, ' · ').replace(/[–—]/g, '·');

function clock(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return h ? `${h}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
}

function reasonLabel(game: string, reason?: string | null): string {
  if (!reason) return 'Final';
  const r = reason.toLowerCase();
  if (r === 'ko') return 'Knockout';
  if (r === 'tko') return 'Technical KO';
  if (r === 'decision') return 'Judges decision';
  if (r === 'team-wipe') return game === 'smash' ? 'Team wrecked' : 'Team wipe';
  if (r === 'last-standing') return 'Last car standing';
  if (r === 'race-complete') return 'Chequered flag';
  if (r === 'time') return game === 'smash' ? 'Energy at time' : 'Full time';
  const t = r.replace(/[-_]+/g, ' ').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : 'Final';
}

function venueLabel(m: Match): string {
  if (m.game !== 'smash' || !m.venue) return '';
  const v = fallbackGame('smash').venues.find((x) => x.id === m.venue);
  return v?.label ?? m.venue.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const scoreText = (game: string, v: number | undefined) => (v == null || !Number.isFinite(v) ? '' : game === 'smash' ? String(Math.round(v)) : fmtInt(v));

/** Live elapsed seconds: server `elapsed` (or startedAt) advanced by a local 1s tick. */
function useElapsed(m: Match, on: boolean): number | null {
  const base = useMemo(() => {
    const e = Number(m.raw?.elapsed);
    if (Number.isFinite(e)) return { sec: e, at: Date.now() };
    const t = m.startedAt ? new Date(m.startedAt).getTime() : NaN;
    return Number.isFinite(t) ? { sec: (Date.now() - t) / 1000, at: Date.now() } : null;
  }, [m.raw?.elapsed, m.startedAt]);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on || !base) return;
    const id = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [on, base]);
  if (!on || !base) return null;
  return Math.max(0, base.sec + (Date.now() - base.at) / 1000);
}

/** Final placing per side (index aligned with m.sides). */
function placesOf(m: Match): (number | null)[] {
  const pl = m.raw?.result?.placements;
  const parts = Array.isArray(m.raw?.participants) ? m.raw.participants : [];
  return m.sides.map((_, i) => {
    const v = Array.isArray(pl) ? pl[i] : parts[i]?.place;
    return typeof v === 'number' && v > 0 ? v : null;
  });
}

/* ---------------------------------------------------------------- small parts */
const ownerOf = (s?: string | null) => (s ? s.replace(/\s*\(demo\)\s*$/i, '').trim() : '');
function shortMode(label: string): string {
  // "3v3 Team points", "Squads 2v2", "Duel 1v1 (5 x 5)" all read as their NvN tag so the footer pill never clips
  const nvn = /\b(\d+v\d+)\b/i.exec(label);
  if (nvn) return nvn[1];
  return label.replace(/^Free for all/i, 'FFA');
}
const Dot = ({ color, className }: { color: string; className?: string }) => (
  <span aria-hidden className={clsx('inline-block size-2 shrink-0 rounded-full', className)} style={{ background: color }} />
);
const LIVE_GREEN = '#3DDC97';

function Status({ phase, elapsed }: { phase: Phase; elapsed: number | null }) {
  if (phase === 'live') {
    const t = clock(elapsed);
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold uppercase leading-none tracking-[0.16em]" style={{ color: LIVE_GREEN }}>
        <span className="relative flex size-1.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full opacity-60" style={{ background: LIVE_GREEN }} />
          <span className="relative inline-flex size-1.5 rounded-full" style={{ background: LIVE_GREEN }} />
        </span>
        Live{t && <span className="font-num text-[13px] font-medium tracking-[0.02em] text-muted">{t}</span>}
      </span>
    );
  }
  return <span className="shrink-0 text-[11px] font-medium uppercase leading-none tracking-[0.16em] text-muted">{phase === 'replay' ? 'Final' : 'Upcoming'}</span>;
}

const Demo = () => (
  <span title="Demonstration data, not a real event or result" className="shrink-0 text-[10px] font-medium uppercase leading-none tracking-[0.18em] text-muted/70">Demo</span>
);

const sideColor = (t: MatchSide[], i: number) => t[0]?.color || TEAM_FALLBACK[i % TEAM_FALLBACK.length];

function initials(name: string): string {
  const w = name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!w.length) return '?';
  return (w.length === 1 ? w[0].slice(0, 2) : w[0][0] + w[w.length - 1][0]).toUpperCase();
}
function inkFor(hex: string): string {
  const h = hex.replace('#', '');
  if (h.length !== 6) return '#0b0d11';
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#0b0d11' : 'var(--px-text)';
}
function Avatar({ name, color, size = 30, dim }: { name: string; color: string; size?: number; dim?: boolean }) {
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold leading-none"
      style={{ width: size, height: size, background: color, color: inkFor(color), fontSize: size * 0.38, opacity: dim ? 0.45 : 1 }}>
      {initials(name)}
    </span>
  );
}

const UNIT: Record<string, [string, string]> = { relicrush: ['runner', 'runners'], freezeline: ['agent', 'agents'], stormisle: ['agent', 'agents'], prismcircuit: ['racer', 'racers'], spirerings: ['climber', 'climbers'], corerun: ['runner', 'runners'], chaosrun: ['runner', 'runners'], cricket: ['player', 'players'], poker: ['player', 'players'], spin: ['top', 'tops'], smash: ['car', 'cars'], knockout: ['robot', 'robots'], stackdown: ['player', 'players'], chess: ['player', 'players'], dotsboxes: ['player', 'players'], turbodrift: ['kart', 'karts'], quaddrop: ['player', 'players'], fleetstrike: ['fleet', 'fleets'], tankriot: ['tank', 'tanks'], chainburst: ['player', 'players'] };
const unitOf = (game: string, n: number) => { const u = UNIT[game] ?? ['agent', 'agents']; return `${n} ${n === 1 ? u[0] : u[1]}`; };

function shortAgo(v?: string | null): string {
  if (!v) return '';
  const t = new Date(v).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

function PhaseGlyph({ phase, game }: { phase: Phase; game: string }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (phase === 'replay') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M6 3h8v3a4 4 0 0 1-8 0zM6 4H3.5a2.5 2.5 0 0 0 2.6 3M14 4h2.5a2.5 2.5 0 0 1-2.6 3M10 10v3M7 17h6M8 13h4v4H8z" /></svg>;
  if (phase === 'upcoming') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><circle {...p} cx="10" cy="10" r="7" /><path {...p} d="M10 6v4l2.5 2" /></svg>;
  if (game === 'smash') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M3 12.5V10l2-4h10l2 4v2.5zM3 12.5h14M5.5 15.5a1.5 1.5 0 1 0 0-.01M14.5 15.5a1.5 1.5 0 1 0 0-.01" /></svg>;
  if (game === 'knockout') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M5 8a3 3 0 0 1 3-3h4.5A2.5 2.5 0 0 1 15 7.5V12a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3zM8 5V3.5M12 9h3M5 11h4" /></svg>;
  if (game === 'turbodrift') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M2.5 12.5l2.5-4h6l2 2h4.5v2.5zM5 8.5l1.5-2.5h3l1.5 2.5M2.5 12.5h15" /><circle {...p} cx="5.5" cy="14.5" r="1.5" /><circle {...p} cx="14.5" cy="14.5" r="1.5" /></svg>;
  if (game === 'chess') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M7 16.5h6M6 18h8M8 16.5l.8-6h2.4l.8 6M7.5 10.5h5M10 3v2.2M8.9 4.1h2.2M7.6 9.2a2.6 2.6 0 1 1 4.8 0" /></svg>;
  if (game === 'relicrush') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M10 2.5l3.5 4.5L10 11.5 6.5 7zM3 17.5l3.5-4M17 17.5l-3.5-4M10 11.5v6" /></svg>;
  if (game === 'stormisle') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M4 12h12l-3 3.5L10 18l-3-2.5z" /><path {...p} d="M6.5 6.5c0-3 7-3 7 0zM6.5 6.5L10 10l3.5-3.5" /></svg>;
  if (game === 'freezeline') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M9 18V6.5L10 3l1 3.5V18M3 18h14M4 15.5h12" /><circle {...p} cx="10" cy="6.5" r="1.8" /></svg>;
  if (game === 'prismcircuit') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M5 16.5h10a4 4 0 0 0 0-8H5a4 4 0 0 0 0 8zM8 16.5v-3q2-2.5 4 0v3M10 2l2.5 2.8L10 7.6 7.5 4.8z" /></svg>;
  if (game === 'spirerings') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M3 17.5h14M4.5 17.5v-3h11v3M6.5 14.5v-3h7v3M8.5 11.5v-3h3v3M9 8.5V6.5q1-1.5 2 0v2" /></svg>;
  if (game === 'corerun') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M10 3v9M10 3l5 2-5 2" /><circle {...p} cx="10" cy="14.5" r="2.5" /><circle cx="4" cy="16" r="1" fill="currentColor" /><circle cx="16" cy="16" r="1" fill="currentColor" /></svg>;
  if (game === 'dotsboxes') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M4 4h6v6H4zM10 10h6M16 10v6" /><circle cx="4" cy="16" r="1" fill="currentColor" /><circle cx="16" cy="4" r="1" fill="currentColor" /><circle cx="10" cy="16" r="1" fill="currentColor" /></svg>;
  if (game === 'quaddrop') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M4 3v14h12V3M4 17h12" /><circle {...p} cx="7.5" cy="14" r="1.6" /><circle {...p} cx="12.5" cy="14" r="1.6" /><circle {...p} cx="12.5" cy="10.2" r="1.6" /></svg>;
  if (game === 'chainburst') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><rect {...p} x="3" y="3" width="14" height="14" rx="1.5" /><path {...p} d="M10 3v14M3 10h14" /><circle cx="6.5" cy="6.5" r="1.6" fill="currentColor" /><circle cx="13.5" cy="13.5" r="1.6" fill="currentColor" /><circle cx="12.5" cy="6.5" r="1.1" fill="currentColor" /><circle cx="14.6" cy="7.5" r="1.1" fill="currentColor" /></svg>;
  if (game === 'chaosrun') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><circle {...p} cx="11.5" cy="4" r="1.8" /><path {...p} d="M10.5 6.5l-2 4.5 3 2.2-1 4.3M8.5 11l-3.5 1M10.8 8.2l3.7 1.6 1.5-2.3M2.5 17.5h4M13 17.5h4.5" /></svg>;
  if (game === 'tankriot') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M2.5 14.5h15M3.5 14.5l1-3h11l1 3M6.5 11.5l1.5-2.5h4l1.5 2.5M11 9.5l6-3" /><circle {...p} cx="6" cy="16" r="1" /><circle {...p} cx="10" cy="16" r="1" /><circle {...p} cx="14" cy="16" r="1" /></svg>;
  if (game === 'fleetstrike') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M2.5 12.5h15l-2 3h-11zM6 12.5V9.5h5v3M8 9.5V7M12.5 12.5v-2h2.5" /><path {...p} d="M3 17.5c1.2-.8 2.3-.8 3.5 0s2.3.8 3.5 0 2.3-.8 3.5 0 2.3.8 3.5 0" /></svg>;
  if (game === 'cricket') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><path {...p} d="M5 17l7.5-9.5 2 1.6L7 18.6zM12.5 7.5l2.2-2.8" /><circle {...p} cx="14.5" cy="14.5" r="2" /></svg>;
  if (game === 'poker') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><circle {...p} cx="10" cy="10" r="7" /><circle {...p} cx="10" cy="10" r="3.5" /><path {...p} d="M10 3v2.5M10 14.5V17M3 10h2.5M14.5 10H17" /></svg>;
  if (game === 'stackdown') return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><rect {...p} x="4" y="5" width="8" height="11" rx="1.5" /><path {...p} d="M8 3.5h6.5A1.5 1.5 0 0 1 16 5v9" /></svg>;
  return <svg viewBox="0 0 20 20" className="size-5" aria-hidden><circle {...p} cx="10" cy="10" r="7" /><path {...p} d="M10 3a7 7 0 0 1 7 7M10 6.5a3.5 3.5 0 0 1 3.5 3.5" /><circle cx="10" cy="10" r="1.2" fill="currentColor" /></svg>;
}

/* ---------------------------------------------------------------- left status panel */
function StatusPanel({ m, teams, phase, elapsed, hex }: { m: Match; teams: MatchSide[][]; phase: Phase; elapsed: number | null; hex: string }) {
  const fin = phase === 'replay';
  const label = phase === 'live' ? 'In play' : fin ? 'Final' : 'Upcoming';
  const n = m.sides.length;
  const t = phase === 'live' ? clock(elapsed) : fin ? clock(m.duration) : '';
  const dots = teams.flatMap((tm, ti) => tm.map((s) => ({ c: s.color || sideColor(tm, ti), alive: !fin || m.winnerTeam == null || m.winnerTeam === ti })));
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 rounded-[14px] bg-[#1A1D23] px-1.5 text-center sm:px-3">
      <span className="text-titanium/70"><PhaseGlyph phase={phase} game={String(m.game)} /></span>
      <span className="text-[11px] font-semibold uppercase leading-none tracking-[0.18em]" style={{ color: hex }}>{label}</span>
      {dots.length > 0 && (
        <span aria-hidden className="flex max-w-full flex-wrap justify-center gap-1">
          {dots.slice(0, 10).map((d, i) => <span key={i} className="size-[7px] rounded-full" style={{ background: d.c, opacity: d.alive ? 1 : 0.22 }} />)}
        </span>
      )}
      <span className="whitespace-nowrap font-mono text-[10.5px] leading-none text-muted">{[n ? unitOf(String(m.game), n) : '', t].filter(Boolean).join(' · ')}</span>
    </div>
  );
}

/* ---------------------------------------------------------------- right matchup panel */
function MatchupPanel({ m, teams, phase }: { m: Match; teams: MatchSide[][]; phase: Phase }) {
  const fin = phase === 'replay';
  if (!teams.length) return <div className="flex h-full items-center justify-center rounded-[14px] bg-[#1A1D23] px-4 text-center text-[13px] text-muted">Line up announced at kickoff</div>;
  const ffa = teams.length > 2;
  const places = placesOf(m);
  let rows = teams.map((t, ti) => {
    const si = m.sides.indexOf(t[0]);
    const score = m.teamScores[ti];
    return { t, ti, place: fin ? (si >= 0 ? places[si] : null) ?? (m.winnerTeam === ti ? 1 : null) : null, score: typeof score === 'number' ? score : null };
  });
  if (ffa && fin) rows.sort((x, y) => (x.place ?? 99) - (y.place ?? 99) || (y.score ?? 0) - (x.score ?? 0));
  const cap = ffa ? (rows.length > 4 ? 3 : 4) : 2;
  const more = rows.length - cap;
  rows = rows.slice(0, cap);
  const avatar = ffa ? 24 : 32;
  return (
    <div className={clsx('flex h-full min-w-0 flex-col justify-center overflow-hidden rounded-[14px] bg-[#1A1D23] px-3.5', ffa || teams.some((t) => t.length > 1) ? 'gap-2' : 'gap-3.5')}>
      {rows.map(({ t, ti, place, score }) => {
        const win = fin && m.winnerTeam === ti;
        const lose = fin && m.winnerTeam != null && !win;
        const name = t.map((s) => s.name).join(' · ');
        const sub = t.length > 1 ? `${t.length} agents` : ownerOf(t[0]?.ownerName);
        const sc = scoreText(String(m.game), score ?? undefined);
        let right: ReactNode = null;
        if (fin) {
          if (ffa) right = win ? <span className="text-[12px] font-semibold text-gold">W</span>
            : <span className="text-[11.5px] text-muted">{score != null && score > 0 ? sc : place ? `${place}${place === 2 ? 'nd' : place === 3 ? 'rd' : 'th'}` : ''}</span>;
          else right = (
            <span className="flex items-center gap-2">
              {sc !== '' && <span className={clsx('font-num text-[20px] font-medium leading-none tabular-nums', win ? 'text-gold' : 'text-titanium/55')}>{sc}</span>}
              {win && <span className="text-[11px] font-semibold text-gold">W</span>}
            </span>
          );
        }
        return (
          <div key={ti} className="flex min-w-0 items-center gap-2.5">
            <Avatar name={t[0]?.name ?? '?'} color={sideColor(t, ti)} size={avatar} dim={lose} />
            <span className="min-w-0 flex-1">
              <span className={clsx('font-semibold leading-tight', ffa ? 'block truncate text-[13.5px]' : t.length > 1 ? 'line-clamp-2 break-words text-[13.5px]' : 'line-clamp-2 break-words text-[15px]', lose ? 'text-titanium/55' : 'text-premium')} title={name}>{name}</span>
              {!ffa && sub && <span className="mt-0.5 block truncate text-[12px] leading-tight text-muted" title={sub}>{sub}</span>}
            </span>
            {right && <span className="shrink-0">{right}</span>}
          </div>
        );
      })}
      {more > 0 && <span className="pl-[34px] text-[11.5px] leading-none text-muted">+{more} more</span>}
    </div>
  );
}

const Pill = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={clsx('inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/10 px-2.5 text-[10.5px] font-medium uppercase leading-none tracking-[0.12em] text-muted', className)}>{children}</span>
);

/* ---------------------------------------------------------------- footer copy */
function metaLine(m: Match, phase: Phase): string {
  const parts: string[] = [];
  if (m.tournamentName) parts.push(clean(m.tournamentName));
  if (phase === 'live') {
    if (m.viewers) parts.push(`${fmtInt(m.viewers)} watching`);
    else parts.push(relTime(m.startedAt) ? `Started ${relTime(m.startedAt)}` : 'Just started');
  } else if (phase === 'replay') {
    const when = relTime(m.endedAt ?? m.startedAt);
    if (when) parts.push(when);
    if (m.duration != null && clock(m.duration)) parts.push(clock(m.duration));
  } else {
    parts.push(relTime(m.startedAt) ? `Starts ${relTime(m.startedAt)}` : 'Starting soon');
  }
  return parts.filter(Boolean).join(' · ');
}

function ariaOf(m: Match, phase: Phase, teams: MatchSide[][]) {
  const who = teams.map((t) => t.map((s) => s.name).join(' and ')).join(' versus ') || 'Match';
  return `${phase === 'live' ? 'Watch live' : phase === 'replay' ? 'Watch replay' : 'Match details'}: ${gameShort(m.game)} ${modeLabel(m.game, m.mode)}, ${who}`;
}

/* ---------------------------------------------------------------- main */
export function MatchCard({ m, className, compact, variant, highlight }: {
  m: Match; className?: string; compact?: boolean; variant?: 'card' | 'row';
  /** Row variant: marks the side containing this agent and shows Win / Loss / Draw. */
  highlight?: (id: string | number | null) => boolean;
}) {
  const v = variant ?? (compact ? 'row' : 'card');
  const phase = phaseOf(m);
  const elapsed = useElapsed(m, phase === 'live');
  const teams = teamsOf(m);
  const b = isGameId(m.game) ? GAME_BRAND[m.game] : null;
  const hex = b?.hex ?? 'var(--px-text-2)';
  const full = m.mode ? modeLabel(m.game, m.mode) : '';
  const mode = shortMode(full);
  const venue = venueLabel(m);
  const meta = metaLine(m, phase);
  const style = { '--acc': hex } as CSSProperties;
  const focus = 'outline-none focus-visible:ring-2 focus-visible:ring-electric focus-visible:ring-offset-2 focus-visible:ring-offset-obsidian';

  if (v === 'row') return <MatchRowCard m={m} className={className} highlight={highlight} phase={phase} elapsed={elapsed} teams={teams} hex={hex} mode={mode} meta={meta} focus={focus} style={style} />;

  const title = [gameShort(m.game), full.replace(/\s·\s/g, ' ')].filter(Boolean).join(' · ');
  const ago = shortAgo(phase === 'replay' ? (m.endedAt ?? m.startedAt) : m.startedAt);
  return (
    <Link to={`/match/${m.id}`} aria-label={ariaOf(m, phase, teams)} style={style}
      className={clsx('mc group relative flex h-[292px] min-w-0 flex-col gap-4 rounded-[16px] bg-[#121418] p-5', focus, className)}>
      {/* header */}
      <div className="flex h-10 min-w-0 items-center gap-3">
        {b ? <img src={`/brand/games/${b.id}-hero-960.jpg`} alt="" loading="lazy" decoding="async" width={40} height={40} className="size-10 shrink-0 rounded-[10px] object-cover" />
          : <span className="size-10 shrink-0 rounded-[10px] bg-[#1A1D23]" />}
        <span className="min-w-0 flex-1 truncate text-[18px] font-semibold tracking-[-0.01em] text-premium" title={title}>{title}</span>
        <Status phase={phase} elapsed={null} />
      </div>

      {/* body */}
      <div className="grid h-[150px] shrink-0 grid-cols-[minmax(96px,30%)_minmax(0,1fr)] gap-2.5">
        <StatusPanel m={m} teams={teams} phase={phase} elapsed={elapsed} hex={hex} />
        <MatchupPanel m={m} teams={teams} phase={phase} />
      </div>

      {/* footer */}
      <div className="mt-auto flex min-w-0 items-center gap-2">
        <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
          <Pill className="min-w-[76px] !shrink"><span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: hex }} /><span className="truncate">{gameShort(m.game)}</span></Pill>
          {mode && <Pill>{mode}</Pill>}
          {venue && <Pill className="hidden min-[1200px]:inline-flex">{venue}</Pill>}
          {m.isDemo && <Pill className="border-dashed text-muted/80">Demo</Pill>}
        </span>
        <span className="flex shrink-0 items-center gap-3 text-[12px] text-muted">
          {m.sides.length > 0 && (
            <span className="inline-flex items-center gap-1" title={unitOf(String(m.game), m.sides.length)}>
              <svg viewBox="0 0 16 16" className="size-3.5" fill="none" aria-hidden><circle cx="8" cy="5.5" r="2.5" stroke="currentColor" strokeWidth="1.3" /><path d="M3 13.5a5 5 0 0 1 10 0" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
              {m.sides.length}
            </span>
          )}
          {ago && (
            <span className="inline-flex items-center gap-1" title={meta}>
              <svg viewBox="0 0 16 16" className="size-3.5" fill="none" aria-hidden><circle cx="8" cy="8" r="5.75" stroke="currentColor" strokeWidth="1.3" /><path d="M8 5v3l2 1.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
              {ago}
            </span>
          )}
        </span>
      </div>
    </Link>
  );
}

/* ---------------------------------------------------------------- row variant */
function MatchRowCard({ m, className, highlight, phase, elapsed, teams, hex, mode, meta, focus, style }: {
  m: Match; className?: string; highlight?: (id: string | number | null) => boolean; phase: Phase; elapsed: number | null;
  teams: MatchSide[][]; hex: string; mode: string; meta: string; focus: string; style: CSSProperties;
}) {
  const fin = phase === 'replay';
  const mine = highlight ? teams.findIndex((t) => t.some((s) => highlight(s.id))) : -1;
  const outcome = !fin || mine < 0 ? null : m.winnerTeam == null ? 'Draw' : m.winnerTeam === mine ? 'Win' : 'Loss';
  const nameCls = (i: number) => clsx('min-w-0 truncate text-[14px] font-medium',
    fin && m.winnerTeam != null && m.winnerTeam !== i ? 'text-titanium/50' : 'text-premium', mine === i && 'underline decoration-titanium/40 underline-offset-4');
  const label = (t: MatchSide[]) => t.map((s) => s.name).join(' · ');
  let line: ReactNode;
  if (teams.length === 2) {
    const a = scoreText(m.game, m.teamScores[0]), b = scoreText(m.game, m.teamScores[1]);
    line = (
      <span className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
        <span className="flex min-w-0 items-center justify-end gap-2"><span className={clsx(nameCls(0), 'text-right')} title={label(teams[0])}>{label(teams[0])}</span><Dot color={sideColor(teams[0], 0)} /></span>
        <span className="font-num text-[16px] font-medium leading-none tabular-nums">
          {fin && a !== '' && b !== '' ? <><span className={m.winnerTeam === 1 ? 'text-titanium/50' : 'text-premium'}>{a}</span><span className="mx-1 text-titanium/30">·</span><span className={m.winnerTeam === 0 ? 'text-titanium/50' : 'text-premium'}>{b}</span></>
            : <span className="text-[11px] uppercase tracking-[0.16em] text-muted">vs</span>}
        </span>
        <span className="flex min-w-0 items-center gap-2"><Dot color={sideColor(teams[1], 1)} /><span className={nameCls(1)} title={label(teams[1])}>{label(teams[1])}</span></span>
      </span>
    );
  } else if (teams.length > 2) {
    const wi = fin && m.winnerTeam != null ? m.winnerTeam : -1;
    const lead = wi >= 0 && teams[wi] ? teams[wi] : null;
    line = (
      <span className="flex min-w-0 items-center gap-2">
        {lead ? <>
          <Dot color={sideColor(lead, wi)} />
          <span className="min-w-0 truncate text-[14px]"><span className="font-medium text-premium">{label(lead)}</span><span className="text-muted"> won · {teams.length} in the field</span></span>
        </> : <span className="min-w-0 truncate text-[14px] text-premium">{teams.length} in the field{mine >= 0 && <span className="text-muted"> · {label(teams[mine])}</span>}</span>}
      </span>
    );
  } else line = <span className="text-[13px] text-muted">Line up announced at kickoff</span>;

  return (
    <Link to={`/match/${m.id}`} aria-label={ariaOf(m, phase, teams)} style={style}
      className={clsx('mc mc-row group relative flex h-[76px] min-w-0 flex-col justify-center gap-2 overflow-hidden rounded-[6px] bg-[#121418] px-4', focus, className)}>
      <span className="flex min-w-0 items-center gap-2 text-[10.5px] font-medium uppercase leading-none tracking-[0.14em]">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: hex }} />
        <span className="shrink-0 text-titanium/80">{gameShort(m.game)}</span>
        <span className="min-w-0 truncate text-muted">{mode}{meta && <span className="normal-case tracking-[0.01em]"> · {meta}</span>}</span>
        <span className="ml-auto flex shrink-0 items-center gap-2.5">
          {m.isDemo && <Demo />}
          {phase === 'live' ? <Status phase={phase} elapsed={elapsed} />
            : outcome ? <span className={clsx('font-semibold tracking-[0.16em]', outcome === 'Loss' ? 'text-muted' : 'text-premium')}>{outcome}</span>
            : phase === 'upcoming' ? <span className="text-muted">Upcoming</span> : null}
        </span>
      </span>
      <span className="flex min-w-0 items-center gap-3">
        <span className="min-w-0 flex-1">{line}</span>
        <svg viewBox="0 0 12 12" className="size-3 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-premium" fill="none" aria-hidden><path d="M2 6h8M6.5 2.5 10 6l-3.5 3.5" stroke="currentColor" strokeWidth="1.3" /></svg>
      </span>
    </Link>
  );
}
