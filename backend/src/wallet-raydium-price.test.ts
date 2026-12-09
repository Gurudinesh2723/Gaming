import { describe, it, expect } from 'vitest';
import { raydiumUsdPrices, computeCredit, SCALE, PRICE_SOURCE } from './wallet/price.js';

const IDLE = 'BjcRmwm8e25RgjkyaFE56fc7bxRgGPw96JUkXRJFEroT';
const SOL = 'So11111111111111111111111111111111111111112';

const fakeFetch = (body: unknown, status = 200) =>
  (async (url: string) => {
    (fakeFetch as any).lastUrl = url;
    return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
  }) as unknown as typeof fetch;

describe('Raydium market price for deposits', () => {
  it('reads USD prices for every mint and converts a 1 USDC deposit at the market rate', async () => {
    const p = await raydiumUsdPrices([IDLE, SOL], 'https://x/mint/price', fakeFetch({ success: true, data: { [IDLE]: '0.0012345743507664324', [SOL]: '72.15572179713044' } }));
    expect((fakeFetch as any).lastUrl).toBe(`https://x/mint/price?mints=${IDLE},${SOL}`);
    // 1 USDC (6 decimals) at $0.00123457 per IDLE: floor(1 / 0.0012345743) = 809
    const usdc = computeCredit('USDC', 1_000_000n, 6, { assetUsd: SCALE, idleUsd: p[IDLE], source: PRICE_SOURCE, quotedAt: '' });
    expect(usdc.ac).toBe(809n);
    // 0.1 SOL (9 decimals) = $7.2156 → floor(7.2155721797 / 0.0012345743) = 5844
    const sol = computeCredit('SOL', 100_000_000n, 9, { assetUsd: p[SOL], idleUsd: p[IDLE], source: PRICE_SOURCE, quotedAt: '' });
    expect(sol.ac).toBe(5844n);
  });

  it('accepts numeric and exponent prices', async () => {
    const p = await raydiumUsdPrices([IDLE], 'u', fakeFetch({ success: true, data: { [IDLE]: 1.2e-7 } }));
    expect(p[IDLE]).toBe(120_000n); // 0.00000012 at 12 decimals
  });

  it('refuses to price when a mint is missing, zero, the API fails or reports failure', async () => {
    await expect(raydiumUsdPrices([IDLE, SOL], 'u', fakeFetch({ success: true, data: { [IDLE]: '0.001' } }))).rejects.toThrow(/No Raydium price/);
    await expect(raydiumUsdPrices([IDLE], 'u', fakeFetch({ success: true, data: { [IDLE]: '0' } }))).rejects.toThrow(/No Raydium price/);
    await expect(raydiumUsdPrices([IDLE], 'u', fakeFetch({ success: true, data: { [IDLE]: 'abc' } }))).rejects.toThrow(/No Raydium price/);
    await expect(raydiumUsdPrices([IDLE], 'u', fakeFetch({}, 503))).rejects.toThrow(/HTTP 503/);
    await expect(raydiumUsdPrices([IDLE], 'u', fakeFetch({ success: false }))).rejects.toThrow(/no data/);
  });

  it.runIf(process.env.LIVE_RAYDIUM === '1')('live: Raydium returns a positive IDLE price', async () => {
    const p = await raydiumUsdPrices([IDLE, SOL]);
    const perDollar = computeCredit('USDC', 1_000_000n, 6, { assetUsd: SCALE, idleUsd: p[IDLE], source: PRICE_SOURCE, quotedAt: '' }).ac;
    console.log(`live IDLE $${Number(p[IDLE]) / 1e12}, SOL $${Number(p[SOL]) / 1e12}, 1 USDC credits ${perDollar} IDLE`);
    expect(perDollar).toBeGreaterThan(0n);
  });
});
