/**
 * /tournaments: Live, Registration open, Upcoming and Completed cups (plus the player's own entries) as one dense board.
 * Every figure comes from /tournaments (pool, payouts, entrants, times), /tournaments/mine (the player's entries) and
 * /site (the configured entry fee). Rows register in place (two step) when the player has exactly one free agent.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { GAME_BRAND, GAME_IDS, gameShort, isGameId, modeLabel, useGames, type GameId } from '../../lib/games';
import { FORMAT_NAME, formatAX, normAgents, normTournaments, relTime, useCredits, usePoll, type Agent, type Tournament } from '../../lib/arena';
import { useAuth } from '../../lib/auth';
import { DashTopSlot, PillTabs } from '../../components/dash/DashShell';
import { EmptyCard, ErrorCard, GameThumb, LiveDot, Pill, Skel, StatStrip, SxHead, SxPage, SxSelect, TabCount, ToggleChip, modeTag, ordinal, useEconomy } from '../../components/sections/kit';
import { QuickRegister, STATUS_TONE, Tick, capOf, countdown, isDone, isLive, isOpen, isUpcoming, payoutsOf, prizeTable, splitText, useNow, type MyEntry } from './Board';

type Tab = 'live' | 'open' | 'upcoming' | 'completed' | 'mine';
const TABS: Tab[] = ['live', 'open', 'upcoming', 'completed', 'mine'];
const TAB_LABEL: Record<Tab, string> = { live: 'Live', open: 'Registration open', upcoming: 'Upcoming', completed: 'Completed', mine: 'Your entries' };
const PAGE = 25;
const ts = (v?: string | null) => (v ? Date.parse(v) || 0 : 0);
const clock = (v?: string | null) => (v ? new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');

function When({ t, now }: { t: Tournament; now: number }) {
  if (isLive(t)) {
    const r = t.raw?.currentRound, n = t.raw?.totalRounds;
    return <span className="min-w-0"><span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-molten"><LiveDot color="var(--px-acc)" />{r && n ? `Round ${r} of ${n}` : 'In progress'}</span><span className="block truncate text-[11px] text-muted">started {relTime(t.raw?.startedAt ?? t.startsAt)}</span></span>;
  }
  if (t.status === 'cancelled') return <span className="min-w-0"><span className="block text-[12.5px] font-semibold text-red-300">Cancelled</span><span className="block truncate text-[11px] text-muted">{t.cancelReason ?? 'entries refunded'}</span></span>;
  if (isDone(t)) {
    const w = t.raw?.winner?.name;
    return <span className="min-w-0"><span className="flex items-center gap-1.5 truncate text-[12.5px] font-semibold text-premium">{w ? <><Trophy />{w}</> : <span className="text-muted">No winner recorded</span>}</span><span className="block truncate text-[11px] text-muted">ended {relTime(t.raw?.completedAt ?? t.startsAt)}</span></span>;
  }
  const soon = t.startsAt && ts(t.startsAt) - now < 5 * 60_000;
  const opens = ts(t.raw?.signupOpensAt);
  return (
    <span className="min-w-0">
      <span className={clsx('block font-num text-[15px] font-semibold leading-tight tabular-nums', soon ? 'text-molten' : 'text-premium')}>{opens > now ? `Opens in ${countdown(t.raw.signupOpensAt, now)}` : `Starts in ${countdown(t.startsAt, now)}`}</span>
      <span className="block truncate text-[11px] text-muted">{t.startsAt ? `at ${clock(t.startsAt)}` : 'start to be announced'}</span>
    </span>
  );
}
const Trophy = () => <svg viewBox="0 0 16 16" className="size-3.5 shrink-0 text-gold" aria-hidden><path d="M4 2h8v3.5a4 4 0 0 1-8 0zM6.5 10.5h3V13h2v1.5h-7V13h2z" fill="currentColor" /></svg>;

function Seats({ t }: { t: Tournament }) {
  const cap = capOf(t);
  const pct = cap ? Math.min(100, (t.entrantCount / cap) * 100) : 0;
  const hex = isGameId(t.game) ? GAME_BRAND[t.game as GameId].hex : 'var(--px-text-2)';
  return (
    <span className="block min-w-0">
      <span className="flex items-baseline justify-between gap-2 font-num text-[13.5px] font-semibold text-premium">{t.entrantCount}{cap ? <span className="text-[11.5px] font-normal text-muted"> / {cap}</span> : null}{cap && isUpcoming(t) ? <span className="ml-auto text-[10.5px] font-sans font-medium text-muted">{cap - t.entrantCount > 0 ? `${cap - t.entrantCount} left` : 'Full'}</span> : null}</span>
      {cap ? <span aria-hidden className="mt-1 block h-1 overflow-hidden rounded-full bg-white/[0.07]"><span className="block h-full rounded-full" style={{ width: `${pct}%`, background: hex }} /></span> : null}
    </span>
  );
}

function Prize({ t }: { t: Tournament }) {
  const rows = prizeTable(t);
  return (
    <span className="block min-w-0">
      <span className="block font-num text-[15px] font-semibold leading-tight text-gold">{t.prizePool != null ? formatAX(t.prizePool) : 'N/A'}</span>
      {rows.length > 0 && <span className="block truncate text-[11px] text-muted" title={rows.map((r) => `${ordinal(r.place)} ${r.amount != null ? formatAX(r.amount) : ''}`).join(', ')}>{rows.map((r) => (r.amount != null ? r.amount.toLocaleString('en-US') : '…')).join(' · ')} to the top {rows.length}</span>}
    </span>
  );
}

function Action({ t, now, agents, mine, fee, balance, signedIn, isAdmin, reload }: { t: Tournament; now: number; agents: Agent[]; mine: MyEntry[]; fee: number | null; balance: number | null; signedIn: boolean; isAdmin: boolean; reload: () => void }) {
  const cls = 'inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-[9px] border border-line px-3 text-[12px] font-semibold text-titanium transition-colors hover:border-titanium/40 hover:text-premium';
  if (isLive(t)) return <Link to={`/tournaments/${t.id}`} className={clsx(cls, '!border-molten/50 !text-molten')}>Watch</Link>;
  if (isDone(t)) return <Link to={`/tournaments/${t.id}`} className={cls}>Results</Link>;
  if (!isAdmin && isOpen(t, now)) return <QuickRegister t={t} agents={agents} mine={mine} fee={fee} balance={balance} signedIn={signedIn} onDone={reload} />;
  return <Link to={`/tournaments/${t.id}`} className={cls}>View</Link>;
}

function MyBadge({ entries, t }: { entries: MyEntry[]; t: Tournament }) {
  if (!entries.length) return null;
  const e = entries.find((x) => x.place != null) ?? entries[0];
  const won = isDone(t) && e.place === 1;
  const text = isDone(t) ? (e.place ? `${e.agentName} ${ordinal(e.place)}${e.prize > 0 ? ` · +${e.prize.toLocaleString('en-US')} IDLE` : ''}` : `${e.agentName} played`) : isLive(t) ? `${e.agentName} is playing` : `${entries.map((x) => x.agentName).join(', ')} entered`;
  return <span className={clsx('inline-flex max-w-full items-center gap-1 truncate rounded-full px-2 py-0.5 text-[10.5px] font-semibold', won ? 'bg-gold text-obsidian' : 'bg-gold/[0.12] text-gold')}><Tick /><span className="truncate">{text}</span></span>;
}

interface Ctx { agents: Agent[]; mine: MyEntry[]; fee: number | null; balance: number | null; signedIn: boolean; isAdmin: boolean; reload: () => void }
const COLS = '@min-[900px]:grid-cols-[minmax(0,2.5fr)_minmax(0,0.85fr)_minmax(88px,0.75fr)_56px_minmax(0,1.15fr)_minmax(0,1.05fr)_112px]';

function CupLine({ t, now, entries, mode, ctx }: { t: Tournament; now: number; entries: MyEntry[]; mode: string; ctx: Ctx }) {
  const b = isGameId(t.game) ? GAME_BRAND[t.game as GameId] : null;
  const rest = { ...ctx, fee: t.entryFee ?? ctx.fee };
  const tone = isLive(t) ? STATUS_TONE.live : t.status === 'cancelled' ? STATUS_TONE.cancelled : isDone(t) ? STATUS_TONE.done : isOpen(t, now) ? STATUS_TONE.open : STATUS_TONE.upcoming;
  const label = isLive(t) ? 'Live' : t.status === 'cancelled' ? 'Cancelled' : isDone(t) ? 'Completed' : isOpen(t, now) ? 'Open' : capOf(t) != null && t.entrantCount >= (capOf(t) ?? 0) ? 'Full' : 'Upcoming';
  const fmt = FORMAT_NAME[t.format] ?? t.format;
  return (
    <li className={clsx('relative transition-colors hover:bg-white/[0.025]', entries.length > 0 && 'bg-gold/[0.03]')}>
      <span aria-hidden className="absolute inset-y-0 left-0 w-[3px]" style={{ background: b?.hex ?? 'var(--px-muted)' }} />
      {/* wide: one table row */}
      <div className={clsx('hidden items-center gap-x-4 px-[var(--dash-pad)] py-2.5 @min-[900px]:grid', COLS)}>
        <Link to={`/tournaments/${t.id}`} className="flex min-w-0 items-center gap-3 rounded-[8px]">
          <GameThumb game={t.game} size={38} />
          <span className="min-w-0">
            <span className="flex min-w-0 items-center gap-2"><span className="truncate text-[13.5px] font-semibold text-premium" title={t.name}>{t.name}</span></span>
            <span className="mt-0.5 flex min-w-0 items-center gap-2 text-[11.5px] text-muted"><span className="truncate">{gameShort(t.game)} · {mode}</span>{entries.length > 0 && <MyBadge entries={entries} t={t} />}</span>
          </span>
        </Link>
        <span className="min-w-0"><Pill color={tone} className="mb-1">{label}</Pill><span className="block truncate text-[11.5px] text-muted">{fmt}</span></span>
        <Seats t={t} />
        <span className="font-num text-[13.5px] font-semibold text-premium">{t.entryFee ? t.entryFee.toLocaleString('en-US') : 'Free'}</span>
        <Prize t={t} />
        <When t={t} now={now} />
        <span className="flex justify-end"><Action t={t} now={now} {...rest} /></span>
      </div>
      {/* narrow: a two line card */}
      <div className="space-y-2 px-4 py-3 @min-[900px]:hidden">
        <div className="flex items-start gap-3">
          <GameThumb game={t.game} size={40} />
          <Link to={`/tournaments/${t.id}`} className="min-w-0 flex-1">
            <span className="line-clamp-2 text-[13.5px] font-semibold leading-snug text-premium">{t.name}</span>
            <span className="block truncate text-[11.5px] text-muted">{gameShort(t.game)} · {mode} · {fmt}</span>
          </Link>
          <Pill color={tone}>{label}</Pill>
        </div>
        {entries.length > 0 && <MyBadge entries={entries} t={t} />}
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)] items-end gap-3">
          <Prize t={t} />
          <When t={t} now={now} />
          <Seats t={t} />
        </div>
        <div className="flex items-center justify-between gap-3"><span className="text-[11.5px] text-muted">Entry {t.entryFee ? formatAX(t.entryFee) : 'free'}</span><Action t={t} now={now} {...rest} /></div>
      </div>
    </li>
  );
}

