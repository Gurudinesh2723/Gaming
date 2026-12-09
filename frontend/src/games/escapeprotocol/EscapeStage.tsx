/**
 * ProxPlay Escape Protocol 3D stage: four facilities inside the shared hall stadium with the robot agent crowd
 * watching from the galleries. Operatives race their own isolated copies of the same facility, drawn together on one
 * layout as a squad of holographic racers. A camera director follows the leader, cuts to doors, hacks, lockouts and
 * escapes, and closes on the helicopter extraction.
 */
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { epCellCenter, type GameEvent } from '@vortrix/sim';
import { Stage, type StageApi } from '../../three/Stage';
import { ScreenToneMapping, SmoothDowngrade, Warmup } from '../../three/warmup';
import { BloomVignette } from '../../three/post';
import { useDeviceProfile } from '../../three/env';
import { useDisposeLater } from '../common/dispose';
import { Particles, dotTex, type ParticlesHandle } from '../common/particles';
import { GamePoster, markDriven, type GameStageProps } from '../common/stage';
import { DeferredEnv, FormerSet } from '../common/env';
import type { GameSource } from '../common/source';
import { cleanName } from '../common/hudkit';
import { Stadium, createCrowdBus, matchSeed, type CrowdBus } from '../common/stadium';
import { EFL, EPF, EPG, EPP, EPS, EST, FacilityModel, epField, epGlobal, ghostOffset, goTimeOf, loadoutOf, opColors, stagesOf } from './frames';
import { FacilityView, LOOKS } from './facilityView';
import { AgentKit, OP_SCALE } from './agentKit';

interface Fx { sparks: ParticlesHandle | null; debris: ParticlesHandle | null }
interface World { frame: number[]; round: number; phase: number; pt: number; follow: number; view: FacilityView | null; moment: { slot: number; t: number; kind: string } | null }

function makeTag(name: string, color: string) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 56;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(4,10,14,0.82)'; g.beginPath(); g.moveTo(10, 4); g.lineTo(252, 4); g.lineTo(244, 52); g.lineTo(2, 52); g.closePath(); g.fill();
  g.fillStyle = color; g.fillRect(10, 4, 8, 48);
  g.font = '600 26px Inter, system-ui, sans-serif'; g.fillStyle = '#F5F7FA'; g.textBaseline = 'middle';
  let s = cleanName(name);
  while (g.measureText(s).width > 214 && s.length > 3) s = s.slice(0, -2) + '…';
  g.fillText(s, 28, 29);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const sp = new THREE.Sprite(mat); sp.renderOrder = 40; sp.scale.set(1.9, 0.42, 1);
  return { sp, tex, mat };
}

class Arena {
  root = new THREE.Group();
  kit: AgentKit;
  colors: string[];
  tags: ReturnType<typeof makeTag>[];
  views: FacilityView[] = [];
  view: FacilityView | null = null;
  model: FacilityModel;
  shake = 0;
  private warm = new THREE.Scene();
  private round = -1;
  private cam: THREE.Camera | null = null;
  private v = new THREE.Vector3();
  constructor(private source: GameSource, private fx: Fx, private bus: CrowdBus, public low: boolean) {
    const n = source.participants.length;
    this.colors = opColors(source);
    this.kit = new AgentKit(n, this.colors, source.participants.map((p, i) => loadoutOf(p.loadout, i).colorSecondary));
    this.root.add(this.kit.group);
    this.tags = source.participants.map((p, i) => makeTag(p.name, this.colors[i]));
    for (const t of this.tags) this.root.add(t.sp);
    this.model = new FacilityModel(source);
    for (const L of stagesOf(source).layouts) { const v = new FacilityView(L, low); this.views.push(v); this.warm.add(v.group); }
    if (import.meta.env.DEV) (window as unknown as { __epArena?: Arena }).__epArena = this;
  }
  setCamera(c: THREE.Camera) { this.cam = c; }
  prewarm(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) { try { void gl.compileAsync(this.warm, camera, scene); } catch { /* lazy */ } }
  private ensure(round: number) {
    if (round === this.round && this.view) return;
    this.round = round;
    if (this.view) { this.root.remove(this.view.group); this.warm.add(this.view.group); }
    this.view = this.views[Math.max(0, Math.min(this.views.length - 1, round))];
    this.root.add(this.view.group);
  }
  pos(world: World, s: number): [number, number] {
    const f = world.frame, n = this.source.participants.length;
    const [ox, oz] = ghostOffset(s, n);
    return [epField(f, s, EPF.X) + ox, epField(f, s, EPF.Z) + oz];
  }

