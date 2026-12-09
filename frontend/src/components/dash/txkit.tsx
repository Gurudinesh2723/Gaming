/** Shared transaction primitives for the player dashboard and the admin console: Solana logo, explorer links, signed amounts. */
import clsx from 'clsx';

export function SolanaLogo({ className = 'size-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 397.7 311.7" className={className} aria-label="Solana" role="img">
      <defs>
        <linearGradient id="sol-g" x1="360.88" y1="351.46" x2="141.21" y2="-69.29" gradientUnits="userSpaceOnUse" gradientTransform="matrix(1 0 0 -1 0 314)">
          <stop offset="0" stopColor="#00FFA3" /><stop offset="1" stopColor="#DC1FFF" />
        </linearGradient>
      </defs>
      <path fill="url(#sol-g)" d="M64.6 237.9a13 13 0 0 1 9.2-3.8h317.4c5.8 0 8.7 7 4.6 11.1l-62.7 62.7a13 13 0 0 1-9.2 3.8H6.5c-5.8 0-8.7-7-4.6-11.1zM64.6 3.8A13.2 13.2 0 0 1 73.8 0h317.4c5.8 0 8.7 7 4.6 11.1l-62.7 62.7a13 13 0 0 1-9.2 3.8H6.5c-5.8 0-8.7-7-4.6-11.1zM333.1 120.1a13 13 0 0 0-9.2-3.8H6.5c-5.8 0-8.7 7-4.6 11.1l62.7 62.7a13 13 0 0 0 9.2 3.8h317.4c5.8 0 8.7-7 4.6-11.1z" />
    </svg>
  );
}

export type SolCluster = 'mainnet' | 'devnet' | 'testnet' | 'sim' | string | null | undefined;
const q = (c: SolCluster) => (c === 'devnet' ? '?cluster=devnet' : c === 'testnet' ? '?cluster=testnet' : '');
/** Official Solana Explorer deep links. Returns null for the simulated chain (no real transaction exists to open). */
export function explorerTx(sig: string | null | undefined, cluster?: SolCluster) { return sig && cluster !== 'sim' ? `https://explorer.solana.com/tx/${sig}${q(cluster)}` : null; }
export function explorerAddress(addr: string | null | undefined, cluster?: SolCluster) { return addr && cluster !== 'sim' ? `https://explorer.solana.com/address/${addr}${q(cluster)}` : null; }
export const shortSig = (s: string, n = 6) => (s.length > n * 2 + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);

/** A link that opens the transaction on the Solana Explorer in a new tab, with the Solana logo. */
export function SolanaLink({ sig, address, cluster, label, className }: { sig?: string | null; address?: string | null; cluster?: SolCluster; label?: string; className?: string }) {
  const href = sig ? explorerTx(sig, cluster) : explorerAddress(address, cluster);
  const text = label ?? shortSig((sig ?? address) || '');
  if (!href) return <span className={clsx('inline-flex items-center gap-1.5 font-mono text-[12px] text-muted', className)} title="Simulated network: no real transaction"><SolanaLogo className="size-3.5 opacity-50" />{text}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={clsx('inline-flex items-center gap-1.5 font-mono text-[12px] text-gold-300 hover:underline', className)} title="Open on Solana Explorer">
      <SolanaLogo className="size-3.5" />{text}<span aria-hidden>↗</span>
    </a>
  );
}

/** Signed number: green with + for inflow, red with − for outflow. */
export function SignedAmount({ value, unit, className, digits = 0 }: { value: number; unit?: string; className?: string; digits?: number }) {
  const pos = value > 0, neg = value < 0;
  const body = Math.abs(value).toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });
  return <span className={clsx('font-num tabular-nums font-semibold', pos && 'text-emerald-400', neg && 'text-red-400', !pos && !neg && 'text-muted', className)}>{pos ? '+' : neg ? '−' : ''}{body}{unit ? ` ${unit}` : ''}</span>;
}
