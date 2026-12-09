import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { TopConfig } from '@vortrix/sim';
import {
  HUB_SIDES, bezelGeometry, bladeGeometry, bladeScrewGeometry, collarGeometry, coreGeometry,
  emblemGeometry, haloRingGeometry, housingGeometry, housingRibGeometry, hubBaseGeometry, hubGeometry, hubInlayGeometry, hubScrewGeometry, layout,
  medallionGeometry, polyRingGeometry, frameVentGeometry, spineGeometry, tipGeometry, trimGeometry, type Detail,
} from './geometry';
import {
  bladeDetailTex, chromeMaterial, finishMaterial, frameDetailTex, frameMaterial, hubDetailTex, hubSteelMaterial, polycarbonateMaterial,
  rubberMaterial, steelMaterial,
} from './materials';
import { BLADE_COUNT, SpinFX } from './SpinFX';
import { emblemTexture } from './emblems';
import { trimFinishOf } from './variants';
import { useTopAsset } from './topAssets';
import { GlbErrorBoundary, GlbTop } from './GlbTop';

export interface TopModelProps {
  config: TopConfig;
  /** rad/s applied to the spinning assembly */
  spinSpeed?: number;
  /** 0..1 exploded view (smoothly damped internally) */
  exploded?: number;
  /** internal (battle): seconds since a burst KO; parts fly apart when > 0 */
  burstRef?: { current: number };
  castShadow?: boolean;
  /**
   * Spin read-out FX (streak disc + rim comet + floor glow). Defaults to on whenever spinSpeed ≠ 0
   * (intensity from |spinSpeed|). Pass false to disable, or a number / ref (0..1) to drive it yourself.
   */
  spinFx?: boolean | number | { current: number };
  /** precession wobble amplitude (rad) applied while spinning via spinSpeed */
  wobble?: number;
  /** 'high' (showcase / portraits: more segments, real polycarbonate transmission) or 'battle' (cheaper). */
  detail?: Detail;
  /** force the procedural model even when a GLB exists (comparison renders) */
  procedural?: boolean;
}

/**
 * A spinning top. Signature liveries with a real GLB (see topAssets / public/models/manifest.json) render the
 * textured model once it has loaded and compiled; until then — and for exploded views and custom builds —
 * the procedural model is shown.
 */