  onEvent(e: GameEvent, world: World) {
    const f = world.frame, n = this.source.participants.length;
    const ok = f.length >= n * EPS;
    const s = e.slot as number;
    const burst = (count: number, color: string, up = 3, spread = 3, y = 1.2) => { if (!ok || s === undefined || s < 0) return; const [x, z] = this.pos(world, s); this.fx.sparks?.emit({ n: count, x, y, z, jitter: 0.4, spread, up, life: 0.8, size: 0.08, gravity: 4, color: new THREE.Color(color) }); };
    switch (e.type) {
      case 'door': burst(60, e.kind === 'blast' ? '#ffb020' : '#3dffb0', 4, 4); world.moment = { slot: s, t: e.t, kind: 'door' }; this.bus.cue('cheer', 0.55); break;
      case 'keycard': burst(50, '#21e6ff'); world.moment = { slot: s, t: e.t, kind: 'item' }; this.bus.cue('applause', 0.4); break;
      case 'cell': burst(50, '#3dffb0'); this.bus.cue('applause', 0.4); break;
      case 'terminal': burst(70, '#19e39a', 4, 3.5, 1.5); world.moment = { slot: s, t: e.t, kind: 'terminal' }; this.bus.cue('cheer', 0.5); break;
      case 'lockout': burst(80, '#ff2e5b', 2, 5); world.moment = { slot: s, t: e.t, kind: 'lockout' }; this.shake = Math.min(1, this.shake + 0.3); this.bus.cue('gasp', 0.8); break;
      case 'laser_hit': burst(45, '#ff2e5b', 2, 3); this.bus.cue('gasp', 0.5); break;
      case 'crush': burst(40, '#ffb020', 2, 3); this.bus.cue('gasp', 0.5); break;
      case 'plate': burst(20, '#ffb020', 1, 2, 0.2); break;
      case 'escape': {
        const first = Number(e.order) === 1;
        burst(first ? 180 : 90, '#3dffb0', first ? 7 : 5, first ? 7 : 5);
        world.moment = { slot: s, t: e.t, kind: 'escape' };
        this.bus.cue('cheer', first ? 1 : 0.7);
        break;
      }
      case 'round': this.bus.cue('applause', 0.6); break;
      case 'countdown': this.bus.cue('tension', 0.6); break;
      case 'go': this.bus.cue('cheer', 0.8); break;
      case 'round_end': this.bus.cue('applause', 0.85); break;
      case 'winner': this.bus.cue('victory', 1); break;
    }
  }

