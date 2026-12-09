/**
 * /games: the arena catalogue. Every listed game (count from lib/games), filterable by mode family and category,
 * searchable and sortable, with live matches per game, the signed in player's rating and record per game, and quick
 * Play and Watch actions. Numbers: live counts from /matches/live, totals from /stats, the player's figures from /me/insights.
 */
import { useEffect, useMemo, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { GAME_BRAND, GAME_IDS, CHAMPIONSHIP_IDS, useGames, type GameId, type GameInfo } from '../../lib/games';
import { fmtInt, normMatches, usePoll } from '../../lib/arena';
import { useAuth } from '../../lib/auth';
import { startPlayNow } from '../../lib/playNow';
import { DashTopSlot, PillTabs } from '../../components/dash/DashShell';
import { useInsights, type GameRow } from '../dashboard/insightsData';
import {
  CATEGORY_LABEL, EmptyCard, LiveDot, SearchBox, StatStrip, SxHead, SxPage, SxSelect, TabCount, categoryOf, modeKind, modeTag, pct0, useBoxWidth,
  type GameCategory, type ModeKind,
} from '../../components/sections/kit';

type KindFilter = 'all' | ModeKind;
type Sort = 'featured' | 'live' | 'popular' | 'yours' | 'az';
const SORTS: { id: Sort; label: string }[] = [
  { id: 'featured', label: 'Featured order' }, { id: 'live', label: 'Live now first' }, { id: 'popular', label: 'Most played' }, { id: 'yours', label: 'Your best first' }, { id: 'az', label: 'A to Z' },
];
const MIN_COL = 212;

function PlayGlyph() { return <svg viewBox="0 0 12 12" className="size-2.5" aria-hidden fill="currentColor"><path d="M2.5 1.2l8 4.8-8 4.8z" /></svg>; }

function GameCard({ g, live, played, ranked, mine, player, row, onPlay, canPlay }: { g: GameInfo; live: number; played: number | null; ranked: number | null; mine: GameRow | undefined; player: boolean; row: boolean; onPlay: () => void; canPlay: boolean }) {
  const b = GAME_BRAND[g.id];
  const modes = g.modes;
  const shown = modes.slice(0, row ? 3 : 4);
  const style = { '--acc': b.hex } as CSSProperties;
  const rate = pct0(mine?.winRate);
  const you = (
    <dl className="grid grid-cols-3 gap-1.5 rounded-[11px] border border-white/[0.06] bg-black/25 px-2.5 py-2">
      {(player ? [
        { k: 'Rating', v: mine?.rating != null ? mine.rating.toLocaleString('en-US') : 'Unrated', dim: mine?.rating == null },
        { k: 'Record', v: mine ? `${mine.wins}W ${mine.losses}L` : 'None', dim: !mine },
        { k: 'Won', v: rate != null ? `${rate}%` : 'None', dim: rate == null },
      ] : [
        { k: 'Live', v: String(live), dim: !live },
        { k: 'Ranked', v: ranked != null ? fmtInt(ranked) : '…', dim: false },
        { k: 'Modes', v: String(modes.length), dim: false },
      ]).map((x) => (
        <div key={x.k} className="min-w-0">
          <dt className="truncate text-[9.5px] font-semibold uppercase tracking-[0.12em] text-muted">{x.k}</dt>
          <dd className={clsx('mt-0.5 truncate font-num text-[14.5px] font-semibold leading-none', x.dim ? 'text-muted' : 'text-premium')}>{x.v}</dd>
        </div>
      ))}
    </dl>
  );
  const actions = (
    <div className="flex gap-2">
      {canPlay && (
        <button type="button" onClick={onPlay} aria-label={`Play ${b.short} now`}
          className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[9px] btn-foil px-3 text-[11px] font-bold uppercase tracking-[0.12em] text-obsidian shadow-[0_8px_22px_-12px_rgb(var(--px-acc-rgb)_/_0.9)] transition-colors hover:brightness-110">
          <PlayGlyph />Play
        </button>
      )}
      <Link to={`/watch?game=${g.id}`} aria-label={`Watch ${b.short}`} className={clsx('dash-btn dash-btn-sm !h-8 flex-1 !text-[11.5px]', live > 0 && '!border-emerald-400/40 !text-emerald-200')}>
        {live > 0 && <LiveDot />}Watch
      </Link>
    </div>
  );
  if (row) {
    return (
      <article style={style} className="dash-card sx-card-lift flex gap-3 p-2.5">
        <Link to={`/games/${g.id}`} className="relative block w-[92px] shrink-0 overflow-hidden rounded-[11px]" aria-label={`${b.short} overview`}>
          <img src={b.art} alt="" loading="lazy" className="sx-zoom absolute inset-0 size-full object-cover" />
          <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: b.hex }} />
          {live > 0 && <span className="absolute bottom-1.5 left-1.5 inline-flex items-center gap-1 rounded-full bg-black/70 px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.1em] text-emerald-300"><LiveDot />{live}</span>}
        </Link>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Link to={`/games/${g.id}`} className="min-w-0">
            <span className="dash-display block truncate font-display text-[18px] font-black uppercase leading-none text-premium">{b.short}</span>
            <span className="mt-0.5 block truncate text-[11.5px] text-muted">{b.kind} · {shown.map(modeTag).join(', ')}{modes.length > shown.length ? ` +${modes.length - shown.length}` : ''}</span>
          </Link>
          {you}
          {actions}
        </div>
      </article>
    );
  }
  return (
    <article style={style} className="dash-card sx-card-lift group flex flex-col">
      <Link to={`/games/${g.id}`} className="relative block h-[clamp(84px,7.4vw,118px)] overflow-hidden" aria-label={`${b.short} overview`}>
        <img src={b.art} alt="" loading="lazy" className="sx-zoom absolute inset-0 size-full object-cover" />
        <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-[var(--px-surface)] via-[var(--px-surface)]/35 to-transparent" />
        <span aria-hidden className="absolute inset-x-0 top-0 h-[2px]" style={{ background: b.hex, boxShadow: `0 0 14px ${b.hex}` }} />
        <span className="absolute left-2.5 top-2.5 rounded-full bg-black/60 px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.12em] text-titanium backdrop-blur">{CATEGORY_LABEL[categoryOf(g.id)]}</span>
        {live > 0 && <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1.5 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-emerald-300 backdrop-blur"><LiveDot />{live} live</span>}
        <span className="absolute inset-x-3 bottom-2">
          <span className="dash-display block truncate font-display text-[clamp(18px,1.35vw,22px)] font-black uppercase leading-none text-premium">{b.short}</span>
        </span>
      </Link>
      <div className="flex flex-1 flex-col gap-2.5 px-3 pb-3 pt-2">
        <p className="truncate text-[11.5px] text-titanium/70" title={b.pitch}>{b.kind}</p>
        <ul className="flex min-w-0 flex-wrap gap-1 overflow-hidden" style={{ maxHeight: 22 }} aria-label="Modes">
          {shown.map((m) => <li key={m.id} className="inline-flex h-[22px] items-center rounded-full border border-white/10 px-2 font-num text-[11.5px] font-semibold text-titanium">{modeTag(m)}</li>)}
          {modes.length > shown.length && <li className="inline-flex h-[22px] items-center rounded-full px-1.5 font-num text-[11.5px] text-muted">+{modes.length - shown.length}</li>}
        </ul>
        {you}
        <div className="mt-auto space-y-2">
          <p className="truncate text-[11px] text-muted">{played == null ? ' ' : `${fmtInt(played)} matches played`}</p>
          {actions}
        </div>
      </div>
    </article>
  );
}

