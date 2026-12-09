/**
 * <Stage> — the one wrapper every WebGL canvas on the site goes through. Deliberately free of three.js imports
 * so pages can use it (and show its poster) before the 3D chunk has downloaded.
 *
 *  - mounts the canvas only when near the viewport, after the browser is idle (text paints first) and after the
 *    first-visit brand intro has lifted; unless `keepMounted`, unmounts it again when it is scrolled far away;
 *  - global context budget (MAX_LIVE) so a page can never pile up contexts (browsers drop the oldest past ~16).
 *    When the budget is full, the least-recently-seen canvas that is far off-screen is evicted;
 *  - global build queue: only ONE canvas at a time goes from "mount" to "ready" (context creation, geometry,
 *    shader compile), each start on an idle slice, on-screen stages first — two canvases never compile at once;
 *  - optional `prepare()` (e.g. geometry built in a worker) runs before the canvas mounts;
 *  - the render loop runs only while on-screen and the tab is visible;
 *  - the canvas stays hidden behind a poster until its shaders are compiled (see warmup.tsx → api.onReady),
 *    then cross-fades in — no black box and no main-thread freeze while shaders compile;
 *  - `webglcontextlost` → poster again, then one or two remount attempts; WebGL failure → poster for good;
 *  - optional poster-only mode under prefers-reduced-motion.
 */