  update(world: World, dt: number, wall: number) {
    const src = this.source, f = world.frame, n = src.participants.length;
    const ok = f.length >= n * EPS;
    const round = ok ? Math.round(epGlobal(f, n, EPG.Round)) : 0;
    this.ensure(round);
    world.round = round; world.view = this.view;
    world.phase = ok ? epGlobal(f, n, EPG.Phase) : EPP.Intro;
    world.pt = ok ? epGlobal(f, n, EPG.PhaseTime) : 0;
    this.model.sync(round);
    const go = world.phase >= EPP.Play ? goTimeOf(src, round) : null;
    const rt = go === null ? null : src.t - go;
    let best = 0, exitOpen = false;
    const leader = ok ? Math.round(epGlobal(f, n, EPG.Leader)) : -1;
    for (let s = 0; s < n; s++) if (ok && !(epField(f, s, EPF.Flags) & EFL.Eliminated)) { best = Math.max(best, epField(f, s, EPF.Override)); }
    if (ok && leader >= 0) {
      const L = this.view!.layout, d = epField(f, leader, EPF.Done), items = epField(f, leader, EPF.Items), ov = epField(f, leader, EPF.Override);
      exitOpen = L.type === 'lockdown' ? items > 0 : L.type === 'override' ? ov >= 3 : L.type === 'final' ? items >= 2 && ov >= 1 : true;
      void d;
    }
    this.view!.update(world.phase === EPP.Play || world.phase === EPP.Results ? rt : null, src.t, wall, this.model, { overrideBest: best, exitOpen: exitOpen || this.model.exitAt !== null });
    this.shake = Math.max(0, this.shake - dt * 2.4);
    const cam = this.cam;
    const want = new Set<number>();
    if (world.follow >= 0) want.add(world.follow);
    if (leader >= 0) want.add(leader);
    if (ok) {
      const ord: number[] = [];
      for (let s = 0; s < n; s++) if (!(epField(f, s, EPF.Flags) & EFL.Eliminated)) ord.push(s);
      ord.sort((a, b) => epField(f, b, EPF.Progress) - epField(f, a, EPF.Progress));
      for (const s of ord.slice(0, 3)) want.add(s);
    }
    const shown: THREE.Vector3[] = [];
    for (let s = 0; s < n; s++) {
      const st = ok ? epField(f, s, EPF.State) : EST.Idle;
      const elim = ok && (epField(f, s, EPF.Flags) & EFL.Eliminated) > 0;
      const [x, z] = ok ? this.pos(world, s) : [0, 0];
      const vis = this.kit.pose(s, x, z, ok ? epField(f, s, EPF.Yaw) : 0, st, st === EST.Run, wall, dt, ok && !elim, s === world.follow || (world.follow < 0 && s === leader));
      const tag = this.tags[s];
      if (!vis || !cam || world.phase === EPP.Ended) { tag.sp.visible = false; continue; }
      tag.sp.position.set(x, 2.6 * OP_SCALE / 1.25, z);
      const d = cam.position.distanceTo(tag.sp.position);
      const k = Math.max(0.55, Math.min(2.2, d / 16));
      tag.sp.scale.set(1.6 * k, 0.35 * k, 1);
      const show = d < 70 && want.has(s) && !shown.some((q) => Math.abs(q.x - x) < 1.4 && Math.abs(q.z - z) < 1.4);
      tag.sp.visible = show;
      if (show) shown.push(tag.sp.position.clone());
    }
    this.kit.commit();
    if (ok) {
      const esc = epGlobal(f, n, EPG.Escaped), keep = epGlobal(f, n, EPG.Keep);
      const ten = world.phase === EPP.Play ? Math.min(1, 0.25 + 0.6 * Math.pow(Math.min(1, esc / Math.max(1, keep)), 2) + (round === 3 ? 0.2 : 0)) : world.phase === EPP.Countdown ? 0.55 : 0.12;
      this.bus.setTension(ten);
    }
  }
  dispose() { for (const v of this.views) v.dispose(); this.kit.dispose(); for (const t of this.tags) { t.tex.dispose(); t.mat.dispose(); } }
}

function Rig({ source, world, fx, onEvent, timeScale, bus, arenaRef, low, follow }: {
  source: GameSource; world: World; fx: Fx; onEvent: React.MutableRefObject<((e: GameEvent) => void) | undefined>;
  timeScale: { current: number }; bus: CrowdBus; arenaRef: React.MutableRefObject<Arena | null>; low: boolean; follow: number | null;
}) {
  const arena = useMemo(() => new Arena(source, fx, bus, low), [source, fx, bus]); // eslint-disable-line react-hooks/exhaustive-deps
  arena.low = low;
  useDisposeLater(() => arena.dispose(), [arena]);
  arenaRef.current = arena;
  const camera = useThree((s) => s.camera), gl = useThree((s) => s.gl), scene = useThree((s) => s.scene);
  arena.setCamera(camera);
  world.follow = follow ?? -1;
  useEffect(() => { const a = window.setTimeout(() => arena.prewarm(gl, scene, camera), 1500); return () => window.clearTimeout(a); }, [arena, gl, scene, camera]);
  useFrame((st, rdt) => {
    source.update(Math.min(rdt, 0.25));
    markDriven(source);
    if (!source.sample(world.frame)) world.frame.length = 0;
    timeScale.current = Math.max(0.05, source.rate || 0.0001);
    for (const e of source.drainEvents()) { onEvent.current?.(e); arena.onEvent(e, world); }
    arena.update(world, Math.min(0.05, rdt) * (source.rate > 0 ? Math.min(3, source.rate) : 0), st.clock.elapsedTime);
  });
  return <primitive object={arena.root} />;
}

