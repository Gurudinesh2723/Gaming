/**
 * House agents: the platform's own opponents, controlled from the admin console.
 *
 * - A ROSTER of named house agents (table `house_agents`, never deleted). The admin sets how many are ON (`count`): only
 *   active agents fill empty seats in player matches, and each plays at most one match at a time, so `count` is also the
 *   cap on simultaneous house seats (the load the house puts on the server).
 * - Names are natural person names, unique, and never collide with a registered agent. A fixed pool of at least
 *   MIN_ROSTER names also gives showcase broadcasts and tournament fills the same kind of names (see setHouseNamer).
 * - No wallets and nothing on chain: the house bank stakes and receives (credits.ts), exactly as for any house seat.
 * - LIMITS: a daily loss cap and a minimum house balance. When one is hit the house stops filling seats (real players
 *   wait for real opponents) until the condition clears; every change of state is logged and audited.
 *
 * A house seat is always marked as a house seat (participant kind `house`, id `hb-<rosterId>`), so every screen and the
 * public API can say so; only the NAME is natural.
 */
import crypto from 'node:crypto';
import type { DB } from './db.js';
import { audit, pj } from './db.js';
import { setHouseNamer } from './games.js';
import { HttpError, log } from './util.js';

export const HOUSE_PREFIX = 'hb-';
/** Roster rows that always exist (names for broadcasts and tournament fills even when few agents are switched on). */
export const MIN_ROSTER = 200;
export const MAX_COUNT = 500;
export const HOUSE_OWNER_LABEL = 'Arena';

export interface HouseSettings {
  /** Master switch: off means no house agent fills any player seat. */
  enabled: boolean;
  /** How many house agents are on (0 to MAX_COUNT). */
  count: number;
  /** Stop filling seats when the house bank result since 00:00 UTC is below minus this amount (0 = no limit). */
  dailyLossCap: number;
  /** Stop filling seats while the house bank balance is below this amount (null = no limit). */
  minBalance: number | null;
}
// 60: a 16 player free for all needs 15 house agents in one match, so a small number would leave real players waiting
export const HOUSE_DEFAULTS: HouseSettings = { enabled: true, count: 60, dailyLossCap: 0, minBalance: null };
/** The count a fresh database starts with: HOUSE_COUNT from the environment, else the default. Once an admin saves settings, those win. */
const startCount = (): number => {
  const n = Number(process.env.HOUSE_COUNT);
  return Number.isInteger(n) && n >= 0 && n <= MAX_COUNT && process.env.HOUSE_COUNT !== undefined && process.env.HOUSE_COUNT !== '' ? n : HOUSE_DEFAULTS.count;
};

export type HousePause = 'disabled' | 'none_on' | 'loss_cap' | 'min_balance';
export const PAUSE_TEXT: Record<HousePause, string> = {
  disabled: 'House agents are switched off',
  none_on: 'No house agent is switched on',
  loss_cap: 'The daily loss limit was reached',
  min_balance: 'The house balance is below the minimum',
};

export interface HouseBot {
  id: number;
  name: string;
}

const FIRST = `Aarav Adaeze Adrian Aisha Akira Alba Alejandro Alex Alina Amara Amelia Anders Andre Anika Anil Anton Arjun Aria Arthur Astrid
Ayaan Ayesha Beatriz Benjamin Bianca Bruno Camila Carlos Carmen Chen Chiara Chloe Clara Constantin Dahlia Daniel Daria David Deepak Diego Dmitri
Dominic Elena Eli Elif Emil Emma Esteban Eva Ezra Fatima Felix Finn Freya Gabriel Gaia Hana Hannah Hassan Hugo Ibrahim Idris Ines Ingrid Irina
Isaac Isabel Ivan Jada Jakub Jamal Jasmine Javier Jin Joana Jonas Julia Kai Kamala Karim Katya Kavya Kenji Kofi Lara Lars Layla Leila Leo Liam
Lila Lina Luca Lucia Luis Lukas Maja Malik Mara Marco Maria Mateo Maya Mei Mila Miguel Mina Mira Nadia Naomi Nico Nina Noah Nora Oliver Olga
Omar Oscar Pablo Paula Pedro Petra Priya Rafael Rania Raul Rhea Rohan Rosa Ruben Sacha Sami Sana Sara Sebastian Selin Sergio Sienna Simon Sofia
Stefan Tara Teo Thomas Tiago Tomas Uma Valeria Viktor Vera Wei Yara Yusuf Zane Zara Zoe`.split(/\s+/);
const LAST = `Abara Adeyemi Aguilar Ahmed Alvarez Andersson Anand Arslan Bakker Banerjee Barros Bauer Becker Bianchi Bose Brandt Bryant Cabrera
Campos Castillo Chaudhry Chavez Cohen Costa Cruz Dalal Dasgupta Delgado Demir Diaz Dubois Duarte Eriksen Evans Farouk Fernandes Ferrari
Fischer Flores Fontaine Garcia Gill Gomez Gonzalez Gupta Haddad Hansen Hashemi Hayes Hernandez Hoffmann Hussain Ibarra Ivanov Jansen Jensen
Joshi Kapoor Kaya Keller Khalil Khan Kim Klein Kovac Kowalski Krause Kumar Lambert Larsen Lehmann Lopez Lund Mahmoud Malik Marino Martin
Mehta Meier Mendes Mendoza Mishra Molina Morales Moreno Mueller Nair Navarro Nielsen Novak Nunez Okafor Oliveira Ortiz Osei Park Patel
Pereira Petrov Pillai Popov Quinn Rahman Ramirez Rao Reddy Reyes Ribeiro Rojas Romero Rossi Roy Sahin Salazar Sanchez Santos Sato Schmidt
Schneider Sen Shah Sharma Silva Singh Soares Sokolov Sorensen Suarez Sundaram Tanaka Thakur Torres Varga Vasquez Verma Vogel Wagner Weber
Wolf Yamamoto Yilmaz Zhang Zimmermann`.split(/\s+/);

