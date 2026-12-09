//! Proxplay.ai withdrawal program.
//!
//! HONEST TRUST MODEL: a Solana program cannot read the MidEarth database, so it cannot know that a user really has a
//! balance. Instead the off-chain server (which owns the ledger and has already debited the user) signs an ed25519
//! ATTESTATION with a configured `authority` key. This program releases tokens from the treasury vault only when:
//!   1. an ed25519 precompile instruction, verified by the runtime, is in the SAME transaction, signed by `config.authority`;
//!   2. the signed message binds program id, config, mint, recipient wallet, amount, request id and expiry, and every
//!      one of those equals what this instruction actually does;
//!   3. a per-request nonce PDA is created (init fails if it already exists, so a request id can pay out exactly once);
//!   4. the program is not paused, the amount is within the per-tx cap and the attestation has not expired.
//! A compromised `authority` key can still approve withdrawals up to the cap, so keep it in a KMS, keep caps low,
//! and rely on `pause`. The program cannot make a wrong off-chain ledger right.
//!
//! Conventions reused from the MidEarth reference program: config PDA doubles as the vault token authority, PDA signer
//! seeds on TransferChecked, `#[error_code]`, InitSpace, `ME_` prefixed audit logs. The config PDA additionally includes
//! the admin in its seeds so nobody can front run `initialize` for a mint (reference audit finding F1).
use anchor_lang::prelude::*;
/// Native Ed25519 signature verification program.
pub const ED25519_PROGRAM_ID: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");
use anchor_lang::solana_program::sysvar::instructions::{load_current_index_checked, load_instruction_at_checked};
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

// Local test id. Generate a real one per cluster with `solana-keygen new -o target/deploy/withdrawal-keypair.json` and
// replace it (scripts/devnet-setup.sh does this for devnet). Never reuse a devnet id on mainnet.
declare_id!("G4MSBB9srobhzH1eGZztENfrw2sz6BMsvLLqyCMNQCtH");

pub const ATTESTATION_DOMAIN: [u8; 16] = *b"SAX_WITHDRAW_V01";
pub const ATTESTATION_LEN: usize = 16 + 32 + 32 + 32 + 32 + 8 + 16 + 8;
/// Longest allowed validity window of an attestation, bounds the damage of a leaked signed message.
pub const MAX_ATTESTATION_TTL_SECS: i64 = 3600;
pub const CONFIG_SEED: &[u8] = b"config";
pub const NONCE_SEED: &[u8] = b"nonce";

#[program]
pub mod withdrawal {
    use super::*;

    /// Creates the treasury config. `admin` signs and pays. The vault token account must be owned by the config PDA.
    pub fn initialize(ctx: Context<Initialize>, authority: Pubkey, max_per_tx: u64) -> Result<()> {
        require!(max_per_tx > 0, WithdrawError::InvalidCap);
        require!(authority != Pubkey::default(), WithdrawError::InvalidAuthority);
        // The vault must hold no side doors: no delegate and no close authority.
        let v = &ctx.accounts.vault_token_account;
        require!(v.delegate.is_none(), WithdrawError::InvalidVault);
        require!(v.close_authority.is_none(), WithdrawError::InvalidVault);
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.pending_admin = Pubkey::default();
        c.authority = authority;
        c.mint = ctx.accounts.mint.key();
        c.vault_token_account = v.key();
        c.max_per_tx = max_per_tx;
        c.paused = false;
        c.total_withdrawn = 0;
        c.bump = ctx.bumps.config;
        msg!("ME_WD_INIT:config={}:admin={}:authority={}:mint={}", c.key(), c.admin, c.authority, c.mint);
        Ok(())
    }

    pub fn set_paused(ctx: Context<AdminOnly>, paused: bool) -> Result<()> {
        ctx.accounts.config.paused = paused;
        msg!("ME_WD_PAUSED:{}", paused);
        Ok(())
    }

    pub fn set_max_per_tx(ctx: Context<AdminOnly>, max_per_tx: u64) -> Result<()> {
        require!(max_per_tx > 0, WithdrawError::InvalidCap);
        ctx.accounts.config.max_per_tx = max_per_tx;
        Ok(())
    }

    /// Rotates the attestation signer (key compromise response).
    pub fn set_authority(ctx: Context<AdminOnly>, authority: Pubkey) -> Result<()> {
        require!(authority != Pubkey::default(), WithdrawError::InvalidAuthority);
        ctx.accounts.config.authority = authority;
        Ok(())
    }

