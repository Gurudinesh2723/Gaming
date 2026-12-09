/**
 * /match/:id — unified live / replay page for every ProxPlay game.
 * Loads the match summary (→ game), then either follows the live SSE broadcast (init / frame / window / end) or
 * plays the stored GameReplay. All results come from the server; the client never decides anything.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import ThemeSwitch from '../../components/ThemeSwitch';
import { Link, useParams } from 'react-router-dom';
import type { GameEvent, GameId, GameReplay } from '@vortrix/sim';
import { api, sse } from '../../lib/api';
import { MatchView } from '../../games/MatchView';
import { rendererFor } from '../../games/registry';
import { GameLiveFeed, GameReplayPlayer, type GameParticipant, type GameResult, type GameSource } from '../../games/common/source';
import { PlayNowOverlay } from '../../components/PlayNow';
import { GameToasts } from '../../components/Notify';
import { WinRewardHost } from '../../components/WinReward';
import { useAuth } from '../../lib/auth';
import { useMyAgents } from '../../lib/myAgents';
import { useNotificationPolling } from '../../lib/notifications';
import { GAME_BRAND, isChampionship, isGameId, modeLabel } from '../../lib/games';
import { usePoll } from '../../lib/arena';

/** Greetings keep arriving while you watch (Layout isn't mounted on this full bleed route). */
function MatchChrome() {
  const { user } = useAuth();
  useMyAgents(!!user);
  useNotificationPolling(!!user);
  return <><PlayNowOverlay /><GameToasts /><WinRewardHost /></>;
}

interface Summary {
  id: string | number;
  game?: GameId;
  status?: string;
  live?: boolean;
  modeId?: string; mode?: string;
  venue?: string;
  kind?: string;
  tournamentId?: number | null;
  startedAt?: string | null; endedAt?: string | null;
  result?: { duration?: number } | null;
  teams?: { name: string; agents: { name: string }[] }[];
  participants?: GameParticipant[];
}

const KIND: Record<string, string> = { ranked: 'Ranked', casual: 'Casual', tournament: 'Tournament', challenge: 'Challenge', broadcast: 'Showcase' };
const pad2 = (n: number) => String(n).padStart(2, '0');
const mmss = (s: number | null | undefined) => {
  if (s == null || !Number.isFinite(s) || s < 0) return '';
  const x = Math.floor(s), h = Math.floor(x / 3600), m = Math.floor((x % 3600) / 60), r = x % 60;
  return h ? `${h}:${pad2(m)}:${pad2(r)}` : `${m}:${pad2(r)}`;
};
const modeTag = (game: string, mode: string) => {
  const l = modeLabel(game, mode);
  const nvn = /\b(\d+v\d+)\b/i.exec(l);
  return nvn ? nvn[1] : /^ffa(\d+)$/.test(mode) ? `FFA ${mode.slice(3)}` : l.replace(/^Free for all/i, 'FFA');
};

/**
 * Slim broadcast bar above the stage: back to Live matches, game and mode, who is playing, the live clock and the
 * number of spectators (from the live list). The stage below keeps its own HUD.
 */
