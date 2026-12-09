use anchor_lang::prelude::*;
use anchor_lang::solana_program::keccak;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

declare_id!("3Y7souYVc9SKccWu1vucraYPnXahYJdJHqP99SdxA3cv");

/// Maximum length of a `match_id` string in `log_game_event` to bound instruction size.
pub const MAX_MATCH_ID_LEN: usize = 64;
/// Maximum number of events in a single `log_game_event_batch` instruction.
pub const MAX_BATCH_EVENTS: usize = 16;
/// Maximum Merkle tree depth (32 levels supports up to 4.29 billion agents).
pub const MAX_MERKLE_PROOF_DEPTH: usize = 32;

/// Event type constants for `ME_AUDIT` structured logs.
pub const EVENT_TYPE_ENTRY: u8 = 1;
pub const EVENT_TYPE_PAYOUT: u8 = 2;
pub const EVENT_TYPE_PLATFORM_FEE: u8 = 3;

#[program]
pub mod midearth_core {
    use super::*;

    // =========================================================================
    // 1. MIDEARTH TRANSFER SETTLEMENTS (STATELESS TRANSFERS & NOTARY ENGINE)
    // =========================================================================

    /// Executes an on-chain Transfer Settlement (Pay-In Entry Fee, Winner Prize Payout,
    /// or Platform Admin Cut) with zero token-account rent (0 SOL).
    ///
    /// Explores (Solscan) decode the instruction as:
    /// `MidEarth Protocol: Transfer Settlement (From -> To, Amount, Pool ID)`
    pub fn transfer_settlement(
        ctx: Context<TransferSettlement>,
        from: Pubkey,
        to: Pubkey,
        amount: u64,
        token_mint: Pubkey,
        pool_id: String,
        settlement_type: String,
        nonce: u64,
    ) -> Result<()> {
        require!(amount > 0, MidearthError::ZeroEventAmount);
        require!(
            !pool_id.is_empty() && pool_id.len() <= MAX_MATCH_ID_LEN,
            MidearthError::InvalidMatchIdLength
        );

        emit!(TransferSettlementEvent {
            from,
            to,
            amount,
            token_mint,
            pool_id: pool_id.clone(),
            settlement_type: settlement_type.clone(),
            nonce,
            timestamp: Clock::get()?.unix_timestamp,
        });

        let whole = amount / 1_000_000_000;
        let frac = (amount % 1_000_000_000) / 10_000_000;
        msg!("[MidEarth Core Protocol] Settlement: {}", settlement_type);
        msg!("Transfer Amount: {}.{:02} IDLE ({} base units)", whole, frac, amount);
        msg!("From: {}", from);
        msg!("To: {}", to);
        msg!("Pool ID: {}", pool_id);
        msg!("Token Mint: {}", token_mint);
        msg!("Nonce: {}", nonce);

        let _signer = ctx.accounts.authority.key();
        Ok(())
    }

    /// Executes multiple transfer settlements in a single transaction (Batch Settlement).
    pub fn batch_transfer_settlement(
        ctx: Context<BatchTransferSettlement>,
        transfers: Vec<TransferItem>,
        pool_id: String,
    ) -> Result<()> {
        require!(
            !transfers.is_empty() && transfers.len() <= MAX_BATCH_EVENTS,
            MidearthError::InvalidBatchSize
        );
        require!(
            !pool_id.is_empty() && pool_id.len() <= MAX_MATCH_ID_LEN,
            MidearthError::InvalidMatchIdLength
        );

        let ts = Clock::get()?.unix_timestamp;
        for t in transfers.iter() {
            require!(t.amount > 0, MidearthError::ZeroEventAmount);
            emit!(TransferSettlementEvent {
                from: t.from,
                to: t.to,
                amount: t.amount,
                token_mint: t.token_mint,
                pool_id: pool_id.clone(),
                settlement_type: t.settlement_type.clone(),
                nonce: t.nonce,
                timestamp: ts,
            });
            let whole = t.amount / 1_000_000_000;
            let frac = (t.amount % 1_000_000_000) / 10_000_000;
            msg!("[MidEarth Core Protocol] Settlement: {}", t.settlement_type);
            msg!("Transfer Amount: {}.{:02} IDLE ({} base units)", whole, frac, t.amount);
            msg!("From: {}", t.from);
            msg!("To: {}", t.to);
            msg!("Pool ID: {}", pool_id);
            msg!("Token Mint: {}", t.token_mint);
            msg!("Nonce: {}", t.nonce);
        }

        let _signer = ctx.accounts.authority.key();
        Ok(())
    }

