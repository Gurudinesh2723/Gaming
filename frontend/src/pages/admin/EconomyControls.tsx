/**
 * Platform economy controls: commission, game entry fee, prize split (top 3), joining bonus and withdrawal minimum, edited
 * live by the admin.
 * Every control shows the live value, a draft with an exact preview (same integer maths as the server), and saves through a
 * confirmation. Changes apply to new matches and new accounts only and are written to the audit log.
 */
import { useEffect, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { api } from '../../lib/api';
import { errMsg, usePoll } from '../../lib/arena';
import { toast } from '../../lib/toast';
import { ConfirmDialog } from '../../components/ui';
import { ago, Btn, Card, n0, Skel } from './adminKit';

type Key = 'commission' | 'fee' | 'bonus' | 'minwd' | 'split' | 'agents';
const ACTION: Record<Key, string> = { commission: 'settings.commission', fee: 'settings.entry_fee', bonus: 'settings.joining_bonus', minwd: 'wallet.policy', split: 'settings.payout_split', agents: 'settings.max_agents' };

/** Server maths: commission = floor(pot x round(pct x 10) / 1000); the top 3 get the admin's split, remainder to 1st. */
const commissionOf = (pot: number, pct: number) => Math.floor((pot * Math.round(pct * 10)) / 1000);
function podium(pot: number, split: number[]) {
  const s = split.map((f) => Math.floor((pot * f) / 100));
  s[0] += pot - s.reduce((a, b) => a + b, 0);
  return s;
}
const splitOk = (a: number[]) => a.length === 3 && a.every((x) => Number.isInteger(x) && x > 0) && a[0] >= a[1] && a[1] >= a[2] && a[0] + a[1] + a[2] === 100;
const PLACES = ['1st', '2nd', '3rd'];

/** The prize split for the top 3: three whole percentages, 1st at least 2nd at least 3rd, adding up to 100. */
function SplitTile({ now, draft, setDraft, preview, last, onSave, busy }: {
  now: number[]; draft: string[]; setDraft: (v: string[]) => void; preview: ReactNode; last?: { actor: string; createdAt: string } | null; onSave: () => void; busy: boolean;
}) {
  const n = draft.map(Number);
  const valid = draft.every((x) => x !== '') && splitOk(n);
  const dirty = valid && n.some((x, i) => x !== now[i]);
  const total = n.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
  const fmt = (a: number[]) => a.map((x) => `${x}%`).join(' / ');
  return (
    <div className={clsx('adm-inset flex min-w-0 flex-col p-4 transition-colors md:col-span-2 2xl:col-span-4', dirty && '!border-molten/40 !bg-molten/[0.04]')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="adm-label">Prize split, top 3</div>
          <div className="mt-1.5 font-num text-[24px] font-semibold leading-none text-premium">{fmt(now)}</div>
          <p className="mt-2 max-w-[640px] text-[12px] leading-relaxed text-muted">Global. Used by every tournament and championship and by free for all matches with 5 or more players. Only 1st, 2nd and 3rd are paid; 1v1 and smaller matches stay winner takes all.</p>
        </div>
        {dirty ? <span className="rounded-full bg-molten/15 px-2 py-0.5 font-num text-[11px] font-semibold text-[var(--px-acc-hi)]">{fmt(now)} → {fmt(n)}</span>
          : <span className="rounded-full bg-white/[0.05] px-2 py-0.5 text-[11px] text-muted">Live</span>}
      </div>
      <div className="mt-3.5 flex flex-wrap items-center gap-3">
        {PLACES.map((label, i) => (
          <div key={label} className="flex items-center gap-2">
            <label className="text-[12px] text-titanium" htmlFor={`ec-split-${i}`}>{label}</label>
            <div className="relative w-[92px] shrink-0">
              <input id={`ec-split-${i}`} inputMode="numeric" value={draft[i]} aria-invalid={!valid}
                onChange={(e) => setDraft(draft.map((x, k) => (k === i ? e.target.value.replace(/[^\d]/g, '') : x)))}
                className={clsx('adm-input adm-num pr-8', !valid && '!border-molten/60')} />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted">%</span>
            </div>
          </div>
        ))}
        <span className={clsx('font-num text-[12px]', total === 100 ? 'text-emerald-300' : 'text-danger')}>Total {total}%</span>
      </div>
      {!valid && <p role="alert" className="mt-2 text-[12px] text-danger">Three whole percentages, each above 0, 1st at least 2nd at least 3rd, adding up to 100.</p>}
      <div className="mt-3 rounded-[10px] bg-black/25 px-3 py-2.5 text-[12.5px] leading-relaxed text-titanium">{preview}</div>
      <div className="mt-3 flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted">{last ? `Changed ${ago(last.createdAt)} by ${last.actor}` : 'Not changed from the console yet'}</span>
        {dirty && <Btn small tone="ghost" onClick={() => setDraft(now.map(String))}>Reset</Btn>}
        <Btn small tone="primary" disabled={busy || !dirty} onClick={onSave}>Save</Btn>
      </div>
    </div>
  );
}

function Tile({ k, title, unit, now, draft, setDraft, valid, hint, min, max, step, slider, preview, last, onSave, busy }: {
  k: Key; title: string; unit: string; now: number; draft: string; setDraft: (v: string) => void; valid: boolean; hint: string; min: number; max: number; step: number;
  slider?: boolean; preview: ReactNode; last?: { actor: string; createdAt: string; before: any } | null; onSave: () => void; busy: boolean;
}) {
  const v = Number(draft);
  const dirty = valid && v !== now;
  const fmt = (x: number) => (unit === '%' ? `${x}%` : `${n0(x)} ${unit}`);
  return (
    <div className={clsx('adm-inset flex min-w-0 flex-col p-4 transition-colors', dirty && '!border-molten/40 !bg-molten/[0.04]')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="adm-label">{title}</div>
          <div className="mt-1.5 font-num text-[24px] font-semibold leading-none text-premium">{fmt(now)}</div>
        </div>
        {dirty ? <span className="rounded-full bg-molten/15 px-2 py-0.5 font-num text-[11px] font-semibold text-[var(--px-acc-hi)]">{fmt(now)} → {fmt(v)}</span>
          : <span className="rounded-full bg-white/[0.05] px-2 py-0.5 text-[11px] text-muted">Live</span>}
      </div>
      <div className="mt-3.5 flex items-center gap-3">
        <label className="sr-only" htmlFor={`ec-${k}`}>{title} ({unit})</label>
        <div className="relative w-[124px] shrink-0">
          <input id={`ec-${k}`} inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value.replace(/[^\d.]/g, ''))} aria-invalid={!valid}
            className={clsx('adm-input adm-num pr-12', !valid && '!border-molten/60')} />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted">{unit}</span>
        </div>
        {slider ? <input type="range" aria-label={`${title} slider`} min={min} max={max} step={step} value={valid ? v : now} onChange={(e) => setDraft(e.target.value)} className="min-w-0 flex-1 accent-[var(--px-acc)]" />
          : <span className="text-[11.5px] text-muted">{hint}</span>}
      </div>
      {!valid && <p role="alert" className="mt-2 text-[12px] text-danger">{hint}</p>}
      <div className="mt-3 flex-1 rounded-[10px] bg-black/25 px-3 py-2.5 text-[12.5px] leading-relaxed text-titanium">{preview}</div>
      <div className="mt-3 flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted" title={last ? `${last.actor}, ${new Date(last.createdAt).toLocaleString('en-GB')}` : undefined}>
          {last ? `Changed ${ago(last.createdAt)} by ${last.actor}` : 'Not changed from the console yet'}
        </span>
        {dirty && <Btn small tone="ghost" onClick={() => setDraft(String(now))}>Reset</Btn>}
        <Btn small tone="primary" disabled={busy || !dirty} onClick={onSave}>Save</Btn>
      </div>
    </div>
  );
}

const REV_STATUS: Record<string, { label: string; cls: string }> = {
  remove: { label: 'Will be lowered', cls: 'bg-molten/15 text-danger' },
  nothing_left: { label: 'Bonus already spent', cls: 'bg-white/[0.05] text-muted' },
  skip_live_match: { label: 'Skipped: match running', cls: 'bg-titanium/10 text-titanium' },
  skip_open_withdrawal: { label: 'Skipped: withdrawal open', cls: 'bg-titanium/10 text-titanium' },
};

/**
 * Brings owners who joined under a higher bonus down to the current one. Only the unspent part of the extra bonus is removed:
 * deposits and winnings are never touched. Preview first (nothing is written), then apply exactly what was previewed.
 */
function BonusReversal({ bonus, onDone }: { bonus: number; onDone?: () => void }) {
  const [plan, setPlan] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setLoading(true);
    try { setPlan(await api(`/admin/settings/joining-bonus/reversal?target=${bonus}`)); } catch (x) { toast.error(errMsg(x)); } finally { setLoading(false); }
  };
  useEffect(() => { setPlan(null); }, [bonus]);
  const applyIt = async () => {
    setBusy(true);
    try {
      const r: any = await api('/admin/settings/joining-bonus/reversal', { method: 'POST', body: { confirm: true, target: bonus, expectedTotal: plan.totals.toRemove } });
      toast(`${n0(r.removed)} IDLE of unspent joining bonus removed from ${n0(r.owners)} owner${r.owners === 1 ? '' : 's'}.`);
      setAsk(false); onDone?.(); await load();
    } catch (x: any) {
      toast.error(errMsg(x));
      setAsk(false); await load();
    } finally { setBusy(false); }
  };
  const t = plan?.totals;
  const rows: any[] = plan?.rows ?? [];
  return (
    <div className="adm-inset mt-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="adm-label">Owners who joined under a higher bonus</div>
          <p className="mt-2 max-w-[720px] text-[12px] leading-relaxed text-muted">
            Lowers them to the current <b className="font-num text-[color:var(--adm-idle)]">{n0(bonus)} IDLE</b> joining bonus. Only bonus they have not played with yet is removed. Deposits and winnings are never touched, no balance goes below zero, and owners with a match running or a withdrawal open are skipped. Preview first: nothing changes until you apply.
          </p>
        </div>
        <Btn small tone="ghost" disabled={loading} onClick={load}>{plan ? 'Refresh preview' : 'Preview'}</Btn>
      </div>
      {loading && !plan && <Skel className="mt-3 h-[90px]" />}
      {plan && (
        rows.length === 0 ? <p className="mt-3 text-[12.5px] text-titanium">Nobody holds more joining bonus than {n0(bonus)} IDLE. Nothing to do.</p> : (
          <>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 rounded-[10px] bg-black/25 px-3 py-2.5 text-[12.5px] text-titanium">
              <span>To remove <b className="font-num text-danger">{n0(t.toRemove)} IDLE</b></span>
              <span>Owners lowered <b className="font-num text-premium">{n0(t.removeCount)}</b></span>
              <span>Skipped for now <b className="font-num text-premium">{n0(t.skipped)}</b></span>
              <span>Bonus already spent <b className="font-num text-premium">{n0(t.nothingLeft)}</b></span>
            </div>
            <div className="mt-3 max-h-[360px] overflow-auto">
              <table className="w-full min-w-[640px] text-left text-[12.5px]">
                <thead className="sticky top-0 bg-[#0d1017] text-[11px] uppercase tracking-wide text-muted">
                  <tr><th className="py-2 pr-3 font-medium">Owner</th><th className="py-2 pr-3 text-right font-medium">Joined with</th><th className="py-2 pr-3 text-right font-medium">Balance</th><th className="py-2 pr-3 text-right font-medium">Remove</th><th className="py-2 pr-3 text-right font-medium">New balance</th><th className="py-2 font-medium">Status</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.userId} className="border-t border-line/60">
                      <td className="max-w-[220px] py-2 pr-3"><div className="truncate text-premium">{r.name}</div>{r.agents.length > 0 && <div className="truncate text-[11px] text-muted">{r.agents.join(', ')}</div>}</td>
                      <td className="py-2 pr-3 text-right font-num">{n0(r.granted - r.alreadyRemoved)}</td>
                      <td className="py-2 pr-3 text-right font-num">{n0(r.balance)}</td>
                      <td className={clsx('py-2 pr-3 text-right font-num', r.remove > 0 ? 'text-danger' : 'text-muted')}>{r.remove > 0 ? `−${n0(r.remove)}` : '0'}</td>
                      <td className="py-2 pr-3 text-right font-num text-premium">{n0(r.newBalance)}</td>
                      <td className="py-2"><span className={clsx('whitespace-nowrap rounded-full px-2 py-0.5 text-[11px]', REV_STATUS[r.status]?.cls)}>{REV_STATUS[r.status]?.label ?? r.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex justify-end">
              <Btn small tone="primary" disabled={busy || t.toRemove === 0} onClick={() => setAsk(true)}>Apply to {n0(t.removeCount)} owner{t.removeCount === 1 ? '' : 's'}</Btn>
            </div>
          </>
        )
      )}
      <ConfirmDialog open={ask} accent="gold" busy={busy} confirmLabel="Remove unspent bonus" onCancel={() => setAsk(false)} onConfirm={applyIt}
        title={t ? `Remove ${n0(t.toRemove)} IDLE of unspent joining bonus from ${n0(t.removeCount)} owner${t.removeCount === 1 ? '' : 's'}?` : ''}
        body="Each owner gets one ledger entry, Joining bonus lowered, and the change is written to the audit log. Deposits and winnings stay. If any balance moved since this preview, nothing is applied and you get a fresh preview." />
    </div>
  );
}