    /// Two step admin handover, step 1.
    pub fn propose_admin(ctx: Context<AdminOnly>, new_admin: Pubkey) -> Result<()> {
        ctx.accounts.config.pending_admin = new_admin;
        Ok(())
    }

    /// Step 2. The config PDA seeds keep the ORIGINAL admin, so the stored admin may differ from the seed admin.
    pub fn accept_admin(ctx: Context<AcceptAdmin>) -> Result<()> {
        let c = &mut ctx.accounts.config;
        require!(
            c.pending_admin != Pubkey::default() && c.pending_admin == ctx.accounts.new_admin.key(),
            WithdrawError::Unauthorized
        );
        c.admin = c.pending_admin;
        c.pending_admin = Pubkey::default();
        Ok(())
    }

    /// Releases `amount` from the vault to the recipient token account, if and only if a matching signed attestation
    /// is the instruction right before this one. Anyone may submit (relayer pays the fee and the nonce rent).
    pub fn withdraw(ctx: Context<Withdraw>, request_id: [u8; 16], amount: u64, expiry: i64) -> Result<()> {
        let config = &ctx.accounts.config;
        let now = Clock::get()?.unix_timestamp;
        check_policy(config.paused, config.max_per_tx, amount, now, expiry)?;

        let expected = attestation_message(
            &crate::ID,
            &config.key(),
            &config.mint,
            &ctx.accounts.recipient_authority.key(),
            amount,
            &request_id,
            expiry,
        );
        verify_ed25519_attestation(&ctx.accounts.instructions, &config.authority, &expected)?;

        // The nonce PDA was created by `init`: reaching here means this request id was never paid before.
        let recipient = ctx.accounts.recipient_authority.key();
        let config_key = ctx.accounts.config.key();
        let n = &mut ctx.accounts.nonce;
        n.config = config_key;
        n.request_id = request_id;
        n.recipient = recipient;
        n.amount = amount;
        n.executed_at = now;
        n.bump = ctx.bumps.nonce;

        let cfg = &mut ctx.accounts.config;
        cfg.total_withdrawn = cfg.total_withdrawn.checked_add(amount).ok_or(WithdrawError::Overflow)?;

        let admin_seed = ctx.accounts.config_admin_seed.key();
        let mint_key = cfg.mint;
        let bump = [cfg.bump];
        let seeds: &[&[u8]] = &[CONFIG_SEED, mint_key.as_ref(), admin_seed.as_ref(), &bump];
        let signer = &[seeds];
        token::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.vault_token_account.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.recipient_token_account.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                signer,
            ),
            amount,
            ctx.accounts.mint.decimals,
        )?;
        msg!("ME_WD:request={:?}:recipient={}:amount={}", request_id, recipient, amount);
        emit!(WithdrawalExecuted { config: config_key, request_id, recipient, amount });
        Ok(())
    }
}

/// Canonical signed message. The off-chain encoder (apps/server/src/finance/attestation.ts) must produce identical bytes.
pub fn attestation_message(
    program_id: &Pubkey,
    config: &Pubkey,
    mint: &Pubkey,
    recipient: &Pubkey,
    amount: u64,
    request_id: &[u8; 16],
    expiry: i64,
) -> [u8; ATTESTATION_LEN] {
    let mut m = [0u8; ATTESTATION_LEN];
    let mut o = 0;
    let mut put = |b: &[u8]| {
        m[o..o + b.len()].copy_from_slice(b);
        o += b.len();
    };
    put(&ATTESTATION_DOMAIN);
    put(program_id.as_ref());
    put(config.as_ref());
    put(mint.as_ref());
    put(recipient.as_ref());
    put(&amount.to_le_bytes());
    put(request_id);
    put(&expiry.to_le_bytes());
    m
}

/// The runtime verifies the signature of an Ed25519 program instruction before the transaction runs; if it were invalid
/// the whole transaction would already have failed. We only have to prove WHAT was verified: one signature, by the
/// configured authority, over exactly the expected message, with all data inline in that same instruction (so no
/// offset can point at attacker chosen bytes in a different instruction).
fn verify_ed25519_attestation(sysvar: &AccountInfo, authority: &Pubkey, expected: &[u8]) -> Result<()> {
    let cur = load_current_index_checked(sysvar)? as usize;
    require!(cur > 0, WithdrawError::MissingSignatureInstruction);
    let ix = load_instruction_at_checked(cur - 1, sysvar).map_err(|_| error!(WithdrawError::MissingSignatureInstruction))?;
    require_keys_eq!(ix.program_id, ED25519_PROGRAM_ID, WithdrawError::MissingSignatureInstruction);
    require!(ix.accounts.is_empty(), WithdrawError::BadSignatureInstruction);
    check_ed25519_data(&ix.data, authority, expected)
}