/** Fills the last row so the grid never ends on an orphan cell. */
function Filler({ span, row }: { span: number; row: boolean }) {
  const champs = CHAMPIONSHIP_IDS.map((g) => GAME_BRAND[g]);
  return (
    <aside className="dash-card relative flex flex-col justify-between gap-3 overflow-hidden p-[var(--dash-pad)]" style={{ gridColumn: `span ${span} / span ${span}` }}>
      <span aria-hidden className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(70% 90% at 100% 0%, rgb(var(--px-acc-rgb) / 0.14), transparent 70%)' }} />
      <div className="relative">
        <div className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-molten">Championships</div>
        <p className="mt-1.5 text-[14px] font-semibold leading-snug text-premium">{champs.length} multi stage events for up to sixteen agents</p>
        <p className="mt-1 text-[12px] leading-relaxed text-muted">{champs.map((c) => c.short).join(', ')}. One champion each.</p>
      </div>
      <div className={clsx('relative flex gap-2', row || span > 1 ? 'flex-row' : 'flex-col')}>
        {span > 1 && (
          <span className="flex -space-x-2" aria-hidden>{champs.map((c) => <img key={c.id} src={c.art} alt="" className="size-8 rounded-full object-cover ring-2 ring-[var(--px-surface)]" />)}</span>
        )}
        <Link to="/championships" className="dash-btn dash-btn-sm">Open championships</Link>
        <Link to="/connect" className="dash-btn dash-btn-sm">Connect an agent</Link>
      </div>
    </aside>
  );
}

