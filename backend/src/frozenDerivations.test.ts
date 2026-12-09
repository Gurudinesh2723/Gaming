import { describe, expect, it } from 'vitest';
import { settlementIdFor } from './finance/memo/builder.js';
import { attestationSigner, withdrawalProgramConfig } from './finance/withdrawalProgram.js';
import { deriveAgentKeypair, deriveKeypair } from './wallet/keys.js';
import { walletConfig } from './wallet/config.js';

/**
 * Frozen derivations. These namespaces derive real deposit addresses and idempotency keys, so the outputs below must
 * never change. If this test fails, a namespace string was edited: revert that edit, do not update the expectations.
 */
describe('frozen key and id derivations', () => {
  const env = { WALLET_MODE: 'sim' } as NodeJS.ProcessEnv;
  it('derives byte identical keys, ids and sim addresses', () => {
    const save = { ...process.env };
    Object.assign(process.env, env);
    try {
      const c = walletConfig(env);
      const wp = withdrawalProgramConfig(env);
      const out = {
        seed: c.masterSeedHex,
        agent1: deriveAgentKeypair(1).publicKey.toBase58(),
        agent42: deriveAgentKeypair(42).publicKey.toBase58(),
        other: deriveKeypair('treasury-test', 'x', 2).publicKey.toBase58(),
        settlement: settlementIdFor('payout' as any, 'match', '123', 'agent-key'),
        idle: c.mints.IDLE.mint, usdc: c.mints.USDC.mint, usdt: c.mints.USDT.mint,
        admin: c.adminAddress,
        program: wp.programId?.toBase58(), cfgAdmin: wp.configAdmin?.toBase58(), vault: wp.vault,
        signer: attestationSigner(env).publicKey.toBase58(),
      };
      expect(out).toMatchSnapshot();
    } finally { for (const k of Object.keys(process.env)) if (!(k in save)) delete process.env[k]; Object.assign(process.env, save); }
  });
});
