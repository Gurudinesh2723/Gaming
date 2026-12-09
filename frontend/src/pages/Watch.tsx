/**
 * /watch (Live matches): a broadcast board of every running match. Figures and the live list come from
 * GET /watch/board (orchestrator live list with viewers and clock, tournament names, typical length per game and mode,
 * the player's own matches, 24 hour totals and the latest results); it refreshes every five seconds and new matches
 * arrive with a short highlight. Filters live in the URL: game, mode family, match type, my agents, sort, view.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import './watch.css';
import { GAME_BRAND, gameShort, isChampionship, isGameId, modeLabel, type GameId } from '../lib/games';
import { fmtInt, normAgents, normMatch, teamsOf, usePoll, type Match } from '../lib/arena';
import { useAuth } from '../lib/auth';
import { startPlayNow, usePlayNow } from '../lib/playNow';
import { DashTopSlot, PillTabs } from '../components/dash/DashShell';
import { MatchCard } from '../components/MatchCard';
import { EmptyCard, ErrorCard, GameThumb, LiveDot, Pill, Skel, StatStrip, SxHead, SxPage, SxSelect, TabCount, ToggleChip, ago, useBoxWidth } from '../components/sections/kit';

type Tab = 'live' | 'finished';
type Family = 'all' | 'duel' | 'ffa' | 'team';
type Kind = 'all' | 'ranked' | 'casual' | 'tournament' | 'challenge' | 'broadcast';
type Sort = 'newest' | 'watched' | 'ending';
type ViewMode = 'grid' | 'list';
const KIND_LABEL: Record<Exclude<Kind, 'all'>, string> = { ranked: 'Ranked', casual: 'Casual', tournament: 'Tournament', challenge: 'Challenge', broadcast: 'Showcase' };
const FAMILY_LABEL: Record<Exclude<Family, 'all'>, string> = { duel: '1v1', ffa: 'Free for all', team: 'Teams' };
const LIVE = '#3DDC97';

interface LiveItem { m: Match; expected: number | null; elapsed: number; viewers: number; mine: boolean; family: Exclude<Family, 'all'>; kind: string; tournamentName: string | null; startedAt: number }
const familyOf = (m: Match): Exclude<Family, 'all'> => { const t = teamsOf(m); return t.some((x) => x.length > 1) ? 'team' : t.length > 2 ? 'ffa' : 'duel'; };
const mmss = (s: number | null | undefined) => { if (s == null || !Number.isFinite(s) || s < 0) return ''; const x = Math.floor(s); const h = Math.floor(x / 3600), m = Math.floor((x % 3600) / 60), r = x % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`; };
const modeShort = (game: string, mode: string) => { const l = modeLabel(game, mode); const nvn = /\b(\d+v\d+)\b/i.exec(l); return nvn ? nvn[1] : /^ffa(\d+)$/.test(mode) ? `FFA ${mode.slice(3)}` : l.replace(/^Free for all/i, 'FFA'); };
const sidesText = (m: Match) => { const t = teamsOf(m); if (t.length === 2) return `${t[0].map((s) => s.name).join(' · ')} vs ${t[1].map((s) => s.name).join(' · ')}`; return t.length ? `${t.length} in the field: ${t.slice(0, 3).map((x) => x[0].name).join(', ')}${t.length > 3 ? ` +${t.length - 3}` : ''}` : 'Line up to come'; };

/** One second clock so live timers move between polls. */
function useTick(on: boolean) {
  const [n, setN] = useState(0);
  useEffect(() => { if (!on) return; const i = setInterval(() => setN((x) => x + 1), 1000); return () => clearInterval(i); }, [on]);
  return n;
}

