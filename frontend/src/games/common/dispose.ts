import { useEffect, useRef, type DependencyList } from 'react';

/**
 * Dispose GPU resources on unmount — but deferred, and cancelled if the same resources are re-mounted right away
 * (React StrictMode's simulated unmount). Disposing a material while renderer.compileAsync polls it throws inside
 * three ("reading 'isReady'") and stalls <Warmup> until its timeout.
 */
export function useDisposeLater(fn: () => void, deps: DependencyList) {
  const pending = useRef<{ id: number; deps: DependencyList } | null>(null);
  useEffect(() => {
    const p = pending.current;
    if (p && p.deps.length === deps.length && p.deps.every((d, i) => d === deps[i])) window.clearTimeout(p.id);
    pending.current = null;
    const f = fn;
    // 6 s outlasts the warmup's compile wait (capped at 4 s), so switching matches quickly never disposes a material
    // three is still compiling (which threw "reading 'isReady'").
    return () => { pending.current = { id: window.setTimeout(f, 6000), deps }; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
