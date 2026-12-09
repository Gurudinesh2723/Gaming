/**
 * Admin finance console (a tab of the Treasury section). Reads /api/admin/finance/* and /api/admin/wallet/*.
 * Money language: "Virtual IDLE" is ledger state on this platform. "On chain" is real tokens held by a wallet.
 * The virtual total is shown only as a LIABILITY, never as company cash.
 */
import { useState } from 'react';
import { useAuth } from '../../lib/auth';
import { api } from '../../lib/api';
import { errMsg, usePoll } from '../../lib/arena';
import { GAME_IDS } from '../../lib/games';
import { toast } from '../../lib/toast';
import { ErrorState } from '../../components/ui';
import { RowsSkeleton } from '../../components/kit';
import { Btn, Card, dateTime, FormError, GameChip, Kpi, KpiGrid, Modal, n0, Pill, SelectField, Seg, Table, TextField } from './adminKit';
import { SolanaLink } from '../../components/dash/txkit';

type Tone = 'good' | 'warn' | 'bad' | 'info' | 'neutral';
/** Matches show as #id; tournament pools are stored with a negative id and show as Cup N. */
const poolLabel = (matchId: number) => (matchId < 0 ? `Cup ${-matchId}` : `#${matchId}`);
const short = (s?: string | null) => (s ? `${s.slice(0, 6)}…${s.slice(-6)}` : '·');
const pct = (bps: number | null | undefined) => (bps == null ? '·' : `${(bps / 100).toFixed(2).replace(/\.?0+$/, '')}%`);
const DEFAULT_FEE = 50;
/** A money action above its threshold answers 202: it did NOT run, a second admin must approve it. */
const sentForApproval = (r: any, done: string) => {
  if (r?.approvalRequired) { toast('Sent for a second admin to approve. Nothing has run yet.'); return true; }
  toast(done);
  return false;
};
const ROLE_LABEL: Record<string, string> = { finance_view: 'Finance view', finance_config: 'Finance config', treasury_exec: 'Treasury exec', pause: 'Emergency pause' };
const ACTION_LABEL: Record<string, string> = { revenue_transfer: 'Revenue transfer', revenue_settle: 'Commission settlement', withdrawal_approve: 'Withdrawal approval', role_grant: 'Role grant', commission_change: 'Commission change', approval_policy: 'Approval thresholds' };
const pick = (o: any, ...k: string[]) => { for (const x of k) if (o?.[x] != null) return o[x]; return null; };

/** Shared loader state: loading, "endpoint not available yet", or error. Returns null when data is ready. */
function Gate({ q, rows = 4 }: { q: { data: any; error: string | null; notReady: boolean; loading: boolean; reload: () => void }; rows?: number }) {
  if (q.data) return null;
  if (q.loading) return <RowsSkeleton n={rows} />;
  if (q.notReady) return <Card><p className="text-[13px] text-muted">The finance service is not available on this server yet. Nothing is wrong with your account; this panel will fill in once it is switched on.</p></Card>;
  return <ErrorState error={q.error ?? 'Request failed'} onRetry={q.reload} />;
}

const SECTIONS = [
  { value: 'treasury', label: 'Treasury' }, { value: 'approvals', label: 'Approvals' }, { value: 'rates', label: 'Rates and fees' }, { value: 'pools', label: 'Pools' },
  { value: 'onchain', label: 'On chain' }, { value: 'revenue', label: 'Commission' }, { value: 'recon', label: 'Reconciliation' }, { value: 'queue', label: 'Withdrawal queue' }, { value: 'roles', label: 'Roles' },
] as const;
type Section = (typeof SECTIONS)[number]['value'];

export default function Finance() {
  const [s, setS] = useState<Section>('treasury');
  const sum = usePoll<any>('/admin/finance/summary', 20000);
  const hold = sum.data?.hold;
  const pause = sum.data?.pause;
  const pending = sum.data?.pendingApprovals ?? 0;
  return (
    <div className="space-y-5">
      {pause && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-[12px] border border-molten/35 bg-molten/[0.07] px-4 py-3 text-[13px] text-titanium">
          <Pill tone="bad">EMERGENCY PAUSE</Pill>
          <span className="min-w-[200px] flex-1 basis-[200px]">Payouts, revenue transfers and memo settlement are stopped. {pause.reason}. Deposits still credit.</span>
          <Btn small onClick={() => setS('approvals')}>Open controls</Btn>
        </div>
      )}
      {hold && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-[12px] border border-molten/35 bg-molten/[0.07] px-4 py-3 text-[13px] text-titanium">
          <Pill tone="bad">SETTLEMENT HOLD</Pill>
          <span className="min-w-[200px] flex-1 basis-[200px]">Revenue transfers are paused. {hold.reason}. Players and matches are not affected.</span>
          <Btn small onClick={() => setS('recon')}>Open reconciliation</Btn>
        </div>
      )}
      <Seg label="Finance section" value={s} onChange={setS} options={SECTIONS.map((x) => (x.value === 'approvals' && pending ? { ...x, label: `Approvals (${pending})` } : { ...x }))} />
      {s === 'treasury' && <TreasuryOverview />}
      {s === 'approvals' && <Approvals pause={pause} onChange={sum.reload} />}
      {s === 'rates' && <Rates />}
      {s === 'pools' && <Pools />}
      {s === 'onchain' && <OnChain />}
      {s === 'revenue' && <Commission />}
      {s === 'recon' && <Reconciliation onChange={sum.reload} />}
      {s === 'queue' && <Queue />}
      {s === 'roles' && <Roles />}
    </div>
  );
}

