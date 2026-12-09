/**
 * Prism Circuit broadcast director. Fitted wide shots keep every track of the stage inside the HUD safe box on desktop
 * and phone; the cut list rotates fitted track shots, a chase cam behind the racer on the dice, low flyovers along the
 * lanes and wide shots, and jumps to big moments: bumps, finish opens and a photo finish hold across the line. The
 * stage intro is a crane down from high over the arena, the end an orbit around the champion.
 */
import { useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { GameSource } from '../common/source';
import { PFL, PP } from './frames';
import type { PrismArena } from './PrismStage';
import { fitAlong, fitBoards } from './camFit';
import { action, champion, chase, flyover, photo, type Cam } from './shots';

type Shot = 'intro' | 'wide' | 'track' | 'chase' | 'flyover' | 'action' | 'photo';
const TAU = Math.PI * 2;
const CYCLE_MULTI: Shot[] = ['wide', 'track', 'chase', 'track', 'flyover', 'chase'];
const CYCLE_ONE: Shot[] = ['track', 'chase', 'flyover', 'chase', 'track', 'wide'];
const LEN: Record<Shot, number> = { intro: 4, wide: 5, track: 6, chase: 6.5, flyover: 6, action: 2.6, photo: 3.4 };
const CUTS = new Set<Shot>(['chase', 'flyover', 'photo', 'action']);

interface State {
  p: THREE.Vector3; l: THREE.Vector3; init: boolean; orbit: number; shot: Shot; until: number; start: number; board: number; idx: number;
  lastStage: number; subj: number; seen: number; fov: number; swing: number; fly: number; look: THREE.Vector3; dir: THREE.Vector3; cam: Cam;
}

export function Director({ mode, follow, arenaRef, source }: { mode: string; follow: number | null; arenaRef: React.MutableRefObject<PrismArena | null>; source: GameSource }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const size = useThree((s) => s.size);
  const st = useRef<State>({
    p: new THREE.Vector3(0, 60, 90), l: new THREE.Vector3(), init: false, orbit: 0.55, shot: 'intro', until: 0, start: 0, board: 0, idx: 0,
    lastStage: -1, subj: -1, seen: -1, fov: 42, swing: 0, fly: 0, look: new THREE.Vector3(), dir: new THREE.Vector3(),
    cam: { p: new THREE.Vector3(), l: new THREE.Vector3(), fov: 42, k: 1.4 },
  });
  useFrame((three, rdt) => {
    const pin = import.meta.env.DEV ? (window as unknown as { __camPin?: { p: number[]; l: number[]; fov?: number } }).__camPin : undefined;
    if (pin) { camera.position.set(pin.p[0], pin.p[1], pin.p[2]); camera.lookAt(pin.l[0], pin.l[1], pin.l[2]); if (pin.fov && camera.fov !== pin.fov) { camera.fov = pin.fov; camera.updateProjectionMatrix(); } return; }
    if (mode === 'free') return;
    const A = arenaRef.current;
    if (!A || !A.cur) return;
    const c = st.current, cam = c.cam;
    const dt = Math.min(0.05, rdt), wall = three.clock.elapsedTime;
    const aspect = size.width / Math.max(1, size.height), portrait = aspect < 0.95;
    const set = A.cur, M = A.model, nb = set.views.length, t = source.t;
    const setShot = (s: Shot, b: number, subj = -1, len = LEN[s]) => {
      if (CUTS.has(s) || CUTS.has(c.shot) || b !== c.board) c.init = false;
      c.shot = s; c.board = b; c.subj = subj; c.start = wall; c.until = wall + len;
      if (s === 'flyover') { const P = subj >= 0 ? M.poses[subj] : null; c.fly = P ? P.s - 6 : wall % set.kit.shape.lap; }
    };
    if (M.stage !== c.lastStage) { c.lastStage = M.stage; c.idx = 0; setShot('intro', 0); c.init = false; }
    const fovBase = portrait ? 50 : 40;
    const wide = (elevAdd = 0, zoom = 1, spin = 0.03) => {
      c.orbit += dt * spin;
      fitBoards(set.views, null, c.look);
      const elev = (nb > 2 ? 0.74 : nb > 1 ? 0.62 : 0.5) + (portrait ? 0.24 : 0) + elevAdd;
      const d = fitAlong(c.look, c.dir, c.orbit, Math.min(1.35, elev), fovBase, aspect, portrait) * zoom;
      cam.l.copy(c.look); cam.p.copy(c.look).addScaledVector(c.dir, d); cam.fov = fovBase; cam.k = 1.2;
    };
    const trackShot = (b: number, subj: number) => {
      const V = set.views[b] ?? set.views[0];
      fitBoards(set.views, [b], c.look);
      const w = subj >= 0 && A.shown[subj] ? A.pos[subj] : V.root.position;
      const target = Math.atan2(w.x - V.root.position.x, w.z - V.root.position.z);
      let da = target - c.swing; while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
      c.swing += da * Math.min(1, dt * 0.6);
      // multi track stages keep the featured track whole: aim at its centre (a small lean to the racer) and use the full fit
      const whole = nb > 1;
      c.look.lerp(w, whole ? 0.08 : 0.22);
      const elev = (set.kit.shape.kind === 'triple' ? 0.6 : 0.56) + (portrait ? 0.2 : 0) + (whole ? 0.08 : 0);
      const d = fitAlong(c.look, c.dir, c.swing + 0.35 + Math.sin(wall * 0.07) * 0.15, elev, fovBase, aspect, portrait, !whole);
      cam.l.copy(c.look); cam.p.copy(c.look).addScaledVector(c.dir, d * (whole ? 1.04 : 0.94)); cam.fov = fovBase; cam.k = 1.5;
    };
    const pickBoard = () => {
      let best = 0, bv = -1;
      for (let b = 0; b < nb; b++) {
        let close = 0, open = 0;
        for (let s = 0; s < A.n; s++) {
          const P = M.poses[s]; if (P.board !== b || P.flags & PFL.Finished) continue;
          if (P.flags & PFL.Unlocked) { open++; close = Math.max(close, P.index / Math.max(1, M.lap)); }
        }
        const v = A.heat[b] + open * 1.2 + close * 2 + (M.boards[b].actor >= 0 ? 0.5 : 0) + (b === c.board ? 0.6 : 0);
        if (v > bv) { bv = v; best = b; }
      }
      return best;
    };
    const actorOf = (b: number) => { const s = M.boards[b]?.actor ?? -1; return s >= 0 && A.shown[s] ? s : -1; };
    const phase = M.phase;
    if (mode === 'overview') { c.shot = 'wide'; wide(); }
    else if (mode === 'follow' && follow != null && follow >= 0 && follow < A.n && A.shown[follow]) {
      A.focus = Math.max(0, M.poses[follow].board);
      chase(A, follow, cam, portrait, wall); cam.k = 2.6;
    } else if (phase === PP.Ended && A.winner >= 0 && A.shown[A.winner]) {
      c.orbit += dt * 0.22; A.focus = Math.max(0, M.poses[A.winner].board);
      champion(A, c.orbit, cam, portrait);
    } else if (phase === PP.Intro || c.shot === 'intro') {
      const u = Math.min(1, Math.max(0, (t - M.stageT) / 4.5));
      wide(0.4 * (1 - u), 1.2 - u * 0.2, 0.1);
      if (phase !== PP.Intro && wall > c.until) setShot(nb > 1 && mode !== 'track' ? 'wide' : 'track', pickBoard(), actorOf(0));
    } else if (phase === PP.Results) {
      if (nb > 1) wide(0, 1, 0.05); else { c.orbit += dt * 0.1; c.swing = c.orbit; trackShot(0, -1); }
    } else {
      // ---- big moments first
      const evs = source.eventsUntilNow();
      for (let i = evs.length - 1; i >= 0; i--) {
        const e = evs[i];
        if (t - e.t > 0.5 || e.t <= c.seen) break;
        const b = Number(e.board);
        const onScreen = b === c.board || nb <= 2 || c.shot === 'wide';
        if (e.type === 'finish' && onScreen) { c.seen = e.t; setShot('photo', b, Number(e.player)); break; }
        if ((e.type === 'bump' || e.type === 'unlock' || e.type === 'overcharge') && b === c.board && c.shot !== 'photo') {
          c.seen = e.t; setShot('action', b, e.type === 'bump' ? ((e.victims as number[]) ?? [])[0] ?? Number(e.player) : Number(e.player)); break;
        }
      }
      if (wall > c.until) {
        const list = nb > 1 && mode !== 'track' ? CYCLE_MULTI : CYCLE_ONE;
        let next = list[c.idx++ % list.length];
        if (mode === 'track' && next === 'wide') next = 'track';
        const b = nb === 1 ? 0 : pickBoard(), act = actorOf(b);
        if (next === 'chase' && act < 0) next = 'track';
        setShot(next, b, act);
      }
      A.focus = c.board;
      const V = set.views[c.board] ?? set.views[0];
      const el = wall - c.start;
      if (c.shot === 'chase') {
        const s = actorOf(c.board) >= 0 ? actorOf(c.board) : c.subj;
        if (s >= 0 && A.shown[s]) chase(A, s, cam, portrait, wall); else trackShot(c.board, -1);
      } else if (c.shot === 'flyover') flyover(V, c.fly, el, cam, portrait);
      else if (c.shot === 'photo') photo(V, el, cam, portrait);
      else if (c.shot === 'action' && c.subj >= 0 && A.shown[c.subj]) action(A, c.subj, c.swing + 0.5, cam, portrait);
      else if (c.shot === 'wide') wide();
      else trackShot(c.board, c.subj >= 0 ? c.subj : actorOf(c.board));
    }
    if (!c.init) { c.p.copy(cam.p); c.l.copy(cam.l); c.fov = cam.fov; c.init = true; }
    c.p.lerp(cam.p, 1 - Math.exp(-dt * cam.k));
    c.l.lerp(cam.l, 1 - Math.exp(-dt * cam.k * 1.3));
    camera.position.copy(c.p);
    if (camera.position.y < 1.2) camera.position.y = 1.2;
    const sh = A.shake;
    if (sh > 0.01) { const tt = wall * 41; camera.position.x += Math.sin(tt) * sh * 0.35; camera.position.y += Math.cos(tt * 1.3) * sh * 0.28; camera.position.z += Math.sin(tt * 0.7) * sh * 0.2; }
    camera.lookAt(c.l);
    c.fov += (cam.fov - c.fov) * Math.min(1, dt * 2.5);
    if (Math.abs(camera.fov - c.fov) > 0.05) { camera.fov = c.fov; camera.updateProjectionMatrix(); }
  });
  return null;
}
