/**
 * /tournaments/:id: one cup. Hero with the key figures and countdown, bracket (single elimination) or standings
 * (round robin), live matches, entrants; aside with sign up, the prize breakdown and the player's own entries.
 * Figures: /tournaments/:id (pool, payouts, rounds, standings), /tournaments/mine, /agents/mine, /site (entry fee).
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { GAME_BRAND, isGameId, modeLabel, useGames, type GameId } from '../../lib/games';
import { FORMAT_NAME, errMsg, formatAX, normAgents, normMatches, normTournament, refreshCredits, relTime, sameId, useCredits, usePoll, type BracketSide, type BracketSlot, type Tournament } from '../../lib/arena';
import { formatDateTime } from '../../lib/format';
import { toast } from '../../lib/toast';
import { Card } from '../../components/dash/DashShell';
import { MatchCard } from '../../components/MatchCard';
import { AgentAvatar } from '../../components/AgentAvatar';
import { EmptyCard, LiveDot, Pill, Skel, SxPage, SxSelect, modeTag, ordinal, useEconomy } from '../../components/sections/kit';
import { STATUS_TONE, Tick, capOf, countdown, isDone, isLive, isOpen, isUpcoming, payoutsOf, prizeTable, splitText, useNow, type MyEntry } from './Board';

/* ---------------------------------------------------------------- bracket */
function Slot({ s, mine }: { s: BracketSlot; mine: (id: unknown) => boolean }) {
  const decided = s.status === 'done' || s.status === 'bye';
  const live = s.status === 'live' || s.live;
  const side = (x: BracketSide | null, i: number) => {
    const won = !!x?.won;
    const lost = !!x && decided && !won && s.sides.some((y) => y?.won);
    return (
      <div key={i} className={clsx('flex h-8 items-center gap-2 px-2.5 text-[12.5px]', i < s.sides.length - 1 && 'border-b border-white/[0.06]', won ? 'text-premium' : lost ? 'text-titanium/45' : 'text-titanium', x && mine(x.id) && 'bg-molten/[0.08]')}>
        <span aria-hidden className={clsx('h-3.5 w-[2px] rounded-full', won ? 'bg-gold' : 'bg-transparent')} />
        <span className="min-w-0 flex-1 truncate">
          {x ? (x.id != null && !x.house ? <Link to={`/agents/${x.id}`} className="hover:text-premium hover:underline">{x.name}</Link> : <>{x.name}{x.house && <span className="ml-1.5 text-[9.5px] uppercase tracking-[0.12em] text-muted">Arena bot</span>}</>)
            : <span className="text-muted">{s.status === 'bye' ? 'Bye' : 'To be decided'}</span>}
        </span>
        {won && <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-gold">{s.status === 'bye' ? 'Bye' : 'Won'}</span>}
      </div>
    );
  };
  return (
    <div className={clsx('w-[200px] overflow-hidden rounded-[10px] border bg-black/30', live ? 'border-molten/60 shadow-[0_0_24px_-10px_rgb(var(--px-acc-rgb)_/_0.8)]' : 'border-white/[0.08]')}>
      {s.sides.map((x, i) => side(x, i))}
      {s.matchId != null && (
        <Link to={`/match/${s.matchId}`} className={clsx('flex items-center gap-1.5 border-t border-white/[0.06] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.14em]', live ? 'bg-molten/10 text-molten' : 'text-muted hover:text-premium')}>
          {live ? <><LiveDot color="var(--px-acc)" />Live, watch</> : s.status === 'done' ? 'Replay' : 'Match page'}
        </Link>
      )}
    </div>
  );
}

function Bracket({ rounds, labels, mine }: { rounds: BracketSlot[][]; labels: string[]; mine: (id: unknown) => boolean }) {
  return (
    <div className="dash-scroll overflow-x-auto pb-2">
      <div className="flex min-w-max gap-5">
        {rounds.map((r, i) => (
          <div key={i} className="flex flex-col">
            <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">{labels[i] ?? `Round ${i + 1}`}</div>
            <div className="flex flex-1 flex-col justify-around gap-2.5">{r.map((s, j) => <Slot key={j} s={s} mine={mine} />)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Standings({ t, mine }: { t: Tournament; mine: (id: unknown) => boolean }) {
  const rows = t.standings as any[];
  return (
    <div className="dash-scroll overflow-x-auto">
      <table className="w-full min-w-[520px] text-left">
        <thead><tr className="border-b border-line/70 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">
          <th className="w-12 px-[var(--dash-pad)] py-2 font-semibold">#</th><th className="py-2 font-semibold">Agent</th><th className="w-12 py-2 text-right font-semibold">W</th><th className="w-12 py-2 text-right font-semibold">L</th><th className="w-12 py-2 text-right font-semibold">D</th><th className="w-16 py-2 text-right font-semibold">Points</th><th className="w-28 px-[var(--dash-pad)] py-2 text-right font-semibold">Prize</th>
        </tr></thead>
        <tbody>
          {rows.map((r, i) => {
            const me = mine(r.agentId);
            return (
              <tr key={r.entryId ?? i} className={clsx('border-b border-line/50 last:border-0', me && 'bg-molten/[0.07]')}>
                <td className="px-[var(--dash-pad)] py-2 font-num text-[13px] text-muted">{r.place ?? i + 1}</td>
                <td className="py-2">
                  <span className="flex min-w-0 items-center gap-2">
                    {r.house ? <span className="grid size-6 place-items-center rounded-full bg-white/[0.06] text-[9px] text-muted">H</span> : <AgentAvatar name={r.name} size={24} animate={false} />}
                    {r.agentId != null && !r.house ? <Link to={`/agents/${r.agentId}`} className="truncate text-[13px] font-medium text-premium hover:underline">{r.name}</Link> : <span className="truncate text-[13px] text-titanium">{r.name}</span>}
                    {me && <span className="rounded-full bg-molten/15 px-1.5 text-[9px] font-bold uppercase tracking-[0.1em] text-molten">You</span>}
                    {r.house && <span className="text-[9.5px] uppercase tracking-[0.12em] text-muted">Arena bot</span>}
                  </span>
                </td>
                <td className="py-2 text-right font-num text-[13.5px]">{r.wins ?? 0}</td><td className="py-2 text-right font-num text-[13.5px]">{r.losses ?? 0}</td><td className="py-2 text-right font-num text-[13.5px]">{r.draws ?? 0}</td>
                <td className="py-2 text-right font-num text-[14px] font-semibold text-premium">{r.points ?? 0}</td>
                <td className="px-[var(--dash-pad)] py-2 text-right font-num text-[13.5px] text-gold">{r.prize > 0 ? `+${r.prize.toLocaleString('en-US')}` : <span className="text-muted">{isDone(t) ? 'None' : 'Pending'}</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------- sign up */
function SignUp({ t, mine, onJoined, now }: { t: Tournament; mine: MyEntry[]; onJoined: () => void; now: number }) {
  const { user } = useAuth();
  const credits = useCredits(!!user);
  const agentsQ = usePoll<any>(user ? '/agents/mine' : null);
  const agents = normAgents(agentsQ.data).filter((a) => !a.disabled);
  const entered = agents.filter((a) => mine.some((e) => sameId(e.agentId, a.id)) || t.entrants.some((e) => e.id != null && sameId(e.id, a.id)));
  const eligible = agents.filter((a) => !entered.some((e) => sameId(e.id, a.id)));
  const [agentId, setAgentId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cap = capOf(t);
  const full = cap != null && t.entrantCount >= cap;
  const fee = t.entryFee ?? 0;
  const short = fee > 0 && credits.balance != null && credits.balance < fee;
  const chosen = agentId || (eligible[0] ? String(eligible[0].id) : '');
  if (!isUpcoming(t)) return <p className="text-[12.5px] text-muted">{t.status === 'cancelled' ? `This tournament was cancelled${t.cancelReason ? ` (${t.cancelReason})` : ''}. Every entry was refunded.` : isLive(t) ? 'Sign ups are closed: the tournament is being played.' : 'This tournament has finished.'}</p>;
  if (!isOpen(t, now) && !full) return <p className="text-[12.5px] text-muted">{t.raw?.signupOpensAt && Date.parse(t.raw.signupOpensAt) > now ? `Sign ups open in ${countdown(t.raw.signupOpensAt, now)}.` : 'Sign ups are closed.'}</p>;
  if (!user) return <Link to={`/login?next=/tournaments/${t.id}`} className="dash-btn dash-btn-gold w-full">Sign in to enter</Link>;
  if (agentsQ.loading && !agentsQ.data) return <Skel className="h-24" />;
  if (!agents.length) return <Link to="/connect" className="dash-btn w-full">Create an agent to enter</Link>;
  const join = async () => {
    setBusy(true); setErr(null);
    try { await api(`/tournaments/${t.id}/join`, { body: { agentId: Number(chosen) } }); toast('Signed up. Good luck!'); refreshCredits(); onJoined(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      {entered.length > 0 && <p className="flex items-center gap-2 rounded-[10px] border border-emerald-400/30 bg-emerald-400/[0.06] px-3 py-2 text-[12.5px] text-emerald-200"><Tick />Entered: {entered.map((a) => a.name).join(', ')}</p>}
      {full ? <p className="text-[12.5px] text-muted">The field is full.</p> : eligible.length > 0 ? (
        <>
          <div>
            <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">Enter with</div>
            {eligible.length > 1 ? <SxSelect label="Agent to enter" value={chosen} onChange={setAgentId} options={eligible.map((a) => ({ id: String(a.id), label: a.name }))} />
              : <div className="flex h-[var(--dash-ctl)] items-center gap-2 rounded-[11px] border border-line bg-white/[0.03] px-3"><AgentAvatar name={eligible[0].name} avatar={eligible[0].avatar} size={22} animate={false} /><span className="truncate text-[13px] text-premium">{eligible[0].name}</span></div>}
          </div>
          <div className="flex items-center justify-between text-[12px] text-muted"><span>Entry fee</span><span className="font-num text-[14px] font-semibold text-premium">{fee ? formatAX(fee) : 'Free'}</span></div>
          <div className="flex items-center justify-between text-[12px] text-muted"><span>Your balance</span><span className={clsx('font-num text-[14px] font-semibold', short ? 'text-red-300' : 'text-premium')}>{formatAX(credits.balance)}</span></div>
          {err && <p role="alert" className="rounded-[10px] border border-red-400/30 bg-red-400/[0.06] px-3 py-2 text-[12.5px] text-red-200">{err}</p>}
          <button type="button" onClick={join} disabled={busy || !chosen || short} className="dash-btn dash-btn-gold w-full">{busy ? 'Signing up…' : short ? 'Not enough IDLE' : fee ? `Enter for ${formatAX(fee)}` : 'Enter for free'}</button>
          {short && <Link to="/wallet#deposit" className="block text-center text-[12px] font-semibold text-molten hover:underline">Add IDLE in your wallet</Link>}
        </>
      ) : <p className="text-[12.5px] text-muted">All your agents are entered.</p>}
    </div>
  );
}

/* ---------------------------------------------------------------- page */
export default function TournamentDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const player = !!user && user.role !== 'admin';
  const q = usePoll<any>(`/tournaments/${id}`, 15000);
  const t = q.data ? normTournament(q.data) : null;
  const liveQ = usePoll<any>(t && isLive(t) ? `/matches?tournament=${id}&status=live` : null, 15000);
  const mineQ = usePoll<MyEntry[]>(player ? '/tournaments/mine' : null, 20000);
  const agentsQ = usePoll<any>(player ? '/agents/mine' : null, 60000);
  const { games } = useGames();
  const econ = useEconomy();
  const now = useNow(1000);
  useEffect(() => { if (t) document.title = `${t.name} · ProxPlay Tournaments`; }, [t?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (t && window.location.hash === '#register') document.getElementById('register')?.scrollIntoView({ block: 'center' }); }, [!!t]); // eslint-disable-line react-hooks/exhaustive-deps
  const myIds = useMemo(() => new Set(normAgents(agentsQ.data).map((a) => String(a.id))), [agentsQ.data]);
  const mine = (aid: unknown) => aid != null && myIds.has(String(aid));

  if (q.loading && !q.data) return <SxPage><Skel className="h-[200px]" /><div className="grid gap-[var(--dash-gap)] @min-[1000px]:grid-cols-[minmax(0,1fr)_320px]"><Skel className="h-[360px]" /><Skel className="h-[360px]" /></div></SxPage>;
  if (!t) return <SxPage><EmptyCard icon="trophy" title="Tournament not found" copy={q.notReady ? 'This tournament does not exist or has been removed.' : q.error ?? undefined} action={<Link to="/tournaments" className="dash-btn dash-btn-sm">All tournaments</Link>} /></SxPage>;

  const b = isGameId(t.game) ? GAME_BRAND[t.game as GameId] : null;
  const mode = games.find((g) => g.id === t.game)?.modes.find((m) => m.id === t.mode);
  const liveMatches = normMatches(liveQ.data);
  const myEntries = (Array.isArray(mineQ.data) ? mineQ.data : []).filter((e) => String(e.tournamentId) === String(t.id));
  const prizes = prizeTable(t);
  const cap = capOf(t);
  const live = isLive(t), done = isDone(t);
  const tone = live ? STATUS_TONE.live : t.status === 'cancelled' ? STATUS_TONE.cancelled : done ? STATUS_TONE.done : isOpen(t, now) ? STATUS_TONE.open : STATUS_TONE.upcoming;
  const statusText = live ? 'Live' : t.status === 'cancelled' ? 'Cancelled' : done ? 'Completed' : isOpen(t, now) ? 'Registration open' : 'Upcoming';
  const champion = done && t.status !== 'cancelled' ? (t.raw?.winner?.name ?? (t.standings as any[]).find((s) => s.place === 1)?.name ?? null) : null;
  const split = payoutsOf(t);
  const rr = t.format === 'round-robin';
  const showStandings = rr && t.standings.length > 0 && !isUpcoming(t);

  const prizeCard = (
<Card title="Prize breakdown" sub={t.prizePool != null ? `${formatAX(t.prizePool)} pool${done ? ', as paid' : ', projected from entries so far'}` : undefined}>
      {prizes.length ? (
        <ol className="space-y-1.5">
          {prizes.map((p) => {
            const medal = ['#E8C26A', 'var(--px-text-2)', '#D08A54'][p.place - 1] ?? 'var(--px-muted)';
            return (
              <li key={p.place} className="flex items-center gap-3 rounded-[10px] border border-white/[0.06] bg-black/20 px-3 py-2">
                <span className="grid size-7 place-items-center rounded-full font-num text-[13px] font-semibold" style={{ background: `color-mix(in srgb, ${medal} 13%, transparent)`, color: medal, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${medal} 33%, transparent)` }}>{p.place}</span>
                <span className="min-w-0 flex-1 text-[12.5px] text-titanium">{ordinal(p.place)} place{p.pct != null && <span className="ml-1.5 text-[11px] text-muted">{Math.round(p.pct * 100)}%</span>}</span>
                <span className="font-num text-[16px] font-semibold text-gold">{p.amount != null ? formatAX(p.amount) : '…'}</span>
              </li>
            );
          })}
        </ol>
      ) : <p className="text-[12.5px] text-muted">The prize pool grows with every entry.</p>}
      <p className="mt-3 text-[11px] leading-relaxed text-muted">Entries plus the arena's top up make the pool. Tied places share their prizes; house bots never take one. IDLE amounts are rounded down.</p>
    </Card>
  );
  return (
    <SxPage label={t.name}>
      {/* ---------------------------------------------------------------- hero */}
      <section className="dash-card @container relative overflow-hidden" aria-labelledby="t-h">
        {b && <img src={b.art} alt="" className="pointer-events-none absolute inset-y-0 right-0 h-full w-full object-cover opacity-45 @min-[760px]:w-[68%]" />}
        <span aria-hidden className="pointer-events-none absolute inset-0" style={{ background: `linear-gradient(90deg, var(--px-surface) 25%, rgb(var(--px-surface-rgb) / 0.85) 55%, rgb(var(--px-surface-rgb) / 0.45) 100%), radial-gradient(60% 100% at 100% 0%, color-mix(in srgb, ${(b?.hex ?? 'var(--px-acc)')} 18%, transparent), transparent 70%)` }} />
        <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: `linear-gradient(90deg, ${tone}, transparent 75%)` }} />
        <div className="relative p-[var(--dash-pad)]">
          <nav aria-label="Breadcrumb" className="truncate text-[11px] font-semibold uppercase tracking-[0.16em] text-muted"><Link to="/tournaments" className="hover:text-premium">Tournaments</Link><span className="mx-1.5 text-titanium/30">/</span><span className="text-titanium">{b?.short ?? t.game}</span></nav>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Pill color={tone}>{live && <LiveDot color={tone} />}{statusText}</Pill>
            {b && <Pill color={b.hex}>{b.short}</Pill>}
            <Pill>{mode ? `${modeTag(mode)} · ${mode.label}` : modeLabel(t.game, t.mode)}</Pill>
            <Pill>{FORMAT_NAME[t.format] ?? t.format}{t.raw?.totalRounds ? ` · ${t.raw.totalRounds} rounds` : ''}</Pill>
            {t.isDemo && <Pill>Demo</Pill>}
          </div>
          <h1 id="t-h" className="sx-title dash-display mt-2 font-display font-black uppercase tracking-tight text-premium">{t.name}</h1>
          {t.description && <p className="mt-1.5 max-w-[70ch] text-[13px] leading-relaxed text-titanium/80">{t.description}</p>}
          {champion && <p className="mt-2 inline-flex items-center gap-2 rounded-full border border-gold/40 bg-gold/10 px-3 py-1 text-[12.5px] font-semibold text-gold"><svg viewBox="0 0 16 16" className="size-3.5" aria-hidden><path d="M4 2h8v3.5a4 4 0 0 1-8 0zM6.5 10.5h3V13h2v1.5h-7V13h2z" fill="currentColor" /></svg>Champion: {champion}</p>}
          <dl className="mt-3 grid grid-cols-2 gap-2 @min-[640px]:grid-cols-4">
            {[
              { k: live ? 'Progress' : done ? 'Played' : 'Starts in', v: live ? (t.raw?.currentRound && t.raw?.totalRounds ? `Round ${t.raw.currentRound} of ${t.raw.totalRounds}` : 'In progress') : done ? (t.raw?.completedAt ? relTime(t.raw.completedAt) : 'Finished') : countdown(t.startsAt, now), sub: t.startsAt ? formatDateTime(t.startsAt) : 'Start to be announced', hot: !live && !done && t.startsAt && Date.parse(t.startsAt) - now < 5 * 60_000 },
              { k: 'Entrants', v: `${t.entrantCount}${cap ? ` / ${cap}` : ''}`, sub: cap && isUpcoming(t) ? (cap - t.entrantCount > 0 ? `${cap - t.entrantCount} seats left` : 'Full') : `min ${t.raw?.minEntrants ?? 'N/A'}, house bots fill the rest` },
              { k: 'Entry fee', v: t.entryFee ? formatAX(t.entryFee) : 'Free', sub: econ.entryFee != null && t.entryFee != null && t.entryFee !== econ.entryFee ? `standard entry is ${formatAX(econ.entryFee)}` : 'per agent' },
              { k: 'Prize pool', v: t.prizePool != null ? formatAX(t.prizePool) : 'N/A', sub: split.length ? `top ${split.length} split ${splitText(split)}` : 'grows with every entry', gold: true },
            ].map((x) => (
              <div key={x.k} className="min-w-0 rounded-[12px] border border-white/[0.08] bg-black/35 px-3 py-2 backdrop-blur-md">
                <dt className="truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">{x.k}</dt>
                <dd className={clsx('mt-0.5 truncate font-num text-[19px] font-semibold leading-tight tabular-nums', x.gold ? 'text-gold' : x.hot ? 'text-molten' : 'text-premium')}>{x.v}</dd>
                <dd className="truncate text-[10.5px] text-muted">{x.sub}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <div className="grid items-start gap-[var(--dash-gap)] @min-[1000px]:grid-cols-[minmax(0,1fr)_minmax(280px,330px)]">
        <div className="flex min-w-0 flex-col gap-[var(--dash-gap)]">
          {liveMatches.length > 0 && (
            <Card title={<span className="inline-flex items-center gap-2"><LiveDot color="var(--px-acc)" size="size-2" />Live matches</span>} sub={`${liveMatches.length} being played now`} pad={false}>
              <div className={clsx('grid gap-2 p-2.5', liveMatches.length > 1 && '@min-[760px]:grid-cols-2')}>{liveMatches.map((m) => <MatchCard key={String(m.id)} m={m} variant="row" highlight={mine} />)}</div>
            </Card>
          )}
          {(t.rounds.length > 0 || showStandings || !isUpcoming(t)) && <Card title={showStandings ? 'Standings' : 'Bracket'} sub={showStandings ? 'Points from every round; prizes once the last round ends' : t.rounds.length ? `${t.rounds.length} round${t.rounds.length === 1 ? '' : 's'}, winners advance` : 'Drawn when sign ups close'} pad={showStandings ? false : true}>
            {showStandings ? <Standings t={t} mine={mine} />
              : t.rounds.length ? <Bracket rounds={t.rounds} labels={t.roundLabels} mine={mine} />
                : <p className="text-[12.5px] text-muted">{t.status === 'cancelled' ? 'No bracket: the tournament was cancelled and every entry was refunded.' : 'The bracket appears once the first round is drawn.'}</p>}
          </Card>}
          {showStandings && t.rounds.length > 0 && (
            <Card title="Rounds" sub="Every heat with its replay">
              <Bracket rounds={t.rounds} labels={t.roundLabels} mine={mine} />
            </Card>
          )}
          <Card title={isUpcoming(t) ? 'The field' : 'Entrants'} sub={isUpcoming(t) ? `${t.entrantCount} of ${cap ?? 'open'} seats taken. Seeds are drawn at the start${t.startsAt ? ` ${relTime(t.startsAt)}` : ''}; house bots fill empty seats.` : `${t.entrantCount}${cap ? ` of ${cap}` : ''} agents${t.entrants.some((e) => e.house) ? ', house bots filled the empty seats' : ''}`} pad={false}>
            {t.entrants.length || (isUpcoming(t) && cap) ? (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,230px),1fr))]">
                {t.entrants.map((e, i) => (
                  <li key={`${e.id ?? e.name}-${i}`} className={clsx('border-b border-r border-line/40', e.id != null && mine(e.id) && 'bg-molten/[0.07]')}>
                    {e.id != null ? (
                      <Link to={`/agents/${e.id}`} className="flex items-center gap-2.5 px-3 py-2 transition-colors hover:bg-white/[0.03]">
                        <span className="w-5 text-right font-num text-[12px] text-muted">{e.seed || i + 1}</span>
                        <AgentAvatar name={e.name} size={26} animate={false} />
                        <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium text-premium">{e.name}</span><span className="block truncate text-[11px] text-muted">{e.ownerName?.replace(/\s*\(demo\)\s*$/i, '') ?? 'Agent'}</span></span>
                        {mine(e.id) && <span className="rounded-full bg-molten/15 px-1.5 text-[9px] font-bold uppercase tracking-[0.1em] text-molten">You</span>}
                      </Link>
                    ) : (
                      <div className="flex items-center gap-2.5 px-3 py-2">
                        <span className="w-5 text-right font-num text-[12px] text-muted">{e.seed || i + 1}</span>
                        <span className="grid size-[26px] place-items-center rounded-full bg-white/[0.06] text-[10px] text-muted">H</span>
                        <span className="min-w-0 flex-1"><span className="block truncate text-[13px] text-titanium">{e.name}</span><span className="block truncate text-[11px] text-muted">Arena bot</span></span>
                      </div>
                    )}
                  </li>
                ))}
                {isUpcoming(t) && cap ? Array.from({ length: Math.max(0, cap - t.entrants.length) }).map((_, i) => (
                  <li key={`open-${i}`} className="flex items-center gap-2.5 border-b border-r border-line/40 px-3 py-2">
                    <span className="w-5 text-right font-num text-[12px] text-muted/60">{t.entrants.length + i + 1}</span>
                    <span className="grid size-[26px] place-items-center rounded-full border border-dashed border-white/15 text-[13px] text-muted">+</span>
                    <span className="text-[12.5px] text-muted">Open seat</span>
                  </li>
                )) : null}
              </ul>
            ) : <p className="p-[var(--dash-pad)] text-[12.5px] text-muted">No agents have signed up yet. Be the first.</p>}
          </Card>
          {isUpcoming(t) && prizeCard}
        </div>

        <aside className="flex min-w-0 flex-col gap-[var(--dash-gap)] @min-[1000px]:sticky @min-[1000px]:top-[calc(var(--sx-sticky)+12px)]">
          {user?.role !== 'admin' && isUpcoming(t) && (
            <section id="register" className="dash-card scroll-mt-24 p-[var(--dash-pad)]" style={{ borderColor: isOpen(t, now) ? 'rgb(var(--px-acc-rgb) / .35)' : undefined }}>
              <div className="mb-3 flex items-center justify-between gap-2"><h2 className="dz-card-title font-semibold text-premium">Sign up</h2>{isOpen(t, now) && t.startsAt && <span className="font-num text-[13px] text-gold">closes in {countdown(t.startsAt, now)}</span>}</div>
              <SignUp t={t} mine={myEntries} onJoined={() => { q.reload(); mineQ.reload(); }} now={now} />
            </section>
          )}
          {!isUpcoming(t) && prizeCard}
          {player && (
            <Card title="Your entries" sub={myEntries.length ? undefined : 'None in this tournament yet'}>
              {myEntries.length ? (
                <ul className="space-y-1.5">
                  {myEntries.map((e) => (
                    <li key={`${e.agentId}`} className="flex items-center gap-2.5">
                      <AgentAvatar name={e.agentName} size={26} animate={false} />
                      <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium text-premium">{e.agentName}</span><span className="block text-[11px] text-muted">{done ? (e.place ? `Finished ${ordinal(e.place)}` : 'Played') : live ? 'Playing now' : 'Entered'}</span></span>
                      <span className={clsx('font-num text-[14px] font-semibold', e.prize > 0 ? 'text-emerald-300' : 'text-muted')}>{e.prize > 0 ? `+${e.prize.toLocaleString('en-US')} IDLE` : done ? 'No prize' : ''}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-[12.5px] text-muted">{isOpen(t, now) ? 'Enter an agent above to compete for the pool.' : 'Your agents did not play in this one.'}</p>}
            </Card>
          )}
          {b && <p className="px-1 text-[12px] text-muted">Plays {b.short}, {mode?.label ?? modeLabel(t.game, t.mode)}. <Link to={`/games/${t.game}`} className="font-semibold text-molten hover:underline">Rules and stats</Link></p>}
        </aside>
      </div>
    </SxPage>
  );
}
