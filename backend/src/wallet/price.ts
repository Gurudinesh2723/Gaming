/**
 * Prices and the IDLE conversion. 1 on chain IDLE is exactly 1 ledger IDLE, so IDLE deposits never touch a price. SOL, USDC and
 * USDT deposits are valued in USD and converted at the IDLE price:   ac = floor( amount * assetUsd / idleUsd ).
 * Stablecoins are valued at exactly 1 USD. All maths is BigInt fixed point (12 decimals): no floating point anywhere.
 *
 * Pricing a deposit only at verify time would hand the depositor a free option (wait for an IDLE dip, then verify), so a
 * deposit is valued with the price LEAST favourable to the depositor among: now, the sample nearest its block time, and a
 * floor no more than `maxDrop` below the trailing 1h median. Test networks use fixed prices.
 */
import type { DB } from '../db.js';
import { walletConfig, WRAPPED_SOL, type Asset } from './config.js';

export const SCALE = 10n ** 12n;
/** "123.456" → 123456000000000n */
export function toFixed(v: string | number): bigint {
  const s = String(v).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`bad price "${s}"`);
  const [w, f = ''] = s.split('.');
  return BigInt(w) * SCALE + BigInt((f + '0'.repeat(12)).slice(0, 12));
}
export function fromFixed(v: bigint): string {
  const w = v / SCALE, f = (v % SCALE).toString().padStart(12, '0').replace(/0+$/, '');
  return f ? `${w}.${f}` : `${w}`;
}

export interface PriceQuote { assetUsd: bigint | null; idleUsd: bigint | null; source: string; quotedAt: string }

const priceCache = new Map<string, { at: number; v: Record<string, bigint> }>();

/** Raydium's public market price API (USD per whole token, the price its swap page quotes). Overridable for tests or a mirror. */
export const RAYDIUM_PRICE_URL = 'https://api-v3.raydium.io/mint/price';
export const PRICE_SOURCE = 'raydium';

/** A price as Raydium sends it ("0.00123", 0.00123 or 1.2e-7) to a plain decimal string toFixed accepts. */
function plainDecimal(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return s;
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n.toFixed(18).replace(/0+$/, '').replace(/\.$/, '');
}

/** USD per whole token for each mint from Raydium. Throws when any mint has no positive price, so a deposit is never credited blind. */
export async function raydiumUsdPrices(mints: string[], baseUrl = process.env.RAYDIUM_PRICE_URL?.trim() || RAYDIUM_PRICE_URL, fetchImpl: typeof fetch = fetch): Promise<Record<string, bigint>> {
  const res = await fetchImpl(`${baseUrl}?mints=${mints.map(encodeURIComponent).join(',')}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Raydium price API returned HTTP ${res.status}`);
  const j: any = await res.json();
  if (!j?.success || typeof j.data !== 'object' || j.data === null) throw new Error('Raydium price API returned no data');
  const out: Record<string, bigint> = {};
  for (const m of mints) {
    const d = plainDecimal(j.data[m]);
    const p = d ? toFixed(d) : 0n;
    if (p <= 0n) throw new Error(`No Raydium price available for ${m}`);
    out[m] = p;
  }
  return out;
}

/** USD per whole token for each mint. Fixed on test networks; Raydium's live market price on mainnet. */
async function usdPrices(mints: string[]): Promise<Record<string, bigint>> {
  const c = walletConfig();
  if (c.mode !== 'mainnet') {
    const fixed: Record<string, string> = { [WRAPPED_SOL]: c.testPrices.sol };
    if (c.mints.IDLE.mint) fixed[c.mints.IDLE.mint] = c.testPrices.idle;
    const out: Record<string, bigint> = {};
    for (const m of mints) {
      if (!fixed[m]) throw new Error(`No test price configured for ${m}`);
      out[m] = toFixed(fixed[m]);
    }
    return out;
  }
  const key = mints.join(',');
  const hit = priceCache.get(key);
  if (hit && Date.now() - hit.at < 20_000) return hit.v;
  const out = await raydiumUsdPrices(mints);
  priceCache.set(key, { at: Date.now(), v: out });
  return out;
}

