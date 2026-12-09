/** idlegames style result anchoring: one Merkle root of finished matches per interval, provable per match, strictly chained. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from '../testkit.js';
import { getChain } from '../wallet/chain.js';
import { SimChain, simControl } from '../wallet/sim.js';
import { setPolicy } from '../wallet/policy.js';
import { anchorClock, matchProof, runAnchorCycle } from './anchor/anchor.js';
import { leafHash, parseMemo, rootFromProof } from './anchor/merkle.js';

let t: TestApp;
const db = () => t.ctx.db;
const chain = () => getChain(db()) as SimChain;
const saved = { lag: process.env.ANCHOR_LAG_MS };

function finishedMatch(result: unknown = { winnerTeam: 0 }) {
  const id = Number(db().prepare("INSERT INTO matches (game, mode, kind, seed, status, result, finalized, started_at, ended_at) VALUES ('arena', '1v1', 'ranked', 7, 'done', ?, 1, ?, ?)")
    .run(JSON.stringify(result), new Date(Date.now() + anchorClock.skewMs - 5000).toISOString(), new Date(Date.now() + anchorClock.skewMs).toISOString()).lastInsertRowid);
  db().prepare("INSERT INTO match_participants (match_id, slot, team, agent_id, house_id, kind, name, owner_name, entry_fee, credit_delta) VALUES (?, 0, 0, NULL, 'house-1', 'house', 'House A', 'House', 10, 8), (?, 1, 1, NULL, 'house-2', 'house', 'House B', 'House', 10, -10)").run(id, id);
  return id;
}

beforeAll(async () => {
  process.env.ANCHOR_LAG_MS = '0';
  t = await startTestApp();
});
afterAll(() => {
  if (saved.lag === undefined) delete process.env.ANCHOR_LAG_MS; else process.env.ANCHOR_LAG_MS = saved.lag;
  anchorClock.skewMs = 0;
  simControl.dropBroadcasts = false;
  t.close();
});

describe('result anchoring (idlegames style)', () => {
  it('is off until the admin switches it on', async () => {
    expect((await runAnchorCycle(db(), chain())).status).toBe('off');
  });

  let first: { seq: number; root: string; ids: number[] };
  it('anchors the finished matches in one Memo transaction with the Merkle root', async () => {
    setPolicy(db(), { resultAnchoring: true });
    expect((await runAnchorCycle(db(), chain())).status).toBe('nothing to anchor'); // fixes the start point: no backfill
    const ids = [finishedMatch(), finishedMatch({ winnerTeam: 1 }), finishedMatch({ draw: true })];
    const r = await runAnchorCycle(db(), chain());
    expect(r.status).toBe('confirmed');
    const p = matchProof(db(), ids[1]);
    if (!p.anchored) throw new Error('not anchored');
    const tx = (await chain().getFinalizedTransaction(p.signature!))!;
    const onChain = parseMemo(tx.memos![0])!;
    expect(onChain).toMatchObject({ version: 1, seq: r.seq, count: 3, root: p.root, prevRoot: null });
    first = { seq: r.seq!, root: p.root, ids };
  });

  it('proves each match against the root, and shows when a stored match was edited afterwards', () => {
    for (const id of first.ids) {
      const p = matchProof(db(), id);
      if (!p.anchored) throw new Error('not anchored');
      expect(leafHash(p.leaf).toString('hex')).toBe(p.leafHash);
      expect(rootFromProof(p.leafHash, p.proof)).toBe(first.root);
      expect(p.unchanged).toBe(true);
      expect(JSON.stringify(p.leaf)).not.toMatch(/House A|house-1/); // only salted tags, never names or ids
    }
    db().prepare("UPDATE matches SET result = '{\"winnerTeam\":1}' WHERE id = ?").run(first.ids[0]);
    expect((matchProof(db(), first.ids[0]) as any).unchanged).toBe(false);
  });

  it('waits for the interval, then chains the next batch to the previous root', async () => {
    finishedMatch();
    expect((await runAnchorCycle(db(), chain())).status).toBe('waiting');
    anchorClock.skewMs = 11 * 60_000;
    const id = finishedMatch();
    const r = await runAnchorCycle(db(), chain());
    expect(r.status).toBe('confirmed');
    const p = matchProof(db(), id) as any;
    expect(p.seq).toBe(first.seq + 1);
    expect(p.prevRoot).toBe(first.root);
    expect(parseMemo(p.memo)!.count).toBe(2);
  });

  it('re-sends the same bytes after a lost broadcast instead of signing twice', async () => {
    anchorClock.skewMs = 22 * 60_000;
    const id = finishedMatch();
    simControl.dropBroadcasts = true;
    const r = await runAnchorCycle(db(), chain());
    expect(r.status).toBe('sent');
    const sig = (matchProof(db(), id) as any).signature;
    simControl.dropBroadcasts = false;
    expect((await runAnchorCycle(db(), chain())).status).toBe('confirmed');
    expect((matchProof(db(), id) as any).signature).toBe(sig);
  });

  it('serves the proof publicly', async () => {
    const res = await t.call('GET', `/api/anchor/matches/${first.ids[1]}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ anchored: true, root: first.root });
    expect((await t.call('GET', '/api/anchor/matches/999999')).body).toMatchObject({ anchored: false });
    expect((await t.call('GET', '/api/anchor/status')).body).toMatchObject({ enabled: true, confirmedBatches: 3 });
  });
});
