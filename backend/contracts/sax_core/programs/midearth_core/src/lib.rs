use anchor_lang::prelude::*;

declare_id!("5sKg9Am8KvPFbwCuktC5TGCcCLUZYaTQa4JX9iQxHCqg");

/// Maximum length of a `match_id` string in `log_game_event` to bound instruction size.
pub const MAX_MATCH_ID_LEN: usize = 64;
/// Maximum number of events in a single `log_game_event_batch` instruction.
pub const MAX_BATCH_EVENTS: usize = 16;

/// Event type constants for `ME_AUDIT` structured logs.
pub const EVENT_TYPE_ENTRY: u8 = 1;
pub const EVENT_TYPE_PAYOUT: u8 = 2;
pub const EVENT_TYPE_PLATFORM_FEE: u8 = 3;

// The MIDEARTH reference also has a Merkle vault (initialize_vault, update_root, claim_tokens). It is
// REMOVED here: initialize_vault was permissionless and one admin key could drain the vault (doc 09, findings
// F1 and F2), and this server never uses it. Error codes are kept unchanged so existing codes keep their numbers.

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
    /// `Proxplay.ai Protocol: Transfer Settlement (From -> To, Amount, Pool ID)`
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
        msg!("[Proxplay.ai Protocol] Settlement: {}", settlement_type);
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
            msg!("[Proxplay.ai Protocol] Settlement: {}", t.settlement_type);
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
        msg!("[Proxplay.ai Protocol] Security Gate: WITHDRAWAL_APPROVED");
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
        msg!("[Proxplay.ai Protocol] Security Gate: WITHDRAWAL_REJECTED");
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
