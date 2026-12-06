// Everything the wallet flow sends, built from the IDL (no network). Same account lists as the keeper (keeper/src/chain.ts)
// and the 5 Dec devnet rehearsal: first add (wrap SOL + move into the game), bet, call-out, player record; later adds,
// take-outs and parked-money recovery through MagicBlock's shuttle (6 Dec devnet test).
import { Buffer } from 'buffer'
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import {
  ASSOCIATED_TOKEN_PROGRAM_ID, NATIVE_MINT, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction, createSyncNativeInstruction, getAssociatedTokenAddressSync,
} from '@solana/spl-token'
import {
  DELEGATION_PROGRAM_ID, EPHEMERAL_SPL_TOKEN_PROGRAM_ID, EPHEMERAL_VAULT_ID, MAGIC_CONTEXT_ID, MAGIC_PROGRAM_ID,
  PERMISSION_PROGRAM_ID, delegateBufferPdaFromDelegatedAccountAndOwnerProgram, delegateEphemeralAtaIx,
  delegateSpl, delegationMetadataPdaFromDelegatedAccount, delegationRecordPdaFromDelegatedAccount, deriveEphemeralAta,
  deriveShuttleAta, deriveShuttleWalletAta, deriveVault, deriveVaultAta, initEphemeralAtaIx, permissionPdaFromAccount,
  transferToVaultIx, withdrawSpl,
} from '@magicblock-labs/ephemeral-rollups-sdk'
import { IDL, PROGRAM_ID, TEE_VALIDATOR, betPda, configPda, poolPda, profilePda, slotPda } from './game.ts'
import { DECIMALS, type Currency } from './currency.ts'

// ------------------------------------------------------------------ instructions from the IDL

type Flat = { name: string; signer: boolean; writable: boolean }
function flatten(accounts: any[]): Flat[] {
  return accounts.flatMap((a: any) => (a.accounts ? flatten(a.accounts) : [{ name: a.name, signer: !!a.signer, writable: !!a.writable }]))
}
const FIXED: Record<string, PublicKey> = {
  system_program: SystemProgram.programId, token_program: TOKEN_PROGRAM_ID, associated_token_program: ASSOCIATED_TOKEN_PROGRAM_ID,
  permission_program: PERMISSION_PROGRAM_ID, ephemeral_vault: EPHEMERAL_VAULT_ID, vault: EPHEMERAL_VAULT_ID,
  magic_program: MAGIC_PROGRAM_ID, magic_context: MAGIC_CONTEXT_ID, delegation_program: DELEGATION_PROGRAM_ID,
  ephemeral_token_program: EPHEMERAL_SPL_TOKEN_PROGRAM_ID, owner_program: PROGRAM_ID, validator: TEE_VALIDATOR,
}
function ix(name: string, args: Buffer, accounts: Record<string, PublicKey>): TransactionInstruction {
  const def = IDL.instructions.find((i: any) => i.name === name)
  if (!def) throw new Error(`no instruction ${name} in IDL`)
  const keys = flatten(def.accounts).map((a) => {
    const pubkey = accounts[a.name] ?? FIXED[a.name]
    if (!pubkey) throw new Error(`${name}: no account for ${a.name}`)
    return { pubkey, isSigner: a.signer, isWritable: a.writable }
  })
  return new TransactionInstruction({ programId: PROGRAM_ID, keys, data: Buffer.concat([Buffer.from(def.discriminator), args]) })
}
const u8 = (v: number) => Buffer.from([v])
const u64 = (v: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(v); return b }
export const tokenAccount = (owner: PublicKey, mint: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true)

// ------------------------------------------------------------------ amounts

/** "0.1" SOL -> 100000000n, exactly (string maths, never floats). null for anything that isn't a plain positive number
 * with at most the currency's decimals. */
