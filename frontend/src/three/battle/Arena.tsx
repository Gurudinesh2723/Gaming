import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { ARENA_RADIUS, RING_OUT_GAPS, type ArenaId } from '@vortrix/sim';
import { lathe } from '../geometry';
import { glowTex, hazardTex, turnedTex } from '../materials';

export const R = ARENA_RADIUS;
export const BOWL_DEPTH = 0.34;
/** Height of the bowl surface at radius r. */
export function bowlY(r: number) {
  const k = Math.min(1, r / R);
  return BOWL_DEPTH * k * k;
}
/** sim angle (atan2(z,x)) → LatheGeometry phi */
const phiOf = (a: number) => Math.PI / 2 - a;

export interface ArenaStyle {
  label: string; bowl: string; bowlRough: number; bowlMetal: number; deck: string; wall: string; bg: string;
  key: string; keyI: number; fill: string; accent: string; marking: string; envAccent: string; envWarm: string; fog: [number, number];
}

export const ARENA_STYLE: Record<ArenaId, ArenaStyle> = {
  titanium: { label: 'Titanium Championship', bowl: '#a6aebb', bowlRough: 0.34, bowlMetal: 0.92, deck: '#171b22', wall: '#c8d0dc', bg: '#06070a', key: '#f3f6ff', keyI: 260, fill: '#7d9cff', accent: '#C8D0DC', marking: '#C8D0DC', envAccent: '#2478FF', envWarm: '#FF632D', fog: [16, 42] },
  obsidian: { label: 'Obsidian Vault', bowl: '#22252b', bowlRough: 0.16, bowlMetal: 0.8, deck: '#0a0b0d', wall: '#2c2f36', bg: '#040405', key: '#fff3dc', keyI: 240, fill: '#D9AD59', accent: '#D9AD59', marking: '#D9AD59', envAccent: '#D9AD59', envWarm: '#D9AD59', fog: [14, 36] },
  storm: { label: 'Stormfront', bowl: '#6f7c90', bowlRough: 0.3, bowlMetal: 0.9, deck: '#10151e', wall: '#9fb3cf', bg: '#04070d', key: '#d6e4ff', keyI: 240, fill: '#2478FF', accent: '#4f95ff', marking: '#79b0ff', envAccent: '#2478FF', envWarm: '#4f95ff', fog: [14, 38] },
  solar: { label: 'Solar Forge', bowl: '#8c6c55', bowlRough: 0.36, bowlMetal: 0.85, deck: '#1a120d', wall: '#c9a184', bg: '#0a0605', key: '#ffe6cc', keyI: 250, fill: '#FF632D', accent: '#FF7a2d', marking: '#ffb27a', envAccent: '#FF632D', envWarm: '#ffb067', fog: [14, 38] },
  'grand-finals': { label: 'Grand Finals', bowl: '#b5bcc7', bowlRough: 0.26, bowlMetal: 0.95, deck: '#14171d', wall: '#dfe5ee', bg: '#05060a', key: '#ffffff', keyI: 300, fill: '#D9AD59', accent: '#D9AD59', marking: '#D9AD59', envAccent: '#2478FF', envWarm: '#D9AD59', fog: [22, 60] },
};

import { TEAM_COLORS } from './constants';
export { TEAM_COLORS };

function Bowl({ s }: { s: ArenaStyle }) {
  const geo = useMemo(() => {
    const p: [number, number][] = [];
    for (let i = 0; i <= 40; i++) { const r = (i / 40) * R; p.push([r, bowlY(r)]); }
    p.push([R + 0.02, BOWL_DEPTH + 0.004], [R + 0.9, BOWL_DEPTH + 0.004], [R + 0.94, BOWL_DEPTH - 0.03], [R + 1.0, -0.5]);
    return lathe(p, 160);
  }, []);
  const mat = useMemo(() => {
    const rough = turnedTex().clone();
    rough.repeat.set(1, 5); rough.needsUpdate = true;
    return new THREE.MeshPhysicalMaterial({ color: s.bowl, metalness: s.bowlMetal, roughness: s.bowlRough, roughnessMap: rough, clearcoat: 0.25, clearcoatRoughness: 0.4, envMapIntensity: 0.9 });
  }, [s]);
  useEffect(() => () => { mat.roughnessMap?.dispose(); mat.dispose(); geo.dispose(); }, [mat, geo]);
  return <mesh geometry={geo} material={mat} receiveShadow />;
}