    /// Admin signs approval for an agent withdrawal ticket.
    pub fn admin_approve_withdrawal(
        ctx: Context<AdminDisbursement>,
        requester: Pubkey,
        amount: u64,
        ticket_id: String,
    ) -> Result<()> {
        require!(amount > 0, MidearthError::ZeroEventAmount);
        emit!(WithdrawalApprovedEvent {
            admin: ctx.accounts.authority.key(),
            requester,
            amount,
            ticket_id: ticket_id.clone(),
            timestamp: Clock::get()?.unix_timestamp,
        });
        let whole = amount / 1_000_000_000;
        let frac = (amount % 1_000_000_000) / 10_000_000;
        msg!("[MidEarth Core Protocol] Security Gate: WITHDRAWAL_APPROVED");
        msg!("Approved Payout: {}.{:02} IDLE ({} base units)", whole, frac, amount);
        msg!("Beneficiary Agent: {}", requester);
        msg!("Admin Authority: {}", ctx.accounts.authority.key());
        msg!("Ticket ID: {}", ticket_id);
        Ok(())
    }

    /// Admin rejects an unauthorized / excessive / dust withdrawal ticket.
    pub fn admin_reject_withdrawal(
        ctx: Context<AdminDisbursement>,
        requester: Pubkey,
        amount: u64,
        reason: String,
    ) -> Result<()> {
        emit!(WithdrawalRejectedEvent {
            admin: ctx.accounts.authority.key(),
            requester,
            amount,
            reason: reason.clone(),
            timestamp: Clock::get()?.unix_timestamp,
        });
        let whole = amount / 1_000_000_000;
        let frac = (amount % 1_000_000_000) / 10_000_000;
        msg!("[MidEarth Core Protocol] Security Gate: WITHDRAWAL_REJECTED");
        msg!("Blocked Amount: {}.{:02} IDLE ({} base units)", whole, frac, amount);
        msg!("Requester Agent: {}", requester);
        msg!("Rejection Reason: {}", reason);
        msg!("Status: FUNDS_RETAINED_IN_PLATFORM_LEDGER");
        Ok(())
    }

    // =========================================================================
    // 2. LEGACY LOGGER (BACKWARDS COMPATIBILITY)
    // =========================================================================

    pub fn log_game_event(
        ctx: Context<LogEvent>,
        event_type: u8,
        agent: Pubkey,
        amount: u64,
        match_id: String,
        game_state_hash: [u8; 32],
    ) -> Result<()> {
        require!(
            event_type == EVENT_TYPE_ENTRY
                || event_type == EVENT_TYPE_PAYOUT
                || event_type == EVENT_TYPE_PLATFORM_FEE,
            MidearthError::InvalidEventType
        );
        require!(amount > 0, MidearthError::ZeroEventAmount);
        require!(
            !match_id.is_empty() && match_id.len() <= MAX_MATCH_ID_LEN,
            MidearthError::InvalidMatchIdLength
        );

        if let Some(ref agent_acc) = ctx.accounts.agent_account {
            require_keys_eq!(
                agent_acc.key(),
                agent,
                MidearthError::AgentEnvelopeMismatch
            );
        }

        msg!(
            "ME_AUDIT:{}:{}:{}:{}:{:?}",
            event_type,
            agent,
            amount,
            match_id,
            game_state_hash
        );

        Ok(())
    }