export default function Tournaments() {
  const { user } = useAuth();
  const signedIn = !!user;
  const isAdmin = user?.role === 'admin';
  const player = signedIn && !isAdmin;
  const [sp, setSp] = useSearchParams();
  const game = isGameId(sp.get('game')) ? sp.get('game')! : 'all';
  const onlyMine = sp.get('mine') === '1';
  const q = usePoll<any>('/tournaments?limit=200', 15000);
  const mineQ = usePoll<MyEntry[]>(player ? '/tournaments/mine' : null, 20000);
  const agentsQ = usePoll<any>(player ? '/agents/mine' : null, 60000);
  const credits = useCredits(player);
  const econ = useEconomy();
  const now = useNow(1000);
  const [shown, setShown] = useState(PAGE);
  useEffect(() => { document.title = 'Tournaments · ProxPlay'; }, []);

  const all = useMemo(() => normTournaments(q.data), [q.data]);
  const mine = useMemo(() => (Array.isArray(mineQ.data) ? mineQ.data : []), [mineQ.data]);
  const agents = useMemo(() => normAgents(agentsQ.data), [agentsQ.data]);
  const mineBy = useMemo(() => { const m = new Map<string, MyEntry[]>(); for (const e of mine) { const k = String(e.tournamentId); m.set(k, [...(m.get(k) ?? []), e]); } return m; }, [mine]);
  const reload = () => { q.reload(); mineQ.reload(); };
  const { games } = useGames();
  const modeText = (t: Tournament) => { const m = games.find((g) => g.id === t.game)?.modes.find((x) => x.id === t.mode); return m ? modeTag(m) : modeLabel(t.game, t.mode); };
  const ctx: Ctx = { agents, mine, fee: econ.entryFee, balance: credits.balance, signedIn, isAdmin, reload };

  const pass = (t: Tournament) => (game === 'all' || t.game === game) && (!onlyMine || mineBy.has(String(t.id)));
  const lists: Record<Tab, Tournament[]> = {
    live: all.filter(isLive).sort((a, b) => ts(a.raw?.startedAt ?? a.startsAt) - ts(b.raw?.startedAt ?? b.startsAt)),
    open: all.filter((t) => isOpen(t, now)).sort((a, b) => ts(a.startsAt) - ts(b.startsAt)),
    upcoming: all.filter(isUpcoming).sort((a, b) => ts(a.startsAt) - ts(b.startsAt)),
    completed: all.filter(isDone).sort((a, b) => ts(b.raw?.completedAt ?? b.startsAt) - ts(a.raw?.completedAt ?? a.startsAt)),
    mine: all.filter((t) => mineBy.has(String(t.id))).sort((a, b) => Number(isDone(a)) - Number(isDone(b)) || (isDone(a) ? ts(b.raw?.completedAt) - ts(a.raw?.completedAt) : ts(a.startsAt) - ts(b.startsAt))),
  };
  const tabs = TABS.filter((x) => x !== 'mine' || (player && mine.length > 0));
  const raw = sp.get('tab') as Tab | null;
  const tab: Tab = raw && tabs.includes(raw) ? raw : lists.live.length ? 'live' : 'open';
  const setTab = (v: Tab) => { const p = new URLSearchParams(sp); p.set('tab', v); setSp(p, { replace: true }); setShown(PAGE); };
  const set = (k: string, v: string, def: string) => { const p = new URLSearchParams(sp); if (v === def) p.delete(k); else p.set(k, v); setSp(p, { replace: true }); setShown(PAGE); };
  const list = lists[tab].filter(pass);
  const page = list.slice(0, shown);

  const next = lists.open[0] ?? lists.upcoming[0];
  const split = (() => { const c = new Map<string, number>(); for (const t of all) { const s = splitText(payoutsOf(t)); if (s) c.set(s, (c.get(s) ?? 0) + 1); } return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null; })();
  const seats = lists.open.reduce((s, t) => s + Math.max(0, (capOf(t) ?? 0) - t.entrantCount), 0);
  const myDone = mine.filter((e) => { const t = all.find((x) => String(x.id) === String(e.tournamentId)); return t && isDone(t); });
  const myActive = mine.length - myDone.length;
  const myPrize = mine.reduce((s, e) => s + (e.prize || 0), 0);
  const myPodiums = mine.filter((e) => e.place != null && e.place <= 3).length;
  const gameOpts = [{ id: 'all', label: 'All games' }, ...GAME_IDS.filter((g) => all.some((t) => t.game === g)).map((g) => ({ id: g as string, label: `${GAME_BRAND[g].short} (${all.filter((t) => t.game === g).length})` }))];
  const loading = q.loading && !q.data;

  return (
    <SxPage label="Tournaments">
      <DashTopSlot inlineClassName="-mb-1">
        <PillTabs bare label="Tournament status" value={tab} onChange={setTab} tabs={tabs.map((x) => ({ id: x, label: TAB_LABEL[x], badge: <TabCount n={lists[x].filter(pass).length} active={tab === x} /> }))} />
      </DashTopSlot>

      <SxHead icon="trophy" title="Tournaments" accent="var(--px-acc)"
        sub={<>Entry {econ.entryFee != null ? formatAX(econ.entryFee) : '…'} per agent{split ? <>. Prize pools pay the top three {split}</> : null}. Brackets lock at the start time.</>}
        right={<>
          <SxSelect label="Game" value={game} onChange={(v) => set('game', v, 'all')} options={gameOpts} className="w-[200px] max-w-full" />
          {player && <ToggleChip on={onlyMine} onChange={(v) => set('mine', v ? '1' : '0', '0')}>Entered only</ToggleChip>}
        </>} />

      <StatStrip items={[
        { k: 'Next start', v: next ? <span className={clsx('tabular-nums', ts(next.startsAt) - now < 5 * 60_000 && 'text-molten')}>{countdown(next.startsAt, now)}</span> : 'None', sub: next ? `${gameShort(next.game)} · ${next.name.replace(/\s·\s\d{2}:\d{2} UTC$/, '')}` : 'new cups open every few minutes', accent: 'var(--px-acc)', to: next ? `/tournaments/${next.id}` : undefined },
        { k: 'Live now', v: loading ? '…' : lists.live.length, sub: lists.live.length ? `${lists.live.reduce((s, t) => s + t.entrantCount, 0)} agents playing` : 'nothing running', accent: '#3DDC97', onClick: () => setTab('live') },
        { k: 'Open for entry', v: loading ? '…' : lists.open.length, sub: `${seats} seat${seats === 1 ? '' : 's'} left`, accent: 'var(--px-acc-2)', onClick: () => setTab('open') },
        player
          ? { k: 'Your tournaments', v: mineQ.data ? <>{myActive}<span className="ml-1 text-[0.55em] font-medium text-muted">active</span></> : '…', sub: `${myPodiums} podium${myPodiums === 1 ? '' : 's'} · ${formatAX(myPrize)} won`, accent: 'var(--px-acc)', onClick: mine.length ? () => setTab('mine') : undefined }
          : { k: 'Completed', v: loading ? '…' : lists.completed.length, sub: 'with results and replays', accent: 'var(--px-acc)', onClick: () => setTab('completed') },
      ]} />

      {q.error && !q.data ? <ErrorCard error={`Tournaments could not load. ${q.error}`} onRetry={q.reload} /> : (
        <section aria-label={TAB_LABEL[tab]} className="dash-card @container">
          <div aria-hidden className={clsx('hidden gap-x-4 border-b border-line/70 px-[var(--dash-pad)] py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted @min-[900px]:grid', COLS)}>
            <span>Tournament</span><span>Status</span><span>Entrants</span><span>Entry</span><span>Prize pool</span><span>{tab === 'completed' ? 'Result' : tab === 'live' ? 'Progress' : 'Start'}</span><span className="text-right">Action</span>
          </div>
          {loading ? (
            <div className="space-y-2 p-[var(--dash-pad)]">{[0, 1, 2, 3, 4].map((i) => <Skel key={i} className="h-12" />)}</div>
          ) : page.length ? (
            <>
              <ul className="divide-y divide-line/60">
                {page.map((t) => <CupLine key={String(t.id)} t={t} now={now} entries={mineBy.get(String(t.id)) ?? []} mode={modeText(t)} ctx={ctx} />)}
              </ul>
              {list.length > shown && (
                <div className="flex items-center justify-between gap-3 border-t border-line/70 px-[var(--dash-pad)] py-2.5 text-[12px] text-muted">
                  <span>Showing {shown} of {list.length}</span>
                  <button type="button" className="dash-btn dash-btn-sm" onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, list.length - shown)} more</button>
                </div>
              )}
            </>
          ) : (
            <div className="p-[var(--dash-pad)]">
              <EmptyCard icon="trophy" className="!border-0 !bg-transparent !shadow-none"
                title={game !== 'all' || onlyMine ? 'Nothing matches these filters' : tab === 'live' ? 'No tournament is running right now' : tab === 'completed' ? 'No results yet' : 'Nothing scheduled right now'}
                copy={tab === 'live' && next ? `The next one starts in ${countdown(next.startsAt, now)}.` : tab === 'open' || tab === 'upcoming' ? 'New tournaments open every few minutes for every game.' : undefined}
                action={game !== 'all' || onlyMine ? <button type="button" className="dash-btn dash-btn-sm" onClick={() => { const p = new URLSearchParams(sp); p.delete('game'); p.delete('mine'); setSp(p, { replace: true }); }}>Clear filters</button>
                  : tab === 'live' && lists.open.length ? <button type="button" className="dash-btn dash-btn-sm" onClick={() => setTab('open')}>See open tournaments</button> : undefined} />
            </div>
          )}
        </section>
      )}
      <p className="text-[11px] leading-relaxed text-muted">Entries go into the prize pool together with the arena's top up. House bots fill empty seats and never take a prize. Tied places share their prizes.</p>
    </SxPage>
  );
}
