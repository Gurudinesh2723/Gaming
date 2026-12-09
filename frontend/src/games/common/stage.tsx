/** Shared pieces for the game stages (no three.js imports: safe for the page chunk). */
import { useEffect, useRef, useState } from 'react';
import type { GameEvent } from '@vortrix/sim';
import type { GameSource } from './source';

export type CameraId = string;
export interface CameraDef { id: CameraId; label: string; short: string; key: string }

/** Props every game's <Stage> takes (contract: docs/ARENA_V2.md §4). */
export interface GameStageProps {
  source: GameSource;
  camera: CameraId;
  /** participant slot to follow (cameras that track one competitor) */
  follow: number | null;
  onEvent?: (e: GameEvent) => void;
  onSelect?: (slot: number) => void;
  muted?: boolean;
  className?: string;
  active?: boolean;
  /** lighter embed: no shadows, capped DPR */
  lite?: boolean;
}

export function GamePoster({ src, label }: { src: string; label?: string }) {
  const base = src.replace(/\.jpg$/, '');
  return (
    <div className="absolute inset-0 grid place-items-center bg-[var(--px-ink)]">
      <img src={src} srcSet={`${base}-960.jpg 960w, ${src} 1920w`} sizes="100vw" alt="" width={1920} height={1080} decoding="async"
        className="absolute inset-0 size-full object-cover opacity-45" />
      <div className="absolute inset-0 bg-gradient-to-t from-[var(--px-ink)] via-transparent to-[var(--px-ink)]/40" />
      {label && <span className="relative text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--px-text-2)]">{label}</span>}
    </div>
  );
}

/** HUD tick: samples the source at ≤ hz (default 12) — the 3D loop never calls React setState. */
export function useGameTick(source: GameSource | null, hz = 12) {
  const [tick, setTick] = useState<{ t: number; frame: number[]; rate: number; n: number }>({ t: 0, frame: [], rate: 1, n: 0 });
  useEffect(() => {
    if (!source) return;
    let lastT = -1, lastW: unknown = undefined, n = 0;
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      // the 3D stage advances the clock; if it is not running (poster / reduced motion) advance here instead
      if (source.t === lastT && source.window === lastW && source.rate === 0) return;
      const frame: number[] = [];
      if (source.sample(frame) || source.t !== lastT || source.window !== lastW) {
        lastT = source.t; lastW = source.window;
        setTick({ t: source.t, frame, rate: source.rate, n: ++n });
      }
    }, 1000 / hz);
    return () => clearInterval(id);
  }, [source, hz]);
  return tick;
}

/**
 * Drives the source clock when no 3D stage is running (poster-only under reduced motion, WebGL failure):
 * the stage calls `markDriven()` every frame; if that stops for 300 ms this takes over at 20 Hz.
 */
const driven = new WeakMap<GameSource, number>();
export function markDriven(s: GameSource) { driven.set(s, performance.now()); }
export function useFallbackClock(source: GameSource | null) {
  const last = useRef(performance.now());
  useEffect(() => {
    if (!source) return;
    last.current = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.25, (now - last.current) / 1000);
      last.current = now;
      if (now - (driven.get(source) ?? 0) > 300 && !document.hidden) source.update(dt);
    }, 50);
    return () => clearInterval(id);
  }, [source]);
}

export function clock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