export function toUnits(text: string, c: Currency): bigint | null {
  const s = text.trim()
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') return null
  const [whole, frac = ''] = s.split('.')
  if (frac.length > DECIMALS[c]) return null
  return BigInt(whole || '0') * 10n ** BigInt(DECIMALS[c]) + BigInt((frac + '0'.repeat(DECIMALS[c])).slice(0, DECIMALS[c]) || '0')
}

// ------------------------------------------------------------------ playing (rollup transactions, the player signs alone)

export function placeBetIxs(o: { player: PublicKey; slotId: number; mint: PublicKey; call: number; real: number; amount: bigint }): TransactionInstruction[] {
  const slot = slotPda(o.slotId)
  const bet = betPda(o.slotId, o.player)
  return [
    ix('place_bet', Buffer.concat([u8(o.call), u8(o.real), u64(o.amount)]), {
      player: o.player, config: configPda, slot, pool: poolPda(o.slotId), bet,
      player_tokens: tokenAccount(o.player, o.mint), slot_tokens: tokenAccount(slot, o.mint),
    }),
    ix('protect_bet', Buffer.alloc(0), { player: o.player, slot, bet, bet_permission: permissionPdaFromAccount(bet) }),
  ]
}

export function challengeIx(o: { player: PublicKey; slotId: number; target: number; saysLie: boolean }): TransactionInstruction {
  return ix('challenge', Buffer.concat([u8(o.target), u8(o.saysLie ? 1 : 0)]), { player: o.player, slot: slotPda(o.slotId) })
}

// ------------------------------------------------------------------ one-time player record (Solana transaction)

export function joinIxs(player: PublicKey): TransactionInstruction[] {
  const profile = profilePda(player)
  return [
    ix('create_profile', Buffer.alloc(0), { player, profile }),
    ix('delegate_profile', Buffer.alloc(0), {
      player, profile,
      buffer_profile: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(profile, PROGRAM_ID),
      delegation_record_profile: delegationRecordPdaFromDelegatedAccount(profile),
      delegation_metadata_profile: delegationMetadataPdaFromDelegatedAccount(profile),
    }),
  ]
}

// ------------------------------------------------------------------ money in and out
//
// The player's game account (eATA) goes to the rollup on the FIRST add and never comes back while they play: handing it
// back and re-delegating left stale rollup copies (bets failed with 3007, 6 Dec). Every later add and every take-out
// goes through a MagicBlock "shuttle": a one-off account that carries the amount across and merges into the game
// account (or into the wallet) within seconds. MagicBlock charges 0.003 SOL per shuttle. Tested on devnet 6 Dec,
// keeper/src/shuttle-test.ts, 32/32: bets keep riding during a take-out and the rollup balance is exact to the unit.

export interface Step { what: string; ix: TransactionInstruction }

/** MagicBlock's fee per shuttle add or take-out, paid in SOL by the wallet (e-token-api consts.rs). */
export const SHUTTLE_FEE_LAMPORTS = 3_000_000n
export const newShuttleId = () => Math.floor(Math.random() * 0xffff_ffff)

function wrapSteps(owner: PublicKey, mint: PublicKey, amount: bigint): Step[] {
  const ata = tokenAccount(owner, mint)
  const steps: Step[] = [{ what: 'token account', ix: createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, mint) }]
  if (mint.equals(NATIVE_MINT)) {
    steps.push({ what: 'wrap SOL', ix: SystemProgram.transfer({ fromPubkey: owner, toPubkey: ata, lamports: amount }) })
    steps.push({ what: 'sync', ix: createSyncNativeInstruction(ata) })
  }
  return steps
}

/** FIRST add only (game account not on the rollup yet): one Solana transaction, no shuttle fee. SOL is wrapped on the way in. */
export function depositPlan(o: { owner: PublicKey; mint: PublicKey; amount: bigint; eataExists: boolean; eataDelegated: boolean }): Step[] {
  const [eata] = deriveEphemeralAta(o.owner, o.mint)
  const [vault] = deriveVault(o.mint)
  const steps = wrapSteps(o.owner, o.mint, o.amount)
  if (!o.eataExists) steps.push({ what: 'game account', ix: initEphemeralAtaIx(eata, o.owner, o.mint, o.owner) })
  steps.push({ what: 'move in', ix: transferToVaultIx(eata, vault, o.mint, tokenAccount(o.owner, o.mint), deriveVaultAta(o.mint, vault), o.owner, o.amount) })
  if (!o.eataDelegated) steps.push({ what: 'hand to the rollup', ix: delegateEphemeralAtaIx(o.owner, eata, TEE_VALIDATOR) })
  return steps
}

