/**
 * Payment provider registry (process wide singletons: the mock keeps its payments in memory).
 *  mock      working HMAC signed provider, only outside production (sim and dev)
 *  coinflow  HIDDEN by default (descoped 2026-11-20; funding is Solana wallet deposits only). Only with COINFLOW_ENABLED=1 is
 *            it listed or reachable at checkout and webhook; even then it is a skeleton (NOT_CONFIGURED / NOT_IMPLEMENTED,
 *            see coinflow.ts). Hidden, it answers 404 "Unknown payment provider" like any provider that does not exist.
 */
import type { PaymentProvider } from './types.js';
import { MockProvider } from './mock.js';
import { CoinflowProvider } from './coinflow.js';

let mock: MockProvider | null = null;
let coinflow: CoinflowProvider | null = null;

export const mockEnabled = () => process.env.NODE_ENV !== 'production' && process.env.PAYMENT_MOCK !== '0';
/** Coinflow stays hidden unless explicitly switched on. */
export const coinflowEnabled = () => process.env.COINFLOW_ENABLED === '1';

export function getProvider(name: string): PaymentProvider | null {
  if (name === 'mock') return mockEnabled() ? (mock ??= new MockProvider(process.env.MOCK_PROVIDER_SECRET || undefined)) : null;
  if (name === 'coinflow') return coinflowEnabled() ? (coinflow ??= new CoinflowProvider()) : null;
  return null;
}
export const providerNames = () => [...(coinflowEnabled() ? ['coinflow'] : []), ...(mockEnabled() ? ['mock'] : [])];
export const resetProviders = () => {
  mock = null;
  coinflow = null;
};