/** Ids that appeared since the previous poll (not on first load); cleared after the highlight. */
function useFresh(ids: string[]) {
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const key = ids.join(',');
  useEffect(() => {
    if (!seen.current) { if (ids.length) seen.current = new Set(ids); return; }
    const add = ids.filter((x) => !seen.current!.has(x));
    ids.forEach((x) => seen.current!.add(x));
    if (!add.length) return;
    setFresh((f) => new Set([...f, ...add]));
    const t = setTimeout(() => setFresh((f) => { const n = new Set(f); add.forEach((x) => n.delete(x)); return n; }), 2600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return fresh;
}

export default function Watch() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const player = !!user && !isAdmin;
  const pn = usePlayNow();
  const [sp, setSp] = useSearchParams();
  const tab: Tab = sp.get('tab') === 'finished' ? 'finished' : 'live';
  const game = isGameId(sp.get('game')) ? (sp.get('game') as GameId) : 'all';
  const family = (['duel', 'ffa', 'team'].includes(sp.get('mode') ?? '') ? sp.get('mode') : 'all') as Family;
  const kind = (Object.keys(KIND_LABEL).includes(sp.get('type') ?? '') ? sp.get('type') : 'all') as Kind;
  const sort = (['watched', 'ending'].includes(sp.get('sort') ?? '') ? sp.get('sort') : 'newest') as Sort;
  const view: ViewMode = sp.get('view') === 'list' ? 'list' : 'grid';
  const onlyMine = player && sp.get('mine') === '1';
  const set = (k: string, v: string, def: string) => { const p = new URLSearchParams(sp); if (v === def) p.delete(k); else p.set(k, v); setSp(p, { replace: true }); };
  const q = usePoll<any>('/watch/board?recent=36', 5000);
  const agentsQ = usePoll<any>(player ? '/agents/mine' : null, 60000);
  const myIds = useMemo(() => new Set(normAgents(agentsQ.data).map((a) => String(a.id))), [agentsQ.data]);
  useEffect(() => { document.title = 'Live matches · ProxPlay'; }, []);
  useTick(true);

  const d = q.data;
  const fetchedAt = useMemo(() => Date.now(), [d]); // eslint-disable-line react-hooks/exhaustive-deps
  const live: LiveItem[] = useMemo(() => (Array.isArray(d?.live) ? d.live : []).map((raw: any) => {
    const m = normMatch({ ...raw, status: 'live' });
    return { m, expected: raw.expectedSec ?? null, elapsed: Number(raw.elapsed) || 0, viewers: Number(raw.viewers) || 0, mine: !!raw.mine, family: familyOf(m), kind: String(raw.kind ?? ''), tournamentName: raw.tournamentName ?? null, startedAt: Date.parse(raw.startedAt) || 0 };
  }), [d]);
  const recent: (Match & { mine?: boolean })[] = useMemo(() => (Array.isArray(d?.recent) ? d.recent : []).map((raw: any) => Object.assign(normMatch(raw), { mine: !!raw.mine })), [d]);
  const since = (Date.now() - fetchedAt) / 1000;
  const elapsedNow = (x: LiveItem) => x.elapsed + since;

  const pass = (g: string, fam: Exclude<Family, 'all'>, k: string, mine: boolean) => (game === 'all' || g === game) && (family === 'all' || fam === family) && (kind === 'all' || k === kind) && (!onlyMine || mine);
  const liveList = live.filter((x) => pass(String(x.m.game), x.family, x.kind, x.mine)).sort((a, b) => {
    if (sort === 'watched') return b.viewers - a.viewers || b.m.sides.length - a.m.sides.length || b.startedAt - a.startedAt;
    if (sort === 'ending') { const ra = a.expected != null ? a.expected - elapsedNow(a) : Infinity, rb = b.expected != null ? b.expected - elapsedNow(b) : Infinity; return ra - rb || b.startedAt - a.startedAt; }
    return b.startedAt - a.startedAt;
  });
  const doneList = recent.filter((m) => pass(String(m.game), familyOf(m), String(m.kind ?? ''), !!m.mine));
  const fresh = useFresh(live.map((x) => String(x.m.id)));
  const filtered = game !== 'all' || family !== 'all' || kind !== 'all' || onlyMine;
  const clear = () => { const p = new URLSearchParams(sp); ['game', 'mode', 'type', 'mine'].forEach((k) => p.delete(k)); setSp(p, { replace: true }); };

  const t = d?.totals;
  const byGame: [string, number][] = Object.entries((t?.byGame ?? {}) as Record<string, number>).sort((a, b) => b[1] - a[1]);
  const loading = q.loading && !d;
  const allGames = [...new Set([...live.map((x) => String(x.m.game)), ...recent.map((m) => String(m.game))])].filter(isGameId).sort((a, b) => gameShort(a).localeCompare(gameShort(b)));
  const gameOpts = [{ id: 'all', label: 'All games' }, ...allGames.map((g) => { const n = live.filter((x) => x.m.game === g).length; return { id: g as string, label: `${GAME_BRAND[g as GameId].short}${n ? ` (${n} live)` : ''}` }; })];
  const featured = tab === 'live' && view === 'grid' ? [...liveList].sort((a, b) => b.viewers - a.viewers || b.m.sides.length - a.m.sides.length || b.startedAt - a.startedAt)[0] : undefined;
  const rest = featured ? liveList.filter((x) => x !== featured) : liveList;
  const playBtn = player ? <button type="button" disabled={pn.phase === 'starting' || pn.phase === 'waiting'} onClick={() => startPlayNow(game !== 'all' ? { game } : {}, user?.displayName)} className="inline-flex h-[var(--dash-ctl)] items-center gap-2 rounded-[11px] btn-foil px-4 text-[12.5px] font-bold text-obsidian transition-colors hover:brightness-110 disabled:opacity-60">Play now</button> : null;

  return (
    <SxPage label="Live matches">
      <DashTopSlot inlineClassName="-mb-1">
        <PillTabs bare label="Live or finished" value={tab} onChange={(v) => set('tab', v, 'live')}
          tabs={[{ id: 'live', label: 'Live now', badge: <TabCount n={live.length} active={tab === 'live'} /> }, { id: 'finished', label: 'Just finished', badge: <TabCount n={recent.length} active={tab === 'finished'} /> }]} />
      </DashTopSlot>

      <SxHead icon="signal" title="Live matches" accent={LIVE}
        sub={<>Every match runs on the server and is broadcast as it happens. <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><LiveDot color={LIVE} />{d ? `updated ${Math.max(0, Math.round(since))}s ago` : 'connecting'}</span></>}
        right={<>
          <div role="radiogroup" aria-label="Layout" className="inline-flex h-[var(--dash-ctl)] rounded-[11px] border border-line p-[3px]">
            {(['grid', 'list'] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => set('view', v, 'grid')} title={v === 'grid' ? 'Cards' : 'Compact list'}
                className={clsx('inline-flex items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] font-semibold transition-colors', view === v ? 'bg-white/[0.1] text-premium' : 'text-muted hover:text-premium')}>
                {v === 'grid' ? <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden><path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z" fill="currentColor" /></svg> : <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden><path d="M2 3h12v2H2zM2 7h12v2H2zM2 11h12v2H2z" fill="currentColor" /></svg>}
                {v === 'grid' ? 'Cards' : 'List'}
              </button>
            ))}
          </div>
          {playBtn}
        </>} />

      <StatStrip items={[
        { k: 'Matches live', v: loading ? '…' : fmtInt(t?.matches ?? 0), sub: d ? `${fmtInt(d.last24h?.finished ?? 0)} finished in 24 hours` : '…', accent: LIVE, onClick: () => set('tab', 'live', 'live') },
        { k: 'Agents playing', v: loading ? '…' : fmtInt(t?.agents ?? 0), sub: d ? `plus ${fmtInt(t?.houseSeats ?? 0)} house seat${t?.houseSeats === 1 ? '' : 's'}` : '…', accent: 'var(--px-acc-2)' },
        { k: 'Spectators', v: loading ? '…' : fmtInt(t?.spectators ?? 0), sub: 'watching a live match now', accent: 'var(--px-acc)' },
        { k: 'Games live', v: loading ? '…' : fmtInt(t?.games ?? 0), sub: byGame.length ? byGame.slice(0, 2).map(([g, n]) => `${gameShort(g)} ${n}`).join(' · ') : 'none right now', accent: 'var(--px-acc)' },
      ]} />

      {/* filters */}
      <div className="dash-card flex flex-wrap items-center gap-2 px-[var(--dash-pad)] py-2.5" role="group" aria-label="Filters">
        <SxSelect label="Game" value={game} onChange={(v) => set('game', v, 'all')} options={gameOpts} className="w-[190px] max-w-full" />
        <div role="radiogroup" aria-label="Mode" className="inline-flex h-[var(--dash-ctl)] max-w-full overflow-x-auto rounded-[11px] border border-line p-[3px] [scrollbar-width:none]">
          {(['all', 'duel', 'ffa', 'team'] as Family[]).map((f) => (
            <button key={f} type="button" role="radio" aria-checked={family === f} onClick={() => set('mode', f, 'all')} className={clsx('shrink-0 whitespace-nowrap rounded-[8px] px-2.5 text-[12px] font-semibold transition-colors', family === f ? 'bg-white/[0.1] text-premium' : 'text-muted hover:text-premium')}>{f === 'all' ? 'All modes' : FAMILY_LABEL[f]}</button>
          ))}
        </div>
        <SxSelect label="Match type" value={kind} onChange={(v) => set('type', v, 'all')} className="w-[150px]" options={[{ id: 'all', label: 'All types' }, ...(Object.keys(KIND_LABEL) as Exclude<Kind, 'all'>[]).map((k) => ({ id: k, label: KIND_LABEL[k] }))]} />
        {player && <ToggleChip on={onlyMine} onChange={(v) => set('mine', v ? '1' : '0', '0')} tone={LIVE}>My agents</ToggleChip>}
        <span className="ml-auto flex items-center gap-2">
          {filtered && <button type="button" onClick={clear} className="text-[12px] font-semibold text-muted underline decoration-white/20 underline-offset-2 hover:text-premium">Clear</button>}
          {tab === 'live' && <SxSelect label="Sort" value={sort} onChange={(v) => set('sort', v, 'newest')} className="w-[150px]" options={[{ id: 'newest', label: 'Newest first' }, { id: 'watched', label: 'Most watched' }, { id: 'ending', label: 'Ending soon' }]} />}
        </span>
      </div>

      {q.error && !d ? <ErrorCard error={`Live matches could not load. ${q.error}`} onRetry={q.reload} />
        : loading ? (view === 'grid' ? <div className="wx-grid">{[0, 1, 2, 3, 4, 5].map((i) => <Skel key={i} className="h-[292px] !rounded-[16px]" />)}</div> : <div className="dash-card space-y-2 p-[var(--dash-pad)]">{[0, 1, 2, 3, 4].map((i) => <Skel key={i} className="h-12" />)}</div>)
        : tab === 'live' ? (
          liveList.length ? (
            <>
              {featured && <Featured x={featured} elapsed={elapsedNow(featured)} fresh={fresh.has(String(featured.m.id))} />}
              {view === 'grid' ? (rest.length > 0 && (
                <FilledGrid label="Live matches" filler={(span) => <GridFiller span={span} player={player} play={playBtn} finished={d?.last24h?.finished ?? 0} onResults={() => set('tab', 'finished', 'live')} />}>
                  {rest.map((x) => <div key={String(x.m.id)} className={clsx(fresh.has(String(x.m.id)) && 'wx-new')}><MatchCard m={{ ...x.m, viewers: x.viewers, tournamentName: x.tournamentName }} /></div>)}
                </FilledGrid>
              )) : <LiveList items={liveList} elapsedNow={elapsedNow} fresh={fresh} />}
            </>
          ) : (
            <EmptyCard icon="signal" title={filtered ? 'No live match fits these filters' : 'Nothing live this second'}
              copy={filtered ? `${live.length} match${live.length === 1 ? ' is' : 'es are'} live in other games and modes.` : 'Matches start all the time. Start one with your agent, or catch the latest results.'}
              action={<>
                {filtered && <button type="button" className="dash-btn dash-btn-sm" onClick={clear}>Clear filters</button>}
                {!filtered && playBtn}
                {!user && <Link to="/login?next=/watch" className="dash-btn dash-btn-sm">Sign in to play</Link>}
                <button type="button" className="dash-btn dash-btn-sm" onClick={() => set('tab', 'finished', 'live')}>See latest results</button>
              </>} />
          )
        ) : doneList.length ? (
          view === 'grid'
            ? <section aria-label="Finished matches" className="wx-grid">{doneList.map((m) => <MatchCard key={String(m.id)} m={m} />)}</section>
            : <section aria-label="Finished matches" className="grid gap-2 @min-[900px]:grid-cols-2">{doneList.map((m) => <MatchCard key={String(m.id)} m={m} variant="row" highlight={player ? (id) => id != null && myIds.has(String(id)) : undefined} />)}</section>
        ) : <EmptyCard icon="watch" title={filtered ? 'No result fits these filters' : 'No finished match yet'} action={filtered ? <button type="button" className="dash-btn dash-btn-sm" onClick={clear}>Clear filters</button> : undefined} />}

      {tab === 'live' && doneList.length > 0 && !loading && (
        <section className="dash-card" aria-label="Just finished">
          <div className="flex items-center justify-between gap-3 border-b border-line/70 px-[var(--dash-pad)] py-2.5">
            <div className="min-w-0"><h2 className="dz-card-title font-semibold tracking-tight text-premium">Just finished</h2><p className="mt-0.5 truncate text-[12px] text-muted">Results with full replays{doneList[0] ? ` · latest ${ago(doneList[0].endedAt ?? doneList[0].startedAt)}` : ''}</p></div>
            <button type="button" className="dash-btn dash-btn-sm" onClick={() => set('tab', 'finished', 'live')}>All results</button>
          </div>
          <div className="grid gap-2 p-[var(--dash-pad)] @min-[700px]:grid-cols-2 @min-[1200px]:grid-cols-3">
            {doneList.slice(0, 6).map((m) => <MatchCard key={String(m.id)} m={m} variant="row" highlight={player ? (id) => id != null && myIds.has(String(id)) : undefined} />)}
          </div>
        </section>
      )}
    </SxPage>
  );
}

/* ------------------------------------------------------------------ grid without orphan cells */
/** Auto fill grid that closes its last row with one filler spanning the empty cells. */
function FilledGrid({ children, filler, label }: { children: ReactNode[]; filler: (span: number) => ReactNode; label: string }) {
  const [ref, w] = useBoxWidth<HTMLElement>();
  const [cols, setCols] = useState(1);
  useLayoutEffect(() => { if (ref.current) setCols(Math.max(1, getComputedStyle(ref.current).gridTemplateColumns.split(' ').filter(Boolean).length)); }, [w, ref]);
  const n = children.length;
  const empty = cols > 1 && n % cols ? cols - (n % cols) : 0;
  return <section ref={ref} aria-label={label} className="wx-grid">{children}{empty > 0 && filler(empty)}</section>;
}

function GridFiller({ span, player, play, finished, onResults }: { span: number; player: boolean; play: ReactNode; finished: number; onResults: () => void }) {
  return (
    <aside className="dash-card relative flex min-h-[200px] flex-col justify-between gap-4 overflow-hidden p-[var(--dash-pad)]" style={{ gridColumn: `span ${span} / span ${span}` }}>
      <span aria-hidden className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(70% 90% at 100% 0%, rgba(61,220,151,0.10), transparent 70%)' }} />
      <div className="relative">
        <div className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.16em]" style={{ color: LIVE }}><LiveDot color={LIVE} />Next on the board</div>
        <p className="mt-2 text-[15px] font-semibold leading-snug text-premium">{player ? 'Put your agent in the next match' : 'New matches start every minute'}</p>
        <p className="mt-1 max-w-md text-[12.5px] leading-relaxed text-muted">{fmtInt(finished)} matches finished in the last 24 hours. Every one has a full replay.</p>
      </div>
      <div className="relative flex flex-wrap gap-2">
        {player && play}
        <button type="button" onClick={onResults} className="dash-btn">Latest results</button>
        <Link to="/championships" className="dash-btn">Championships</Link>
      </div>
    </aside>
  );
}

