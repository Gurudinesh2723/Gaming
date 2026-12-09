/** Spin HUD for the unified match page: reuses the classic Spin roster / kill feed. */
import { useMemo } from 'react';
import { type ReplayAgentMeta } from '@vortrix/sim';
import { KillFeed, Roster, tallyScores, teamNamesFrom, type FeedItem } from '../../three/battle/hud';
import { teamColor } from '../../three/battle/constants';
import type { KOEvent } from '../../three/battle/source';
import { GameTitle, StatusPill } from '../common/hudkit';
import { clock } from '../common/stage';
import type { GameHudProps } from '../common/hudTypes';
import { spinAgents } from './adapter';

export function SpinHud({ source, tick, follow, onSelect, small, status }: GameHudProps) {
  const agents: ReplayAgentMeta[] = useMemo(() => spinAgents(source), [source]);
  const evs = source.eventsUntilNow();
  const kos = new Map<number, KOEvent>();
  for (const e of evs) if (e.type === 'ko' && !kos.has(e.a as number)) kos.set(e.a as number, e as unknown as KOEvent);
  const teams = [...new Set(agents.map((a) => a.team))].sort((a, b) => a - b);
  const names = teamNamesFrom(agents);
  const scores = source.result && status === 'final' ? source.result.teamScores : tallyScores(agents, [...kos.values()], teams.length);
  const feed: FeedItem[] = [...kos.values()].filter((k) => tick.t - k.t < 10).map((k) => ({ id: `${k.a}-${k.t}`, ko: k, at: k.t }));
  return (
    <div className="absolute inset-0 pointer-events-none select-none">
      <div className="absolute top-2 sm:top-3 left-1/2 -translate-x-1/2">
        <GameTitle game="SPIN" sub={
          <div className="mt-1 flex items-center gap-3 bg-[var(--px-ink)]/80 px-3 py-1">
            {teams.length === 2 && <span className="font-num text-xl text-white tabular-nums"><span style={{ color: teamColor(teams[0]) }}>{scores[teams[0]] ?? 0}</span> : <span style={{ color: teamColor(teams[1]) }}>{scores[teams[1]] ?? 0}</span></span>}
            <span className="font-num text-xl text-white tabular-nums">{clock(tick.t)}</span>
            <StatusPill status={status} />
            {!small && teams.length === 2 && <span className="text-[10px] tracking-[0.16em] uppercase text-[var(--px-muted)] max-w-[220px] truncate">{names[0]} vs {names[1]}</span>}
          </div>
        } />
      </div>
      {teams.length === 2 ? (
        <>
          <div className="absolute left-2 sm:left-3 top-[104px]"><Roster agents={agents} team={teams[0]} frame={tick.frame} side="left" selected={follow} onSelect={onSelect} kos={kos} compact={small} /></div>
          <div className="absolute right-2 sm:right-3 top-[104px]"><Roster agents={agents} team={teams[1]} frame={tick.frame} side="right" selected={follow} onSelect={onSelect} kos={kos} compact={small} /></div>
        </>
      ) : (
        <div className="absolute left-2 sm:left-3 top-[104px] flex flex-col gap-1">
          {teams.map((t) => <Roster key={t} agents={agents} team={t} frame={tick.frame} side="left" selected={follow} onSelect={onSelect} kos={kos} compact />)}
        </div>
      )}
      <div className="absolute right-2 sm:right-3 bottom-[150px]"><KillFeed items={feed} agents={agents} /></div>
    </div>
  );
}
export default SpinHud;
