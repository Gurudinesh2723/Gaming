# 10. On-chain visibility, idlegames style

ProxPlay now shows money events on Solana the same way idlegames does.

| Event | idlegames | ProxPlay | Switch (Admin, Wallet, "On-chain visibility") |
|---|---|---|---|
| Bet (entry fee) | Round trip Treasury → player deposit wallet → Treasury, one transaction | Round trip Treasury → agent wallet → Treasury, one transaction | `roundTripProofs`, on by default |
| Win (prize) | Round trip, same transaction shape | Round trip, same transaction shape | `roundTripProofs` |
| Commission | Real transfer Treasury → admin wallet per round | Real transfer Treasury → admin wallet per match (unchanged: already worked this way) | always on |
| Result fingerprint | Merkle root of finished rounds every 10 minutes | Merkle root of finished matches every 10 minutes | `resultAnchoring`, off by default |

## Round trips (bets and wins)

Code: `src/finance/memo/outbox.ts` (`buildUnit`) and `buildRoundTrip` in `src/wallet/solana.ts` and `src/wallet/sim.ts`.

- One transaction: the treasury pays the amount to the agent wallet, and the agent wallet sends it straight back. The treasury pays the gas.
- If the agent token account doesn't exist, the transaction opens it and closes it again, so the rent goes back to the treasury. An account that already exists is left open, because it may hold an unswept deposit.
- The transaction carries the same `ME_STATELESS:...` memo as before, so existing reconciliation still works.
- Every balance ends unchanged, so the deposit scanner never credits a round trip. This is covered by `finance-roundtrip.test.ts`.
- The treasury must hold at least the amount in IDLE. If it doesn't, the event waits and nothing is signed. It is retried after the backoff.
- Round trips are never batched, because each one needs its own agent signature. `ONCHAIN_PROOF_BATCH_SIZE` only applies when round trips are switched off.
- Off: the previous memo/program proof is used.

## Result fingerprint

Code: `src/finance/anchor/merkle.ts` and `src/finance/anchor/anchor.ts`. Tables: `result_anchor_batches` and `result_anchor_matches`.

- Every `ANCHOR_INTERVAL_MS` (10 minutes by default), the treasury sends one memo transaction:
  `proxplay-anchor v1 #<seq> n=<matches> root=<hex> prev=<previous root | 0>`
- Each leaf is one match that is done and finalized:
  - its game, mode, seed and rules;
  - a hash of the result;
  - for each player, a salted tag plus the entry fee and the credit change.
  - No names or ids go on-chain.
- The hashing rules are the same as idlegames `anchorMerkle.js`.
- Batches are chained and sent strictly in order. The signed bytes are stored before broadcast, so a lost broadcast resends the same bytes.
- Anyone can check a match at `GET /api/anchor/matches/:id`. The response gives the leaf, the proof, the root and the transaction. `unchanged: false` means the stored match was edited after it was anchored.
- Admin: `GET /api/admin/anchor/status` shows the state, and `POST /api/admin/anchor/retry` retries a batch that failed.
- Matches that ended before the first time the switch was turned on are not anchored.

## Difference that remains

idlegames records fingerprints through its own locked program, `idlemine_games`, which accepts one fixed signer.

ProxPlay uses the Memo program, signed by the treasury. Matching idlegames fully would need a new program with ProxPlay's anchor wallet hard-coded, deployed and then locked. That needs a deploy key and SOL, which this change doesn't have.