/// Pure policy checks (no accounts), unit tested natively.
pub fn check_policy(paused: bool, max_per_tx: u64, amount: u64, now: i64, expiry: i64) -> Result<()> {
    require!(!paused, WithdrawError::Paused);
    require!(amount > 0, WithdrawError::ZeroAmount);
    require!(amount <= max_per_tx, WithdrawError::OverCap);
    require!(now <= expiry, WithdrawError::Expired);
    require!(expiry <= now.checked_add(MAX_ATTESTATION_TTL_SECS).ok_or(WithdrawError::Overflow)?, WithdrawError::ExpiryTooFar);
    Ok(())
}

/// Pure parser of the Ed25519 precompile instruction data. Layout: u8 count, u8 padding, then a 14 byte offsets struct
/// (sig_off, sig_ix, pk_off, pk_ix, msg_off, msg_size, msg_ix as u16 LE), then the inline payload.
pub fn check_ed25519_data(d: &[u8], authority: &Pubkey, expected: &[u8]) -> Result<()> {
    require!(d.len() >= 16 && d[0] == 1, WithdrawError::BadSignatureInstruction);
    let u16at = |i: usize| u16::from_le_bytes([d[i], d[i + 1]]) as usize;
    let (sig_off, sig_ix, pk_off, pk_ix, msg_off, msg_size, msg_ix) =
        (u16at(2), u16at(4), u16at(6), u16at(8), u16at(10), u16at(12), u16at(14));
    require!(sig_ix == 0xFFFF && pk_ix == 0xFFFF && msg_ix == 0xFFFF, WithdrawError::BadSignatureInstruction);
    require!(msg_size == expected.len(), WithdrawError::AttestationMismatch);
    require!(sig_off + 64 <= d.len(), WithdrawError::BadSignatureInstruction);
    let pk = d.get(pk_off..pk_off + 32).ok_or(WithdrawError::BadSignatureInstruction)?;
    let msg = d.get(msg_off..msg_off + msg_size).ok_or(WithdrawError::BadSignatureInstruction)?;
    require!(pk == authority.as_ref(), WithdrawError::WrongAuthority);
    require!(msg == expected, WithdrawError::AttestationMismatch);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const AUTH: [u8; 32] = [7u8; 32];
    fn pk(b: u8) -> Pubkey { Pubkey::new_from_array([b; 32]) }
    fn msg(amount: u64, mint: u8, recipient: u8, rid: u8, expiry: i64) -> [u8; ATTESTATION_LEN] {
        attestation_message(&pk(1), &pk(2), &pk(mint), &pk(recipient), amount, &[rid; 16], expiry)
    }
    /// Builds Ed25519 instruction data the way web3.js `Ed25519Program` does (signature bytes are dummies: the
    /// runtime, not this program, verifies the signature).
    fn ix_data(signer: &[u8; 32], m: &[u8]) -> Vec<u8> {
        let (sig_off, pk_off, msg_off) = (48u16, 16u16, 112u16);
        let mut d = vec![1u8, 0];
        for v in [sig_off, 0xFFFF, pk_off, 0xFFFF, msg_off, m.len() as u16, 0xFFFF] { d.extend_from_slice(&v.to_le_bytes()); }
        d.extend_from_slice(signer);
        d.extend_from_slice(&[9u8; 64]);
        d.extend_from_slice(m);
        d
    }
    fn name(r: Result<()>) -> String {
        match r.err() {
            Some(anchor_lang::error::Error::AnchorError(a)) => a.error_name.clone(),
            Some(_) => "other".into(),
            None => "ok".into(),
        }
    }
    macro_rules! is { ($r:expr, $e:ident) => { assert_eq!(name($r), stringify!($e)) }; }

    #[test] fn valid_attestation_passes() {
        let m = msg(500, 3, 4, 5, 1000);
        assert!(check_ed25519_data(&ix_data(&AUTH, &m), &Pubkey::new_from_array(AUTH), &m).is_ok());
    }
    #[test] fn wrong_signer_is_rejected() { // "forged" or non authority key
        let m = msg(500, 3, 4, 5, 1000);
        is!(check_ed25519_data(&ix_data(&[8u8; 32], &m), &Pubkey::new_from_array(AUTH), &m), WrongAuthority);
    }
    #[test] fn wrong_amount_is_rejected() {
        let signed = msg(500, 3, 4, 5, 1000);
        let actual = msg(501, 3, 4, 5, 1000);
        is!(check_ed25519_data(&ix_data(&AUTH, &signed), &Pubkey::new_from_array(AUTH), &actual), AttestationMismatch);
    }
    #[test] fn wrong_mint_is_rejected() {
        is!(check_ed25519_data(&ix_data(&AUTH, &msg(500, 3, 4, 5, 1000)), &Pubkey::new_from_array(AUTH), &msg(500, 99, 4, 5, 1000)), AttestationMismatch);
    }
    #[test] fn wrong_recipient_is_rejected() {
        is!(check_ed25519_data(&ix_data(&AUTH, &msg(500, 3, 4, 5, 1000)), &Pubkey::new_from_array(AUTH), &msg(500, 3, 99, 5, 1000)), AttestationMismatch);
    }
    #[test] fn wrong_request_id_or_expiry_is_rejected() {
        let a = Pubkey::new_from_array(AUTH);
        is!(check_ed25519_data(&ix_data(&AUTH, &msg(500, 3, 4, 5, 1000)), &a, &msg(500, 3, 4, 6, 1000)), AttestationMismatch);
        is!(check_ed25519_data(&ix_data(&AUTH, &msg(500, 3, 4, 5, 1000)), &a, &msg(500, 3, 4, 5, 2000)), AttestationMismatch);
    }
    #[test] fn wrong_program_or_config_is_rejected() {
        let a = Pubkey::new_from_array(AUTH);
        let signed = attestation_message(&pk(1), &pk(2), &pk(3), &pk(4), 5, &[5; 16], 9);
        let other_prog = attestation_message(&pk(11), &pk(2), &pk(3), &pk(4), 5, &[5; 16], 9);
        let other_cfg = attestation_message(&pk(1), &pk(12), &pk(3), &pk(4), 5, &[5; 16], 9);
        is!(check_ed25519_data(&ix_data(&AUTH, &signed), &a, &other_prog), AttestationMismatch);
        is!(check_ed25519_data(&ix_data(&AUTH, &signed), &a, &other_cfg), AttestationMismatch);
    }
    #[test] fn offsets_pointing_at_other_instructions_are_rejected() {
        let m = msg(500, 3, 4, 5, 1000);
        let mut d = ix_data(&AUTH, &m);
        d[14] = 0; d[15] = 0; // msg_ix = 0 (another instruction) instead of 0xFFFF
        is!(check_ed25519_data(&d, &Pubkey::new_from_array(AUTH), &m), BadSignatureInstruction);
    }
    #[test] fn truncated_or_multi_signature_data_is_rejected() {
        let m = msg(500, 3, 4, 5, 1000);
        let a = Pubkey::new_from_array(AUTH);
        is!(check_ed25519_data(&[1u8, 0], &a, &m), BadSignatureInstruction);
        let mut d = ix_data(&AUTH, &m);
        d[0] = 2;
        is!(check_ed25519_data(&d, &a, &m), BadSignatureInstruction);
        let mut t = ix_data(&AUTH, &m);
        t.truncate(t.len() - 10);
        assert!(check_ed25519_data(&t, &a, &m).is_err());
    }
    #[test] fn message_layout_is_stable() {
        let m = msg(0x0102, 3, 4, 5, 0x0A0B);
        assert_eq!(m.len(), 176);
        assert_eq!(&m[0..16], b"SAX_WITHDRAW_V01");
        assert_eq!(&m[144..152], &[2, 1, 0, 0, 0, 0, 0, 0]);
        assert_eq!(&m[168..176], &[0x0B, 0x0A, 0, 0, 0, 0, 0, 0]);
    }
    #[test] fn policy_paused() { is!(check_policy(true, 100, 10, 0, 10), Paused); }
    #[test] fn policy_over_cap() { is!(check_policy(false, 100, 101, 0, 10), OverCap); assert!(check_policy(false, 100, 100, 0, 10).is_ok()); }
    #[test] fn policy_zero() { is!(check_policy(false, 100, 0, 0, 10), ZeroAmount); }
    #[test] fn policy_expired() { is!(check_policy(false, 100, 10, 11, 10), Expired); assert!(check_policy(false, 100, 10, 10, 10).is_ok()); }
    #[test] fn policy_expiry_too_far() { is!(check_policy(false, 100, 10, 0, MAX_ATTESTATION_TTL_SECS + 1), ExpiryTooFar); }
    #[test] fn policy_overflow_safe() { is!(check_policy(false, u64::MAX, 1, i64::MAX, i64::MAX), Overflow); }
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    pub mint: Account<'info, Mint>,
    #[account(
        init, payer = admin, space = 8 + Config::INIT_SPACE,
        seeds = [CONFIG_SEED, mint.key().as_ref(), admin.key().as_ref()], bump
    )]
    pub config: Account<'info, Config>,
    #[account(
        constraint = vault_token_account.mint == mint.key() @ WithdrawError::InvalidVault,
        constraint = vault_token_account.owner == config.key() @ WithdrawError::InvalidVault,
    )]
    pub vault_token_account: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    pub admin: Signer<'info>,
    /// CHECK: only used as the PDA seed; the PDA derivation proves it.
    pub config_admin_seed: UncheckedAccount<'info>,
    #[account(
        mut, has_one = admin @ WithdrawError::Unauthorized,
        seeds = [CONFIG_SEED, config.mint.as_ref(), config_admin_seed.key().as_ref()], bump = config.bump
    )]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct AcceptAdmin<'info> {
    pub new_admin: Signer<'info>,
    /// CHECK: PDA seed only.
    pub config_admin_seed: UncheckedAccount<'info>,
    #[account(mut, seeds = [CONFIG_SEED, config.mint.as_ref(), config_admin_seed.key().as_ref()], bump = config.bump)]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
