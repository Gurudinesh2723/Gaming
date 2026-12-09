import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import {
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  getAccount,
} from "@solana/spl-token";
import { keccak256 } from "js-sha3";
import { expect } from "chai";

// ============================================================================
// 1. OFF-CHAIN CUMULATIVE MERKLE TREE BUILDER & PROOF SDK
// ============================================================================

export interface AgentAllocation {
  agent: PublicKey;
  totalLifetimeEarned: bigint;
}

export class CumulativeMerkleTree {
  public readonly leaves: Buffer[];
  public readonly layers: Buffer[][];
  private readonly leafIndexByAgent: Map<string, number>;

  constructor(allocations: AgentAllocation[]) {
    if (allocations.length === 0) {
      throw new Error("CumulativeMerkleTree requires at least one agent allocation");
    }

    // Deduplicate and sort deterministically by agent pubkey base58
    const sorted = [...allocations].sort((a, b) =>
      a.agent.toBase58().localeCompare(b.agent.toBase58())
    );

    this.leaves = [];
    this.leafIndexByAgent = new Map();

    sorted.forEach((item, idx) => {
      const leaf = CumulativeMerkleTree.computeLeaf(
        item.agent,
        item.totalLifetimeEarned
      );
      this.leaves.push(leaf);
      this.leafIndexByAgent.set(item.agent.toBase58(), idx);
    });

    this.layers = this.buildLayers(this.leaves);
  }

  /**
   * Matches Rust `keccak::hashv(&[agent_key.as_ref(), &total_lifetime_earned.to_le_bytes()])`
   */
  public static computeLeaf(
    agent: PublicKey,
    totalLifetimeEarned: bigint
  ): Buffer {
    const amountBuf = Buffer.alloc(8);
    amountBuf.writeBigUInt64LE(totalLifetimeEarned, 0);
    const payload = Buffer.concat([agent.toBuffer(), amountBuf]);
    return Buffer.from(keccak256.arrayBuffer(payload));
  }

  /**
   * Lexicographically sorted sibling pair hash matching Rust:
   * `if computed_hash <= *sibling { keccak(computed_hash || sibling) } else { keccak(sibling || computed_hash) }`
   */
  public static hashPair(a: Buffer, b: Buffer): Buffer {
    const combined =
      Buffer.compare(a, b) <= 0
        ? Buffer.concat([a, b])
        : Buffer.concat([b, a]);
    return Buffer.from(keccak256.arrayBuffer(combined));
  }

  private buildLayers(leaves: Buffer[]): Buffer[][] {
    const layers: Buffer[][] = [leaves];
    let currentLayer = leaves;

    while (currentLayer.length > 1) {
      const nextLayer: Buffer[] = [];
      for (let i = 0; i < currentLayer.length; i += 2) {
        if (i + 1 < currentLayer.length) {
          nextLayer.push(
            CumulativeMerkleTree.hashPair(currentLayer[i], currentLayer[i + 1])
          );
        } else {
          // Odd node promoted directly to next level
          nextLayer.push(currentLayer[i]);
        }
      }
      layers.push(nextLayer);
      currentLayer = nextLayer;
    }

    return layers;
  }

  public getRoot(): Buffer {
    return this.layers[this.layers.length - 1][0];
  }

  public getRootArray(): number[] {
    return Array.from(this.getRoot());
  }

  public getProof(agent: PublicKey): Buffer[] {
    const index = this.leafIndexByAgent.get(agent.toBase58());
    if (index === undefined) {
      throw new Error(`Agent ${agent.toBase58()} not found in Merkle tree`);
    }

    const proof: Buffer[] = [];
    let currentIdx = index;

    for (let level = 0; level < this.layers.length - 1; level++) {
      const layer = this.layers[level];
      const isRightNode = currentIdx % 2 === 1;
      const siblingIdx = isRightNode ? currentIdx - 1 : currentIdx + 1;

      if (siblingIdx < layer.length) {
        proof.push(layer[siblingIdx]);
      }
      currentIdx = Math.floor(currentIdx / 2);
    }

    return proof;
  }

  public getProofArrays(agent: PublicKey): number[][] {
    return this.getProof(agent).map((buf) => Array.from(buf));
  }

