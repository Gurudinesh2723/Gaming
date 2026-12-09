/**
 * DEV-ONLY preview route (/dev/games/:game) — runs a local sim in a worker and shows it through the real MatchView.
 * Query: ?mode=ffa6&venue=mudpit&seed=3&live=1&t=40&speed=1
 * Never linked from production navigation.
 */
import { Suspense, lazy, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import type { GameId, GameReplay } from '@vortrix/sim';
import { MatchView } from '../MatchView';
import { rendererFor } from '../registry';
import { GameLiveFeed, GameReplayPlayer, type GameSource } from '../common/source';

const StadiumPreview = lazy(() => import('./StadiumPreview'));
const KeyArt = lazy(() => import('./KeyArt'));

/** /dev/games/stadium previews the shared stadium + robot audience on its own; /dev/games/keyart stages the cover art */
export default function DevGames() {
  const { game = 'smash' } = useParams();
  if (game === 'keyart') return <Suspense fallback={null}><KeyArt /></Suspense>;
  return game === 'stadium' ? <Suspense fallback={null}><StadiumPreview /></Suspense> : <DevGamesMatch />;
}

function DevGamesMatch() {
  const { game = 'smash' } = useParams();
  const [q] = useSearchParams();
  const g = (['spin', 'smash', 'knockout', 'stackdown', 'turbodrift', 'chess', 'dotsboxes', 'quaddrop', 'fleetstrike', 'tankriot', 'chainburst', 'chaosrun', 'cricket', 'poker', 'corerun', 'survivalcrown', 'chaosgames', 'escapeprotocol', 'kartriot', 'spirerings', 'prismcircuit', 'relicrush', 'freezeline', 'stormisle'].includes(game) ? game : 'smash') as GameId;
  const [source, setSource] = useState<GameSource | null>(null);
  const [info, setInfo] = useState('Simulating match…');
  const key = q.toString();
  useEffect(() => {
    let dead = false;
    let timer = 0;
    setSource(null);
    const w = new Worker(new URL('./simWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<{ replay: GameReplay; ms: number }>) => {
      if (dead) return;
      const replay = ev.data.replay;
      (window as unknown as { __devReplay: GameReplay }).__devReplay = replay;
      setInfo(`sim ${ev.data.ms} ms · ${replay.frames.length} frames`);
      const lerp = rendererFor(g).lerp;
      if (q.get('live')) {
        // fake broadcast: push frames in real time, pause 4 s at every decision window
        const feed = new GameLiveFeed({ game: g, participants: replay.participants, modeId: replay.modeId, venue: replay.venue, extra: replay as unknown as Record<string, unknown> }, lerp);
        let i = 0, ev2 = 0, wi = 0, hold = 0;
        const hz = replay.hz;
        const step = () => {
          if (dead) return;
          if (hold > performance.now()) { timer = window.setTimeout(step, 50); return; }
          if (feed.window) feed.closeWindow();
          const t = i / hz;
          const win = replay.windows[wi];
          if (win && win.t <= t && wi > 0) { wi++; feed.openWindow(win.index, 4000, t); hold = performance.now() + 4000; timer = window.setTimeout(step, 50); return; }
          if (win && win.t <= t) wi++;
          const evs = [];
          while (ev2 < replay.events.length && replay.events[ev2].t <= t) evs.push(replay.events[ev2++]);
          if (i < replay.frames.length) feed.push(t, replay.frames[i], evs);
          i++;
          if (i >= replay.frames.length) { feed.end(replay.result); return; }
          timer = window.setTimeout(step, 1000 / hz);
        };
        step();
        setSource(feed);
      } else {
        const p = new GameReplayPlayer(replay, lerp);
        const t = Number(q.get('t') ?? 0);
        if (t) p.seek(t);
        if (q.get('speed')) p.speed = Number(q.get('speed'));
        if (q.get('pause')) p.playing = false;
        (window as unknown as { __devPlayer: GameReplayPlayer }).__devPlayer = p;
        setSource(p);
      }
      w.terminate();
    };
    w.postMessage({ game: g, modeId: q.get('mode') ?? undefined, venue: q.get('venue') ?? undefined, seed: Number(q.get('seed') ?? 7) });
    return () => { dead = true; window.clearTimeout(timer); w.terminate(); };
  }, [g, key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!source) return <div className="fixed inset-0 grid place-items-center bg-[var(--px-ink)] eyebrow">{info}</div>;
  return (
    <>
      <MatchView game={g} source={source} backTo="/" />
      <div className="fixed top-1 left-1/2 -translate-x-1/2 text-[9px] text-[var(--px-muted)] pointer-events-none z-50 opacity-60">DEV · {info}</div>
    </>
  );
}