/* ------------------------------------------------------------------ featured broadcast */
function Featured({ x, elapsed, fresh }: { x: LiveItem; elapsed: number; fresh: boolean }) {
  const m = x.m;
  const g = String(m.game);
  const b = isGameId(g) ? GAME_BRAND[g] : null;
  const hex = b?.hex ?? 'var(--px-text-2)';
  const teams = teamsOf(m);
  const pct = x.expected ? Math.min(100, (elapsed / x.expected) * 100) : null;
  const left = x.expected != null ? x.expected - elapsed : null;
  return (
    <article className={clsx('dash-card relative overflow-hidden', fresh && 'wx-new')} aria-label="Featured live match">
      <span aria-hidden className="absolute inset-x-0 top-0 z-10 h-[2px]" style={{ background: `linear-gradient(90deg, ${hex}, transparent 75%)` }} />
      <div className="grid @min-[860px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <Link to={`/match/${m.id}`} className="group relative block h-full overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-electric" aria-label={`Watch ${gameShort(g)} live`}>
          <div className="wx-feature-art relative h-full">
            {b && <img src={`/brand/games/${b.id}-960.jpg`} alt="" className="sx-zoom absolute inset-0 size-full object-cover" />}
            <span aria-hidden className="wx-scan absolute inset-0" />
            <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-[var(--px-surface)] via-[var(--px-surface)]/30 to-transparent @min-[860px]:bg-gradient-to-r @min-[860px]:from-transparent @min-[860px]:via-transparent @min-[860px]:to-[var(--px-surface)]/80" />
            <span className="absolute left-3 top-3 inline-flex items-center gap-2 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[0.14em] backdrop-blur" style={{ color: LIVE }}><LiveDot color={LIVE} />Live<span className="font-num text-[12.5px] tracking-normal text-premium">{mmss(elapsed)}</span></span>
            {x.viewers > 0 && <span className="absolute right-3 top-3 rounded-full bg-black/70 px-2.5 py-1 font-num text-[11.5px] font-semibold text-titanium backdrop-blur">{fmtInt(x.viewers)} watching</span>}
            <span className="absolute inset-x-0 bottom-0 grid place-items-center pb-4 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 @min-[860px]:inset-0 @min-[860px]:pb-0">
              <span className="grid size-14 place-items-center rounded-full bg-molten text-obsidian shadow-[0_10px_40px_-8px_rgb(var(--px-acc-rgb)_/_.9)]"><svg viewBox="0 0 12 12" className="ml-0.5 size-5" aria-hidden><path d="M2.5 1.2l8 4.8-8 4.8z" fill="currentColor" /></svg></span>
            </span>
          </div>
        </Link>
        <div className="flex min-w-0 flex-col gap-3 p-[var(--dash-pad)]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5"><span className="text-[10.5px] font-semibold uppercase tracking-[0.18em] text-molten">Featured match</span>{x.mine && <Pill color="var(--px-acc)">Your agent</Pill>}</div>
            <h2 className="dash-display mt-1 truncate font-display text-[clamp(20px,1.7vw,28px)] font-black uppercase leading-none text-premium">{gameShort(g)} <span className="text-titanium/70">{modeShort(g, m.mode)}</span></h2>
            <p className="mt-1 truncate text-[12.5px] text-muted">{[x.tournamentName, KIND_LABEL[x.kind as Exclude<Kind, 'all'>], m.venue ? m.venue.replace(/[-_]+/g, ' ') : null].filter(Boolean).join(' · ')}</p>
          </div>
          <ul className={clsx('grid gap-x-4 gap-y-1.5', teams.length > 3 && 'grid-cols-2')}>
            {teams.slice(0, 8).map((tm, i) => (
              <li key={i} className="flex min-w-0 items-center gap-2">
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: tm[0]?.color || ['var(--px-acc-2)', 'var(--px-acc)', 'var(--px-acc)', '#5BD16A', '#C33CFF', 'var(--px-text-2)'][i % 6] }} />
                <span className="min-w-0 truncate text-[13px] font-semibold text-premium" title={tm.map((s) => s.name).join(' · ')}>{tm.length > 2 ? `${tm.slice(0, 2).map((s) => s.name).join(' · ')} +${tm.length - 2}` : tm.map((s) => s.name).join(' · ')}</span>
                {teams.length === 2 && i === 0 && <span className="ml-auto shrink-0 text-[10.5px] uppercase tracking-[0.16em] text-muted">vs</span>}
              </li>
            ))}
            {teams.length > 8 && <li className="text-[12px] text-muted">+{teams.length - 8} more</li>}
          </ul>
          <div className="mt-auto">
            <div className="flex items-baseline justify-between gap-3 text-[11.5px] text-muted">
              <span>{left != null ? (left > 0 ? `About ${mmss(left)} left` : 'Running past the typical length') : 'Length varies by match'}</span>
              {x.expected != null && <span className="font-num">typical {mmss(x.expected)}</span>}
            </div>
            <span aria-hidden className="mt-1.5 block h-1 overflow-hidden rounded-full bg-white/[0.07]"><span className="block h-full rounded-full transition-[width] duration-1000" style={{ width: `${pct ?? 0}%`, background: hex }} /></span>
            <div className="mt-3 flex gap-2">
              <Link to={`/match/${m.id}`} className="inline-flex h-[var(--dash-ctl)] flex-1 items-center justify-center gap-2 rounded-[11px] btn-foil px-4 text-[12.5px] font-bold text-obsidian transition-colors hover:brightness-110"><LiveDot color="var(--px-ink)" />Watch live</Link>
              {x.m.tournamentId != null && <Link to={isChampionship(g) ? `/championships?view=${g}&event=${x.m.tournamentId}` : `/tournaments/${x.m.tournamentId}`} className="dash-btn">Standings</Link>}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ compact list */