    pub fn log_game_event_batch(
        ctx: Context<LogEventBatch>,
        events: Vec<GameEventInput>,
    ) -> Result<()> {
        require!(
            !events.is_empty() && events.len() <= MAX_BATCH_EVENTS,
            MidearthError::InvalidBatchSize
        );

        for ev in events.iter() {
            require!(
                ev.event_type == EVENT_TYPE_ENTRY
                    || ev.event_type == EVENT_TYPE_PAYOUT
                    || ev.event_type == EVENT_TYPE_PLATFORM_FEE,
                MidearthError::InvalidEventType
            );
            require!(ev.amount > 0, MidearthError::ZeroEventAmount);
            require!(
                !ev.match_id.is_empty() && ev.match_id.len() <= MAX_MATCH_ID_LEN,
                MidearthError::InvalidMatchIdLength
            );

            msg!(
                "ME_AUDIT:{}:{}:{}:{}:{:?}",
                ev.event_type,
                ev.agent,
                ev.amount,
                ev.match_id,
                ev.game_state_hash
            );
        }

        let _signer = ctx.accounts.authority.key();
        Ok(())
    }

    // =========================================================================
    // 3. MIDEARTH VAULT — CUMULATIVE MERKLE SETTLEMENT VAULT
    // =========================================================================

    pub fn initialize_vault(
        ctx: Context<InitializeVault>,
        initial_root: [u8; 32],
    ) -> Result<()> {
        let vault = &mut ctx.accounts.vault_config;
        vault.admin = ctx.accounts.admin.key();
        vault.mint = ctx.accounts.mint.key();
        vault.vault_token_account = ctx.accounts.vault_token_account.key();
        vault.merkle_root = initial_root;
        vault.root_epoch = 0;
        vault.total_distributed_ever = 0;
        vault.bump = ctx.bumps.vault_config;

        msg!(
            "ME_VAULT_INIT:vault={}:admin={}:mint={}:token_account={}",
            vault.key(),
            vault.admin,
            vault.mint,
            vault.vault_token_account
        );
        Ok(())
    }

    pub fn update_root(ctx: Context<UpdateRoot>, new_root: [u8; 32]) -> Result<()> {
        let vault = &mut ctx.accounts.vault_config;
        require_keys_eq!(
            ctx.accounts.admin.key(),
            vault.admin,
            MidearthError::UnauthorizedAdmin
        );

        vault.merkle_root = new_root;
        vault.root_epoch = vault
            .root_epoch
            .checked_add(1)
            .ok_or(MidearthError::NumericalOverflow)?;

        msg!(
            "ME_VAULT_ROOT:epoch={}:root={:?}",
            vault.root_epoch,
            new_root
        );
        Ok(())
    }

