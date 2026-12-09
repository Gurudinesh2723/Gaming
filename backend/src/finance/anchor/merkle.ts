/**
 * On chain result anchoring: the hashing rules (version 1). Same construction as idlegames (backend/src/utils/anchorMerkle.js),
 * so the same verifier logic works on both:
 *
 *   leafHash = SHA-256( 0x00 || canonicalJSON(leaf) )
 *   node     = SHA-256( 0x01 || left || right )      an odd node at the end of a level moves up unchanged
 *
 * canonicalJSON = JSON with object keys sorted, after a JSON round trip (undefined dropped). One leaf is one finished match:
 *
 *   { v, id, game, mode, kind, seed, rules, startedAt, endedAt, result, players: [{ slot, team, agent, entryFee, delta }] }
 *
 *   - result = SHA-256 of the canonical JSON of the stored match result
 *   - agent  = HMAC-SHA256(anchor salt, "agent:<id>" or "house:<id>"), first 32 hex: no agent, owner or user id goes on chain
 *   - names and owner names are left out: they can legitimately change, the result cannot
 */
import crypto from 'node:crypto';

export const ANCHOR_VERSION = 1;

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) out[k] = sortKeys((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}
export function canonical(value: unknown): string {
  const plain = value === undefined ? null : JSON.parse(JSON.stringify(value));
  return JSON.stringify(sortKeys(plain));
}
const sha256 = (b: Buffer) => crypto.createHash('sha256').update(b).digest();
export const sha256Hex = (text: string) => sha256(Buffer.from(String(text), 'utf8')).toString('hex');
export const playerTag = (salt: string, who: string) => crypto.createHmac('sha256', salt).update(who).digest('hex').slice(0, 32);

export interface MatchRowForLeaf {
  id: number; game: string; mode: string; kind: string; seed: number; rules_version: string | null; result: string | null; started_at: string | null; ended_at: string | null;
}
export interface ParticipantForLeaf { slot: number; team: number; agent_id: number | null; house_id: string | null; entry_fee: number; credit_delta: number | null }

export function leafOf(m: MatchRowForLeaf, parts: ParticipantForLeaf[], salt: string) {
  let result: unknown = null;
  try { result = m.result ? JSON.parse(m.result) : null; } catch { result = m.result; }
  return {
    v: ANCHOR_VERSION,
    id: String(m.id),
    game: m.game, mode: m.mode, kind: m.kind, seed: m.seed, rules: m.rules_version ?? null,
    startedAt: m.started_at ?? null, endedAt: m.ended_at ?? null,
    result: sha256Hex(canonical(result)),
    players: [...parts].sort((a, b) => a.slot - b.slot).map((p) => ({
      slot: p.slot, team: p.team,
      agent: p.agent_id != null ? playerTag(salt, `agent:${p.agent_id}`) : p.house_id ? playerTag(salt, `house:${p.house_id}`) : null,
      entryFee: p.entry_fee, delta: p.credit_delta ?? null,
    })),
  };
}

export const leafHash = (leaf: unknown) => sha256(Buffer.concat([Buffer.from([0]), Buffer.from(canonical(leaf), 'utf8')]));
export const nodeHash = (l: Buffer, r: Buffer) => sha256(Buffer.concat([Buffer.from([1]), l, r]));

/** levels[0] = leaf hashes, last level = [root]. */
export function buildLevels(leaves: Buffer[]): Buffer[][] {
  if (!leaves.length) throw new Error('no leaves');
  const levels = [leaves];
  while (levels[levels.length - 1].length > 1) {
    const cur = levels[levels.length - 1];
    const next: Buffer[] = [];
    for (let i = 0; i < cur.length; i += 2) next.push(i + 1 < cur.length ? nodeHash(cur[i], cur[i + 1]) : cur[i]);
    levels.push(next);
  }
  return levels;
}
export const rootOf = (leaves: Buffer[]) => buildLevels(leaves).slice(-1)[0][0];

/** Proof for leaf `index`, bottom up. side = where the SIBLING sits; a level without a sibling adds nothing. */
export function proofFor(levels: Buffer[][], index: number): { side: 'L' | 'R'; hash: string }[] {
  const proof: { side: 'L' | 'R'; hash: string }[] = [];
  let i = index;
  for (let l = 0; l < levels.length - 1; l++) {
    const sib = i % 2 === 0 ? i + 1 : i - 1;
    if (sib < levels[l].length) proof.push({ side: i % 2 === 0 ? 'R' : 'L', hash: levels[l][sib].toString('hex') });
    i = Math.floor(i / 2);
  }
  return proof;
}
export function rootFromProof(leafHashHex: string, proof: { side: 'L' | 'R'; hash: string }[]): string {
  let h = Buffer.from(leafHashHex, 'hex');
  for (const s of proof) h = s.side === 'L' ? nodeHash(Buffer.from(s.hash, 'hex'), h) : nodeHash(h, Buffer.from(s.hash, 'hex'));
  return h.toString('hex');
}
export function splitLeaves(hex: string): Buffer[] {
  const b = Buffer.from(hex, 'hex');
  const out: Buffer[] = [];
  for (let o = 0; o + 32 <= b.length; o += 32) out.push(b.subarray(o, o + 32));
  return out;
}

export const memoText = (a: { seq: number; count: number; root: string; prevRoot: string | null }) =>
  `proxplay-anchor v${ANCHOR_VERSION} #${a.seq} n=${a.count} root=${a.root} prev=${a.prevRoot || '0'}`;
export function parseMemo(text: string) {
  const m = /proxplay-anchor v(\d+) #(\d+) n=(\d+) root=([0-9a-f]{64}) prev=([0-9a-f]{64}|0)/.exec(String(text || ''));
  return m ? { version: Number(m[1]), seq: Number(m[2]), count: Number(m[3]), root: m[4], prevRoot: m[5] === '0' ? null : m[5] } : null;
}
