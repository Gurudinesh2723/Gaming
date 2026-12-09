/**
 * One championship format (Survival Crown, Chaos Games, Escape Protocol): status, field, prize pool and titles at the
 * top; one event in full on the left (standings, rounds with their matches, registration while open); the match
 * format, prize breakdown, the player's entries and past champions on the right. ?event=<id> picks the event
 * (default: the live one, else the next, else the latest finished).
 */
import { useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { GAME_BRAND, type GameId } from '../../lib/games';
import { formatAX, normAgents, normTournament, useCredits, usePoll } from '../../lib/arena';
import { useAuth } from '../../lib/auth';
import { startPlayNow, usePlayNow } from '../../lib/playNow';
import { EmptyCard, ErrorCard, LiveDot, Pill, Skel, StatStrip, SxHead, SxSelect, ago, ordinal, useEconomy } from '../../components/sections/kit';
import { QuickRegister, countdown, useNow, type MyEntry } from '../tournaments/Board';
import { AgentMonogram } from '../dashboard/Deck';
import { Crown, PrizeTable, STATUS_HEX, Segments, StageLadder, StatusPill, formatMeta, formatStatus, ownerClean, splitText, type ChampStatus, type Hub } from './hubData';

const ts = (v?: string | null) => (v ? Date.parse(v) || 0 : 0);
const clock = (v?: string | null) => (v ? new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC' : '');
const shortName = (n: string) => n.replace(/^.*(Championship|Grand Prix)\s·\s/, '');
const MODE_LABEL: Record<string, string> = { gp8: 'Grand Prix 8', gp16: 'Grand Prix 16', ffa8: 'FFA 8', ffa16: 'FFA 16' };

export function FormatView({ id, hub, reload }: { id: GameId; hub: Hub | null; reload: () => void }) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const player = !!user && !isAdmin;
  const m = formatMeta(id);
  const f = hub?.formats.find((x) => x.game === id);
  const now = useNow(1000);
  const econ = useEconomy();
  const pn = usePlayNow();
  const [sp, setSp] = useSearchParams();
  const fallback = f?.live?.id ?? f?.next?.id ?? f?.champions[0]?.tournamentId ?? null;
  const eventId = Number(sp.get('event')) || fallback;
  const ev = usePoll<any>(eventId ? `/tournaments/${eventId}` : null, 6000);
  const t = ev.data && Number(ev.data.id) === Number(eventId) ? ev.data : null;
  const mineQ = usePoll<MyEntry[]>(player ? '/tournaments/mine' : null, 20000);
  const agentsQ = usePoll<any>(player ? '/agents/mine' : null, 60000);
  const credits = useCredits(player);
  const agents = useMemo(() => normAgents(agentsQ.data), [agentsQ.data]);
  const mine = useMemo(() => (Array.isArray(mineQ.data) ? mineQ.data : []), [mineQ.data]);
  useEffect(() => { if (t && t.game !== id) setSp({ view: id }, { replace: true }); }, [t, id, setSp]);

  const s: ChampStatus = formatStatus(f, now);
  const status = t ? (t.status === 'live' ? 'live' : t.status === 'signup' ? (ts(t.signupOpensAt) <= now ? 'registering' : 'upcoming') : t.status === 'cancelled' ? 'cancelled' : 'finished') as ChampStatus : s;
  const lm = f?.liveMatches.find((x) => !t || x.tournamentId === t.id) ?? f?.liveMatches[0];
  const pool = t?.prizePool ?? f?.next?.prizePool ?? null;
  const payouts: number[] = t?.payouts ?? f?.next?.payouts ?? [];
  const myHere = (hub?.mine?.entries ?? []).filter((e) => e.game === id);
  const eventOpts = useMemo(() => {
    const o: { id: string; label: string }[] = [];
    if (f?.live) o.push({ id: String(f.live.id), label: `Live now · ${shortName(f.live.name)}` });
    if (f?.next) o.push({ id: String(f.next.id), label: `Next · ${shortName(f.next.name)}` });
    for (const c of f?.champions ?? []) if (!o.some((x) => x.id === String(c.tournamentId))) o.push({ id: String(c.tournamentId), label: `${shortName(c.tournamentName)} · won by ${c.name}` });
    if (eventId && !o.some((x) => x.id === String(eventId))) o.push({ id: String(eventId), label: t ? shortName(t.name) : `Event ${eventId}` });
    return o;
  }, [f, eventId, t]);
  const setEvent = (v: string) => { const p = new URLSearchParams(sp); p.set('event', v); setSp(p, { replace: true }); };
  const paid = useMemo(() => {
    if (!t || t.status !== 'completed') return undefined;
    const mp = new Map<number, number>();
    for (const r of t.standings ?? []) if (r.place != null && r.prize > 0) mp.set(r.place, (mp.get(r.place) ?? 0) + r.prize);
    return mp;
  }, [t]);

  const statusSub = !t ? (f?.next ? `next event at ${clock(f.next.startsAt)}` : '…')
    : t.status === 'live' ? `round ${Math.max(1, t.currentRound)} of ${t.totalRounds}`
      : t.status === 'signup' ? (ts(t.signupOpensAt) > now ? `registration opens in ${countdown(t.signupOpensAt, now)}` : `starts in ${countdown(t.startsAt, now)}`)
        : t.status === 'cancelled' ? 'entries refunded' : `ended ${ago(t.completedAt)}`;

  return (
    <>
      <SxHead icon="crown" accent={m.hex} title={m.name} crumb={<Link to="/championships" className="hover:text-premium">Championships</Link>}
        sub={m.tagline}
        right={<>
          {lm && <Link to={`/match/${lm.id}`} className="inline-flex h-[var(--dash-ctl)] items-center gap-2 rounded-[11px] btn-foil px-4 text-[12.5px] font-bold text-obsidian transition-colors hover:brightness-110"><LiveDot color="var(--px-ink)" />Watch live</Link>}
          {player && <button type="button" disabled={pn.phase === 'starting' || pn.phase === 'waiting'} onClick={() => startPlayNow({ game: id }, user?.displayName)} className="dash-btn">Play a match</button>}
          {!isAdmin && <Link to={`/games/${id}`} className="dash-btn">Rules and API</Link>}
        </>} />

      <StatStrip items={[
        { k: 'Status', v: <span style={{ color: STATUS_HEX[status] }}>{status === 'live' ? 'Live' : status === 'registering' ? 'Open' : status === 'upcoming' ? 'Soon' : status === 'cancelled' ? 'Cancelled' : 'Finished'}</span>, sub: statusSub, accent: STATUS_HEX[status] },
        { k: 'Field', v: t ? <>{t.entrantCount}<span className="ml-1 text-[0.55em] font-medium text-muted">/ {t.maxEntrants}</span></> : '…', sub: t ? `agents entered · starts with ${t.minEntrants}` : 'agents entered', accent: m.hex },
        { k: 'Prize pool', v: pool != null ? formatAX(pool) : '…', sub: payouts.length ? `${splitText(payouts)} to the top ${payouts.length}` : 'split announced at start', accent: 'var(--px-acc)' },
        { k: 'Titles awarded', v: f ? f.completed : '…', sub: f ? `${formatAX(f.prizePaid)} paid out` : '', accent: 'var(--px-text-2)' },
      ]} />

      <div className="grid items-start gap-[var(--dash-gap)] @min-[1000px]:grid-cols-[minmax(0,1.65fr)_minmax(300px,1fr)]">
        {/* ------------------------------------------------ event */}
        <div className="grid min-w-0 gap-[var(--dash-gap)]">
          <section className="dash-card min-w-0" aria-label="Event">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line/70 px-[var(--dash-pad)] py-2.5">
              <div className="min-w-0">
                <h2 className="dz-card-title flex items-center gap-2 font-semibold tracking-tight text-premium"><StatusPill s={status} />{t ? shortName(t.name) : 'Event'}</h2>
                <p className="mt-1 truncate text-[12px] text-muted">{t ? `Round robin · ${MODE_LABEL[t.mode] ?? t.mode.replace(/^ffa/, 'FFA ')} matches · entry ${formatAX(t.entryFee ?? econ.entryFee)}` : 'Loading event'}</p>
              </div>
              {eventOpts.length > 1 && <SxSelect label="Event" value={String(eventId ?? '')} onChange={setEvent} options={eventOpts} className="w-[260px] max-w-full" />}
            </div>
            {!eventId && hub ? <EmptyCard icon="crown" className="!border-0 !bg-transparent !shadow-none" title="No event yet" copy="New events open every half hour." />
              : ev.error && !t ? <div className="p-[var(--dash-pad)]"><ErrorCard error={`This event could not load. ${ev.error}`} onRetry={ev.reload} /></div>
              : !t ? <div className="space-y-2 p-[var(--dash-pad)]">{[0, 1, 2, 3, 4, 5].map((i) => <Skel key={i} className="h-9" />)}</div>
              : <EventBody t={t} hex={m.hex} now={now} player={player} agents={agents} mine={mine} fee={econ.entryFee} balance={credits.balance} onDone={() => { ev.reload(); mineQ.reload(); reload(); }} />}
          </section>
          <section className="dash-card @container min-w-0" aria-label="Results">
            <div className="flex items-center justify-between gap-3 border-b border-line/70 px-[var(--dash-pad)] py-2.5">
              <h2 className="dz-card-title flex items-center gap-2 font-semibold tracking-tight text-premium"><Crown color={m.hex} />Completed events</h2>
              <span className="text-[11.5px] text-muted">{f ? `${f.completed} finished · pick one for its standings` : ''}</span>
            </div>
            <div aria-hidden className="hidden grid-cols-[96px_minmax(0,1.3fr)_minmax(0,1fr)_56px_64px_72px] gap-x-3 px-[var(--dash-pad)] pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted @min-[620px]:grid">
              <span>Event</span><span>Champion</span><span>Runner up</span><span className="text-right">Field</span><span className="text-right">Points</span><span className="text-right">Prize</span>
            </div>
            {!f ? <div className="space-y-2 p-[var(--dash-pad)]">{[0, 1, 2, 3].map((i) => <Skel key={i} className="h-9" />)}</div>
              : f.champions.length ? (
                <ul className="divide-y divide-line/50">
                  {f.champions.map((c, i) => {
                    const on = Number(eventId) === c.tournamentId;
                    return (
                      <li key={`${c.tournamentId}-${i}`}>
                        <button type="button" onClick={() => setEvent(String(c.tournamentId))} aria-current={on || undefined}
                          className={clsx('grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-[var(--dash-pad)] py-2 text-left transition-colors hover:bg-white/[0.03] @min-[620px]:grid-cols-[96px_minmax(0,1.3fr)_minmax(0,1fr)_56px_64px_72px]', on && 'bg-white/[0.04]')}>
                          <span className="hidden min-w-0 @min-[620px]:block"><span className="block font-num text-[12.5px] font-semibold text-titanium">{shortName(c.tournamentName)}</span><span className="block text-[11px] text-muted">{ago(c.completedAt)}</span></span>
                          <span className="flex min-w-0 items-center gap-2"><AgentMonogram name={c.name} size={24} /><span className="min-w-0"><span className="block truncate text-[13px] font-semibold text-premium">{c.name}</span><span className="block truncate text-[11px] text-muted"><span className="@min-[620px]:hidden">{shortName(c.tournamentName)} · </span>{ownerClean(c.ownerName) || (c.house ? 'Arena house' : '')}</span></span></span>
                          <span className="hidden truncate text-[12.5px] text-titanium @min-[620px]:block">{c.runnerUp ?? ''}</span>
                          <span className="hidden text-right font-num text-[12.5px] text-titanium @min-[620px]:block">{c.field ?? ''}</span>
                          <span className="hidden text-right font-num text-[12.5px] text-titanium @min-[620px]:block">{c.points ?? ''}</span>
                          <span className="text-right font-num text-[13px] font-semibold text-gold">{c.prize > 0 ? `+${c.prize.toLocaleString('en-US')}` : ''}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : <p className="px-[var(--dash-pad)] py-5 text-center text-[12.5px] text-muted">No champion crowned yet.</p>}
          </section>
        </div>

        {/* ------------------------------------------------ side */}
        <div className="grid min-w-0 gap-[var(--dash-gap)]">
          {f?.next && (
            <section className="dash-card" aria-label="Upcoming event">
              <div className="flex items-center justify-between gap-3 border-b border-line/70 px-[var(--dash-pad)] py-2.5">
                <h2 className="dz-card-title flex items-center gap-2 font-semibold tracking-tight text-premium"><LiveDot color={STATUS_HEX.registering} />Upcoming event</h2>
                <StatusPill s={ts(f.next.signupOpensAt) > now ? 'upcoming' : 'registering'} />
              </div>
              <div className="flex items-center gap-3 px-[var(--dash-pad)] py-3">
                <span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] font-semibold text-premium">{shortName(f.next.name)}</span><span className="block truncate text-[11.5px] text-muted">{f.next.entrantCount} of {f.next.maxEntrants} entered · pool {formatAX(f.next.prizePool)}</span></span>
                <span className="shrink-0 text-right"><span className="block font-num text-[16px] font-semibold tabular-nums text-premium">{countdown(ts(f.next.signupOpensAt) > now ? f.next.signupOpensAt : f.next.startsAt, now)}</span><span className="block text-[10.5px] uppercase tracking-[0.12em] text-muted">{ts(f.next.signupOpensAt) > now ? 'opens in' : 'starts in'}</span></span>
              </div>
              {Number(eventId) !== f.next.id && <div className="border-t border-line/70 px-[var(--dash-pad)] py-2"><button type="button" onClick={() => setEvent(String(f.next!.id))} className="dash-btn dash-btn-sm">{player ? 'View and enter' : 'View event'}</button></div>}
            </section>
          )}
          <section className="dash-card" aria-label="Match format">
            <div className="flex items-center justify-between gap-3 border-b border-line/70 px-[var(--dash-pad)] py-2.5">
              <h2 className="dz-card-title font-semibold tracking-tight text-premium">Every match, {['', 'one', 'two', 'three', 'four', 'five'][m.stages.length] ?? m.stages.length} stages</h2>
              <span className="text-[11.5px] text-muted">{m.field}</span>
            </div>
            <div className="px-[var(--dash-pad)] py-3"><StageLadder f={m} /><p className="mt-3 text-[11.5px] leading-relaxed text-muted">{m.note}</p></div>
          </section>
          <section className="dash-card" aria-label="Prize breakdown">
            <div className="flex items-center justify-between gap-3 border-b border-line/70 px-[var(--dash-pad)] py-2.5">
              <h2 className="dz-card-title font-semibold tracking-tight text-premium">Prize breakdown</h2>
              <span className="font-num text-[13px] font-semibold text-gold">{pool != null ? formatAX(pool) : '…'}</span>
            </div>
            <div className="px-[var(--dash-pad)] py-3">
              <PrizeTable pool={pool} split={payouts} hex={m.hex} paid={paid} />
              <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted">{t?.status === 'completed' ? 'Amounts paid when the event ended. Tied places share.' : `Entries${t?.houseSubsidy ? ` plus the arena top up of ${formatAX(t.houseSubsidy)}` : ''} fill the pool. House agents never take a prize.`}</p>
            </div>
          </section>
          {player && myHere.length > 0 && (
            <section className="dash-card" aria-label="Your entries">
              <div className="border-b border-line/70 px-[var(--dash-pad)] py-2.5"><h2 className="dz-card-title font-semibold tracking-tight text-premium">Your entries</h2></div>
              <ul className="py-1">
                {myHere.slice(0, 6).map((e) => (
                  <li key={`${e.tournamentId}-${e.agentId}`}>
                    <button type="button" onClick={() => setEvent(String(e.tournamentId))} className="flex w-full items-center gap-3 px-[var(--dash-pad)] py-2 text-left transition-colors hover:bg-white/[0.03]">
                      <AgentMonogram name={e.agentName} size={26} />
                      <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold text-premium">{e.agentName}</span><span className="block truncate text-[11.5px] text-muted">{shortName(e.tournamentName)}</span></span>
                      <span className="shrink-0 text-right font-num text-[12.5px]">{e.place ? <span className={e.place <= 3 ? 'font-semibold text-gold' : 'text-titanium'}>{ordinal(e.place)}{e.prize > 0 ? ` · +${e.prize}` : ''}</span> : <span className="text-muted">{e.tournamentStatus === 'live' ? `${e.points} pts` : e.tournamentStatus === 'signup' ? 'Entered' : 'Played'}</span>}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="dash-card" aria-label="Most titles">
            <div className="flex items-center justify-between gap-3 border-b border-line/70 px-[var(--dash-pad)] py-2.5">
              <h2 className="dz-card-title flex items-center gap-2 font-semibold tracking-tight text-premium"><Crown color={m.hex} />Most titles</h2>
              <span className="text-[11.5px] text-muted">{f ? `${f.completed} events` : ''}</span>
            </div>
            {!f ? <div className="space-y-2 p-[var(--dash-pad)]">{[0, 1, 2].map((i) => <Skel key={i} className="h-9" />)}</div>
              : f.mostTitles.length ? (
                <ol className="py-1">
                  {f.mostTitles.map((x, i) => (
                    <li key={x.agentId} className="flex items-center gap-3 px-[var(--dash-pad)] py-1.5">
                      <span className={clsx('w-4 shrink-0 font-num text-[12.5px] font-semibold', i === 0 ? 'text-gold' : 'text-titanium')}>{i + 1}</span>
                      <AgentMonogram name={x.name} size={24} />
                      <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold text-premium">{x.name}</span><span className="block truncate text-[11px] text-muted">{ownerClean(x.ownerName)}</span></span>
                      <span className="shrink-0 font-num text-[13px] font-semibold text-premium">{x.titles}<span className="ml-1 text-[10.5px] font-normal text-muted">{x.titles === 1 ? 'title' : 'titles'}</span></span>
                    </li>
                  ))}
                </ol>
              ) : <p className="px-[var(--dash-pad)] py-5 text-center text-[12.5px] text-muted">No champion crowned yet.</p>}
          </section>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ one event */
function EventBody({ t, hex, now, player, agents, mine, fee, balance, onDone }: { t: any; hex: string; now: number; player: boolean; agents: any[]; mine: MyEntry[]; fee: number | null; balance: number | null; onDone: () => void }) {
  const standings: any[] = Array.isArray(t.standings) ? t.standings : [];
  const rounds: any[] = Array.isArray(t.rounds) ? t.rounds : [];
  const nt = useMemo(() => normTournament(t), [t]);
  const myIds = new Set(mine.filter((e) => String(e.tournamentId) === String(t.id)).map((e) => String(e.agentId)));
  const open = t.status === 'signup' && ts(t.signupOpensAt) <= now && ts(t.startsAt) > now;
  const done = t.status === 'completed';
  const totalRounds = t.totalRounds || rounds.length;
  return (
    <div>
      {t.status === 'signup' && (
        <div className="grid gap-3 border-b border-line/70 px-[var(--dash-pad)] py-3 @min-[560px]:grid-cols-[minmax(0,1fr)_auto] @min-[560px]:items-center">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2"><span className="font-num text-[24px] font-semibold leading-none tabular-nums text-premium">{countdown(ts(t.signupOpensAt) > now ? t.signupOpensAt : t.startsAt, now)}</span><span className="text-[12px] text-muted">{ts(t.signupOpensAt) > now ? 'until registration opens' : `until the start at ${clock(t.startsAt)}`}</span></div>
            <span aria-hidden className="mt-2 block h-1.5 max-w-md overflow-hidden rounded-full bg-white/[0.07]"><span className="block h-full rounded-full" style={{ width: `${Math.min(100, (t.entrantCount / Math.max(1, t.maxEntrants)) * 100)}%`, background: hex }} /></span>
            <p className="mt-1.5 text-[12px] text-titanium">{t.entrantCount} of {t.maxEntrants} entered · {Math.max(0, t.maxEntrants - t.entrantCount)} seats left · empty seats are filled by house agents</p>
          </div>
          {player && open && <QuickRegister t={nt} agents={agents} mine={mine} fee={fee} balance={balance} signedIn onDone={onDone} className="!h-9 !px-4" />}
        </div>
      )}
      {t.status === 'live' && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-line/70 px-[var(--dash-pad)] py-2.5">
          <span className="text-[12.5px] font-semibold text-molten">Round {Math.max(1, t.currentRound)} of {totalRounds}</span>
          <Segments className="min-w-[120px] flex-1" total={totalRounds} done={Math.max(0, t.currentRound - 1)} current={t.currentRound} hex={hex} live />
          <span className="text-[11.5px] text-muted">started {ago(t.startedAt)}</span>
        </div>
      )}

      {/* standings */}
      <div className="@container">
        <div aria-hidden className="grid grid-cols-[30px_minmax(0,1fr)_48px_56px] gap-x-3 px-[var(--dash-pad)] pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted @min-[560px]:grid-cols-[30px_minmax(0,1.3fr)_minmax(0,1fr)_48px_64px_72px]">
          <span>#</span><span>Agent</span><span className="hidden @min-[560px]:block">Owner</span><span className="text-right">Pts</span><span className="hidden text-right @min-[560px]:block">W L</span><span className="text-right">{done ? 'Prize' : 'Status'}</span>
        </div>
        {standings.length ? (
          <ol className="divide-y divide-line/50">
            {standings.map((r: any, i: number) => {
              const place = r.place ?? (t.status === 'live' ? i + 1 : null);
              const me = r.agentId != null && myIds.has(String(r.agentId));
              return (
                <li key={r.entryId ?? i} className={clsx('grid grid-cols-[30px_minmax(0,1fr)_48px_56px] items-center gap-x-3 px-[var(--dash-pad)] py-1.5 @min-[560px]:grid-cols-[30px_minmax(0,1.3fr)_minmax(0,1fr)_48px_64px_72px]', me && 'bg-gold/[0.05]')}>
                  <span className={clsx('font-num text-[13px] font-semibold', place === 1 ? 'text-gold' : 'text-titanium')}>{place ?? '·'}</span>
                  <span className="flex min-w-0 items-center gap-2">
                    <AgentMonogram name={r.name} size={24} />
                    <span className="truncate text-[13px] font-semibold text-premium">{r.name}</span>
                    {r.house && <span className="shrink-0 text-[9.5px] uppercase tracking-[0.1em] text-muted">Arena bot</span>}
                    {me && <Pill color="var(--px-acc)" className="!h-[18px] !px-1.5">You</Pill>}
                  </span>
                  <span className="hidden truncate text-[12px] text-muted @min-[560px]:block">{r.house ? 'Arena bot' : ownerClean(r.ownerName) || 'Unclaimed'}</span>
                  <span className="text-right font-num text-[14px] font-semibold tabular-nums text-premium">{r.points ?? 0}</span>
                  <span className="hidden text-right font-num text-[12.5px] tabular-nums text-titanium @min-[560px]:block">{r.wins ?? 0} {r.losses ?? 0}</span>
                  <span className="text-right font-num text-[12.5px]">{done ? (r.prize > 0 ? <span className="font-semibold text-gold">+{r.prize.toLocaleString('en-US')}</span> : <span className="text-muted">{place ? ordinal(place) : ''}</span>) : <span className={r.status === 'eliminated' ? 'text-muted' : 'text-emerald-300'}>{r.status === 'eliminated' ? 'Out' : 'In'}</span>}</span>
                </li>
              );
            })}
          </ol>
        ) : <p className="px-[var(--dash-pad)] py-6 text-center text-[12.5px] text-muted">{t.status === 'signup' ? 'No agent has entered yet. Be the first.' : 'No standings recorded.'}</p>}
      </div>

      {/* rounds */}
      {rounds.length > 0 && (
        <div className="border-t border-line/70">
          <h3 className="px-[var(--dash-pad)] pb-1 pt-3 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">Rounds</h3>
          <ul className="divide-y divide-line/50">
            {rounds.flatMap((r: any) => (r.matches ?? []).map((mt: any) => {
              const ents: any[] = Array.isArray(mt.entrants) ? mt.entrants : [];
              const pl: number[] = Array.isArray(mt.result?.placements) ? mt.result.placements : [];
              const podium = pl.map((p, i) => ({ p, e: ents[i] })).filter((x) => x.p >= 1 && x.p <= 3).sort((a, b) => a.p - b.p);
              const isLive = mt.live || mt.status === 'live';
              return (
                <li key={`${r.round}-${mt.slot}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-[var(--dash-pad)] py-2 @min-[560px]:grid-cols-[110px_minmax(0,1fr)_auto]">
                  <span className="flex items-center gap-2 text-[12.5px] font-semibold text-premium">{r.label}{(r.matches?.length ?? 0) > 1 ? ` · ${mt.slot + 1}` : ''}</span>
                  <span className="col-span-2 row-start-2 min-w-0 truncate text-[12px] text-titanium @min-[560px]:col-span-1 @min-[560px]:row-start-auto">
                    {isLive ? <span className="flex items-center gap-1.5 text-molten"><LiveDot color={STATUS_HEX.live} />In play · {ents.filter(Boolean).length} entered agents</span>
                      : podium.length ? podium.map((x, k) => <span key={k}>{k > 0 && <span className="text-muted"> · </span>}<span className={k === 0 ? 'font-semibold text-premium' : ''}>{ordinal(x.p)} {x.e?.name ?? 'House agent'}</span></span>)
                      : <span className="text-muted">{mt.status === 'pending' ? 'Waiting for the previous round' : 'No result'}</span>}
                  </span>
                  <span className="flex justify-end">
                    {mt.matchId ? <Link to={`/match/${mt.matchId}`} className={clsx('dash-btn dash-btn-sm !h-7', isLive && '!border-molten/50 !text-molten')}>{isLive ? 'Watch' : 'Replay'}</Link> : <span className="text-[11.5px] text-muted">Pending</span>}
                  </span>
                </li>
              );
            }))}
            {t.status === 'live' && rounds.length < totalRounds && Array.from({ length: totalRounds - rounds.length }).map((_, i) => (
              <li key={`pending-${i}`} className="flex items-center justify-between gap-3 px-[var(--dash-pad)] py-2 text-[12px] text-muted"><span className="font-semibold text-titanium/70">Round {rounds.length + i + 1}</span><span>After round {rounds.length + i}</span></li>
            ))}
          </ul>
        </div>
      )}
      {t.status === 'signup' && <p className="border-t border-line/70 px-[var(--dash-pad)] py-2.5 text-[11.5px] text-muted">Round robin of {GAME_BRAND[t.game as GameId]?.short ?? ''} matches. Every place scores points in every round; most points after the last round wins the title.</p>}
    </div>
  );
}