/** Every later add, once the game account is live on the rollup: wrap (SOL) + shuttle in. Never as a first add (the
 * shuttle can beat the game account to the rollup and park; see recoverPlan). */
export async function shuttleAddPlan(o: { owner: PublicKey; mint: PublicKey; amount: bigint; shuttleId: number }): Promise<Step[]> {
  const ixs = await delegateSpl(o.owner, o.mint, o.amount, { validator: TEE_VALIDATOR, shuttleId: o.shuttleId })
  return [...wrapSteps(o.owner, o.mint, o.amount), ...ixs.map((ix) => ({ what: 'shuttle in', ix }))]
}

/** Every take-out: one Solana transaction; the game account stays on the rollup (open bets keep riding). SOL lands as
 * plain SOL, USDC in the wallet's USDC account. */
export async function shuttleOutPlan(o: { owner: PublicKey; mint: PublicKey; amount: bigint; shuttleId: number }): Promise<Step[]> {
  const usdc = !o.mint.equals(NATIVE_MINT)
  const ixs = await withdrawSpl(o.owner, o.mint, o.amount, { validator: TEE_VALIDATOR, shuttleId: o.shuttleId, initAtasIfMissing: usdc })
  return ixs.map((ix) => ({ what: 'shuttle out', ix }))
}

/** A shuttle's metadata account: owner(32) payer(32) id(u32) bump(1) pad(3) = 72 bytes, owned by the eSPL program. */
export const SHUTTLE_META_SIZE = 72
export function parseShuttleMeta(data: Uint8Array): { owner: PublicKey; payer: PublicKey; id: number } {
  const b = Buffer.from(data)
  return { owner: new PublicKey(b.subarray(0, 32)), payer: new PublicKey(b.subarray(32, 64)), id: b.readUInt32LE(64) }
}
/** The shuttle's balance record (eATA layout: owner, mint, amount at 64). */
export const shuttleRecord = (meta: PublicKey, mint: PublicKey) => deriveShuttleAta(meta, mint)[0]

/**
 * Parked money back to the wallet: eSPL instruction #32 RecoverAndCloseShuttleToOwner (permissionless, Solana only, not
 * in SDK 0.18; accounts from e-token/src/processor/recover_and_close_shuttle_to_owner.rs). It pays into the owner's
 * token account, so SOL is unwrapped right after in the same transaction.
 */
export function recoverPlan(o: { owner: PublicKey; mint: PublicKey; meta: PublicKey; payer: PublicKey }): Step[] {
  const ata = tokenAccount(o.owner, o.mint)
  const [vault] = deriveVault(o.mint)
  const w = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: true })
  const r = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false })
  const steps: Step[] = [
    { what: 'token account', ix: createAssociatedTokenAccountIdempotentInstruction(o.owner, ata, o.owner, o.mint) },
    { what: 'recover', ix: new TransactionInstruction({
      programId: EPHEMERAL_SPL_TOKEN_PROGRAM_ID,
      keys: [w(o.payer), w(o.meta), w(shuttleRecord(o.meta, o.mint)), w(deriveShuttleWalletAta(o.mint, o.meta)), w(ata),
        r(o.mint), r(vault), w(deriveVaultAta(o.mint, vault)), r(TOKEN_PROGRAM_ID)],
      data: Buffer.from([32]),
    }) },
  ]
  if (o.mint.equals(NATIVE_MINT)) steps.push({ what: 'unwrap', ix: createCloseAccountInstruction(ata, o.owner, o.owner) })
  return steps
}
