/**
 * Spin read-out FX for a spinning top: a motion-blur streak disc over the blade, a bright rim "comet" that
 * sweeps around at a perceptible rate, and a faint floor glow. Real blades at 30+ rad/s alias into apparent
 * stillness on a 60 Hz display (especially multi-fin blades), so these layers carry the sense of speed.
 * Rendered OUTSIDE the spinning group so its own rotation rate is controlled here.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { glowTex } from './materials';
import { SPIN_FX_Y } from './geometry';
import { TopModel } from './TopModel';

const texCache = new Map<string, THREE.Texture>();

/** Polar streak texture: k blurred blade arcs (bright leading edge, long fading tail). */
function streakTex(k: number) {
  const key = `streak:${k}`;
  if (texCache.has(key)) return texCache.get(key)!;
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  const cx = N / 2;
  g.clearRect(0, 0, N, N);
  // radial falloff mask applied per arc via ring widths
  for (let i = 0; i < k; i++) {
    const a0 = (i / k) * Math.PI * 2;
    const span = (Math.PI * 2 / k) * 0.92;
    const steps = 48;
    for (let s = 0; s < steps; s++) {
      const u = s / steps; // 0 = head, 1 = tail end
      const a = a0 - u * span;
      const alpha = Math.pow(1 - u, 2.2);
      for (const [r, w, m] of [[0.94, 0.05, 1], [0.84, 0.1, 0.55], [0.7, 0.12, 0.25]] as const) {
        g.strokeStyle = `rgba(255,255,255,${(alpha * m).toFixed(3)})`;
        g.lineWidth = w * cx;
        g.beginPath();
        g.arc(cx, cx, r * cx - (w * cx) / 2, a - span / steps, a, false);
        g.stroke();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, t);
  return t;
}

/** Thin ring texture with two comet heads. */
function cometTex() {
  const key = 'comet';
  if (texCache.has(key)) return texCache.get(key)!;
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  const cx = N / 2;
  for (let h = 0; h < 2; h++) {
    const a0 = h * Math.PI;
    const steps = 90;
    for (let s = 0; s < steps; s++) {
      const u = s / steps;
      const a = a0 - u * Math.PI * 0.95;
      g.strokeStyle = `rgba(255,255,255,${Math.pow(1 - u, 3).toFixed(3)})`;
      g.lineWidth = cx * 0.16;
      g.beginPath();
      g.arc(cx, cx, cx * 0.92, a - 0.04, a + 0.002, false);
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  texCache.set(key, t);
  return t;
}

export interface SpinFXProps {
  /** 0..1 spin intensity (number or ref read every frame) */
  amount: number | { current: number };
  color?: string;
  /** spin direction (+1 / -1) */
  dir?: number;
  /** blade radius in model units (TopModel ≈ 0.5) */
  radius?: number;
  /** height of the blade band */
  y?: number;
  /** blade count for the streak texture */
  blades?: number;
  /** include the floor glow */
  floorGlow?: boolean;
  /** time scale ref (slow-mo) */
  timeScale?: { current: number };
}

export function SpinFX({ amount, color = '#C8D0DC', dir = 1, radius = 0.5, y = 0.3, blades = 3, floorGlow = true, timeScale }: SpinFXProps) {
  const disc = useRef<THREE.Mesh>(null);
  const rim = useRef<THREE.Mesh>(null);
  const floor = useRef<THREE.Mesh>(null);
  const mats = useMemo(() => {
    const tint = new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.55);
    return {
      disc: new THREE.MeshBasicMaterial({ map: streakTex(blades), color: tint, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
      rim: new THREE.MeshBasicMaterial({ map: cometTex(), color: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.7).multiplyScalar(1.6), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
      floor: new THREE.MeshBasicMaterial({ map: glowTex(), color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    };
  }, [color, blades]);
  useEffect(() => () => { mats.disc.dispose(); mats.rim.dispose(); mats.floor.dispose(); }, [mats]);
  const ang = useRef(Math.random() * 6);
  const ang2 = useRef(Math.random() * 6);

  useFrame((_, rdt) => {
    const a = typeof amount === 'number' ? amount : amount.current;
    const ts = timeScale ? timeScale.current : 1;
    const dt = Math.min(rdt, 0.1) * ts;
    // perceptible rates: streak disc ~3 rev/s, rim comets ~1.6 rev/s, scaled by spin
    ang.current += dir * (6 + 14 * a) * dt;
    ang2.current += dir * (4 + 7 * a) * dt;
    if (disc.current) { disc.current.rotation.z = -ang.current; disc.current.visible = a > 0.02; }
    if (rim.current) { rim.current.rotation.z = -ang2.current; rim.current.visible = a > 0.02; }
    mats.disc.opacity = Math.min(1, a) * 0.5;
    mats.rim.opacity = Math.min(1, a) * 0.9;
    if (floor.current) mats.floor.opacity = 0.18 + a * 0.25;
  });

  return (
    <group>
      <mesh ref={disc} position-y={y} rotation-x={-Math.PI / 2} material={mats.disc} renderOrder={2}>
        <ringGeometry args={[radius * 0.62, radius * 1.06, 64, 1]} />
      </mesh>
      <mesh ref={rim} position-y={y + 0.012} rotation-x={-Math.PI / 2} material={mats.rim} renderOrder={3}>
        <ringGeometry args={[radius * 0.98, radius * 1.1, 96, 1]} />
      </mesh>
      {floorGlow && (
        <mesh ref={floor} position-y={0.004} rotation-x={-Math.PI / 2} material={mats.floor}>
          <planeGeometry args={[radius * 3.2, radius * 3.2]} />
        </mesh>
      )}
    </group>
  );
}

export const BLADE_COUNT: Record<string, number> = { razor: 4, bastion: 8, halo: 6, tempest: 6, crown: 6, fang: 3 };

/**
 * A TopModel that visibly spins: fast rotation + precession wobble + SpinFX read-out.
 * `rate` (0..1, number or ref) scales spin speed — e.g. hover to slow down and inspect.
 */
export function SpinningTop({ config, rate = 1, speed = 30, wobble = 0.045, dir = 1, timeScale }: {
  config: import('@vortrix/sim').TopConfig;
  rate?: number | { current: number };
  speed?: number;
  wobble?: number;
  dir?: number;
  timeScale?: { current: number };
}) {
  const wob = useRef<THREE.Group>(null);
  const rot = useRef<THREE.Group>(null);
  const cur = useRef(typeof rate === 'number' ? rate : rate.current);
  const fx = useRef(cur.current);
  const ph = useRef(Math.random() * 10);
  useFrame((_, rdt) => {
    const dt = Math.min(rdt, 0.1) * (timeScale ? timeScale.current : 1);
    const want = typeof rate === 'number' ? rate : rate.current;
    cur.current = THREE.MathUtils.damp(cur.current, want, 3, dt);
    fx.current = cur.current;
    ph.current += dt * (1.5 + 2 * cur.current);
    if (rot.current) rot.current.rotation.y += dir * speed * cur.current * dt;
    if (wob.current) {
      const amp = wobble * (0.4 + 0.6 * cur.current);
      wob.current.rotation.x = Math.sin(ph.current) * amp;
      wob.current.rotation.z = Math.cos(ph.current) * amp;
    }
  });
  return (
    <group ref={wob}>
      <SpinFX amount={fx} color={config.colorPrimary} dir={dir} y={SPIN_FX_Y} blades={BLADE_COUNT[config.blade] ?? 4} />
      <group ref={rot}>
        <TopModel config={config} detail="high" />
      </group>
    </group>
  );
}