function StageLights({ world }: { world: World }) {
  const amb = useRef<THREE.AmbientLight>(null), key = useRef<THREE.DirectionalLight>(null), fill = useRef<THREE.DirectionalLight>(null);
  useFrame(() => {
    const L = world.view?.look ?? LOOKS.lockdown;
    if (amb.current) amb.current.intensity += (L.amb - amb.current.intensity) * 0.05;
    if (key.current) { key.current.intensity += (L.key - key.current.intensity) * 0.05; key.current.color.lerp(new THREE.Color(L.keyColor), 0.05); }
    if (fill.current) fill.current.color.lerp(new THREE.Color(L.fill), 0.05);
  });
  return (
    <>
      <ambientLight ref={amb} intensity={0.5} color="#b8c8e8" />
      <directionalLight ref={key} position={[-30, 60, 25]} intensity={1.5} color="#c8dcff" />
      <directionalLight ref={fill} position={[40, 20, -40]} intensity={0.9} color="#21e6ff" />
      <hemisphereLight args={['#6a8ac8', '#101418', 0.3]} />
    </>
  );
}

function Director({ mode, follow, world, arenaRef, source }: { mode: string; follow: number | null; world: World; arenaRef: React.MutableRefObject<Arena | null>; source: GameSource }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const cur = useRef({ p: new THREE.Vector3(-40, 30, 30), l: new THREE.Vector3(), init: false, orbit: 0.6, lastRound: -1, lastPhase: -1, shot: 'wide', until: 0, seen: -1, slot: -1, tp: new THREE.Vector3(), tl: new THREE.Vector3() });
  useFrame((st, rdt) => {
    if (mode === 'free') return;
    const dt = Math.min(0.05, rdt), c = cur.current;
    const f = world.frame, n = source.participants.length, ok = f.length >= n * EPS;
    const view = world.view;
    if (!view) return;
    const L = view.layout, half = (L.n * 2.5) / 2;
    const portrait = size.width / Math.max(1, size.height) < 0.95;
    const wall = st.clock.elapsedTime;
    const arena = arenaRef.current;
    const P = (s: number) => (arena ? arena.pos(world, s) : [0, 0]);
    const alive = (s: number) => ok && !(epField(f, s, EPF.Flags) & EFL.Eliminated);
    if (world.round !== c.lastRound || world.phase !== c.lastPhase) { c.init = world.round === c.lastRound; c.lastRound = world.round; c.lastPhase = world.phase; c.shot = 'wide'; }
    let px = 0, py = 0, pz = 0, fx = 0, fy = 0, fz = 0, k = 2;
    const leader = ok ? Math.round(epGlobal(f, n, EPG.Leader)) : -1;
    const chase = (s: number, dist: number, h: number) => {
      const [x, z] = P(s), yaw = epField(f, s, EPF.Yaw);
      fx = x + Math.cos(yaw) * 2; fy = 0.6; fz = z + Math.sin(yaw) * 2;
      // high trailing angle so corridor walls never hide the operative
      px = x - Math.cos(yaw) * dist * 0.55; py = h; pz = z - Math.sin(yaw) * dist * 0.55; k = 2.6;
    };
    if (!ok) { px = -half * 1.6; py = half * 1.4; pz = half; }
    else if (mode === 'overview') { px = 0.01; py = half * (portrait ? 3.4 : 2.4); pz = half * 0.5; k = 1.6; }
    else if (mode === 'follow' && follow != null && alive(follow)) chase(follow, portrait ? 13 : 10, portrait ? 15 : 11.5);
    else if (mode === 'leader' && leader >= 0) chase(leader, 10, 11.5);
    else {
      const ph = world.phase;
      // gates: their centroid (a single gate: that gate); exits: the one nearest the leader
      const gc = L.starts.map((s) => epCellCenter(L.n, s[0], s[1]));
      const sx = gc.reduce((a, p) => a + p[0], 0) / gc.length, sz = gc.reduce((a, p) => a + p[1], 0) / gc.length;
      const multi = L.starts.length > 1;
      const exitNear = (x: number, z: number) => L.exits.map((e) => epCellCenter(L.n, e[0], e[1])).reduce((b, p) => (Math.hypot(p[0] - x, p[1] - z) < Math.hypot(b[0] - x, b[1] - z) ? p : b));
      const [lx0, lz0] = leader >= 0 ? P(leader) : [sx, sz];
      const [ex, ez] = exitNear(lx0, lz0);
      if (ph === EPP.Intro) {
        c.orbit += dt * 0.2; const u = Math.min(1, world.pt / 5);
        const rr = half * (1.9 - u * 0.5); px = Math.cos(c.orbit) * rr; py = half * (1.7 - u * 0.5); pz = Math.sin(c.orbit) * rr; fx = 0; fy = 0; fz = 0; k = 1.4;
      } else if (ph === EPP.Countdown) {
        // several gates: a high shot over the facility with every breach pad in frame; one gate: close on it
        if (multi) { c.orbit += dt * 0.12; fx = sx * 0.3; fy = 0; fz = sz * 0.3; px = Math.cos(c.orbit) * half * 0.5; py = half * (portrait ? 2.6 : 1.85); pz = Math.sin(c.orbit) * half * 0.5 + half * 0.9; k = 1.6; }
        else { fx = sx; fy = 0.8; fz = sz; px = sx * 0.55; py = 7; pz = sz * 0.55 + 2; k = 2; }
      } else if (ph === EPP.Results || ph === EPP.Ended) {
        c.orbit += dt * 0.25;
        let w = -1;
        if (ph === EPP.Ended) w = Number(source.eventsUntilNow().find((e) => e.type === 'winner')?.slot ?? -1);
        if (w >= 0) { const [x, z] = P(w); fx = x; fy = 1.4; fz = z; px = x + Math.cos(c.orbit) * 5.5; py = L.type === 'final' ? 6 : 3; pz = z + Math.sin(c.orbit) * 5.5; k = 2.5; }
        else { fx = ex; fy = 1; fz = ez; px = ex + Math.cos(c.orbit) * 9; py = 9; pz = ez + Math.sin(c.orbit) * 9; k = 2; }
      } else {
        const mo = world.moment;
        if (mo && mo.t !== c.seen && source.t - mo.t < 0.4 && source.t >= mo.t && wall > c.until - 0.3 && alive(mo.slot)) { c.seen = mo.t; c.shot = 'moment'; c.until = wall + 2.4; c.slot = mo.slot; c.init = false; }
        if (c.shot === 'moment' && wall < c.until && alive(c.slot)) {
          const [x, z] = P(c.slot); c.orbit += dt * 0.5;
          fx = x; fy = 0.9; fz = z; px = x + Math.cos(c.orbit) * 5; py = 5.5; pz = z + Math.sin(c.orbit) * 5; k = 3.5;
        } else if (leader >= 0) {
          if (c.shot !== 'wide') { c.shot = 'wide'; c.init = false; }
          // the leader and the squad behind: frame the leader with the exit side of the facility in view
          const [x, z] = P(leader);
          const dx = ex - x, dz = ez - z, dl = Math.hypot(dx, dz) || 1;
          fx = x + (dx / dl) * 3; fy = 0; fz = z + (dz / dl) * 3;
          px = x - (dx / dl) * 9; py = portrait ? 19 : 15; pz = z - (dz / dl) * 9; k = 1.5;
        }
      }
    }
    const Pp = c.tp.set(px, py, pz), Lk = c.tl.set(fx, fy, fz);
    if (!c.init) { c.p.copy(Pp); c.l.copy(Lk); c.init = true; }
    c.p.lerp(Pp, 1 - Math.exp(-dt * k)); c.l.lerp(Lk, 1 - Math.exp(-dt * k * 1.4));
    camera.position.copy(c.p);
    const sh = arenaRef.current?.shake ?? 0;
    if (sh > 0.01) { const t = wall * 41; camera.position.x += Math.sin(t) * sh * 0.25; camera.position.y += Math.cos(t * 1.3) * sh * 0.2; }
    camera.lookAt(c.l);
  });
  return null;
}