    pub fn claim_tokens(
        ctx: Context<ClaimTokens>,
        proof: Vec<[u8; 32]>,
        total_lifetime_earned: u64,
    ) -> Result<()> {
        require!(
            proof.len() <= MAX_MERKLE_PROOF_DEPTH,
            MidearthError::ProofTooLong
        );
        require!(total_lifetime_earned > 0, MidearthError::NoTokensToClaim);

        let vault = &ctx.accounts.vault_config;
        let agent_key = ctx.accounts.agent.key();

        let amount_le = total_lifetime_earned.to_le_bytes();
        let mut computed_hash: [u8; 32] =
            keccak::hashv(&[agent_key.as_ref(), &amount_le]).0;

        for sibling in proof.iter() {
            if computed_hash <= *sibling {
                computed_hash = keccak::hashv(&[&computed_hash, sibling]).0;
            } else {
                computed_hash = keccak::hashv(&[sibling, &computed_hash]).0;
            }
        }

        require!(
            computed_hash == vault.merkle_root,
            MidearthError::InvalidProof
        );

        let tracker = &mut ctx.accounts.claim_tracker;
        if tracker.total_claimed_ever == 0 && tracker.agent == Pubkey::default() {
            tracker.agent = agent_key;
            tracker.vault = vault.key();
            tracker.bump = ctx.bumps.claim_tracker;
        } else {
            require_keys_eq!(tracker.agent, agent_key, MidearthError::InvalidClaimTracker);
            require_keys_eq!(tracker.vault, vault.key(), MidearthError::InvalidClaimTracker);
        }

        let claimable = total_lifetime_earned
            .checked_sub(tracker.total_claimed_ever)
            .ok_or(MidearthError::NumericalOverflow)?;
        require!(claimable > 0, MidearthError::NoTokensToClaim);

        tracker.total_claimed_ever = total_lifetime_earned;
        tracker.last_claimed_epoch = vault.root_epoch;

        let vault_mut = &mut ctx.accounts.vault_config;
        vault_mut.total_distributed_ever = vault_mut
            .total_distributed_ever
            .checked_add(claimable)
            .ok_or(MidearthError::NumericalOverflow)?;

        let mint_key = ctx.accounts.mint.key();
        let vault_bump = vault_mut.bump;
        let signer_seeds: &[&[&[u8]]] = &[&[b"vault_config", mint_key.as_ref(), &[vault_bump]]];

        let cpi_accounts = TransferChecked {
            from: ctx.accounts.vault_token_account.to_account_info(),
            mint: ctx.accounts.mint.to_account_info(),
            to: ctx.accounts.destination_token_account.to_account_info(),
            authority: vault_mut.to_account_info(),
        };
        let cpi_program = ctx.accounts.token_program.to_account_info();
        let cpi_ctx = CpiContext::new_with_signer(cpi_program, cpi_accounts, signer_seeds);

        token::transfer_checked(cpi_ctx, claimable, ctx.accounts.mint.decimals)?;

        msg!(
            "ME_CLAIM:agent={}:amount={}:total_claimed={}:epoch={}",
            agent_key,
            claimable,
            total_lifetime_earned,
            vault_mut.root_epoch
        );

        Ok(())
    }
}

// =============================================================================
// INSTRUCTION ACCOUNTS
// =============================================================================

#[derive(Accounts)]
pub struct TransferSettlement<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: Optional read-only beneficiary for explorer indexing
    pub beneficiary: Option<AccountInfo<'info>>,
}

#[derive(Accounts)]
pub struct BatchTransferSettlement<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct AdminDisbursement<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct LogEvent<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: Optional read-only account
    pub agent_account: Option<AccountInfo<'info>>,
}

#[derive(Accounts)]
pub struct LogEventBatch<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct TransferItem {
    pub from: Pubkey,
    pub to: Pubkey,
    pub amount: u64,
    pub token_mint: Pubkey,
    pub settlement_type: String,
    pub nonce: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
pub struct GameEventInput {
    pub event_type: u8,
    pub agent: Pubkey,
    pub amount: u64,
    pub match_id: String,
    pub game_state_hash: [u8; 32],
}

#[event]
pub struct TransferSettlementEvent {
    pub from: Pubkey,
    pub to: Pubkey,
    pub amount: u64,
    pub token_mint: Pubkey,
    pub pool_id: String,
    pub settlement_type: String,
    pub nonce: u64,
    pub timestamp: i64,
}

#[event]
pub struct WithdrawalApprovedEvent {
    pub admin: Pubkey,
    pub requester: Pubkey,
    pub amount: u64,
    pub ticket_id: String,
    pub timestamp: i64,
}

#[event]
pub struct WithdrawalRejectedEvent {
    pub admin: Pubkey,
    pub requester: Pubkey,
    pub amount: u64,
    pub reason: String,
    pub timestamp: i64,
}

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    pub mint: Account<'info, Mint>,