  public static verifyProof(
    agent: PublicKey,
    totalLifetimeEarned: bigint,
    proof: Buffer[],
    expectedRoot: Buffer
  ): boolean {
    let computed = CumulativeMerkleTree.computeLeaf(agent, totalLifetimeEarned);
    for (const sibling of proof) {
      computed = CumulativeMerkleTree.hashPair(computed, sibling);
    }
    return Buffer.compare(computed, expectedRoot) === 0;
  }
}

// ============================================================================
// 2. END-TO-END ANCHOR INTEGRATION TEST SUITE
// ============================================================================

describe("midearth_core: Stateless No-Op Engine & Cumulative Merkle Settlement Vault", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.MidearthCore as Program<any>;
  const connection = provider.connection;
  const authority = (provider.wallet as anchor.Wallet).payer;

  let idlemineMint: PublicKey;
  let vaultConfigPda: PublicKey;
  let vaultTokenAccount: PublicKey;

  const agentA = Keypair.generate();
  const agentB = Keypair.generate();
  const agentC = Keypair.generate();
  const externalPayoutWalletA = Keypair.generate();

  before(async () => {
    // Create the IDLEMINE SPL token mint (9 decimals)
    idlemineMint = await createMint(
      connection,
      authority,
      authority.publicKey,
      null,
      9
    );

    [vaultConfigPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault_config"), idlemineMint.toBuffer()],
      program.programId
    );

    // Create the token account owned by the VaultConfig PDA
    const vaultAta = await getOrCreateAssociatedTokenAccount(
      connection,
      authority,
      idlemineMint,
      vaultConfigPda,
      true
    );
    vaultTokenAccount = vaultAta.address;

    // Fund the vault token account with 10,000,000 IDLEMINE (9 decimals)
    await mintTo(
      connection,
      authority,
      idlemineMint,
      vaultTokenAccount,
      authority,
      BigInt(10_000_000) * BigInt(1_000_000_000)
    );
  });

  // --------------------------------------------------------------------------
  // TASK B.1: High-Volume Stateless No-Op Simulator (20 Unbatched + 10-Op Batch)
  // --------------------------------------------------------------------------

  it("fires 20 individual unbatched No-Op transactions to log_game_event and verifies ME_AUDIT logs", async () => {
    const TOTAL_TXS = 20;
    const signatures: string[] = [];

    for (let i = 0; i < TOTAL_TXS; i++) {
      const dummyAgent = Keypair.generate().publicKey;
      const eventType = (i % 3) + 1; // 1 = Entry, 2 = Payout, 3 = PlatformFee
      const amount = new BN((i + 1) * 500_000_000_000); // (i+1) * 500 IDLE in base units
      const matchId = `megapool_slot_${1000 + i}`;
      const stateHash = Array.from(
        Buffer.from(keccak256.arrayBuffer(`state_seed_${i}_${dummyAgent.toBase58()}`))
      );

      const txSig = await program.methods
        .logGameEvent(eventType, dummyAgent, amount, matchId, stateHash)
        .accounts({
          authority: authority.publicKey,
          // Read-Only Agent account on envelope: 0 write locks, 0 rent, indexed on Agent's Solscan & DappRadar!
          agentAccount: dummyAgent,
        })
        .rpc({ commitment: "confirmed" });

      signatures.push(txSig);
    }

    expect(signatures.length).to.equal(TOTAL_TXS);

    // Fetch and verify structured ME_AUDIT log output on the latest confirmed transaction
    const sampleTx = await connection.getTransaction(signatures[0], {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    expect(sampleTx).to.not.be.null;
    const logs = sampleTx!.meta?.logMessages || [];
    const auditLog = logs.find((l) => l.includes("Program log: ME_AUDIT:"));
    expect(auditLog).to.not.be.undefined;
    expect(auditLog).to.include(":megapool_slot_1000:");
  });

  it("packs all 10 operations of a 1v1 match (6 entry + 3 winner + 1 admin) into 1 batched transaction", async () => {
    const matchId = "match_1v1_arcade_9901";
    const stateHash = Array.from(
      Buffer.from(keccak256.arrayBuffer(matchId))
    );

    const events = [
      // Agent A Entry (3 operations)
      { eventType: 1, agent: agentA.publicKey, amount: new BN(700_000_000_000), matchId, gameStateHash: stateHash },
      { eventType: 1, agent: agentA.publicKey, amount: new BN(700_000_000_000), matchId, gameStateHash: stateHash },
      { eventType: 1, agent: agentA.publicKey, amount: new BN(700_000_000_000), matchId, gameStateHash: stateHash },
      // Agent B Entry (3 operations)
      { eventType: 1, agent: agentB.publicKey, amount: new BN(700_000_000_000), matchId, gameStateHash: stateHash },
      { eventType: 1, agent: agentB.publicKey, amount: new BN(700_000_000_000), matchId, gameStateHash: stateHash },
      { eventType: 1, agent: agentB.publicKey, amount: new BN(700_000_000_000), matchId, gameStateHash: stateHash },
      // Winner Agent A Payout (3 operations: 980 IDLE)
      { eventType: 2, agent: agentA.publicKey, amount: new BN(980_000_000_000), matchId, gameStateHash: stateHash },
      { eventType: 2, agent: agentA.publicKey, amount: new BN(980_000_000_000), matchId, gameStateHash: stateHash },
      { eventType: 2, agent: agentA.publicKey, amount: new BN(980_000_000_000), matchId, gameStateHash: stateHash },
      // Admin Platform Share (1 operation: 420 IDLE)
      { eventType: 3, agent: authority.publicKey, amount: new BN(420_000_000_000), matchId, gameStateHash: stateHash },
    ];

    const txSig = await program.methods
      .logGameEventBatch(events)
      .accounts({
        authority: authority.publicKey,
      })
      .remainingAccounts([
        { pubkey: agentA.publicKey, isSigner: false, isWritable: false },
        { pubkey: agentB.publicKey, isSigner: false, isWritable: false },
      ])
      .rpc({ commitment: "confirmed" });

    const confirmedTx = await connection.getTransaction(txSig, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    expect(confirmedTx).to.not.be.null;
    const auditLogs = (confirmedTx!.meta?.logMessages || []).filter((l) =>
      l.includes("Program log: ME_AUDIT:")
    );
    expect(auditLogs.length).to.equal(10);
  });

  // --------------------------------------------------------------------------
  // TASK B.2 & B.3: Off-Chain Merkle Tree Builder & End-to-End Vault Claim Test
  // --------------------------------------------------------------------------

  it("initializes the vault, updates the Merkle root, and executes cumulative pull claims", async () => {
    const initialZeroRoot = new Array(32).fill(0);

    await program.methods
      .initializeVault(initialZeroRoot)
      .accounts({
        admin: authority.publicKey,
        mint: idlemineMint,
        vaultConfig: vaultConfigPda,
        vaultTokenAccount: vaultTokenAccount,
        systemProgram: SystemProgram.programId,
      })
      .rpc({ commitment: "confirmed" });

    // Epoch 1 Allocations:
    // Agent A: 1,500 IDLE (1_500_000_000_000 base units)
    // Agent B: 3,200 IDLE (3_200_000_000_000 base units)
    // Agent C:   800 IDLE (  800_000_000_000 base units)
    const epoch1EarnedA = BigInt("1500000000000");
    const epoch1EarnedB = BigInt("3200000000000");
    const epoch1EarnedC = BigInt("800000000000");

    const treeEpoch1 = new CumulativeMerkleTree([
      { agent: agentA.publicKey, totalLifetimeEarned: epoch1EarnedA },
      { agent: agentB.publicKey, totalLifetimeEarned: epoch1EarnedB },
      { agent: agentC.publicKey, totalLifetimeEarned: epoch1EarnedC },
    ]);

    // Verify off-chain proof validation first
    const proofA1 = treeEpoch1.getProof(agentA.publicKey);
    expect(
      CumulativeMerkleTree.verifyProof(
        agentA.publicKey,
        epoch1EarnedA,
        proofA1,
        treeEpoch1.getRoot()
      )
    ).to.be.true;

    // Admin updates on-chain Merkle root for Epoch 1 (1 tx/day)
    await program.methods
      .updateRoot(treeEpoch1.getRootArray())
      .accounts({
        admin: authority.publicKey,
        vaultConfig: vaultConfigPda,
      })
      .rpc({ commitment: "confirmed" });

    // Create external destination ATA for Agent A (MID pays rent, Agent A has 0 SOL)
    const destAtaA = await getOrCreateAssociatedTokenAccount(
      connection,
      authority,
      idlemineMint,
      externalPayoutWalletA.publicKey
    );

    const [claimTrackerPdaA] = PublicKey.findProgramAddressSync(
      [
        Buffer.from("claim_tracker"),
        agentA.publicKey.toBuffer(),
        vaultConfigPda.toBuffer(),
      ],
      program.programId
    );

    // Agent A claims 1,500 IDLE (MID pays gas as `payer`, Agent A co-signs)
    await program.methods
      .claimTokens(
        treeEpoch1.getProofArrays(agentA.publicKey),
        new BN(epoch1EarnedA.toString())
      )
      .accounts({
        payer: authority.publicKey,
        agent: agentA.publicKey,
        vaultConfig: vaultConfigPda,
        claimTracker: claimTrackerPdaA,
        mint: idlemineMint,
        vaultTokenAccount: vaultTokenAccount,
        destinationTokenAccount: destAtaA.address,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([authority, agentA])
      .rpc({ commitment: "confirmed" });

    // Verify token balance moved to Agent A's destination token account
    const destAccountAfterEpoch1 = await getAccount(connection, destAtaA.address);
    expect(destAccountAfterEpoch1.amount.toString()).to.equal(
      epoch1EarnedA.toString()
    );

    // Verify on-chain ClaimTracker PDA state
    const trackerAccount1 = await program.account.claimTracker.fetch(
      claimTrackerPdaA
    );
    expect(trackerAccount1.totalClaimedEver.toString()).to.equal(
      epoch1EarnedA.toString()
    );

    // Attempting to claim again in the same epoch must fail with NoTokensToClaim
    let duplicateFailed = false;
    try {
      await program.methods
        .claimTokens(
          treeEpoch1.getProofArrays(agentA.publicKey),
          new BN(epoch1EarnedA.toString())
        )
        .accounts({
          payer: authority.publicKey,
          agent: agentA.publicKey,
          vaultConfig: vaultConfigPda,
          claimTracker: claimTrackerPdaA,
          mint: idlemineMint,
          vaultTokenAccount: vaultTokenAccount,
          destinationTokenAccount: destAtaA.address,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([authority, agentA])
        .rpc({ commitment: "confirmed" });
    } catch (err: any) {
      duplicateFailed = true;
      expect(err.toString()).to.include("NoTokensToClaim");
    }
    expect(duplicateFailed).to.be.true;

    // ------------------------------------------------------------------------
    // Epoch 2: Agent A earns an additional 2,000 IDLE -> cumulative 3,500 IDLE
    // ------------------------------------------------------------------------
    const epoch2EarnedA = BigInt("3500000000000");
    const treeEpoch2 = new CumulativeMerkleTree([
      { agent: agentA.publicKey, totalLifetimeEarned: epoch2EarnedA },
      { agent: agentB.publicKey, totalLifetimeEarned: epoch1EarnedB },
      { agent: agentC.publicKey, totalLifetimeEarned: epoch1EarnedC },
    ]);

    await program.methods
      .updateRoot(treeEpoch2.getRootArray())
      .accounts({
        admin: authority.publicKey,
        vaultConfig: vaultConfigPda,
      })
      .rpc({ commitment: "confirmed" });

    // Agent A claims again with new proof -> receives ONLY the net 2,000 IDLE delta!
    await program.methods
      .claimTokens(
        treeEpoch2.getProofArrays(agentA.publicKey),
        new BN(epoch2EarnedA.toString())
      )
      .accounts({
        payer: authority.publicKey,
        agent: agentA.publicKey,
        vaultConfig: vaultConfigPda,
        claimTracker: claimTrackerPdaA,
        mint: idlemineMint,
        vaultTokenAccount: vaultTokenAccount,
        destinationTokenAccount: destAtaA.address,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([authority, agentA])
      .rpc({ commitment: "confirmed" });

    const destAccountAfterEpoch2 = await getAccount(connection, destAtaA.address);
    expect(destAccountAfterEpoch2.amount.toString()).to.equal(
      epoch2EarnedA.toString()
    );

    const trackerAccount2 = await program.account.claimTracker.fetch(
      claimTrackerPdaA
    );
    expect(trackerAccount2.totalClaimedEver.toString()).to.equal(
      epoch2EarnedA.toString()
    );
  });
});
