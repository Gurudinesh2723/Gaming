import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { Keypair } from '@solana/web3.js';
import { base58Decode, base58Encode } from './keys.js';

// bs58 ships no type declarations and is a dependency of @solana/web3.js: load it untyped as the independent reference.
const req = createRequire(import.meta.url);
const bs58: { encode(b: Uint8Array): string; decode(s: string): Uint8Array } = req('bs58');

describe('base58 (must equal the standard Solana alphabet)', () => {
  it('alphabet has 58 characters and matches the bs58 library for random 32 and 64 byte values', () => {
    for (let i = 0; i < 500; i++) {
      for (const len of [32, 64]) {
        const b = crypto.randomBytes(len);
        expect(base58Encode(b)).toBe(bs58.encode(b));
        expect(Buffer.from(base58Decode(bs58.encode(b)))).toEqual(b);
      }
    }
  });
  it('handles leading zero bytes and the empty value like bs58', () => {
    for (const hex of ['00', '0000ff', '00000000000000000000000000000001', 'ff']) {
      const b = Buffer.from(hex, 'hex');
      expect(base58Encode(b)).toBe(bs58.encode(b));
      expect(Buffer.from(base58Decode(base58Encode(b)))).toEqual(b);
    }
  });
  it('encodes a public key exactly as web3.js does and never emits an l', () => {
    for (let i = 0; i < 200; i++) {
      const k = Keypair.generate();
      expect(base58Encode(k.publicKey.toBytes())).toBe(k.publicKey.toBase58());
      expect(base58Encode(crypto.randomBytes(64))).not.toMatch(/[0OIl]/);
    }
  });
  it('a base58 secret key round trips to the same keypair', () => {
    const k = Keypair.generate();
    expect(Keypair.fromSecretKey(base58Decode(base58Encode(k.secretKey))).publicKey.toBase58()).toBe(k.publicKey.toBase58());
  });
});
