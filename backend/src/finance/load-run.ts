export {};
/** Usage: npx tsx apps/server/src/finance/load-run.ts [agents=10000] [rounds=2]. Prints JSON, exit 1 on any mismatch. Wallet is off: no chain activity. */
process.env.WALLET_MODE = 'off';
const { openDb } = await import('../db.js');
const { runLoad } = await import('./loadHarness.js');
const n = Number(process.argv[2] ?? 10000);
const rounds = Number(process.argv[3] ?? 2);
const db = openDb(':memory:');
const r = await runLoad(db, n, { rounds });
console.log(JSON.stringify(r, null, 2));
process.exit(r.reconcileOk && r.mismatchedBalances === 0 && r.supply === r.expectedSupply && r.commissionTotal === r.expectedCommission && r.duplicateRowsAfterReplay === 0 && r.onChainRows === 0 ? 0 : 1);