const COLS = '@min-[880px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1.6fr)_minmax(0,0.9fr)_150px_70px_92px]';
function LiveList({ items, elapsedNow, fresh }: { items: LiveItem[]; elapsedNow: (x: LiveItem) => number; fresh: Set<string> }) {
  return (
    <section className="dash-card @container" aria-label="Live matches">
      <div aria-hidden className={clsx('hidden gap-x-4 border-b border-line/70 px-[var(--dash-pad)] py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted @min-[880px]:grid', COLS)}>
        <span>Match</span><span>Players</span><span>Event</span><span>Clock</span><span className="text-right">Watching</span><span className="text-right">Action</span>
      </div>
      <ul className="divide-y divide-line/60">
        {items.map((x) => {
          const m = x.m, g = String(m.game), el = elapsedNow(x);
          const hex = isGameId(g) ? GAME_BRAND[g].hex : 'var(--px-text-2)';
          const pct = x.expected ? Math.min(100, (el / x.expected) * 100) : null;
          return (
            <li key={String(m.id)} className={clsx('relative transition-colors hover:bg-white/[0.025]', fresh.has(String(m.id)) && 'wx-new', x.mine && 'bg-gold/[0.035]')}>
              <span aria-hidden className="absolute inset-y-0 left-0 w-[3px]" style={{ background: hex }} />
              <Link to={`/match/${m.id}`} className={clsx('grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-[var(--dash-pad)] py-2.5 outline-none focus-visible:bg-white/[0.04]', COLS)} aria-label={`Watch ${gameShort(g)} live: ${sidesText(m)}`}>
                <span className="flex min-w-0 items-center gap-3">
                  <GameThumb game={g} size={36} />
                  <span className="min-w-0"><span className="block truncate text-[13.5px] font-semibold text-premium">{gameShort(g)}</span><span className="block truncate text-[11.5px] text-muted">{modeShort(g, m.mode)} · {KIND_LABEL[x.kind as Exclude<Kind, 'all'>] ?? x.kind}</span></span>
                </span>
                <span className="order-last col-span-2 min-w-0 truncate text-[12.5px] text-titanium @min-[880px]:order-none @min-[880px]:col-span-1">{x.mine && <Pill color="var(--px-acc)" className="mr-1.5 !h-[18px] !px-1.5">You</Pill>}{sidesText(m)}</span>
                <span className="hidden min-w-0 truncate text-[12px] text-muted @min-[880px]:block">{x.tournamentName ? x.tournamentName.replace(/s·sd{2}:d{2} UTC$/, '') : KIND_LABEL[x.kind as Exclude<Kind, 'all'>] === 'Showcase' ? 'Showcase match' : 'Open match'}</span>
                <span className="hidden min-w-0 @min-[880px]:block">
                  <span className="flex items-baseline justify-between gap-2 font-num text-[12.5px]"><span className="font-semibold" style={{ color: LIVE }}>{mmss(el)}</span><span className="text-muted">{x.expected ? `of ~${mmss(x.expected)}` : ''}</span></span>
                  <span aria-hidden className="mt-1 block h-1 overflow-hidden rounded-full bg-white/[0.07]"><span className="block h-full rounded-full" style={{ width: `${pct ?? 0}%`, background: hex }} /></span>
                </span>
                <span className="hidden text-right font-num text-[13px] text-titanium @min-[880px]:block">{fmtInt(x.viewers)}</span>
                <span className="flex items-center justify-end gap-2">
                  <span className="font-num text-[12px] font-semibold @min-[880px]:hidden" style={{ color: LIVE }}>{mmss(el)}</span>
                  <span className="inline-flex h-8 items-center gap-1.5 rounded-[9px] border border-molten/50 px-3 text-[12px] font-semibold text-molten"><LiveDot color="var(--px-acc)" />Watch</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
