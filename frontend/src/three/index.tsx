/**
 * PUBLIC 3D CONTRACT (owner: 3D agent). Other agents import ONLY from 'src/three'.
 *  - <HeroScene className? focus?/>                                      cinematic homepage hero
 *  - <TopShowcase config exploded? autoRotate? spinning? className? poster?/>   product viewer
 *  - <MachinesShowcase entries className? renderCell?/>                  four tops in one shared canvas
 * These are LIGHT wrappers: three.js / drei / postprocessing are code-split and only downloaded when a canvas is
 * about to mount (near the viewport, after first paint). Every canvas goes through <Stage> (poster fallback,
 * off-screen pause/unmount, context budget, context-loss recovery, shader warm-up).
 * Raw R3F pieces (TopModel, SpinFX, SpinningTop) live in their own modules — import them directly from
 * './three/TopModel' / './three/SpinFX' inside your own <Canvas>.
 * Battle rendering (BattleViewer/MatchReplay pages) is internal to the 3D agent (src/three/battle).
 */
import { lazy, useMemo, useRef, useState, type ReactNode } from 'react';
import { Stage, TopPoster } from './Stage';
import { sceneSrcSet } from './posters';
import { useDeviceProfile, useMediaQuery } from './device';
import { wrapPos } from './posfix';
import type { TopShowcaseProps } from './TopShowcase';
import type { HeroFocus } from './HeroScene';
import type { MachineEntry } from './MachinesShowcase';

export type { TopShowcaseProps, HeroFocus, MachineEntry };
export { Stage, TopPoster } from './Stage';
export type { StageApi } from './Stage';

const TopShowcaseCanvas = lazy(() => import('./TopShowcase').then((m) => ({ default: m.TopShowcaseCanvas })));
const HeroCanvas = lazy(() => import('./HeroScene').then((m) => ({ default: m.HeroCanvas })));
const MachinesCanvas = lazy(() => import('./MachinesShowcase').then((m) => ({ default: m.MachinesCanvas })));

export function TopShowcase(props: TopShowcaseProps) {
  const { className, poster, config } = props;
  return (
    <Stage className={className} style={{ background: '#151922' }} eager keepMounted
      poster={<TopPoster primary={config.colorPrimary} secondary={config.colorSecondary} src={poster} />}>
      {(stage) => <TopShowcaseCanvas {...props} stage={stage} />}
    </Stage>
  );
}

export function HeroScene({ className, focus }: { className?: string; focus?: HeroFocus }) {
  const s = sceneSrcSet('collision');
  return (
    <Stage className={className} style={{ background: '#090B10', overflow: 'hidden' }} mountMargin="0px" keepMounted
      poster={<img src={s.src} srcSet={s.srcSet} sizes="100vw" alt="" width={1920} height={1080} {...{ fetchpriority: "high" }} decoding="async"
        className="absolute inset-0 size-full object-cover opacity-70" style={{ objectPosition: '70% 50%' }} />}>
      {(stage) => <HeroCanvas focus={focus} stage={stage} />}
    </Stage>
  );
}

/** A row (desktop) / 2×2 grid (mobile) of spinning tops in ONE shared canvas. Hover / focus a cell to slow it down. */
export function MachinesShowcase({ entries, className, renderCell }: {
  entries: MachineEntry[]; className?: string;
  /** optional custom label block per cell */
  renderCell?: (e: MachineEntry, i: number, hovered: boolean) => ReactNode;
}) {
  const dev = useDeviceProfile();
  const narrow = useMediaQuery('(max-width: 767px)');
  const cols = narrow ? 2 : entries.length;
  const rows = Math.ceil(entries.length / cols);
  const rates = useMemo(() => entries.map(() => ({ current: dev.reducedMotion ? 0.08 : 1 })), [entries, dev.reducedMotion]);
  const hovered = useRef(-1);
  const [hov, setHov] = useState(-1);
  const setHover = (i: number) => {
    hovered.current = i; setHov(i);
    rates.forEach((r, k) => { r.current = dev.reducedMotion ? 0.08 : k === i ? 0.1 : 1; });
  };
  return (
    <div className={className} style={{ position: wrapPos(className) }}>
      <Stage className="absolute inset-0" keepMounted poster={<MachinesPoster entries={entries} cols={cols} rows={rows} />}>
        {(stage) => <MachinesCanvas entries={entries} cols={cols} rates={rates} hovered={hovered} stage={stage} maxDpr={dev.maxDpr} />}
      </Stage>
      <div className="relative grid h-full" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
        {entries.map((e, i) => (
          <button
            key={i} type="button"
            onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(-1)} onFocus={() => setHover(i)} onBlur={() => setHover(-1)}
            onClick={() => setHover(hov === i ? -1 : i)}
            aria-label={`${e.name}, ${e.label} class. Hover to slow and inspect.`}
            className="group relative flex flex-col justify-end border-line text-left outline-none [&:not(:last-child)]:md:border-r"
          >
            {renderCell ? renderCell(e, i, hov === i) : (
              <span className="block px-4 pb-5">
                <span className="eyebrow" style={{ color: e.accent }}>{e.label}</span>
                <span className="mt-1 block font-display text-[28px] font-extrabold text-premium">{e.name}</span>
                {e.blurb && <span className="mt-1 block text-[13px] text-titanium/80">{e.blurb}</span>}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

function MachinesPoster({ entries, cols, rows }: { entries: MachineEntry[]; cols: number; rows: number }) {
  return (
    <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
      {entries.map((e, i) => (
        <div key={i} className="relative">
          <div className="absolute inset-x-0 top-0 h-[62%]">
            <TopPoster primary={e.config.colorPrimary} secondary={e.config.colorSecondary} />
          </div>
        </div>
      ))}
    </div>
  );
}
