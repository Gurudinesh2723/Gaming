/**
 * STORM ISLE fog of war view of one agent. The JSON observation (StormMatch.observe) is built from it and the built in
 * driver (ai.ts) reads ONLY it, so house agents, builtin agents and timed out externals play with the same information.
 * Lists are capped and nearest first to keep it small.
 */
import { SI_GRAPPLE_RANGE, SI_ITEM_KINDS, SI_ITEM_LABEL, SI_TIER_LABEL, SI_WEAPONS, SI_WEAPON_KINDS, SI_DROP_REACH, SI_INTRO_SEC, SiState } from './types';
import type { StormWorld } from './world';

const r1 = (v: number) => Math.round(v * 10) / 10 || 0;

export interface SiViewEnemy { slot: number; name: string; x: number; z: number; y: number; distance: number; hp: number; shield: number; weapon: string; tier: number; scanned: boolean; bounty: boolean; attacking_you: boolean }
export interface SiViewLoot { id: number; kind: string; x: number; z: number; y: number; distance: number; tier: number; opened: boolean; ready_in: number; weapon: string | null; items: string[] }
export interface SiView {
  phase: 'intro' | 'airship' | 'glide' | 'play' | 'grapple' | 'waiting' | 'eliminated' | 'ended';
  board: number;
  you: {
    slot: number; x: number; z: number; y: number; hp: number; shield: number; weapon: string; tier: number; weapon_range: number;
    items: { slot: number; kind: string; count: number; weapon?: string; tier?: number }[];
    kills: number; hit_recently: boolean; healing: boolean; charging: boolean; on_tower: boolean; island: number; in_storm: boolean; landed: boolean;
    route_blocked: boolean; collapse_in: number | null;
  };
  drop: { airship: [number, number]; from: [number, number]; to: [number, number]; progress: number; reach: number; land: [number, number]; suggested: [number, number]; jumped: boolean } | null;
  zone: { phase: number; of: number; closing: boolean; timer: number; x: number; z: number; r: number; next_x: number; next_z: number; next_r: number; damage_per_sec: number; next_damage_per_sec: number; inside: boolean; distance_to_edge: number };
  enemies: SiViewEnemy[];
  loot: SiViewLoot[];
  bounty: { slot: number; x: number; z: number; kills: number; you: boolean } | null;
  warnings: { island: number; x: number; z: number; r: number; collapse_in: number }[];
  cover: { kind: string; x: number; z: number; r: number; h: number }[];
  grapple_points: { island: number; x: number; z: number; distance: number }[];
  alive: number; board_alive: number; keep: number;
}

