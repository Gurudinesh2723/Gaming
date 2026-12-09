/**
 * <TankRiotVenue>: the military stadium bowl (venue.ts geometry) + robot audience (shared <Stadium>, front rows only;
 * the rest of the bowl is painted by crowd cards that share the robots' animation uniforms), floodlight glows,
 * flares and beams, sky, fog, arena floor and two live video screens. About 14 draw calls besides the robots.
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
import { crowdCardMaterial, syncCrowdCards } from '../common/stadium/cards';
import { glowTex } from '../../three/materials';
import type { TrLook } from './look';
import { AISLES, BOWL_R, BOWL_Z, CROWD_S, buildArena, floorMaterial, seatInAisle, skyMaterial, type ScreenFix } from './venue';

export const BOUNDS = { w: BOWL_R * 2, d: BOWL_R * 2 };

export interface RosterRow { name: string; color: string; hp: number; alive: boolean; active: boolean }
/** what the stage tells the venue screens every frame */
export interface TrVenueFx {
  flash: number;
  headline: string; sub: string; hcolor: string;
  turn: number; roster: RosterRow[];
}

export function TankRiotVenue({ look, floorY, bus, seed, teamColors, low, lite, muted, fx }: {
  look: TrLook; floorY: number; bus: CrowdBus; seed: number; teamColors: string[]; low: boolean; lite: boolean; muted: boolean; fx: TrVenueFx;
}) {
  const theme = useMemo(() => pickVenue('tankriot', look.id), [look.id]);
  const robotRows = lite ? 2 : low ? 3 : 6;
  const scene = useThree((s) => s.scene);
  const tc = [teamColors[0] ?? '#2478FF', teamColors[1] ?? '#FF632D'];
  const b = useMemo(() => {
    const spec = layoutSpec('oval', BOUNDS, CROWD_S, theme.rows ?? 1, !!theme.balcony, low);
    const v = buildArena(spec, theme, look, { low, robotRows });
    const concrete = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.05, side: THREE.DoubleSide, envMapIntensity: 0.35 });
    concrete.emissive.set(theme.stand).multiplyScalar(look.standGlow);
    const metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide, envMapIntensity: 0.8 });
    const emit = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide });
    const lampOn = look.lamp;
    const lampMat = new THREE.MeshBasicMaterial({ color: lampOn > 0 ? new THREE.Color('#fff6e6').multiplyScalar(3 + 6 * lampOn) : new THREE.Color('#5a6270'), toneMapped: lampOn <= 0, side: THREE.DoubleSide });
    const led = ledMaterial(theme.ledI * (0.8 + 0.5 * look.night));
    const cards = crowdCardMaterial({ s: CROWD_S, density: Math.min(0.97, theme.density + 0.06), props: Math.min(0.6, theme.props + 0.1), bodies: theme.bodies, visors: theme.visors, teams: tc, aisles: AISLES, aisleHalf: v.aisleHalf, a2c: !low, center: [0, BOWL_Z] });
    cards.uniforms.uLight.value.set(look.key.color).lerp(new THREE.Color(look.hemi.sky), 0.3);
    cards.uniforms.uAmb.value = 0.14 + look.hemi.intensity * 0.22 + look.standGlow;
    cards.uniforms.uKey.value = 0.5 + look.key.intensity * 0.14;
    cards.uniforms.uGlowI.value = 1.2 + 1.4 * look.night;
    cards.uniforms.uRim.value.set(theme.rim);
    const floor = floorMaterial(look);
    const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), skyMaterial(look));
    sky.renderOrder = -10; sky.frustumCulled = false;
    const fixtures = v.towers.flatMap((t) => t.lamps.map((p) => ({ x: p.x, y: p.y, z: p.z, tx: 0, ty: 0, tz: 0, size: 2.1 })));
    const glows = lampOn > 0 ? lampGlows(fixtures, '#fff1d8', glowTex()) : null;
    if (glows) (glows.material as THREE.PointsMaterial).color.multiplyScalar(0.4 + 0.6 * lampOn);
    const beamMesh = look.beam > 0 && !lite ? beams(v.towers.slice(0, 4).map((t) => ({ from: t.pos.clone().addScaledVector(t.dir, 2), to: t.pos.clone().addScaledVector(t.dir, t.pos.length() * 0.9), r: 24 })), '#e8eeff', look.beam) : null;
    const flareMat = new THREE.SpriteMaterial({ map: glowTex(), color: new THREE.Color('#fff4e0'), transparent: true, opacity: 0.55 * lampOn, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    const streakMat = new THREE.SpriteMaterial({ map: glowTex(), color: new THREE.Color('#cfe0ff'), transparent: true, opacity: 0.3 * lampOn, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    return { spec, v, concrete, metal, emit, lampMat, led, cards, floor, sky, glows, beamMesh, flareMat, streakMat };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, look, low, lite, robotRows, tc[0], tc[1]]);
  useDisposeLater(() => {
    const v = b.v;
    [v.concrete, v.metal, v.emit, v.lampFaces, v.led, v.cards, b.sky.geometry].forEach((g) => g.dispose());
    [b.concrete, b.metal, b.emit, b.lampMat, b.led, b.cards, b.floor, b.sky.material as THREE.Material, b.flareMat, b.streakMat].forEach((m) => m.dispose());
    for (const o of [b.glows, b.beamMesh]) if (o) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
  }, [b]);

  useLayoutEffect(() => {
    const prevBg = scene.background, prevFog = scene.fog;
    scene.background = new THREE.Color(look.bg);
    scene.fog = new THREE.Fog(look.fog.color, look.fog.near, look.fog.far);
    return () => { scene.background = prevBg; scene.fog = prevFog; };
  }, [scene, look]);

  const seatFilter = useMemo(() => {
    const ah = b.v.aisleHalf;
    return (st: Seat) => st.row < robotRows && !seatInAisle(st.x, st.z, ah);
  }, [b, robotRows]);
  const crowdU = useRef<CrowdUniforms | null>(null);
  const onUniforms = useMemo(() => (u: CrowdUniforms) => { crowdU.current = u; }, []);

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime;
    syncCrowdCards(b.cards, crowdU.current, t);
    fx.flash = Math.max(0, fx.flash - dt * 0.35);
    b.led.uniforms.uTime.value = t;
    b.led.uniforms.uHype.value = Math.min(1, fx.flash * 1.4 + (crowdU.current ? crowdU.current.uTension.value * 0.3 : 0));
    (b.sky.material as THREE.ShaderMaterial).uniforms.uTime.value = t;
    if (b.beamMesh) (b.beamMesh.material as THREE.ShaderMaterial).uniforms.uPulse.value = fx.flash * 0.5;
  });

  const v = b.v;
  return (
    <group>
      <primitive object={b.sky} />
      <group position={[0, floorY, BOWL_Z]}>
        <mesh rotation-x={-Math.PI / 2} receiveShadow material={b.floor}><circleGeometry args={[BOWL_R + 0.05, low ? 96 : 160]} /></mesh>
        <mesh geometry={v.concrete} material={b.concrete} />
        <mesh geometry={v.metal} material={b.metal} />
        <mesh geometry={v.emit} material={b.emit} />
        <mesh geometry={v.lampFaces} material={b.lampMat} />
        <mesh geometry={v.led} material={b.led} />
        <mesh geometry={v.cards} material={b.cards} />
        {b.glows && <primitive object={b.glows} />}
        {b.beamMesh && <primitive object={b.beamMesh} />}
        {look.lamp > 0 && v.towers.map((t, i) => (
          <group key={i} position={t.pos.clone().addScaledVector(t.dir, 1.5)}>
            <sprite material={b.flareMat} scale={[60, 60, 1]} renderOrder={6} />
            <sprite material={b.streakMat} scale={[170, 3, 1]} renderOrder={6} />
          </group>
        ))}
        {v.screens.map((sc, i) => <VideoScreen key={i} fix={sc} fx={fx} roster={i === 1} night={look.night} />)}
        <Stadium bus={bus} game="tankriot" venue={look.id} seed={seed} layout="oval" bounds={BOUNDS} scale={CROWD_S}
          teamColors={tc} muted={muted} lite={low} backdrop={false} lights={false} architecture={false}
          seatFilter={seatFilter} crowdCap={lite ? 400 : low ? 900 : 2200} onUniforms={onUniforms} />
      </group>
    </group>
  );
}

