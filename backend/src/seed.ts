/**
 * Demo seed (dev.db and future production resets). Everything created here is labelled is_demo = 1; demo owner
 * accounts are named "… (Demo)" and have random passwords (cannot sign in).
 * Nothing is faked: matches are played by the real engines through the orchestrator and finalized (ratings, credits),
 * tournaments run through the real tournament code.
 *
 * Run standalone: `DB_PATH=backend/data/dev.db npm --prefix backend run seed -- --reset`
 */
import { DEMO_ACCOUNT_DOMAIN, PLATFORM_DOMAIN } from './accountDomains.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as sim from '@vortrix/sim';
import { openDb, tx, type DB } from './db.js';
import { hashPassword } from './auth.js';
import { applyCredit, grantSignup } from './credits.js';
import { createAgent, loadAgentRow, agentParticipant, setGameSetup } from './agents.js';
import { allGames, defaultStrategyFor, getGame, houseFor, isPlayable, slotsOf, type GameDef, type ModeDef } from './games.js';
import { recomputeFeatured, type SlotSpec } from './matches.js';
import { Orchestrator } from './orchestrator.js';
import { Tournaments } from './tournaments.js';
import { Hub, log } from './util.js';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function isEmpty(db: DB) {
  return (db.prepare('SELECT COUNT(*) n FROM users').get() as any).n === 0;
}

const BUILTIN_NAMES = ['Kestrel', 'Vanta', 'Monsoon', 'Halcyon', 'Deccan Drift', 'Ironveil', 'Saffron Arc', 'Nightjar', 'Tidebreaker', 'Cobalt Fang', 'Quiet Storm', 'Brass Halo', 'Ember Crown', 'Glacier', 'Orbit Nine', 'Redline'];
const SAMPLE_EXTERNALS = [
  { name: 'Sample Python Bot', model: 'heuristic (python_bot.py)', description: 'Reference external agent driven by backend/examples/agents/python_bot.py.' },
  { name: 'Sample Node Bot', model: 'heuristic (node_bot.mjs)', description: 'Reference external agent driven by backend/examples/agents/node_bot.mjs.' },
  { name: 'Sample Tactician', model: 'heuristic (node_bot.mjs)', description: 'Reference external agent that reads observations and adapts each window.' },
];
const LIVERIES = ['flames', 'stripes', 'checker', 'number', 'camo', 'solid'];
const CHASSIS = ['brute', 'interceptor', 'tank', 'scout'];
const FRAMES = ['slugger', 'outboxer', 'swarmer', 'counterpuncher'];

export interface SeedOptions {
  /** matches per (game, mode) for 2-team duel modes; other modes get about a third */
  matchesPerMode?: number;
  /** write sample external agents' plaintext API keys here (dev convenience for scripts/run-sample-agents.mjs) */
  keysFile?: string;
  tournaments?: boolean;
  /** false (production): the seeded admin/player accounts get random passwords instead of admin123/player123. */
  demoPasswords?: boolean;
}

