/**
 * <Stadium>: themed venue + living robot audience + crowd sound, driven by a CrowdBus. Placed inside a game's
 * <Canvas>. Budget: ~4 draw calls of architecture, 1 to 2 for the whole crowd (instanced, vertex shader animated),
 * 2 point clouds (confetti, camera flashes), optional glows/beams/screens. No per robot CPU work.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useDisposeLater } from '../dispose';
import { useDeviceProfile } from '../../../three/device';
import { glowTex } from '../../../three/materials';
import { busState, listen, type CrowdBus, type CueMsg } from './bus';
import { pickVenue, type StadiumLayout, type VenueTheme } from './venues';
import { layoutSpec, placeSeats, rng, type Bounds, type Seat } from './layout';
import { crowdUniforms, type CrowdUniforms } from './robot';
import { buildCrowd } from './crowd';
import { buildArch, ledMaterial } from './arch';
import { beams, confetti, flashes, lampGlows, screenMaterial, skyMaterial } from './fx';
import { crowdAudio } from './audio';

export interface StadiumProps {
  bus: CrowdBus;
  /** game id, picks the venue theme family */
  game: string;
  /** explicit variant id; otherwise derived from seed */
  venue?: string;
  seed?: number;
  layout: StadiumLayout;
  /** play area footprint in world units centred at origin; stands start just outside it */
  bounds: { w: number; d: number };
  /** spectators wave these colours; the bowl splits into supporter ends */
  teamColors?: string[];
  muted?: boolean;
  lite?: boolean;
  /** optional: own the scene background, fog, sky dome, ground and a soft hemisphere light (default true) */
  backdrop?: boolean;
  /** optional: robot / stand scale (default from bounds: about 1 for an 18 unit wide play area) */
  scale?: number;
  /**
   * optional: play crowd audio. Default: on, except for muted lite previews (hero / featured cards). Games pass
   * `lite={lite || low}`, so audio must not follow `lite` alone: phones would be silent and a mid match quality
   * downgrade (SmoothDowngrade → low) would cut the crowd sound.
   */
  audio?: boolean;
  /** optional: add a soft hemisphere light for the stands (default = backdrop) */
  lights?: boolean;
  /** optional: skip the stand architecture and only seat robots (when the game already built its own stands) */
  architecture?: boolean;
  /** optional: keep only these seats for robots (e.g. a venue that paints the far rows itself) */
  seatFilter?: (seat: Seat) => boolean;
  /** optional: robot count cap override */
  crowdCap?: number;
  /** optional: receives the crowd animation uniforms (shared clock + cue envelopes) so venue shaders can react in sync */
  onUniforms?: (u: CrowdUniforms) => void;
}

const env = (t: number, a: number, h: number, r: number) => (t <= 0 ? 0 : t < a ? t / a : t < a + h ? 1 : Math.max(0, 1 - (t - a - h) / r));

export function defaultStadiumScale(b: Bounds) { return Math.max(0.35, Math.min(1.25, Math.max(b.w, b.d) / 18)); }

/** how far the stands reach (outer radius beyond bounds) and how tall they are, for camera far planes */
export function stadiumFootprint(layout: StadiumLayout, bounds: Bounds, opts: { scale?: number; lite?: boolean; game?: string; venue?: string; seed?: number } = {}) {
  const s = opts.scale ?? defaultStadiumScale(bounds);
  const th = pickVenue(opts.game ?? '', opts.venue, opts.seed);
  const spec = layoutSpec(layout, bounds, s, th.rows ?? 1, !!th.balcony, !!opts.lite);
  return { back: spec.back + 3 * s, top: spec.top + 10 * s, scale: s };
}

const isNight = (th: VenueTheme) => th.ambient >= 0.15;

