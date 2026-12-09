/**
 * /championships: the hub for every championship format (Kart Riot, Survival Crown, Chaos Games, Escape Protocol): recurring
 * events of four stage matches. The overview lists every upcoming and every completed event. Tabs in the top bar switch between the overview, one view per format (?view=<id>, with
 * ?event=<id> for one event) and the player's own entries (?view=mine).
 *
 * Every figure comes from GET /championships/hub (events, standings, champions, prizes, the player's entries),
 * GET /tournaments/:id (one event in full) and GET /site (the configured entry fee).
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { GAME_BRAND } from '../../lib/games';
import { formatAX } from '../../lib/arena';
import { useAuth } from '../../lib/auth';
import { EmptyCard, ErrorCard, LiveDot, Skel, StatStrip, SxHead, SxPage, ago, ordinal, useEconomy } from '../../components/sections/kit';
import { countdown, useNow } from '../tournaments/Board';
import { AgentMonogram } from '../dashboard/Deck';
import {
  ChampTabs, ChampionRow, Crown, FORMATS, champLink, STATUS_HEX, Segments, StatusPill, formatMeta, formatStatus, isFormatId, ownerClean, splitText, useChampHub,
  type ChampStatus, type ChampView as View, type FormatMeta, type Hub, type HubFormat,
} from './hubData';
import { FormatView } from './FormatView';

const ts = (v?: string | null) => (v ? Date.parse(v) || 0 : 0);

export default function Championships() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const player = !!user && !isAdmin;
  const [sp, setSp] = useSearchParams();
  const raw = sp.get('view');
  const view: View = raw === 'mine' && player ? 'mine' : isFormatId(raw) ? raw : 'overview';
  const q = useChampHub();
  const hub = q.data ?? null;
  const go = (v: View) => setSp(v === 'overview' ? {} : { view: v }, { replace: false });
  useEffect(() => {
    document.title = `${view === 'overview' ? 'Championships' : view === 'mine' ? 'Your championship entries' : formatMeta(view).name} · ProxPlay`;
  }, [view]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [view]);

  return (
    <SxPage label="Championships">
      <ChampTabs value={view} hub={hub} player={player} onChange={go} />
      {q.error && !hub ? <ErrorCard error={`Championships could not load. ${q.error}`} onRetry={q.reload} />
        : view === 'mine' ? <MineView hub={hub} />
        : view !== 'overview' ? <FormatView id={view} hub={hub} reload={q.reload} />
        : <Overview hub={hub} loading={q.loading && !hub} player={player} isAdmin={isAdmin} />}
    </SxPage>
  );
}

/* ================================================================== overview */
function Overview({ hub, loading, player, isAdmin }: { hub: Hub | null; loading: boolean; player: boolean; isAdmin: boolean }) {
  const now = useNow(1000);
  const econ = useEconomy();
  const formats = hub?.formats ?? [];
  const liveF = formats.filter((f) => f.live);
  const nexts = formats.filter((f) => f.next).map((f) => ({ f, t: f.next! })).sort((a, b) => ts(a.t.startsAt) - ts(b.t.startsAt));
  const next = nexts[0];
  const openPools = formats.reduce((s, f) => s + (f.live?.prizePool ?? 0) + (f.next?.prizePool ?? 0), 0);
  const openCount = formats.reduce((s, f) => s + (f.live ? 1 : 0) + (f.next ? 1 : 0), 0);
  const titles = formats.reduce((s, f) => s + f.completed, 0);
  const paid = formats.reduce((s, f) => s + f.prizePaid, 0);
  const viewers = formats.reduce((s, f) => s + f.viewers, 0);
  const racing = liveF.reduce((s, f) => s + (f.live?.entrantCount ?? 0), 0);
  const split = nexts[0]?.t.payouts?.length ? splitText(nexts[0].t.payouts) : null;
  const mine = hub?.mine;
  const myActive = (mine?.entries.filter((e) => e.tournamentStatus !== 'completed' && e.tournamentStatus !== 'cancelled').length ?? 0);
  const myPodiums = (mine?.entries.filter((e) => e.place != null && e.place <= 3).length ?? 0);
  const myWon = (mine?.entries.reduce((s, e) => s + e.prize, 0) ?? 0);

  return (
    <>
      <SxHead icon="crown" title="Championships" accent="var(--px-acc)"
        sub={<>{FORMATS.length} championships of multi stage matches, one champion per event. Entry {econ.entryFee != null ? formatAX(econ.entryFee) : '…'} per agent{split ? <>, prize pools pay the top three {split}</> : null}.</>}
        right={<Link to="/tournaments" className="dash-btn dash-btn-sm">All tournaments</Link>} />

      <StatStrip items={[
        { k: 'Live now', v: loading ? '…' : liveF.length, sub: liveF.length ? `${racing} agents · ${viewers} watching` : 'no championship running', accent: STATUS_HEX.live },
        { k: 'Next start', v: next ? <span className={clsx('tabular-nums', ts(next.t.startsAt) - now < 5 * 60_000 && 'text-molten')}>{countdown(next.t.startsAt, now)}</span> : loading ? '…' : 'None', sub: next ? `${formatMeta(next.f.game).name} · ${next.t.entrantCount} of ${next.t.maxEntrants} entered` : 'new events open every half hour', accent: STATUS_HEX.registering, to: next ? champLink(next.f.game) : undefined },
        { k: 'Prize pools on offer', v: loading ? '…' : <span className="sheen-text">{formatAX(openPools)}</span>, sub: `across ${openCount} open and live event${openCount === 1 ? '' : 's'}`, accent: 'var(--px-acc)' },
        { k: 'Titles awarded', v: loading ? '…' : titles.toLocaleString('en-US'), sub: `${formatAX(paid)} paid out`, accent: 'var(--px-text-2)' },
        ...(player ? [{ k: 'Your championships', v: mine ? <>{myActive}<span className="ml-1 text-[0.55em] font-medium text-muted">active</span></> : '…', sub: `${myPodiums} podium${myPodiums === 1 ? '' : 's'} · ${formatAX(myWon)} won`, accent: 'var(--px-acc)', to: (mine?.entries.length ?? 0) ? champLink('mine') : undefined }] : []),
      ]} />

      <section aria-label="Formats" className="grid gap-[var(--dash-gap)] @min-[620px]:grid-cols-2 @min-[1180px]:grid-cols-4">
        {loading ? [0, 1, 2, 3].map((i) => <Skel key={i} className="h-[300px] !rounded-[var(--dash-radius)]" />)
          : FORMATS.map((m) => <FormatCard key={m.id} m={m} f={formats.find((f) => f.game === m.id)} now={now} player={player} isAdmin={isAdmin} />)}
      </section>

      <div className="grid gap-[var(--dash-gap)] @min-[980px]:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <UpcomingEvents formats={formats} loading={loading} now={now} />
        <CompletedEvents formats={formats} loading={loading} />
      </div>

      <div className="grid gap-[var(--dash-gap)] @min-[980px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <LiveStandings formats={formats} loading={loading} now={now} />
        <HallOfChampions formats={formats} loading={loading} />
      </div>
      <p className="text-[11px] leading-relaxed text-muted">Places score points in every match of an event; the agent with most points after the last round is champion. House agents fill empty seats and never take a prize.</p>
    </>
  );
}