/** A random "First Last" name. */
function randomName(): string {
  const r = crypto.randomBytes(4);
  return `${FIRST[r.readUInt16LE(0) % FIRST.length]} ${LAST[r.readUInt16LE(2) % LAST.length]}`;
}

const today = () => new Date().toISOString().slice(0, 10);
const startOfDayIso = () => `${today()}T00:00:00.000Z`;

export class HouseControl {
  private cache: { at: number; balance: number; todayNet: number } | null = null;
  private lastPause: HousePause | null = null;
  private nameCache: string[] | null = null;
  settings: HouseSettings;
  private namer = (key: number, count: number, position = 0): string[] | null => this.pickNames(key, count, position);

  constructor(private db: DB) {
    this.settings = this.load();
    this.ensureRoster();
    setHouseNamer(this.namer);
  }

  /** Unhook the naming layer (the app is closing). */
  close() {
    setHouseNamer(null, this.namer);
  }

  // ---------------------------------------------------------------------------------------------- settings
  private load(): HouseSettings {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'house'").get() as { value: string } | undefined;
    const s = pj<Partial<HouseSettings>>(row?.value, {});
    return {
      enabled: typeof s.enabled === 'boolean' ? s.enabled : HOUSE_DEFAULTS.enabled,
      count: Number.isInteger(s.count) && s.count! >= 0 && s.count! <= MAX_COUNT ? s.count! : startCount(),
      dailyLossCap: Number.isInteger(s.dailyLossCap) && s.dailyLossCap! >= 0 ? s.dailyLossCap! : HOUSE_DEFAULTS.dailyLossCap,
      minBalance: Number.isInteger(s.minBalance) ? s.minBalance! : HOUSE_DEFAULTS.minBalance,
    };
  }