export function TopModel(props: TopModelProps) {
  const detail = props.detail ?? 'high';
  const found = useTopAsset(props.config, detail);
  const asset = props.procedural ? null : found;
  const [glbReady, setGlbReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const fxAmt = useRef(0);
  const { spinSpeed = 0, exploded = 0, spinFx, wobble = 0.035, castShadow = true } = props;
  useEffect(() => { setGlbReady(false); setFailed(false); }, [asset?.url]);
  useFrame((_, dt) => {
    const target = (typeof spinFx === 'number' ? spinFx : spinFx === true ? 1 : Math.min(1, Math.abs(spinSpeed) / 22)) * (1 - exploded);
    fxAmt.current = THREE.MathUtils.damp(fxAmt.current, target, 4, Math.min(dt, 0.05));
  });
  if (!asset || failed) return <ProceduralTop {...props} />;
  const useGlb = glbReady && exploded < 0.01;
  const fx = spinFx === false ? null : typeof spinFx === 'object' ? spinFx : (spinFx === true || typeof spinFx === 'number' || spinSpeed) ? fxAmt : null;
  // battle: once the GLB is live the procedural copy is dropped (no exploded view there); showcase keeps it for exploding
  const keepProcedural = !glbReady || detail === 'high';
  return (
    <>
      {keepProcedural && <ProceduralTop {...props} visible={!useGlb} />}
      <GlbErrorBoundary onError={() => setFailed(true)}>
        <Suspense fallback={null}>
          <GlbTop
            url={asset.url} entry={asset.entry} detail={detail} show={useGlb} spinSpeed={spinSpeed} wobble={wobble}
            burstRef={props.burstRef} castShadow={castShadow} fx={fx} color={props.config.colorPrimary}
            blades={BLADE_COUNT[props.config.blade] ?? 4} onReady={() => setGlbReady(true)}
          />
        </Suspense>
      </GlbErrorBoundary>
    </>
  );
}

/** Vertical offsets for each layer at exploded = 1. */
const EXPLODE = [0, 0.12, 0.25, 0.37, 0.47];

function luminance(hex: string) {
  const c = new THREE.Color(hex);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

function ProceduralTop({ config, spinSpeed = 0, exploded = 0, burstRef, castShadow = true, spinFx, wobble = 0.035, detail = 'high', visible = true }: TopModelProps & { visible?: boolean }) {
  const { blade, core, weight, tip, finish, colorPrimary, colorSecondary, decal } = config;
  const spinRef = useRef<THREE.Group>(null);
  const wobRef = useRef<THREE.Group>(null);
  const fxAmt = useRef(0);
  const layers = useRef<(THREE.Group | null)[]>([]);
  const ex = useRef(exploded);
  const high = detail === 'high';

  const mats = useMemo(() => {
    const emblem = new THREE.MeshPhysicalMaterial({
      map: emblemTexture(decal, colorPrimary, colorSecondary), metalness: 0.5, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.03,
    });
    // let the medallion read under low light (decal-driven mark, see emblems.ts)
    emblem.emissiveMap = emblem.map; emblem.emissive.set('#ffffff'); emblem.emissiveIntensity = 0.22;
    // dark liveries (obsidian) get a blackened-steel frame + hub, like their product render
    const dark = luminance(colorPrimary) < 0.05;
    const glowCol = new THREE.Color(luminance(colorSecondary) < 0.04 ? colorPrimary : colorSecondary);
    const bladeMat = finishMaterial(finish, colorPrimary, { radial: true });
    bladeMat.normalMap = bladeDetailTex(blade);
    bladeMat.normalScale.set(1, 1);
    return {
      blade: bladeMat,
      body: finishMaterial(finish === 'carbon' ? 'polished' : finish, colorPrimary),
      trim: finishMaterial(trimFinishOf({ finish, colorSecondary }), colorSecondary, { radial: true }),
      glow: new THREE.MeshStandardMaterial({ color: glowCol, emissive: glowCol, emissiveIntensity: 1.5, roughness: 0.3, metalness: 0.1, toneMapped: false }),
      poly: polycarbonateMaterial(colorPrimary, high),
      frame: frameMaterial(frameDetailTex(weight, core), dark),
      hub: hubSteelMaterial(hubDetailTex(HUB_SIDES[core]), high, dark),
      rib: steelMaterial('#9aa2ad', 0.3),
      chrome: chromeMaterial(),
      dark: new THREE.MeshStandardMaterial({ color: '#07080b', roughness: 0.6, metalness: 0.4 }),
      contact: tip === 'rubber' ? rubberMaterial() : steelMaterial('#d6dbe2', 0.16),
      emblem,
    };
  }, [finish, colorPrimary, colorSecondary, tip, decal, high, blade, core, weight]);

  useEffect(() => () => { Object.values(mats).forEach((m) => m.dispose()); }, [mats]);

  const geo = useMemo(() => ({
    tip: tipGeometry(tip, detail),
    housing: housingGeometry(tip, detail),
    ribs: housingRibGeometry(tip, detail),
    collar: collarGeometry(detail),
    frame: coreGeometry(core, weight, detail),
    vents: frameVentGeometry(weight, HUB_SIDES[core], detail),
    blade: bladeGeometry(blade, weight, detail),
    spine: spineGeometry(blade, weight, detail),
    trim: trimGeometry(blade, weight, detail),
    bladeScrews: bladeScrewGeometry(blade, weight, detail),
    halo: blade === 'halo' ? haloRingGeometry(weight, detail) : null,
    poly: polyRingGeometry(weight, detail),
    hubBase: hubBaseGeometry(core, weight, detail),
    hub: hubGeometry(core, weight, detail),
    inlay: hubInlayGeometry(core, weight, detail),
    hubScrews: hubScrewGeometry(core, weight, detail),
    medallion: medallionGeometry(weight, detail),
    emblem: emblemGeometry(weight, detail),
    bezel: bezelGeometry(weight, detail),
  }), [tip, core, weight, blade, detail]);

  const L = layout(weight);

  useFrame((_, dt) => {
    const d = Math.min(dt, 0.05);
    if (spinRef.current && spinSpeed) spinRef.current.rotation.y += spinSpeed * d;
    const target = (typeof spinFx === 'number' ? spinFx : spinFx === true ? 1 : Math.min(1, Math.abs(spinSpeed) / 22)) * (1 - exploded);
    fxAmt.current = THREE.MathUtils.damp(fxAmt.current, target, 4, d);
    if (wobRef.current) {
      const t = performance.now() / 1000;
      const amp = spinSpeed ? wobble * (1 - exploded) : 0;
      wobRef.current.rotation.x = Math.sin(t * 2.6) * amp;
      wobRef.current.rotation.z = Math.cos(t * 2.6) * amp;
    }
    ex.current = THREE.MathUtils.damp(ex.current, exploded, 5, d);
    const burst = burstRef?.current ?? 0;
    for (let i = 0; i < layers.current.length; i++) {
      const g = layers.current[i];
      if (!g) continue;
      const e = ex.current;
      // ease so the stack lifts in sequence
      const ei = THREE.MathUtils.smoothstep(e * 1.25 - i * 0.06, 0, 1);
      if (burst > 0) {
        const a = burst;
        const th = i * 2.3 + 0.7;
        const sp = 1.1 + (i % 3) * 0.35;
        const y = Math.max(-0.12 - L.housingTop * 0.5, 0.9 * a - 2.6 * a * a);
        g.position.set(Math.cos(th) * sp * a, EXPLODE[i] * 0.4 + y, Math.sin(th) * sp * a);
        const landed = y <= -0.11 - L.housingTop * 0.5;
        if (!landed) { g.rotation.x = a * (i % 2 ? 7 : -6); g.rotation.z = a * (i % 2 ? -4 : 5); }
      } else {
        g.position.set(0, EXPLODE[i] * ei, 0);
        g.rotation.set(0, (i === 2 ? 0.35 : i === 4 ? -0.25 : 0) * ei, 0);
      }
    }
  });

  const set = (i: number) => (g: THREE.Group | null) => { layers.current[i] = g; };
  const sh = { castShadow, receiveShadow: true } as const;
  const fx = spinFx === false ? null : typeof spinFx === 'object' ? spinFx : (spinFx === true || typeof spinFx === 'number' || spinSpeed) ? fxAmt : null;

  return (
    <group ref={wobRef} visible={visible}>
      {fx && <SpinFX amount={fx} color={colorPrimary} dir={Math.sign(spinSpeed) || 1} y={L.bladeTop + 0.01} blades={BLADE_COUNT[blade] ?? 4} />}
      <group ref={spinRef}>
        {/* 0: driver — performance tip, housing in the colourway, steel rib cage, secondary collar */}
        <group ref={set(0)}>
          <mesh geometry={geo.tip} material={tip === 'flat' ? mats.body : mats.contact} {...sh} />
          <mesh geometry={geo.housing} material={mats.body} {...sh} />
          <mesh geometry={geo.ribs} material={mats.rib} {...sh} />
          <mesh geometry={geo.collar} material={mats.trim} {...sh} />
        </group>
        {/* 1: skeleton frame — dark machined disc with cut-out windows */}
        <group ref={set(1)}>
          <mesh geometry={geo.frame} material={mats.frame} {...sh} />
          <mesh geometry={geo.vents} material={mats.dark} />
        </group>
        {/* 2: attack ring — sculpted blade sectors, raised spines, secondary trims, blade screws */}
        <group ref={set(2)}>
          <mesh geometry={geo.blade} material={mats.blade} {...sh} />
          <mesh geometry={geo.spine} material={mats.blade} {...sh} />
          <mesh geometry={geo.trim} material={mats.trim} {...sh} />
          <mesh geometry={geo.bladeScrews} material={mats.chrome} />
          {geo.halo && <mesh geometry={geo.halo} material={mats.chrome} {...sh} />}
        </group>
        {/* 3: core — translucent ring, chamfered steel hub, inlays, screws, glow line */}
        <group ref={set(3)}>
          <mesh geometry={geo.poly} material={mats.poly} />
          <mesh geometry={geo.hubBase} material={mats.blade} {...sh} />
          <mesh geometry={geo.hub} material={mats.hub} {...sh} />
          <mesh geometry={geo.inlay} material={mats.trim} />
          <mesh geometry={geo.hubScrews} material={mats.chrome} />
          <mesh position-y={L.bladeTop + 0.031} rotation-x={-Math.PI / 2} material={mats.glow}>
            <ringGeometry args={[0.272, 0.279, high ? 112 : 44]} />
          </mesh>
        </group>
        {/* 4: emblem medallion — steel cup, emblem disc, secondary bezel */}
        <group ref={set(4)}>
          <mesh geometry={geo.medallion} material={mats.hub} />
          <mesh geometry={geo.emblem} material={mats.emblem} />
          <mesh geometry={geo.bezel} material={mats.trim} />
        </group>
      </group>
    </group>
  );
}
