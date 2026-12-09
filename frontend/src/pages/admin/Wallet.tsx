/** Treasury: platform wallets and solvency, revenue transfers, withdrawal queue, deposits, issues, policy and reconciliation. */
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { errMsg, usePoll } from '../../lib/arena';
import { toast } from '../../lib/toast';
import { ConfirmDialog, ErrorState } from '../../components/ui';
import { SolanaLink } from '../../components/dash/txkit';
import { ac, Btn, Card, Checkbox, CopyBtn, dateTime, Empty, Kpi, KpiGrid, n0, Pill, Seg, Skel, Table, Toggle } from './adminKit';
import { useAdminData } from './adminCtx';
import Finance from './Finance';

const short = (s?: string | null) => (s ? `${s.slice(0, 6)}…${s.slice(-6)}` : '·');
/** Network the platform runs on (sim, devnet or mainnet) so explorer links open the right cluster. */
function useCluster(): string { const w = usePoll<any>('/admin/wallet', 60000); return w.data?.mode ?? w.data?.cluster ?? 'mainnet'; }
const Addr = ({ a, c }: { a?: string | null; c: string }) => (a ? <span className="inline-flex items-center gap-0.5"><SolanaLink address={a} cluster={c} label={short(a)} /><CopyBtn value={a} what="Address copied" label="Copy address" /></span> : <span className="text-muted">·</span>);
const Sig = ({ a, c }: { a?: string | null; c: string }) => (a ? <span className="inline-flex items-center gap-0.5"><SolanaLink sig={a} cluster={c} /><CopyBtn value={a} what="Signature copied" label="Copy signature" /></span> : <span className="text-muted">·</span>);
const tone = (s: string): 'good' | 'warn' | 'bad' | 'info' | 'neutral' =>
  ({ credited: 'good', completed: 'good', pending: 'warn', processing: 'info', sweeping: 'info', swept: 'info', verified: 'info', detected: 'info', failed: 'bad', rejected: 'neutral', declined: 'neutral', cancelled: 'neutral' } as const)[s as 'credited'] ?? 'neutral';
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
const Skeleton = () => <div className="dash-stack"><div className="grid grid-cols-2 gap-[var(--dash-gap)] lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skel key={i} className="h-[110px]" />)}</div><Skel className="h-[240px]" /></div>;

type Tab = 'overview' | 'finance' | 'withdrawals' | 'deposits' | 'issues';
export default function AdminWallet() {
  const [params, setParams] = useSearchParams();
  const t = params.get('tab');
  const tab: Tab = t === 'finance' || t === 'withdrawals' || t === 'deposits' || t === 'issues' ? t : 'overview';
  const setTab = (v: Tab) => setParams((p) => { const n = new URLSearchParams(p); if (v === 'overview') n.delete('tab'); else n.set('tab', v); return n; }, { replace: true });
  const { pulse } = useAdminData();
  const w = usePoll<any>('/admin/wallet', 30000);
  const tt = w.data?.totals;
  return (
    <div className="dash-stack">
      <div className="flex flex-wrap items-center gap-3">
        <Seg label="Treasury view" value={tab} onChange={setTab} options={[
          { value: 'overview', label: 'Overview' },
          { value: 'finance', label: 'Finance' },
          { value: 'withdrawals', label: 'Withdrawals', count: pulse?.withdrawals?.pending || undefined },
          { value: 'deposits', label: 'Deposits', count: tt?.openDeposits || undefined },
          { value: 'issues', label: 'Issues', count: tt?.openIssues || undefined },
        ]} />
        {w.data?.mode && <span className="ml-auto inline-flex items-center gap-2 text-[12px] text-muted"><span className={clsx('size-1.5 rounded-full', w.data.mode === 'mainnet' ? 'bg-emerald-400' : 'bg-gold')} />Network: <b className="font-medium text-titanium">{w.data.mode === 'sim' ? 'Simulated' : cap(w.data.mode)}</b>{w.data.mode === 'sim' && <span>· explorer links are disabled</span>}</span>}
      </div>
      {tab === 'overview' && <Overview />}
      {tab === 'finance' && <Finance />}
      {tab === 'withdrawals' && <Withdrawals />}
      {tab === 'deposits' && <Deposits />}
      {tab === 'issues' && <Issues />}
    </div>
  );
}