function Wall({ s }: { s: ArenaStyle }) {
  const { geos, mat, caps } = useMemo(() => {
    const prof: [number, number][] = [[R - 0.01, BOWL_DEPTH - 0.02], [R, BOWL_DEPTH + 0.24], [R + 0.025, BOWL_DEPTH + 0.28], [R + 0.27, BOWL_DEPTH + 0.28], [R + 0.3, BOWL_DEPTH + 0.25], [R + 0.3, BOWL_DEPTH]];
    const gaps = [...RING_OUT_GAPS].sort((a, b) => a.angle - b.angle);
    const geos: THREE.BufferGeometry[] = [];
    const caps: { a: number }[] = [];
    for (let i = 0; i < gaps.length; i++) {
      const g0 = gaps[i], g1 = gaps[(i + 1) % gaps.length];
      const a1 = g0.angle + g0.halfWidth;
      let a2 = g1.angle - g1.halfWidth;
      if (a2 <= a1) a2 += Math.PI * 2;
      geos.push(lathe(prof, Math.ceil((a2 - a1) * 30), phiOf(a2), a2 - a1));
      caps.push({ a: a1 + 0.012 }, { a: a2 - 0.012 });
    }
    const mat = new THREE.MeshPhysicalMaterial({ color: s.wall, metalness: 1, roughness: 0.2, clearcoat: 0.6, envMapIntensity: 1.2 });
    return { geos, mat, caps };
  }, [s]);
  useEffect(() => () => { geos.forEach((g) => g.dispose()); mat.dispose(); }, [geos, mat]);
  return (
    <group>
      {geos.map((g, i) => <mesh key={i} geometry={g} material={mat} castShadow receiveShadow />)}
      {caps.map((c, i) => (
        <mesh key={i} position={[Math.cos(c.a) * (R + 0.15), BOWL_DEPTH + 0.285, Math.sin(c.a) * (R + 0.15)]} rotation-y={-c.a}>
          <boxGeometry args={[0.26, 0.012, 0.03]} />
          <meshBasicMaterial color="#FF632D" toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function Hazards() {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ map: hazardTex(), roughness: 0.55, metalness: 0.3, polygonOffset: true, polygonOffsetFactor: -2 }), []);
  useEffect(() => () => mat.dispose(), [mat]);
  return (
    <group>
      {RING_OUT_GAPS.map((g, i) => (
        <group key={i}>
          <mesh rotation-x={-Math.PI / 2} position-y={BOWL_DEPTH + 0.006} material={mat} receiveShadow>
            <ringGeometry args={[R + 0.05, R + 0.85, 24, 1, -(g.angle + g.halfWidth), g.halfWidth * 2]} />
          </mesh>
          {/* inner lip warning line */}
          <mesh rotation-x={-Math.PI / 2} position-y={BOWL_DEPTH - 0.004}>
            <ringGeometry args={[R - 0.16, R - 0.12, 24, 1, -(g.angle + g.halfWidth), g.halfWidth * 2]} />
            <meshBasicMaterial color="#D9AD59" transparent opacity={0.8} toneMapped={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Markings({ s }: { s: ArenaStyle }) {
  const rings = [0.7, 2.2, 3.8];
  return (
    <group>
      {rings.map((r, i) => (
        <mesh key={r} rotation-x={-Math.PI / 2} position-y={bowlY(r) + 0.004}>
          <ringGeometry args={[r - 0.012, r + 0.012, 160]} />
          <meshBasicMaterial color={s.marking} transparent opacity={i === 0 ? 0.55 : 0.22} toneMapped={false} />
        </mesh>
      ))}
      {/* centre emblem: original three-blade mark */}
      {[0, 1, 2].map((i) => (
        <mesh key={i} rotation={[-Math.PI / 2, 0, (i / 3) * Math.PI * 2]} position-y={0.006}>
          <ringGeometry args={[0.32, 0.5, 32, 1, 0, 1.2]} />
          <meshBasicMaterial color={s.marking} transparent opacity={0.3} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function Plinth({ s, teamCount }: { s: ArenaStyle; teamCount: number }) {
  const glow = glowTex();
  const sides = teamCount === 2 ? [TEAM_COLORS[0], TEAM_COLORS[1]] : [s.accent, s.accent];
  return (
    <group>
      <mesh position-y={-0.55} receiveShadow>
        <cylinderGeometry args={[R + 1.2, R + 1.4, 0.9, 16]} />
        <meshStandardMaterial color={s.deck} roughness={0.6} metalness={0.6} />
      </mesh>
      {/* team base light strips (team 0 = -x side, team 1 = +x side) */}
      {[-1, 1].map((sx, i) => (
        <group key={sx}>
          <mesh position={[sx * (R + 1.27), -0.3, 0]}>
            <boxGeometry args={[0.04, 0.05, 4.2]} />
            <meshBasicMaterial color={sides[i]} toneMapped={false} />
          </mesh>
          <mesh rotation-x={-Math.PI / 2} position={[sx * (R + 2.2), -0.99, 0]}>
            <planeGeometry args={[5, 11]} />
            <meshBasicMaterial map={glow} color={sides[i]} transparent opacity={0.4} blending={THREE.AdditiveBlending} depthWrite={false} />
          </mesh>
          <pointLight position={[sx * (R + 1.6), 0.4, 0]} color={sides[i]} intensity={6} distance={6} decay={2} />
        </group>
      ))}
      <mesh rotation-x={-Math.PI / 2} position-y={-1} receiveShadow>
        <circleGeometry args={[60, 48]} />
        <meshStandardMaterial color={s.bg} roughness={0.9} metalness={0.2} />
      </mesh>
    </group>
  );
}

function Rig({ s }: { s: ArenaStyle }) {
  const lamps = 8;
  return (
    <group position-y={8}>
      <mesh rotation-x={Math.PI / 2}>
        <torusGeometry args={[R + 1.6, 0.06, 8, 96]} />
        <meshStandardMaterial color="#1a1d24" metalness={0.8} roughness={0.4} />
      </mesh>
      {Array.from({ length: lamps }, (_, i) => {
        const a = (i / lamps) * Math.PI * 2;
        return (
          <group key={i} position={[Math.cos(a) * (R + 1.6), -0.12, Math.sin(a) * (R + 1.6)]} rotation-y={-a}>
            <mesh><boxGeometry args={[0.5, 0.18, 0.3]} /><meshStandardMaterial color="#111318" metalness={0.7} roughness={0.5} /></mesh>
            <mesh position-y={-0.095} rotation-x={Math.PI / 2}><planeGeometry args={[0.42, 0.22]} /><meshBasicMaterial color={s.key} toneMapped={false} side={THREE.DoubleSide} /></mesh>
          </group>
        );
      })}
    </group>
  );
}

function Lights({ s }: { s: ArenaStyle }) {
  const spot = useRef<THREE.SpotLight>(null);
  useLayoutEffect(() => { spot.current?.target.position.set(0, 0, 0); spot.current?.target.updateMatrixWorld(); }, []);
  return (
    <>
      <hemisphereLight args={['#9fb0cc', '#050608', 0.25]} />
      <spotLight ref={spot} position={[0, 12, 0.01]} angle={0.5} penumbra={0.55} intensity={s.keyI} color={s.key} decay={2}
        castShadow shadow-mapSize={[1024, 1024]} shadow-bias={-0.0003} shadow-camera-near={6} shadow-camera-far={16} />
      <spotLight position={[-9, 7, 6]} angle={0.45} penumbra={0.8} intensity={s.keyI * 0.45} color={s.key} decay={2} />
      <spotLight position={[8, 6, -7]} angle={0.5} penumbra={0.9} intensity={s.keyI * 0.35} color={s.fill} decay={2} />
    </>
  );
}

/** Animated arena-specific accents */
function Accents({ id, s }: { id: ArenaId; s: ArenaStyle }) {
  const ref = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const t = clock.elapsedTime;
    if (id === 'storm') ref.current.opacity = 0.25 + Math.max(0, Math.sin(t * 7.3) * Math.sin(t * 2.1) - 0.6) * 1.6;
    else if (id === 'solar') ref.current.opacity = 0.55 + Math.sin(t * 1.3) * 0.15;
    else ref.current.opacity = 0.5;
  });
  if (id === 'titanium' || id === 'grand-finals') return null;
  return (
    <mesh rotation-x={-Math.PI / 2} position-y={BOWL_DEPTH + 0.008}>
      <ringGeometry args={[R + 0.55, R + 0.62, 160]} />
      <meshBasicMaterial ref={ref} color={s.accent} transparent opacity={0.5} toneMapped={false} />
    </mesh>
  );
}

function screenTex(label: string) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 1024, 512);
  grad.addColorStop(0, '#0b1020'); grad.addColorStop(1, '#151922');
  g.fillStyle = grad; g.fillRect(0, 0, 1024, 512);
  g.strokeStyle = '#D9AD59'; g.lineWidth = 6; g.strokeRect(24, 24, 976, 464);
  g.fillStyle = '#F5F7FA'; g.font = '900 104px "Big Shoulders Display", Inter, sans-serif'; g.textAlign = 'center';
  g.fillText('PROXPLAY', 512, 250, 900);
  g.fillStyle = '#D9AD59'; g.font = '700 54px "Big Shoulders Display", Inter, sans-serif';
  g.fillText(label.toUpperCase(), 512, 340);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function GrandFinals({ stands = true }: { stands?: boolean }) {
  const standsRef = useRef<THREE.InstancedMesh>(null);
  const tex = useMemo(() => screenTex('Grand Finals'), []);
  const N = 720;
  useEffect(() => () => tex.dispose(), [tex]);
  useLayoutEffect(() => {
    const m = standsRef.current;
    if (!m) return;
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    let k = 0;
    for (let tier = 0; tier < 6; tier++) {
      const r = 13 + tier * 1.3;
      const per = N / 6;
      for (let i = 0; i < per; i++, k++) {
        const a = (i / per) * Math.PI * 2;
        o.position.set(Math.cos(a) * r, -0.6 + tier * 0.75, Math.sin(a) * r);
        o.rotation.set(0, -a + Math.PI / 2, 0);
        o.scale.set(1, 0.7, 1);
        o.updateMatrix();
        m.setMatrixAt(k, o.matrix);
        const lit = (i * 7 + tier * 13) % 11 === 0;
        m.setColorAt(k, c.set(lit ? '#3b4252' : '#15181f'));
      }
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [stands]);
  return (
    <group>
      {stands && <instancedMesh ref={standsRef} args={[undefined, undefined, N]}>
        <boxGeometry args={[0.5, 0.5, 0.9]} />
        <meshStandardMaterial roughness={0.8} />
      </instancedMesh>}
      {[-1, 1].map((sx) => (
        <mesh key={sx} position={[sx * 9, 6, -11]} rotation-y={-sx * 0.45}>
          <planeGeometry args={[8, 4]} />
          <meshBasicMaterial map={tex} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

/** `crowd`: a robot stadium surrounds the arena, so the old box stands are skipped */
export function Arena({ id, teamCount, crowd = false }: { id: ArenaId; teamCount: number; crowd?: boolean }) {
  const s = ARENA_STYLE[id] ?? ARENA_STYLE.titanium;
  return (
    <group>
      <color attach="background" args={[s.bg]} />
      <fog attach="fog" args={[s.bg, s.fog[0], s.fog[1]]} />
      <Lights s={s} />
      <Bowl s={s} />
      <Wall s={s} />
      <Hazards />
      <Markings s={s} />
      <Plinth s={s} teamCount={teamCount} />
      <Rig s={s} />
      <Accents id={id} s={s} />
      {id === 'grand-finals' && <GrandFinals stands={!crowd} />}
    </group>
  );
}