#[instruction(request_id: [u8; 16])]
pub struct Withdraw<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: PDA seed only (the admin the config was created with).
    pub config_admin_seed: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [CONFIG_SEED, mint.key().as_ref(), config_admin_seed.key().as_ref()], bump = config.bump,
        has_one = mint @ WithdrawError::InvalidMint,
        has_one = vault_token_account @ WithdrawError::InvalidVault,
    )]
    pub config: Account<'info, Config>,
    pub mint: Account<'info, Mint>,
    #[account(mut, constraint = vault_token_account.mint == mint.key() @ WithdrawError::InvalidMint)]
    pub vault_token_account: Account<'info, TokenAccount>,
    /// CHECK: the recipient wallet; bound by the signed attestation and by the owner check on the token account.
    pub recipient_authority: UncheckedAccount<'info>,
    #[account(
        mut,
        constraint = recipient_token_account.mint == mint.key() @ WithdrawError::InvalidMint,
        constraint = recipient_token_account.owner == recipient_authority.key() @ WithdrawError::InvalidRecipient,
        constraint = recipient_token_account.key() != vault_token_account.key() @ WithdrawError::InvalidRecipient,
    )]
    pub recipient_token_account: Account<'info, TokenAccount>,
    /// Replay guard: one PDA per request id. `init` fails if it exists.
    #[account(
        init, payer = payer, space = 8 + Nonce::INIT_SPACE,
        seeds = [NONCE_SEED, config.key().as_ref(), request_id.as_ref()], bump
    )]
    pub nonce: Account<'info, Nonce>,
    /// CHECK: address constrained to the instructions sysvar.
    #[account(address = anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub pending_admin: Pubkey,
    pub authority: Pubkey,
    pub mint: Pubkey,
    pub vault_token_account: Pubkey,
    pub max_per_tx: u64,
    pub total_withdrawn: u64,
    pub paused: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Nonce {
    pub config: Pubkey,
    pub request_id: [u8; 16],
    pub recipient: Pubkey,
    pub amount: u64,
    pub executed_at: i64,
    pub bump: u8,
}

