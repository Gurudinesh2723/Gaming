// Off-chain encoder tests. Run from backend:  npx vitest run contracts/withdrawal/tests/attestation.test.ts --exclude "**/node_modules/**"
// They pin the byte layout that the Rust program checks (see the Rust unit test `message_layout_is_stable`).
import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { Keypair, PublicKey } from '@solana/web3.js';
import { ATTESTATION_LEN, encodeAttestation, requestIdFromUuid, signAttestation, signerFromSeed } from '../../../src/finance/attestation';

const pk = (b: number) => new PublicKey(Buffer.alloc(32, b));
const base = { programId: pk(1), config: pk(2), mint: pk(3), recipient: pk(4), amount: 0x0102n, requestId: Buffer.alloc(16, 5), expiry: 0x0a0b };

describe('attestation encoder', () => {
  it('matches the Rust layout', () => {
    const m = encodeAttestation(base);
    expect(m.length).toBe(ATTESTATION_LEN);
    expect(m.subarray(0, 16).toString('ascii')).toBe('SAX_WITHDRAW_V01');
    expect([...m.subarray(144, 152)]).toEqual([2, 1, 0, 0, 0, 0, 0, 0]);
    expect([...m.subarray(168, 176)]).toEqual([0x0b, 0x0a, 0, 0, 0, 0, 0, 0]);
  });
  it('rejects bad input', () => {
    expect(() => encodeAttestation({ ...base, amount: 0n })).toThrow();
    expect(() => encodeAttestation({ ...base, amount: 1n << 64n })).toThrow();
    expect(() => encodeAttestation({ ...base, requestId: Buffer.alloc(15) })).toThrow();
    expect(() => requestIdFromUuid('nope')).toThrow();
    expect(requestIdFromUuid('123e4567-e89b-12d3-a456-426614174000').length).toBe(16);
  });
  it('signs, and the ed25519 instruction has the inline layout the program requires', async () => {
    const signer = signerFromSeed(crypto.randomBytes(32));
    const now = 1_000_000;
    const s = await signAttestation(signer, { ...base, expiry: now + 60 }, now);
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), signer.publicKey.toBuffer()]);
    const pub = crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
    expect(crypto.verify(null, s.message, pub, s.signature)).toBe(true);
    const forged = Buffer.from(s.message);
    forged[150] ^= 1; // flip one amount bit
    expect(crypto.verify(null, forged, pub, s.signature)).toBe(false); // a forged / altered message does not verify
    const d = s.ed25519Instruction.data;
    expect(d[0]).toBe(1);
    const u16 = (i: number) => d.readUInt16LE(i);
    expect([u16(2), u16(4), u16(6), u16(8), u16(10), u16(12), u16(14)]).toEqual([48, 0xffff, 16, 0xffff, 112, ATTESTATION_LEN, 0xffff]);
    expect(d.subarray(16, 48).equals(signer.publicKey.toBuffer())).toBe(true);
    expect(d.subarray(112).equals(s.message)).toBe(true);
  });
  it('refuses expired or too-far expiry', async () => {
    const signer = signerFromSeed(crypto.randomBytes(32));
    await expect(signAttestation(signer, { ...base, expiry: 100 }, 200)).rejects.toThrow(/expired/);
    await expect(signAttestation(signer, { ...base, expiry: 200 + 3601 }, 200)).rejects.toThrow(/ahead/);
  });
  it('signer public key equals web3.js derivation for the same seed', () => {
    const kp = Keypair.fromSeed(Buffer.alloc(32, 9));
    expect(signerFromSeed(Buffer.alloc(32, 9)).publicKey.equals(kp.publicKey)).toBe(true);
  });
});