function Overview() {
  const s = usePoll<any>('/admin/wallet', 15000);
  const rec = usePoll<any>('/admin/wallet/reconcile', 30000);
  // Hidden for now: the previous MidEarth proof flow is in use. Set to true to show the idlegames-style card again.
  const SHOW_IDLEGAMES_ONCHAIN = false;
  const anchor = usePoll<any>(SHOW_IDLEGAMES_ONCHAIN ? '/admin/anchor/status' : null, 30000);
  const [busy, setBusy] = useState(false);
  if (!s.data && s.loading) return <Skeleton />;
  if (!s.data) return <ErrorState error={s.error} onRetry={s.reload} />;
  const d = s.data;
  if (!d.enabled) return <Card title="Wallet is off"><p className="text-[13px] text-muted">Set WALLET_MODE to sim, devnet or mainnet and restart. {d.problems?.length ? `Problems: ${d.problems.join('; ')}` : ''}</p></Card>;
  const setPolicy = async (patch: Record<string, number | boolean>) => {
    setBusy(true);
    try { await api('/admin/wallet/policy', { method: 'PUT', body: patch }); toast('Policy saved'); s.reload(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const p = d.policy;
  const t = d.totals;
  const pos = d.position;
  const treasury = d.balances ? Number(d.balances.idle) : null;
  const covered = treasury != null && pos ? treasury >= pos.players + pos.withdrawalsOwed + pos.transfersOut : null;
  return (
    <div className="dash-stack">
      <KpiGrid cols={4}>
        <Kpi label="Treasury" value={treasury != null ? ac(treasury) : '·'} sub={`${d.balances?.sol ?? '·'} SOL for network fees`} tone={covered === false ? 'bad' : undefined} />
        <Kpi label="Owed to players" value={ac(t.owed.s)} sub={t.owed.n ? `${n0(t.owed.n)} withdrawal${t.owed.n === 1 ? '' : 's'} waiting or sending` : 'No withdrawal waiting'} tone={t.owed.n ? 'warn' : undefined} />
        <Kpi label="Deposited, all time" value={ac(t.deposited.s)} sub={`${n0(t.deposited.n)} credited deposit${t.deposited.n === 1 ? '' : 's'} · ${n0(t.openDeposits)} in flight`} />
        <Kpi label="Withdrawn, all time" value={ac(t.withdrawn.s)} sub={`${n0(t.withdrawn.n)} payout${t.withdrawn.n === 1 ? '' : 's'} · ${n0(t.failedDeposits)} failed deposit${t.failedDeposits === 1 ? '' : 's'}`} />
      </KpiGrid>

      <div className="grid gap-[var(--dash-gap)] 2xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card title="Wallet flow" sub="Agent deposit wallets sweep into the treasury; only the surplus moves on to the revenue wallet"
          action={d.mode === 'sim' ? <Btn small onClick={async () => { try { await api('/wallet/dev/fund-platform', { method: 'POST', body: {} }); toast('Simulated treasury funded'); s.reload(); } catch (e) { toast.error(errMsg(e)); } }}>Fund simulated treasury</Btn> : undefined}>
          <div className="grid items-stretch gap-2 lg:grid-cols-[minmax(0,0.8fr)_auto_minmax(0,1.2fr)_auto_minmax(0,1.2fr)]">
            <div className="adm-inset min-w-0 p-3.5">
              <Pill>Agents</Pill>
              <div className="mt-2.5 font-num text-[22px] font-semibold text-premium">{n0(d.platform?.agentWallets ?? 0)}</div>
              <div className="text-[12px] text-muted">deposit wallets, one per agent</div>
            </div>
            <FlowArrow label="sweep" />
            <WalletBox cl={d.mode ?? 'mainnet'} role="Treasury" tone="info" note="Holds player funds, pays gas and withdrawals" w={d.platform?.treasury} />
            <FlowArrow label="revenue" />
            <WalletBox cl={d.mode ?? 'mainnet'} role="Revenue" tone="warn" note="Admin wallet, receive only" w={d.platform?.admin} />
          </div>
          <p className="mt-3 text-[12px] leading-relaxed text-muted">Only the treasury key is held by this server, from the environment, never the database. The revenue wallet is a public address and nothing is ever signed by it.</p>
        </Card>
        <Card title="Reconciliation" sub="Chain records against the ledger" action={<Btn small onClick={rec.reload}>Check now</Btn>}>
          {!rec.data ? <Skel className="h-28" /> : (
            <div className="space-y-3">
              <div className="flex items-center gap-2">{rec.data.ok ? <Pill tone="good">Balanced</Pill> : <Pill tone="bad">Mismatch</Pill>}<span className="text-[12px] text-muted">{rec.data.ok ? 'Every on chain movement has a matching ledger row.' : 'Open Issues to investigate.'}</span></div>
              <dl className="grid grid-cols-2 gap-3 text-[12.5px] md:grid-cols-4 2xl:grid-cols-2">
                {[['Deposits on chain', rec.data.depositsCredited], ['Deposits in ledger', rec.data.ledgerDeposits], ['Withdrawals requested', rec.data.withdrawalsRequested], ['Withdrawals in ledger', rec.data.ledgerWithdrawals]].map(([k, v]) => (
                  <div key={k as string} className="adm-inset px-3 py-2"><dt className="text-[11px] text-muted">{k}</dt><dd className="font-num text-[14px] font-semibold text-premium">{ac(Number(v))}</dd></div>
                ))}
              </dl>
              <div className="text-[12px] text-muted">Orphan credits: <b className="font-num text-titanium">{n0(rec.data.orphanCredits)}</b></div>
            </div>
          )}
        </Card>
      </div>

      <Transfers d={d} onDone={s.reload} />

      <Card title="Withdrawal policy" sub="Saved instantly and recorded in the audit log. The withdrawal minimum is also under Economy.">
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="space-y-4">
            <Toggle on={p.autoWithdrawals} busy={busy} onChange={(v) => setPolicy({ autoWithdrawals: v })} label="Automatic withdrawals" description={`Pay requests up to ${n0(p.autoWithdrawalMaxAc)} IDLE without a click. Larger requests wait for an admin.`} />
            <Toggle on={p.revenueSweepEnabled} busy={busy} onChange={(v) => setPolicy({ revenueSweepEnabled: v })} label="Automatic revenue transfer" description={`Forward the treasury surplus to the revenue wallet once it reaches ${n0(p.revenueSweepThresholdAc)} IDLE.`} />
            <Toggle on={p.withdrawalRequiresDeposit} busy={busy} onChange={(v) => setPolicy({ withdrawalRequiresDeposit: v })} label="Require a deposit first" description="Stops free joining bonus IDLE being cashed out." />
            <Toggle on={p.bonusWageringRequired} busy={busy} onChange={(v) => setPolicy({ bonusWageringRequired: v })} label="Bonus wagering" description="The joining bonus becomes withdrawable once spent on entry fees." />
          </div>
          <div className="grid content-start gap-3 sm:grid-cols-2">
            {([['minWithdrawalAc', 'Minimum withdrawal', 'IDLE', 1], ['maxWithdrawalPerRequestAc', 'Cap per request', 'IDLE, 0 = none', 0], ['maxDailyWithdrawalAc', 'Daily cap', 'IDLE, 0 = none', 0], ['autoWithdrawalMaxAc', 'Automatic payout limit', 'IDLE', 0],
              ['treasuryReserveAc', 'Treasury reserve', 'IDLE', 0], ['revenueSweepThresholdAc', 'Revenue transfer threshold', 'IDLE', 0], ['payoutAddressCooldownHours', 'New address cooldown', 'hours', 0]] as const).map(([k, label, unit, min]) => (
              <PolicyNumber key={k} label={label} unit={unit} min={min} value={p[k]} busy={busy} onSave={(n) => setPolicy({ [k]: n })} />
            ))}
          </div>
        </div>
      </Card>

      {SHOW_IDLEGAMES_ONCHAIN && (
      <Card title="On-chain visibility" sub="Like idlegames: bets and wins as real round trips on Solana, and a fingerprint of all finished matches every 10 minutes.">
        <div className="grid gap-6 xl:grid-cols-2">
          <div className="space-y-4">
            <Toggle on={p.roundTripProofs} busy={busy} onChange={(v) => setPolicy({ roundTripProofs: v })} label="Bets and wins as round trips" description="Each entry fee and prize is sent treasury → agent wallet → treasury in one transaction, visible on the agent wallet. Balances end unchanged. Off: a memo proof only." />
            <Toggle on={p.resultAnchoring} busy={busy} onChange={(v) => setPolicy({ resultAnchoring: v })} label="Result fingerprint every 10 minutes" description="One memo transaction with the Merkle root of the matches finished since the last one. Anyone can check a match at /api/anchor/matches/:id." />
          </div>
          <div className="space-y-2 text-[12.5px]">
            {anchor.data?.last ? (
              <>
                <div className="text-muted">Last fingerprint <b className="font-num text-titanium">#{anchor.data.last.seq}</b>, {n0(anchor.data.last.count)} matches, <Pill>{anchor.data.last.status}</Pill></div>
                {anchor.data.last.signature && <SolanaLink sig={anchor.data.last.signature} cluster={d.mode} />}
                <div className="text-muted">{n0(anchor.data.anchoredMatches)} matches in {n0(anchor.data.confirmedBatches)} confirmed fingerprints</div>
                {anchor.data.last.lastError && <div className="text-[12px] text-amber-300">{anchor.data.last.lastError}</div>}
              </>
            ) : <div className="text-muted">No fingerprint sent yet.</div>}
          </div>
        </div>
      </Card>
      )}
    </div>
  );
}

function PolicyNumber({ label, unit, value, onSave, min, busy }: { label: string; unit: string; value: number; onSave: (n: number) => void; min: number; busy: boolean }) {
  const [v, setV] = useState(String(value));
  const ok = v !== '' && Number(v) >= min;
  const dirty = ok && Number(v) !== value;
  return (
    <label className="block min-w-0">
      <span className="adm-field-label">{label} <span className="text-muted">({unit})</span></span>
      <div className="flex gap-1.5">
        <input value={v} onChange={(e) => setV(e.target.value.replace(/[^\d]/g, ''))} inputMode="numeric" aria-invalid={!ok} className={clsx('adm-input adm-num !text-[14px]', !ok && '!border-molten/60')} />
        {dirty ? <Btn small tone="primary" disabled={busy} onClick={() => onSave(Number(v))}>Save</Btn> : <span className="w-[46px]" />}
      </div>
    </label>
  );
}

function Withdrawals() {
  const cl = useCluster();
  const q = usePoll<any[]>('/admin/wallet/withdrawals', 10000);
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [decline, setDecline] = useState<any>(null);
  const [pay, setPay] = useState(false);
  if (!q.data && q.loading) return <Skeleton />;
  if (!q.data) return <ErrorState error={q.error} onRetry={q.reload} />;
  const all = q.data;
  const pending = all.filter((w) => w.status === 'pending');
  const rows = filter === 'open' ? all.filter((w) => ['pending', 'processing', 'failed'].includes(w.status)) : all;
  const selAmount = pending.filter((w) => sel.includes(w.id)).reduce((s, w) => s + Number(w.amountAc), 0);
  const act = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true);
    try { const r = await fn(); toast(ok); if (r?.results) { const bad = r.results.filter((x: any) => !x.ok); if (bad.length) toast.error(bad.map((x: any) => x.error).join('; ').slice(0, 200)); } setSel([]); q.reload(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); setDecline(null); setPay(false); }
  };
  return (
    <Card pad={false} title="Withdrawals" sub={`${n0(pending.length)} pending · ${ac(pending.reduce((s, w) => s + Number(w.amountAc), 0))} waiting`} action={<>
      <Seg label="Show" value={filter} onChange={setFilter} options={[{ value: 'open', label: 'Needs action' }, { value: 'all', label: 'All' }]} />
      <Btn small disabled={busy} onClick={() => act(() => api('/admin/wallet/withdrawals/reconcile', { method: 'POST', body: {} }), 'Reconciled with the chain')}>Reconcile</Btn>
    </>}>
      {sel.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-molten/20 bg-molten/[0.07] px-[var(--dash-pad)] py-2.5">
          <span className="text-[13px] font-medium text-premium">{sel.length} selected · {ac(selAmount)}</span>
          <span className="ml-auto flex gap-2"><Btn small tone="primary" disabled={busy} onClick={() => setPay(true)}>Pay selected</Btn><Btn small tone="ghost" onClick={() => setSel([])}>Clear</Btn></span>
        </div>
      )}
      {rows.length === 0 ? <Empty>{filter === 'open' ? 'Nothing needs action. Every withdrawal is paid or closed.' : 'No withdrawals yet.'}</Empty> : (
        <Table head={[<Checkbox key="all" label="Select every pending withdrawal" checked={pending.length > 0 && pending.every((w) => sel.includes(w.id))} indeterminate={sel.length > 0 && sel.length < pending.length} onChange={(v) => setSel(v ? pending.map((w) => w.id) : [])} />, 'Player', 'Amount', 'Destination', 'Withdrawable now', 'Status', 'Requested', '']}
          minW={980} align={['l', 'l', 'r', 'l', 'r', 'l', 'l', 'r']}>
          {rows.map((w) => (
            <tr key={w.id} className={clsx(sel.includes(w.id) && 'is-sel')}>
              <td>{w.status === 'pending' ? <Checkbox label={`Select withdrawal of ${w.displayName}`} checked={sel.includes(w.id)} onChange={(v) => setSel((s) => (v ? [...s, w.id] : s.filter((x) => x !== w.id)))} /> : null}</td>
              <td><div className="text-premium">{w.displayName}</div><div className="text-[11.5px] text-muted">{w.email}</div></td>
              <td className="whitespace-nowrap text-right font-num font-semibold text-[color:var(--adm-idle)]">{ac(Number(w.amountAc))}</td>
              <td><Addr a={w.destination} c={cl} />{w.signature ? <div className="mt-0.5"><Sig a={w.signature} c={cl} /></div> : null}</td>
              <td className="whitespace-nowrap text-right font-num">{ac(w.withdrawable)}{w.lockedBonus ? <div className="text-[11px] text-muted">{n0(w.lockedBonus)} locked bonus</div> : null}</td>
              <td><Pill tone={tone(w.status)}>{cap(w.status)}</Pill>{w.source ? <span className="ml-1.5 text-[11px] text-muted">by {w.source}</span> : null}{w.note ? <div className="mt-1 max-w-[220px] truncate text-[11px] text-muted" title={w.note}>{w.note}</div> : null}</td>
              <td className="whitespace-nowrap text-muted">{dateTime(w.createdAt)}</td>
              <td className="text-right">{w.status === 'pending' && <Btn small tone="danger" disabled={busy} onClick={() => setDecline(w)}>Decline</Btn>}</td>
            </tr>
          ))}
        </Table>
      )}
      <ConfirmDialog open={pay} title={`Pay ${sel.length} withdrawal${sel.length === 1 ? '' : 's'}?`} body={`${ac(selAmount)} is sent from the treasury on ${cl === 'sim' ? 'the simulated network' : cl}. Each payout is signed and recorded with its signature.`} confirmLabel="Pay now" accent="gold" busy={busy}
        onCancel={() => setPay(false)} onConfirm={() => act(() => api('/admin/wallet/withdrawals/settle', { method: 'POST', body: { ids: sel } }), `Paying ${sel.length}`)} />
      <ConfirmDialog open={!!decline} title={`Decline the withdrawal of ${decline?.displayName}?`} body={`${ac(Number(decline?.amountAc ?? 0))} goes back to their balance. They can request again.`} confirmLabel="Decline and refund" busy={busy}
        onCancel={() => setDecline(null)} onConfirm={() => act(() => api(`/admin/wallet/withdrawals/${decline.id}/decline`, { method: 'POST', body: {} }), 'Declined and refunded')} />
    </Card>
  );
}

