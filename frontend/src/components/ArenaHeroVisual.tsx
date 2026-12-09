/**
 * AI Arena hero visual. If a broadcast is live: a muted mini live view (server SSE frames only).
 * Otherwise: a stadium backdrop with three original tops orbiting and spinning. One canvas either way,
 * paused when off-screen.
 */
import { wrapPos } from '../three/posfix';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { MatchConfig, ReplayAgentMeta, SimEvent } from '@vortrix/sim';
import { sse } from '../lib/api';
import { LiveFeed } from '../three/battle/source';
import { clock, formatLabel, useHudTick } from '../three/battle/hud';
import { Stage, TopPoster } from '../three/Stage';
import { sceneSrcSet } from '../three/posters';
import { SpinLoader } from './ui';

// three.js / drei only load when a canvas is about to mount
const BattleStage = lazy(() => import('../three/battle/BattleStage').then((m) => ({ default: m.BattleStage })));
const ArenaBackdropCanvas = lazy(() => import('../three/ArenaBackdrop').then((m) => ({ default: m.ArenaBackdropCanvas })));

function BackdropPoster() {
  const s = sceneSrcSet('ai-arena');
  return (
    <div className="absolute inset-0">
      <img src={s.src} srcSet={s.srcSet} sizes="(min-width: 1024px) 50vw, 100vw" alt="" width={1920} height={1080} decoding="async"
        className="absolute inset-0 size-full object-cover opacity-50" />
      <div className="absolute inset-[30%]"><TopPoster primary="var(--px-acc-2)" secondary="var(--px-text-2)" /></div>
    </div>
  );
}

function Backdrop() {
  return (
    <Stage className="absolute inset-0" poster={<BackdropPoster />}>
      {(stage) => <ArenaBackdropCanvas stage={stage} />}
    </Stage>
  );
}

function LiveMini({ id }: { id: string | number }) {
  const feed = useMemo(() => new LiveFeed(), [id]);
  const [agents, setAgents] = useState<ReplayAgentMeta[] | null>(null);
  const [config, setConfig] = useState<MatchConfig | null>(null);
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    const off = sse(`/matches/${id}/live`, {
      init: (d: { agents: ReplayAgentMeta[]; config: MatchConfig }) => { feed.setAgents(d.agents); setAgents(d.agents); setConfig(d.config); },
      frame: (d: { t: number; frame: number[]; events?: SimEvent[] }) => feed.push(d.t, d.frame, d.events ?? []),
      end: () => setEnded(true),
    });
    return off;
  }, [id, feed]);
  const tick = useHudTick(agents ? feed : null, 4);
  return (
    <div className="absolute inset-0">
      {agents && config ? (
        <Suspense fallback={<div className="grid h-full place-items-center"><SpinLoader label="Joining broadcast" /></div>}>
          <BattleStage className="absolute inset-0" source={feed} arena={config.arena ?? 'titanium'} camera="broadcast" follow={null} muted lite />
        </Suspense>
      ) : <div className="grid h-full place-items-center"><SpinLoader label="Joining broadcast" /></div>}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-obsidian/85 to-transparent p-4">
        <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-premium">
          <span className={ended ? 'size-2 rounded-full bg-carbon' : 'size-2 animate-pulse rounded-full bg-molten'} />{ended ? 'Ended' : 'Live now'} · {formatLabel(config?.format)}
        </span>
        <span className="font-num text-[18px] text-premium">{clock(tick.t)}</span>
      </div>
      <Link to={ended ? `/match/${id}` : `/match/${id}`} className="absolute inset-0" aria-label={ended ? 'Watch the replay' : 'Watch the live broadcast'}>
        <span className="absolute bottom-4 right-4 inline-flex h-9 items-center bg-premium px-4 text-[11px] font-semibold uppercase tracking-[0.16em] text-obsidian">
          {ended ? 'Watch replay →' : 'Watch live →'}
        </span>
      </Link>
    </div>
  );
}

/** Hero visual: pass the current live broadcast id (if any). */
/** Hero visual: pass the current live broadcast id, null when none is live, or undefined while still loading
 *  (a poster is shown until the answer is known, so a canvas is never mounted and immediately swapped). */
export function ArenaHeroVisual({ liveId, className }: { liveId?: string | number | null; className?: string }) {
  return (
    <div className={className} style={{ position: wrapPos(className) }}>
      {liveId === undefined ? <BackdropPoster /> : liveId != null ? <LiveMini key={String(liveId)} id={liveId} /> : <Backdrop />}
    </div>
  );
}