/* ---------------------------------------------------------------- treasury */
function TreasuryOverview() {
  const w = usePoll<any>('/admin/wallet', 15000);
  const f = usePoll<any>('/admin/finance/summary', 20000);
  if (!w.data) return <Gate q={w} />;
  const d = w.data;
  if (!d.enabled) return <Card title="Wallet is off"><p className="text-[13px] text-muted">There are no real balances to compare yet. Set WALLET_MODE and restart the server.</p></Card>;
  const pos = d.position;
  const liab = pos ? pos.players + pos.withdrawalsOwed + pos.transfersOut : null;
  const cover = pos && liab ? pos.treasuryAc / liab : null;
  const c = f.data?.commission;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="On chain, real balances">
          <p className="mb-4 text-[12.5px] leading-relaxed text-muted">Tokens actually held by wallets on {d.network === 'mainnet' ? 'Solana mainnet' : d.network}. This is the only company cash.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Bal role="Treasury" tone="info" w={d.platform?.treasury} />
            <Bal role="Admin revenue wallet" tone="warn" w={d.platform?.admin} />
          </div>
        </Card>
        <Card title="Virtual IDLE, liabilities">
          <p className="mb-4 text-[12.5px] leading-relaxed text-muted">Ledger balances owed to players. This is what the treasury must be able to cover. It is a debt, not cash, and not a Solana token.</p>
          <div className="space-y-px overflow-hidden rounded-[10px] border border-white/[0.07] bg-white/[0.07] text-[13px]">
            {([['Virtual IDLE held by players', pos?.players], ['Withdrawals queued or sending', pos?.withdrawalsOwed], ['Revenue transfers in flight', pos?.transfersOut], ['Reserve kept back', pos?.reserve]] as const).map(([l, v]) => (
              <div key={l} className="flex items-center justify-between bg-[#0D1118] px-4 py-2.5"><span className="text-titanium">{l}</span><span className="font-num text-premium">{n0(v)}</span></div>
            ))}
          </div>
        </Card>
      </div>
      <KpiGrid cols={4}>
        <Kpi label="Treasury on chain" value={pos ? n0(pos.treasuryAc) : '·'} sub="IDLE tokens" />
        <Kpi label="Liabilities" value={liab == null ? '·' : n0(liab)} sub="Virtual IDLE + queued payouts" />
        <Kpi label="Coverage" value={cover == null ? '·' : `${(cover * 100).toFixed(0)}%`} tone={cover != null && cover < 1 ? 'bad' : cover != null && cover < 1.1 ? 'warn' : 'good'} sub={cover != null && cover < 1 ? 'Treasury is below what players are owed' : 'Treasury over liabilities'} />
        <Kpi label="Transferable surplus" value={pos ? n0(pos.surplus) : '·'} sub="After liabilities and reserve" tone="good" />
      </KpiGrid>
      <Card title="Commission accrual">
        <p className="mb-4 text-[12.5px] leading-relaxed text-muted">Commission is first booked on the ledger as Virtual IDLE. It becomes company revenue only when it is transferred on chain out of the surplus. Accrued is not cash.</p>
        {c ? (
          <KpiGrid cols={4}>
            <Kpi label="Accrued (ledger)" value={n0(c.accrued)} sub="Booked, not yet cash" />
            <Kpi label="Waiting to transfer" value={n0(c.unsettled)} tone={c.unsettled ? 'warn' : undefined} />
            <Kpi label="Transfer in flight" value={n0(c.inSettlement)} />
            <Kpi label="Transferred on chain" value={n0(c.settled)} tone="good" sub="Revenue received" />
          </KpiGrid>
        ) : f.notReady ? <p className="text-[13px] text-muted">Commission figures arrive with the finance service.</p> : f.error ? <ErrorState error={f.error} onRetry={f.reload} /> : <RowsSkeleton n={1} />}
      </Card>
    </div>
  );
}

function Bal({ role, tone, w }: { role: string; tone: Tone; w?: { address: string | null; idle: string | null; sol: string | null } }) {
  return (
    <div className="min-w-0 rounded-[10px] border border-white/[0.07] p-4">
      <Pill tone={tone}>{role}</Pill>
      <div className="mt-3 font-num text-[28px] font-semibold leading-none adm-ink-gradient">{w?.idle != null ? n0(Number(w.idle)) : '·'}<span className="ml-1.5 text-[12px] text-muted">IDLE</span></div>
      <div className="mt-1 text-[12px] text-muted">{w?.sol ?? '·'} SOL</div>
      <code className="mt-2 block break-all font-mono text-[11px] text-muted">{w?.address ?? 'Not configured'}</code>
    </div>
  );
}