#[event]
pub struct WithdrawalExecuted {
    pub config: Pubkey,
    pub request_id: [u8; 16],
    pub recipient: Pubkey,
    pub amount: u64,
}

#[error_code]
pub enum WithdrawError {
    #[msg("Program is paused")]
    Paused,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Amount exceeds the per transaction cap")]
    OverCap,
    #[msg("Attestation expired")]
    Expired,
    #[msg("Attestation expiry is too far in the future")]
    ExpiryTooFar,
    #[msg("Missing ed25519 signature instruction directly before withdraw")]
    MissingSignatureInstruction,
    #[msg("Malformed ed25519 signature instruction")]
    BadSignatureInstruction,
    #[msg("Attestation was not signed by the configured authority")]
    WrongAuthority,
    #[msg("Attestation does not match this withdrawal")]
    AttestationMismatch,
    #[msg("Invalid mint")]
    InvalidMint,
    #[msg("Invalid vault token account")]
    InvalidVault,
    #[msg("Invalid recipient token account")]
    InvalidRecipient,
    #[msg("Invalid cap")]
    InvalidCap,
    #[msg("Invalid authority")]
    InvalidAuthority,
    #[msg("Not the admin")]
    Unauthorized,
    #[msg("Arithmetic overflow")]
    Overflow,
}
