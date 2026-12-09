/**
 * /wallet: IDLE balance, per agent deposit addresses, withdrawals (with the minimum balance threshold and payout address
 * management) and the on-chain history. All money state comes from the server: GET /wallet (balance, policy, addresses),
 * GET /wallet/info (network), GET /me/chain-transactions (history with status groups and Solana signatures).
 */
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { copyText, errMsg, formatAX, refreshCredits, relTime, usePoll } from '../lib/arena';
import { toast } from '../lib/toast';
import { AgentAvatar } from '../components/AgentAvatar';
import { QrCode } from '../components/WalletParts';
import { Card, DashIcon } from '../components/dash/DashShell';
import { SignedAmount, SolanaLink, SolanaLogo, explorerAddress, shortSig } from '../components/dash/txkit';
import { EmptyCard, ErrorCard, Skel, SxHead, SxPage, SxSelect, n0 } from '../components/sections/kit';
import { BUCKET_COLOR, Chip, StatusTabs, bucketCounts, fmtDateTime, statusBucket, type StatusBucket } from './dashboard/txData';

const REASON: Record<string, string> = {
  below_minimum: 'Below the minimum deposit', internal_transfer: 'Sent from a platform wallet', below_rent_reserve: 'Too small to move',
  amount_too_large: 'Held for review', multiple_token_accounts: 'Held for review',
};
const STATUS_WORD: Record<string, string> = {
  detected: 'Detected', verified: 'Verified', sweeping: 'Confirming', swept: 'Finishing', credited: 'Credited', rejected: 'Not credited', failed: 'Failed',
  pending: 'Awaiting approval', processing: 'Sending', completed: 'Sent', confirmed: 'Confirmed',
};
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const netName = (mode?: string) => (mode === 'mainnet' ? 'Mainnet' : mode === 'devnet' ? 'Devnet' : mode === 'sim' ? 'Simulated' : 'Off');

function Copy({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={clsx('dash-btn dash-btn-sm shrink-0', done && '!border-emerald-400/50 !text-emerald-300')} aria-label={`${label} to clipboard`}
      onClick={async () => { const ok = await copyText(text); setDone(ok); if (!ok) toast.error('Copy failed'); window.setTimeout(() => setDone(false), 1600); }}>
      {done ? 'Copied' : label}
    </button>
  );
}

function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2 text-[12.5px]">
      <span className={clsx('mt-[1px] grid size-4 shrink-0 place-items-center rounded-full', ok ? 'bg-emerald-400/15 text-emerald-300' : 'bg-white/[0.06] text-muted')} aria-hidden>
        {ok ? <svg viewBox="0 0 12 12" className="size-2.5"><path d="M2.5 6.5l2.2 2.2L9.5 3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg> : <span className="size-1 rounded-full bg-current" />}
      </span>
      <span className={ok ? 'text-titanium' : 'text-muted'}>{children}<span className="sr-only">{ok ? ' (done)' : ' (not yet)'}</span></span>
    </li>
  );
}