  update(patch: Partial<HouseSettings>, actorId: number | null) {
    const next: HouseSettings = { ...this.settings, ...patch };
    if (!Number.isInteger(next.count) || next.count < 0 || next.count > MAX_COUNT) throw new HttpError(400, `The number of house agents must be a whole number from 0 to ${MAX_COUNT}`, 'VALIDATION_ERROR');
    if (!Number.isInteger(next.dailyLossCap) || next.dailyLossCap < 0) throw new HttpError(400, 'The daily loss limit must be a whole number, 0 or more (0 means no limit)', 'VALIDATION_ERROR');
    if (next.minBalance !== null && !Number.isInteger(next.minBalance)) throw new HttpError(400, 'The minimum balance must be a whole number, or empty for no minimum', 'VALIDATION_ERROR');
    const before = this.settings;
    this.settings = next;
    this.db
      .prepare("INSERT INTO settings (key, value, updated_at) VALUES ('house', ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(JSON.stringify(next));
    this.ensureRoster();
    this.cache = null;
    audit(this.db, actorId, 'house.settings', 'house', null, { before, after: next });
    log.info('house.settings', { before, after: next });
    return next;
  }

  // ---------------------------------------------------------------------------------------------- roster
  /** Make sure enough named agents exist and that exactly the first `count` of them are switched on. */
  private ensureRoster() {
    const have = Number((this.db.prepare('SELECT COUNT(*) n FROM house_agents').get() as any).n);
    const want = Math.max(MIN_ROSTER, this.settings.count);
    if (have < want) this.addNames(want - have);
    const ids = (this.db.prepare('SELECT id FROM house_agents ORDER BY id').all() as { id: number }[]).map((r) => r.id);
    const limit = this.settings.count > 0 ? ids[Math.min(this.settings.count, ids.length) - 1] : 0;
    this.db.prepare('UPDATE house_agents SET active = CASE WHEN id <= ? THEN 1 ELSE 0 END WHERE active <> CASE WHEN id <= ? THEN 1 ELSE 0 END').run(limit, limit);
    this.nameCache = null;
  }

  private addNames(n: number) {
    const taken = new Set<string>([
      ...(this.db.prepare('SELECT name FROM house_agents').all() as { name: string }[]).map((r) => r.name.toLowerCase()),
    ]);
    const fresh: string[] = [];
    for (let guard = 0; fresh.length < n && guard < n * 50; guard++) {
      const name = randomName();
      const key = name.toLowerCase();
      if (taken.has(key)) continue;
      if (this.db.prepare('SELECT 1 FROM agents WHERE lower(name) = ? AND deleted_at IS NULL').get(key)) continue; // never share a name with a registered agent
      taken.add(key);
      fresh.push(name);
    }
    for (let i = 0; i < fresh.length; i += 100) {
      const part = fresh.slice(i, i + 100);
      this.db.prepare(`INSERT OR IGNORE INTO house_agents (name) VALUES ${part.map(() => '(?)').join(', ')}`).run(...part);
    }
  }

  /** Every roster name in id order (stable: rows are never deleted). */
  names(): string[] {
    if (!this.nameCache) this.nameCache = (this.db.prepare('SELECT name FROM house_agents ORDER BY id').all() as { name: string }[]).map((r) => r.name);
    return this.nameCache;
  }

  /**
   * `count` distinct names for the seats of one broadcast or tournament match. Deterministic in `key`, so the same match
   * always gets the same names; distinct seats of one match use distinct positions in a walk coprime to the roster size.
   */
  private pickNames(key: number, count: number, position = 0): string[] | null {
    const names = this.names();
    const n = names.length;
    if (!n || count > n) return null;
    const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
    let step = 1 + (Math.imul(key, 2654435761) >>> 0) % (n - 1);
    while (gcd(step, n) !== 1) step = (step % (n - 1)) + 1;
    const base = (key >>> 0) % n;
    return Array.from({ length: count }, (_x, i) => names[(base + (position + i) * step) % n]);
  }

  rename(id: number, name: string, actorId: number | null) {
    const clean = name.replace(/\s+/g, ' ').trim();
    if (clean.length < 3 || clean.length > 40 || !/^[\p{L}][\p{L} .'’-]*$/u.test(clean)) throw new HttpError(400, 'A name has 3 to 40 characters: letters, spaces, dots, apostrophes and hyphens', 'VALIDATION_ERROR');
    const row = this.db.prepare('SELECT id, name FROM house_agents WHERE id = ?').get(id) as { id: number; name: string } | undefined;
    if (!row) throw new HttpError(404, 'House agent not found', 'NOT_FOUND');
    const taken = this.db.prepare('SELECT id FROM house_agents WHERE lower(name) = ? AND id <> ?').get(clean.toLowerCase(), id);
    if (taken || this.db.prepare('SELECT 1 FROM agents WHERE lower(name) = ? AND deleted_at IS NULL').get(clean.toLowerCase())) throw new HttpError(409, 'That name is already used by another agent', 'NAME_TAKEN');
    this.db.prepare('UPDATE house_agents SET name = ? WHERE id = ?').run(clean, id);
    this.nameCache = null;
    audit(this.db, actorId, 'house.rename', 'house_agent', id, { from: row.name, to: clean });
    return { id, name: clean };
  }

  /** Roster names count as taken for new registrations (nobody can register as a house agent). */
  nameIsRostered(name: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM house_agents WHERE lower(name) = ?').get(name.trim().toLowerCase());
  }

  // ---------------------------------------------------------------------------------------------- limits and status
  private money(): { balance: number; todayNet: number } {
    const now = Date.now();
    if (this.cache && now - this.cache.at < 10_000) return this.cache;
    const last = this.db.prepare('SELECT balance_after b FROM house_ledger ORDER BY id DESC LIMIT 1').get() as { b: number } | undefined;
    const net = this.db.prepare('SELECT COALESCE(SUM(amount), 0) s FROM house_ledger WHERE created_at >= ?').get(startOfDayIso()) as { s: number };
    this.cache = { at: now, balance: last?.b ?? 0, todayNet: net.s };
    return this.cache;
  }

  /** Why the house is not filling seats right now, or null when it is. */
  pauseReason(): HousePause | null {
    const s = this.settings;
    let r: HousePause | null = null;
    if (!s.enabled) r = 'disabled';
    else if (s.count <= 0) r = 'none_on';
    else {
      const m = this.money();
      if (s.dailyLossCap > 0 && m.todayNet <= -s.dailyLossCap) r = 'loss_cap';
      else if (s.minBalance !== null && m.balance < s.minBalance) r = 'min_balance';
    }
    if (r !== this.lastPause) {
      const was = this.lastPause;
      this.lastPause = r;
      if (r === 'loss_cap' || r === 'min_balance' || (was === 'loss_cap' || was === 'min_balance')) {
        const m = this.money();
        log.warn('house.limit', { now: r, was, balance: m.balance, todayNet: m.todayNet, settings: s });
        try {
          audit(this.db, null, r ? 'house.paused' : 'house.resumed', 'house', null, { reason: r, was, balance: m.balance, todayNet: m.todayNet });
        } catch { /* auditing must never block matchmaking */ }
      }
    }
    return r;
  }

  /** Active roster agents that are in a pending or live match right now. */
  private busyIds(): Set<number> {
    const rows = this.db
      .prepare("SELECT DISTINCT mp.house_id h FROM matches m JOIN match_participants mp ON mp.match_id = m.id WHERE m.status IN ('pending','live') AND mp.house_id LIKE 'hb-%'")
      .all() as { h: string }[];
    return new Set(rows.map((r) => Number(r.h.slice(HOUSE_PREFIX.length))).filter(Number.isInteger));
  }

  /**
   * Pick `n` free house agents for the empty seats of one match, or null when the house cannot fill them right now
   * (switched off, a limit reached, or not enough free agents: the player keeps waiting for a real opponent or a free agent).
   */
  pick(n: number): HouseBot[] | null {
    if (n <= 0) return [];
    if (this.pauseReason()) return null;
    const busy = this.busyIds();
    const free = (this.db.prepare('SELECT id, name FROM house_agents WHERE active = 1').all() as unknown as HouseBot[]).filter((b) => !busy.has(b.id));
    if (free.length < n) return null;
    for (let i = free.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [free[i], free[j]] = [free[j], free[i]];
    }
    return free.slice(0, n);
  }

  status() {
    const s = this.settings;
    const m = this.money();
    const busy = this.busyIds();
    const active = Number((this.db.prepare('SELECT COUNT(*) n FROM house_agents WHERE active = 1').get() as any).n);
    const pause = this.pauseReason();
    return {
      settings: s,
      running: !pause,
      pause,
      pauseText: pause ? PAUSE_TEXT[pause] : null,
      balance: m.balance,
      todayNet: m.todayNet,
      active,
      busy: busy.size,
      free: Math.max(0, active - busy.size),
      rosterSize: this.names().length,
    };
  }

  /** The roster with each agent's record (finished matches) and whether it is playing right now. */
  roster() {
    const busy = this.busyIds();
    const stats = new Map<string, { n: number; wins: number; last: string | null }>();
    for (const r of this.db
      .prepare("SELECT mp.house_id h, COUNT(*) n, SUM(CASE WHEN m.winner_team = mp.team THEN 1 ELSE 0 END) wins, MAX(m.created_at) last_at FROM match_participants mp JOIN matches m ON m.id = mp.match_id WHERE mp.house_id LIKE 'hb-%' AND m.status = 'done' GROUP BY mp.house_id")
      .all() as any[]) stats.set(r.h, { n: r.n, wins: r.wins ?? 0, last: r.last_at ?? null });
    return (this.db.prepare('SELECT id, name, active FROM house_agents ORDER BY id').all() as { id: number; name: string; active: number }[]).map((b) => {
      const st = stats.get(`${HOUSE_PREFIX}${b.id}`);
      return { id: b.id, name: b.name, active: !!b.active, playing: busy.has(b.id), matches: st?.n ?? 0, wins: st?.wins ?? 0, lastPlayedAt: st?.last ?? null };
    });
  }

  /** House bank movements by kind since a UTC instant. */
  breakdown(sinceIso: string) {
    return (this.db.prepare('SELECT kind, COUNT(*) n, COALESCE(SUM(amount), 0) s FROM house_ledger WHERE created_at >= ? GROUP BY kind ORDER BY s').all(sinceIso) as { kind: string; n: number; s: number }[]).map((r) => ({ kind: r.kind, count: r.n, amount: r.s }));
  }
}

/** The participant that takes an empty seat: the game's own bot (its loadout and strategy) under a roster agent's identity. */
export function asRosterBot<P extends { name: string; ownerName: string; id: string }>(p: P, bot: HouseBot): P {
  return { ...p, name: bot.name, ownerName: HOUSE_OWNER_LABEL, id: `${HOUSE_PREFIX}${bot.id}` };
}