export function Stadium(props: StadiumProps) {
  const { bus, game, venue, seed, layout, bounds, teamColors, muted = false, lite: liteProp = false, backdrop = true, architecture = true, lights = backdrop } = props;
  const dev = useDeviceProfile();
  // detail is latched at mount: games pass lite={lite || low}, and a mid match SmoothDowngrade flipping it must not
  // rebuild the stands + crowd (placeSeats, buildCrowd, buildArch and fresh, uncompiled programs: a 0.3 to 1 s hitch)
  const [lite] = useState(liteProp);
  const [low] = useState(() => lite || dev.lowEnd);
  const theme = useMemo(() => pickVenue(game, venue, seed), [game, venue, seed]);
  const s = props.scale ?? defaultStadiumScale(bounds);
  const teamKey = (teamColors ?? []).join(',');
  const scene = useThree((st) => st.scene);
  const clock = useThree((st) => st.clock);

  const built = useMemo(() => {
    const rand = rng((seed ?? 7) * 7919 + 13);
    const spec = layoutSpec(layout, bounds, s, theme.rows ?? 1, !!theme.balcony, low);
    let seats = placeSeats(spec, Math.min(1, theme.density * (low ? 0.85 : 1)), rand, low ? 1.2 : 1);
    if (props.seatFilter) seats = seats.filter(props.seatFilter);
    const cap = (import.meta.env.DEV && (window as unknown as { __stadiumCap?: number }).__stadiumCap) || props.crowdCap || (lite ? 550 : low ? 1200 : 2600);
    if (seats.length > cap) { const k = seats.length / cap; seats = seats.filter((_, i) => Math.floor(i / k) !== Math.floor((i - 1) / k)); }
    const u = crowdUniforms();
    u.uAmbient.value = theme.ambient;
    u.uRim.value.set(theme.rim);
    u.uRimI.value = isNight(theme) ? 0.4 : 0.2;
    u.uGlowI.value = isNight(theme) ? 2.4 : 1.6;
    const crowd = buildCrowd(seats, theme, teamColors, u, s, rand, low);
    const arch = architecture ? buildArch(layout, spec, theme, low) : null;
    const solidMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.12, side: THREE.DoubleSide, envMapIntensity: 0.5 });
    solidMat.emissive.set(theme.stand).multiplyScalar(theme.ambient * 0.35);
    const ledMat = ledMaterial(theme.ledI * 1.15);
    const glows = arch && arch.lamps.length ? lampGlows(arch.lamps, '#fff4dc', glowTex()) : null;
    const beamList: { from: THREE.Vector3; to: THREE.Vector3; r: number }[] = [];
    const a = bounds.w / 2, d = bounds.d / 2;
    if (arch && isNight(theme) && !lite) {
      // one beam per tower (centre of its lamp grid) towards the play area
      for (let i = 0; i + 11 < arch.lamps.length; i += 12) {
        const g = arch.lamps.slice(i, i + 12).reduce((acc, l) => acc.add(new THREE.Vector3(l.x, l.y, l.z)), new THREE.Vector3()).multiplyScalar(1 / 12);
        beamList.push({ from: g, to: new THREE.Vector3(-g.x * 0.15, 0, -g.z * 0.15), r: Math.max(a, d) * 0.55 });
      }
    }
    const towerBeams = beams(beamList, '#e8eeff', 0.05);
    const spot = theme.spot ? beams([{ from: new THREE.Vector3(0, spec.top + 8 * s, 0), to: new THREE.Vector3(0, 0, 0), r: Math.min(a, d) * 0.8 + 0.5 * s }], theme.spot, lite ? 0.08 : 0.11) : null;
    const confColors = [...(teamColors ?? []), ...theme.led, '#ffffff'].slice(0, 4);
    while (confColors.length < 4) confColors.push('#ffffff');
    const conf = confetti(lite ? 160 : low ? 320 : 700, { x: 0, z: 0 }, Math.max(a, d) + spec.back * 0.6, spec.top + 5 * s, s);
    (conf.material as THREE.ShaderMaterial).uniforms.uC.value.forEach((c: THREE.Color, i: number) => c.set(confColors[i]));
    const flash = flashes(seats, lite ? 60 : low ? 140 : 320, s);
    const scrMat = arch && arch.screens.length ? screenMaterial() : null;
    if (scrMat && teamColors?.[0]) scrMat.uniforms.uA.value.set(teamColors[0]);
    if (scrMat && teamColors?.[1]) scrMat.uniforms.uB.value.set(teamColors[1]);
    const sky = backdrop ? new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), skyMaterial(theme)) : null;
    if (sky) { sky.renderOrder = -10; sky.frustumCulled = false; }
    const groundR = (Math.max(a, d) + spec.back) * 5;
    return { spec, seats, u, crowd, arch, solidMat, ledMat, glows, towerBeams, spot, conf, flash, scrMat, sky, groundR };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, layout, bounds.w, bounds.d, s, low, lite, teamKey, seed, backdrop, architecture]);

  useDisposeLater(() => {
    const b = built;
    b.crowd.meshes.forEach((m) => m.geometry.dispose());
    b.crowd.material.dispose();
    b.arch?.solid.dispose(); b.arch?.led.dispose();
    b.solidMat.dispose(); b.ledMat.dispose();
    for (const o of [b.glows, b.towerBeams, b.spot, b.conf, b.flash, b.sky]) if (o) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    b.scrMat?.dispose();
  }, [built]);

  const onU = useRef(props.onUniforms);
  onU.current = props.onUniforms;
  useLayoutEffect(() => { onU.current?.(built.u); }, [built]);

  // scene backdrop: background, fog (restored on unmount)
  useLayoutEffect(() => {
    if (!backdrop) return;
    const prevBg = scene.background, prevFog = scene.fog;
    const R = Math.max(bounds.w, bounds.d) / 2 + built.spec.back;
    scene.background = new THREE.Color(theme.sky.horizon).lerp(new THREE.Color(theme.sky.top), 0.5);
    scene.fog = new THREE.Fog(theme.fog, R * 1.8, R * 6);
    return () => { scene.background = prevBg; scene.fog = prevFog; };
  }, [scene, backdrop, theme, bounds.w, bounds.d, built]);

  // ---------------------------------------------------------------- cue handling
  const st = useRef({
    cheer: { t0: -99, amp: 0, hold: 0 }, gasp: { t0: -99, amp: 0 }, clap: { t0: -99, amp: 0, dur: 2 }, vic: { t0: -99, amp: 0, dur: 6, side: -1 },
    boost: 0, tension: 0, wave: -99, nextWave: 30 + Math.random() * 30, hype: 0,
  });
  const audioOn = props.audio ?? !(liteProp && muted);
  const token = useRef(0);
  const handler = useRef<(m: CueMsg) => void>(() => {});
  handler.current = (m: CueMsg) => {
    const S = st.current, u = built.u;
    const now = clock.elapsedTime;
    const i = m.intensity;
    const sound = audioOn && crowdAudio.isOwner(token.current);
    switch (m.cue) {
      case 'cheer': {
        const c = S.cheer;
        const active = now - c.t0 < 0.16 + c.hold + 1.2;
        if (active) { c.hold = Math.min(6, now - c.t0 + 0.5); c.amp = Math.max(c.amp * 0.85, i); } else { c.t0 = now; c.hold = 0; c.amp = i; }
        u.uCheer.value.set(c.t0, 0.35 + 0.65 * c.amp, m.side, 0);
        u.uCheer.value.w = c.hold;
        if (sound) crowdAudio.cheer(i);
        break;
      }
      case 'gasp': {
        S.gasp = { t0: now, amp: i };
        u.uGasp.value.set(now, 0.4 + 0.6 * i, m.side, 0);
        if (sound) crowdAudio.gasp(i);
        break;
      }
      case 'applause': {
        const dur = 1.5 + i * 3;
        S.clap = { t0: now, amp: i, dur };
        u.uClap.value.set(now, 0.5 + 0.5 * i, dur, m.side);
        if (sound) crowdAudio.applause(i, dur);
        break;
      }
      case 'tension': S.boost = Math.max(S.boost, i); break;
      case 'victory': {
        const amp = 0.75 + 0.25 * i, dur = 5 + 3 * i;
        S.vic = { t0: now, amp, dur, side: m.side };
        u.uVic.value.set(now, amp, m.side, dur);
        const cm = built.conf.material as THREE.ShaderMaterial;
        cm.uniforms.uVic.value.set(now, amp, m.side, dur);
        const win = m.side >= 0 && teamColors?.[m.side] ? teamColors[m.side] : theme.led[0];
        built.ledMat.uniforms.uWin.value.set(win);
        built.scrMat?.uniforms.uWin.value.set(win);
        if (layout === 'bowl' || layout === 'field' || layout === 'oval' || layout === 'hall') { S.wave = now + 3.5; u.uWave.value.set(now + 3.5, 1, 1.1, 0); }
        if (sound) crowdAudio.victory(i, dur);
        break;
      }
      case 'idle': {
        S.cheer.amp = 0; S.gasp.amp = 0; S.clap.amp = 0; S.vic.amp = 0; S.boost = 0;
        for (const v of [u.uCheer, u.uGasp, u.uClap, u.uVic, u.uWave]) v.value.y = 0;
        (built.conf.material as THREE.ShaderMaterial).uniforms.uVic.value.y = 0;
        break;
      }
    }
  };
  useEffect(() => listen(bus, (m) => handler.current(m)), [bus]);
  // a stadium mounted just after the final whistle still celebrates
  useEffect(() => {
    const v = busState(bus)?.victory;
    if (v && performance.now() / 1000 - v.at < 6) handler.current({ ...v });
  }, [bus, built]);

  // ---------------------------------------------------------------- audio ownership
  useEffect(() => {
    if (!audioOn) return;
    const tk = crowdAudio.claim();
    token.current = tk;
    const unlock = () => crowdAudio.unlock();
    const nav = navigator as Navigator & { userActivation?: { hasBeenActive: boolean } };
    if (nav.userActivation?.hasBeenActive) unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    const vis = () => crowdAudio.setHidden(document.hidden);
    document.addEventListener('visibilitychange', vis);
    vis();
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      document.removeEventListener('visibilitychange', vis);
      crowdAudio.release(tk);
    };
  }, [audioOn]);
  useEffect(() => { if (audioOn) crowdAudio.setMuted(token.current, muted); }, [muted, audioOn]);

  // ---------------------------------------------------------------- per frame: a dozen uniforms, nothing per robot
  const size = useThree((x) => x.size);
  const camera = useThree((x) => x.camera);
  useFrame((state, dt) => {
    const S = st.current, b = built, u = b.u;
    const t = state.clock.elapsedTime;
    const bs = busState(bus);
    S.boost = Math.max(0, S.boost - dt * 0.33);
    const target = Math.min(1, Math.max(bs?.tension ?? 0, S.boost));
    S.tension += (target - S.tension) * Math.min(1, dt * 2.5);
    u.uTime.value = t;
    u.uTension.value = S.tension;
    // CPU mirror of the envelopes for lights / screens / sound bed
    const ch = S.cheer.amp * env(t - S.cheer.t0, 0.16, 1 + S.cheer.hold, 1.4);
    const vi = S.vic.amp * env(t - S.vic.t0, 0.5, S.vic.dur, 2.6);
    const cl = S.clap.amp * env(t - S.clap.t0, 0.3, S.clap.dur, 1.3);
    const ga = S.gasp.amp * env(t - S.gasp.t0, 0.08, 0.5, 1);
    const hype = Math.min(1, Math.max(ch, vi, cl * 0.6, ga * 0.5));
    S.hype = hype;
    b.ledMat.uniforms.uTime.value = t;
    b.ledMat.uniforms.uHype.value = Math.min(1, hype + S.tension * 0.3);
    b.ledMat.uniforms.uWinK.value = Math.min(1, vi * 1.2);
    const fm = b.flash.material as THREE.ShaderMaterial;
    const px = size.height * state.viewport.dpr / (2 * Math.tan(((camera as THREE.PerspectiveCamera).fov ?? 40) * Math.PI / 360));
    fm.uniforms.uTime.value = t; fm.uniforms.uHype.value = Math.min(1, hype * 1.2 + S.tension * 0.15); fm.uniforms.uPx.value = px;
    const cm = b.conf.material as THREE.ShaderMaterial;
    cm.uniforms.uTime.value = t; cm.uniforms.uPx.value = px; cm.uniforms.uMax.value = 12 * state.viewport.dpr;
    // confetti stays "visible" (zero sized points while idle) so its shader is compiled during warm up, not at the final whistle
    if (b.scrMat) { b.scrMat.uniforms.uTime.value = t; b.scrMat.uniforms.uHype.value = Math.min(1, hype + S.tension * 0.4); b.scrMat.uniforms.uWinK.value = Math.min(1, vi * 1.3); }
    if (b.sky) (b.sky.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
    if (b.towerBeams) (b.towerBeams.material as THREE.ShaderMaterial).uniforms.uPulse.value = hype * 0.6;
    // the occasional stadium wave when the game is calm (big venues only)
    if ((layout === 'bowl' || layout === 'field' || layout === 'oval') && t - S.wave > S.nextWave && S.tension < 0.3 && vi < 0.01 && hype < 0.2) {
      S.wave = t; S.nextWave = 50 + Math.random() * 50;
      u.uWave.value.set(t, 0.9, 1.1, 0);
    }
    if (audioOn && crowdAudio.isOwner(token.current)) crowdAudio.bed(Math.min(1, hype * 0.8 + (t - S.wave < 10 ? 0.25 : 0)), S.tension);
  });

  const b = built;
  return (
    <group>
      {b.sky && <primitive object={b.sky} />}
      {lights && <hemisphereLight args={[theme.sky.horizon, theme.stand, isNight(theme) ? 0.35 : 0.8]} />}
      {backdrop && (
        <>
          <mesh rotation-x={-Math.PI / 2} position-y={-0.03} renderOrder={-5}>
            <ringGeometry args={[Math.min(bounds.w, bounds.d) * 0.49, b.groundR, 64, 1]} />
            <meshStandardMaterial color={new THREE.Color(theme.stand).multiplyScalar(0.45)} roughness={0.95} />
          </mesh>
        </>
      )}
      {b.arch && <mesh geometry={b.arch.solid} material={b.solidMat} />}
      {b.arch && <mesh geometry={b.arch.led} material={b.ledMat} />}
      {b.crowd.meshes.map((m, i) => <primitive key={i} object={m} />)}
      {b.glows && <primitive object={b.glows} />}
      {b.towerBeams && <primitive object={b.towerBeams} />}
      {b.spot && <primitive object={b.spot} />}
      {b.scrMat && b.arch!.screens.map((sc, i) => <Screen key={i} sc={sc} mat={b.scrMat!} />)}
      <primitive object={b.conf} />
      <primitive object={b.flash} />
    </group>
  );
}

function Screen({ sc, mat }: { sc: { x: number; y: number; z: number; tx: number; ty: number; tz: number; size: number }; mat: THREE.Material }) {
  const ref = useRef<THREE.Mesh>(null);
  useLayoutEffect(() => { ref.current?.lookAt(sc.tx, sc.ty, sc.tz); }, [sc]);
  return (
    <mesh ref={ref} position={[sc.x, sc.y, sc.z]} material={mat}>
      <planeGeometry args={[sc.size, sc.size * 0.56]} />
    </mesh>
  );
}