/* ---------------------------------------------------------------- live video screens (canvas, redrawn only when content changes) */
function VideoScreen({ fix, fx, roster, night }: { fix: ScreenFix; fx: TrVenueFx; roster: boolean; night: number }) {
  const ref = useRef<THREE.Mesh>(null);
  const r = useMemo(() => {
    const c = document.createElement('canvas'); c.width = 768; c.height = 432;
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, color: new THREE.Color('#ffffff').multiplyScalar(0.85 + 0.6 * night) });
    return { c, g: c.getContext('2d', { willReadFrequently: true })!, tex, mat, key: '', next: 0 };
  }, [night]);
  useDisposeLater(() => { r.tex.dispose(); r.mat.dispose(); }, [r]);
  // local orientation (lookAt would read the target as world space, and the bowl group is offset)
  useLayoutEffect(() => { ref.current?.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), fix.normal); }, [fix]);
  useFrame((st) => {
    // dev only: key art renders hide the live screens (they carry agent names)
    if (import.meta.env.DEV && ref.current) ref.current.visible = !(window as unknown as { __trClean?: boolean }).__trClean;
    const t = st.clock.elapsedTime;
    if (t < r.next) return;
    r.next = t + 0.25;
    const big = fx.flash > 0.25 && !!fx.headline;
    const anim = big ? Math.floor(t * 4) % 2 : 0;
    const key = roster && !big ? `r|${fx.turn}|${fx.roster.map((x) => `${x.name}${Math.round(x.hp)}${x.alive ? 1 : 0}${x.active ? 1 : 0}`).join('|')}` : `h|${big ? 1 : 0}|${fx.headline}|${fx.sub}|${anim}|${fx.turn}`;
    if (key === r.key) return;
    r.key = key;
    drawScreen(r.g, fx, roster && !big, big, anim);
    r.tex.needsUpdate = true;
  });
  return (
    <mesh ref={ref} position={fix.pos} material={r.mat}>
      <planeGeometry args={[fix.w, fix.h]} />
    </mesh>
  );
}