const FORMERS = [
  { intensity: 2.0, color: '#ffffff', position: [0, 9, 0] as [number, number, number], rotation: [Math.PI / 2, 0, 0] as [number, number, number], scale: [10, 10, 1] as [number, number, number] },
  { intensity: 1.1, color: '#7fe8ff', position: [-9, 3, 4] as [number, number, number], rotation: [0, Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
  { intensity: 1.0, color: '#3dffb0', position: [9, 3, -4] as [number, number, number], rotation: [0, -Math.PI / 2, 0] as [number, number, number], scale: [14, 3, 1] as [number, number, number] },
];

export function EscapeStage(props: GameStageProps) {
  const { className, active = true } = props;
  return (
    <Stage className={className} style={{ background: '#05080c' }} active={active} eager keepMounted
      poster={<GamePoster src="/brand/games/escapeprotocol.jpg" label="Securing the facility" />}>
      {(stage) => <EscapeCanvas {...props} stage={stage} />}
    </Stage>
  );
}

function EscapeCanvas({ source, camera, follow, onEvent, lite = false, muted = false, stage }: GameStageProps & { stage: StageApi }) {
  const dev = useDeviceProfile();
  const [initialLow] = useState(dev.lowEnd);
  const [low, setLow] = useState(initialLow);
  const world = useMemo<World>(() => ({ frame: [], round: 0, phase: 0, pt: 0, follow: -1, view: null, moment: null }), []);
  const sparksRef = useRef<ParticlesHandle>(null), debrisRef = useRef<ParticlesHandle>(null);
  const fx = useMemo<Fx>(() => ({ get sparks() { return sparksRef.current; }, get debris() { return debrisRef.current; } }) as Fx, []);
  const timeScale = useRef(1);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const tex = useMemo(() => dotTex(), []);
  const bus = useMemo(() => createCrowdBus(), [source]);
  const arenaRef = useRef<Arena | null>(null);
  const seed = useMemo(() => matchSeed(source as unknown as Parameters<typeof matchSeed>[0]), [source]);
  const colors = useMemo(() => opColors(source), [source]);
  return (
    <Canvas frameloop={stage.frameloop} dpr={[1, low ? 1 : lite ? Math.min(1.25, dev.maxDpr) : dev.maxDpr]} eventSource={stage.eventSource} onCreated={stage.onCreated}
      camera={{ position: [-40, 34, 30], fov: 45, near: 0.3, far: 2400 }} gl={{ antialias: !initialLow, powerPreference: 'high-performance' }} style={{ position: 'absolute', inset: 0 }}>
      <SmoothDowngrade enabled={!low} onDecline={() => setLow(true)} prepare={{ screen: true, screenToneMapping: THREE.ACESFilmicToneMapping }} />
      <Suspense fallback={null}>
        <group position={[0, -0.05, 0]}>
          <Stadium bus={bus} game="escapeprotocol" venue={source.venue} seed={seed} layout="hall" bounds={{ w: 50, d: 50 }} scale={1.6} teamColors={colors.slice(0, 4)} muted={muted} lite={lite || low} />
        </group>
      </Suspense>
      <Suspense fallback={null}>
        <DeferredEnv k="escapeprotocol"><FormerSet bg="#070b10" formers={FORMERS} /></DeferredEnv>
      </Suspense>
      <StageLights world={world} />
      <Rig source={source} world={world} fx={fx} onEvent={onEventRef} timeScale={timeScale} bus={bus} arenaRef={arenaRef} low={low} follow={follow ?? null} />
      <Particles ref={sparksRef} max={low ? 800 : 2000} map={tex} additive stretch={0.04} hot={0.6} floor={0} timeScale={timeScale} />
      <Particles ref={debrisRef} max={low ? 200 : 600} map={tex} floor={0} timeScale={timeScale} />
      <Director mode={camera} follow={follow} world={world} arenaRef={arenaRef} source={source} />
      {camera === 'free' && <OrbitControls makeDefault enableDamping target={[0, 0, 0]} minDistance={4} maxDistance={160} maxPolarAngle={1.45} />}
      {low && <ScreenToneMapping />}
      {!low && <BloomVignette multisampling={lite ? 0 : 4} bloom={{ mipmapBlur: true, intensity: 0.8, luminanceThreshold: 0.88, luminanceSmoothing: 0.15 }} vignette={{ offset: 0.3, darkness: 0.62 }} />}
      <Warmup onReady={stage.onReady} variants={low ? { screen: true } : { screen: true, offscreen: true }} />
    </Canvas>
  );
}

export default EscapeStage;
