/**
 * <CricketVenue>: the floodlit oval (venue.ts geometry) + robot audience (shared <Stadium>, front rows only; the rest
 * of the bowl is painted by crowd cards that share the robots' animation uniforms), floodlight glows / flares /
 * beams, sky, fog, LED boards and two live video screens. About 15 draw calls besides the robots.
 */
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useDisposeLater } from '../common/dispose';
import { Stadium, type CrowdBus } from '../common/stadium';
import { pickVenue } from '../common/stadium/venues';
import { layoutSpec, type Seat } from '../common/stadium/layout';
import type { CrowdUniforms } from '../common/stadium/robot';
import { beams, lampGlows } from '../common/stadium/fx';
import { ledMaterial } from '../common/stadium/arch';
import { glowTex } from '../../three/materials';
import type { CricketLook } from './look';
import { BOARD_ROWS, FIELD_R, ROPE_R, boardAtlas, boardMaterial, buildVenue, cardMaterial, groundMaterial, seatBlocked, skyMaterial, type ScreenFix } from './venue';

export const CROWD_SCALE = 1.35;
export const BOUNDS = { w: FIELD_R * 2, d: FIELD_R * 2 };

/** what the stage tells the venue every frame */
export interface VenueFx {
  /** LED boards stinger 0..1 (decays here) and which row (5 SIX, 6 FOUR, 7 WICKET) */
  flash: number; flashRow: number;
  /** video screen content */
  screen: ScreenState;
}
export interface ScreenState {
  mode: 'score' | 'six' | 'four' | 'wicket' | 'replay' | 'intro' | 'result';
  batter: string; bowler: string; runs: number; wkts: number; overs: string; target: number; need: number; left: number;
  colors: [string, string]; batSlot: number; headline: string; sub: string;
}
export const emptyScreen = (colors: [string, string]): ScreenState => ({ mode: 'intro', batter: '', bowler: '', runs: 0, wkts: 0, overs: '0.0', target: 0, need: 0, left: 0, colors, batSlot: 0, headline: '', sub: '' });

