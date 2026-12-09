/** Dashboard "On-chain" tab: Solana deposits and withdrawals with Explorer links, filters, totals and CSV export. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { errMsg, fmtInt, isNotReady } from '../../lib/arena';
import { Button, ErrorState, Skeleton } from '../../components/ui';
import { Card, SecTitle } from '../../components/dash/DashShell';
import { SignedAmount, SolanaLink, SolanaLogo } from '../../components/dash/txkit';
import { AgentMonogram } from './Deck';
import { Chip, CsvButton, StatusTabs, bucketCounts, statusBucket, BUCKET_COLOR, type StatusBucket, FilterPills, MiniStat, downloadCsv, fmtDateTime } from './txData';

interface ChainTx {
  id: string; kind: string; direction: 'in' | 'out'; asset: string; amount: number; acAmount: number | null; usdValue: number | null; status: string;
  signature: string | null; address: string | null; agentId: string | null; agentName: string | null; createdAt: string | null; confirmedAt: string | null;
}
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const norm = (r: any): ChainTx => {
  const kind = String(r?.kind ?? 'deposit');
  return {
    id: String(r?.id ?? r?.signature ?? Math.random()), kind, direction: r?.direction === 'out' || kind === 'withdrawal' ? 'out' : 'in', asset: String(r?.asset ?? 'SOL'),
    amount: n(r?.amount), acAmount: r?.acAmount != null ? n(r.acAmount) : null, usdValue: r?.usdValue != null ? n(r.usdValue) : null, status: String(r?.status ?? 'confirmed').toLowerCase(),
    signature: r?.signature ?? null, address: r?.address ?? null, agentId: r?.agentId != null ? String(r.agentId) : null, agentName: r?.agentName ?? null, createdAt: r?.createdAt ?? null, confirmedAt: r?.confirmedAt ?? null,
  };
};
const statusColor = (s: string) => BUCKET_COLOR[statusBucket(s)];
const fmtAmt = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: v < 1 ? 6 : 4 });
const kindText = (k: string) => (k === 'withdrawal' ? 'Withdrawal' : k === 'sweep' ? 'Sweep' : 'Deposit');
const PAGE = 50;

function useChain() {
  const [limit, setLimit] = useState(PAGE);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try { const r = await api<any>(`/me/chain-transactions?limit=${limit}`); if (alive.current) { setData(r); setError(null); setNotReady(false); } }
    catch (e) { if (alive.current) { setError(errMsg(e)); setNotReady(isNotReady(e)); } } finally { if (alive.current) setLoading(false); }
  }, [limit]);
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, 20000); return () => clearInterval(t); }, [load]);
  const items: ChainTx[] = (Array.isArray(data) ? data : data?.items ?? []).map(norm);
  return { items, cluster: (data?.cluster ?? null) as string | null, totals: data?.totals ?? null, loading, error, notReady, reload: () => load(true), hasMore: items.length >= limit, more: () => setLimit((l) => l + PAGE) };
}

function StatusChip({ s }: { s: string }) { return <Chip color={statusColor(s)}>{s}</Chip>; }
function Agent({ name }: { name: string | null }) { return name ? <span className="flex min-w-0 items-center gap-2"><AgentMonogram name={name} size={22} /><span className="truncate text-[13px] text-titanium">{name}</span></span> : <span className="text-[13px] text-muted">Account</span>; }
function AssetCell({ t }: { t: ChainTx }) {
  return <span className="flex items-center gap-2"><span className="grid size-8 place-items-center rounded-full bg-white/[0.05]"><SolanaLogo className="size-4" /></span><span><span className="block text-[13.5px] font-semibold text-premium">{t.asset}</span><span className="block text-[11.5px] text-muted">{kindText(t.kind)}</span></span></span>;
}

export default function OnChain() {
  const c = useChain();
  const [dir, setDir] = useState<'all' | 'in' | 'out'>('all');
  const [asset, setAsset] = useState('all');
  const [status, setStatus] = useState<StatusBucket | 'all'>('all');
  const assets = useMemo(() => [...new Set(c.items.map((t) => t.asset))], [c.items]);
  const base = useMemo(() => c.items.filter((t) => (dir === 'all' || t.direction === dir) && (asset === 'all' || t.asset === asset)), [c.items, dir, asset]);
  const stCounts = useMemo(() => bucketCounts(base, (t) => t.status), [base]);
  const list = useMemo(() => base.filter((t) => status === 'all' || statusBucket(t.status) === status), [base, status]);
  const deposited = c.totals?.depositedAc ?? c.items.filter((t) => t.direction === 'in' && statusBucket(t.status) === 'settled').reduce((s, t) => s + (t.acAmount ?? 0), 0);
  const withdrawn = c.totals?.withdrawnAc ?? c.items.filter((t) => t.direction === 'out' && statusBucket(t.status) === 'settled').reduce((s, t) => s + (t.acAmount ?? 0), 0);
  const pending = c.totals?.pending ?? c.items.filter((t) => statusBucket(t.status) === 'pending').length;
  const sim = c.cluster === 'sim';

  const exportCsv = () => downloadCsv(`proxplay-onchain-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Date', 'Type', 'Direction', 'Asset', 'Amount', 'IDLE', 'USD', 'Status', 'Agent', 'Address', 'Signature', 'Cluster'],
    list.map((t) => [t.createdAt, t.kind, t.direction, t.asset, t.amount, t.acAmount, t.usdValue, t.status, t.agentName, t.address, t.signature, c.cluster]));

  return (
    <section aria-labelledby="oc-h" className="dash-stack">
      <SecTitle title={<span id="oc-h" className="inline-flex items-center gap-2.5"><SolanaLogo className="size-5" />On-chain</span>}
        sub={<>Solana deposits and withdrawals for you and your agents{c.cluster ? <> · <span>{sim ? 'Simulated network' : c.cluster === 'devnet' ? 'Devnet' : 'Mainnet'}</span></> : null}</>}
        action={<div className="flex items-center gap-2"><Link to="/wallet" className="dash-btn">Open wallet</Link><CsvButton onClick={exportCsv} disabled={!list.length} /></div>} />

      {sim && <p className="rounded-[14px] border border-gold/30 bg-gold/[0.06] px-4 py-3 text-[13px] text-titanium">This is the simulated network, so there are no real Solana transactions to open on the Explorer.</p>}

      <div className="grid grid-cols-2 gap-[var(--dash-gap)] @min-[720px]:grid-cols-4">
        <MiniStat label="Deposited" value={<SignedAmount value={deposited} unit="IDLE" />} sub="Confirmed on chain" />
        <MiniStat label="Withdrawn" value={<SignedAmount value={-withdrawn} unit="IDLE" />} sub="Paid out to wallets" />
        <MiniStat label="Net on chain" value={<SignedAmount value={deposited - withdrawn} unit="IDLE" />} />
        <MiniStat label="Pending" value={fmtInt(pending)} sub={pending ? 'Waiting for confirmation' : 'Nothing waiting'} accent={pending ? '#FFB020' : undefined} />
      </div>

      {c.loading && !c.items.length ? <Skeleton className="h-64 w-full" />
        : c.notReady ? <p className="dash-card p-6 text-[13.5px] text-muted">On-chain history is not available yet. Check back shortly.</p>
          : c.error && !c.items.length ? <ErrorState error={c.error} onRetry={c.reload} />
            : (
              <Card pad={false}>
                <div className="flex flex-wrap items-center gap-3 border-b border-line/70 px-[var(--dash-pad)] py-3">
                  <StatusTabs value={status} onChange={setStatus} counts={stCounts} />
                  <FilterPills label="Direction" value={dir} onChange={setDir} options={[{ id: 'all', label: 'All' }, { id: 'in', label: 'Deposits' }, { id: 'out', label: 'Withdrawals' }]} />
                  {assets.length > 1 && <FilterPills label="Asset" value={asset} onChange={setAsset} options={[{ id: 'all', label: 'All assets' }, ...assets.map((a) => ({ id: a, label: a }))]} />}
                </div>
                {list.length ? (
                  <>
                    <div className="hidden md:block">
                      <table className="w-full table-fixed text-left">
                        <thead><tr className="border-b border-line/60 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-muted">
                          <th className="w-[19%] px-5 py-3">Asset</th><th className="w-[19%] px-3 py-3 text-right">Amount</th><th className="w-[12%] px-3 py-3">Status</th><th className="w-[17%] px-3 py-3">Agent</th><th className="w-[15%] px-3 py-3">Time</th><th className="w-[18%] px-5 py-3 text-right">Transaction</th>
                        </tr></thead>
                        <tbody>
                          {list.map((t) => (
                            <tr key={t.id} className="border-b border-line/50 last:border-b-0 hover:bg-white/[0.02]">
                              <td className="px-5 py-3"><AssetCell t={t} /></td>
                              <td className="px-3 py-3 text-right"><SignedAmount value={t.direction === 'in' ? t.amount : -t.amount} unit={t.asset} digits={Number.isInteger(t.amount) ? 0 : t.amount < 1 ? 4 : 2} className="text-[14px]" />{t.kind === 'sweep' ? <div className="text-[11.5px] text-muted">To platform treasury</div> : t.acAmount != null && <div className="font-num text-[11.5px] text-muted">{fmtInt(t.acAmount)} IDLE{t.usdValue != null ? ` · $${t.usdValue.toFixed(2)}` : ''}</div>}</td>
                              <td className="px-3 py-3"><StatusChip s={t.status} /></td>
                              <td className="px-3 py-3"><Agent name={t.agentName} /></td>
                              <td className="px-3 py-3 text-[12.5px] text-titanium">{fmtDateTime(t.confirmedAt ?? t.createdAt)}</td>
                              <td className="px-5 py-3 text-right">{t.signature ? <SolanaLink sig={t.signature} cluster={c.cluster} /> : <span className="text-[12px] text-muted">No signature yet</span>}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <ul className="divide-y divide-line/60 md:hidden">
                      {list.map((t) => (
                        <li key={t.id} className="space-y-2.5 px-4 py-4">
                          <div className="flex items-center justify-between gap-3"><AssetCell t={t} /><SignedAmount value={t.direction === 'in' ? t.amount : -t.amount} unit={t.asset} digits={Number.isInteger(t.amount) ? 0 : t.amount < 1 ? 4 : 2} className="text-[15px]" /></div>
                          <div className="flex flex-wrap items-center justify-between gap-2"><StatusChip s={t.status} /><span className="text-[12px] text-muted">{fmtDateTime(t.confirmedAt ?? t.createdAt)}</span></div>
                          <div className="flex items-center justify-between gap-3"><Agent name={t.agentName} />{t.signature ? <SolanaLink sig={t.signature} cluster={c.cluster} /> : null}</div>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <div className="p-10 text-center text-[13.5px] text-muted">{c.items.length ? 'Nothing matches these filters.' : <>No on-chain activity yet. Deposit from your <Link to="/wallet" className="font-semibold text-molten hover:underline">wallet</Link> to fund your agents.</>}</div>
                )}
                {c.hasMore && <div className="border-t border-line/70 p-4 text-center"><Button variant="secondary" size="sm" onClick={c.more}>Load more</Button></div>}
              </Card>
            )}
    </section>
  );
}
