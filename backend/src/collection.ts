/**
 * Signature Collection: 15 original reference tops (from @vortrix/sim COLLECTION) + an authoritative benchmark.
 *
 * BENCHMARK — every signature top (rule policy, its recommendedPreset) duels every other top in the 1v1 format
 * across N seeds (sides alternate per seed; arenas rotate). Results are cached in `collection_benchmarks`
 * keyed by RULES_VERSION + a hash of the collection + seed count, so it's computed once per rules/collection change.
 * One duel per pairing (seed 0) is persisted as a normal match with kind 'benchmark' (unrated, never finalized
 * into ratings, excluded from match lists/featured) so users can watch it. Stored with replay_format 'spin-v1'
 * (the v1 Spin Replay), game 'spin', mode '1v1'.
 * Rating: Bradley–Terry maximum-likelihood fit over all benchmark duels (draw = half win), on the Elo scale
 * (mean 1500, 400-point logistic). Order-independent, unlike sequential Elo.
 */
import * as sim from '@vortrix/sim';
import type { AgentSpec, ArenaId, FormatId, SignatureTop } from '@vortrix/sim';
import type { DB } from './db.js';
import { j, tx } from './db.js';
import { agentDto, createAgent, loadAgentRow, setGameSetup } from './agents.js';
import { getGame } from './games.js';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, userOf } from './auth.js';
import { conflict, h, log, notFound, parse, rateLimit } from './util.js';

export const BENCH_OWNER = 'Arena Collection';
const BENCH_ARENAS: ArenaId[] = ['titanium', 'grand-finals', 'obsidian', 'storm', 'solar'];

export function benchFormat(): FormatId {
  return (sim.FORMATS as Record<string, unknown>)['1v1'] ? '1v1' : 'ffa2';
}

export interface TopRecord {
  id: string;
  rank: number;
  rating: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
  koRate: number;        // share of games won by KO (opponent knocked out)
  avgSpinLeft: number;   // mean final spin 0..1 across all games
  kos: { 'ring-out': number; 'spin-out': number; burst: number };
  matchIds: number[];    // a few stored duels to watch (best wins first)
}
export interface H2H { opponentId: string; wins: number; losses: number; draws: number; matchId: number | null }
export interface Benchmark {
  key: string;
  rulesVersion: string;
  format: FormatId;
  seeds: number;
  totalMatches: number;
  computedAt: string;
  records: Record<string, TopRecord>;
  h2h: Record<string, H2H[]>;
}

function hashStr(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}

export function benchKey(seeds: number) {
  return `${sim.RULES_VERSION}:${benchFormat()}:${seeds}:${hashStr(JSON.stringify(sim.COLLECTION.map((c) => [c.id, c.top, c.recommendedPreset])))}`;
}

export function signatureSpec(c: SignatureTop, team: number): AgentSpec {
  return { id: `sig-${c.id}`, name: c.name, ownerId: 'collection', ownerName: BENCH_OWNER, team, top: { ...c.top }, strategy: sim.presetStrategy(c.recommendedPreset), policy: { kind: 'rule' } };
}

/** Bradley–Terry MM fit → Elo scale. scores[i][j] = points i earned vs j (win 1, draw 0.5); games[i][j] = games played. */
function fitRatings(n: number, scores: number[][], games: number[][]): number[] {
  let p = new Array(n).fill(1);
  for (let it = 0; it < 500; it++) {
    const next = p.map((pi, i) => {
      let w = 0.5, den = 0; // +0.5 prior keeps winless/unbeaten tops finite
      for (let j = 0; j < n; j++) {
        if (i === j || !games[i][j]) continue;
        w += scores[i][j];
        den += games[i][j] / (pi + p[j]);
      }
      return den ? w / den : pi;
    });
    const g = Math.exp(next.reduce((s, v) => s + Math.log(v), 0) / n);
    let delta = 0;
    for (let i = 0; i < n; i++) { const v = next[i] / g; delta = Math.max(delta, Math.abs(v - p[i])); next[i] = v; }
    p = next;
    if (delta < 1e-9) break;
  }
  return p.map((v) => 1500 + 400 * Math.log10(v));
}

