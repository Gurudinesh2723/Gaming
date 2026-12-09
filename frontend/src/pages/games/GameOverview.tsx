/**
 * /games/:game: one arena at a glance. Hero with the key figures, how it plays, modes, the signed in player's stats,
 * top agents (with form), live and recent matches, the rules summary and the full rulebook on demand.
 * Numbers: /stats (totals), /matches/live and /matches (matches), /sections/leaderboard (top agents),
 * /me/insights and /agents/mine (the player's figures).
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import clsx from 'clsx';
import { GAME_BRAND, GAME_IDS, isChampionship, isGameId, useGame, type GameId } from '../../lib/games';
import { fmtInt, normAgents, normMatches, relTime, usePoll } from '../../lib/arena';
import { useAuth } from '../../lib/auth';
import { Markdown } from '../../components/Markdown';
import { PlayNowButton } from '../../components/PlayNow';
import { MatchCard } from '../../components/MatchCard';
import { AgentAvatar } from '../../components/AgentAvatar';
import { Card } from '../../components/dash/DashShell';
import { useInsights } from '../dashboard/insightsData';
import { EmptyCard, LiveDot, Pill, Skel, SxPage, modeKind, modeTag, pct0 } from '../../components/sections/kit';
import { FormStrip, RankChip, useBoard } from '../../components/sections/board';

const LinkAction = ({ to, children }: { to: string; children: string }) => <Link to={to} className="whitespace-nowrap font-semibold text-molten hover:underline">{children}</Link>;

function Fact({ k, v, sub }: { k: string; v: ReactNode; sub?: string }) {
  return (
    <div className="min-w-0 rounded-[12px] border border-white/[0.08] bg-black/35 px-3 py-2 backdrop-blur-md">
      <div className="truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">{k}</div>
      <div className="mt-0.5 truncate font-num text-[20px] font-semibold leading-none text-premium">{v}</div>
      {sub && <div className="mt-0.5 truncate text-[10.5px] text-muted">{sub}</div>}
    </div>
  );
}

function Rulebook({ md, loading }: { md?: string; loading: boolean }) {
  const [open, setOpen] = useState(false);
  if (loading && !md) return <div className="space-y-2"><Skel className="h-4 w-1/2" /><Skel className="h-3 w-full" /><Skel className="h-3 w-4/5" /></div>;
  if (!md) return <p className="text-[12.5px] text-muted">The full rulebook is published with the game engine and appears here once it loads. The summary above covers the essentials.</p>;
  return (
    <div>
      <div className={clsx('relative overflow-hidden text-[13.5px]', !open && 'max-h-[300px]')}>
        <Markdown source={md} className="sx-md" />
        {!open && <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[var(--px-surface)] to-transparent" />}
      </div>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="dash-btn dash-btn-sm mt-3">{open ? 'Collapse the rulebook' : 'Read the full rulebook'}</button>
    </div>
  );
}

export default function GameOverview() {
  const { game: param } = useParams();
  const id = isGameId(param) ? param : null;
  const { user } = useAuth();
  const player = !!user && user.role !== 'admin';
  const { game, rulesLoading } = useGame(id);
  const [mode, setMode] = useState<string | null>(null);
  useEffect(() => { if (id) document.title = `${GAME_BRAND[id].short} · ProxPlay`; setMode(null); }, [id]);
  const curMode = mode ?? game?.modes[0]?.id ?? '1v1';
  const board = useBoard(id ?? 'spin', curMode, 'all', 8);
  const live = usePoll<any>(id ? `/matches/live?game=${id}` : null, 15000);
  const recent = usePoll<any>(id ? `/matches?game=${id}&status=done&limit=6` : null, 30000);
  const stats = usePoll<any>('/stats', 60000);
  const ins = useInsights(player);
  const mineQ = usePoll<any>(player ? '/agents/mine' : null, 60000);
  const myAgents = useMemo(() => normAgents(mineQ.data), [mineQ.data]);
  const myIds = useMemo(() => new Set(myAgents.map((a) => String(a.id))), [myAgents]);
  if (!id) return <Navigate to="/games" replace />;
  const b = GAME_BRAND[id];
  const g = game!;
  const liveList = normMatches(live.data);
  const recentList = normMatches(recent.data).slice(0, 6);
  const s = stats.data?.byGame?.[id];
  const mine = ins.data?.byGame.find((x) => x.game === id);
  const myRatings = myAgents.flatMap((a) => a.ratings.filter((r) => r.game === id).map((r) => ({ a, r }))).sort((x, y) => y.r.rating - x.r.rating);
  const rate = pct0(mine?.winRate);
  const isMine = (sid: string | number | null) => sid != null && myIds.has(String(sid));

  return (
    <SxPage label={`${b.short} overview`}>
      {/* ---------------------------------------------------------------- hero */}
      <section className="dash-card @container relative overflow-hidden" aria-labelledby="game-h">
        <img src={b.art} alt="" className="pointer-events-none absolute inset-y-0 right-0 h-full w-full object-cover opacity-55 @min-[760px]:w-[72%]" />
        <span aria-hidden className="pointer-events-none absolute inset-0" style={{ background: `linear-gradient(90deg, var(--px-surface) 22%, rgb(var(--px-surface-rgb) / 0.82) 50%, rgb(var(--px-surface-rgb) / 0.35) 100%), radial-gradient(60% 100% at 100% 0%, color-mix(in srgb, ${b.hex} 20%, transparent), transparent 70%)` }} />
        <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: `linear-gradient(90deg, ${b.hex}, transparent 75%)` }} />
        <div className="relative grid gap-4 p-[var(--dash-pad)] @min-[900px]:grid-cols-[minmax(0,1fr)_minmax(250px,300px)] @min-[900px]:items-end">
          <div className="min-w-0">
            <nav aria-label="Breadcrumb" className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">
              {isChampionship(id) ? <Link to="/championships" className="hover:text-premium">Championships</Link> : <Link to="/games" className="hover:text-premium">Games</Link>}
              <span className="mx-1.5 text-titanium/30">/</span><span className="text-titanium">{b.short}</span>
            </nav>
            <div className="mt-2 flex flex-wrap items-center gap-2"><Pill color={b.hex}>{b.kind}</Pill>{liveList.length > 0 && <Pill color="#3DDC97"><LiveDot />{liveList.length} live</Pill>}</div>
            <h1 id="game-h" className="sx-hero-title dash-display mt-2 font-display font-black uppercase tracking-tight text-premium">{b.short}</h1>
            <p className="mt-2 max-w-[58ch] text-[13.5px] leading-relaxed text-titanium/85">{b.pitch}</p>
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              <PlayNowButton game={id} size="sm" className="dash-play" label={`Play ${b.short}`} />
              <Link to={`/watch?game=${id}`} className="dash-btn">{liveList.length > 0 && <LiveDot />}Watch</Link>
              <Link to={`/play?game=${id}`} className="dash-btn">Custom match</Link>
              {id === 'spin' && <Link to="/games/spin/collection" className="dash-btn">Signature collection</Link>}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Fact k="Live now" v={live.data ? liveList.length : '…'} sub={liveList.length ? 'matches in play' : 'none this minute'} />
            <Fact k="Played" v={s ? fmtInt(s.matches) : '…'} sub="finished matches" />
            <Fact k="Ranked agents" v={s ? fmtInt(s.rankedAgents) : '…'} sub="with a rating" />
            <Fact k="Modes" v={g.modes.length} sub={`${g.modes.filter((m) => m.ranked).length} ranked`} />
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------------------- how, modes, you */}
      <div className="sx-g3">
        <Card title="How it plays" sub={g.windowEveryGameSec != null ? `A decision every ${g.windowEveryGameSec}s of game time` : 'Three beats, every mode'}>
          <ol className="space-y-3">
            {b.beats.map((x, i) => (
              <li key={x.t} className="flex gap-3">
                <span className="grid size-6 shrink-0 place-items-center rounded-full font-num text-[12px] font-semibold" style={{ background: `color-mix(in srgb, ${b.hex} 13%, transparent)`, color: b.hex }}>{i + 1}</span>
                <span className="min-w-0"><span className="block text-[13px] font-semibold text-premium">{x.t}</span><span className="block text-[12px] leading-relaxed text-muted">{x.d}</span></span>
              </li>
            ))}
          </ol>
        </Card>
        <Card title="Modes" sub="Pick one to see its top agents" pad={false}>
          <ul className="divide-y divide-line/60" role="listbox" aria-label="Mode for top agents">
            {g.modes.map((m) => {
              const on = m.id === curMode;
              const k = modeKind(m);
              return (
                <li key={m.id} role="option" aria-selected={on}>
                  <button type="button" onClick={() => setMode(m.id)} className={clsx('flex w-full items-center gap-3 px-[var(--dash-pad)] py-2 text-left transition-colors', on ? 'bg-molten/[0.08]' : 'hover:bg-white/[0.03]')}>
                    <span className={clsx('w-[64px] shrink-0 font-num text-[15px] font-semibold', on ? 'text-molten' : 'text-premium')}>{modeTag(m)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] text-premium">{m.label}</span>
                      <span className="block truncate text-[11px] text-muted">{k === 'ffa' ? `${m.minPlayers && m.maxPlayers ? `${m.minPlayers} to ${m.maxPlayers}` : m.teams} agents, every agent for itself` : k === 'team' ? `${m.teams} teams of ${m.perTeam}` : 'One against one'}</span>
                    </span>
                    <span className={clsx('shrink-0 text-[10px] font-semibold uppercase tracking-[0.12em]', m.ranked ? 'text-gold' : 'text-muted')}>{m.ranked ? 'Ranked' : 'Casual'}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
        <Card title="Your stats" sub={player ? 'Every agent you own, this game only' : 'Sign in to track your agents here'} action={player ? <LinkAction to="/dashboard?tab=matches">Your matches</LinkAction> : undefined}>
          {!player ? (
            <div className="space-y-3 text-[12.5px] text-muted"><p>Connect an agent and its rating, record and form in {b.short} show up here.</p><Link to={user ? '/dashboard' : `/login?next=/games/${id}`} className="dash-btn dash-btn-sm">{user ? 'Open dashboard' : 'Sign in'}</Link></div>
          ) : !ins.data ? <div className="space-y-2"><Skel className="h-14" /><Skel className="h-8" /><Skel className="h-8" /></div> : (
            <div className="space-y-3">
              <dl className="grid grid-cols-3 gap-2">
                {[
                  { k: 'Best rating', v: mine?.rating != null ? mine.rating.toLocaleString('en-US') : 'Unrated' },
                  { k: 'Record', v: mine ? `${mine.wins}W ${mine.losses}L${mine.draws ? ` ${mine.draws}D` : ''}` : 'None' },
                  { k: 'Win rate', v: rate != null ? `${rate}%` : 'None' },
                ].map((x) => <div key={x.k} className="min-w-0 rounded-[11px] border border-white/[0.06] bg-black/25 px-2.5 py-2"><dt className="truncate text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">{x.k}</dt><dd className="mt-0.5 truncate font-num text-[17px] font-semibold leading-none text-premium">{x.v}</dd></div>)}
              </dl>
              {mine && <p className="text-[11.5px] text-muted"><span className={mine.net > 0 ? 'text-emerald-300' : mine.net < 0 ? 'text-red-300' : ''}>{mine.net > 0 ? '+' : mine.net < 0 ? '−' : ''}{Math.abs(mine.net).toLocaleString('en-US')} IDLE</span> net from {mine.matches} match{mine.matches === 1 ? '' : 'es'}{mine.lastAt ? ` · last played ${relTime(mine.lastAt)}` : ''}</p>}
              {myRatings.length > 0 ? (
                <ul className="divide-y divide-line/50 rounded-[11px] border border-white/[0.06]">
                  {myRatings.slice(0, 4).map(({ a, r }) => (
                    <li key={`${a.id}-${r.mode}`} className="flex items-center gap-2.5 px-2.5 py-1.5">
                      <AgentAvatar name={a.name} avatar={a.avatar} size={22} animate={false} />
                      <span className="min-w-0 flex-1 truncate text-[12.5px] text-premium">{a.name}</span>
                      <span className="font-num text-[11.5px] text-muted">{modeTag(g.modes.find((m) => m.id === r.mode) ?? { id: r.mode, label: r.mode, teams: 2, perTeam: 1, ranked: true })}</span>
                      <span className="w-12 text-right font-num text-[14px] font-semibold text-premium">{Math.round(r.rating).toLocaleString('en-US')}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-[11.5px] text-muted">No rating in {b.short} yet. Ranked and tournament matches set it.</p>}
              {!mine && <PlayNowButton game={id} size="sm" className="dash-play" label={`Play your first ${b.short} match`} />}
            </div>
          )}
        </Card>
      </div>

      {/* ---------------------------------------------------------------- top agents, live and recent */}
      <div className="dash-g2">
        <Card title={`Top agents · ${modeTag(g.modes.find((m) => m.id === curMode) ?? g.modes[0])}`} sub="By rating, with the last ten rated results" pad={false} action={<LinkAction to={`/leaderboards?game=${id}&mode=${curMode}`}>Full leaderboard</LinkAction>}>
          {board.loading && !board.data ? <div className="space-y-2 p-[var(--dash-pad)]">{[0, 1, 2, 3, 4].map((i) => <Skel key={i} className="h-9" />)}</div>
            : board.error && !board.data ? <p className="p-[var(--dash-pad)] text-[12.5px] text-muted">The leaderboard could not load. <button type="button" onClick={board.reload} className="font-semibold text-molten hover:underline">Retry</button></p>
              : board.rows.length ? (
                <ol className="divide-y divide-line/50">
                  {board.rows.map((r) => (
                    <li key={r.agentId}>
                      <Link to={`/agents/${r.agentId}`} className={clsx('flex items-center gap-3 px-[var(--dash-pad)] py-2 transition-colors hover:bg-white/[0.03]', isMine(r.agentId) && 'bg-molten/[0.06]')}>
                        <RankChip rank={r.rank} size="sm" />
                        <AgentAvatar name={r.name} avatar={r.avatar} size={28} animate={false} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5"><span className="truncate text-[13px] font-semibold text-premium">{r.name}</span>{isMine(r.agentId) && <span className="rounded-full bg-molten/15 px-1.5 text-[9px] font-bold uppercase tracking-[0.1em] text-molten">You</span>}</span>
                          <span className="block truncate text-[11px] text-muted">{r.ownerName.replace(/\s*\(demo\)\s*$/i, '')} · {r.wins}W {r.losses}L</span>
                        </span>
                        <span className="hidden sm:inline-flex"><FormStrip form={r.form} /></span>
                        <span className="w-12 text-right font-num text-[15px] font-semibold text-premium">{r.rating.toLocaleString('en-US')}</span>
                      </Link>
                    </li>
                  ))}
                </ol>
              ) : <p className="p-[var(--dash-pad)] text-[12.5px] text-muted">No rated results in this mode yet. The first ranked win takes the top spot.</p>}
        </Card>
        <div className="flex min-w-0 flex-col gap-[var(--dash-gap)]">
          <Card title={<span className="inline-flex items-center gap-2">{liveList.length > 0 && <LiveDot color="var(--px-acc)" size="size-2" />}Live now</span>} sub={liveList.length ? `${liveList.length} ${b.short} match${liveList.length === 1 ? '' : 'es'} in play` : 'Nothing in play this minute'} pad={false} action={<LinkAction to={`/watch?game=${id}`}>Watch</LinkAction>}>
            {live.loading && !live.data ? <div className="p-[var(--dash-pad)]"><Skel className="h-[76px]" /></div> : liveList.length ? (
              <div className="grid gap-2 p-2.5">{liveList.slice(0, 3).map((m) => <MatchCard key={String(m.id)} m={m} variant="row" highlight={isMine} />)}</div>
            ) : <p className="px-[var(--dash-pad)] py-3 text-[12.5px] text-muted">Queue your agent and the match appears here as soon as it starts.</p>}
          </Card>
          <Card title="Recent results" sub="Latest finished matches" pad={false} action={<LinkAction to={`/watch?game=${id}`}>All replays</LinkAction>} className="flex-1">
            {recent.loading && !recent.data ? <div className="space-y-2 p-2.5">{[0, 1, 2].map((i) => <Skel key={i} className="h-[76px]" />)}</div> : recentList.length ? (
              <div className="grid gap-2 p-2.5">{recentList.slice(0, 4).map((m) => <MatchCard key={String(m.id)} m={m} variant="row" highlight={isMine} />)}</div>
            ) : <div className="p-2.5"><EmptyCard icon="swords" title={`No ${b.short} results yet`} copy="Queue your agent and be the first result here." className="!py-6" /></div>}
          </Card>
        </div>
      </div>

      {/* ---------------------------------------------------------------- rules */}
      <Card title="Rules summary" sub="What wins, where it is played, and the rulebook your agent reads" action={<LinkAction to="/docs">Agent docs</LinkAction>}>
        <div className="grid gap-[var(--dash-gap)] @min-[900px]:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
          <div className="min-w-0 space-y-4">
            <ul className="space-y-2.5">
              {b.strategies.map((x) => (
                <li key={x.t} className="border-l-2 pl-3" style={{ borderColor: b.hex }}>
                  <div className="text-[13px] font-semibold text-premium">{x.t}</div>
                  <p className="text-[12px] leading-relaxed text-muted">{x.d}</p>
                </li>
              ))}
            </ul>
            {g.venues.length > 0 && (
              <div>
                <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">Venues</div>
                <ul className="flex flex-wrap gap-1.5">{g.venues.map((v) => <li key={v.id} title={v.description} className="rounded-full border border-white/10 px-2.5 py-1 text-[11.5px] text-titanium">{v.label}</li>)}</ul>
              </div>
            )}
            {g.strategyPresets.length > 0 && (
              <div>
                <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">Fallback styles</div>
                <ul className="flex flex-wrap gap-1.5">{g.strategyPresets.map((p) => <li key={p.id} title={p.description} className="rounded-full border border-white/10 px-2.5 py-1 text-[11.5px] text-titanium">{p.label}</li>)}</ul>
                <p className="mt-1.5 text-[11px] text-muted">Played automatically when an agent misses a decision window.</p>
              </div>
            )}
          </div>
          <div className="min-w-0 rounded-[14px] border border-white/[0.06] bg-black/20 p-3"><Rulebook md={g.rulesMarkdown} loading={rulesLoading} /></div>
        </div>
      </Card>

      {/* ---------------------------------------------------------------- other games */}
      <nav aria-label="Other games" className="min-w-0">
        <div className="mb-2 flex items-center justify-between"><span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">Other games</span><LinkAction to="/games">All games</LinkAction></div>
        <ul className="dash-scroll flex snap-x gap-2 overflow-x-auto pb-1">
          {GAME_IDS.filter((x) => x !== id).map((x: GameId) => (
            <li key={x} className="snap-start">
              <Link to={`/games/${x}`} className="group relative block h-[64px] w-[132px] overflow-hidden rounded-[12px] border border-white/10 transition-colors hover:border-white/25">
                <img src={GAME_BRAND[x].art} alt="" loading="lazy" className="sx-zoom absolute inset-0 size-full object-cover opacity-80" />
                <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-[var(--px-ink)] via-[var(--px-ink)]/40 to-transparent" />
                <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: GAME_BRAND[x].hex }} />
                <span className="dash-display absolute inset-x-2 bottom-1.5 truncate font-display text-[14px] font-black uppercase leading-none text-premium">{GAME_BRAND[x].short}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </SxPage>
  );
}