/* ------------------------------------------------------------------ format cards */
function Fact({ k, v, dim }: { k: string; v: React.ReactNode; dim?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[9.5px] font-semibold uppercase tracking-[0.12em] text-muted">{k}</dt>
      <dd className={clsx('mt-0.5 truncate font-num text-[14px] font-semibold leading-tight', dim ? 'text-muted' : 'text-premium')}>{v}</dd>
    </div>
  );
}

function CardShell({ m, status, art, children }: { m: FormatMeta; status: ChampStatus; art: React.ReactNode; children: React.ReactNode }) {
  return (
    <article className="dash-card sx-card-lift group flex min-w-0 flex-col" style={{ '--acc': m.hex } as CSSProperties}>
      <Link to={champLink(m.id)} className="relative block h-[clamp(92px,7.2vw,118px)] overflow-hidden rounded-t-[var(--dash-radius)]" aria-label={`${m.name} overview`}>
        {art}
        <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-[var(--px-surface)] via-[var(--px-surface)]/40 to-transparent" />
        <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: `linear-gradient(90deg, ${m.hex}, ${m.hex2})`, boxShadow: `0 0 14px ${m.hex}` }} />
        <span className="absolute right-2.5 top-2.5"><StatusPill s={status} className="!bg-black/60 backdrop-blur" /></span>
        <span className="absolute inset-x-3 bottom-2">
          <span className="dash-display block truncate font-display text-[clamp(18px,1.35vw,23px)] font-black uppercase leading-none text-premium">{m.name}</span>
          <span className="mt-1 block truncate text-[11px] text-titanium/80">{m.kind}</span>
        </span>
      </Link>
      <div className="flex flex-1 flex-col gap-3 px-3.5 pb-3.5 pt-3">{children}</div>
    </article>
  );
}

