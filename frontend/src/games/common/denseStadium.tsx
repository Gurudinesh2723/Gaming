/**
 * <DenseStadium>: the shared <Stadium> (architecture, lights, sound, robots) with a packed house. Real instanced robots
 * fill the front rows only; every row behind them is painted by "crowd cards" (the shader technique from the cricket
 * venue, shared in stadium/cards.ts) that follow the stadium's own tier profile and stay in sync with the robots'
 * cheer / gasp / applause / victory / wave envelopes. One extra draw call for thousands of seated spectators.
 */
import { useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useDisposeLater } from './dispose';
import { useDeviceProfile } from '../../three/device';
import { Stadium, type StadiumProps } from './stadium';
import { pickVenue } from './stadium/venues';
import { layoutSpec, type PathPt, type Seat } from './stadium/layout';
import type { CrowdUniforms } from './stadium/robot';
import { crowdCardMaterial, syncCrowdCards } from './stadium/cards';
import { GeoBuilder } from './stadium/build';

export interface DenseStadiumProps extends Omit<StadiumProps, 'seatFilter' | 'onUniforms'> {
  /** rows (from the front) seated by real robots; the rest are crowd cards */
  robotRows?: number;
}

const SEG = 1.6; // max card quad length in robot units (curved rows are split into chords)

export function DenseStadium(props: DenseStadiumProps) {
  const { game, venue, seed, layout, bounds, teamColors, lite: liteProp = false } = props;
  const dev = useDeviceProfile();
  const [lite] = useState(liteProp); // latched like <Stadium>: a mid match downgrade must not rebuild the cards
  const [low] = useState(() => lite || dev.lowEnd);
  const theme = useMemo(() => pickVenue(game, venue, seed), [game, venue, seed]);
  const s = props.scale ?? Math.max(0.35, Math.min(1.25, Math.max(bounds.w, bounds.d) / 18));
  const robotRows = props.robotRows ?? (lite ? 2 : low ? 3 : 4);
  const tKey = (teamColors ?? []).join(',');

  const b = useMemo(() => {
    const spec = layoutSpec(layout, bounds, s, theme.rows ?? 1, !!theme.balcony, low);
    const g = new GeoBuilder(4);
    const p: PathPt = { x: 0, z: 0, nx: 0, nz: 0 }, q: PathPt = { x: 0, z: 0, nx: 0, nz: 0 };
    const white = new THREE.Color('#ffffff');
    const sp = 0.72 * s * (low ? 1.2 : 1);
    const hgt = 1.75 * s;
    let gRow = 0;
    const totalRows = spec.tiers.reduce((x, t) => x + t.rows, 0);
    for (const t of spec.tiers) {
      for (let r = 0; r < t.rows; r++, gRow++) {
        if (gRow < robotRows) continue;
        const o = t.o0 + r * t.depth + t.depth * 0.5, y = t.y0 + r * t.rise;
        // rows under a balcony / at the very back are a touch darker
        const sh = 1 - 0.25 * Math.max(0, (gRow - totalRows * 0.6) / Math.max(1, totalRows * 0.4));
        spec.runs.forEach((run) => {
          const L = run.length(o);
          const aisles = Math.max(run.closed ? 8 : 3, Math.round(L / (sp * 15)));
          // one block of seats between two aisle stairs (same rule as the robots' seat placement)
          for (let a = 0; a < aisles; a++) {
            const u0 = (a + 0.04) / aisles, u1 = (a + 0.96) / aisles;
            if (!run.closed && (u1 < 0.02 || u0 > 0.98)) continue;
            const n = Math.max(1, Math.ceil(((u1 - u0) * L) / (SEG * s)));
            for (let k = 0; k < n; k++) {
              const ua = u0 + ((u1 - u0) * k) / n, ub = u0 + ((u1 - u0) * (k + 1)) / n;
              run.at(ua, o, p); run.at(ub, o, q);
              const la = ua * L, lb = ub * L;
              const nm = Math.hypot(p.nx + q.nx, p.nz + q.nz) || 1;
              g.quad([p.x, y - 0.05, p.z], [q.x, y - 0.05, q.z], [q.x, y + hgt, q.z], [p.x, y + hgt, p.z], [-(p.nx + q.nx) / nm, 0, -(p.nz + q.nz) / nm], white, [1, 1, 1, 1],
                [[la, -0.05, gRow, sh], [lb, -0.05, gRow, sh], [lb, hgt, gRow, sh], [la, hgt, gRow, sh]]);
            }
          }
        });
      }
    }
    const geo = g.geometry('aCard');
    const tc = teamColors ?? [];
    const night = theme.ambient >= 0.15;
    const mat = crowdCardMaterial({ s, density: Math.min(0.97, theme.density + 0.05), props: Math.min(0.6, theme.props + 0.08), bodies: theme.bodies, visors: theme.visors, teams: [tc[0] ?? '#2478FF', tc[1] ?? '#FF632D'], aisles: 8, aisleHalf: 0, a2c: !low });
    mat.uniforms.uLight.value.set('#ffffff').lerp(new THREE.Color(theme.sky.horizon), night ? 0.25 : 0.15);
    mat.uniforms.uAmb.value = night ? 0.3 : 0.5;
    mat.uniforms.uKey.value = night ? 0.6 : 0.85;
    mat.uniforms.uGlowI.value = night ? 2.4 : 1.4;
    mat.uniforms.uRim.value.set(theme.rim);
    return { geo, mat };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, layout, bounds.w, bounds.d, s, low, robotRows, tKey]);
  useDisposeLater(() => { b.geo.dispose(); b.mat.dispose(); }, [b]);

  const seatFilter = useMemo(() => (st: Seat) => st.row < robotRows, [robotRows]);
  const crowdU = useRef<CrowdUniforms | null>(null);
  const onUniforms = useMemo(() => (u: CrowdUniforms) => { crowdU.current = u; }, []);
  useFrame((state) => syncCrowdCards(b.mat, crowdU.current, state.clock.elapsedTime));

  return (
    <>
      <Stadium {...props} seatFilter={seatFilter} onUniforms={onUniforms} />
      <mesh geometry={b.geo} material={b.mat} frustumCulled={false} />
    </>
  );
}