function drawScreen(g: CanvasRenderingContext2D, fx: TrVenueFx, roster: boolean, big: boolean, anim: number) {
  const W = 768, H = 432;
  const bgr = g.createLinearGradient(0, 0, W, H); bgr.addColorStop(0, '#141a24'); bgr.addColorStop(1, '#05070a');
  g.fillStyle = bgr; g.fillRect(0, 0, W, H);
  g.textBaseline = 'middle';
  const font = (w: number, px: number) => `${w} ${px}px "Arial Black", Arial, sans-serif`;
  if (big) {
    const col = fx.hcolor || '#ffb02d';
    const gr = g.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, W * 0.6); gr.addColorStop(0, col); gr.addColorStop(1, '#05070c');
    g.globalAlpha = anim ? 0.6 : 0.42; g.fillStyle = gr; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
    g.save(); g.translate(W / 2, H / 2); g.globalAlpha = 0.1;
    for (let i = 0; i < 16; i++) { g.rotate(Math.PI / 8); g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(0, 0); g.lineTo(W, -36); g.lineTo(W, 36); g.fill(); }
    g.restore(); g.globalAlpha = 1;
    const txt = fx.headline.toUpperCase();
    g.font = font(900, txt.length > 10 ? 96 : 130); g.textAlign = 'center';
    g.lineWidth = 10; g.strokeStyle = '#04060c'; g.strokeText(txt, W / 2, H / 2 - 16);
    g.fillStyle = '#ffffff'; g.fillText(txt, W / 2, H / 2 - 16);
    g.font = font(800, 34); g.fillStyle = col; g.fillText(fx.sub.toUpperCase().slice(0, 28), W / 2, H - 56);
  } else if (roster) {
    g.textAlign = 'left';
    g.font = font(800, 28); g.fillStyle = '#8a93a3'; g.fillText('TANK RIOT  LIVE STATUS', 36, 40);
    g.textAlign = 'right'; g.fillStyle = '#ffb02d'; g.fillText(`TURN ${Math.max(1, fx.turn)}`, W - 36, 40); g.textAlign = 'left';
    const rows = fx.roster.slice(0, 6);
    const rh = Math.min(64, (H - 90) / Math.max(1, rows.length));
    rows.forEach((row, i) => {
      const y = 80 + i * rh;
      g.globalAlpha = row.alive ? 1 : 0.4;
      g.fillStyle = row.color; g.fillRect(36, y + 6, 10, rh - 12);
      if (row.active) { g.fillStyle = 'rgba(255,255,255,0.1)'; g.fillRect(52, y + 4, W - 88, rh - 8); }
      g.font = font(800, Math.round(rh * 0.42)); g.fillStyle = '#ffffff'; g.fillText(row.name.toUpperCase().slice(0, 16), 62, y + rh * 0.36);
      g.fillStyle = '#1a1f2a'; g.fillRect(62, y + rh * 0.62, W - 260, 9);
      g.fillStyle = row.hp < 30 ? '#ff3b2d' : row.color; g.fillRect(62, y + rh * 0.62, ((W - 260) * Math.max(0, row.hp)) / 100, 9);
      g.textAlign = 'right'; g.font = font(900, Math.round(rh * 0.5)); g.fillStyle = row.alive ? '#ffffff' : '#ff3b2d';
      g.fillText(row.alive ? String(Math.round(row.hp)) : 'OUT', W - 36, y + rh * 0.5); g.textAlign = 'left';
      g.globalAlpha = 1;
    });
  } else {
    g.textAlign = 'center';
    g.font = font(900, 104); g.fillStyle = '#ffffff'; g.fillText(fx.headline || 'TANK RIOT', W / 2, H / 2 - 34);
    g.font = font(800, 32); g.fillStyle = '#ffb02d'; g.fillText(fx.sub || 'PROXPLAY', W / 2, H / 2 + 50);
    g.fillStyle = '#ff3b2d'; g.beginPath(); g.arc(56, 52, 13, 0, Math.PI * 2); g.fill();
    g.textAlign = 'left'; g.font = font(800, 26); g.fillStyle = '#ffffff'; g.fillText('LIVE', 80, 53);
  }
  g.globalAlpha = 0.16; g.fillStyle = '#000000';
  for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1);
  g.globalAlpha = 1;
}