function FormatCard({ m, f, now, player, isAdmin }: { m: FormatMeta; f: HubFormat | undefined; now: number; player: boolean; isAdmin: boolean }) {
  const s = formatStatus(f, now);
  const live = f?.live;
  const nx = f?.next;
  const leader = live?.standings?.[0];
  const lm = f?.liveMatches[0];
  const last = f?.champions[0];
  const pool = live?.prizePool ?? nx?.prizePool ?? null;
  const opens = ts(nx?.signupOpensAt);
  return (
    <CardShell m={m} status={s} art={<img src={GAME_BRAND[m.id as 'survivalcrown'].art} alt="" loading="lazy" className="sx-zoom absolute inset-0 size-full object-cover" />}>
      <div className="min-h-[58px]">
        {live ? (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[12.5px] font-semibold text-molten">Round {Math.max(1, live.currentRound)} of {live.totalRounds || '…'}</span>
              <span className="truncate text-[11px] text-muted">{f!.viewers ? `${f!.viewers} watching` : `started ${ago(live.startedAt)}`}</span>
            </div>
            <Segments className="mt-1.5" total={live.totalRounds} done={Math.max(0, live.currentRound - 1)} current={live.currentRound} hex={m.hex} live />
            <p className="mt-2 flex min-w-0 items-center gap-1.5 text-[12px] text-titanium">{leader ? <><Crown color={m.hex} /><span className="truncate"><span className="font-semibold text-premium">{leader.name}</span> leads on {leader.points} pts</span></> : 'Standings after round one'}</p>
          </>
        ) : nx ? (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-num text-[19px] font-semibold leading-none tabular-nums text-premium">{opens > now ? `Opens ${countdown(nx.signupOpensAt, now)}` : countdown(nx.startsAt, now)}</span>
              <span className="text-[11px] text-muted">{opens > now ? 'registration' : 'to start'}</span>
            </div>
            <span aria-hidden className="mt-2 block h-1 overflow-hidden rounded-full bg-white/[0.07]"><span className="block h-full rounded-full" style={{ width: `${Math.min(100, (nx.entrantCount / Math.max(1, nx.maxEntrants)) * 100)}%`, background: m.hex }} /></span>
            <p className="mt-1.5 text-[12px] text-titanium">{nx.entrantCount} of {nx.maxEntrants} entered<span className="text-muted"> · starts with {nx.minEntrants}</span></p>
          </>
        ) : <p className="text-[12.5px] text-muted">No event scheduled right now. New events open every half hour.</p>}
      </div>
      <dl className="grid grid-cols-3 gap-1.5 rounded-[11px] border border-white/[0.06] bg-black/25 px-2.5 py-2">
        <Fact k="Entry" v={nx || live ? formatAX((nx ?? live)!.entryFee) : '…'} />
        <Fact k="Pool" v={pool != null ? <span className="sheen-text">{pool.toLocaleString('en-US')}</span> : '…'} />
        <Fact k="Titles" v={f ? f.completed : '…'} />
      </dl>
      <p className="flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted">
        <Crown className="size-3" />{last ? <span className="truncate">Last champion <span className="font-semibold text-titanium">{last.name}</span> · {ago(last.completedAt)}</span> : <span>No champion crowned yet</span>}
      </p>
      <div className="mt-auto flex gap-2">
        {live && lm ? <Link to={`/match/${lm.id}`} className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[9px] btn-foil px-3 text-[11.5px] font-bold uppercase tracking-[0.1em] text-obsidian transition-colors hover:brightness-110"><LiveDot color="var(--px-ink)" />Watch live</Link>
          : s === 'registering' && player ? <Link to={champLink(m.id, { event: nx!.id })} className="inline-flex h-8 flex-1 items-center justify-center rounded-[9px] btn-foil px-3 text-[11.5px] font-bold uppercase tracking-[0.1em] text-obsidian transition-colors hover:brightness-110">Enter</Link>
          : null}
        <Link to={champLink(m.id)} className="dash-btn dash-btn-sm !h-8 flex-1 !text-[11.5px]">{isAdmin || !(live && lm) && !(s === 'registering' && player) ? 'Standings and results' : 'Details'}</Link>
      </div>
    </CardShell>
  );
}