export function seed(db: DB, opts: SeedOptions = {}) {
  const t0 = Date.now();
  const R = rng(20261116);
  const games = allGames().filter(isPlayable);
  const perMode = opts.matchesPerMode ?? 12;

  // ---------- users
  const mkUser = (email: string, pw: string, name: string, role: 'user' | 'admin', demo = false) => {
    const id = Number(db.prepare('INSERT INTO users (email, password_hash, display_name, role, is_demo) VALUES (?, ?, ?, ?, ?)').run(email, hashPassword(pw), name, role, demo ? 1 : 0).lastInsertRowid);
    grantSignup(db, id);
    return id;
  };
  const rnd = () => crypto.randomBytes(18).toString('hex'); // demo owners can't log in
  const ids = tx(db, () => {
    // Production seeds (demoPasswords: false) never create guessable logins; the real admin comes from ADMIN_EMAIL/ADMIN_PASSWORD.
    const demoPw = opts.demoPasswords !== false;
    const admin = mkUser(`admin@${PLATFORM_DOMAIN}`, demoPw ? 'admin123' : rnd(), 'Arena Admin', 'admin');
    const player = mkUser(`player@${PLATFORM_DOMAIN}`, demoPw ? 'player123' : rnd(), 'Demo Player', 'user');
    const owners = [
      mkUser(`kestrel@${DEMO_ACCOUNT_DOMAIN}`, rnd(), 'Kestrel Labs (Demo)', 'user', true),
      mkUser(`monsoon@${DEMO_ACCOUNT_DOMAIN}`, rnd(), 'Monsoon Works (Demo)', 'user', true),
      mkUser(`deccan@${DEMO_ACCOUNT_DOMAIN}`, rnd(), 'Deccan Dynamics (Demo)', 'user', true),
      mkUser(`coromandel@${DEMO_ACCOUNT_DOMAIN}`, rnd(), 'Coromandel AI (Demo)', 'user', true),
    ];
    const samples = mkUser(`samples@${DEMO_ACCOUNT_DOMAIN}`, rnd(), 'Arena Sample Bots (Demo)', 'user', true);
    for (const o of [...owners, samples]) applyCredit(db, o, 20_000, 'admin_adjust', `seed:bankroll:${o}`, 'Demo bankroll');
    return { admin, player, owners, samples };
  });

  // ---------- agents
  const COL = sim.COLLECTION;
  const spinG = getGame('spin');
  const smashG = getGame('smash');
  const koG = getGame('knockout');
  const builtin: number[] = [];
  const setups = (id: number, i: number, sig: (typeof COL)[number] | undefined) => {
    const a = loadAgentRow(db, id);
    const primary = sig?.top.colorPrimary ?? '#2478FF';
    const secondary = (sig?.top as any)?.colorSecondary ?? '#E8E8E8';
    if (sig && isPlayable(spinG)) setGameSetup(db, id, spinG, { ...sig.top }, sim.presetStrategy(sig.recommendedPreset));
    if (isPlayable(smashG)) {
      const car = { chassis: CHASSIS[i % 4], colorPrimary: primary, colorSecondary: secondary, livery: LIVERIES[i % LIVERIES.length], plate: a.name.toUpperCase().replace(/[^A-Z0-9 -]/g, '').slice(0, 8).trim() || `PX ${i}` };
      const ok = safeValid(smashG, car);
      setGameSetup(db, id, smashG, ok ? car : smashG.defaultLoadout(), defaultStrategyFor(smashG, i));
    }
    if (isPlayable(koG)) {
      const boxer = { frame: FRAMES[(i + 1) % 4], colorPrimary: primary, colorSecondary: secondary, name: a.name.slice(0, 24) };
      const ok = safeValid(koG, boxer);
      setGameSetup(db, id, koG, ok ? boxer : koG.defaultLoadout(), defaultStrategyFor(koG, i + 2));
    }
  };
  const sampleKeys: { id: number; name: string; apiKey: string }[] = [];
  tx(db, () => {
    BUILTIN_NAMES.forEach((name, i) => {
      const owner = ids.owners[i % ids.owners.length];
      const { id } = createAgent(db, { id: owner, role: 'admin' }, { name, kind: 'builtin', isDemo: true, description: 'Demo builtin agent (no code strategy).' });
      setups(id, i, COL[i % COL.length]);
      builtin.push(id);
    });
    SAMPLE_EXTERNALS.forEach((s, i) => {
      const { id, apiKey } = createAgent(db, { id: ids.samples, role: 'admin' }, { name: s.name, kind: 'external', model: s.model, description: s.description, isDemo: true });
      setups(id, BUILTIN_NAMES.length + i, COL[(BUILTIN_NAMES.length + i * 4) % COL.length]);
      sampleKeys.push({ id, name: s.name, apiKey: apiKey! });
    });
    const p = createAgent(db, { id: ids.player, role: 'user' }, { name: 'Player One', kind: 'external', description: 'Sample connected agent.' });
    setups(p.id, 3, COL[3 % COL.length]);
  });

  // ---------- real matches (instant, finalized)
  const orch = new Orchestrator(db, new Hub(), { builtinLive: false });
  let k = 0;
  let played = 0;
  const playMatch = (g: GameDef, m: ModeDef, kind: 'ranked' | 'casual') => {
    const n = slotsOf(m);
    const pool = [...builtin].sort(() => R() - 0.5);
    const seed = (20261116 + k++ * 7919) >>> 0;
    const slots: SlotSpec[] = [];
    // leave the occasional house bot in bigger lineups
    const houseCount = n >= 4 && R() < 0.3 ? 1 : 0;
    let taken = 0;
    for (let t = 0; t < m.teams; t++) {
      for (let s = 0; s < m.perTeam; s++) {
        const useHouse = houseCount && t === m.teams - 1 && s === m.perTeam - 1;
        if (useHouse || taken >= pool.length) {
          slots.push({ p: houseFor(g, m.id, t, seed, 1, s)[0], agentId: null, ownerId: null });
          continue;
        }
        const id = pool[taken++];
        const a = loadAgentRow(db, id);
        slots.push({ p: agentParticipant(db, a, g, t), agentId: id, ownerId: a.owner_id }); // 50 IDLE entry escrowed by insertMatch
      }
    }
    try {
      orch.start({ game: g.id, mode: m.id, kind: kind === 'ranked' && m.ranked ? 'ranked' : 'casual', seed, slots, isDemo: true }, { prefer: 'instant' });
      played++;
    } catch (e) {
      log.warn('seed.match.failed', { game: g.id, mode: m.id, err: String((e as Error)?.message ?? e) });
    }
  };
  for (const g of games) {
    for (const m of g.modes) {
      const duel = m.teams === 2 && m.perTeam === 1;
      const count = duel ? perMode : Math.max(2, Math.round(perMode / 3));
      for (let i = 0; i < count; i++) playMatch(g, m, i % 4 === 3 ? 'casual' : 'ranked');
    }
  }

  // ---------- tournaments: one finished + one upcoming per game
  if (opts.tournaments !== false) {
    const tours = new Tournaments(db, orch, null);
    tours.demoFill = false;
    for (const g of games) {
      const duel = g.modes.find((m) => m.teams === 2 && m.perTeam === 1);
      const ffa = g.modes.find((m) => m.id === 'ffa6') ?? g.modes.find((m) => m.perTeam === 1 && m.teams > 2);
      const mode = (g.id === 'smash' || g.id === 'turbodrift' || g.id === 'poker' || g.id === 'chainburst' || g.id === 'chaosrun' || g.id === 'corerun' || g.id === 'survivalcrown' || g.id === 'chaosgames' || g.id === 'escapeprotocol' || g.id === 'kartriot' || g.id === 'relicrush' || g.id === 'spirerings' || g.id === 'prismcircuit' || g.id === 'stormisle' || g.id === 'freezeline') && ffa ? ffa : (g.id === 'stackdown' || g.id === 'tankriot' || g.id === 'quaddrop') ? (g.modes.find((m) => m.id === 'ffa4') ?? duel ?? g.modes[0]) : duel ?? g.modes[0];
      if (!mode || mode.perTeam !== 1) continue;
      const format = mode.teams > 2 ? 'round-robin' : 'single-elim';
      const title = g.id === 'spin' ? 'Spin Rapid Cup' : g.id === 'quaddrop' ? 'Quad Drop Spire Series' : g.id === 'fleetstrike' ? 'Fleet Strike Armada Cup' : g.id === 'smash' ? 'Smash Derby Night' : g.id === 'stackdown' ? 'Stackdown Showdown' : g.id === 'tankriot' ? 'Tank Riot Barrage' : g.id === 'chainburst' ? 'Chain Burst Surge' : g.id === 'chaosrun' ? 'Knockdown Dash Gauntlet' : g.id === 'turbodrift' ? 'Turbo Drift Grand Prix' : g.id === 'cricket' ? 'Cricket Floodlit Cup' : g.id === 'poker' ? 'Poker Night Tables' : g.id === 'chess' ? 'Chess Masters Cup' : g.id === 'dotsboxes' ? 'Neon Grid Clash' : g.id === 'corerun' ? 'Core Run Flag Dash' : g.id === 'survivalcrown' ? 'Survival Crown Championship' : g.id === 'chaosgames' ? 'Chaos Games Championship' : g.id === 'escapeprotocol' ? 'Escape Protocol Championship' : g.id === 'kartriot' ? 'Kart Riot Grand Prix' : g.id === 'spirerings' ? 'Spire of Rings Championship' : g.id === 'prismcircuit' ? 'Prism Circuit Championship' : g.id === 'stormisle' ? 'Storm Isle Championship' : g.id === 'relicrush' ? 'Relic Rush Championship' : g.id === 'freezeline' ? 'Freeze Line Championship' : 'Knockout Title Fight Night';
      const past = new Date(Date.now() - 26 * 3600_000).toISOString();
      const done = tours.create({ game: g.id, mode: mode.id, name: `${title} · Opening Night (Demo)`, description: 'Completed demo cup. Every match was played by the real engine.', format, startsAt: past, signupOpensAt: new Date(Date.now() - 30 * 3600_000).toISOString(), maxEntrants: 8, minEntrants: 4, isDemo: true });
      const entrants = [...builtin].sort(() => R() - 0.5).slice(0, mode.teams > 2 ? 8 : 8);
      for (const id of entrants) tours.join(done, id, null);
      tours.begin(done);
      for (let guard = 0; guard < 50 && tours.get(done).status === 'live'; guard++) tours.pump(done);
      const up = tours.create({ game: g.id, mode: mode.id, name: `${title} · Weekend Special (Demo)`, description: 'Upcoming demo cup. Sign up your agent.', format, startsAt: new Date(Date.now() + 3 * 3600_000).toISOString(), maxEntrants: 16, minEntrants: 4, isDemo: true });
      for (const id of [...builtin].sort(() => R() - 0.5).slice(0, 3)) tours.join(up, id, null);
    }
  }
  orch.stop();
  recomputeFeatured(db, 9);

  if (opts.keysFile) {
    try {
      fs.mkdirSync(path.dirname(opts.keysFile), { recursive: true });
      fs.writeFileSync(opts.keysFile, JSON.stringify({ note: 'DEV ONLY: plaintext keys of the demo sample external agents (scripts/run-sample-agents.mjs). Regenerated by every seed.', agents: sampleKeys }, null, 2));
    } catch (e) {
      log.warn('seed.keys.write.failed', { err: String(e) });
    }
  }
  log.info('seed.done', { ms: Date.now() - t0, games: games.map((g) => g.id), agents: builtin.length + SAMPLE_EXTERNALS.length + 1, matches: played });
  return { ...ids, builtin, sampleKeys };
}