export function siView(w: StormWorld, slot: number): SiView {
  const a = w.agents[slot];
  const bi = a.board >= 0 ? a.board : 0;
  const b = w.boards[bi];
  const t = w.t, rel = t - b.t0;
  const z = b.zoneAt(rel), st = b.stormAt(rel);
  const dz = Math.hypot(a.x - z[0], a.z - z[1]);
  const isl = a.landed ? b.geo.islandAt(a.x, a.z) : -1;
  const warnAt = isl >= 0 ? b.warned.get(isl) : undefined;
  const phase: SiView['phase'] = w.ended || w.endT >= 0 ? (a.inMatch ? 'ended' : 'eliminated') : !a.inMatch ? 'eliminated' : a.waiting ? 'waiting'
    : !a.alive ? 'waiting' : rel < SI_INTRO_SEC ? 'intro' : !a.jumped ? 'airship' : !a.landed ? 'glide' : a.grapple ? 'grapple' : 'play';
  const items = a.items.map((s, i) => (s.k === 0 ? null : s.k >= 11 ? { slot: i, kind: 'weapon', count: 1, weapon: SI_WEAPON_KINDS[s.k - 10], tier: s.n } : { slot: i, kind: SI_ITEM_KINDS[s.k] as string, count: s.n })).filter((x): x is NonNullable<typeof x> => !!x);
  const enemies: SiViewEnemy[] = [];
  if (a.alive && a.landed) {
    const ids = a.seen.slice();
    for (const s of a.scanned) if (!ids.includes(s)) ids.push(s);
    for (const s of ids) {
      const e = w.agents[s];
      if (!e.alive || e.board !== a.board) continue;
      enemies.push({ slot: s, name: e.name, x: r1(e.x), z: r1(e.z), y: r1(e.y), distance: r1(Math.hypot(e.x - a.x, e.z - a.z)), hp: Math.ceil(e.hp), shield: Math.round(e.shield), weapon: SI_WEAPON_KINDS[e.wk], tier: e.wt, scanned: !a.seen.includes(s), bounty: b.bounty === s, attacking_you: e.target === slot && e.fireT > 0 });
    }
    enemies.sort((p, q) => p.distance - q.distance || p.slot - q.slot);
    enemies.length = Math.min(enemies.length, 12);
  }
  // loot: nearest known within 90 m (supply drops and the vault are announced to everyone)
  const loot: SiViewLoot[] = [];
  const special: SiViewLoot[] = [];
  for (const l of b.loot) {
    if (l.empty) continue;
    if (l.island >= 0 && !b.geo.islandAlive[l.island]) continue;
    const announced = l.kind === 'supply' ? l.readyAt !== 1e9 : l.kind === 'vault' ? true : true;
    if (!announced) continue;
    const d = Math.hypot(l.x - a.x, l.z - a.z);
    const isSpecial = l.kind === 'supply' || l.kind === 'vault';
    if (!isSpecial && d > 90) continue;
    const known = l.opened || l.kind === 'cache';
    const v: SiViewLoot = {
      id: l.id, kind: l.kind, x: l.x, z: l.z, y: l.y, distance: r1(d), tier: l.tier, opened: l.opened,
      ready_in: l.readyAt >= 1e9 ? r1(Math.max(0, b.t0 + b.vaultOpen - t)) : r1(Math.max(0, l.readyAt - t)),
      weapon: known && l.contents.weapon ? `${SI_TIER_LABEL[l.contents.weapon[1]]} ${SI_WEAPON_KINDS[l.contents.weapon[0]]}` : null,
      items: known ? l.contents.items.map(([k, n]) => `${n} ${SI_ITEM_LABEL[k]}`) : [],
    };
    (isSpecial ? special : loot).push(v);
  }
  loot.sort((p, q) => p.distance - q.distance || p.id - q.id);
  loot.length = Math.min(loot.length, 10);
  const warnings: SiView['warnings'] = [];
  for (const [id, at] of b.warned) if (b.geo.islandAlive[id]) { const s = b.map.islands[id]; warnings.push({ island: id, x: s.x, z: s.z, r: s.r, collapse_in: r1(Math.max(0, at - t)) }); }
  warnings.sort((p, q) => Math.hypot(p.x - a.x, p.z - a.z) - Math.hypot(q.x - a.x, q.z - a.z));
  warnings.length = Math.min(warnings.length, 8);
  const cover: SiView['cover'] = [];
  if (a.landed && a.alive) {
    const tmp: number[] = [];
    for (const k of b.geo.coverNear(a.x, a.z, 25, tmp)) { const c = b.map.cover[k]; cover.push({ kind: c.kind, x: c.x, z: c.z, r: c.r > 0 ? c.r : Math.round(Math.max(c.w, c.d) * 5) / 10, h: c.h }); }
    cover.sort((p, q) => Math.hypot(p.x - a.x, p.z - a.z) - Math.hypot(q.x - a.x, q.z - a.z));
    cover.length = Math.min(cover.length, 8);
  }
  const grapple_points: SiView['grapple_points'] = [];
  if (a.landed && a.alive && a.items.some((s) => s.k === 4)) {
    for (const s of b.map.islands) {
      if (!b.geo.islandAlive[s.id] || s.id === isl) continue;
      const d = Math.hypot(s.x - a.x, s.z - a.z) || 1;
      if (d - s.r > SI_GRAPPLE_RANGE - 1) continue;
      const k = Math.max(0, d - s.r + 1.5);
      grapple_points.push({ island: s.id, x: r1(a.x + ((s.x - a.x) / d) * k), z: r1(a.z + ((s.z - a.z) / d) * k), distance: r1(k) });
    }
    grapple_points.sort((p, q) => p.distance - q.distance || p.island - q.island);
    grapple_points.length = Math.min(grapple_points.length, 6);
  }
  const air = b.airshipAt(rel);
  const bo = b.bounty >= 0 ? w.agents[b.bounty] : null;
  return {
    phase, board: bi,
    you: {
      slot, x: r1(a.x), z: r1(a.z), y: r1(a.y), hp: Math.ceil(a.hp), shield: Math.round(a.shield), weapon: SI_WEAPON_KINDS[a.wk], tier: a.wt, weapon_range: SI_WEAPONS[a.wk].range,
      items, kills: a.kills, hit_recently: a.hitT > 0 || a.hp + a.shield < a.hpBefore, healing: a.healT > 0, charging: a.cellT > 0, on_tower: a.tower >= 0 && a.landed, island: isl,
      in_storm: a.landed && a.alive && dz > z[2] && st.dps > 0, landed: a.landed, route_blocked: a.unreachable,
      collapse_in: warnAt !== undefined ? r1(Math.max(0, warnAt - t)) : null,
    },
    drop: a.alive && !a.landed ? {
      airship: [r1(air.x), r1(air.z)], from: [b.flight.ax, b.flight.az], to: [b.flight.bx, b.flight.bz], progress: Math.round(Math.max(0, Math.min(1, air.u)) * 1000) / 1000,
      reach: Math.round(b.map.R * SI_DROP_REACH), land: a.land ?? a.suggested, suggested: a.suggested, jumped: a.jumped,
    } : null,
    zone: {
      phase: Math.min(7, st.phase), of: 6, closing: st.closing, timer: r1(Math.max(0, st.timer)), x: r1(z[0]), z: r1(z[1]), r: r1(z[2]),
      next_x: r1(st.next[0]), next_z: r1(st.next[1]), next_r: r1(st.next[2]), damage_per_sec: st.dps, next_damage_per_sec: st.nextDps,
      inside: dz <= z[2], distance_to_edge: r1(z[2] - dz),
    },
    enemies, loot: [...special, ...loot], warnings, cover, grapple_points,
    bounty: bo && bo.alive ? { slot: bo.idx, x: r1(bo.x), z: r1(bo.z), kills: bo.kills, you: bo.idx === slot } : null,
    alive: w.aliveTotal(), board_alive: b.alive, keep: b.keep,
  };
}

export const siStateName = (s: SiState) => SiState[s].toLowerCase();