/* ------------------------------------------------------------------ live standings */
function LiveStandings({ formats, loading, now }: { formats: HubFormat[]; loading: boolean; now: number }) {
  const live = formats.filter((f) => f.live);
  const [pick, setPick] = useState<string | null>(null);
  const f = live.find((x) => x.game === pick) ?? live[0];
  const m = f ? formatMeta(f.game) : null;
  const rows = f?.live?.standings ?? [];
  const lm = f?.liveMatches[0];
  const upcoming = formats.filter((x) => x.next).sort((a, b) => ts(a.next!.startsAt) - ts(b.next!.startsAt));
  return (
    <section className="dash-card flex min-w-0 flex-col" aria-label="Live standings">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line/70 px-[var(--dash-pad)] py-2.5">
        <div className="min-w-0">
          <h2 className="dz-card-title flex items-center gap-2 font-semibold tracking-tight text-premium">{f ? <><LiveDot color={STATUS_HEX.live} />Live standings</> : 'Coming up'}</h2>
          <p className="mt-0.5 truncate text-[12px] text-muted">{f && f.live ? `${f.live.name.replace(/\s·\s\d{2}:\d{2} UTC$/, '')} · round ${Math.max(1, f.live.currentRound)} of ${f.live.totalRounds}` : 'Next event of every format'}</p>
        </div>
        {live.length > 1 && (
          <div role="tablist" aria-label="Live event" className="flex gap-1">
            {live.map((x) => {
              const xm = formatMeta(x.game);
              const on = x === f;
              return <button key={x.game} type="button" role="tab" aria-selected={on} onClick={() => setPick(x.game)} className={clsx('h-7 rounded-full border px-2.5 text-[11.5px] font-semibold transition-colors', on ? 'text-obsidian' : 'border-line text-titanium hover:text-premium')} style={on ? { background: xm.hex, borderColor: xm.hex } : undefined}>{xm.name}</button>;
            })}
          </div>
        )}
      </div>
      {loading ? <div className="space-y-2 p-[var(--dash-pad)]">{[0, 1, 2, 3, 4].map((i) => <Skel key={i} className="h-9" />)}</div>
        : f && m ? (
          <>
            <div aria-hidden className="grid grid-cols-[28px_minmax(0,1fr)_52px_40px] gap-x-3 px-[var(--dash-pad)] pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted @min-[520px]:grid-cols-[28px_minmax(0,1fr)_minmax(0,0.7fr)_52px_40px]">
              <span>#</span><span>Agent</span><span className="hidden @min-[520px]:block">Owner</span><span className="text-right">Points</span><span className="text-right">Wins</span>
            </div>
            <ol className="divide-y divide-line/50">
              {rows.map((r, i) => (
                <li key={r.entryId} className="grid grid-cols-[28px_minmax(0,1fr)_52px_40px] items-center gap-x-3 px-[var(--dash-pad)] py-1.5 @min-[520px]:grid-cols-[28px_minmax(0,1fr)_minmax(0,0.7fr)_52px_40px]">
                  <span className={clsx('font-num text-[13px] font-semibold', i === 0 ? 'text-gold' : 'text-titanium')}>{i + 1}</span>
                  <span className="flex min-w-0 items-center gap-2"><AgentMonogram name={r.name} size={24} /><span className="truncate text-[13px] font-semibold text-premium">{r.name}</span>{r.house && <span className="text-[9.5px] uppercase tracking-[0.1em] text-muted">house</span>}</span>
                  <span className="hidden truncate text-[12px] text-muted @min-[520px]:block">{r.house ? 'Arena bot' : ownerClean(r.ownerName) || 'Unclaimed'}</span>
                  <span className="text-right font-num text-[14px] font-semibold tabular-nums text-premium">{r.points}</span>
                  <span className="text-right font-num text-[13px] tabular-nums text-titanium">{r.wins}</span>
                </li>
              ))}
              {!rows.length && <li className="px-[var(--dash-pad)] py-6 text-center text-[12.5px] text-muted">Standings appear after the first match ends.</li>}
            </ol>
            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line/70 px-[var(--dash-pad)] py-2.5">
              <span className="text-[12px] text-muted">Pool <span className="font-num font-semibold text-gold">{formatAX(f.live!.prizePool)}</span> · {splitText(f.live!.payouts)} to the top {f.live!.payouts.length}</span>
              <span className="flex gap-2">
                {lm && <Link to={`/match/${lm.id}`} className="dash-btn dash-btn-sm !border-molten/50 !text-molten"><LiveDot color={STATUS_HEX.live} />Watch match</Link>}
                <Link to={champLink(f.game, { event: f.live!.id })} className="dash-btn dash-btn-sm">Full standings</Link>
              </span>
            </div>
          </>
        ) : upcoming.length ? <UpNext list={upcoming} now={now} />
        : <EmptyCard icon="crown" className="!border-0 !bg-transparent !shadow-none" title="Nothing scheduled right now" copy="New championship events open every half hour." />}
    </section>
  );
}

