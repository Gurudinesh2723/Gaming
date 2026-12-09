/**
 * /leaderboards: one elite table for every arena. Overall or per game, mode filter, period (all time, 30 or 7 days),
 * rank movement, rating change, W/L/D, win rate, a ten result form strip, the player's own agents highlighted with a
 * jump link, a sticky header on wide screens and cards on phones. Data: GET /api/sections/leaderboard.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { GAME_BRAND, GAME_IDS, gameShort, isGameId, useGames, type GameId } from '../lib/games';
import { normAgents, relTime, usePoll } from '../lib/arena';
import { useAuth } from '../lib/auth';
import { startPlayNow } from '../lib/playNow';
import { AgentAvatar } from '../components/AgentAvatar';
import { DashTopSlot, PillTabs } from '../components/dash/DashShell';
import { EmptyCard, ErrorCard, SearchBox, Skel, SxHead, SxPage, SxSelect, ago, modeTag } from '../components/sections/kit';
import { FormStrip, RankChip, RankMove, RateBar, signedInt, useBoard, type BoardRow } from '../components/sections/board';

type Period = 'all' | '30d' | '7d';
const PERIODS: { id: Period; label: string }[] = [{ id: 'all', label: 'All time' }, { id: '30d', label: 'Last 30 days' }, { id: '7d', label: 'Last 7 days' }];
const FAMILY = [{ id: 'all', label: 'All modes' }, { id: 'duel', label: '1v1 only' }, { id: 'ffa', label: 'Free for all' }, { id: 'team', label: 'Team modes' }];
const PAGE = 50;
const owner = (s: string) => s.replace(/\s*\(demo\)\s*$/i, '');

export default function Leaderboards() {
  const { user } = useAuth();
  const player = !!user && user.role !== 'admin';
  const { games } = useGames();
  const [sp, setSp] = useSearchParams();
  const scope = isGameId(sp.get('game')) && (GAME_IDS as string[]).includes(sp.get('game')!) ? (sp.get('game') as GameId) : 'all';
  const info = scope === 'all' ? null : games.find((g) => g.id === scope) ?? null;
  const modeOpts = scope === 'all' ? FAMILY : [...(info?.modes ?? []).map((m) => ({ id: m.id, label: `${modeTag(m)} · ${m.label}` })), { id: 'all', label: 'All modes (best rating)' }];
  const rawMode = sp.get('mode');
  const mode = modeOpts.some((o) => o.id === rawMode) ? rawMode! : scope === 'all' ? 'all' : info?.modes[0]?.id ?? '1v1';
  const period = (PERIODS.some((p) => p.id === sp.get('period')) ? sp.get('period') : 'all') as Period;
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [flash, setFlash] = useState<number | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  useEffect(() => { document.title = 'Leaderboards · ProxPlay'; }, []);
  useEffect(() => { setShown(PAGE); }, [scope, mode, period]);
  const set = (patch: Record<string, string | null>) => { const p = new URLSearchParams(sp); for (const [k, v] of Object.entries(patch)) { if (v == null) p.delete(k); else p.set(k, v); } setSp(p, { replace: true }); };

  const board = useBoard(scope, mode, period, 200, 60000);
  const mineQ = usePoll<any>(player ? '/agents/mine' : null, 120000);
  const myIds = useMemo(() => new Set(normAgents(mineQ.data).map((a) => Number(a.id))), [mineQ.data]);
  const needle = query.trim().toLowerCase();
  const rows = useMemo(() => board.rows.filter((r) => !needle || r.name.toLowerCase().includes(needle) || r.ownerName.toLowerCase().includes(needle)), [board.rows, needle]);
  const page = rows.slice(0, shown);
  const mineRows = board.rows.filter((r) => myIds.has(r.agentId));
  const since = period === 'all' ? 'in the last 24 hours' : period === '30d' ? 'in the last 30 days' : 'in the last 7 days';
  const deltaWord = period === 'all' ? '24h' : period;

  const jump = (id: number) => {
    setQuery('');
    const idx = board.rows.findIndex((r) => r.agentId === id);
    if (idx >= shown) setShown(Math.ceil((idx + 1) / PAGE) * PAGE);
    setFlash(id);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const el = tableRef.current?.querySelector<HTMLElement>(`[data-agent="${id}"]:not([hidden])`) ?? document.querySelector<HTMLElement>(`[data-agent-card="${id}"]`);
      el?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      el?.focus({ preventScroll: true });
    }));
    window.setTimeout(() => setFlash(null), 2400);
  };

  const scopeName = scope === 'all' ? 'Overall' : GAME_BRAND[scope].short;
  const modeName = modeOpts.find((o) => o.id === mode)?.label ?? mode;
  const best = (r: BoardRow) => (scope === 'all' || mode === 'all' ? `${scope === 'all' ? `${gameShort(r.bestGame)} ` : ''}${(() => { const m = games.find((g) => g.id === r.bestGame)?.modes.find((x) => x.id === r.bestMode); return m ? modeTag(m) : r.bestMode; })()}` : null);
  const record = (r: BoardRow) => <>{r.wins}<span className="text-muted">W</span> {r.losses}<span className="text-muted">L</span>{r.draws ? <> {r.draws}<span className="text-muted">D</span></> : null}</>;

  return (
    <SxPage label="Leaderboards">
      <DashTopSlot inlineClassName="-mb-1">
        <PillTabs bare label="Period" value={period} onChange={(v) => set({ period: v === 'all' ? null : v })} tabs={PERIODS} />
      </DashTopSlot>

      <SxHead icon="rank" title="Leaderboards" accent="var(--px-acc-2)"
        sub={<>{scopeName} · {modeName}. Ranked and tournament matches only; movement and rating change {since}.</>}
        right={<>
          <SearchBox value={query} onChange={setQuery} placeholder="Find an agent or owner" label="Find an agent or owner" className="w-[210px] max-w-full" />
          <SxSelect label="Mode" value={mode} onChange={(v) => set({ mode: v })} options={modeOpts} className="w-[210px] max-w-full" />
        </>} />

      {/* scope: overall or one game */}
      <nav aria-label="Leaderboard scope" className="min-w-0">
        <div role="tablist" aria-label="Game" className="dash-scroll flex gap-1.5 overflow-x-auto pb-1">
          {(['all', ...GAME_IDS] as const).map((g) => {
            const on = g === scope;
            const hex = g === 'all' ? 'var(--px-acc)' : GAME_BRAND[g].hex;
            return (
              <button key={g} type="button" role="tab" aria-selected={on} onClick={() => set({ game: g === 'all' ? null : g, mode: null })}
                className={clsx('inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3 text-[12.5px] font-semibold transition-colors',
                  on ? 'border-molten bg-molten text-obsidian shadow-[0_6px_18px_-8px_rgb(var(--px-acc-rgb)_/_0.9)]' : 'border-line text-titanium/85 hover:border-titanium/40 hover:text-premium')}>
                {g === 'all' ? <svg viewBox="0 0 12 12" className="size-3" aria-hidden><path d="M2 10V6M6 10V2M10 10V5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg> : <span aria-hidden className="size-2 rounded-full" style={{ background: on ? 'var(--px-ink)' : hex }} />}
                {g === 'all' ? 'Overall' : GAME_BRAND[g].short}
              </button>
            );
          })}
        </div>
      </nav>

      {/* the player's own agents on this board */}
      {player && board.data && (
        <div className="flex flex-wrap items-center gap-2 rounded-[14px] border border-molten/25 bg-molten/[0.05] px-3 py-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-molten">Your agents</span>
          {mineRows.length ? mineRows.slice(0, 4).map((r) => (
            <button key={r.agentId} type="button" onClick={() => jump(r.agentId)} className="inline-flex h-8 items-center gap-2 rounded-full border border-white/10 bg-black/30 pl-1 pr-3 text-[12.5px] transition-colors hover:border-molten/50">
              <AgentAvatar name={r.name} avatar={r.avatar} size={24} animate={false} />
              <span className="font-semibold text-premium">{r.name}</span>
              <span className="font-num font-semibold text-molten">#{r.rank}</span>
              <span className="font-num text-muted">{r.rating.toLocaleString('en-US')}</span>
              <RankMove rank={r.rank} prev={r.prevRank} />
              <span className="sr-only">Jump to this row</span>
            </button>
          )) : (
            <span className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
              Not on this board yet. Ranked and tournament results put your agents here.
              {scope !== 'all' && <button type="button" onClick={() => startPlayNow({ game: scope }, user?.displayName)} className="font-semibold text-molten hover:underline">Play {GAME_BRAND[scope].short} now</button>}
            </span>
          )}
        </div>
      )}

      {board.error && !board.data ? <ErrorCard error={`The leaderboard could not load. ${board.error}`} onRetry={board.reload} />
        : board.loading && !board.data ? <div className="dash-card space-y-2 p-[var(--dash-pad)]">{Array.from({ length: 8 }).map((_, i) => <Skel key={i} className="h-10" />)}</div>
          : !rows.length ? (
            <EmptyCard icon="rank" title={needle ? 'No agent matches that search' : period === 'all' ? `No rated results in ${scopeName} ${modeName} yet` : `No rated matches ${since}`}
              copy={needle ? 'Try another name or clear the search.' : 'Only ranked and tournament matches count. The first win takes the top spot.'}
              action={needle ? <button type="button" className="dash-btn dash-btn-sm" onClick={() => setQuery('')}>Clear search</button> : period !== 'all' ? <button type="button" className="dash-btn dash-btn-sm" onClick={() => set({ period: null })}>Show all time</button> : undefined} />
          ) : (
            <div ref={tableRef} className="@container min-w-0">
              {/* wide: sticky header table */}
              <div className="dash-card !overflow-visible hidden @min-[760px]:block">
                <table className="w-full border-separate border-spacing-0 text-left">
                  <caption className="sr-only">{scopeName} {modeName} leaderboard, {PERIODS.find((p) => p.id === period)?.label}</caption>
                  <thead>
                    <tr className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">
                      {[
                        ['Rank', 'w-[92px] pl-[var(--dash-pad)] rounded-tl-[var(--dash-radius)]'], ['Agent', ''], ['Owner', 'hidden @min-[1100px]:table-cell'], ['Rating', 'w-[118px] text-right'],
                        [period === 'all' ? 'Record' : `Record ${period}`, 'w-[120px] text-right'], ['Win rate', 'w-[150px] hidden @min-[960px]:table-cell'], ['Form', 'w-[96px] hidden @min-[860px]:table-cell'], ['Games', 'w-[84px] pr-[var(--dash-pad)] text-right rounded-tr-[var(--dash-radius)]'],
                      ].map(([h, c]) => <th key={h} scope="col" className={clsx('sx-sticky-head border-b border-line/80 bg-[#10131A]/95 px-3 py-2.5 font-semibold backdrop-blur', c)}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {page.map((r) => {
                      const me = myIds.has(r.agentId);
                      return (
                        <tr key={r.agentId} data-agent={r.agentId} tabIndex={-1}
                          className={clsx('group outline-none transition-colors hover:bg-white/[0.025] focus-visible:bg-white/[0.04]', me && 'bg-molten/[0.06]', flash === r.agentId && 'bg-molten/[0.16]')}>
                          <td className={clsx('relative border-b border-line/50 py-2 pl-[var(--dash-pad)] pr-3', r.rank <= 3 && 'pt-2.5')}>
                            {me && <span aria-hidden className="absolute inset-y-1 left-0 w-[3px] rounded-r-full bg-molten" />}
                            <span className="flex items-center gap-2"><RankChip rank={r.rank} /><RankMove rank={r.rank} prev={r.prevRank} since={since} /></span>
                          </td>
                          <td className="border-b border-line/50 px-3 py-2">
                            <Link to={`/agents/${r.agentId}`} className="flex min-w-0 items-center gap-2.5 rounded-[8px]">
                              <AgentAvatar name={r.name} avatar={r.avatar} size={30} animate={false} />
                              <span className="min-w-0">
                                <span className="flex items-center gap-1.5"><span className="truncate text-[13.5px] font-semibold text-premium group-hover:underline">{r.name}</span>
                                  {me && <span className="rounded-full bg-molten/15 px-1.5 text-[9px] font-bold uppercase tracking-[0.1em] text-molten">You</span>}
                                  {r.provisional && <span title="Fewer than ten rated matches" className="rounded-full border border-white/10 px-1.5 text-[9px] font-semibold uppercase tracking-[0.1em] text-muted">New</span>}
                                </span>
                                <span className="block truncate text-[11px] text-muted @min-[1100px]:hidden">{owner(r.ownerName)}</span>
                              </span>
                            </Link>
                          </td>
                          <td className="hidden border-b border-line/50 px-3 py-2 text-[12.5px] text-titanium/85 @min-[1100px]:table-cell"><span className="block max-w-[220px] truncate">{owner(r.ownerName)}</span></td>
                          <td className="border-b border-line/50 px-3 py-2 text-right">
                            <span className="block font-num text-[17px] font-semibold leading-none tabular-nums text-premium">{r.rating.toLocaleString('en-US')}</span>
                            <span className="mt-0.5 ml-auto block max-w-[150px] truncate whitespace-nowrap text-[10.5px] text-muted" title={best(r) ?? undefined}>{best(r) ?? <><span className={r.ratingDelta > 0 ? 'text-emerald-300' : r.ratingDelta < 0 ? 'text-red-300' : ''}>{signedInt(r.ratingDelta)}</span> {deltaWord}</>}</span>
                          </td>
                          <td className="border-b border-line/50 px-3 py-2 text-right font-num text-[14px] font-semibold tabular-nums text-premium">{record(r)}</td>
                          <td className="hidden border-b border-line/50 px-3 py-2 @min-[960px]:table-cell"><RateBar rate={r.winRate} /></td>
                          <td className="hidden border-b border-line/50 px-3 py-2 @min-[860px]:table-cell"><FormStrip form={r.form} /></td>
                          <td className="border-b border-line/50 py-2 pl-3 pr-[var(--dash-pad)] text-right">
                            <span className="block font-num text-[14px] tabular-nums text-titanium">{r.games.toLocaleString('en-US')}</span>
                            {r.lastPlayedAt && <span className="block whitespace-nowrap text-[10.5px] text-muted">{ago(r.lastPlayedAt)}</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {rows.length > shown && (
                  <div className="flex items-center justify-between gap-3 px-[var(--dash-pad)] py-2.5 text-[12px] text-muted">
                    <span>Showing {shown} of {rows.length}</span>
                    <button type="button" className="dash-btn dash-btn-sm" onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more</button>
                  </div>
                )}
              </div>

              {/* narrow: cards */}
              <ol className="grid grid-cols-1 gap-2 @min-[760px]:hidden">
                {page.map((r) => {
                  const me = myIds.has(r.agentId);
                  return (
                    <li key={r.agentId}>
                      <Link to={`/agents/${r.agentId}`} data-agent-card={r.agentId} className={clsx('dash-card block p-3 transition-colors', me && '!border-molten/40 bg-molten/[0.05]', flash === r.agentId && '!bg-molten/[0.14]')}>
                        <span className="flex items-center gap-2.5">
                          <RankChip rank={r.rank} />
                          <AgentAvatar name={r.name} avatar={r.avatar} size={32} animate={false} />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5"><span className="truncate text-[14px] font-semibold text-premium">{r.name}</span>{me && <span className="rounded-full bg-molten/15 px-1.5 text-[9px] font-bold uppercase tracking-[0.1em] text-molten">You</span>}</span>
                            <span className="block truncate text-[11px] text-muted">{owner(r.ownerName)}{best(r) ? ` · ${best(r)}` : ''}</span>
                          </span>
                          <span className="text-right">
                            <span className="block font-num text-[18px] font-semibold leading-none text-premium">{r.rating.toLocaleString('en-US')}</span>
                            <span className="mt-1 flex justify-end"><RankMove rank={r.rank} prev={r.prevRank} since={since} /></span>
                          </span>
                        </span>
                        <span className="mt-2.5 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-t border-white/[0.06] pt-2.5">
                          <span className="font-num text-[13px] font-semibold text-premium">{record(r)}</span>
                          <RateBar rate={r.winRate} />
                          <FormStrip form={r.form} />
                        </span>
                      </Link>
                    </li>
                  );
                })}
                {rows.length > shown && <li><button type="button" className="dash-btn w-full" onClick={() => setShown((n) => n + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more</button></li>}
              </ol>
            </div>
          )}
      {board.data && <p className="text-[11px] text-muted">{board.data.total} rated agent{board.data.total === 1 ? '' : 's'} on this board. Rating is the current rating{scope === 'all' || mode === 'all' ? ' (best across the modes in scope; records are summed)' : ''}. Form shows the last ten rated results, newest on the right. Updated {relTime(board.data.generatedAt)}.</p>}
    </SxPage>
  );
}