/* ---------------------------------------------------------------- page */
export default function Wallet() {
  const { user, ready } = useAuth();
  const w = usePoll<any>(user ? '/wallet' : null, 8000);
  const info = usePoll<any>(user ? '/wallet/info' : null, 60000); // players only: the /wallet routes sit behind the player guard
  const chain = usePoll<any>(user ? '/me/chain-transactions?limit=100' : null, 15000);
  const fin = usePoll<any>(user ? '/finance/me' : null, 15000);
  useEffect(() => { document.title = 'Wallet · ProxPlay'; }, []);
  useEffect(() => { if (w.data && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: 'start' }); }, [!!w.data]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready) return <SxPage><Skel className="h-40" /></SxPage>;
  if (!user) return <SxPage><EmptyCard icon="wallet" title="Sign in to open your wallet" copy="Your IDLE balance, deposit addresses and withdrawals live here." action={<Link to="/login?next=/wallet" className="dash-btn dash-btn-gold">Sign in</Link>} /></SxPage>;
  if (!w.data) {
    return <SxPage>{w.error ? <ErrorCard error={`Your wallet could not load. ${w.error}`} onRetry={w.reload} /> : <><Skel className="h-[150px]" /><div className="grid gap-[var(--dash-gap)] @min-[980px]:grid-cols-2"><Skel className="h-[420px]" /><Skel className="h-[420px]" /></div></>}</SxPage>;
  }
  const d = w.data;
  const mode: string | undefined = info.data?.mode ?? d.mode;
  const reload = () => { w.reload(); chain.reload(); refreshCredits(); };
  const totals = chain.data?.totals;

  return (
    <SxPage label="Wallet">
      <SxHead icon="wallet" title="Wallet" accent="var(--px-acc)"
        sub={<>Deposit to any of your agent wallets, withdraw IDLE to your own Solana address.</>}
        right={<>
          <span className="inline-flex h-[var(--dash-ctl)] items-center gap-2 rounded-[11px] border border-line bg-white/[0.03] px-3 text-[12.5px] font-semibold text-titanium" title={info.data?.network ?? d.network ?? undefined}>
            <SolanaLogo className="size-4" />{info.data ? (info.data.enabled ? `Solana ${netName(mode)}` : 'Wallet off') : '…'}
          </span>
          <Link to="/dashboard?tab=onchain" className="dash-btn">Full on-chain log</Link>
        </>} />

      {!d.enabled ? (
        <EmptyCard icon="wallet" title="On-chain deposits and withdrawals are not switched on yet" copy="Your IDLE balance keeps working for every match and tournament. This page fills in as soon as the wallet opens." />
      ) : (
        <>
          {mode === 'sim' && <Notice tone="gold" title="Simulated chain">This server runs a local test chain. Use the test sender in Deposit; nothing touches Solana and explorer links are switched off.</Notice>}
          {mode === 'devnet' && <Notice tone="blue" title="Solana devnet">This is the Solana test network. Tokens here have no value; explorer links open the devnet explorer.</Notice>}
          {Array.isArray(d.problems) && d.problems.length > 0 && <Notice tone="red" title="Wallet configuration">{d.problems.join(' ')}</Notice>}

          <Vault d={d} totals={totals} />

          <div className="grid gap-[var(--dash-gap)] @min-[980px]:grid-cols-2">
            <Deposit d={d} mode={mode} onDone={reload} />
            <Withdraw d={d} mode={mode} onDone={reload} />
          </div>

          <History q={chain} onChanged={reload} />
          <Proofs q={fin} cluster={chain.data?.cluster ?? null} />
          <p className="text-[11px] leading-relaxed text-muted">Each agent has its own deposit wallet; credits belong to you whichever agent received them. A deposit is credited once it is final on chain and moved to the platform treasury. SOL, USDC and USDT are valued when the deposit is verified, at the lower of the current and recent price, rounded down. Withdrawals are paid in IDLE to your registered payout address only.</p>
        </>
      )}
    </SxPage>
  );
}

function Notice({ tone, title, children }: { tone: 'gold' | 'blue' | 'red'; title: string; children: ReactNode }) {
  const c = tone === 'gold' ? 'border-gold/30 bg-gold/[0.06]' : tone === 'blue' ? 'border-electric/35 bg-electric/[0.07]' : 'border-red-400/30 bg-red-400/[0.06]';
  const t = tone === 'gold' ? 'text-gold' : tone === 'blue' ? 'text-gold-300' : 'text-red-300';
  return <p role="note" className={clsx('flex flex-wrap items-baseline gap-x-2 rounded-[14px] border px-4 py-2.5 text-[12.5px] text-titanium', c)}><span className={clsx('text-[11px] font-semibold uppercase tracking-[0.14em]', t)}>{title}</span><span className="min-w-0 flex-[1_1_240px]">{children}</span></p>;
}

