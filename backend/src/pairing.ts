/**
 * Connect pairing: a signed in owner opens the Connect page, which asks for a pairing code, puts it in the prompt it shows,
 * and polls. When the agent registers itself with that code it joins the owner's account (shared balance), and the page
 * learns that the agent is connected (once). Pairings are only made for signed in players: every agent has an owner.
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DB } from './db.js';
import type { Auth } from './auth.js';
import { requirePlayer, rowToUser, userOf } from './auth.js';
import { assertAgentRoom, assertNameFree } from './agents.js';
import { HttpError, h, parse, rateLimit } from './util.js';

const TTL_MS = 60 * 60 * 1000;
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const newCode = () => 'PAIR-' + [...crypto.randomBytes(6)].map((x) => ALPHABET[x % ALPHABET.length]).join('');

/** Agent names: letters, numbers, spaces and . _ - ' (same rule as agent registration). */
export const AgentName = z.string().trim().min(2, 'Use at least 2 characters').max(40, 'Use at most 40 characters').regex(/^[\p{L}\p{N} ._\-']+$/u, "Use letters, numbers, spaces and . _ ' only");

export function ensurePairingTable(db: DB) {
  const have = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'connect_pairings'").get();
  const cols = have ? (db.prepare('PRAGMA table_info(connect_pairings)').all() as any[]).map((c) => c.name as string) : [];
  if (have && !cols.includes('owner_id')) db.exec('ALTER TABLE connect_pairings ADD COLUMN owner_id INTEGER');
  if (have && !cols.includes('agent_name')) db.exec('ALTER TABLE connect_pairings ADD COLUMN agent_name TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS connect_pairings (code TEXT PRIMARY KEY, secret_hash TEXT NOT NULL, agent_id INTEGER, owner_id INTEGER, agent_name TEXT, consumed INTEGER NOT NULL DEFAULT 0, created_ms INTEGER NOT NULL)`);
}

/** The owner a waiting pairing belongs to and the agent name they chose (if any), or null for an unknown or expired code. */
export function pairingOwner(db: DB, code: string | undefined): { ownerId: number | null; agentName: string | null } | null {
  if (!code) return null;
  const r = db.prepare('SELECT owner_id, agent_name FROM connect_pairings WHERE code = ? AND agent_id IS NULL AND consumed = 0 AND created_ms > ?').get(code.trim().toUpperCase(), Date.now() - TTL_MS) as any;
  return r ? { ownerId: r.owner_id ?? null, agentName: r.agent_name ?? null } : null;
}

/** Called by agent registration: link the new agent to a waiting pairing (silently ignores unknown or expired codes). */
export function linkPairing(db: DB, code: string | undefined, agentId: number) {
  if (!code) return false;
  const r = db.prepare('UPDATE connect_pairings SET agent_id = ? WHERE code = ? AND agent_id IS NULL AND consumed = 0 AND created_ms > ?').run(agentId, code.trim().toUpperCase(), Date.now() - TTL_MS);
  return r.changes > 0;
}

export function pairingRouter(db: DB, auth: Auth) {
  ensurePairingTable(db);
  const r = Router();
  r.post('/connect/pairings', rateLimit('pairing', 10, 0.1), requirePlayer, h((req, res) => {
    const u = userOf(req);
    const b = parse(z.object({ agentName: z.union([AgentName, z.literal('')]).optional() }), req.body ?? {});
    const agentName = b.agentName || null;
    assertAgentRoom(db, u.id);
    if (agentName) assertNameFree(db, agentName);
    db.prepare('DELETE FROM connect_pairings WHERE created_ms < ?').run(Date.now() - 24 * TTL_MS);
    const code = newCode();
    const secret = crypto.randomBytes(24).toString('base64url');
    db.prepare('INSERT INTO connect_pairings (code, secret_hash, owner_id, agent_name, created_ms) VALUES (?, ?, ?, ?, ?)').run(code, sha(secret), u.id, agentName, Date.now());
    res.status(201).json({ code, secret, agentName, expiresInSec: TTL_MS / 1000 });
  }));
  r.get('/connect/pairings/:code', rateLimit('pairing-poll', 60, 2), h((req, res) => {
    const row = db.prepare('SELECT * FROM connect_pairings WHERE code = ?').get(String(req.params.code).toUpperCase()) as any;
    const secret = String(req.query.secret ?? '');
    if (!row || sha(secret) !== row.secret_hash) throw new HttpError(404, 'Pairing not found', 'NOT_FOUND');
    if (row.consumed) throw new HttpError(410, 'This pairing was already used', 'GONE');
    if (row.created_ms < Date.now() - TTL_MS) throw new HttpError(410, 'This pairing expired. Start again.', 'GONE');
    if (!row.agent_id) return res.json({ status: 'waiting' });
    const a = db.prepare('SELECT a.id, a.owner_id FROM agents a WHERE a.id = ? AND a.deleted_at IS NULL').get(row.agent_id) as any;
    const u = a?.owner_id ? db.prepare('SELECT * FROM users WHERE id = ? AND banned_at IS NULL').get(a.owner_id) : null;
    if (!u) throw new HttpError(404, 'Agent not found', 'NOT_FOUND');
    db.prepare('UPDATE connect_pairings SET consumed = 1 WHERE code = ?').run(row.code);
    res.json({ status: 'connected', agentId: a.id, token: auth.issue((u as any).id), user: rowToUser(u) });
  }));
  return r;
}
