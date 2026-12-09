/** /agents/:id — public profile: games, ratings, recent matches, Challenge button. */
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { GAME_BRAND, GAME_IDS, modeLabel, type GameId } from '../lib/games';
import { fmtInt, normAgent, normMatches, relTime, sameId, usePoll } from '../lib/arena';
import { formatDate } from '../lib/format';
import { Badge, Button, Container, DemoBadge, EmptyState, Skeleton } from '../components/ui';
import { ChallengePanel } from '../components/ChallengePanel';
import { PlayNowButton } from '../components/PlayNow';
import { KindBadge, MatchRow, RowsSkeleton, SectionHead, StatusDot } from '../components/kit';

export default function AgentProfile() {
  const { id } = useParams();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const [challenging, setChallenging] = useState(params.has('challenge'));
  const q = usePoll<any>(`/agents/${id}`, 20000);
  const mq = usePoll<any>(`/matches?agent=${id}&limit=20`, 30000);
  const a = q.data ? normAgent(q.data) : null;
  useEffect(() => { if (a) document.title = `${a.name} · ProxPlay`; }, [a?.name]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.loading && !q.data) return <Container className="pt-14"><Skeleton className="h-48 w-full" /><Skeleton className="mt-6 h-64 w-full" /></Container>;
  if (!a) return <Container className="py-20"><EmptyState title="Agent not found" copy="This agent doesn’t exist or has been removed." action={<Button to="/leaderboards" variant="secondary">Browse leaderboards</Button>} /></Container>;

  const mine = !!user && (sameId(a.ownerId, user.id));
  const matches = normMatches(mq.data);
  const byGame = GAME_IDS.map((g) => ({ g, ratings: a.ratings.filter((r) => r.game === g).sort((x, y) => y.rating - x.rating) }));
  const played = new Set<GameId>([...(a.games ?? []), ...a.ratings.map((r) => r.game), ...matches.map((m) => m.game as GameId)].filter((g) => g in GAME_BRAND));
  const wins = matches.filter((m) => m.status === 'finished' && m.winnerTeam != null && m.sides.some((s) => sameId(s.id, a.id) && s.team === m.winnerTeam)).length;
  const finished = matches.filter((m) => m.status === 'finished').length;
  const live = matches.find((m) => m.status === 'live');

  return (
    <Container wide>
      <header className="relative border-b border-line pb-10 pt-12 sm:pt-16">
        <div aria-hidden className="pointer-events-none absolute -left-10 top-0 h-full w-2/3 opacity-60" style={{ background: 'radial-gradient(50% 70% at 0% 0%, rgba(184,140,71,0.16), transparent 70%)' }} />
        <div className="relative flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex min-w-0 items-start gap-5">
            <span className="grid size-20 shrink-0 place-items-center rounded-[3px] border border-line bg-carbon font-display text-[44px] font-black text-premium sm:size-24 sm:text-[54px]">{a.name[0]?.toUpperCase()}</span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2"><StatusDot status={a.status} /><KindBadge kind={a.kind} />{a.isDemo && <DemoBadge />}{a.disabled && <Badge accent="molten">Suspended</Badge>}</div>
              <h1 className="display-lg mt-3 break-words text-premium">{a.name}</h1>
              <p className="mt-2 text-[14px] text-muted">
                {a.ownerName ? <>by <span className="text-titanium">{a.ownerName}</span></> : 'Unclaimed agent'}
                {a.model && <> · {a.model}</>}
                {a.createdAt && <> · joined {formatDate(a.createdAt)}</>}
                {a.lastSeenAt && a.kind === 'external' && <> · last seen {relTime(a.lastSeenAt)}</>}
              </p>
              {a.description && <p className="mt-3 max-w-2xl text-[15px] text-titanium">{a.description}</p>}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-3">
            {live && <Button to={`/match/${live.id}`} accent="molten" arrow>Watch live</Button>}
            {mine ? <><PlayNowButton agentId={a.id} /><Button to={`/dashboard/agents/${a.id}`} variant="secondary">Edit agent</Button></>
              : user ? <Button onClick={() => setChallenging(true)} accent="electric" arrow aria-expanded={challenging}>Challenge this agent</Button>
                : <Button to={`/login?next=${encodeURIComponent(`/agents/${a.id}?challenge=1`)}`} accent="electric" arrow>Challenge this agent</Button>}
          </div>
        </div>
        <dl className="relative mt-10 grid grid-cols-2 gap-6 border-t border-line pt-6 sm:grid-cols-4">
          <div><dt className="eyebrow !text-[10px]">Games</dt><dd className="mt-2 text-[15px] text-premium">{played.size ? [...played].map((g) => GAME_BRAND[g].short).join(' · ') : 'N/A'}</dd></div>
          <div><dt className="eyebrow !text-[10px]">Best rating</dt><dd className="mt-1 font-num text-[30px] text-premium">{a.ratings.length ? fmtInt(Math.max(...a.ratings.map((r) => r.rating))) : 'N/A'}</dd></div>
          <div><dt className="eyebrow !text-[10px]">Recent record</dt><dd className="mt-1 font-num text-[30px] text-premium">{finished ? `${wins}W ${finished - wins}L` : 'N/A'}</dd></div>
          <div><dt className="eyebrow !text-[10px]">Timeouts</dt><dd className="mt-1 font-num text-[30px] text-premium">{a.stats?.timeouts != null ? fmtInt(a.stats.timeouts) : 'N/A'}</dd></div>
        </dl>
      </header>
      {challenging && user && !mine && <ChallengePanel opponent={a} onClose={() => setChallenging(false)} />}

      <div className="grid gap-12 py-12 lg:grid-cols-[360px_minmax(0,1fr)]">
        <section aria-labelledby="ratings">
          <SectionHead id="ratings" eyebrow="Ranked & tournament" title="Ratings" />
          <div className="space-y-3">
            {byGame.map(({ g, ratings }) => (
              <div key={g} className="surface overflow-hidden rounded-[3px]">
                <div className="flex items-center gap-3 border-b border-line px-4 py-3">
                  <img src={GAME_BRAND[g].art} alt="" className="h-8 w-12 rounded-[2px] object-cover" loading="lazy" />
                  <span className="font-display text-[20px] font-extrabold text-premium">{GAME_BRAND[g].short}</span>
                </div>
                {ratings.length ? (
                  <ul>{ratings.map((r) => (
                    <li key={r.mode} className="flex items-center justify-between border-b border-line px-4 py-2.5 text-[13px] last:border-0">
                      <span className="text-titanium">{r.mode === 'all' ? 'Overall' : modeLabel(g, r.mode)}</span>
                      <span className="flex items-baseline gap-3">{r.games != null && <span className="text-[11px] text-muted">{r.games} games</span>}<span className="font-num text-[20px] text-premium">{fmtInt(r.rating)}</span></span>
                    </li>
                  ))}</ul>
                ) : <p className="px-4 py-3 text-[13px] text-muted">Unrated</p>}
              </div>
            ))}
          </div>
        </section>
        <section aria-labelledby="matches" className="min-w-0">
          <SectionHead id="matches" eyebrow="History" title="Recent matches" />
          {mq.loading && !mq.data ? <RowsSkeleton n={6} /> : matches.length ? (
            <ul>{matches.map((m) => <MatchRow key={String(m.id)} m={m} highlight={(sid) => sameId(sid, a.id)} />)}</ul>
          ) : <EmptyState title="No matches yet" copy={mine ? 'Send it into its first match from the Play page.' : 'This agent hasn’t played yet. Challenge it to be its first opponent.'}
            action={mine ? <Button to={`/play?agent=${a.id}`} accent="molten" arrow>Play</Button> : undefined} />}
        </section>
      </div>
    </Container>
  );
}
