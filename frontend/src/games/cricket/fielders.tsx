/**
 * Robot fielders (purely visual, driven by the ball flight the stage derives from server frames): a keeper and
 * eight fielders of the bowling side walk in with the bowler, crouch at release, chase the ball (catch, pick up and
 * throw back to the keeper, dive at the rope, watch a six sail over), huddle on wickets, celebrate or slump at the end.
 * Both sides' fielders are built once (shared materials, lo detail skinned robots) and shown by the bowling slot.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { CricketGlobal as CG, CricketPhase, IMPACT_SEC, LAND_SEC, OUTCOMES } from '@vortrix/sim';
import { useDisposeLater } from '../common/dispose';
import type { AndroidKit, Pose } from './android';
import { lerpPose, smooth, zeroPose } from './android';
import { makeCricketer, releaseCricketerMaterials, type Cricketer } from './cricketer';
import { crGlobal } from './frames';

export interface FieldFlight { outcome: number; kind: 'stumps' | 'keeper' | 'air' | 'ground' | 'six'; land: THREE.Vector3 }
export interface FieldWorld {
  ok: boolean; frame: number[]; flight: FieldFlight | null; post: number; ended: boolean; winner: number | null;
  replay: unknown; rate: number;
}

export function runCycle(p: Pose, phase: number, amt: number) {
  const s = Math.sin(phase), c = Math.cos(phase);
  p.lhip += s * 0.95 * amt; p.rhip -= s * 0.95 * amt;
  p.lknee += Math.max(0, -s) * 1.3 * amt + 0.2 * amt; p.rknee += Math.max(0, s) * 1.3 * amt + 0.2 * amt;
  p.lsh -= s * 0.9 * amt; p.rsh += s * 0.9 * amt; p.lel += 0.9 * amt; p.rel += 0.9 * amt;
  p.y += -0.06 * amt + Math.abs(c) * 0.06 * amt;
  p.lean += 0.25 * amt;
}
export function readyPose(p: Pose, deep = 0.5) {
  Object.assign(p, zeroPose(), { y: -0.16 - deep * 0.18, lean: 0.4 + deep * 0.25, lhip: 0.55 + deep * 0.3, rhip: 0.55 + deep * 0.3, lknee: 0.85 + deep * 0.5, rknee: 0.85 + deep * 0.5, lhab: 0.22, rhab: 0.22, lsh: 0.75, rsh: 0.75, lel: 0.7, rel: 0.7, lab: 0.18, rab: 0.18, head: -0.25 });
  return p;
}
export function cheerPose(p: Pose, t: number, amt = 1) {
  const j = Math.abs(Math.sin(t * 7));
  p.lsh = 2.9 + Math.sin(t * 7) * 0.15; p.rsh = 2.9 - Math.sin(t * 7) * 0.15; p.lab = 0.35; p.rab = 0.35; p.lel = 0.2; p.rel = 0.2;
  p.y += j * 0.16 * amt; p.head = -0.35; p.lknee = 0.3 * (1 - j); p.rknee = 0.3 * (1 - j); p.lean = -0.1;
}
export function slumpPose(p: Pose) {
  Object.assign(p, zeroPose(), { head: 0.6, lean: 0.3, lsh: 0.05, rsh: 0.05, lel: 0.3, rel: 0.3, y: -0.03 });
}

const BAT_X = 9.3, ROPE_R = 40;
/** keeper, slip, point, cover, mid off, mid on, midwicket, fine leg, deep cover */
const SPOTS: [number, number][] = [[15.3, 0.35], [17.4, 2.7], [10.5, 17.5], [-1, 21.5], [-15, 9.5], [-15, -9.5], [2, -21.5], [31, -19], [-25, 27.5]];
const HUDDLE = new THREE.Vector2(-3, 0);

interface FState { pos: THREE.Vector3; yaw: number; pose: Pose; cur: Pose; clock: number }