export default function EconomyControls({ history, onSaved }: { history?: any[]; onSaved?: () => void }) {
  const e = usePoll<any>('/admin/settings/economy', 30000);
  const d = e.data;
  const cur = { commission: Number(d?.commissionPct), fee: Number(d?.entryFee), bonus: Number(d?.joiningBonus), minwd: Number(d?.minWithdrawalAc), agents: Number(d?.maxAgentsPerUser) };
  const curSplit: number[] = Array.isArray(d?.payoutSplitPct) ? d.payoutSplitPct.map(Number) : [50, 30, 20];
  const [v, setV] = useState({ commission: '', fee: '', bonus: '', minwd: '', agents: '' });
  const [sp, setSp] = useState<string[]>(['50', '30', '20']);
  const [ask, setAsk] = useState<null | Key>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (d) setV({ commission: String(d.commissionPct ?? ''), fee: String(d.entryFee ?? ''), bonus: String(d.joiningBonus ?? ''), minwd: d.minWithdrawalAc != null ? String(d.minWithdrawalAc) : '', agents: String(d.maxAgentsPerUser ?? '') });
    if (d && Array.isArray(d.payoutSplitPct)) setSp(d.payoutSplitPct.map(String));
  }, [d?.commissionPct, d?.joiningBonus, d?.entryFee, d?.minWithdrawalAc, d?.maxAgentsPerUser, d?.payoutSplitPct?.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const n = { commission: Number(v.commission), fee: Number(v.fee), bonus: Number(v.bonus), minwd: Number(v.minwd), agents: Number(v.agents) };
  const ok = {
    commission: v.commission !== '' && Number.isFinite(n.commission) && n.commission >= 0 && n.commission <= 50 && Math.abs(n.commission * 10 - Math.round(n.commission * 10)) < 1e-9,
    fee: v.fee !== '' && Number.isInteger(n.fee) && n.fee >= 1 && n.fee <= 10000,
    bonus: v.bonus !== '' && Number.isInteger(n.bonus) && n.bonus >= 0 && n.bonus <= 1_000_000,
    minwd: v.minwd !== '' && Number.isInteger(n.minwd) && n.minwd >= 1,
    agents: v.agents !== '' && Number.isInteger(n.agents) && n.agents >= 1 && n.agents <= 100,
  };
  const set = (k: Key) => (x: string) => setV((o) => ({ ...o, [k]: x }));
  const pct = ok.commission ? n.commission : cur.commission;
  const fee = ok.fee ? n.fee : cur.fee;
  const pot2 = 2 * fee, c2 = commissionOf(pot2, pct);
  const split = splitOk(sp.map(Number)) ? sp.map(Number) : curSplit;
  const pot6 = 6 * fee, c6 = commissionOf(pot6, pct), p6 = podium(pot6 - c6, split);
  const pot16 = 16 * fee, c16 = commissionOf(pot16, pct), p16 = podium(pot16 - c16, split);
  const last = (k: Key) => (history ?? []).find((h) => h.action === ACTION[k] && (k !== 'minwd' || h.after?.minWithdrawalAc != null)) ?? null;
  const nSplit = sp.map(Number);

  const save = async () => {
    if (!ask) return;
    setBusy(true);
    try {
      if (ask === 'commission') await api('/admin/settings/commission', { method: 'PUT', body: { pct: n.commission } });
      else if (ask === 'bonus') await api('/admin/settings/joining-bonus', { method: 'PUT', body: { amount: n.bonus } });
      else if (ask === 'fee') await api('/admin/settings/entry-fee', { method: 'PUT', body: { amount: n.fee } });
      else if (ask === 'split') await api('/admin/settings/payout-split', { method: 'PUT', body: { split: nSplit } });
      else if (ask === 'agents') await api('/admin/settings/max-agents', { method: 'PUT', body: { max: n.agents } });
      else await api('/admin/wallet/policy', { method: 'PUT', body: { minWithdrawalAc: n.minwd } });
      toast({ commission: `Commission set to ${n.commission}%. It applies to new matches.`, bonus: `Joining bonus set to ${n0(n.bonus)} IDLE. It applies to new accounts.`, fee: `Entry fee set to ${n0(n.fee)} IDLE. It applies to new matches.`, minwd: `Withdrawal minimum set to ${n0(n.minwd)} IDLE.`, split: `Prize split set to ${nSplit.join(' / ')}. It applies to new matches, tournaments and championships.`, agents: `Each account can now have up to ${n.agents} agents.` }[ask]);
      setAsk(null); e.reload(); onSaved?.();
    } catch (x) { toast.error(errMsg(x)); } finally { setBusy(false); }
  };
  const titles: Record<Key, string> = {
    commission: `Change commission from ${cur.commission}% to ${n.commission}%?`, fee: `Change the entry fee from ${n0(cur.fee)} to ${n0(n.fee)} IDLE?`,
    bonus: `Change the joining bonus from ${n0(cur.bonus)} to ${n0(n.bonus)} IDLE?`, minwd: `Change the withdrawal minimum from ${n0(cur.minwd)} to ${n0(n.minwd)} IDLE?`,
    split: `Change the prize split from ${curSplit.join(' / ')} to ${nSplit.join(' / ')}?`,
    agents: `Change agents per account from ${cur.agents} to ${n.agents}?`,
  };
  const bodies: Record<Key, string> = {
    commission: 'Matches already running keep the old rate. Every new match uses the new one. The change is recorded in the audit log.',
    fee: 'Matches already running keep the old fee. Every new match charges the new one per agent. The change is recorded in the audit log.',
    bonus: 'Only accounts created from now on receive the new amount. Existing balances do not change unless you lower them below, with a preview first.',
    minwd: 'Owners need at least this balance to request a withdrawal. Requests already queued are not affected.',
    split: 'Matches, tournaments and championships already open keep the split they started with. Every new one pays its top 3 with the new split. The change is recorded in the audit log.',
    agents: 'Accounts above a lowered limit keep the agents they have but cannot connect more until they are under it. The change is recorded in the audit log.',
  };

  return (
    <Card title="Economy controls" sub="Live platform rules. Changes apply to new matches and new accounts only, and are audited."
      action={d && <span className="flex items-center gap-2 text-[12px] text-muted"><span className="size-1.5 rounded-full bg-emerald-400" aria-hidden />Live values</span>}>
      {!d ? (e.loading ? <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skel key={i} className="h-[210px]" />)}</div>
        : <p className="text-[13px] text-danger">Controls are unavailable: {e.error}</p>) : (
        <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-4">
          <Tile k="commission" title="Commission" unit="%" now={cur.commission} draft={v.commission} setDraft={set('commission')} valid={ok.commission} hint="0 to 50, whole or one decimal" min={0} max={50} step={0.5} slider
            last={last('commission')} busy={busy} onSave={() => setAsk('commission')}
            preview={<>Taken when the match starts. On a 1v1 pot of <b className="font-num text-premium">{n0(pot2)}</b> the house keeps <b className="font-num text-[var(--px-acc-hi)]">{n0(c2)}</b> and the winner receives <b className="font-num text-emerald-300">{n0(pot2 - c2)}</b>. Draws and aborted matches refund every entry in full, the commission included.</>} />
          <Tile k="fee" title="Game entry fee" unit="IDLE" now={cur.fee} draft={v.fee} setDraft={set('fee')} valid={ok.fee} hint="Whole number, 1 to 10,000" min={1} max={10000} step={1}
            last={last('fee')} busy={busy} onSave={() => setAsk('fee')}
            preview={<>1v1: pot <b className="font-num text-premium">{n0(pot2)}</b>, winner gets <b className="font-num text-emerald-300">{n0(pot2 - c2)}</b>. Six player FFA: pot <b className="font-num text-premium">{n0(pot6)}</b>, top three get <b className="font-num text-emerald-300">{p6.map(n0).join(' / ')}</b>, house <b className="font-num text-[var(--px-acc-hi)]">{n0(c6)}</b>.</>} />
          <Tile k="bonus" title="Joining bonus" unit="IDLE" now={cur.bonus} draft={v.bonus} setDraft={set('bonus')} valid={ok.bonus} hint="Whole number, 0 to 1,000,000" min={0} max={1_000_000} step={1}
            last={last('bonus')} busy={busy} onSave={() => setAsk('bonus')}
            preview={ok.bonus ? <>Every new account starts with <b className="font-num text-[color:var(--adm-idle)]">{n0(n.bonus)} IDLE</b>, enough for <b className="font-num text-premium">{n0(fee ? Math.floor(n.bonus / fee) : 0)}</b> match entries at the current fee.</> : 'Enter a whole number.'} />
          <Tile k="minwd" title="Withdrawal minimum" unit="IDLE" now={cur.minwd} draft={v.minwd} setDraft={set('minwd')} valid={ok.minwd} hint="Whole number, at least 1" min={1} max={1_000_000} step={1}
            last={last('minwd')} busy={busy} onSave={() => setAsk('minwd')}
            preview={ok.minwd ? <>An owner needs a balance of at least <b className="font-num text-[color:var(--adm-idle)]">{n0(n.minwd)} IDLE</b> to request a withdrawal. That is <b className="font-num text-premium">{n0(fee ? Math.ceil(n.minwd / Math.max(1, pot2 - c2 - fee)) : 0)}</b> net 1v1 wins from zero.</> : 'Enter a whole number of at least 1.'} />
          <Tile k="agents" title="Agents per account" unit="agents" now={cur.agents} draft={v.agents} setDraft={set('agents')} valid={ok.agents} hint="Whole number, 1 to 100" min={1} max={100} step={1}
            last={last('agents')} busy={busy} onSave={() => setAsk('agents')}
            preview={ok.agents ? <>One email account can connect up to <b className="font-num text-premium">{n0(n.agents)}</b> agent{n.agents === 1 ? '' : 's'}, all sharing its balance. The joining bonus is paid once per account.</> : 'Enter a whole number from 1 to 100.'} />
          <SplitTile now={curSplit} draft={sp} setDraft={setSp} last={last('split')} busy={busy} onSave={() => setAsk('split')}
            preview={<>16 agent championship, pot <b className="font-num text-premium">{n0(pot16)}</b>: commission <b className="font-num text-[var(--px-acc-hi)]">{n0(c16)}</b> goes to revenue when it starts, then 1st <b className="font-num text-emerald-300">{n0(p16[0])}</b>, 2nd <b className="font-num text-emerald-300">{n0(p16[1])}</b>, 3rd <b className="font-num text-emerald-300">{n0(p16[2])}</b>, everyone else nothing. House entrants are skipped: their share goes to the next agent up.</>} />
        </div>
      )}
      {d && Number.isFinite(cur.bonus) && <BonusReversal bonus={cur.bonus} onDone={onSaved} />}
      <ConfirmDialog open={ask != null} accent="gold" busy={busy} confirmLabel="Apply change" onCancel={() => setAsk(null)} onConfirm={save} title={ask ? titles[ask] : ''} body={ask ? bodies[ask] : ''} />
    </Card>
  );
}