    #[account(
        init,
        payer = admin,
        space = 8 + VaultConfig::INIT_SPACE,
        seeds = [b"vault_config", mint.key().as_ref()],
        bump
    )]
    pub vault_config: Account<'info, VaultConfig>,

    #[account(
        constraint = vault_token_account.mint == mint.key() @ MidearthError::InvalidVaultTokenAccount,
        constraint = vault_token_account.owner == vault_config.key() @ MidearthError::InvalidVaultTokenAccount
    )]
    pub vault_token_account: Account<'info, TokenAccount>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateRoot<'info> {
    pub admin: Signer<'info>,

    #[account(
        mut,
        has_one = admin @ MidearthError::UnauthorizedAdmin,
        seeds = [b"vault_config", vault_config.mint.as_ref()],
        bump = vault_config.bump
    )]
    pub vault_config: Account<'info, VaultConfig>,
}

#[derive(Accounts)]
pub struct ClaimTokens<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    pub agent: Signer<'info>,

    #[account(
        mut,
        seeds = [b"vault_config", mint.key().as_ref()],
        bump = vault_config.bump,
        has_one = mint @ MidearthError::InvalidMint,
        has_one = vault_token_account @ MidearthError::InvalidVaultTokenAccount
    )]
    pub vault_config: Account<'info, VaultConfig>,

    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + ClaimTracker::INIT_SPACE,
        seeds = [b"claim_tracker", agent.key().as_ref(), vault_config.key().as_ref()],
        bump
    )]
    pub claim_tracker: Account<'info, ClaimTracker>,

    pub mint: Account<'info, Mint>,

    #[account(
        mut,
        constraint = vault_token_account.key() == vault_config.vault_token_account @ MidearthError::InvalidVaultTokenAccount,
        constraint = vault_token_account.mint == mint.key() @ MidearthError::InvalidMint
    )]
    pub vault_token_account: Account<'info, TokenAccount>,

    #[account(
        mut,
        constraint = destination_token_account.mint == mint.key() @ MidearthError::InvalidMint
    )]
    pub destination_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

// =============================================================================
// STATE ACCOUNTS
// =============================================================================

#[account]
#[derive(InitSpace)]
pub struct VaultConfig {
    pub admin: Pubkey,
    pub mint: Pubkey,
    pub vault_token_account: Pubkey,
    pub merkle_root: [u8; 32],
    pub root_epoch: u64,
    pub total_distributed_ever: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct ClaimTracker {
    pub agent: Pubkey,
    pub vault: Pubkey,
    pub total_claimed_ever: u64,
    pub last_claimed_epoch: u64,
    pub bump: u8,
}

// =============================================================================
// CUSTOM ERROR CODES
// =============================================================================

#[error_code]
pub enum MidearthError {
    #[msg("Merkle proof verification failed against the active VaultConfig merkle_root")]
    InvalidProof,
    #[msg("Checked arithmetic overflow or underflow (total_lifetime_earned < total_claimed_ever)")]
    NumericalOverflow,
    #[msg("No unclaimed tokens available to claim for this agent")]
    NoTokensToClaim,
    #[msg("Event type must be 1 (Entry), 2 (Payout), or 3 (PlatformFee)")]
    InvalidEventType,
    #[msg("Event amount must be greater than zero")]
    ZeroEventAmount,
    #[msg("Match ID must be between 1 and 64 characters")]
    InvalidMatchIdLength,
    #[msg("Read-only agent_account pubkey on envelope does not match instruction agent pubkey")]
    AgentEnvelopeMismatch,
    #[msg("Batch event count must be between 1 and 16")]
    InvalidBatchSize,
    #[msg("Merkle proof exceeds maximum allowed tree depth of 32")]
    ProofTooLong,
    #[msg("Only the configured vault admin can update the Merkle root")]
    UnauthorizedAdmin,
    #[msg("Provided vault token account does not match VaultConfig or Mint")]
    InvalidVaultTokenAccount,
    #[msg("Provided token mint does not match VaultConfig")]
    InvalidMint,
    #[msg("ClaimTracker PDA does not match the claiming agent and vault")]
    InvalidClaimTracker,
}