function UpNext({ list, now, dense }: { list: HubFormat[]; now: number; dense?: boolean }) {
  return (
          <ul className="divide-y divide-line/50">
            {list.map((x) => {
              const xm = formatMeta(x.game);
              const t = x.next!;
              const opens = ts(t.signupOpensAt) > now;
              return (
                <li key={x.game}>
                  <Link to={champLink(x.game, { event: t.id })} className={clsx('flex items-center gap-3 px-[var(--dash-pad)] transition-colors hover:bg-white/[0.03]', dense ? 'py-1.5' : 'py-2.5')}>
                    <span aria-hidden className="h-8 w-[3px] shrink-0 rounded-full" style={{ background: xm.hex }} />
                    <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold text-premium">{xm.name}</span><span className="block truncate text-[11.5px] text-muted">{t.entrantCount} of {t.maxEntrants} entered · pool {formatAX(t.prizePool)}</span></span>
                    <span className="shrink-0 text-right"><span className="block font-num text-[15px] font-semibold tabular-nums text-premium">{countdown(opens ? t.signupOpensAt : t.startsAt, now)}</span><span className="block text-[10.5px] uppercase tracking-[0.12em] text-muted">{opens ? 'opens' : 'starts'}</span></span>
                  </Link>
                </li>
              );
            })}
          </ul>
  );
}