export function CricketVenue({ look, bus, seed, teamColors, names, low, lite, muted, fx }: {
  look: CricketLook; bus: CrowdBus; seed: number; teamColors: [string, string]; names: string[]; low: boolean; lite: boolean; muted: boolean; fx: VenueFx;
}) {
  const theme = useMemo(() => pickVenue('cricket', look.id), [look.id]);
  const robotRows = lite ? 2 : low ? 4 : 9;
  const scene = useThree((s) => s.scene);
  const b = useMemo(() => {
    const spec = layoutSpec('oval', BOUNDS, CROWD_SCALE, theme.rows ?? 1, !!theme.balcony, low);
    const v = buildVenue(spec, theme, look, { low, robotRows });
    const concrete = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.05, side: THREE.DoubleSide, envMapIntensity: 0.35 });
    concrete.emissive.set(theme.stand).multiplyScalar(look.standGlow);
    const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.65, side: THREE.DoubleSide, envMapIntensity: 0.9 });
    const emit = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide });
    const lampOn = look.lamp;
    const lampMat = new THREE.MeshBasicMaterial({ color: lampOn > 0 ? new THREE.Color('#fff6e6').multiplyScalar(4 + 6 * lampOn) : new THREE.Color('#5a6270'), toneMapped: lampOn <= 0, side: THREE.DoubleSide });
    const led = ledMaterial(theme.ledI * (0.9 + 0.5 * look.night));
    const atlas = boardAtlas(names, teamColors);
    const boards = boardMaterial(atlas);
    boards.uniforms.uI.value = 1.2 + 0.6 * look.night;
    const cards = cardMaterial({ s: CROWD_SCALE, density: Math.min(0.97, theme.density + 0.02), props: Math.min(0.6, theme.props + 0.12), bodies: theme.bodies, visors: theme.visors, teams: teamColors, aisleHalf: v.aisleHalf, a2c: !low });
    cards.uniforms.uLight.value.set(look.key.color);
    cards.uniforms.uAmb.value = 0.16 + look.hemi.intensity * 0.22;
    cards.uniforms.uKey.value = 0.55 + look.key.intensity * 0.16;
    cards.uniforms.uGlowI.value = 1.2 + 1.4 * look.night;
    cards.uniforms.uRim.value.set(theme.rim);
    const ground = groundMaterial(look);
    const sky = new THREE.Mesh(new THREE.SphereGeometry(650, 48, 24), skyMaterial(look));
    sky.renderOrder = -10; sky.frustumCulled = false;
    // floodlight glows, flares, beams (night and dusk)
    const fixtures = v.towers.flatMap((t) => t.lamps.map((p) => ({ x: p.x, y: p.y, z: p.z, tx: 0, ty: 0, tz: 0, size: 2.1 })));
    const glows = lampOn > 0 ? lampGlows(fixtures, '#fff1d8', glowTex()) : null;
    if (glows) (glows.material as THREE.PointsMaterial).color.multiplyScalar(0.5 + 0.5 * lampOn);
    const beamMesh = look.beam > 0 && !lite ? beams(v.towers.map((t) => ({ from: t.pos.clone().addScaledVector(t.dir, 2), to: t.pos.clone().addScaledVector(t.dir, t.pos.length() * 0.95), r: 26 })), '#e8eeff', look.beam) : null;
    const flareMat = new THREE.SpriteMaterial({ map: glowTex(), color: new THREE.Color('#fff4e0'), transparent: true, opacity: 0.5 * lampOn, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    const streakMat = new THREE.SpriteMaterial({ map: glowTex(), color: new THREE.Color('#cfe0ff'), transparent: true, opacity: 0.3 * lampOn, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    // boundary cushion: brand gold / navy segments
    const rope = new THREE.TorusGeometry(ROPE_R, 0.17, 8, low ? 160 : 320);
    rope.rotateX(-Math.PI / 2); rope.scale(1, 0.72, 1); rope.translate(0, 0.12, 0);
    {
      const pa = rope.getAttribute('position'); const col = new Float32Array(pa.count * 3);
      const gold = new THREE.Color('#d9ad59'), navy = new THREE.Color('#0f1a3a'), white = new THREE.Color('#e8ecf2');
      for (let i = 0; i < pa.count; i++) {
        const a = Math.atan2(pa.getZ(i), pa.getX(i)) / (Math.PI * 2) * 96;
        const f = a - Math.floor(a);
        const c = f < 0.06 ? white : Math.floor(a) % 2 ? gold : navy;
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      }
      rope.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    const ropeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 });
    const outer = new THREE.MeshStandardMaterial({ color: new THREE.Color(look.fog.color).multiplyScalar(0.35), roughness: 1, metalness: 0 });
    return { spec, v, concrete, metal, emit, lampMat, led, atlas, boards, cards, ground, sky, glows, beamMesh, flareMat, streakMat, rope, ropeMat, outer };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, look, low, lite, robotRows, teamColors[0], teamColors[1], names.join('|')]);
  useDisposeLater(() => {
    const v = b.v;
    [v.concrete, v.metal, v.emit, v.lampFaces, v.led, v.cards, v.boards, b.rope, b.sky.geometry].forEach((g) => g.dispose());
    [b.concrete, b.metal, b.emit, b.lampMat, b.led, b.boards, b.cards, b.ground, b.sky.material as THREE.Material, b.flareMat, b.streakMat, b.ropeMat, b.outer].forEach((m) => m.dispose());
    b.atlas.dispose();
    for (const o of [b.glows, b.beamMesh]) if (o) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
  }, [b]);

  // backdrop: background + fog (restored on unmount)
  useLayoutEffect(() => {
    const prevBg = scene.background, prevFog = scene.fog;
    scene.background = new THREE.Color(look.bg);
    scene.fog = new THREE.Fog(look.fog.color, look.fog.near, look.fog.far);
    return () => { scene.background = prevBg; scene.fog = prevFog; };
  }, [scene, look]);

  // robots only in the front rows, never in aisles or behind the sight screens
  const seatFilter = useMemo(() => {
    const lowerRows = b.v.lowerRows, ah = b.v.aisleHalf;
    return (st: Seat) => st.row < robotRows && !seatBlocked(st.x, st.z, st.row < lowerRows, ah);
  }, [b, robotRows]);
  const crowdU = useRef<CrowdUniforms | null>(null);
  const onUniforms = useMemo(() => (u: CrowdUniforms) => { crowdU.current = u; }, []);

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    const cu = b.cards.uniforms, su = crowdU.current;
    if (su) {
      cu.uTime.value = su.uTime.value; cu.uTension.value = su.uTension.value;
      cu.uCheer.value.copy(su.uCheer.value); cu.uGasp.value.copy(su.uGasp.value); cu.uClap.value.copy(su.uClap.value);
      cu.uVic.value.copy(su.uVic.value); cu.uWave.value.copy(su.uWave.value);
    } else cu.uTime.value = t;
    fx.flash = Math.max(0, fx.flash - dt * 0.28);
    b.boards.uniforms.uTime.value = t;
    b.boards.uniforms.uFlash.value = Math.min(1, fx.flash * 1.6);
    b.boards.uniforms.uFlashRow.value = Math.min(BOARD_ROWS - 1, fx.flashRow);
    b.led.uniforms.uTime.value = t;
    b.led.uniforms.uHype.value = Math.min(1, fx.flash * 1.4 + (su ? su.uTension.value * 0.3 : 0));
    (b.sky.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
    if (b.beamMesh) (b.beamMesh.material as THREE.ShaderMaterial).uniforms.uPulse.value = fx.flash * 0.5;
  });

  const v = b.v;
  return (
    <group>
      <primitive object={b.sky} />
      <mesh rotation-x={-Math.PI / 2} receiveShadow material={b.ground}><circleGeometry args={[FIELD_R + 0.05, low ? 96 : 160]} /></mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={-0.05} material={b.outer}><ringGeometry args={[v.back - 2, 900, 64, 1]} /></mesh>
      <mesh geometry={b.rope} material={b.ropeMat} castShadow={false} />
      <mesh geometry={v.concrete} material={b.concrete} receiveShadow />
      <mesh geometry={v.metal} material={b.metal} />
      <mesh geometry={v.emit} material={b.emit} />
      <mesh geometry={v.lampFaces} material={b.lampMat} />
      <mesh geometry={v.led} material={b.led} />
      <mesh geometry={v.boards} material={b.boards} />
      <mesh geometry={v.cards} material={b.cards} />
      {b.glows && <primitive object={b.glows} />}
      {b.beamMesh && <primitive object={b.beamMesh} />}
      {look.lamp > 0 && v.towers.map((t, i) => (
        <group key={i} position={t.pos.clone().addScaledVector(t.dir, 1.5)}>
          <sprite material={b.flareMat} scale={[64, 64, 1]} renderOrder={6} />
          <sprite material={b.streakMat} scale={[190, 3, 1]} renderOrder={6} />
        </group>
      ))}
      {v.screens.map((sc, i) => <VideoScreen key={i} fix={sc} fx={fx} board={i === 1} night={look.night} />)}
      <Stadium bus={bus} game="cricket" venue={look.id} seed={seed} layout="oval" bounds={BOUNDS} scale={CROWD_SCALE}
        teamColors={teamColors} muted={muted} lite={lite || low} backdrop={false} lights={false} architecture={false}
        seatFilter={seatFilter} crowdCap={lite ? 550 : low ? 1300 : 2800} onUniforms={onUniforms} />
    </group>
  );
}