function MatchHeader({ summary, game, mode, tournamentLink }: { summary: Summary | null; game: GameId | null; mode: 'loading' | 'live' | 'replay'; tournamentLink: string | null }) {
  const live = mode === 'live';
  const lq = usePoll<any[]>(live && game ? `/matches/live?game=${game}` : null, 10000);
  const viewers = live ? (Array.isArray(lq.data) ? lq.data.find((x) => String(x.id) === String(summary?.id))?.viewers ?? null : null) : null;
  const [, tick] = useState(0);
  useEffect(() => { if (!live) return; const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, [live]);
  const b = isGameId(game) ? GAME_BRAND[game] : null;
  // the game clock (what the stage shows), advanced locally between polls of the live list
  const entry = live && Array.isArray(lq.data) ? lq.data.find((x) => String(x.id) === String(summary?.id)) : null;
  const base = useMemo(() => (entry && Number.isFinite(Number(entry.elapsed)) ? { sec: Number(entry.elapsed), at: Date.now() } : null), [entry?.elapsed]); // eslint-disable-line react-hooks/exhaustive-deps
  const clockText = live ? (base ? mmss(base.sec + (Date.now() - base.at) / 1000) : '') : mmss(summary?.result?.duration ?? null);
  const teams = summary?.teams ?? [];
  const who = teams.length === 2 ? `${teams[0].name} vs ${teams[1].name}` : teams.length ? `${teams.length} in the field: ${teams.slice(0, 4).map((x) => x.name).join(', ')}${teams.length > 4 ? ` +${teams.length - 4}` : ''}` : '';
  const sub = [summary?.mode || summary?.modeId ? modeTag(game ?? '', String(summary?.mode ?? summary?.modeId)) : '', summary?.kind ? KIND[summary.kind] ?? summary.kind : ''].filter(Boolean).join(' · ');
  const chip = (children: ReactNode, cls = '') => <span className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-[rgb(var(--px-text-2-rgb)_/_0.14)] px-2.5 text-[11px] font-semibold uppercase tracking-[0.14em] ${cls}`}>{children}</span>;
  return (
    <header className="fixed inset-x-0 top-0 z-30 flex h-12 items-center gap-3 border-b border-[rgb(var(--px-text-2-rgb)_/_0.12)] bg-[var(--px-ink)]/95 px-3 backdrop-blur sm:px-4" aria-label="Match">
      <Link to="/watch" className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[9px] border border-[rgb(var(--px-text-2-rgb)_/_0.16)] px-2.5 text-[12px] font-semibold text-[var(--px-text-2)] outline-none transition-colors hover:border-[rgb(var(--px-text-2-rgb)_/_0.34)] hover:text-white focus-visible:ring-2 focus-visible:ring-[var(--px-acc-2)]">
        <svg viewBox="0 0 12 12" className="size-3" aria-hidden><path d="M7.5 2.5L4 6l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <span className="hidden min-[420px]:inline">Live matches</span><span className="min-[420px]:hidden">Back</span>
      </Link>
      <span aria-hidden className="hidden h-6 w-px bg-[rgb(var(--px-text-2-rgb)_/_0.14)] sm:block" />
      <span className="flex min-w-0 flex-1 items-center gap-2.5">
        {b ? <img src={b.art} alt="" className="size-7 shrink-0 rounded-[7px] object-cover ring-1 ring-white/10" /> : <span className="size-7 shrink-0 rounded-[7px] bg-white/5" />}
        <span className="min-w-0">
          <span className="block truncate text-[13.5px] font-semibold leading-tight text-[var(--px-text)]">{b?.short ?? 'Match'}{sub && <span className="font-normal text-[var(--px-muted)]"> · {sub}</span>}</span>
          {who && <span className="hidden truncate text-[11.5px] leading-tight text-[var(--px-muted)] sm:block" title={who}>{who}</span>}
        </span>
      </span>
      {tournamentLink && <Link to={tournamentLink} className="hidden h-8 shrink-0 items-center rounded-[9px] px-2.5 text-[12px] font-semibold text-[var(--px-text-2)] hover:text-white md:inline-flex">Standings</Link>}
      {mode !== 'loading' && (live
        ? chip(<><span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-[#3DDC97] opacity-60 motion-reduce:hidden" /><span className="relative inline-flex size-1.5 rounded-full bg-[#3DDC97]" /></span>Live{clockText && <span className="font-num text-[12.5px] tracking-normal text-[var(--px-text)]">{clockText}</span>}</>, 'text-[#3DDC97]')
        : chip(<>Replay{clockText && <span className="font-num text-[12.5px] tracking-normal text-[var(--px-text)]">{clockText}</span>}</>, 'text-[var(--px-text-2)]'))}
      {viewers != null && <span className="hidden shrink-0 items-center gap-1.5 font-num text-[12.5px] text-[var(--px-text-2)] sm:inline-flex" title="Spectators watching now"><svg viewBox="0 0 16 16" className="size-3.5" aria-hidden><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" fill="none" stroke="currentColor" strokeWidth="1.3" /><circle cx="8" cy="8" r="2" fill="currentColor" /></svg>{viewers}<span className="sr-only"> watching</span></span>}
      <ThemeSwitch compact />
    </header>
  );
}

/** Below the header: a containing block for the stage, so its full screen layers start under the bar. */
function Below({ children }: { children: ReactNode }) {
  return <div className="fixed inset-x-0 bottom-0 top-12 overflow-hidden" style={{ transform: 'translateZ(0)' }}>{children}</div>;
}

const isGame = (g: unknown): g is GameId => g === 'chaosrun' || g === 'spin' || g === 'smash' || g === 'knockout' || g === 'stackdown' || g === 'turbodrift' || g === 'chess' || g === 'dotsboxes' || g === 'quaddrop' || g === 'fleetstrike' || g === 'tankriot' || g === 'chainburst' || g === 'cricket' || g === 'poker' || g === 'corerun' || g === 'survivalcrown' || g === 'chaosgames' || g === 'escapeprotocol' || g === 'kartriot' || g === 'spirerings' || g === 'prismcircuit' || g === 'relicrush' || g === 'freezeline' || g === 'stormisle';

/** Accepts the few shapes a live `init` payload may take. */
function liveFeedFromInit(d: Record<string, unknown>, fallbackGame: GameId, summary: Summary | null): GameLiveFeed | null {
  const rep = (d.replay ?? d.header ?? {}) as Record<string, unknown>;
  const game = (isGame(d.game) ? d.game : isGame(rep.game) ? rep.game : fallbackGame) as GameId;
  const participants = (d.participants ?? rep.participants ?? summary?.participants ?? d.agents) as GameParticipant[] | undefined;
  if (!Array.isArray(participants) || !participants.length) return null;
  const extra: Record<string, unknown> = { ...(rep.extra as object ?? {}), ...(d.extra as object ?? {}) };
  for (const k of ['arena', 'cars', 'scorecards', 'agents', 'config', 'seats']) if (d[k] !== undefined) extra[k] = d[k];
  const feed = new GameLiveFeed({
    game, participants,
    modeId: String(d.modeId ?? d.mode ?? rep.modeId ?? summary?.modeId ?? summary?.mode ?? ''),
    venue: (d.venue ?? rep.venue ?? summary?.venue) as string | undefined,
    hz: Number(d.hz ?? rep.hz ?? 30), extra,
  }, rendererFor(game).lerp);
  // optional backlog
  const frames = d.frames as unknown;
  if (Array.isArray(frames)) {
    const hz = Number(d.hz ?? 30);
    frames.forEach((f: unknown, i: number) => {
      if (Array.isArray(f)) feed.push(Number(d.t0 ?? 0) + i / hz, f as number[]);
      else if (f && typeof f === 'object') { const o = f as { t: number; frame: number[]; events?: GameEvent[] }; feed.push(o.t, o.frame, o.events ?? []); }
    });
  }
  return feed;
}

function remainingMs(d: Record<string, unknown>): number | null {
  for (const k of ['remainingMs', 'deadlineMs', 'deadline_ms_remaining', 'msRemaining']) if (typeof d[k] === 'number') return d[k] as number;
  if (typeof d.deadline === 'number') return Math.max(0, (d.deadline as number) - Date.now());
  if (typeof d.deadline === 'string') { const t = Date.parse(d.deadline); if (!Number.isNaN(t)) return Math.max(0, t - Date.now()); }
  if (typeof d.seconds === 'number') return (d.seconds as number) * 1000;
  return null;
}


export default function MatchPage() {
  const { id = '' } = useParams();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'loading' | 'live' | 'replay'>('loading');
  const [source, setSource] = useState<GameSource | null>(null);
  // unknown until the server says which game this match is: never show (or mount) another game's renderer meanwhile
  const [game, setGame] = useState<GameId | null>(null);
  const [reload, setReload] = useState(0);

  // 1) summary → game + live?
  useEffect(() => {
    let c = false;
    setSummary(null); setError(null); setSource(null); setMode('loading'); setGame(null);
    api<Summary>(`/matches/${id}`)
      .then((s) => {
        if (c) return;
        setSummary(s);
        setGame(isGame(s?.game) ? s.game : null);
        setMode(s?.live || s?.status === 'live' || s?.status === 'running' ? 'live' : 'replay');
      })
      .catch((e) => { if (!c) setError(e?.message ?? 'Match not found'); });
    return () => { c = true; };
  }, [id, reload]);

  // 2a) replay
  useEffect(() => {
    if (mode !== 'replay') return;
    let c = false;
    api<GameReplay>(`/matches/${id}/replay`, { timeoutMs: 45000 })
      .then((r) => {
        if (c) return;
        const g = isGame(r?.game) ? r.game : game ?? 'spin';
        setGame(g);
        setSource(new GameReplayPlayer(r, rendererFor(g).lerp));
      })
      .catch((e) => { if (!c) setError(e?.message ?? 'Replay unavailable'); });
    return () => { c = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, id]);

  // 2b) live SSE
  useEffect(() => {
    if (mode !== 'live') return;
    let feed: GameLiveFeed | null = null;
    let gotInit = false;
    const off = sse(`/matches/${id}/live`, {
      init: (d: Record<string, unknown>) => {
        const f = liveFeedFromInit(d ?? {}, game ?? 'spin', summary);
        if (!f) return;
        gotInit = true; feed = f;
        setGame(f.game); setSource(f);
      },
      frame: (d: { t: number; frame: number[]; events?: GameEvent[] }) => feed?.push(d.t, d.frame, d.events ?? []),
      window: (d: Record<string, unknown>) => {
        if (!feed) return;
        if (d.open === false || d.closed === true || d.state === 'closed') feed.closeWindow();
        else feed.openWindow(Number(d.index ?? 0), remainingMs(d), typeof d.t === 'number' ? (d.t as number) : undefined);
      },
      end: (d: { result?: GameResult }) => { if (feed && d?.result) feed.end(d.result); },
    });
    // no broadcast (already finished / not started) → replay
    const to = setTimeout(() => { if (!gotInit) setMode('replay'); }, 7000);
    return () => { off(); clearTimeout(to); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, id]);

  const tid = summary?.tournamentId ?? null;
  const standings = tid != null && game ? (isChampionship(game) ? `/championships?view=${game}&event=${tid}` : `/tournaments/${tid}`) : null;
  const back = useMemo(() => (game ? (isChampionship(game) ? `/championships?view=${game}${tid != null ? `&event=${tid}` : ''}` : `/games/${game}`) : '/watch'), [game, tid]);
  useEffect(() => {
    const b = isGameId(game) ? GAME_BRAND[game].short : 'Match';
    document.title = `${mode === 'live' ? 'Live' : 'Replay'} · ${b} · ProxPlay`;
  }, [game, mode]);
  const header = <MatchHeader summary={summary} game={game} mode={error ? 'loading' : mode} tournamentLink={standings} />;

  if (error) {
    return (
      <>
        {header}
        <Below>
          <div className="absolute inset-0 grid place-items-center bg-[var(--px-ink)] p-6 text-center">
            <div>
              <div className="eyebrow !text-[var(--px-acc)]">Match unavailable</div>
              <div className="mt-2 font-display text-4xl font-black">{error}</div>
              <div className="mt-6 flex justify-center gap-3">
                <button type="button" onClick={() => setReload((r) => r + 1)} className="h-11 rounded-[11px] border border-[rgb(var(--px-text-2-rgb)_/_0.16)] px-4 text-[12.5px] font-semibold text-[var(--px-text-2)] hover:text-white">Try again</button>
                <Link to="/watch" className="inline-flex h-11 items-center rounded-[11px] bg-[var(--px-acc)] px-4 text-[12.5px] font-bold text-[var(--px-ink)]">Live matches</Link>
              </div>
            </div>
          </div>
        </Below>
      </>
    );
  }
  if (!source || !game) {
    const R = game ? rendererFor(game) : null;
    return (
      <>
        {header}
        <Below>
          <div className="absolute inset-0 grid place-items-center bg-[var(--px-ink)]" data-game={game ?? ''}>
            {R && <img src={R.poster.replace('.jpg', '-960.jpg')} alt="" className="absolute inset-0 size-full object-cover opacity-25" />}
            <div className="relative text-center" role="status">
              {R && <div className="font-display text-3xl font-black text-[var(--px-text)]">{R.label}</div>}
              <div className="eyebrow mt-2">{mode === 'live' ? 'Connecting to broadcast' : 'Loading match'}</div>
              <div className="mx-auto mt-3 h-[2px] w-40 overflow-hidden bg-[var(--px-surface-2)]"><div className="h-full w-1/3 animate-pulse bg-[var(--px-acc-2)]" /></div>
            </div>
          </div>
        </Below>
      </>
    );
  }
  return (
    <>
      <div data-match-game={game} data-match-id={id} hidden />
      {header}
      <Below>
        <MatchView key={`${game}-${mode}-${id}`} game={game} source={source} backTo={back} matchId={id} onWatchReplay={mode === 'live' ? () => setMode('replay') : undefined} />
      </Below>
      <MatchChrome />
    </>
  );
}