export async function quoteNow(asset: Asset): Promise<PriceQuote> {
  const c = walletConfig();
  const idleMint = c.mints.IDLE.mint!;
  const quotedAt = new Date().toISOString();
  const source = c.mode === 'mainnet' ? PRICE_SOURCE : 'test-fixed';
  if (asset === 'IDLE') {
    let idleUsd: bigint | null = null;
    try { idleUsd = (await usdPrices([idleMint]))[idleMint]; } catch { /* IDLE credits 1:1: a missing price never blocks it */ }
    return { assetUsd: idleUsd, idleUsd, source, quotedAt };
  }
  if (asset === 'USDC' || asset === 'USDT') return { assetUsd: SCALE, idleUsd: (await usdPrices([idleMint]))[idleMint], source: source + '+stable', quotedAt };
  const p = await usdPrices([WRAPPED_SOL, idleMint]);
  return { assetUsd: p[WRAPPED_SOL], idleUsd: p[idleMint], source, quotedAt };
}

/** Called by the worker every minute on mainnet: the series the conservative quote reads. */
export async function recordPriceSamples(db: DB) {
  const c = walletConfig();
  if (c.mode !== 'mainnet') return;
  const idle = c.mints.IDLE.mint!;
  const p = await usdPrices([WRAPPED_SOL, idle]);
  const now = Math.floor(Date.now() / 1000);
  for (const [mint, price] of Object.entries(p)) db.prepare('INSERT INTO price_samples (mint, usd_price, source, sampled_at) VALUES (?, ?, ?, ?)').run(mint, fromFixed(price), PRICE_SOURCE, now);
  db.prepare('DELETE FROM price_samples WHERE sampled_at < ?').run(now - 7 * 86400);
}

function sampleNear(db: DB, mint: string, at: number): bigint | null {
  const r = db.prepare('SELECT usd_price FROM price_samples WHERE mint = ? AND sampled_at BETWEEN ? AND ? ORDER BY ABS(sampled_at - ?) LIMIT 1').get(mint, at - 300, at + 300, at) as any;
  return r ? toFixed(r.usd_price) : null;
}
function medianSince(db: DB, mint: string, since: number): bigint | null {
  const rows = (db.prepare('SELECT usd_price FROM price_samples WHERE mint = ? AND sampled_at >= ?').all(mint, since) as any[]).map((r) => toFixed(r.usd_price)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return rows.length ? rows[Math.floor(rows.length / 2)] : null;
}

export async function conservativeQuote(db: DB, asset: Asset, blockTime: number | null, maxDropPct: number): Promise<PriceQuote> {
  const now = await quoteNow(asset);
  if (asset === 'IDLE' || walletConfig().mode !== 'mainnet') return now;
  const idleMint = walletConfig().mints.IDLE.mint!;
  const idle = [now.idleUsd!];
  const assets = [now.assetUsd!];
  const src = ['now'];
  if (blockTime) {
    const at = sampleNear(db, idleMint, blockTime);
    if (at) { idle.push(at); src.push('block'); }
    if (asset === 'SOL') { const s = sampleNear(db, WRAPPED_SOL, blockTime); if (s) assets.push(s); }
  }
  const med = medianSince(db, idleMint, Math.floor(Date.now() / 1000) - 3600);
  if (med && maxDropPct > 0) {
    const floor = (med * BigInt(Math.round((1 - maxDropPct) * 1e6))) / 1_000_000n;
    if (floor > idle.reduce((a, b) => (a > b ? a : b))) src.push('floor');
    idle.push(floor);
  }
  // Higher IDLE price and lower asset price both mean fewer credits.
  return { assetUsd: assets.reduce((a, b) => (a < b ? a : b)), idleUsd: idle.reduce((a, b) => (a > b ? a : b)), source: src.join('+').slice(0, 32), quotedAt: now.quotedAt };
}

/** Credits for `raw` units of `asset`. Floors: the platform never rounds in the depositor's favour. */
export function computeCredit(asset: Asset, raw: bigint, decimals: number, q: PriceQuote): { usd: bigint | null; ac: bigint } {
  const unit = 10n ** BigInt(decimals);
  if (asset === 'IDLE') return { usd: q.idleUsd ? (raw * q.idleUsd) / unit : null, ac: raw / unit };
  if (!q.assetUsd || !q.idleUsd || q.idleUsd <= 0n) throw new Error('price unavailable');
  return { usd: (raw * q.assetUsd) / unit, ac: (raw * q.assetUsd) / (unit * q.idleUsd) };
}
