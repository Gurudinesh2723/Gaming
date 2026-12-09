/**
 * DEV-ONLY stadium preview: /dev/games/stadium?game=chess&layout=hall&w=10&d=10&venue=grand-hall&cue=victory
 * Orbiting camera, a dummy play area, buttons to fire every crowd cue. Never linked from production navigation.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { useSearchParams } from 'react-router-dom';
import { Stadium, createCrowdBus, venueVariants, DEFAULT_LAYOUT, type CrowdCue, type StadiumLayout } from '../common/stadium';

function Orbit({ r, h, speed }: { r: number; h: number; speed: number }) {
  useFrame((s) => {
    const t = s.clock.elapsedTime * speed + 0.6;
    s.camera.position.set(Math.cos(t) * r, h, Math.sin(t) * r);
    s.camera.lookAt(0, h * 0.25, 0);
  });
  return null;
}

export default function StadiumPreview() {
  const [q] = useSearchParams();
  const game = q.get('game') ?? 'chess';
  const layout = (q.get('layout') ?? DEFAULT_LAYOUT[game] ?? 'bowl') as StadiumLayout;
  const w = Number(q.get('w') ?? 14), d = Number(q.get('d') ?? 10);
  const venue = q.get('venue') ?? undefined;
  const seed = Number(q.get('seed') ?? 1);
  const lite = q.has('lite');
  const bus = useMemo(createCrowdBus, []);
  const [tension, setTension] = useState(0);
  const auto = useRef(q.get('cue'));
  useEffect(() => { bus.setTension(tension); }, [bus, tension]);
  useEffect(() => {
    const c = auto.current as CrowdCue | null;
    if (!c) return;
    const id = window.setTimeout(() => bus.cue(c, 1, q.has('side') ? Number(q.get('side')) : undefined), Number(q.get('delay') ?? 4000));
    return () => window.clearTimeout(id);
  }, [bus, q]);
  const cam = q.get('cam');
  const camR = Number(q.get('r') ?? Math.max(w, d) * 1.1), camH = Number(q.get('h') ?? Math.max(w, d) * 0.35);
  return (
    <div className="fixed inset-0 bg-black">
      <Canvas camera={{ position: [camR, camH, Number(q.get('cz') ?? 0)], fov: 45, near: 0.1, far: 600 }} dpr={[1, 1.5]}>
        <ambientLight intensity={0.15} />
        <directionalLight position={[5, 12, 4]} intensity={1.2} />
        <mesh rotation-x={-Math.PI / 2} position-y={0.01}><planeGeometry args={[w, d]} /><meshStandardMaterial color="#1b2a22" roughness={0.9} /></mesh>
        <Stadium bus={bus} game={game} venue={venue} seed={seed} layout={layout} bounds={{ w, d }} teamColors={['#2478FF', '#FF632D']} lite={lite} />
        {cam === 'orbit' ? <Orbit r={camR} h={camH} speed={0.08} /> : <OrbitControls makeDefault target={[Number(q.get('tx') ?? 0), Number(q.get('ty') ?? 1), Number(q.get('tz') ?? 0)]} />}
      </Canvas>
      <div className="fixed left-2 top-2 flex flex-wrap gap-1 text-[11px]">
        {(['cheer', 'gasp', 'applause', 'tension', 'victory', 'idle'] as CrowdCue[]).map((c) => (
          <button key={c} type="button" className="bg-white/10 px-2 py-1 text-white" onClick={() => bus.cue(c, 0.9, 0)}>{c}</button>
        ))}
        <label className="flex items-center gap-1 bg-white/10 px-2 text-white">tension<input type="range" min={0} max={1} step={0.05} value={tension} onChange={(e) => setTension(Number(e.target.value))} /></label>
        <span className="bg-white/10 px-2 py-1 text-white/70">{game} · {layout} · {venueVariants(game).map((v) => v.id).join(' / ')}</span>
      </div>
    </div>
  );
}
