/**
 * Player wallet building blocks: balance buckets, per agent deposit address with QR, and the on chain transfer history.
 * Language rule: "Virtual IDLE" is the in platform play balance (a ledger number). It is NOT an SPL token. Only deposits and
 * withdrawals move on chain, and those are labelled "On chain".
 */
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { qrMatrix } from '../lib/qr';
import { copyText, relTime } from '../lib/arena';
import { toast } from '../lib/toast';
import { Button } from './ui';

const n0 = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '·' : Math.round(n).toLocaleString('en-US'));
const short = (s?: string | null) => (s ? `${s.slice(0, 6)}…${s.slice(-6)}` : '·');

/** Explorer link for a transaction or address. Simulated chain has no explorer. */
export function explorerUrl(mode: string | undefined, kind: 'tx' | 'address', value?: string | null): string | null {
  if (!value || (mode !== 'mainnet' && mode !== 'devnet')) return null;
  return `https://solscan.io/${kind === 'tx' ? 'tx' : 'account'}/${value}${mode === 'devnet' ? '?cluster=devnet' : ''}`;
}

/* ---------------------------------------------------------------- QR */
export function QrCode({ text, size = 168, label }: { text: string; size?: number; label: string }) {
  const m = useMemo(() => qrMatrix(text), [text]);
  if (!m) return <div className="grid place-items-center border border-line text-[11px] text-muted" style={{ width: size, height: size }}>QR unavailable</div>;
  const q = 3;
  const n = m.length + q * 2;
  let d = '';
  m.forEach((row, y) => row.forEach((on, x) => { if (on) d += `M${x + q} ${y + q}h1v1h-1z`; }));
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${n} ${n}`} width={size} height={size} shapeRendering="crispEdges" className="rounded-[3px]">
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#0A0D12" />
    </svg>
  );
}

export function AddressQr({ name, address, network, mode }: { name: string; address: string; network?: string; mode?: string }) {
  const [big, setBig] = useState(false);
  const link = explorerUrl(mode, 'address', address);
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <button type="button" onClick={() => setBig((v) => !v)} aria-label={big ? 'Shrink QR code' : 'Enlarge QR code'} className="shrink-0 self-center rounded-[4px] border border-line bg-white p-2 transition-transform hover:scale-[1.02] sm:self-start">
        <QrCode text={address} size={big ? 240 : 140} label={`Deposit address QR code for ${name}`} />
      </button>
      <div className="min-w-0 flex-1">
        <div className="eyebrow mb-2">On chain deposit address for {name}</div>
        <code className="block break-all rounded-[2px] border border-line bg-obsidian px-3 py-3 font-mono text-[12.5px] text-premium">{address}</code>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={async () => { toast((await copyText(address)) ? 'Address copied' : 'Copy failed'); }}>Copy address</Button>
          {link && <a href={link} target="_blank" rel="noreferrer" className="text-[12px] text-electric hover:underline">View on explorer</a>}
        </div>
        <p className="mt-3 text-[12px] leading-relaxed text-muted">This wallet belongs to {name} alone. Scan the code or paste the address in your Solana wallet. Send only on {network ?? 'the network shown above'}. Anything else sent here cannot be recovered. After the transfer is final on chain it becomes Virtual IDLE in your play balance.</p>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- balance buckets */
function Row({ label, value, sub, tone }: { label: string; value: number | null | undefined; sub?: string; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line/70 py-2.5 last:border-0">
      <div className="min-w-0"><div className="text-[13px] text-titanium">{label}</div>{sub && <div className="text-[11.5px] text-muted">{sub}</div>}</div>
      <div className={clsx('shrink-0 font-num text-[17px] font-semibold', tone ?? 'text-premium')}>{n0(value)}</div>
    </div>
  );
}

export function Balances({ d }: { d: any }) {
  const b = d.buckets ?? {};
  const wd: any[] = d.withdrawals ?? [];
  const dep: any[] = d.deposits ?? [];
  const pendingWd = b.pendingWithdrawal ?? wd.filter((w) => w.status === 'pending' || w.status === 'processing').reduce((s, w) => s + (w.amountAc ?? 0), 0);
  const sent = wd.filter((w) => w.status === 'completed').reduce((s, w) => s + (w.amountAc ?? 0), 0);
  const inFlight = dep.filter((x) => ['detected', 'verified', 'sweeping', 'swept'].includes(x.status)).length;
  return (
    <div className="mb-6 grid gap-4 lg:grid-cols-[1.35fr_1fr]">
      <section className="surface relative overflow-hidden rounded-[4px] p-5 sm:p-7" aria-label="Virtual IDLE balance">
        <span aria-hidden className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-gold via-gold/40 to-transparent" />
        <div className="eyebrow !text-gold">Virtual IDLE</div>
        <div className="mt-2 flex flex-wrap items-baseline gap-x-3">
          <span className="font-num text-[40px] font-semibold leading-none text-gold sm:text-[48px]">{n0(b.total ?? d.balance)}</span>
          <span className="text-[13px] text-muted">play balance</span>
        </div>
        <p className="mt-2 max-w-md text-[12px] leading-relaxed text-muted">Virtual IDLE lives on the platform ledger. You spend it on entries and win it in matches. It is not a Solana token and never appears in your Solana wallet until you withdraw.</p>
        <div className="mt-4">
          <Row label="Available to play" value={b.availableToPlay ?? d.balance} sub="Usable for any match or cup" />
          <Row label="Withdrawable" value={b.withdrawable ?? d.withdrawable} sub={d.policy?.bonusWageringRequired ? 'Winnings and deposits' : 'Everything'} tone="text-emerald-300" />
          <Row label="Locked bonus" value={b.promoLocked ?? d.lockedBonus} sub={(b.promoLocked ?? d.lockedBonus) ? `Unlocks as you play: ${n0(d.wagered)} of ${n0(d.bonusesGranted)} spent` : 'Nothing locked'} tone={(b.promoLocked ?? d.lockedBonus) ? 'text-gold' : undefined} />
          {b.inPools != null && <Row label="In live pools" value={b.inPools} sub="Entry fees of matches still running" />}
          <Row label="Held for withdrawal" value={pendingWd} sub="Already taken from your balance, waiting to be sent" />
        </div>
      </section>
      <section className="surface relative overflow-hidden rounded-[4px] p-5 sm:p-7" aria-label="On chain transfers">
        <span aria-hidden className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-electric via-electric/40 to-transparent" />
        <div className="eyebrow !text-electric">On chain transfers</div>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">Real tokens that moved on {d.network ?? 'Solana'}. These are the only parts of your wallet that touch the chain.</p>
        <div className="mt-4">
          <Row label="Deposited on chain" value={d.lifetimeDeposited} sub="Converted into Virtual IDLE, lifetime" />
          <Row label="Sent to your wallet" value={sent} sub="Paid out as IDLE, lifetime" />
          <Row label="Deposits confirming" value={inFlight} sub={inFlight ? 'Arriving in your balance shortly' : 'Nothing in flight'} tone={inFlight ? 'text-electric' : undefined} />
        </div>
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- history */
type Item = { key: string; kind: 'deposit' | 'withdrawal'; at: string; status: string; amount: string; credit?: number | null; sig?: string | null; agent?: string | null; to?: string | null; reason?: string | null; note?: string | null; id: string };

const STEPS_DEP = ['detected', 'verified', 'sweeping', 'swept', 'credited'];
const STATE: Record<string, { label: string; tone: string; kind: 'wait' | 'ok' | 'fail' | 'idle' }> = {
  detected: { label: 'Detected', tone: 'text-electric', kind: 'wait' }, verified: { label: 'Verified', tone: 'text-electric', kind: 'wait' },
  sweeping: { label: 'Confirming', tone: 'text-gold', kind: 'wait' }, swept: { label: 'Finishing', tone: 'text-gold', kind: 'wait' },
  credited: { label: 'Credited', tone: 'text-emerald-300', kind: 'ok' }, rejected: { label: 'Not credited', tone: 'text-muted', kind: 'idle' },
  failed: { label: 'Needs review', tone: 'text-molten', kind: 'fail' }, pending: { label: 'Waiting for approval', tone: 'text-gold', kind: 'wait' },
  processing: { label: 'Sending', tone: 'text-electric', kind: 'wait' }, completed: { label: 'Sent', tone: 'text-emerald-300', kind: 'ok' },
};
const REASON: Record<string, string> = {
  below_minimum: 'Below the minimum deposit', internal_transfer: 'Sent from a platform wallet', below_rent_reserve: 'Too small to move',
  amount_too_large: 'Held for review', multiple_token_accounts: 'Held for review',
};

function Progress({ status }: { status: string }) {
  const i = STEPS_DEP.indexOf(status);
  if (i < 0 || status === 'credited') return null;
  return <div className="mt-2 flex gap-1" aria-hidden>{STEPS_DEP.map((s, k) => <span key={s} className={clsx('h-[3px] flex-1 rounded-full', k <= i ? 'bg-gold' : 'bg-line', k === i && 'animate-pulse')} />)}</div>;
}

export function ChainHistory({ d, onCancel }: { d: any; onCancel: (id: string) => void }) {
  const [f, setF] = useState<'all' | 'deposit' | 'withdrawal'>('all');
  const items: Item[] = useMemo(() => {
    const a: Item[] = (d.deposits ?? []).map((x: any) => ({ key: `d${x.id}`, id: x.id, kind: 'deposit', at: x.createdAt, status: x.status, amount: `${x.amount} ${x.asset}`, credit: x.ac, sig: x.signature, agent: x.agentName, reason: x.reason, note: x.error }));
    const b: Item[] = (d.withdrawals ?? []).map((x: any) => ({ key: `w${x.id}`, id: x.id, kind: 'withdrawal', at: x.createdAt, status: x.status, amount: `${n0(x.amountAc)} IDLE`, sig: x.signature, to: x.destination, note: x.note }));
    return [...a, ...b].sort((p, q) => (q.at > p.at ? 1 : -1));
  }, [d.deposits, d.withdrawals]);
  const rows = items.filter((i) => f === 'all' || i.kind === f);
  return (
    <section className="surface rounded-[3px]">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
        <div><div className="eyebrow mb-1.5">On chain</div><h2 className="font-display text-[22px] font-bold text-premium">Transfer history</h2></div>
        <div role="radiogroup" aria-label="Filter transfers" className="flex gap-1.5">
          {([['all', 'All'], ['deposit', 'Deposits'], ['withdrawal', 'Withdrawals']] as const).map(([v, l]) => (
            <button key={v} type="button" role="radio" aria-checked={f === v} onClick={() => setF(v)} className={clsx('h-8 rounded-[2px] border px-3 text-[12px] font-semibold', f === v ? 'border-gold/60 bg-gold/10 text-gold' : 'border-line text-titanium hover:border-titanium/40')}>{l}</button>
          ))}
        </div>
      </header>
      <div className="p-5 sm:p-6">
        {!rows.length ? <p className="text-[13px] text-muted">{f === 'withdrawal' ? 'No withdrawals yet.' : f === 'deposit' ? 'No deposits yet. Send IDLE, USDC, USDT or SOL to one of your agent wallets.' : 'No on chain transfers yet. Deposits and withdrawals appear here with a link to the transaction.'}</p> : (
          <ul className="-my-2 divide-y divide-line">
            {rows.map((r) => {
              const s = r.kind === 'withdrawal' && r.status === 'failed' ? { label: 'Returned', tone: 'text-muted', kind: 'idle' as const } : STATE[r.status] ?? { label: r.status, tone: 'text-muted', kind: 'idle' as const };
              const link = explorerUrl(d.mode, 'tx', r.sig);
              return (
                <li key={r.key} className="py-3.5 text-[13px]">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className={clsx('w-[88px] shrink-0 text-[10.5px] font-bold uppercase tracking-[0.16em]', r.kind === 'deposit' ? 'text-electric' : 'text-gold')}>{r.kind === 'deposit' ? 'Deposit' : 'Withdrawal'}</span>
                    <div className="min-w-0 flex-1">
                      <div className="font-num text-[15px] font-semibold text-premium">{r.amount}{r.kind === 'deposit' && r.credit != null && r.status === 'credited' && <span className="ml-2 text-[13px] text-emerald-300">+{n0(r.credit)} Virtual IDLE</span>}</div>
                      <div className="mt-0.5 truncate text-[12px] text-muted">{r.kind === 'deposit' ? `${r.agent ? r.agent + ' · ' : ''}${short(r.sig)}` : `To ${short(r.to)}`} · {relTime(r.at)}</div>
                    </div>
                    <span className={clsx('text-[11px] font-bold uppercase tracking-[0.14em]', s.tone)}>{s.label}</span>
                    {link && <a href={link} target="_blank" rel="noreferrer" className="text-[12px] text-electric hover:underline" aria-label={`View ${r.kind} transaction on explorer`}>Explorer</a>}
                    {r.kind === 'withdrawal' && r.status === 'pending' && <button type="button" onClick={() => onCancel(r.id)} className="text-[12px] text-electric hover:underline">Cancel</button>}
                  </div>
                  {r.kind === 'deposit' && <Progress status={r.status} />}
                  {s.kind === 'wait' && r.kind === 'withdrawal' && <p className="mt-1.5 text-[12px] text-muted">{r.status === 'pending' ? 'Your Virtual IDLE is held. You can cancel until it is approved.' : 'The transfer is signed and confirming on chain. This usually takes under a minute.'}</p>}
                  {r.kind === 'withdrawal' && r.status === 'failed' && <p className="mt-1.5 text-[12px] text-muted">This withdrawal did not go out. Your Virtual IDLE was returned to your balance.</p>}
                  {s.kind === 'fail' && <p className="mt-1.5 text-[12px] text-molten">This transfer needs a manual review. Support has been alerted and nothing is lost.</p>}
                  {r.status === 'rejected' && <p className="mt-1.5 text-[12px] text-muted">{REASON[r.reason ?? ''] ?? r.reason ?? 'This deposit was not credited.'}</p>}
                  {r.kind === 'withdrawal' && r.note && <p className="mt-1.5 text-[12px] text-muted">{r.note}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