/* ---------------------------------------------------------------- live video screens (canvas, redrawn only when content changes) */
function VideoScreen({ fix, fx, board, night }: { fix: ScreenFix; fx: VenueFx; board: boolean; night: number }) {
  const ref = useRef<THREE.Mesh>(null);
  const r = useMemo(() => {
    const c = document.createElement('canvas'); c.width = 768; c.height = 432;
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, color: new THREE.Color('#ffffff').multiplyScalar(0.9 + 0.6 * night) });
    return { c, g: c.getContext('2d')!, tex, mat, key: '', next: 0 };
  }, [night]);
  useDisposeLater(() => { r.tex.dispose(); r.mat.dispose(); }, [r]);
  useLayoutEffect(() => { ref.current?.lookAt(fix.pos.clone().add(fix.normal)); }, [fix]);
  useFrame((st) => {
    const t = st.clock.elapsedTime;
    if (t < r.next) return;
    r.next = t + 0.25;
    const s = fx.screen;
    const anim = s.mode === 'six' || s.mode === 'four' || s.mode === 'wicket' || s.mode === 'replay' ? Math.floor(t * 4) % 2 : 0;
    const key = `${board}|${s.mode}|${s.runs}|${s.wkts}|${s.overs}|${s.target}|${s.need}|${s.left}|${s.batter}|${s.bowler}|${s.headline}|${s.sub}|${anim}`;
    if (key === r.key) return;
    r.key = key;
    drawScreen(r.g, s, board, anim);
    r.tex.needsUpdate = true;
  });
  return (
    <mesh ref={ref} position={fix.pos} material={r.mat}>
      <planeGeometry args={[fix.w, fix.h]} />
    </mesh>
  );
}