export class CollectionService {
  private cache: Benchmark | null = null;
  private running: Promise<Benchmark> | null = null;
  constructor(private db: DB, public seeds = Math.max(1, Number(process.env.COLLECTION_BENCH_SEEDS) || 6)) {}

  get key() { return benchKey(this.seeds); }

  /** Cached benchmark if present (memory → DB); null when not yet computed. */
  peek(): Benchmark | null {
    if (this.cache?.key === this.key) return this.cache;
    const row = this.db.prepare('SELECT data FROM collection_benchmarks WHERE key = ?').get(this.key) as any;
    if (row) {
      const b = JSON.parse(row.data) as Benchmark;
      // stored match ids must still exist (DB could have been pruned)
      const any = Object.values(b.records)[0]?.matchIds[0];
      if (any == null || this.db.prepare('SELECT 1 FROM matches WHERE id = ?').get(any)) return (this.cache = b);
    }
    return null;
  }

  /** Compute (once) — chunked with setImmediate so the server stays responsive during the ~5 s of sim time. */
  ensure(): Promise<Benchmark> {
    const hit = this.peek();
    if (hit) return Promise.resolve(hit);
    if (!this.running) {
      this.running = this.compute().finally(() => { this.running = null; });
    }
    return this.running;
  }

  private async compute(): Promise<Benchmark> {
    const t0 = Date.now();
    const C = sim.COLLECTION;
    const n = C.length;
    const format = benchFormat();
    const scores = C.map(() => new Array(n).fill(0));
    const games = C.map(() => new Array(n).fill(0));
    const rec = C.map(() => ({ wins: 0, losses: 0, draws: 0, koWins: 0, spin: 0, games: 0, kos: { 'ring-out': 0, 'spin-out': 0, burst: 0 } as Record<sim.KOKind, number> }));
    const h2h = C.map(() => C.map(() => ({ wins: 0, losses: 0, draws: 0, matchId: null as number | null })));
    const winsList: { i: number; j: number; matchId: number; margin: number }[] = [];
    const yieldNow = () => new Promise<void>((r) => setImmediate(r));
    let total = 0;

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        for (let s = 0; s < this.seeds; s++) {
          // alternate sides so spawn position never favours one top
          const [a, b] = s % 2 === 0 ? [i, j] : [j, i];
          const seed = (0x5eed0000 + i * 7919 + j * 104729 + s * 15485863) >>> 0;
          const config: sim.MatchConfig = { seed, format, arena: BENCH_ARENAS[(i + j + s) % BENCH_ARENAS.length], rulesVersion: sim.RULES_VERSION };
          const specs = [signatureSpec(C[a], 0), signatureSpec(C[b], 1)];
          let matchId: number | null = null;
          let replay: sim.Replay;
          if (s === 0) {
            replay = sim.runMatch(config, specs);
            matchId = storeBenchmarkMatch(this.db, config, specs, replay);
          } else {
            replay = sim.runMatch(config, specs);
          }
          total++;
          const res = replay.result;
          for (const [x, y, team] of [[a, b, 0], [b, a, 1]] as const) {
            const st = res.agentStats.find((q) => q.team === team)!;
            const opp = res.agentStats.find((q) => q.team !== team)!;
            const r = rec[x];
            r.games++;
            r.spin += st.finalSpin;
            games[x][y]++;
            if (res.winnerTeam == null) { r.draws++; scores[x][y] += 0.5; h2h[x][y].draws++; }
            else if (res.winnerTeam === team) {
              r.wins++; scores[x][y] += 1; h2h[x][y].wins++;
              if (opp.koKind) { r.koWins++; r.kos[opp.koKind]++; }
              if (matchId != null) winsList.push({ i: x, j: y, matchId, margin: (res.teamScores[team] ?? 0) - (res.teamScores[1 - team] ?? 0) });
            } else { r.losses++; h2h[x][y].losses++; }
            if (matchId != null) h2h[x][y].matchId = matchId;
          }
          if (total % 12 === 0) await yieldNow();
        }
      }
    }

    const ratings = fitRatings(n, scores, games);
    const order = C.map((_, i) => i).sort((x, y) => ratings[y] - ratings[x] || rec[y].wins - rec[x].wins);
    const records: Record<string, TopRecord> = {};
    order.forEach((i, k) => {
      const r = rec[i];
      const best = winsList.filter((w) => w.i === i).sort((p, q) => q.margin - p.margin).map((w) => w.matchId);
      const anyMatch = h2h[i].map((h) => h.matchId).filter((m): m is number => m != null);
      records[C[i].id] = {
        id: C[i].id, rank: k + 1, rating: Math.round(ratings[i]), games: r.games, wins: r.wins, losses: r.losses, draws: r.draws,
        winRate: r.games ? Math.round((r.wins / r.games) * 1000) / 1000 : 0,
        koRate: r.games ? Math.round((r.koWins / r.games) * 1000) / 1000 : 0,
        avgSpinLeft: r.games ? Math.round((r.spin / r.games) * 1000) / 1000 : 0,
        kos: { ...r.kos } as TopRecord['kos'],
        matchIds: [...new Set([...best, ...anyMatch])].slice(0, 3),
      };
    });
    const bench: Benchmark = {
      key: this.key, rulesVersion: sim.RULES_VERSION, format, seeds: this.seeds, totalMatches: total, computedAt: new Date().toISOString(), records,
      h2h: Object.fromEntries(C.map((c, i) => [c.id, C.map((o, j) => ({ opponentId: o.id, ...h2h[i][j] })).filter((_, j) => j !== i)])),
    };
    tx(this.db, () => {
      this.db.prepare('DELETE FROM collection_benchmarks WHERE key = ?').run(this.key);
      this.db.prepare('INSERT INTO collection_benchmarks (key, rules_version, data) VALUES (?, ?, ?)').run(this.key, sim.RULES_VERSION, JSON.stringify(bench));
    });
    log.info('collection.benchmark', { matches: total, stored: (n * (n - 1)) / 2, ms: Date.now() - t0, key: this.key });
    this.cache = bench;
    return bench;
  }

  dto(c: SignatureTop, b: Benchmark | null, full = false) {
    const r = b?.records[c.id] ?? null;
    return {
      id: c.id, name: c.name, series: c.series, tagline: c.tagline, lore: c.lore, rarityTier: c.rarityTier,
      top: c.top, recommendedPreset: c.recommendedPreset, presetLabel: sim.PRESETS[c.recommendedPreset].label,
      stats: sim.computeStats(c.top),
      image: `/tops/${c.id}.png`,
      benchmark: r,
      ...(full && b ? { h2h: b.h2h[c.id] ?? [] } : {}),
    };
  }

  list(b: Benchmark | null) {
    const items = sim.COLLECTION.map((c) => this.dto(c, b));
    if (b) items.sort((x, y) => (x.benchmark?.rank ?? 99) - (y.benchmark?.rank ?? 99));
    return items;
  }

  meta(b: Benchmark | null) {
    return b
      ? { format: b.format, seeds: b.seeds, totalMatches: b.totalMatches, rulesVersion: b.rulesVersion, computedAt: b.computedAt, method: 'Round robin 1v1 duels, Bradley Terry fit on the Elo scale (mean 1500).' }
      : null;
  }

  /** Create a connected agent for `ownerId` pre-set to wear a signature top (same limits as POST /agents). Returns its API key once. */
  adopt(ownerId: number, role: string, id: string, name?: string) {
    const c = sim.COLLECTION_BY_ID[id];
    if (!c) throw notFound('Signature top not found');
    let nm = (name ?? c.name).trim().slice(0, 40);
    if (nm.length < 2) nm = c.name;
    // names are unique: suffix when taken
    for (let k = 2; (this.db.prepare('SELECT 1 FROM agents WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL').get(nm) || this.db.prepare('SELECT 1 FROM house_agents WHERE lower(name) = ?').get(nm.toLowerCase())); k++) nm = `${(name ?? c.name).slice(0, 34)} ${k}`;
    const out = createAgent(this.db, { id: ownerId, role }, { name: nm, kind: 'external', loadouts: { spin: { ...c.top } }, strategies: { spin: sim.presetStrategy(c.recommendedPreset) } });
    return { agentId: out.id, apiKey: out.apiKey, agent: agentDto(this.db, loadAgentRow(this.db, out.id), { viewerId: ownerId, viewerRole: role }) };
  }
}