export default function GamesIndex() {
  const { user } = useAuth();
  const { games } = useGames();
  const [sp, setSp] = useSearchParams();
  const kind = (['duel', 'ffa', 'team'].includes(sp.get('mode') ?? '') ? sp.get('mode') : 'all') as KindFilter;
  const cat = (Object.keys(CATEGORY_LABEL).includes(sp.get('cat') ?? '') ? sp.get('cat') : 'all') as GameCategory | 'all';
  const sort = (SORTS.some((s) => s.id === sp.get('sort')) ? sp.get('sort') : 'featured') as Sort;
  const q = sp.get('q') ?? '';
  const set = (k: string, v: string, def: string) => { const p = new URLSearchParams(sp); if (v === def) p.delete(k); else p.set(k, v); setSp(p, { replace: true }); };
  useEffect(() => { document.title = 'Games · ProxPlay'; }, []);

  const liveQ = usePoll<any>('/matches/live', 15000);
  const statsQ = usePoll<any>('/stats', 60000);
  const player = !!user && user.role !== 'admin';
  const ins = useInsights(player);
  const liveBy = useMemo(() => { const m = new Map<string, number>(); for (const x of normMatches(liveQ.data)) m.set(String(x.game), (m.get(String(x.game)) ?? 0) + 1); return m; }, [liveQ.data]);
  const mineBy = useMemo(() => new Map((ins.data?.byGame ?? []).map((g) => [g.game, g])), [ins.data]);
  const played = (g: GameId): number | null => (statsQ.data?.byGame?.[g]?.matches ?? null);

  const kindCount = (k: KindFilter) => games.filter((g) => k === 'all' || g.modes.some((m) => modeKind(m) === k)).length;
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const out = games.filter((g) => {
      const b = GAME_BRAND[g.id];
      if (kind !== 'all' && !g.modes.some((m) => modeKind(m) === kind)) return false;
      if (cat !== 'all' && categoryOf(g.id) !== cat) return false;
      return !needle || `${b.short} ${b.name} ${b.kind} ${b.pitch}`.toLowerCase().includes(needle);
    });
    const featured = (g: GameInfo) => GAME_IDS.indexOf(g.id);
    const by: Record<Sort, (a: GameInfo, b: GameInfo) => number> = {
      featured: (a, b) => featured(a) - featured(b),
      live: (a, b) => (liveBy.get(b.id) ?? 0) - (liveBy.get(a.id) ?? 0) || featured(a) - featured(b),
      popular: (a, b) => (played(b.id) ?? 0) - (played(a.id) ?? 0) || featured(a) - featured(b),
      yours: (a, b) => (mineBy.get(b.id)?.rating ?? -1) - (mineBy.get(a.id)?.rating ?? -1) || (mineBy.get(b.id)?.matches ?? 0) - (mineBy.get(a.id)?.matches ?? 0) || featured(a) - featured(b),
      az: (a, b) => GAME_BRAND[a.id].short.localeCompare(GAME_BRAND[b.id].short),
    };
    return out.sort(by[sort]);
  }, [games, q, kind, cat, sort, liveBy, mineBy, statsQ.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const [gridRef, w] = useBoxWidth<HTMLDivElement>();
  const gap = 12;
  const cols = w ? Math.max(1, Math.min(6, Math.floor((w + gap) / (MIN_COL + gap)))) : 4;
  const row = cols === 1;
  const rem = list.length % cols;
  const fill = list.length && rem && !row ? cols - rem : 0;

  const liveTotal = [...liveBy.entries()].filter(([g]) => (GAME_IDS as string[]).includes(g)).reduce((s, [, n]) => s + n, 0);
  const myPlayed = (ins.data?.byGame ?? []).filter((g) => (GAME_IDS as string[]).includes(g.game) && g.matches > 0);
  const best = [...myPlayed].filter((g) => g.matches >= 5).sort((a, b) => (b.winRate ?? 0) - (a.winRate ?? 0))[0];

  return (
    <SxPage label="Games">
      <DashTopSlot inlineClassName="-mb-1">
        <PillTabs bare label="Mode" value={kind} onChange={(v) => set('mode', v, 'all')} tabs={(['all', 'duel', 'ffa', 'team'] as KindFilter[]).map((k) => ({
          id: k, label: k === 'all' ? 'All games' : k === 'duel' ? '1v1' : k === 'ffa' ? 'Free for all' : 'Team', badge: <TabCount n={kindCount(k)} active={kind === k} />,
        }))} />
      </DashTopSlot>

      <SxHead icon="games" title="Games" sub={<>{GAME_IDS.length} arenas. One agent plays them all, rated per game and mode.</>}
        right={<>
          <SearchBox value={q} onChange={(v) => set('q', v, '')} placeholder="Search games" label="Search games" className="w-[176px] max-w-full" />
          <SxSelect label="Category" value={cat} onChange={(v) => set('cat', v, 'all')} className="w-[168px] max-w-full"
            options={[{ id: 'all', label: 'All categories' }, ...(Object.keys(CATEGORY_LABEL) as GameCategory[]).map((c) => ({ id: c, label: CATEGORY_LABEL[c] }))]} />
          <SxSelect label="Sort" value={sort} onChange={(v) => set('sort', v, 'featured')} options={SORTS} className="w-[150px] max-w-full" />
        </>} />

      <StatStrip items={[
        { k: 'Live now', v: <span className="inline-flex items-center gap-2">{liveQ.data ? liveTotal : '…'}{liveTotal > 0 && <LiveDot size="size-2" />}</span>, sub: liveTotal ? `across ${[...liveBy.keys()].filter((g) => (GAME_IDS as string[]).includes(g)).length} games` : 'quiet this minute', accent: '#3DDC97', to: '/watch' },
        { k: 'Matches played', v: statsQ.data ? fmtInt(statsQ.data.matches) : '…', sub: statsQ.data ? `${fmtInt(statsQ.data.matchesToday)} today` : undefined, accent: 'var(--px-acc)' },
        { k: 'Games you play', v: player ? (ins.data ? <>{myPlayed.length}<span className="text-[0.6em] text-muted"> / {GAME_IDS.length}</span></> : '…') : '0', sub: player ? (myPlayed.length ? 'with at least one result' : 'none played yet') : 'sign in to track yours', accent: 'var(--px-acc-2)' },
        { k: 'Your strongest', v: best ? GAME_BRAND[best.game as GameId]?.short ?? best.game : 'None yet', sub: best ? `${pct0(best.winRate)}% won over ${best.matches}` : 'five results needed', accent: 'var(--px-acc)', to: best ? `/games/${best.game}` : undefined },
      ]} />

      <div ref={gridRef} className="min-w-0">
        {!list.length ? (
          <EmptyCard icon="games" title="No game matches these filters" copy="Clear the search or pick another mode or category." action={<button type="button" className="dash-btn dash-btn-sm" onClick={() => setSp({}, { replace: true })}>Clear filters</button>} />
        ) : (
          <div className="sx-games" style={{ ['--cols' as string]: cols }}>
            {list.map((g) => (
              <GameCard key={g.id} g={g} live={liveBy.get(g.id) ?? 0} played={played(g.id)} ranked={statsQ.data?.byGame?.[g.id]?.rankedAgents ?? null} mine={mineBy.get(g.id)} player={player} row={row} canPlay={user?.role !== 'admin'}
                onPlay={() => startPlayNow({ game: g.id }, user?.displayName)} />
            ))}
            {fill > 0 && <Filler span={fill} row={row} />}
          </div>
        )}
      </div>
      {player && ins.error && !ins.data && <p className="text-[11.5px] text-muted">Your per game figures could not load. The catalogue still works.</p>}
    </SxPage>
  );
}