function drawScreen(g: CanvasRenderingContext2D, s: ScreenState, board: boolean, anim: number) {
  const W = 768, H = 432;
  const [ca, cb] = s.colors;
  const bat = s.batSlot === 0 ? ca : cb, bowl = s.batSlot === 0 ? cb : ca;
  g.fillStyle = '#04060c'; g.fillRect(0, 0, W, H);
  const bgr = g.createLinearGradient(0, 0, W, H); bgr.addColorStop(0, '#0b1430'); bgr.addColorStop(1, '#03050a');
  g.fillStyle = bgr; g.fillRect(0, 0, W, H);
  g.textBaseline = 'middle';
  const font = (w: number, px: number) => `${w} ${px}px "Arial Black", Arial, sans-serif`;
  const big = s.mode === 'six' || s.mode === 'four' || s.mode === 'wicket';
  if (!board && big) {
    const col = s.mode === 'six' ? '#ffd27a' : s.mode === 'four' ? '#5aa0ff' : '#ff4d5a';
    const gr = g.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, W * 0.6); gr.addColorStop(0, col); gr.addColorStop(1, '#05070c');
    g.globalAlpha = anim ? 0.55 : 0.4; g.fillStyle = gr; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
    // sunburst rays
    g.save(); g.translate(W / 2, H / 2); g.globalAlpha = 0.12;
    for (let i = 0; i < 18; i++) { g.rotate(Math.PI / 9); g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(0, 0); g.lineTo(W, -40); g.lineTo(W, 40); g.fill(); }
    g.restore(); g.globalAlpha = 1;
    g.font = font(900, s.mode === 'wicket' ? 150 : 200); g.textAlign = 'center';
    g.lineWidth = 10; g.strokeStyle = '#04060c'; g.strokeText(s.mode === 'six' ? 'SIX' : s.mode === 'four' ? 'FOUR' : 'WICKET', W / 2, H / 2 - 10);
    g.fillStyle = '#ffffff'; g.fillText(s.mode === 'six' ? 'SIX' : s.mode === 'four' ? 'FOUR' : 'WICKET', W / 2, H / 2 - 10);
    g.font = font(800, 34); g.fillStyle = col; g.fillText((s.mode === 'wicket' ? s.bowler : s.batter).toUpperCase(), W / 2, H - 52);
  } else if (!board && (s.mode === 'replay' || s.mode === 'intro' || s.mode === 'result')) {
    g.textAlign = 'center';
    g.font = font(900, 92); g.fillStyle = '#ffffff'; g.fillText(s.headline || 'PROXPLAY', W / 2, H / 2 - 30);
    g.font = font(800, 34); g.fillStyle = '#d9ad59'; g.fillText(s.sub || 'LIVE CRICKET', W / 2, H / 2 + 50);
    if (s.mode === 'replay' && anim) { g.fillStyle = '#ff4d5a'; g.beginPath(); g.arc(70, 60, 16, 0, Math.PI * 2); g.fill(); }
  } else {
    // scoreboard
    g.textAlign = 'left';
    g.fillStyle = bat; g.fillRect(0, 0, 14, H);
    g.font = font(800, 30); g.fillStyle = '#8a93a3'; g.fillText(board ? 'SCOREBOARD' : 'PROXPLAY  CRICKET', 40, 44);
    g.font = font(900, 54); g.fillStyle = '#ffffff'; g.fillText(s.batter.toUpperCase().slice(0, 16), 40, 116);
    g.font = font(900, 150); g.textAlign = 'right'; g.fillStyle = '#ffffff'; g.fillText(`${s.runs}/${s.wkts}`, W - 36, 236);
    g.textAlign = 'left'; g.font = font(800, 34); g.fillStyle = '#c8d0dc'; g.fillText(`OVERS ${s.overs}`, 40, 200);
    g.fillStyle = bowl; g.fillRect(40, 300, 6, 40);
    g.font = font(800, 30); g.fillStyle = '#c8d0dc'; g.fillText(`BOWLER  ${s.bowler.toUpperCase().slice(0, 16)}`, 60, 321);
    if (s.target > 0) {
      g.fillStyle = '#d9ad59'; g.fillRect(0, H - 70, W, 70);
      g.fillStyle = '#0b0d12'; g.font = font(900, 34); g.textAlign = 'center';
      g.fillText(`NEED ${s.need} FROM ${s.left} BALL${s.left === 1 ? '' : 'S'}`, W / 2, H - 35);
    } else {
      g.fillStyle = '#121a30'; g.fillRect(0, H - 70, W, 70);
      g.fillStyle = '#d9ad59'; g.font = font(900, 30); g.textAlign = 'center'; g.fillText('AGENTS PLAY  HUMANS WATCH', W / 2, H - 35);
    }
  }
  // LED pixel mask
  g.globalAlpha = 0.18; g.fillStyle = '#000000';
  for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1);
  g.globalAlpha = 1;
}