function storeBenchmarkMatch(db: DB, config: sim.MatchConfig, specs: AgentSpec[], replay: sim.Replay) {
  return tx(db, () => {
    const id = Number(
      db
        .prepare(
          `INSERT INTO matches (game, mode, kind, venue, seed, status, live_mode, replay_format, rules_version, result, finalized, started_at, ended_at)
           VALUES ('spin', ?, 'benchmark', ?, ?, 'done', 'instant', 'spin-v1', ?, ?, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'))`,
        )
        .run(config.format, config.arena, config.seed, sim.RULES_VERSION, j(replay.result)).lastInsertRowid,
    );
    const ins = db.prepare('INSERT INTO match_participants (match_id, slot, team, house_id, kind, name, owner_name, loadout, strategy, color_primary) VALUES (?,?,?,?,?,?,?,?,?,?)');
    specs.forEach((sp, i) => ins.run(id, i, sp.team, sp.id, 'house', sp.name, sp.ownerName, j(sp.top), j(sp.strategy), sp.top.colorPrimary));
    db.prepare('INSERT OR REPLACE INTO replays (match_id, data) VALUES (?, ?)').run(id, JSON.stringify(replay));
    return id;
  });
}

/**
 * Idempotent: give every demo agent (is_demo = 1) a signature top by inserting a NEW version
 * (frozen versions are never mutated). Agents already wearing any signature top are skipped. Returns how many agents were updated.
 */