export function Fielders({ world, teams, shadows, low }: {
  world: FieldWorld; teams: { kit: string; primary: string; secondary: string; accent: string }[]; shadows: boolean; low: boolean;
}) {
  const squads = useMemo(() => teams.map((t) => SPOTS.map((_, i) => makeCricketer((t.kit as AndroidKit) ?? 'striker', { primary: t.primary, secondary: t.secondary, accent: t.accent }, low ? 'lo' : i < 2 ? 'hi' : 'lo', shadows && i < 2))), [teams, shadows, low]);
  useEffect(() => { squads.forEach((sq) => sq.forEach((c, i) => c.setOutfit(i === 0 ? 'bat' : 'field'))); }, [squads]);
  useDisposeLater(() => { squads.forEach((sq) => sq.forEach(() => releaseCricketerMaterials())); }, [squads]);
  const groups = useRef<(THREE.Group | null)[]>([]);
  const st = useMemo(() => SPOTS.map(([x, z], i): FState => ({ pos: new THREE.Vector3(x, 0, z), yaw: Math.atan2(z, BAT_X - x), pose: zeroPose(), cur: zeroPose(), clock: i * 1.7 })), []);
  const g = useMemo(() => ({ key: -1, chaser: -1, pickT: -1, from: new THREE.Vector3(), rp: null as unknown, tmp: new THREE.Vector3(), throwBall: null as THREE.Mesh | null }), []);
  const ballMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ff2d3a', emissive: new THREE.Color('#ff2030'), emissiveIntensity: 1.2, roughness: 0.35 }), []);
  useDisposeLater(() => ballMat.dispose(), [ballMat]);

  useFrame((_, rdt) => {
    if (!world.ok) return;
    const f = world.frame;
    const bowler = crGlobal(f, CG.Bowler);
    squads.forEach((_, ti) => { const gr = groups.current[ti]; if (gr) gr.visible = ti === bowler; });
    const squad = squads[bowler];
    if (!squad) return;
    const dt = Math.min(0.05, rdt) * Math.max(0.15, world.replay ? 0.42 : world.rate || 1);
    const tl = crGlobal(f, CG.BallClock);
    const inBall = crGlobal(f, CG.Phase) === CricketPhase.Ball;
    const key = crGlobal(f, CG.Innings) * 1000 + crGlobal(f, CG.Ball);
    const fl = world.flight;
    const out = fl && fl.outcome >= 0 ? OUTCOMES[fl.outcome] : null;
    const post = world.post;
    const landPost = LAND_SEC - IMPACT_SEC;
    if (key !== g.key) { g.key = key; g.chaser = -1; g.pickT = -1; }
    if (g.chaser < 0 && fl && out && tl >= IMPACT_SEC) {
      if (fl.kind === 'keeper') g.chaser = 0;
      else if (fl.kind !== 'stumps') {
        let best = 1e9;
        for (let i = 1; i < SPOTS.length; i++) { const d = Math.hypot(SPOTS[i][0] - fl.land.x, SPOTS[i][1] - fl.land.z); if (d < best) { best = d; g.chaser = i; } }
      }
    }
    // a new replay rewinds everybody to their ready spots
    if (world.replay !== g.rp) {
      g.rp = world.replay;
      if (world.replay) { g.pickT = -1; st.forEach((s, i) => { s.pos.set(SPOTS[i][0], 0, SPOTS[i][1]); }); }
    }
    const won = world.ended && world.winner != null ? (world.winner === bowler ? 1 : -1) : 0;
    const keeper = st[0].pos;
    for (let i = 0; i < SPOTS.length; i++) {
      const s = st[i], p = s.pose;
      s.clock += dt;
      const [hx, hz] = SPOTS[i];
      const ux = BAT_X - hx, uz = -hz, ul = Math.hypot(ux, uz) || 1;
      const walk = inBall && i > 0 ? smooth((tl - 0.25) / 1.0) * 1.8 : 0;
      const sx = hx + (ux / ul) * walk, sz = hz + (uz / ul) * walk;
      let tx = sx, tz = sz, fx = ux, fz = uz, speed = 6.5;
      readyPose(p, i === 0 ? 1 : 0.5);
      if (!inBall || tl < 1.15) { Object.assign(p, zeroPose(), { head: -0.1, lsh: 0.1, rsh: 0.1, lel: 0.4, rel: 0.4 }); if (i === 0 && inBall) readyPose(p, 1); }
      if (inBall && tl >= IMPACT_SEC + 0.1 && fl && out) {
        if (i === g.chaser) {
          let lx = fl.land.x, lz = fl.land.z;
          if (fl.kind === 'six') { const r = Math.hypot(lx, lz) || 1; lx *= (ROPE_R - 1.2) / r; lz *= (ROPE_R - 1.2) / r; }
          tx = lx; tz = lz; fx = lx - s.pos.x; fz = lz - s.pos.z; speed = 8;
          const dist = Math.hypot(lx - s.pos.x, lz - s.pos.z);
          if (dist < 0.6) {
            if (fl.kind === 'air' && out === 'wicket') {
              if (post < landPost) { Object.assign(p, zeroPose(), { lsh: 2.5, rsh: 2.5, lel: 0.4, rel: 0.4, head: -0.6, lean: -0.1 }); }
              else if (post < landPost + 0.5) Object.assign(p, zeroPose(), { lsh: 1.35, rsh: 1.35, lel: 1.5, rel: 1.5, lab: -0.1, rab: -0.1, head: 0.2, lean: 0.2 });
              else cheerPose(p, s.clock);
            } else if (fl.kind === 'six') {
              Object.assign(p, zeroPose(), { head: -0.6, lsh: -0.25, rsh: -0.25, lab: 0.7, rab: 0.7, lel: 2.0, rel: 2.0 });
            } else if (fl.kind === 'keeper' || i === 0) {
              Object.assign(p, zeroPose(), { lsh: 1.4, rsh: 1.4, lel: 1.2, rel: 1.2, y: -0.1, lean: 0.2 });
            } else if (out !== '4') {
              if (g.pickT < 0 && post > landPost) { g.pickT = post; g.from.set(s.pos.x, 0.5, s.pos.z); }
              const k = g.pickT < 0 ? 0 : post - g.pickT;
              if (k < 0.35) Object.assign(p, zeroPose(), { lean: 1.05, y: -0.25, lknee: 1.0, rknee: 0.5, lhip: 0.9, rsh: 1.25, lsh: 0.6 });
              else { const u = smooth((k - 0.35) / 0.4); Object.assign(p, zeroPose(), { twist: -0.6 + 1.3 * u, rsh: -1.6 + 4.1 * u, rel: 0.4, lsh: 1.4 - 0.8 * u, lean: 0.1 + 0.3 * u, lhip: 0.5, rknee: 0.4 }); fx = keeper.x - s.pos.x; fz = keeper.z - s.pos.z; }
            }
          } else if (out === '4' && post > landPost - 0.15 && dist < 3) {
            // full length dive at the rope
            Object.assign(p, zeroPose(), { lean: 1.45, y: -0.68, lsh: 2.9, rsh: 2.9, lel: 0.1, rel: 0.1, rhip: -0.5, lhip: -0.3, head: -0.6 });
            tx = s.pos.x; tz = s.pos.z;
          }
        } else if (i === 0) {
          Object.assign(p, zeroPose(), { lsh: 1.1, rsh: 1.1, lel: 1.3, rel: 1.3, lean: 0.25, y: -0.06 });
          if (g.pickT >= 0) { fx = g.from.x - s.pos.x; fz = g.from.z - s.pos.z; }
        } else if (fl.kind !== 'stumps') {
          // back up the ball a few steps, watching it
          const dx = fl.land.x - sx, dz = fl.land.z - sz, dl = Math.hypot(dx, dz) || 1;
          const back = Math.min(1.6, post * 2);
          tx = sx + (dx / dl) * back; tz = sz + (dz / dl) * back; fx = dx; fz = dz; speed = 3;
        }
        if (out === 'wicket' && post > 0.55 && !(i === g.chaser && post < landPost + 0.5)) {
          // everybody converges on the bowler's end, arms up
          const a = (i / SPOTS.length) * Math.PI * 2;
          tx = HUDDLE.x + Math.cos(a) * 2.2; tz = HUDDLE.y + Math.sin(a) * 2.2; fx = HUDDLE.x - s.pos.x; fz = HUDDLE.y - s.pos.z; speed = 6.5;
          readyPose(p, 0); cheerPose(p, s.clock + i, 1);
        }
      }
      if (won !== 0) {
        tx = s.pos.x; tz = s.pos.z;
        if (won > 0) { Object.assign(p, zeroPose()); cheerPose(p, s.clock + i * 0.4); } else slumpPose(p);
      }
      // move towards the target with a speed limit (no teleports), run cycle from the actual speed
      const dx = tx - s.pos.x, dz = tz - s.pos.z, dl = Math.hypot(dx, dz);
      const step = Math.min(dl, speed * dt);
      if (dl > 1e-4) { s.pos.x += (dx / dl) * step; s.pos.z += (dz / dl) * step; }
      const v = dt > 0 ? step / dt : 0;
      if (v > 0.6) { const amt = Math.min(1, v / 6.5); lerpPose(p, zeroPose(), amt * 0.7, p); runCycle(p, s.clock * (8 + v * 0.9), amt); fx = dx; fz = dz; }
      const yaw = Math.atan2(-fz, fx);
      let dy = yaw - s.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      s.yaw += dy * Math.min(1, dt * 9);
      lerpPose(s.cur, p, Math.min(1, rdt * 14), s.cur);
      const bot = squad[i];
      bot.root.position.copy(s.pos);
      bot.root.rotation.y = s.yaw;
      bot.apply(s.cur);
    }
    // the returned ball: lies where it stopped, then flies to the keeper's gloves
    const tb = g.throwBall;
    if (tb) {
      let vis = false;
      if (inBall && fl && g.pickT < 0 && out && out !== '4' && out !== '6' && fl.kind === 'ground' && post > landPost + 0.55) { vis = true; tb.position.set(fl.land.x, 0.1, fl.land.z); }
      else if (g.pickT >= 0) {
        const k = (post - g.pickT - 0.72) / 0.7;
        if (k < 0) { vis = true; const c = st[g.chaser]?.pos ?? g.from; tb.position.set(c.x, 0.9, c.z); }
        else if (k < 1) { vis = true; tb.position.set(g.from.x + (keeper.x - g.from.x) * k, 1.6 + Math.sin(k * Math.PI) * 3.2 - 0.6 * k, g.from.z + (keeper.z + 0.2 - g.from.z) * k); }
      }
      tb.visible = vis;
    }
  });
  return (
    <>
      {squads.map((sq, ti) => (
        <group key={ti} ref={(r) => { groups.current[ti] = r; }}>
          {sq.map((c: Cricketer, i) => <primitive key={i} object={c.root} />)}
        </group>
      ))}
      <mesh ref={(m) => { g.throwBall = m; }} material={ballMat}><sphereGeometry args={[0.1, 12, 8]} /></mesh>
    </>
  );
}