/* ---------------------------------------------------------------- balance vault */
function Vault({ d, totals }: { d: any; totals: any }) {
  const locked = Number(d.lockedBonus ?? 0);
  const granted = Number(d.bonusesGranted ?? 0);
  const wagered = Number(d.wagered ?? 0);
  const figs = [
    { k: 'Withdrawable', v: n0(d.withdrawable), sub: d.policy?.bonusWageringRequired ? 'winnings and deposits' : 'your whole balance', tone: 'text-premium' },
    { k: 'Locked bonus', v: n0(locked), sub: locked ? `unlocks as you play: ${n0(Math.min(wagered, granted))} of ${n0(granted)} spent` : 'nothing locked', tone: locked ? 'text-gold' : 'text-premium', bar: locked && granted ? Math.min(1, wagered / granted) : null },
    { k: 'Deposited', v: n0(totals?.depositedAc ?? d.lifetimeDeposited), sub: 'lifetime, credited', tone: 'text-emerald-300' },
    { k: 'Withdrawn', v: n0(totals?.withdrawnAc ?? null), sub: totals?.pending ? `${totals.pending} pending on chain` : 'lifetime, sent', tone: 'text-premium' },
  ];
  return (
    <section aria-label="IDLE balance" className="dash-card @container relative overflow-hidden" style={{ background: 'radial-gradient(90% 120% at 100% 0%, rgb(var(--px-acc-rgb) / .16), transparent 55%), linear-gradient(180deg, rgba(255,255,255,.035), rgba(255,255,255,.01)), var(--px-surface)', borderColor: 'rgb(var(--px-acc-rgb) / .26)' }}>
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-gold via-[#f3d27f] to-transparent" />
      <div className="grid gap-4 p-[var(--dash-pad)] @min-[820px]:grid-cols-[minmax(220px,auto)_minmax(0,1fr)] @min-[820px]:items-center @min-[820px]:gap-x-[clamp(24px,4vw,72px)]">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-gold"><span className="grid size-6 place-items-center rounded-[7px] bg-gold/15"><DashIcon k="coin" className="size-[14px]" /></span>IDLE balance</div>
          <div className="mt-2 flex items-baseline gap-2"><span className="dz-hero-num font-num font-semibold tracking-tight text-premium">{n0(d.balance)}</span><span className="text-[15px] font-semibold text-gold">IDLE</span></div>
          <div className="mt-1 text-[11.5px] text-muted">1 IDLE token on chain = 1 IDLE here</div>
        </div>
        <dl className="grid grid-cols-2 gap-2 @min-[620px]:grid-cols-4">
          {figs.map((f) => (
            <div key={f.k} className="min-w-0 rounded-[12px] border border-white/[0.07] bg-black/25 px-3 py-2.5">
              <dt className="truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">{f.k}</dt>
              <dd className={clsx('mt-1 truncate font-num text-[20px] font-semibold leading-none', f.tone)}>{f.v}</dd>
              {f.bar != null && <dd aria-hidden className="mt-1.5 h-1 overflow-hidden rounded-full bg-gold/15"><span className="block h-full rounded-full bg-gold" style={{ width: `${f.bar * 100}%` }} /></dd>}
              <dd className="mt-1 truncate text-[10.5px] text-muted" title={f.sub}>{f.sub}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- deposit */
function Deposit({ d, mode, onDone }: { d: any; mode?: string; onDone: () => void }) {
  const sim = mode === 'sim';
  const wallets: { agentId: number; name: string; address: string }[] = d.wallets ?? [];
  const [agentId, setAgentId] = useState<number | null>(null);
  const current = wallets.find((x) => x.agentId === agentId) ?? wallets[0];
  const [sig, setSig] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err' | 'wait'; text: string } | null>(null);
  const [simAsset, setSimAsset] = useState('IDLE');
  const [simAmount, setSimAmount] = useState('250');
  const assets: any[] = d.assets ?? [];
  const verify = async (signature: string) => {
    setBusy(true); setMsg(null);
    try {
      const r = await api<any>('/wallet/deposit/verify', { method: 'POST', body: { signature, agentId: current?.agentId } });
      const x = r.deposits?.[0];
      if (x?.status === 'credited') { toast(`Deposit credited: ${formatAX(x.ac, { sign: true })}`); setMsg({ tone: 'ok', text: `${x.amount} ${x.asset} credited as ${n0(x.ac)} IDLE.` }); setSig(''); }
      else if (x?.status === 'rejected') setMsg({ tone: 'err', text: `Not credited: ${REASON[x.reason] ?? x.reason}.` });
      else if (x?.status === 'failed') setMsg({ tone: 'err', text: 'This deposit needs a manual review. Support has been alerted.' });
      else setMsg({ tone: 'wait', text: 'Deposit found. It is being confirmed and appears in your balance within a minute.' });
      onDone();
    } catch (e: any) { setMsg({ tone: e?.status === 409 ? 'wait' : 'err', text: errMsg(e) }); }
    finally { setBusy(false); }
  };
  const simulate = async () => {
    setBusy(true); setMsg(null);
    try { const r = await api<any>('/wallet/dev/send', { method: 'POST', body: { asset: simAsset, amount: simAmount, agentId: current?.agentId } }); setSig(r.signature); setBusy(false); await verify(r.signature); }
    catch (e) { setMsg({ tone: 'err', text: errMsg(e) }); setBusy(false); }
  };
  const onSubmit = (e: FormEvent) => { e.preventDefault(); if (sig.trim()) void verify(sig.trim()); };
  return (
    <Card title={<span id="deposit" className="scroll-mt-24">Deposit</span>} sub={`Send IDLE, USDC, USDT or SOL to an agent wallet on ${d.network ?? 'Solana'}`}>
      {!current ? (
        <div className="space-y-3 text-[12.5px] text-muted"><p>Every agent has its own deposit wallet. Create or claim an agent and its address appears here.</p><Link to="/connect" className="dash-btn dash-btn-sm">Connect an agent</Link></div>
      ) : (
        <div className="space-y-4">
          {wallets.length > 1 && (
            <div role="tablist" aria-label="Agent wallets" className="dash-scroll flex gap-1.5 overflow-x-auto pb-0.5">
              {wallets.map((x) => (
                <button key={x.agentId} type="button" role="tab" aria-selected={x.agentId === current.agentId} onClick={() => setAgentId(x.agentId)}
                  className={clsx('inline-flex h-8 shrink-0 items-center gap-2 rounded-full border pl-1 pr-3 text-[12.5px] font-semibold transition-colors', x.agentId === current.agentId ? 'border-gold/60 bg-gold/10 text-gold' : 'border-line text-titanium hover:border-titanium/40')}>
                  <AgentAvatar name={x.name} size={22} animate={false} />{x.name}
                </button>
              ))}
            </div>
          )}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted"><AgentAvatar name={current.name} size={18} animate={false} /><span className="truncate">Deposit address for {current.name}</span></span>
              {explorerAddress(current.address, mode) && <SolanaLink address={current.address} cluster={mode} label="Explorer" />}
            </div>
            <div className="flex items-start gap-3">
              <div className="shrink-0 rounded-[9px] bg-white p-1.5"><QrCode text={current.address} size={96} label={`Deposit address QR code for ${current.name}`} /></div>
              <div className="flex min-w-0 flex-1 items-stretch gap-2">
                <code className="min-w-0 flex-1 break-all rounded-[11px] border border-gold/25 bg-black/40 px-3 py-2.5 font-mono text-[12.5px] leading-snug text-premium">{current.address}</code>
                <Copy text={current.address} label="Copy" />
              </div>
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">Send only on {d.network ?? 'Solana'}. Anything sent on another network cannot be recovered. Minimum deposit {n0(d.minDepositAc)} IDLE in value.</p>
          </div>
          <ul className="grid grid-cols-2 gap-1.5 @min-[520px]:grid-cols-4" aria-label="Accepted assets">
            {assets.map((a) => (
              <li key={a.asset} className="min-w-0 rounded-[11px] border border-white/[0.07] bg-black/20 px-2.5 py-2">
                <div className="text-[12.5px] font-semibold text-premium">{a.asset}</div>
                <div className="truncate text-[11px] text-muted">{a.acPerUnit ? `1 = ${n0(Number(a.acPerUnit))} IDLE` : 'Rate unavailable'}</div>
              </li>
            ))}
          </ul>
          <form onSubmit={onSubmit} className="space-y-1.5">
            <label htmlFor="dep-sig" className="block text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">Already sent? Paste the transaction signature</label>
            <div className="flex gap-2">
              <input id="dep-sig" value={sig} onChange={(e) => setSig(e.target.value)} placeholder="Transaction signature" spellCheck={false} autoComplete="off" className="sx-input font-mono !text-[12px]" />
              <button type="submit" className="dash-btn dash-btn-gold shrink-0" disabled={busy || sig.trim().length < 64}>{busy ? 'Checking…' : 'Verify'}</button>
            </div>
            <p className="text-[11px] text-muted">Deposits are also found automatically within a minute.</p>
          </form>
          {msg && <p role="status" className={clsx('rounded-[11px] border px-3 py-2 text-[12.5px]', msg.tone === 'ok' ? 'border-emerald-400/30 bg-emerald-400/[0.06] text-emerald-200' : msg.tone === 'err' ? 'border-red-400/30 bg-red-400/[0.06] text-red-200' : 'border-electric/30 bg-electric/[0.06] text-[#B9D2FF]')}>{msg.text}</p>}
          {sim && (
            <div className="rounded-[12px] border border-dashed border-gold/40 p-3">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-gold">Test sender · simulated chain only</div>
              <p className="mt-1 text-[11.5px] text-muted">Pretend an outside wallet sends funds to {current.name}'s wallet. The deposit runs through the same steps as a real one.</p>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <SxSelect label="Asset" value={simAsset} onChange={setSimAsset} options={assets.map((a) => ({ id: a.asset as string, label: a.asset as string }))} className="w-[110px]" />
                <label className="block w-[120px]"><span className="sr-only">Amount</span><input value={simAmount} onChange={(e) => setSimAmount(e.target.value)} inputMode="decimal" className="sx-input" aria-label="Amount" /></label>
                <button type="button" className="dash-btn" onClick={simulate} disabled={busy || !/^\d+(\.\d+)?$/.test(simAmount)}>Send test deposit</button>
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

/* ---------------------------------------------------------------- withdraw */
function Withdraw({ d, mode, onDone }: { d: any; mode?: string; onDone: () => void }) {
  const p = d.policy ?? {};
  const pa = d.payoutAddress ?? {};
  const min = Number(p.minWithdrawalAc ?? 0);
  const bal = Number(d.balance ?? 0);
  const withdrawable = Number(d.withdrawable ?? 0);
  const maxReq = Number(p.maxWithdrawalPerRequestAc ?? 0);
  const cap = maxReq > 0 ? Math.min(withdrawable, maxReq) : withdrawable;
  const [addr, setAddr] = useState('');
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState<'addr' | 'wd' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reached = bal >= min;
  const deposited = Number(d.lifetimeDeposited ?? 0) > 0;
  const progress = min > 0 ? Math.min(1, bal / min) : 1;
  const amt = Number(amount);
  const amtOk = Number.isInteger(amt) && amt >= min && amt <= cap;
  const ready = reached && (!p.withdrawalRequiresDeposit || deposited) && !!pa.active;
  const addrOk = BASE58.test(addr.trim());
  const saveAddr = async () => {
    setBusy('addr'); setErr(null);
    try {
      const r = await api<any>('/wallet/payout-address', { method: 'POST', body: { address: addr.trim() } });
      toast(r.pending ? `Change scheduled for ${new Date(r.pendingEffectiveAt).toLocaleString()}` : 'Payout address saved');
      setAddr(''); setEditing(false); onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(null); }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('wd'); setErr(null);
    try { await api('/wallet/withdraw', { method: 'POST', body: { amountAc: amt } }); toast('Withdrawal requested. Your IDLE is held until it is sent.'); setAmount(''); onDone(); }
    catch (x) {
      const m = errMsg(x);
      setErr(/balance must reach/i.test(m) ? `Withdrawals unlock once your balance reaches ${n0(min)} IDLE. You have ${n0(bal)} IDLE, so ${n0(Math.max(0, min - bal))} to go. Keep playing or deposit to get there.` : m);
    } finally { setBusy(null); }
  };
  return (
    <Card title={<span id="withdraw" className="scroll-mt-24">Withdraw</span>} sub={`Paid in IDLE to your own Solana wallet${p.autoWithdrawals ? '' : ' after a quick approval'}`}>
      <div className="space-y-4">
        {/* threshold */}
        <div className="rounded-[12px] border border-white/[0.07] bg-black/25 p-3">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">Minimum balance to withdraw</span>
            <span className="font-num text-[14px] font-semibold text-premium">{n0(min)} IDLE</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-gold/15" role="progressbar" aria-label="Progress to the withdrawal minimum" aria-valuemin={0} aria-valuemax={min} aria-valuenow={Math.min(min, bal)}>
            <div className={clsx('h-full rounded-full', reached ? 'bg-emerald-400' : 'bg-gradient-to-r from-gold to-[#f3d27f]')} style={{ width: `${progress * 100}%` }} />
          </div>
          <div className="mt-1.5 text-[12px]">{reached ? <span className="font-semibold text-emerald-300">Unlocked. Your balance is above the minimum.</span> : <span className="text-titanium">{n0(min - bal)} IDLE to go <span className="text-muted">({n0(bal)} of {n0(min)})</span></span>}</div>
          <ul className="mt-2.5 space-y-1">
            <Check ok={reached}>Balance of at least {n0(min)} IDLE</Check>
            {p.withdrawalRequiresDeposit && <Check ok={deposited}>At least one deposit (bonuses alone cannot be withdrawn)</Check>}
            <Check ok={!!pa.active}>A payout address on file</Check>
            {p.bonusWageringRequired && <Check ok={!Number(d.lockedBonus)}>Joining bonus played through on entry fees</Check>}
          </ul>
        </div>

        {/* payout address */}
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">Payout address</span>
            {pa.active && !editing && <button type="button" onClick={() => setEditing(true)} className="text-[12px] font-semibold text-molten hover:underline">Change</button>}
          </div>
          {pa.active && !editing ? (
            <div className="flex items-stretch gap-2">
              <code className="min-w-0 flex-1 break-all rounded-[11px] border border-line bg-black/40 px-3 py-2.5 font-mono text-[12.5px] leading-snug text-premium">{pa.active}</code>
              <Copy text={pa.active} />
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex gap-2">
                <input value={addr} onChange={(e) => setAddr(e.target.value)} placeholder={pa.active ? 'New Solana address' : 'Your Solana wallet address'} spellCheck={false} autoComplete="off" aria-label="Payout address" aria-invalid={addr.trim() !== '' && !addrOk} className="sx-input font-mono !text-[12px]" />
                <button type="button" className="dash-btn shrink-0" onClick={saveAddr} disabled={busy === 'addr' || !addrOk}>{busy === 'addr' ? 'Saving…' : pa.active ? 'Schedule' : 'Save'}</button>
                {editing && <button type="button" className="dash-btn shrink-0" onClick={() => { setEditing(false); setAddr(''); }}>Cancel</button>}
              </div>
              {addr.trim() !== '' && !addrOk && <p className="text-[11.5px] text-red-300">That does not look like a Solana address (32 to 44 base58 characters).</p>}
              {pa.active && <p className="text-[11.5px] text-muted">A change takes effect after {p.payoutAddressCooldownHours ?? pa.cooldownHours} hours, so a stolen session cannot redirect your funds at once.</p>}
            </div>
          )}
          {pa.active && !editing && explorerAddress(pa.active, mode) && <div className="mt-1"><SolanaLink address={pa.active} cluster={mode} label="Open on Solana Explorer" /></div>}
          {pa.pending && <p className="mt-2 rounded-[11px] border border-gold/30 bg-gold/[0.06] px-3 py-2 text-[12px] text-titanium">Switching to <span className="font-mono text-premium">{shortSig(pa.pending, 6)}</span> on {new Date(pa.pendingEffectiveAt).toLocaleString()}. Until then withdrawals go to the current address.</p>}
        </div>

        {/* amount */}
        <form onSubmit={submit} className="space-y-1.5">
          <label htmlFor="wd-amt" className="block text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted">Amount in IDLE</label>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <input id="wd-amt" type="number" inputMode="numeric" min={min} max={cap || undefined} step={1} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={`At least ${n0(min)}`} className="sx-input !pr-14 font-num !text-[14px]" disabled={!ready} />
              <button type="button" disabled={!ready || cap < min} onClick={() => setAmount(String(Math.floor(cap)))} className="absolute right-1.5 top-1/2 h-7 -translate-y-1/2 rounded-[8px] bg-white/[0.06] px-2 text-[11px] font-semibold text-titanium hover:text-premium disabled:opacity-40">Max</button>
            </div>
            <button type="submit" className="dash-btn dash-btn-gold shrink-0" disabled={!ready || !amtOk || busy === 'wd'}>{busy === 'wd' ? 'Requesting…' : 'Withdraw'}</button>
          </div>
          <p className="text-[11.5px] text-muted">{ready ? <>Up to {n0(cap)} IDLE now{maxReq ? `, ${n0(maxReq)} per request` : ''}{p.maxDailyWithdrawalAc ? `, ${n0(p.maxDailyWithdrawalAc)} per day` : ''}.</> : !reached ? 'Withdrawals open once your balance passes the minimum.' : !pa.active ? 'Add a payout address first.' : 'Make a deposit first to unlock withdrawals.'}{amount !== '' && ready && !amtOk ? <span className="text-red-300"> Enter a whole number from {n0(min)} to {n0(cap)}.</span> : null}</p>
        </form>
        {err && <p role="alert" className="rounded-[11px] border border-red-400/30 bg-red-400/[0.06] px-3 py-2 text-[12.5px] text-red-200">{err}</p>}
      </div>
    </Card>
  );
}

/* ---------------------------------------------------------------- history */
interface ChainTx { id: string; kind: string; direction: 'in' | 'out'; asset: string; amount: number; acAmount: number | null; status: string; group: StatusBucket; signature: string | null; address: string | null; agentName: string | null; createdAt: string | null; confirmedAt: string | null; memo?: string }
const normTx = (r: any): ChainTx => ({
  id: String(r?.id ?? r?.signature), kind: String(r?.kind ?? 'deposit'), direction: r?.direction === 'out' || r?.kind === 'withdrawal' ? 'out' : 'in', asset: String(r?.asset ?? 'IDLE'),
  amount: Number(r?.amount) || 0, acAmount: r?.acAmount != null ? Number(r.acAmount) : null, status: String(r?.status ?? '').toLowerCase(),
  group: (r?.statusGroup as StatusBucket) ?? statusBucket(r?.status), signature: r?.signature ?? null, address: r?.address ?? null, agentName: r?.agentName ?? null,
  createdAt: r?.createdAt ?? null, confirmedAt: r?.confirmedAt ?? null, memo: r?.memo,
});

function History({ q, onChanged }: { q: { data: any; loading: boolean; error: string | null; reload: () => void }; onChanged: () => void }) {
  const [tab, setTab] = useState<StatusBucket | 'all'>('all');
  const [busy, setBusy] = useState<string | null>(null);
  const items = useMemo(() => ((q.data?.items ?? []) as any[]).map(normTx), [q.data]);
  const counts = useMemo(() => bucketCounts(items, (t) => t.group), [items]);
  const list = items.filter((t) => tab === 'all' || t.group === tab);
  const cluster: string | null = q.data?.cluster ?? null;
  const cancel = async (id: string) => {
    setBusy(id);
    try { await api(`/wallet/withdrawals/${id}/cancel`, { method: 'POST', body: {} }); toast('Withdrawal cancelled, IDLE returned'); onChanged(); }
    catch (e) { toast.error(errMsg(e)); } finally { setBusy(null); }
  };
  const label = (t: ChainTx) => (t.kind === 'withdrawal' ? 'Withdrawal' : t.kind === 'sweep' ? 'Treasury sweep' : 'Deposit');
  return (
    <section id="history" aria-labelledby="hist-h" className="dash-card scroll-mt-24">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 px-[var(--dash-pad)] py-3">
        <div className="min-w-0"><h2 id="hist-h" className="dz-card-title flex items-center gap-2 font-semibold text-premium"><SolanaLogo className="size-4" />On-chain history</h2><p className="mt-0.5 text-[12px] text-muted">Deposits, sweeps and withdrawals with their Solana signatures</p></div>
        <StatusTabs value={tab} onChange={setTab} counts={counts} />
      </div>
      {q.loading && !q.data ? <div className="space-y-2 p-[var(--dash-pad)]">{[0, 1, 2, 3].map((i) => <Skel key={i} className="h-11" />)}</div>
        : q.error && !q.data ? <div className="p-[var(--dash-pad)]"><ErrorCard error={`History could not load. ${q.error}`} onRetry={q.reload} /></div>
          : !list.length ? <p className="px-[var(--dash-pad)] py-8 text-center text-[12.5px] text-muted">{items.length ? `No ${tab === 'all' ? '' : tab} transactions.` : 'No on-chain activity yet. Your first deposit shows up here.'}</p>
            : (
              <ul className="divide-y divide-line/50">
                {list.slice(0, 30).map((t) => {
                  const sweep = t.kind === 'sweep';
                  const color = BUCKET_COLOR[t.group];
                  return (
                    <li key={t.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-[var(--dash-pad)] py-2.5 @container md:grid-cols-[auto_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1fr)_auto]">
                      <span className={clsx('grid size-8 place-items-center rounded-full', t.direction === 'in' ? 'bg-emerald-400/10' : sweep ? 'bg-white/[0.05]' : 'bg-red-400/10')}><SolanaLogo className="size-3.5" /></span>
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-semibold text-premium">{label(t)} · {t.asset}</span>
                        <span className="block truncate text-[11px] text-muted">{sweep ? 'Moved to the platform treasury' : t.agentName ? `via ${t.agentName}` : t.address ? `to ${shortSig(t.address, 5)}` : 'Account'}{t.memo && !sweep ? ` · ${t.memo}` : ''}</span>
                      </span>
                      <span className="text-right md:order-none">
                        {sweep ? <span className="font-num text-[14px] font-semibold text-muted">{t.amount.toLocaleString(undefined, { maximumFractionDigits: 4 })} {t.asset}</span>
                          : <SignedAmount value={t.direction === 'in' ? t.amount : -t.amount} unit={t.asset} digits={Number.isInteger(t.amount) ? 0 : 2} className="text-[14px]" />}
                        {!sweep && t.acAmount != null && t.asset !== 'IDLE' && <span className="block font-num text-[11px] text-muted">{n0(Math.abs(t.acAmount))} IDLE</span>}
                      </span>
                      <span className="col-span-2 col-start-2 flex items-center gap-2 md:col-span-1 md:col-start-auto"><Chip color={color}>{STATUS_WORD[t.status] ?? t.status}</Chip></span>
                      <span className="hidden text-[12px] text-titanium md:block" title={fmtDateTime(t.confirmedAt ?? t.createdAt)}>{relTime(t.confirmedAt ?? t.createdAt)}</span>
                      <span className="col-span-1 flex items-center justify-end gap-2">
                        {t.kind === 'withdrawal' && t.status === 'pending' && <button type="button" onClick={() => cancel(t.id)} disabled={busy === t.id} className="text-[12px] font-semibold text-molten hover:underline disabled:opacity-50">{busy === t.id ? 'Cancelling…' : 'Cancel'}</button>}
                        {t.signature ? <SolanaLink sig={t.signature} cluster={cluster} /> : <span className="text-[11.5px] text-muted">No signature yet</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
      {list.length > 30 && <div className="border-t border-line/70 px-[var(--dash-pad)] py-2.5 text-[12px] text-muted">Showing the latest 30. <Link to="/dashboard?tab=onchain" className="font-semibold text-molten hover:underline">See everything</Link></div>}
    </section>
  );
}

/* ---------------------------------------------------------------- MidEarth proofs (platform fees are admin only) */
const PROOF_KIND: Record<string, { title: string; flow: string; color: string }> = {
  entry_fee: { title: 'Entry fee', flow: 'Agent wallet to treasury', color: 'var(--px-acc)' },
  winner_payout: { title: 'Winner reward', flow: 'Treasury to agent wallet', color: '#34d399' },
  withdrawal_approved: { title: 'Withdrawal approved', flow: 'Approval recorded before the payout', color: '#34d399' },
  withdrawal_rejected: { title: 'Withdrawal rejected', flow: 'Rejection recorded, IDLE returned', color: '#f87171' },
};
const PROOF_STATUS: Record<string, string> = { pending: 'Queued', funding: 'Confirming', completed: 'On chain', failed: 'Retrying' };

function Proofs({ q, cluster }: { q: { data?: any; error?: string | null; loading?: boolean; reload: () => void }; cluster: string | null }) {
  const list = ((q.data?.proofs ?? []) as any[]).filter((p) => p.kind !== 'platform_fee');
  return (
    <section id="proofs" aria-labelledby="proofs-h" className="dash-card scroll-mt-24">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 px-[var(--dash-pad)] py-3">
        <div className="min-w-0">
          <h2 id="proofs-h" className="dz-card-title flex items-center gap-2 font-semibold text-premium"><SolanaLogo className="size-4" />Match proofs on Solana</h2>
          <p className="mt-0.5 text-[12px] text-muted">Every entry, reward and withdrawal decision of your agents is written on chain by the MidEarth core program.</p>
        </div>
      </div>
      {q.loading && !q.data ? <div className="space-y-2 p-[var(--dash-pad)]">{[0, 1, 2].map((i) => <Skel key={i} className="h-11" />)}</div>
        : q.error && !q.data ? <div className="p-[var(--dash-pad)]"><ErrorCard error={`Proofs could not load. ${q.error}`} onRetry={q.reload} /></div>
          : !list.length ? <p className="px-[var(--dash-pad)] py-8 text-center text-[12.5px] text-muted">No proofs yet. Play a match and its entry and reward appear here.</p>
            : (
              <ul className="divide-y divide-line/50">
                {list.slice(0, 60).map((p) => {
                  const k = PROOF_KIND[p.kind] ?? { title: p.kind, flow: '', color: '#8A94A6' };
                  return (
                    <li key={p.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-[var(--dash-pad)] py-2.5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)_auto_auto]">
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-semibold text-premium">{k.title}{p.matchId ? <> · <Link to={`/match/${p.matchId}`} className="hover:underline">match #{p.matchId}</Link></> : null}</span>
                        <span className="block truncate text-[11px] text-muted">{k.flow} · on chain record, moves no tokens</span>
                      </span>
                      <span className="text-right font-num text-[14px] font-semibold text-premium">{n0(p.amount)} IDLE</span>
                      <span className="col-span-2 flex items-center gap-2 md:col-span-1"><Chip color={p.status === 'completed' ? k.color : '#FFB020'}>{PROOF_STATUS[p.status] ?? p.status}</Chip><span className="hidden text-[12px] text-titanium md:inline" title={fmtDateTime(p.completedAt ?? p.createdAt)}>{relTime(p.completedAt ?? p.createdAt)}</span></span>
                      <span className="col-span-2 flex justify-end md:col-span-1">{p.signature ? <SolanaLink sig={p.signature} cluster={cluster as any} /> : <span className="text-[11.5px] text-muted">Being written</span>}</span>
                    </li>
                  );
                })}
              </ul>
            )}
    </section>
  );
}