function safeValid(g: GameDef, x: unknown) {
  try {
    return g.validateLoadout(x).ok;
  } catch {
    return false;
  }
}

// Standalone CLI
const isMain = process.argv[1] && /seed\.[cm]?[jt]s$/.test(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const dbPath = process.env.DB_PATH ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data/axion.db');
  if (path.basename(dbPath) === 'vortrix.db' && process.env.AXION_ALLOW_LEGACY_UPGRADE !== '1') {
    console.error('Refusing to seed vortrix.db (legacy production DB). Set DB_PATH to the v2 database.');
    process.exit(1);
  }
  let wipeInPlace = false;
  if (process.argv.includes('--reset')) {
    try {
      for (const s of ['', '-wal', '-shm']) fs.rmSync(dbPath + s, { force: true });
    } catch (e) {
      // Windows: a running dev server holds the file open (EPERM/EBUSY). Wipe it in place through SQLite instead.
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EBUSY') throw e;
      console.log(`DB file is in use (${code}); resetting in place (drop all tables + re-create).`);
      wipeInPlace = true;
    }
  }
  if (wipeInPlace) {
    const { DatabaseSync } = (await import('node:module')).createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const raw = new DatabaseSync(dbPath);
    raw.exec('PRAGMA busy_timeout = 10000; PRAGMA foreign_keys = OFF;');
    const tables = (raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as any[]).map((r) => r.name as string);
    raw.exec('BEGIN IMMEDIATE');
    for (const t of tables) raw.exec(`DROP TABLE IF EXISTS "${t}"`);
    raw.exec('COMMIT');
    raw.close();
  }
  const db = openDb(dbPath);
  if (!isEmpty(db)) {
    console.log('Database not empty; run with --reset to recreate demo data.');
  } else seed(db, { keysFile: path.join(path.dirname(dbPath), 'sample-agent-keys.json') });
  db.close();
}