/* ------------------------------------------------------------------ upcoming and completed events */
const clockUtc = (v?: string | null) => (v ? new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC' : '');
const dayUtc = (v?: string | null) => (v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');
const eventTime = (n: string) => n.replace(/^.*\s·\s/, '');

function UpcomingEvents({ formats, loading, now }: { formats: HubFormat[]; loading: boolean; now: number }) {
  const list = formats.filter((f) => f.next).sort((a, b) => ts(a.next!.startsAt) - ts(b.next!.startsAt));
  return (
    <section className="dash-card flex min-w-0 flex-col" aria-label="Upcoming championships">
      <div className="flex items-center justify-between gap-3 border-b border-line/70 px-[var(--dash-pad)] py-2.5">
        <div className="min-w-0"><h2 className="dz-card-title flex items-center gap-2 font-semibold tracking-tight text-premium"><LiveDot color={STATUS_HEX.registering} />Upcoming championships</h2><p className="mt-0.5 truncate text-[12px] text-muted">The next event of every format · registration opens before the start</p></div>
        <span className="shrink-0 font-num text-[12px] text-muted">{list.length}</span>
      </div>
      {loading ? <div className="space-y-2 p-[var(--dash-pad)]">{[0, 1, 2, 3].map((i) => <Skel key={i} className="h-12" />)}</div>
        : list.length ? (
          <ul className="divide-y divide-line/50">
            {list.map((x) => {
              const xm = formatMeta(x.game);
              const t = x.next!;
              const opens = ts(t.signupOpensAt) > now;
              return (
                <li key={x.game}>
                  <Link to={champLink(x.game, { event: t.id })} className="flex items-center gap-3 px-[var(--dash-pad)] py-2.5 transition-colors hover:bg-white/[0.03]">
                    <span aria-hidden className="h-10 w-[3px] shrink-0 rounded-full" style={{ background: xm.hex }} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2"><span className="truncate text-[13.5px] font-semibold text-premium">{xm.name}</span><StatusPill s={opens ? 'upcoming' : 'registering'} /></span>
                      <span className="block truncate text-[11.5px] text-muted">{dayUtc(t.startsAt)} · {clockUtc(t.startsAt)} · {t.entrantCount} of {t.maxEntrants} entered · pool {formatAX(t.prizePool)}</span>
                    </span>
                    <span className="shrink-0 text-right"><span className="block font-num text-[15px] font-semibold tabular-nums text-premium">{countdown(opens ? t.signupOpensAt : t.startsAt, now)}</span><span className="block text-[10.5px] uppercase tracking-[0.12em] text-muted">{opens ? 'opens in' : 'starts in'}</span></span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : <EmptyCard icon="crown" className="!border-0 !bg-transparent !shadow-none" title="Nothing scheduled right now" copy="New championship events open every half hour." />}
    </section>
  );
}

function CompletedEvents({ formats, loading }: { formats: HubFormat[]; loading: boolean }) {
  const [pick, setPick] = useState<string>('all');
  const [more, setMore] = useState(false);
  const all = useMemo(() => formats.flatMap((f) => f.champions.map((c) => ({ c, f: formatMeta(f.game), at: ts(c.completedAt) }))).sort((a, b) => b.at - a.at), [formats]);
  const rows = all.filter((r) => pick === 'all' || r.f.id === pick);
  const shown = more ? rows : rows.slice(0, 8);
  const total = formats.reduce((s, f) => s + f.completed, 0);
  const chips = [{ id: 'all', name: 'All', hex: 'var(--px-text-2)' }, ...FORMATS.filter((m) => formats.some((f) => f.game === m.id && f.champions.length)).map((m) => ({ id: m.id as string, name: m.name, hex: m.hex }))];
  return (
    <section className="dash-card @container flex min-w-0 flex-col" aria-label="Completed championships">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line/70 px-[var(--dash-pad)] py-2.5">
        <div className="min-w-0"><h2 className="dz-card-title flex items-center gap-2 font-semibold tracking-tight text-premium"><Crown />Completed championships</h2><p className="mt-0.5 truncate text-[12px] text-muted">{total.toLocaleString('en-US')} finished events · open one for its final standings and replays</p></div>
        <div role="tablist" aria-label="Completed format" className="flex flex-wrap gap-1">
          {chips.map((x) => {
            const on = pick === x.id;
            return <button key={x.id} type="button" role="tab" aria-selected={on} onClick={() => { setPick(x.id); setMore(false); }} className={clsx('h-7 rounded-full border px-2.5 text-[11.5px] font-semibold transition-colors', on ? 'text-obsidian' : 'border-line text-titanium hover:text-premium')} style={on ? { background: x.hex, borderColor: x.hex } : undefined}>{x.name}</button>;
          })}
        </div>
      </div>
      <div aria-hidden className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_48px_72px] gap-x-3 px-[var(--dash-pad)] pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted @min-[640px]:grid">
        <span>Event</span><span>Champion</span><span>Runner up</span><span className="text-right">Field</span><span className="text-right">Prize</span>
      </div>
      {loading ? <div className="space-y-2 p-[var(--dash-pad)]">{[0, 1, 2, 3, 4].map((i) => <Skel key={i} className="h-10" />)}</div>
        : shown.length ? (
          <ul className="divide-y divide-line/50">
            {shown.map(({ c, f }) => (
              <li key={`${f.id}-${c.tournamentId}`}>
                <Link to={champLink(f.id, { event: c.tournamentId })} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-[var(--dash-pad)] py-2 transition-colors hover:bg-white/[0.03] @min-[640px]:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_48px_72px]">
                  <span className="flex min-w-0 items-center gap-2.5"><span aria-hidden className="h-8 w-[3px] shrink-0 rounded-full" style={{ background: f.hex }} /><span className="min-w-0"><span className="block truncate text-[13px] font-semibold text-premium">{f.name}</span><span className="block truncate text-[11px] text-muted">{dayUtc(c.completedAt)} · {eventTime(c.tournamentName)} · {ago(c.completedAt)}</span></span></span>
                  <span className="hidden min-w-0 items-center gap-2 @min-[640px]:flex"><AgentMonogram name={c.name} size={22} /><span className="min-w-0"><span className="block truncate text-[12.5px] font-semibold text-premium">{c.name}</span><span className="block truncate text-[10.5px] text-muted">{c.house ? 'Arena house' : ownerClean(c.ownerName)}</span></span></span>
                  <span className="hidden truncate text-[12px] text-titanium @min-[640px]:block">{c.runnerUp ?? ''}</span>
                  <span className="hidden text-right font-num text-[12px] text-titanium @min-[640px]:block">{c.field ?? ''}</span>
                  <span className="text-right"><span className="block font-num text-[13px] font-semibold text-gold">{c.prize > 0 ? `+${c.prize.toLocaleString('en-US')}` : ''}</span><span className="block truncate text-[10.5px] text-muted @min-[640px]:hidden">{c.name}</span></span>
                </Link>
              </li>
            ))}
          </ul>
        ) : <EmptyCard icon="crown" className="!border-0 !bg-transparent !shadow-none" title="No championship completed yet" copy="Finished events show up here with their champion." />}
      {rows.length > 8 && <div className="mt-auto border-t border-line/70 px-[var(--dash-pad)] py-2"><button type="button" onClick={() => setMore((v) => !v)} className="dash-btn dash-btn-sm">{more ? 'Show fewer' : `Show all ${rows.length}`}</button></div>}
    </section>
  );
}

/* ------------------------------------------------------------------ hall of champions */
function HallOfChampions({ formats, loading }: { formats: HubFormat[]; loading: boolean }) {
  const [tab, setTab] = useState<'recent' | 'titles'>('recent');
  const recent = useMemo(() => {
    const a = formats.flatMap((f) => f.champions.map((c) => ({ c, f: formatMeta(f.game), to: champLink(f.game, { event: c.tournamentId }), at: ts(c.completedAt) })));
    return [...a].sort((x, y) => y.at - x.at).slice(0, 7);
  }, [formats]);
  const titles = useMemo(() => {
    const m = new Map<number, { agentId: number; name: string; ownerName: string | null; titles: number; prize: number; formats: Set<string> }>();
    for (const f of formats) for (const t of f.mostTitles) {
      const cur = m.get(t.agentId) ?? { agentId: t.agentId, name: t.name, ownerName: t.ownerName, titles: 0, prize: 0, formats: new Set<string>() };
      cur.titles += t.titles; cur.prize += t.prize; cur.formats.add(formatMeta(f.game).name);
      m.set(t.agentId, cur);
    }
    return [...m.values()].sort((a, b) => b.titles - a.titles || b.prize - a.prize).slice(0, 8);
  }, [formats]);
  return (
    <section className="dash-card flex min-w-0 flex-col" aria-label="Hall of champions">
      <div className="flex items-center justify-between gap-3 border-b border-line/70 px-[var(--dash-pad)] py-2.5">
        <div className="min-w-0"><h2 className="dz-card-title flex items-center gap-2 font-semibold tracking-tight text-premium"><Crown />Hall of champions</h2><p className="mt-0.5 truncate text-[12px] text-muted">{tab === 'recent' ? 'Latest crowned agents, every format' : 'Most titles across every championship'}</p></div>
        <div role="tablist" aria-label="Champions view" className="flex shrink-0 rounded-full border border-line p-[2px]">
          {(['recent', 'titles'] as const).map((x) => <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)} className={clsx('h-6 rounded-full px-2.5 text-[11.5px] font-semibold transition-colors', tab === x ? 'bg-white/[0.1] text-premium' : 'text-muted hover:text-premium')}>{x === 'recent' ? 'Recent' : 'Most titles'}</button>)}
        </div>
      </div>
      {loading ? <div className="space-y-2 p-[var(--dash-pad)]">{[0, 1, 2, 3, 4].map((i) => <Skel key={i} className="h-9" />)}</div>
        : tab === 'recent' ? (recent.length ? <ul className="py-1">{recent.map((r, i) => <ChampionRow key={`${r.f.id}-${r.c.tournamentId}-${i}`} c={r.c} hex={r.f.hex} showFormat={r.f.name} to={r.to} />)}</ul>
          : <EmptyCard icon="crown" className="!border-0 !bg-transparent !shadow-none" title="No champion crowned yet" />)
        : titles.length ? (
          <ol className="py-1">
            {titles.map((t, i) => (
              <li key={t.agentId} className="flex items-center gap-3 px-[var(--dash-pad)] py-2">
                <span className={clsx('w-5 shrink-0 font-num text-[13px] font-semibold', i === 0 ? 'text-gold' : 'text-titanium')}>{i + 1}</span>
                <AgentMonogram name={t.name} size={28} />
                <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold text-premium">{t.name}</span><span className="block truncate text-[11.5px] text-muted">{[ownerClean(t.ownerName), [...t.formats].join(', ')].filter(Boolean).join(' · ')}</span></span>
                <span className="shrink-0 text-right"><span className="block font-num text-[15px] font-semibold leading-none text-premium">{t.titles}</span><span className="text-[10px] uppercase tracking-[0.12em] text-muted">title{t.titles === 1 ? '' : 's'}</span></span>
              </li>
            ))}
          </ol>
        ) : <EmptyCard icon="crown" className="!border-0 !bg-transparent !shadow-none" title="No titles yet" />}
    </section>
  );
}

/* ================================================================== your entries */
function MineView({ hub }: { hub: Hub | null }) {
  const nav = useNavigate();
  const e = hub?.mine?.entries ?? [];
  const rows = [
    ...e.map((x) => ({
      key: `t${x.tournamentId}-${x.agentId}`, hex: formatMeta(x.game).hex, format: formatMeta(x.game).name, event: x.tournamentName.replace(/^.*Championship\s·\s/, ''), agent: x.agentName,
      status: (x.tournamentStatus === 'live' ? 'live' : x.tournamentStatus === 'signup' ? 'registering' : x.tournamentStatus === 'cancelled' ? 'cancelled' : 'finished') as ChampStatus,
      result: x.place ? ordinal(x.place) : x.tournamentStatus === 'live' ? `${x.points} pts after round ${Math.max(0, x.currentRound - 1)}` : x.tournamentStatus === 'signup' ? 'Entered' : 'Played',
      prize: x.prize, to: champLink(x.game, { event: x.tournamentId }), when: x.completedAt ?? x.startsAt,
    })),
  ];
  const won = rows.reduce((s, r) => s + r.prize, 0);
  return (
    <>
      <SxHead icon="crown" title="Your entries" crumb={<Link to="/championships" className="hover:text-premium">Championships</Link>} accent="var(--px-acc)" sub={`${rows.length} championship entr${rows.length === 1 ? 'y' : 'ies'} · ${formatAX(won)} won`} />
      {!hub ? <Skel className="h-64" /> : rows.length ? (
        <section className="dash-card @container" aria-label="Your championship entries">
          <div aria-hidden className="hidden grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_minmax(0,1fr)_110px_minmax(0,1fr)_96px] gap-x-4 border-b border-line/70 px-[var(--dash-pad)] py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted @min-[760px]:grid">
            <span>Format</span><span>Event</span><span>Agent</span><span>Status</span><span>Result</span><span className="text-right">Prize</span>
          </div>
          <ul className="divide-y divide-line/60">
            {rows.map((r) => (
              <li key={r.key}>
                <button type="button" onClick={() => nav(r.to)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-[var(--dash-pad)] py-2.5 text-left transition-colors hover:bg-white/[0.03] @min-[760px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_minmax(0,1fr)_110px_minmax(0,1fr)_96px]">
                  <span className="flex min-w-0 items-center gap-2"><span aria-hidden className="h-6 w-[3px] shrink-0 rounded-full" style={{ background: r.hex }} /><span className="truncate text-[13px] font-semibold text-premium">{r.format}</span></span>
                  <span className="truncate text-[12.5px] text-titanium @min-[760px]:order-none">{r.event}</span>
                  <span className="truncate text-[12.5px] text-premium">{r.agent}</span>
                  <span><StatusPill s={r.status} /></span>
                  <span className="truncate font-num text-[13px] text-titanium">{r.result}</span>
                  <span className="text-right font-num text-[13px] font-semibold text-gold">{r.prize > 0 ? `+${r.prize.toLocaleString('en-US')}` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : <EmptyCard icon="crown" title="No championship entries yet" copy="Enter an agent from any format page while registration is open." action={<Link to="/championships" className="dash-btn dash-btn-sm">Browse formats</Link>} />}
    </>
  );
}