function Deposits() {
  const cl = useCluster();
  const q = usePoll<any[]>('/admin/wallet/deposits', 10000);
  if (!q.data && q.loading) return <Skeleton />;
  if (!q.data) return <ErrorState error={q.error} onRetry={q.reload} />;
  const retry = async (id: string) => { try { await api(`/admin/wallet/deposits/${id}/retry`, { method: 'POST', body: {} }); toast('Retried'); q.reload(); } catch (e) { toast.error(errMsg(e)); } };
  const credited = q.data.filter((d) => d.status === 'credited');
  return (
    <Card pad={false} title="Deposits" sub={`${n0(credited.length)} credited · ${ac(credited.reduce((s, d) => s + Number(d.ac ?? 0), 0))}`}>
      <Table head={['Agent', 'Owner', 'Sent', 'Credited', 'Status', 'Via', 'Signature', 'When', '']} empty="No deposits yet." minW={1000} align={['l', 'l', 'r', 'r', 'l', 'l', 'l', 'l', 'r']}>
        {q.data.map((d) => (
          <tr key={d.id}>
            <td className="text-premium">{d.agentName ?? <span className="text-muted">Account</span>}</td>
            <td><div className="text-premium">{d.displayName}</div><div className="text-[11.5px] text-muted">{d.email}</div></td>
            <td className="whitespace-nowrap text-right font-num">{d.amount} <span className="text-muted">{d.asset}</span></td>
            <td className="whitespace-nowrap text-right font-num text-[color:var(--adm-idle)]">{d.ac != null ? ac(Number(d.ac)) : '·'}</td>
            <td><Pill tone={tone(d.status)}>{cap(d.status)}</Pill>{d.reason ? <div className="mt-1 text-[11px] text-muted">{d.reason}</div> : null}{d.lastError ? <div className="mt-1 max-w-[220px] truncate text-[11px] text-muted" title={d.lastError}>{d.lastError}</div> : null}</td>
            <td className="text-muted">{d.detectedVia === 'api' ? 'API' : d.detectedVia ? cap(d.detectedVia) : '·'}</td>
            <td><Sig a={d.signature} c={cl} /></td>
            <td className="whitespace-nowrap text-muted">{dateTime(d.createdAt)}</td>
            <td className="text-right">{d.status === 'failed' && <Btn small onClick={() => retry(d.id)}>Retry</Btn>}</td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

function Issues() {
  const q = usePoll<any[]>('/admin/wallet/issues', 15000);
  if (!q.data && q.loading) return <Skeleton />;
  if (!q.data) return <ErrorState error={q.error} onRetry={q.reload} />;
  const resolve = async (id: number) => { try { await api(`/admin/wallet/issues/${id}/resolve`, { method: 'POST', body: {} }); toast('Issue resolved'); q.reload(); } catch (e) { toast.error(errMsg(e)); } };
  return (
    <Card pad={false} title="Issues needing a human" sub={`${n0(q.data.filter((i) => i.status === 'open').length)} open`}>
      <Table head={['Severity', 'Kind', 'Reference', 'Details', 'Status', 'Raised', '']} empty="No issues. Everything is reconciling." minW={860}>
        {q.data.map((i) => (
          <tr key={i.id}>
            <td><Pill tone={i.severity === 'critical' ? 'bad' : 'warn'}>{cap(i.severity)}</Pill></td>
            <td>{cap(i.kind)}</td>
            <td><span className="inline-flex items-center gap-0.5 font-mono text-[12px]" title={i.refKey}>{short(i.refKey)}<CopyBtn value={i.refKey} what="Reference copied" label="Copy reference" /></span></td>
            <td className="max-w-[320px] truncate text-[12px] text-muted" title={JSON.stringify(i.details)}>{JSON.stringify(i.details)}</td>
            <td><Pill tone={i.status === 'open' ? 'bad' : 'good'}>{cap(i.status)}</Pill></td>
            <td className="whitespace-nowrap text-muted">{dateTime(i.createdAt)}</td>
            <td className="text-right">{i.status === 'open' && <Btn small onClick={() => resolve(i.id)}>Resolve</Btn>}</td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

function FlowArrow({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-center gap-2 px-1 py-1 text-muted lg:flex-col lg:gap-0" aria-hidden>
      <span className="text-[10px] font-semibold uppercase tracking-[0.14em]">{label}</span>
      <svg viewBox="0 0 24 10" className="h-3 w-7 rotate-90 lg:mt-1 lg:rotate-0" fill="none"><path d="M0 5h21M17 1l4 4-4 4" stroke="currentColor" strokeWidth="1.4" /></svg>
    </div>
  );
}

function WalletBox({ cl, role, tone: t, note, w }: { cl: string; role: string; tone: 'info' | 'warn'; note: string; w?: { address: string | null; idle: string | null; sol: string | null } }) {
  return (
    <div className="adm-inset min-w-0 p-3.5">
      <div className="flex flex-wrap items-center gap-2"><Pill tone={t}>{role}</Pill><span className="text-[11.5px] text-muted">{note}</span></div>
      <div className="mt-2.5 whitespace-nowrap font-num text-[20px] font-semibold text-premium">{w?.idle != null ? n0(Number(w.idle)) : '·'} <span className="text-[12px] font-medium text-muted">IDLE</span></div>
      <div className="text-[12px] text-muted">{w?.sol ?? '·'} SOL for fees</div>
      <div className="mt-1.5">{w?.address ? <Addr a={w.address} c={cl} /> : <span className="text-[12px] text-muted">Not configured</span>}</div>
    </div>
  );
}

function Transfers({ d, onDone }: { d: any; onDone: () => void }) {
  const cl = d.mode ?? 'mainnet';
  const pos = d.position;
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const missing = !d.platform?.admin?.address;
  const n = Number(amount);
  const go = async () => {
    setBusy(true);
    try { const t = await api<any>('/admin/wallet/transfers', { method: 'POST', body: { amountAc: n } }); toast(t.status === 'completed' ? 'Revenue sent to the revenue wallet' : 'Transfer signed, confirming'); setAmount(''); onDone(); } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); setConfirm(false); }
  };
  const cancel = async (id: string) => { try { await api(`/admin/wallet/transfers/${id}/cancel`, { method: 'POST', body: {} }); onDone(); } catch (e) { toast.error(errMsg(e)); } };
  const cells: [string, ReactNode, boolean?][] = pos ? [
    ['Treasury holds', ac(pos.treasuryAc)], ['Player balances', ac(pos.players)], ['Withdrawals owed', ac(pos.withdrawalsOwed + pos.transfersOut)], ['Reserve kept', ac(pos.reserve)], ['Revenue available', ac(pos.surplus), true],
  ] : [];
  return (
    <Card title="Revenue transfer" sub="Treasury to the revenue wallet. Only the surplus can leave: player balances, queued withdrawals and the reserve stay.">
      {pos && (
        <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-5 max-md:[&>:last-child]:col-span-2">
          {cells.map(([l, v, hi], i) => (
            <div key={l} className={clsx('adm-inset px-3 py-2.5', hi && '!border-emerald-400/25 !bg-emerald-400/[0.05]')}>
              <div className="flex items-center gap-1.5 text-[11px] text-muted">{i > 0 && i < 4 && <span aria-hidden>−</span>}{i === 4 && <span aria-hidden>=</span>}{l}</div>
              <div className={clsx('mt-0.5 font-num text-[15px] font-semibold', hi ? 'text-emerald-300' : 'text-premium')}>{v}</div>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2.5">
        <label className="block"><span className="adm-field-label">Amount (IDLE)</span>
          <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ''))} inputMode="numeric" placeholder={pos ? `Up to ${n0(pos.surplus)}` : ''} className="adm-input adm-num w-[180px] !text-[14px]" /></label>
        {pos && <Btn onClick={() => setAmount(String(pos.surplus))}>Max</Btn>}
        <Btn tone="primary" disabled={busy || missing || !(n >= 1) || (pos && n > pos.surplus)} onClick={() => setConfirm(true)}>{busy ? 'Sending…' : 'Send to revenue wallet'}</Btn>
        {pos && n > pos.surplus && <span className="text-[12px] text-danger">More than the available surplus</span>}
      </div>
      {missing && <p className="mt-2 text-[12px] text-danger">ADMIN_WALLET_ADDRESS is not configured on the server.</p>}
      {d.transfers?.length > 0 && (
        <div className="-mx-[var(--dash-pad)] -mb-[var(--dash-pad)] mt-4 border-t border-white/[0.06]">
          <Table head={['Amount', 'To', 'Signature', 'Status', 'Source', 'When', '']} minW={760} align={['r', 'l', 'l', 'l', 'l', 'l', 'r']}>
            {d.transfers.map((t: any) => (
              <tr key={t.id}>
                <td className="whitespace-nowrap text-right font-num font-semibold text-[color:var(--adm-idle)]">{ac(t.amountAc)}</td>
                <td><Addr a={t.destination} c={cl} /></td>
                <td><Sig a={t.signature} c={cl} /></td>
                <td><Pill tone={tone(t.status)}>{cap(t.status)}</Pill>{t.note ? <div className="mt-1 max-w-[200px] truncate text-[11px] text-muted" title={t.note}>{t.note}</div> : null}</td>
                <td className="text-muted">{t.source === 'admin' ? 'Manual' : t.source === 'auto' ? 'Automatic' : t.source}</td>
                <td className="whitespace-nowrap text-muted">{dateTime(t.createdAt)}</td>
                <td className="text-right">{t.status === 'pending' && <Btn small tone="danger" onClick={() => cancel(t.id)}>Cancel</Btn>}</td>
              </tr>
            ))}
          </Table>
        </div>
      )}
      <ConfirmDialog open={confirm} title={`Send ${n0(n)} IDLE to the revenue wallet?`} body={`It is signed by the treasury on ${cl === 'sim' ? 'the simulated network' : cl} and recorded in the audit log.`} confirmLabel="Send" accent="gold" busy={busy} onCancel={() => setConfirm(false)} onConfirm={go} />
    </Card>
  );
}
