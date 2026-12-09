/**
 * Autoplaying, muted, looping mini broadcast of a real featured replay (server data only).
 * Lazy: the replay is fetched and the canvas mounted only once the block scrolls near the viewport,
 * and the render loop pauses whenever it is off-screen.
 */
import { wrapPos } from '../three/posfix';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Replay } from '@vortrix/sim';
import { api } from '../lib/api';
import { ReplayPlayer, type KOEvent } from '../three/battle/source';
import { clock, formatLabel, tallyScores, teamNamesFrom, useHudTick } from '../three/battle/hud';
import { teamColor } from '../three/battle/constants';
import { useInView } from '../three/visibility';
import { SpinLoader } from './ui';

const BattleStage = lazy(() => import('../three/battle/BattleStage').then((m) => ({ default: m.BattleStage })));

export interface FeaturedMatch {
  id: number | string; format: string; arena?: string; isDemo?: boolean;
  teams?: { name?: string }[];
  result?: { winnerTeam: number | null; teamScores: number[]; reason: string; duration: number };
}

function Hud({ player, replay, names, href }: { player: ReplayPlayer; replay: Replay; names: string[]; href: string }) {
  const tick = useHudTick(player, 6);
  const agents = replay.agents;
  const teams = [...new Set(agents.map((a) => a.team))].sort((a, b) => a - b);
  const kos: KOEvent[] = [];
  agents.forEach((_, i) => { const k = player.koFor(i); if (k) kos.push(k); });
  const scores = tallyScores(agents, kos, teams.length);
  return (
    <>
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 bg-gradient-to-b from-obsidian/85 to-transparent p-4 sm:p-5">
        <div className="flex min-w-0 items-center gap-3">
          {teams.slice(0, 2).map((t, i) => (
            <div key={t} className={i === 1 ? 'order-3 min-w-0' : 'min-w-0'}>
              <div className="flex items-center gap-2">
                <span className="h-5 w-[3px]" style={{ background: teamColor(t) }} />
                <span className="hidden max-w-[220px] truncate font-display text-[20px] font-bold text-premium sm:inline">{names[i]}</span>
              </div>
            </div>
          ))}
          <div className="order-2 flex items-baseline gap-2 border-x border-line px-3 font-num text-[26px] font-semibold leading-none text-premium sm:text-[32px]">
            <span>{scores[teams[0]] ?? 0}</span><span className="text-muted">:</span><span>{scores[teams[1]] ?? 0}</span>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="font-num text-[22px] leading-none text-premium">{clock(tick.t)}</div>
          <div className="eyebrow mt-1 !text-[10px] !text-electric">Replay · muted</div>
        </div>
      </div>
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 bg-gradient-to-t from-obsidian/90 to-transparent p-4 sm:p-5">
        <div className="pointer-events-none">
          <div className="eyebrow">{formatLabel(replay.config.format)} · {(replay.config.arena ?? 'titanium').replace('-', ' ')}</div>
          <div className="mt-2 h-[2px] w-40 bg-carbon sm:w-64"><div className="h-full bg-electric" style={{ width: `${Math.min(100, (tick.t / Math.max(1, player.duration)) * 100)}%` }} /></div>
        </div>
        <Link to={href} className="pointer-events-auto inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap bg-premium px-4 text-[11px] font-semibold uppercase tracking-[0.16em] text-obsidian transition-colors hover:bg-white">
          <span className="sm:hidden">Full replay</span><span className="hidden sm:inline">Watch full replay</span> <span aria-hidden>→</span>
        </Link>
      </div>
    </>
  );
}

export function FeaturedBattle({ match, className, onReplay }: { match: FeaturedMatch; className?: string; onReplay?: (r: Replay) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const near = useInView(wrap, '300px', true);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const nav = useNavigate();
  const href = `/match/${match.id}`;

  useEffect(() => {
    if (!near || replay) return;
    let c = false;
    api<Replay>(`/matches/${match.id}/replay`).then((r) => { if (!c) { setReplay(r); onReplay?.(r); } }).catch((e) => { if (!c) setErr(e?.message ?? 'Replay unavailable'); });
    return () => { c = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [near, match.id, replay]);

  const player = useMemo(() => (replay ? new ReplayPlayer(replay) : null), [replay]);
  // loop: hold the final frame for 2.5s, then restart
  useEffect(() => {
    if (!player) return;
    let holdUntil = 0;
    const id = setInterval(() => {
      if (player.playing) return;
      const now = performance.now();
      if (!holdUntil) holdUntil = now + 2500;
      else if (now >= holdUntil) { holdUntil = 0; player.seek(0); player.playing = true; }
    }, 250);
    return () => clearInterval(id);
  }, [player]);

  const names = replay ? teamNamesFrom(replay.agents, (match.teams ?? []).map((t) => t?.name)) : [];

  return (
    <div ref={wrap} className={className} style={{ position: wrapPos(className) }}>
      <div className="absolute inset-0 overflow-hidden bg-graphite">
        {player && replay ? (
          <>
            <Suspense fallback={<div className="grid h-full place-items-center"><SpinLoader label="Loading arena" /></div>}>
              <BattleStage
                className="absolute inset-0" source={player} arena={replay.config.arena ?? 'titanium'} camera="cinematic" follow={null}
                muted lite
              />
            </Suspense>
            <button type="button" onClick={() => nav(href)} aria-label="Open the full replay" className="absolute inset-0 cursor-pointer" />
            <Hud player={player} replay={replay} names={names} href={href} />
          </>
        ) : (
          <div className="grid h-full place-items-center">
            {err ? <div className="text-center"><div className="eyebrow !text-molten">Replay unavailable</div><Link to={href} className="mt-2 inline-block text-[13px] text-titanium underline">Open match</Link></div>
              : <SpinLoader label="Loading featured battle" />}
          </div>
        )}
      </div>
    </div>
  );
}