export function applySignatureLiveries(db: DB): number {
  const spin = getGame('spin');
  const demo = db.prepare('SELECT id FROM agents WHERE is_demo = 1 AND deleted_at IS NULL ORDER BY id').all() as any[];
  const byClass = new Map<string, SignatureTop[]>();
  for (const c of sim.COLLECTION) (byClass.get(c.top.topClass) ?? byClass.set(c.top.topClass, []).get(c.top.topClass)!).push(c);
  const used = new Map<string, number>();
  let updated = 0;
  tx(db, () => {
    for (const a of demo) {
      const row = db.prepare("SELECT loadout, strategy FROM agent_games WHERE agent_id = ? AND game = 'spin'").get(a.id) as any;
      const cur = row ? JSON.parse(row.loadout) : null;
      if (cur && sim.COLLECTION.some((c) => JSON.stringify(c.top) === JSON.stringify(cur))) continue; // already wears a signature livery
      const strat = row ? JSON.parse(row.strategy) : sim.presetStrategy('balanced' as any);
      const cls = (sim.PRESETS as any)[strat?.preset]?.recommendedClass ?? cur?.topClass ?? 'balance';
      const pool = byClass.get(cls) ?? sim.COLLECTION;
      const k = used.get(cls) ?? 0;
      used.set(cls, k + 1);
      setGameSetup(db, a.id, spin, { ...pool[k % pool.length].top }, strat);
      updated++;
    }
  });
  return updated;
}

// ------------------------------------------------------------------ routes

export function collectionRouter(svc: CollectionService) {
  const r = Router();
  r.get('/collection', h(async (_req, res) => {
    const b = await svc.ensure();
    res.json({ benchmark: svc.meta(b), tops: svc.list(b) });
  }));
  r.get('/collection/:id', h(async (req, res) => {
    const c = sim.COLLECTION_BY_ID[String(req.params.id)];
    if (!c) throw notFound('Signature top not found');
    const b = await svc.ensure();
    res.json({ ...svc.dto(c, b, true), benchmarkMeta: svc.meta(b) });
  }));
  r.post('/collection/:id/adopt', requireAuth, rateLimit('adopt', 20, 0.5), h((req, res) => {
    const u = userOf(req);
    const b = parse(z.object({ name: z.string().trim().min(2).max(40).optional() }), req.body ?? {});
    const out = svc.adopt(u.id, u.role, String(req.params.id), b.name);
    res.status(201).json(out);
  }));
  return r;
}