import { Component, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { wrapPos } from './posfix';
import { isIntroActive, whenIntroDone } from '../lib/introGate';

export interface StageApi {
  /** pass to <Canvas frameloop> */
  frameloop: 'always' | 'never';
  /** true while the stage is on-screen (independent of readiness) */
  visible: boolean;
  /** shaders compiled and first frame may render */
  ready: boolean;
  /** call once the scene is ready to be shown (Warmup does this) */
  onReady: () => void;
  /** pass to <Canvas onCreated> (wires context-loss handling) */
  onCreated: (state: { gl: { domElement: HTMLCanvasElement; debug?: { checkShaderErrors: boolean } } }) => void;
  /** pass to <Canvas eventSource> — always a live element, avoids R3F's connect(null) crash on fast unmounts */
  eventSource: HTMLElement;
  reducedMotion: boolean;
  /** coarse pointer / narrow screen */
  mobile: boolean;
}

export interface StageProps {
  className?: string;
  style?: CSSProperties;
  /** shown until the canvas is ready, while it is unmounted, and as the WebGL / reduced-motion fallback */
  poster?: ReactNode;
  children: (api: StageApi) => ReactNode;
  /** external pause (e.g. a parent knows the content is hidden) */
  active?: boolean;
  /** show only the poster when the user prefers reduced motion */
  staticWhenReduced?: boolean;
  /** keep the canvas mounted when scrolled far away (it only pauses) — no context churn while scrolling */
  keepMounted?: boolean;
  /** mount without waiting for idle (interactive pages where the canvas is the content) */
  eager?: boolean;
  /** margin (CSS) within which the canvas is mounted */
  mountMargin?: string;
  /**
   * async work to finish before the canvas mounts (e.g. building geometry in a worker). Runs once, as soon as
   * the stage wants to mount; errors / a 10 s timeout fall through to mounting anyway.
   */
  prepare?: () => Promise<unknown>;
}

/* ---------------------------------------------------------------- environment */
const mq = (q: string) => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches;
export const isMobileDevice = () => mq('(pointer: coarse)') || mq('(max-width: 767px)');
export const prefersReducedMotion = () => mq('(prefers-reduced-motion: reduce)');
const hasWebGL = () => typeof window !== 'undefined' && (typeof WebGL2RenderingContext !== 'undefined' || typeof WebGLRenderingContext !== 'undefined');
type Ric = (cb: () => void, o?: { timeout: number }) => number;
const ric = (cb: () => void, timeout: number) => {
  const r = (window as unknown as { requestIdleCallback?: Ric }).requestIdleCallback;
  if (r) r(cb, { timeout }); else setTimeout(cb, 60);
};

/* ---------------------------------------------------------------- live-context budget */
const MAX_LIVE = () => (isMobileDevice() ? 2 : 4);
interface LiveEntry { lastSeen: () => number; evictable: () => boolean; evict: () => void }
const live = new Map<number, LiveEntry>();
const waiters = new Set<() => void>();
let nextId = 1;
function tryAcquire(id: number, entry: LiveEntry) {
  if (live.has(id)) return true;
  if (live.size >= MAX_LIVE()) {
    // full: evict the least-recently-seen canvas that is far off-screen (never the one currently building)
    let victim: [number, LiveEntry] | null = null;
    for (const e of live) if (e[0] !== building && e[1].evictable() && (!victim || e[1].lastSeen() < victim[1].lastSeen())) victim = e;
    if (!victim) return false;
    live.delete(victim[0]);
    victim[1].evict();
  }
  live.set(id, entry);
  return true;
}
function release(id: number) {
  if (live.delete(id)) waiters.forEach((w) => w());
}

/* ---------------------------------------------------------------- build queue (one canvas compiles at a time) */
interface Builder { id: number; visible: () => boolean; go: () => void }
let building = 0;
let buildTimer = 0;
const buildQ: Builder[] = [];
function pumpBuild() {
  if (building || !buildQ.length) return;
  // on-screen stages first (stable sort keeps FIFO otherwise)
  buildQ.sort((a, b) => Number(b.visible()) - Number(a.visible()));
  const next = buildQ.shift()!;
  building = next.id;
  // a canvas that never reports ready must not block the page forever
  buildTimer = window.setTimeout(() => endBuild(next.id), 12000);
  // start on an idle slice so an in-flight scroll / input burst finishes first
  ric(() => { if (building === next.id) next.go(); }, 500);
}
function requestBuild(b: Builder) {
  buildQ.push(b);
  pumpBuild();
  return () => { const i = buildQ.indexOf(b); if (i >= 0) buildQ.splice(i, 1); };
}
function endBuild(id: number) {
  if (building !== id) return;
  building = 0;
  window.clearTimeout(buildTimer);
  // let the freshly-ready canvas paint its first frames before the next one starts
  window.setTimeout(pumpBuild, 250);
}

/** for perf probes: number of canvases currently allowed to hold a context / the one compiling */
if (typeof window !== 'undefined') {
  const w = window as unknown as { __stageLive: () => number; __stageBuilding: () => number };
  w.__stageLive = () => live.size;
  w.__stageBuilding = () => building;
}

/* ---------------------------------------------------------------- hooks */
function useIO(el: Element | null, rootMargin: string, cb: (on: boolean) => void) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') { ref.current(true); return; }
    const io = new IntersectionObserver((es) => { const e = es[es.length - 1]; if (e) ref.current(e.isIntersecting); }, { rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [el, rootMargin]);
}

function useDocVisible() {
  const [v, setV] = useState(() => typeof document === 'undefined' || !document.hidden);
  useEffect(() => {
    const on = () => setV(!document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return v;
}

/** Resolves once after the brand intro has lifted + first paint + idle, shared by every stage on the page. */
let idlePromise: Promise<void> | null = null;
function whenIdle() {
  if (!idlePromise) {
    idlePromise = whenIntroDone().then(() => new Promise<void>((res) => {
      requestAnimationFrame(() => requestAnimationFrame(() => ric(res, 900)));
    }));
  }
  return idlePromise;
}

class CanvasBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.warn('[3D] canvas failed, showing fallback', e); this.props.onError(); }
  render() { return this.state.failed ? null : this.props.children; }
}

/* ---------------------------------------------------------------- component */
export function Stage({ className, style, poster, children, active = true, staticWhenReduced = false, keepMounted = false, eager = false, mountMargin = '100% 0px', prepare }: StageProps) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  const [visible, setVisible] = useState(false);
  const [idle, setIdle] = useState(() => eager && !isIntroActive());
  const [prepared, setPrepared] = useState(!prepare);
  const [slot, setSlot] = useState(false);
  const [turn, setTurn] = useState(false);
  const [ready, setReady] = useState(false);
  const [lost, setLost] = useState(false);
  const [failed, setFailed] = useState(() => !hasWebGL());
  const [gen, setGen] = useState(0);
  const docVisible = useDocVisible();
  const [reduced] = useState(prefersReducedMotion);
  const [mobile] = useState(isMobileDevice);
  const id = useRef(0);
  if (!id.current) id.current = nextId++;
  const alive = useRef(true);
  const genRef = useRef(gen);
  genRef.current = gen;
  const retries = useRef(0);
  const farTimer = useRef<number>();
  const far = useRef(true);
  const onScreen = useRef(false);
  const lastSeen = useRef(0);
  const prepareRef = useRef(prepare);
  prepareRef.current = prepare;

  useEffect(() => {
    alive.current = true;
    const me = id.current;
    return () => {
      alive.current = false;
      window.clearTimeout(farTimer.current);
      release(me);
      endBuild(me);
      const i = buildQ.findIndex((b) => b.id === me);
      if (i >= 0) buildQ.splice(i, 1);
    };
  }, []);
  useEffect(() => {
    if (idle) return;
    let c = false;
    (eager ? whenIntroDone() : whenIdle()).then(() => { if (!c) setIdle(true); });
    return () => { c = true; };
  }, [idle, eager]);

  useIO(el, mountMargin, (on) => { if (on) { window.clearTimeout(farTimer.current); setNear(true); } });
  // unmount only after it has been far away for a while (avoids churn on fast scroll)
  useIO(el, '250% 0px', (on) => {
    far.current = !on;
    window.clearTimeout(farTimer.current);
    if (!on && !keepMounted) farTimer.current = window.setTimeout(() => { if (alive.current) setNear(false); }, 1500);
  });
  useIO(el, '0px', (on) => { onScreen.current = on; lastSeen.current = performance.now(); setVisible(on); });

  const posterOnly = failed || (staticWhenReduced && reduced);
  const want = !posterOnly && near && idle && !lost && !!el;

  // off-thread preparation (geometry worker etc.) while waiting for a context slot / build turn
  useEffect(() => {
    if (!want || prepared) return;
    const p = prepareRef.current;
    if (!p) { setPrepared(true); return; }
    let c = false;
    Promise.race([p().catch((e) => console.warn('[3D] prepare failed', e)), new Promise((r) => setTimeout(r, 10000))])
      .then(() => { if (!c) setPrepared(true); });
    return () => { c = true; };
  }, [want, prepared]);

  // context budget
  useEffect(() => {
    if (!want) { release(id.current); setSlot(false); return; }
    const entry: LiveEntry = {
      lastSeen: () => (onScreen.current ? Infinity : lastSeen.current),
      evictable: () => far.current && !onScreen.current,
      evict: () => { if (alive.current) { setSlot(false); setNear(false); } },
    };
    const attempt = () => { if (tryAcquire(id.current, entry)) { setSlot(true); waiters.delete(attempt); } };
    attempt();
    if (!live.has(id.current)) waiters.add(attempt);
    return () => { waiters.delete(attempt); };
  }, [want]);

  // build queue: wait for our turn before creating the context
  const canBuild = want && slot && prepared;
  useEffect(() => {
    if (!canBuild) { setTurn(false); return; }
    if (turn) return;
    return requestBuild({ id: id.current, visible: () => onScreen.current, go: () => { if (alive.current) setTurn(true); else endBuild(id.current); } });
  }, [canBuild, turn]);

  const mounted = canBuild && turn;
  useEffect(() => { if (!mounted) setReady(false); }, [mounted]);
  // hand the build lock on once compiled (or when the canvas went away before that)
  useEffect(() => { if (turn && (ready || !mounted)) endBuild(id.current); }, [turn, ready, mounted]);

  const onReady = useCallback(() => { if (alive.current) setReady(true); }, []);
  const onCreated = useCallback((state: { gl: { domElement: HTMLCanvasElement; debug?: { checkShaderErrors: boolean } } }) => {
    const myGen = genRef.current;
    const canvas = state.gl.domElement;
    // production: skip three's per program info log queries (getProgramInfoLog + 2x getShaderInfoLog on first use).
    // On ANGLE each is a synchronous GPU process round trip that waits for the compile, measured at 0.2 to 0.85 s
    // per batch of programs right after the stage is shown (warm up touch loop / SmoothDowngrade precompile).
    if (!import.meta.env.DEV && state.gl.debug) state.gl.debug.checkShaderErrors = false;
    if (import.meta.env.DEV) ((window as unknown as { __axionGL?: unknown[] }).__axionGL ??= []).push(state.gl);
    canvas.addEventListener('webglcontextlost', (e) => {
      // R3F force-loses the context ~500ms after a deliberate unmount — ignore those
      if (!alive.current || genRef.current !== myGen) return;
      e.preventDefault();
      console.warn('[3D] WebGL context lost — showing poster');
      setLost(true); setReady(false);
      release(id.current);
      if (retries.current++ < 2) {
        window.setTimeout(() => { if (alive.current) { setGen((g) => g + 1); setLost(false); } }, 1500 * retries.current);
      }
    }, { once: true });
  }, []);

  // drop generation on every unmount so stale context-loss events are ignored
  useEffect(() => { if (!mounted) setGen((g) => g + 1); }, [mounted]);

  const run = mounted && ready && visible && docVisible && active;
  const api: StageApi | null = el ? {
    frameloop: run ? 'always' : 'never', visible: visible && docVisible && active, ready, onReady, onCreated, eventSource: el, reducedMotion: reduced, mobile,
  } : null;

  return (
    <div ref={setEl} className={className} style={{ position: wrapPos(className), ...style }}>
      {poster && (
        <div aria-hidden className="pointer-events-none absolute inset-0"
          style={{ opacity: mounted && ready ? 0 : 1, transition: 'opacity 600ms ease', visibility: mounted && ready ? 'hidden' : 'visible', transitionProperty: 'opacity, visibility' }}>
          {poster}
        </div>
      )}
      {mounted && api && (
        <div key={gen} className="absolute inset-0" style={{ opacity: ready ? 1 : 0, transition: 'opacity 600ms ease' }}>
          <CanvasBoundary onError={() => { setFailed(true); release(id.current); }}>
            <Suspense fallback={null}>{children(api)}</Suspense>
          </CanvasBoundary>
        </div>
      )}
    </div>
  );
}

/** Generic poster for a top when no studio render exists: conic colour disc on a soft glow. */
export function TopPoster({ primary, secondary, src, alt = '' }: { primary: string; secondary: string; src?: string; alt?: string }) {
  const [bad, setBad] = useState(false);
  return (
    <div className="absolute inset-0 grid place-items-center" style={{ background: `radial-gradient(55% 50% at 50% 55%, ${primary}33, transparent 70%)` }}>
      {src && !bad ? (
        <img src={src} alt={alt} width={1024} height={1024} decoding="async" loading="lazy" onError={() => setBad(true)} className="h-[78%] w-[78%] object-contain" />
      ) : (
        <div className="relative aspect-square w-[38%] rounded-full" style={{ background: `conic-gradient(${primary} 0 62%, ${secondary} 62% 100%)`, boxShadow: `0 0 60px ${primary}44` }}>
          <div className="absolute inset-[34%] rounded-full bg-obsidian" />
        </div>
      )}
    </div>
  );
}