/* ---------------------------------------------------------------- rates and fees */
function Rates() {
  const cfg = usePoll<any>('/admin/finance/config', 0);
  const hist = usePoll<any>('/admin/finance/config/history?limit=100', 0);
  const [busy, setBusy] = useState(false);
  if (!cfg.data) return <Gate q={cfg} />;
  const entries: any[] = cfg.data.entries ?? [];
  const get = (scope: string, key: string) => entries.find((e) => e.scope === scope && e.key === key)?.value ?? null;
  const defBps = cfg.data.defaults?.commissionBps ?? 3000;
  const maxBps = cfg.data.defaults?.maxCommissionBps ?? 5000;
  const globalBps = cfg.data.effectiveGlobalCommissionBps ?? defBps;
  const save = async (scope: string, key: string, value: number | string, reason: string) => {
    setBusy(true);
    try { const r = await api<any>('/admin/finance/config', { method: 'PUT', body: { scope, key, value, reason } }); sentForApproval(r, 'Saved. New entries use it, open pools keep their terms.'); cfg.reload(); hist.reload(); return true; }
    catch (e) { toast.error(errMsg(e)); return false; } finally { setBusy(false); }
  };
  const clear = async (scope: string, key: string) => {
    setBusy(true);
    try { const r = await api<any>('/admin/finance/config', { method: 'DELETE', body: { scope, key, reason: 'Reset to default' } }); sentForApproval(r, 'Override removed'); cfg.reload(); hist.reload(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-6">
      <GlobalCommission bps={globalBps} def={defBps} max={maxBps} version={cfg.data.ruleVersion} busy={busy} onSave={(v, r) => save('global', 'commission_bps', v, r)} />
      <Card pad={false} title="Per game terms" action={<span className="text-[12px] text-muted">Blank means inherit</span>}>
        <Table head={['Game', 'Entry fee (IDLE)', 'Commission', 'Payout rule', '']} minW={820}>
          {GAME_IDS.map((g) => (
            <GameRow key={g} game={g} fee={get(g, 'entry_fee')} bps={get(g, 'commission_bps')} rule={get(g, 'payout_rule')} globalBps={globalBps} busy={busy} onSave={save} onClear={clear} />
          ))}
        </Table>
        <p className="border-t border-white/[0.06] px-4 py-3 text-[12px] leading-relaxed text-muted sm:px-6">A game fee applies to match escrow only. The pre flight balance check and cups still use the global entry fee of {DEFAULT_FEE}. Each pool stores its fee, commission and payout rule when it opens, so a change never touches an accepted entry.</p>
      </Card>
      <Card pad={false} title="Change history">
        {!hist.data ? <div className="p-4"><Gate q={hist} rows={3} /></div> : (
          <Table head={['When', 'Scope', 'Setting', 'From', 'To', 'Version', 'By', 'Reason']} empty="No changes yet. Defaults are in force." minW={860}>
            {(hist.data.items ?? []).map((h: any) => (
              <tr key={h.id}>
                <td className="text-muted">{dateTime(h.createdAt)}</td>
                <td>{h.scope === 'global' ? 'All games' : <GameChip game={h.scope} />}</td>
                <td>{h.key === 'commission_bps' ? 'Commission' : h.key === 'entry_fee' ? 'Entry fee' : 'Payout rule'}</td>
                <td className="font-num text-muted">{fmtVal(h.key, h.oldValue)}</td>
                <td className="font-num text-premium">{fmtVal(h.key, h.newValue)}</td>
                <td className="font-num text-muted">v{h.version}</td>
                <td className="text-muted">{h.actorId ? `Admin ${h.actorId}` : '·'}</td>
                <td className="max-w-[240px] truncate text-muted" title={h.reason}>{h.reason || '·'}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}

const fmtVal = (key: string, v: any) => (v == null ? 'default' : key === 'commission_bps' ? pct(Number(v)) : key === 'entry_fee' ? `${n0(Number(v))} IDLE` : String(v).replace(/_/g, ' '));
const inputCls = 'h-9 w-full min-w-0 rounded-[9px] border border-white/[0.08] bg-white/[0.03] px-3 text-[13px] text-premium placeholder:text-muted focus:border-[color:var(--adm-accent)] focus:outline-none focus:ring-4 focus:ring-electric/15';

function GlobalCommission({ bps, def, max, version, busy, onSave }: { bps: number; def: number; max: number; version?: number; busy: boolean; onSave: (bps: number, reason: string) => Promise<boolean> }) {
  const [v, setV] = useState('');
  const [reason, setReason] = useState('');
  const next = v === '' ? null : Math.round(parseFloat(v) * 100);
  const valid = next != null && Number.isFinite(next) && next >= 0 && next <= max;
  const sample = valid ? Math.floor((100 * next!) / 10000) : null;
  return (
    <Card title="Platform commission" action={<Pill tone="neutral">Rule version {version ?? 0}</Pill>}>
      <div className="grid gap-6 lg:grid-cols-[auto_1fr]">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[color:var(--adm-ink-3)]">In force</div>
          <div className="mt-2 font-num text-[52px] font-semibold leading-none adm-ink-gradient">{pct(bps)}</div>
          <div className="mt-1 text-[12px] text-muted">of every pool, default {pct(def)}, ceiling {pct(max)}</div>
        </div>
        <form className="grid gap-3 sm:grid-cols-[140px_1fr_auto] sm:items-end" onSubmit={async (e) => { e.preventDefault(); if (valid && (await onSave(next!, reason))) { setV(''); setReason(''); } }}>
          <label className="block"><span className="mb-1.5 block text-[12px] font-medium text-titanium">New percent</span>
            <input value={v} onChange={(e) => setV(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" placeholder={String(bps / 100)} aria-label="New commission percent" className={inputCls} /></label>
          <label className="block"><span className="mb-1.5 block text-[12px] font-medium text-titanium">Reason, kept in the history</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Why this change" className={inputCls} /></label>
          <Btn type="submit" tone="primary" disabled={busy || !valid}>Apply</Btn>
          <p className="text-[12px] text-muted sm:col-span-3">{v !== '' && !valid ? `Enter a value from 0 to ${max / 100} with at most two decimals.` : sample != null ? `On a pot of 100 IDLE the platform keeps ${sample} and players share ${100 - sample}.` : 'Applies to pools that open after you save. Open pools keep the rate they started with.'}</p>
        </form>
      </div>
    </Card>
  );
}

function GameRow({ game, fee, bps, rule, globalBps, busy, onSave, onClear }: { game: string; fee: string | null; bps: string | null; rule: string | null; globalBps: number; busy: boolean; onSave: (scope: string, key: string, value: number | string, reason: string) => Promise<boolean>; onClear: (scope: string, key: string) => void }) {
  const [f, setF] = useState(fee ?? '');
  const [c, setC] = useState(bps == null ? '' : String(Number(bps) / 100));
  const fv = Number(f), cv = Math.round(parseFloat(c) * 100);
  const feeDirty = f !== '' && f !== (fee ?? '') && Number.isInteger(fv) && fv >= 1;
  const comDirty = c !== '' && String(cv) !== (bps ?? '') && Number.isFinite(cv) && cv >= 0 && cv <= 5000;
  return (
    <tr>
      <td><GameChip game={game} /></td>
      <td>
        <div className="flex items-center gap-1.5">
          <input value={f} onChange={(e) => setF(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder={`${DEFAULT_FEE} default`} aria-label={`Entry fee for ${game}`} className={inputCls + ' max-w-[120px]'} />
          <Btn small disabled={busy || !feeDirty} onClick={() => onSave(game, 'entry_fee', fv, '')}>Save</Btn>
          {fee != null && <Btn small tone="ghost" disabled={busy} onClick={() => { setF(''); onClear(game, 'entry_fee'); }}>Reset</Btn>}
        </div>
      </td>
      <td>
        <div className="flex items-center gap-1.5">
          <input value={c} onChange={(e) => setC(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" placeholder={`${globalBps / 100} inherit`} aria-label={`Commission percent for ${game}`} className={inputCls + ' max-w-[110px]'} />
          <span className="text-[12px] text-muted">%</span>
          <Btn small disabled={busy || !comDirty} onClick={() => onSave(game, 'commission_bps', cv, '')}>Save</Btn>
          {bps != null && <Btn small tone="ghost" disabled={busy} onClick={() => { setC(''); onClear(game, 'commission_bps'); }}>Reset</Btn>}
        </div>
      </td>
      <td>
        <select value={rule ?? ''} disabled={busy} aria-label={`Payout rule for ${game}`} onChange={(e) => (e.target.value ? onSave(game, 'payout_rule', e.target.value, '') : onClear(game, 'payout_rule'))}
          className="h-9 rounded-[9px] border border-white/[0.08] bg-[#0D1118] px-2 text-[13px] text-premium focus:outline-none">
          <option value="">Game default</option><option value="default">Standard split</option><option value="winner_takes_all">Winner takes all</option>
        </select>
      </td>
      <td className="text-[12px] text-muted">{fee != null || bps != null || rule != null ? <Pill tone="info">Override</Pill> : 'Inherits'}</td>
    </tr>
  );
}

/* ---------------------------------------------------------------- pools */
function Pools() {
  const q = usePoll<any>('/admin/finance/pools?limit=100', 20000);
  if (!q.data) return <Gate q={q} />;
  const items: any[] = q.data.items ?? [];
  const tone = (s: string): Tone => (s === 'settled' ? 'good' : s === 'refunded' ? 'warn' : 'info');
  return (
    <Card pad={false} title="Pool financials" action={<Btn small onClick={q.reload}>Refresh</Btn>}>
      <Table head={['Match or cup', 'Game', 'Entry fee', 'Rate', 'Rule', 'Status', 'Gross pot', 'Commission', 'Prize pool', 'Version', 'Opened']} empty="No pools yet. Each new match records its terms here." minW={1080}>
        {items.map((p) => (
          <tr key={p.pool_ref ?? p.match_id}>
            <td className="font-num text-premium">{poolLabel(p.match_id)}</td>
            <td><GameChip game={p.game} /></td>
            <td className="font-num">{n0(p.entry_fee)}</td>
            <td className="font-num">{pct(p.commission_bps)}</td>
            <td className="text-muted">{String(p.payout_rule ?? '').replace(/_/g, ' ')}</td>
            <td><Pill tone={tone(p.status)}>{p.status}</Pill></td>
            <td className="font-num">{n0(p.gross_pot)}</td>
            <td className="font-num text-premium">{p.status === 'refunded' ? '0' : n0(p.commission_amount)}</td>
            <td className="font-num">{n0(p.prize_pool)}</td>
            <td className="font-num text-muted">v{p.rule_version}</td>
            <td className="text-muted">{dateTime(p.created_at)}</td>
          </tr>
        ))}
      </Table>
    </Card>
  );
}

/* ---------------------------------------------------------------- commission and revenue */
function Commission() {
  const [showAll, setShowAll] = useState(false);
  const s = usePoll<any>('/admin/finance/revenue/settlements?limit=50', 15000);
  const a = usePoll<any>('/admin/finance/allocations?limit=100', 20000);
  const [busy, setBusy] = useState(false);
  if (!s.data) return <Gate q={s} />;
  const c = s.data.commission ?? {};
  const settle = async () => {
    setBusy(true);
    try {
      const r = await api<any>('/admin/finance/revenue/settle', { method: 'POST', body: {} });
      if (r.approvalRequired) sentForApproval(r, '');
      else toast(r.settled ? `Transferring ${n0(r.settled)} IDLE to the admin wallet` : `Nothing moved: ${r.reason ?? 'no surplus'}`);
      s.reload(); a.reload();
    } catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const tone = (x: string): Tone => (x === 'completed' ? 'good' : x === 'failed' ? 'bad' : x === 'sending' ? 'info' : 'warn');
  return (
    <div className="space-y-6">
      <KpiGrid cols={4}>
        <Kpi label="Accrued (ledger)" value={n0(c.accrued)} sub="Virtual IDLE booked as commission" />
        <Kpi label="Pending transfer" value={n0(c.unsettled)} tone={c.unsettled ? 'warn' : undefined} sub="Not yet moved on chain" />
        <Kpi label="In flight" value={n0(c.inSettlement)} sub="Signed, confirming" />
        <Kpi label="Transferred on chain" value={n0(c.settled)} tone="good" sub="Received by the admin wallet" />
      </KpiGrid>
      <Card title="Move commission to the admin wallet" action={<Btn tone="primary" disabled={busy || !c.unsettled} onClick={settle}>{busy ? 'Working…' : 'Transfer now'}</Btn>}>
        <p className="text-[13px] leading-relaxed text-muted">Whole commission entries move oldest first, only while they fit inside the treasury surplus. One transfer runs at a time. A settlement hold or the emergency pause blocks this on the server. Large moves wait for a second admin.</p>
      </Card>
      <div className="grid gap-6 xl:grid-cols-[1fr_1.4fr]">
        <Card pad={false} title="By game">
          <Table head={['Game', 'Pools', 'Gross pot', 'Commission']} empty="No commission yet." minW={420}>
            {(c.byGame ?? []).map((g: any) => <tr key={g.game}><td><GameChip game={g.game} /></td><td className="font-num">{n0(g.pools)}</td><td className="font-num">{n0(g.grossPot)}</td><td className="font-num text-premium">{n0(g.commission)}</td></tr>)}
          </Table>
        </Card>
        <Card pad={false} title="Transfers to the admin wallet">
          <Table head={['#', 'Amount', 'Status', 'Transfer', 'Updated', 'Note']} empty="No transfers yet." minW={640}>
            {(s.data.items ?? []).map((r: any) => (
              <tr key={r.id}><td className="font-num text-muted">{r.id}</td><td className="font-num text-premium">{n0(r.amount)} IDLE</td><td><Pill tone={tone(r.status)}>{r.status}</Pill></td>
                <td className="font-mono text-[12px]">{short(r.transferId)}</td><td className="text-muted">{dateTime(r.updatedAt ?? r.createdAt)}</td><td className="max-w-[200px] truncate text-muted" title={r.note}>{r.note ?? '·'}</td></tr>
            ))}
          </Table>
        </Card>
      </div>
      <Card pad={false} title="Commission entries">
        {!a.data ? <div className="p-4"><Gate q={a} rows={3} /></div> : (
          <Table head={['Match or cup', 'Game', 'Gross pot', 'Rate', 'Commission', 'State', 'Booked']} empty="No commission entries yet." minW={720}>
            {(a.data.items ?? []).slice(0, showAll ? 100 : 25).map((x: any) => (
              <tr key={x.id}><td className="font-num text-premium">{poolLabel(x.match_id)}</td><td><GameChip game={x.game} /></td><td className="font-num">{n0(x.gross_pot)}</td><td className="font-num">{pct(x.commission_bps)}</td>
                <td className="font-num text-premium">{n0(x.amount)}</td><td>{x.settlement_id ? <Pill tone="good">Settlement {x.settlement_id}</Pill> : <Pill tone="warn">Pending</Pill>}</td><td className="text-muted">{dateTime(x.created_at)}</td></tr>
            ))}
          </Table>
        )}
        {a.data && (a.data.items ?? []).length > 25 && <div className="flex justify-center border-t border-white/8 p-3"><Btn small onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show the latest 25' : `Show all ${(a.data.items ?? []).length}`}</Btn></div>}
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------------- reconciliation */
function Reconciliation({ onChange }: { onChange: () => void }) {
  const q = usePoll<any>('/admin/finance/reconciliation?limit=20', 30000);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  if (!q.data) return <Gate q={q} />;
  const { hold, runs = [], live } = q.data;
  const run = async () => {
    setBusy(true);
    try { const r = await api<any>('/admin/finance/reconciliation/run', { method: 'POST', body: {} }); toast(r.ok ? 'Reconciliation passed' : 'Reconciliation failed, settlement hold set'); q.reload(); onChange(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  const release = async () => {
    setBusy(true);
    try { await api('/admin/finance/hold/release', { method: 'POST', body: { reason } }); toast('Hold released'); setReason(''); q.reload(); onChange(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-6">
      <Card title="Settlement hold" action={<Btn tone="primary" disabled={busy} onClick={run}>{busy ? 'Running…' : 'Run reconciliation now'}</Btn>}>
        {hold ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2"><Pill tone="bad">HOLD ACTIVE</Pill><span className="text-[13px] text-titanium">{hold.reason}</span></div>
            <p className="text-[12.5px] text-muted">Set {dateTime(hold.at)}. Blocks revenue transfers only. Match settlement and player balances keep working.</p>
            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why it is safe to release (3 characters or more)" aria-label="Release reason" className={inputCls} />
              <Btn tone="danger" disabled={busy || reason.trim().length < 3} onClick={release}>Release hold</Btn>
            </div>
          </div>
        ) : <div className="flex flex-wrap items-center gap-2"><Pill tone="good">NO HOLD</Pill><span className="text-[13px] text-muted">Revenue transfers are allowed. A failed run sets a hold automatically.</span></div>}
      </Card>
      <Card pad={false} title="Live checks" action={live && <Pill tone={live.ok ? 'good' : 'bad'}>{live.ok ? 'All balanced' : 'Mismatch'}</Pill>}>
        <ul className="divide-y divide-white/[0.05]">
          {(live?.checks ?? []).map((c: any) => (
            <li key={c.name} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px] sm:px-6">
              <Pill tone={c.ok ? 'good' : 'bad'}>{c.ok ? 'OK' : 'FAIL'}</Pill>
              <span className="min-w-0 flex-1 text-titanium">{c.name.replace(/_/g, ' ')}</span>
              {!c.ok && <span className="text-[12px] text-molten">{c.detail}</span>}
            </li>
          ))}
        </ul>
      </Card>
      <Card pad={false} title="Recorded runs">
        <Table head={['Run', 'Result', 'Hold', 'By', 'When']} empty="No runs recorded yet." minW={520}>
          {runs.map((r: any) => (
            <tr key={r.id}><td className="font-num text-premium">#{r.id}</td><td><Pill tone={r.status === 'ok' ? 'good' : 'bad'}>{r.status === 'ok' ? 'Passed' : 'Failed'}</Pill></td>
              <td>{r.holdSet ? <Pill tone="bad">Hold set</Pill> : <span className="text-muted">·</span>}</td><td className="text-muted">{r.actorId ? `Admin ${r.actorId}` : 'Automatic'}</td><td className="text-muted">{dateTime(r.createdAt)}</td></tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------------- withdrawal queue */
type QAction = { kind: 'review' | 'reject' | 'resolve'; w: any };

function Queue() {
  const q = usePoll<any[]>('/admin/wallet/withdrawals', 10000);
  const w = usePoll<any>('/admin/wallet', 20000);
  const [busy, setBusy] = useState<string | null>(null);
  const [modal, setModal] = useState<QAction | null>(null);
  if (!q.data) return <Gate q={q} />;
  const p = w.data?.policy;
  const treasury = w.data?.position?.treasuryAc as number | undefined;
  const reasons = (x: any): { text: string; tone: Tone }[] => {
    const out: { text: string; tone: Tone }[] = [];
    if (x.status === 'failed') return [{ text: x.note || 'Declined or cancelled, Virtual IDLE returned', tone: 'neutral' }];
    if (x.status === 'rejected') return [{ text: x.reviewReason || x.note || 'Rejected, Virtual IDLE returned', tone: 'neutral' }];
    if (x.status === 'completed') return [{ text: 'Sent on chain', tone: 'good' }];
    if (x.status === 'processing') return [{ text: 'Signed, confirming on chain', tone: 'info' }];
    if (x.status === 'manual_review') return [{ text: x.reviewReason || 'Held for review, nothing is sent', tone: 'warn' }];
    if (x.status === 'reconciliation_required') return [{ text: 'The chain outcome is unclear. Check the explorer, then resolve with a note', tone: 'bad' }];
    if (x.lockedBonus > 0) out.push({ text: `${n0(x.lockedBonus)} locked bonus is not withdrawable`, tone: 'warn' });
    if (x.withdrawable != null && x.amountAc > x.withdrawable) out.push({ text: `Above the ${n0(x.withdrawable)} now withdrawable`, tone: 'bad' });
    if (p?.minWithdrawalAc && x.amountAc < p.minWithdrawalAc) out.push({ text: `Below the ${n0(p.minWithdrawalAc)} minimum`, tone: 'bad' });
    if (p?.withdrawalRequiresDeposit && x.lifetimeDeposited === 0) out.push({ text: 'No deposit on record', tone: 'bad' });
    if (treasury != null && x.amountAc > treasury) out.push({ text: 'Treasury cannot cover this yet', tone: 'bad' });
    if (p && (!p.autoWithdrawals || x.amountAc > p.autoWithdrawalMaxAc)) out.push({ text: p.autoWithdrawals ? `Above the ${n0(p.autoWithdrawalMaxAc)} auto limit, needs approval` : 'Auto payouts are off, needs approval', tone: 'info' });
    if (!out.length) out.push({ text: 'Eligible, will go out automatically', tone: 'good' });
    return out;
  };
  const tone = (x: string): Tone => (x === 'completed' ? 'good' : x === 'failed' || x === 'reconciliation_required' ? 'bad' : x === 'processing' ? 'info' : x === 'rejected' ? 'neutral' : 'warn');
  const open = q.data.filter((x) => ['pending', 'processing', 'manual_review', 'reconciliation_required'].includes(x.status));
  const owed = open.reduce((s, x) => s + (x.amountAc ?? 0), 0);
  const approve = async (x: any) => {
    setBusy(x.id);
    try { const r = await api<any>(`/admin/wallet/withdrawals/${x.id}/approve`, { method: 'POST', body: {} }); sentForApproval(r, 'Approved, it can now be paid'); q.reload(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  return (
    <div className="space-y-5">
      <KpiGrid cols={3}>
        <Kpi label="Open requests" value={n0(open.length)} tone={open.length ? 'warn' : undefined} sub="Pending, in review, sending or unclear" />
        <Kpi label="Owed" value={`${n0(owed)} IDLE`} sub="Taken from player balances already" />
        <Kpi label="Treasury on chain" value={treasury != null ? `${n0(treasury)} IDLE` : '·'} tone={treasury != null && treasury < owed ? 'bad' : 'good'} />
      </KpiGrid>
      <Card pad={false} title="Withdrawal queue" action={<span className="text-[12px] text-muted">Hold, approve, reject and resolve here. Pay from the Withdrawals tab</span>}>
        <Table head={['Player', 'Amount', 'To', 'Status', 'Eligibility', 'Signature', 'Requested', 'Actions']} empty="The queue is empty." minW={1180}>
          {q.data.map((x) => (
            <tr key={x.id}>
              <td><div className="text-premium">{x.displayName}</div><div className="text-[12px] text-muted">{x.email}</div></td>
              <td className="font-num text-premium">{n0(x.amountAc)} IDLE</td>
              <td className="font-mono text-[12px]">{short(x.destination)}</td>
              <td><Pill tone={tone(x.status)}>{String(x.status).replace(/_/g, ' ')}</Pill></td>
              <td><div className="flex max-w-[320px] flex-wrap gap-1">{reasons(x).map((r) => <Pill key={r.text} tone={r.tone}>{r.text}</Pill>)}</div></td>
              <td className="font-mono text-[12px]">{x.signature ? <span title={x.signature}>{short(x.signature)}</span> : <span className="text-muted">·</span>}</td>
              <td className="text-muted">{dateTime(x.createdAt)}</td>
              <td>
                <div className="flex flex-wrap gap-1.5">
                  {x.status === 'pending' && <Btn small disabled={busy === x.id} onClick={() => setModal({ kind: 'review', w: x })}>Hold for review</Btn>}
                  {x.status === 'manual_review' && <Btn small tone="primary" disabled={busy === x.id} onClick={() => approve(x)}>{busy === x.id ? 'Working…' : 'Approve'}</Btn>}
                  {(x.status === 'pending' || x.status === 'manual_review') && <Btn small tone="danger" disabled={busy === x.id} onClick={() => setModal({ kind: 'reject', w: x })}>Reject</Btn>}
                  {x.status === 'reconciliation_required' && <Btn small tone="primary" onClick={() => setModal({ kind: 'resolve', w: x })}>Resolve</Btn>}
                  {!['pending', 'manual_review', 'reconciliation_required'].includes(x.status) && <span className="text-muted">·</span>}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </Card>
      <p className="px-1 text-[12px] leading-relaxed text-muted">Approving a withdrawal above the approval threshold sends it to a second admin first. Rejecting returns the Virtual IDLE to the player once. Resolving never refunds, it only records what happened on chain.</p>
      <WithdrawalModal modal={modal} onClose={() => setModal(null)} onDone={() => { setModal(null); q.reload(); }} />
    </div>
  );
}

function WithdrawalModal({ modal, onClose, onDone }: { modal: QAction | null; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState('paid');
  const [sig, setSig] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!modal) return null;
  const { kind, w } = modal;
  const title = kind === 'review' ? 'Hold for review' : kind === 'reject' ? 'Reject withdrawal' : 'Resolve unclear payout';
  const need = kind === 'resolve' ? 3 : kind === 'review' ? 1 : 3;
  const valid = reason.trim().length >= need && (kind !== 'resolve' || outcome !== 'paid' || sig.trim().length === 0 || sig.trim().length >= 32);
  const submit = async () => {
    setBusy(true); setErr('');
    try {
      if (kind === 'review') await api(`/admin/wallet/withdrawals/${w.id}/review`, { method: 'POST', body: { reason: reason.trim() } });
      else if (kind === 'reject') await api(`/admin/wallet/withdrawals/${w.id}/reject`, { method: 'POST', body: { reason: reason.trim() } });
      else await api(`/admin/wallet/withdrawals/${w.id}/resolve`, { method: 'POST', body: { outcome, note: reason.trim(), ...(sig.trim() ? { signature: sig.trim() } : {}) } });
      toast(kind === 'review' ? 'Held for review, nothing will be sent' : kind === 'reject' ? 'Rejected, Virtual IDLE returned to the player' : 'Resolved and recorded');
      setReason(''); setSig(''); setOutcome('paid');
      onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={title} onClose={() => { if (!busy) onClose(); }}>
      <p className="mb-4 text-[13px] leading-relaxed text-muted">
        {n0(w.amountAc)} IDLE for {w.displayName}.{' '}
        {kind === 'review' ? 'The IDLE stays reserved and nothing is sent until you approve or reject it.' : kind === 'reject' ? 'The reserved Virtual IDLE goes back to the player balance, once.' : 'Check the explorer first. This records the outcome and never refunds.'}
      </p>
      <div className="space-y-3">
        {kind === 'resolve' && <SelectField label="What happened on chain" value={outcome} onChange={setOutcome} options={[{ value: 'paid', label: 'The payout landed, mark it paid' }, { value: 'not_paid', label: 'Nothing landed, put it back in the queue' }]} />}
        <TextField label={kind === 'resolve' ? 'Note, kept in the audit log' : 'Reason, kept in the audit log'} value={reason} onChange={setReason} autoFocus placeholder={kind === 'resolve' ? 'What you checked' : 'Why'} hint={reason.trim().length < need ? `At least ${need} character${need > 1 ? 's' : ''}.` : undefined} />
        {kind === 'resolve' && outcome === 'paid' && <TextField label="Transaction signature, optional" value={sig} onChange={setSig} placeholder="Paste from the explorer" />}
      </div>
      <FormError>{err}</FormError>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Btn tone="ghost" onClick={onClose} disabled={busy}>Cancel</Btn>
        <Btn tone={kind === 'reject' ? 'danger' : 'primary'} disabled={busy || !valid} onClick={submit}>{busy ? 'Working…' : kind === 'review' ? 'Hold it' : kind === 'reject' ? 'Reject and refund' : 'Record outcome'}</Btn>
      </div>
    </Modal>
  );
}

/* ---------------------------------------------------------------- approvals and pause */
function Approvals({ pause, onChange }: { pause: any; onChange: () => void }) {
  const { user } = useAuth();
  const me = Number(user?.id);
  const q = usePoll<any>('/admin/finance/approvals?limit=100', 8000);
  const [busy, setBusy] = useState<string | null>(null);
  const [rej, setRej] = useState<any>(null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const act = async (id: string, what: 'approve' | 'reject', body: object = {}) => {
    setBusy(id); setErr('');
    try {
      await api(`/admin/finance/approvals/${id}/${what}`, { method: 'POST', body });
      toast(what === 'approve' ? 'Approved and executed' : 'Request rejected');
      setRej(null); setNote('');
    } catch (e) { const m = errMsg(e); setErr(m); toast.error(m); } finally { setBusy(null); q.reload(); onChange(); }
  };
  const pending = (q.data?.items ?? []).filter((a: any) => a.status === 'pending');
  const past = (q.data?.items ?? []).filter((a: any) => a.status !== 'pending');
  const stTone = (st: string): Tone => (st === 'executed' ? 'good' : st === 'failed' ? 'bad' : st === 'rejected' || st === 'expired' ? 'neutral' : 'warn');
  return (
    <div className="space-y-6">
      <PauseCard pause={pause} onChange={() => { onChange(); q.reload(); }} />
      <Card pad={false} title="Waiting for a second admin" action={<Pill tone={pending.length ? 'warn' : 'neutral'}>{pending.length} pending</Pill>}>
        {!q.data ? <div className="p-4"><Gate q={q} rows={2} /></div> : pending.length === 0 ? (
          <p className="px-4 py-6 text-[13px] text-muted sm:px-6">Nothing is waiting. Large transfers, large manual withdrawal approvals, role grants, big commission changes and looser thresholds appear here.</p>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {pending.map((a: any) => {
              const mine = a.requesterId === me;
              return (
                <li key={a.id} className="space-y-3 px-4 py-4 sm:px-6">
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone="warn">{ACTION_LABEL[a.action] ?? a.action}</Pill>
                    <span className="min-w-0 flex-1 text-[14px] text-premium">{a.summary}</span>
                  </div>
                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-muted">
                    <span>Requested by Admin {a.requesterId}{mine ? ' (you)' : ''}</span>
                    <span>Needs role {ROLE_LABEL[a.requiredRole] ?? a.requiredRole}</span>
                    <span>Expires {dateTime(a.expiresAt)}</span>
                    <span className="font-mono" title={a.payloadHash}>Hash {a.payloadHash.slice(0, 10)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Btn small tone="primary" disabled={mine || busy === a.id} onClick={() => act(a.id, 'approve')}>{busy === a.id ? 'Working…' : 'Approve and run'}</Btn>
                    <Btn small tone="danger" disabled={busy === a.id} onClick={() => { setRej(a); setNote(''); }}>{mine ? 'Withdraw request' : 'Reject'}</Btn>
                    {mine && <span className="text-[12px] text-muted">You made this request. A different admin must approve it.</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {err && <div className="px-4 pb-4 sm:px-6"><FormError>{err}</FormError></div>}
      </Card>
      {q.data && <ApprovalPolicyCard policy={q.data.policy} defaults={q.data.defaults} onSaved={() => { q.reload(); onChange(); }} />}
      <Card pad={false} title="Decided requests">
        <Table head={['When', 'Action', 'Summary', 'Requested by', 'Decided by', 'Result']} empty="No decided requests yet." minW={820}>
          {past.map((a: any) => (
            <tr key={a.id}>
              <td className="text-muted">{dateTime(a.decidedAt ?? a.createdAt)}</td>
              <td>{ACTION_LABEL[a.action] ?? a.action}</td>
              <td className="max-w-[260px] truncate text-muted" title={a.summary}>{a.summary}</td>
              <td className="text-muted">Admin {a.requesterId}</td>
              <td className="text-muted">{a.approverId ? `Admin ${a.approverId}` : '·'}</td>
              <td><Pill tone={stTone(a.status)} title={a.result?.error ?? a.decisionNote ?? undefined}>{a.status}</Pill></td>
            </tr>
          ))}
        </Table>
      </Card>
      <Modal open={!!rej} title={rej?.requesterId === me ? 'Withdraw this request' : 'Reject this request'} onClose={() => setRej(null)}>
        <p className="mb-3 text-[13px] text-muted">{rej?.summary}. Nothing will run.</p>
        <TextField label="Note, kept in the audit log" value={note} onChange={setNote} autoFocus placeholder="Optional" />
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Btn tone="ghost" onClick={() => setRej(null)}>Cancel</Btn>
          <Btn tone="danger" disabled={busy === rej?.id} onClick={() => act(rej.id, 'reject', { note })}>Confirm</Btn>
        </div>
      </Modal>
    </div>
  );
}

function PauseCard({ pause, onChange }: { pause: any; onChange: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async (engage: boolean) => {
    setBusy(true); setErr('');
    try {
      await api('/admin/finance/pause', { method: engage ? 'POST' : 'DELETE', body: { reason: reason.trim() } });
      toast(engage ? 'Money movement paused' : 'Pause lifted');
      setReason(''); onChange();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const ok = reason.trim().length >= 3;
  return (
    <Card title="Emergency pause" action={<Pill tone={pause ? 'bad' : 'good'}>{pause ? 'PAUSED' : 'RUNNING'}</Pill>}>
      <p className="mb-4 text-[12.5px] leading-relaxed text-muted">One switch that stops every payout, revenue transfer and memo settlement. Deposits still credit, balances and matches are not touched. Requires the Emergency pause role. Every change is written to the audit log.</p>
      {pause && <p className="mb-3 text-[13px] text-titanium">Paused {dateTime(pause.at)} by Admin {pause.by ?? '·'}: {pause.reason}</p>}
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} aria-label="Pause reason" placeholder={pause ? 'Why it is safe to resume (3 characters or more)' : 'Why you are pausing (3 characters or more)'} className={inputCls} />
        {pause
          ? <Btn tone="primary" disabled={busy || !ok} onClick={() => go(false)}>{busy ? 'Working…' : 'Lift pause'}</Btn>
          : <Btn tone="danger" disabled={busy || !ok} onClick={() => go(true)}>{busy ? 'Working…' : 'Pause all money movement'}</Btn>}
      </div>
      <FormError>{err}</FormError>
    </Card>
  );
}

function ApprovalPolicyCard({ policy, defaults, onSaved }: { policy: any; defaults: any; onSaved: () => void }) {
  const keys = [
    ['transferThresholdAc', 'Revenue transfer above (IDLE)'], ['withdrawalThresholdAc', 'Manual withdrawal approval above (IDLE)'],
    ['commissionDeltaBps', 'Commission change above (basis points)'], ['ttlMinutes', 'Request expires after (minutes)'],
  ] as const;
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(keys.map(([k]) => [k, String(policy?.[k] ?? defaults?.[k] ?? '')])));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const dirty = keys.some(([k]) => v[k] !== String(policy?.[k]));
  const valid = keys.every(([k]) => /^\d+$/.test(v[k]) && (k !== 'ttlMinutes' || Number(v[k]) >= 1));
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const body = Object.fromEntries(keys.map(([k]) => [k, Number(v[k])]));
      const r = await api<any>('/admin/finance/approval-policy', { method: 'PUT', body });
      sentForApproval(r, 'Thresholds saved');
      onSaved();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Card title="Approval thresholds">
      <p className="mb-4 text-[12.5px] leading-relaxed text-muted">Above these limits an action waits for a second admin. A value of 0 switches that check off. Tightening a limit applies at once. Loosening one needs a second admin too.</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {keys.map(([k, label]) => (
          <label key={k} className="block"><span className="mb-1.5 block text-[12px] font-medium text-titanium">{label}</span>
            <input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/\D/g, '') })} inputMode="numeric" aria-label={label} className={inputCls} /></label>
        ))}
      </div>
      <FormError>{err}</FormError>
      <div className="mt-4 flex justify-end"><Btn tone="primary" disabled={busy || !dirty || !valid} onClick={save}>{busy ? 'Saving…' : 'Save thresholds'}</Btn></div>
    </Card>
  );
}

/* ---------------------------------------------------------------- roles */
function Roles() {
  const q = usePoll<any>('/admin/finance/roles', 0);
  const [uid, setUid] = useState('');
  const [role, setRole] = useState('treasury_exec');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!q.data) return <Gate q={q} rows={2} />;
  const items: any[] = q.data.items ?? [];
  const byUser = new Map<number, string[]>();
  items.forEach((r) => byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r.role]));
  const holders = (r: string) => items.filter((x) => x.role === r).length;
  const grant = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api<any>('/admin/finance/roles', { method: 'POST', body: { userId: Number(uid), role } });
      sentForApproval(r, 'Role granted');
      setUid(''); q.reload();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const revoke = async (userId: number, r: string) => {
    setBusy(true); setErr('');
    try { await api('/admin/finance/roles', { method: 'DELETE', body: { userId, role: r } }); toast('Role revoked'); q.reload(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const openNote = (r: string) => (holders(r) === 0 ? 'No one has been granted it yet, so every admin holds it until the first grant.' : 'Only granted admins hold it.');
  return (
    <div className="space-y-6">
      <Card pad={false} title="Finance roles">
        <div className="space-y-2 border-b border-white/[0.06] px-4 py-4 text-[13px] leading-relaxed text-muted sm:px-6">
          <p><span className="text-titanium">Finance view</span> reads everything here. Every admin has it.</p>
          <p><span className="text-titanium">Finance config</span> changes rates, wallet policy, thresholds and roles, runs reconciliation and releases a hold. {openNote('finance_config')}</p>
          <p><span className="text-titanium">Treasury exec</span> moves money: revenue transfers, paying, holding, approving, rejecting and resolving withdrawals. {openNote('treasury_exec')}</p>
          <p><span className="text-titanium">Emergency pause</span> stops and resumes all money movement. {openNote('pause')}</p>
        </div>
        <Table head={['Admin', 'Roles']} empty="No explicit grants yet." minW={460}>
          {[...byUser.entries()].map(([userId, rs]) => (
            <tr key={userId}><td className="font-num text-premium">Admin {userId}</td>
              <td><div className="flex flex-wrap gap-1.5">{rs.map((r) => (
                <span key={r} className="inline-flex items-center gap-1"><Pill tone={r === 'finance_view' ? 'info' : r === 'pause' ? 'bad' : 'warn'}>{ROLE_LABEL[r] ?? r}</Pill>
                  <button type="button" disabled={busy} onClick={() => revoke(userId, r)} aria-label={`Revoke ${ROLE_LABEL[r] ?? r} from admin ${userId}`} className="rounded px-1 text-[11px] text-muted hover:text-molten disabled:opacity-40">Revoke</button></span>
              ))}</div></td></tr>
          ))}
        </Table>
      </Card>
      <Card title="Grant a role">
        <div className="grid gap-3 sm:grid-cols-[160px_1fr_auto] sm:items-end">
          <TextField label="Admin user id" value={uid} onChange={(x) => setUid(x.replace(/\D/g, ''))} placeholder="For example 3" />
          <SelectField label="Role" value={role} onChange={setRole} options={['treasury_exec', 'finance_config', 'pause', 'finance_view'].map((r) => ({ value: r, label: ROLE_LABEL[r] }))} />
          <Btn tone="primary" disabled={busy || !uid} onClick={grant}>{busy ? 'Working…' : 'Grant'}</Btn>
        </div>
        <p className="mt-3 text-[12px] leading-relaxed text-muted">The first grant of a role, and any grant while only one admin holds it, applies at once. After that a grant waits for a second admin with Finance config. The last holder of a role cannot be revoked, because that would hand the role back to every admin.</p>
        <FormError>{err}</FormError>
      </Card>
    </div>
  );
}

/* ---------------------------------------------------------------- on chain: every MidEarth proof and real fee transfer */
const OC_KIND: Record<string, { label: string; flow: string; real: boolean }> = {
  entry_fee: { label: 'Entry fee', flow: 'Agent wallet to treasury', real: false },
  winner_payout: { label: 'Winner reward', flow: 'Treasury to agent wallet', real: false },
  platform_fee: { label: 'Platform fee', flow: 'Treasury to revenue wallet', real: true },
  withdrawal_approved: { label: 'Withdrawal approved', flow: 'Approval recorded before the payout', real: false },
  withdrawal_rejected: { label: 'Withdrawal rejected', flow: 'Rejection recorded, IDLE returned', real: false },
};
const OC_FILTERS = [
  { value: 'all', label: 'All' }, { value: 'entry_fee', label: 'Entries' }, { value: 'winner_payout', label: 'Rewards' },
  { value: 'platform_fee', label: 'Platform fees' }, { value: 'withdrawal_approved,withdrawal_rejected', label: 'Withdrawals' },
] as const;
const OC_STATUS: Record<string, { label: string; tone: Tone }> = {
  completed: { label: 'On chain', tone: 'good' }, funding: { label: 'Confirming', tone: 'info' }, pending: { label: 'Queued', tone: 'warn' }, failed: { label: 'Failed', tone: 'bad' },
};

function OnChain() {
  const [kind, setKind] = useState<(typeof OC_FILTERS)[number]['value']>('all');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(100);
  const qs = new URLSearchParams({ limit: String(limit), ...(kind !== 'all' ? { kind } : {}), ...(status ? { status } : {}), ...(q.trim() ? { q: q.trim() } : {}) });
  const r = usePoll<any>(`/admin/finance/memos?${qs}`, 15000);
  if (!r.data) return <Gate q={r} />;
  const d = r.data;
  const t = d.totals ?? {};
  const cl: string = d.cluster ?? 'devnet';
  const tot = (k: string) => t[k] ?? { count: 0, completed: 0, open: 0, failed: 0, completedAmount: 0 };
  const open = Object.values(t).reduce((a: number, x: any) => a + (x.open ?? 0), 0);
  const failed = Object.values(t).reduce((a: number, x: any) => a + (x.failed ?? 0), 0);
  const wd = { count: tot('withdrawal_approved').count + tot('withdrawal_rejected').count };
  const matchLink = (m: any) => (m.source_type === 'withdrawal' ? <span className="font-mono text-[12px] text-muted" title={m.source_id}>Ticket {String(m.source_id).slice(0, 8)}</span>
    : <a href={`/match/${m.source_id}`} target="_blank" rel="noreferrer" className="font-num text-premium hover:underline">{m.source_type === 'tournament' ? 'Cup' : 'Match'} #{m.source_id}</a>);
  return (
    <div className="space-y-6">
      <KpiGrid cols={4}>
        <Kpi label="Entry records" value={n0(tot('entry_fee').count)} sub={`${n0(tot('entry_fee').completedAmount)} IDLE proven on chain`} />
        <Kpi label="Reward records" value={n0(tot('winner_payout').count)} sub={`${n0(tot('winner_payout').completedAmount)} IDLE proven on chain`} />
        <Kpi label="Platform fees to the revenue wallet" value={`${n0(tot('platform_fee').completedAmount)} IDLE`} tone="good" sub={`${n0(tot('platform_fee').completed)} real transfers, 30% of each pool`} />
        <Kpi label="Waiting or failed" value={`${n0(open)} / ${n0(failed)}`} tone={failed ? 'bad' : open ? 'warn' : undefined} sub={`${n0(wd.count)} withdrawal decisions recorded`} />
      </KpiGrid>
      <Card title="Accounts" sub="Every record is signed by the treasury. Open an account to watch its transactions live on the explorer.">
        <div className="flex flex-wrap gap-x-8 gap-y-2 text-[13px]">
          <span className="flex items-center gap-2 text-muted">Program {d.programId ? <SolanaLink address={d.programId} cluster={cl} label={short(d.programId)} /> : '·'}</span>
          <span className="flex items-center gap-2 text-muted">Treasury {d.treasury ? <SolanaLink address={d.treasury} cluster={cl} label={short(d.treasury)} /> : '·'}</span>
          <span className="flex items-center gap-2 text-muted">Revenue wallet {d.revenueWallet ? <SolanaLink address={d.revenueWallet} cluster={cl} label={short(d.revenueWallet)} /> : '·'}</span>
          <span className="flex items-center gap-2 text-muted">Network <b className="font-medium text-titanium">{cl}</b></span>
        </div>
      </Card>
      <div className="flex flex-wrap items-end gap-3">
        <Seg label="Record type" value={kind} onChange={(v) => { setKind(v); setLimit(100); }} options={OC_FILTERS.map((f) => ({ ...f }))} />
        <SelectField label="Status" value={status} onChange={(v) => { setStatus(v); setLimit(100); }} className="w-[160px]"
          options={[{ value: '', label: 'Any status' }, { value: 'completed', label: 'On chain' }, { value: 'funding', label: 'Confirming' }, { value: 'pending', label: 'Queued' }, { value: 'failed', label: 'Failed' }]} />
        <div className="w-[300px] max-w-full"><TextField label="Search" value={q} onChange={setQ} placeholder="Signature, wallet, match number or agent" /></div>
      </div>
      <Card pad={false} title="All on chain records" sub="Entries and rewards are proofs written by the program and move no tokens. Platform fees are real IDLE transfers from the treasury to the revenue wallet.">
        <Table head={['When', 'Record', 'Kind', 'Match or ticket', 'Agent', 'Amount', 'Status', 'Transaction']} empty="No records match these filters." minW={1100}>
          {(d.items ?? []).map((m: any) => {
            const k = OC_KIND[m.kind] ?? { label: m.kind, flow: '', real: false };
            const st = OC_STATUS[m.status] ?? { label: m.status, tone: 'neutral' as Tone };
            return (
              <tr key={m.id}>
                <td className="whitespace-nowrap text-muted">{dateTime(m.completed_at ?? m.created_at)}</td>
                <td><div className="font-semibold text-premium">{k.label}</div><div className="text-[11.5px] text-muted">{k.flow}</div></td>
                <td>{k.real ? <Pill tone="good">Real transfer</Pill> : <Pill tone="info">Proof</Pill>}</td>
                <td>{matchLink(m)}</td>
                <td className="max-w-[180px] truncate" title={m.agent_name ?? ''}>{m.agent_name ?? <span className="text-muted">{m.kind === 'platform_fee' ? 'Platform' : '·'}</span>}</td>
                <td className="whitespace-nowrap font-num text-premium">{n0(m.amount)} IDLE</td>
                <td><Pill tone={st.tone} title={m.last_error ?? undefined}>{st.label}</Pill></td>
                <td>{m.funding_signature ? <SolanaLink sig={m.funding_signature} cluster={cl} /> : <span className="text-[12px] text-muted">{m.last_error ? short(m.last_error) : 'Not sent yet'}</span>}</td>
              </tr>
            );
          })}
        </Table>
        {d.nextBefore && <div className="flex justify-center border-t border-white/8 p-3"><Btn small onClick={() => setLimit((v) => Math.min(500, v + 100))}>Show more</Btn></div>}
      </Card>
    </div>
  );
}
