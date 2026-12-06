// Money in and out of the rollup for the test bots, the way the app does it since 6 Dec: the bot's game account
// (eATA) never leaves the rollup; a take-out or a top-up rides a MagicBlock shuttle (0.003 SOL fee each, paid by the
// bot's own SOL). Handing the game account back and re-delegating it left stale rollup copies (3007 on bets), which
// broke one bot per exit cycle on 5-6 Dec. Proven on devnet by src/shuttle-test.ts (32/32). Pure builders + one waiter.
import { PublicKey, SystemProgram, TransactionInstruction, type Connection } from "@solana/web3.js";
import {
  NATIVE_MINT, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createCloseAccountInstruction,
  createSyncNativeInstruction, getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  EPHEMERAL_SPL_TOKEN_PROGRAM_ID, delegateSpl, deriveShuttleAta, deriveShuttleEphemeralAta, deriveShuttleWalletAta,
  deriveVault, deriveVaultAta, withdrawSpl,
} from "@magicblock-labs/ephemeral-rollups-sdk";

export const SHUTTLE_FEE_LAMPORTS = 3_000_000; // e-token-api consts.rs SPONSORED_SHUTTLE_DELEGATION_SETUP_LAMPORTS
export const newShuttleId = () => Math.floor(Math.random() * 0xffff_ffff);
const ataOf = (owner: PublicKey, mint: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);

/** Take `amount` out to the wallet (SOL lands as plain SOL, USDC in the wallet's USDC account). */
export async function shuttleOutIxs(owner: PublicKey, mint: PublicKey, amount: bigint, validator: PublicKey, shuttleId: number) {
  return withdrawSpl(owner, mint, amount, { validator, shuttleId, initAtasIfMissing: !mint.equals(NATIVE_MINT) });
}

/** Put `amount` back in (SOL is wrapped first). Only for a game account that is already on the rollup. */
export async function shuttleInIxs(owner: PublicKey, mint: PublicKey, amount: bigint, validator: PublicKey, shuttleId: number) {
  const ata = ataOf(owner, mint);
  const ixs: TransactionInstruction[] = [createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, mint)];
  if (mint.equals(NATIVE_MINT)) ixs.push(SystemProgram.transfer({ fromPubkey: owner, toPubkey: ata, lamports: amount }), createSyncNativeInstruction(ata));
  return [...ixs, ...(await delegateSpl(owner, mint, amount, { validator, shuttleId }))];
}

/** eSPL #32 RecoverAndCloseShuttleToOwner: a parked shuttle's money back to the owner's token account (SOL unwrapped). */
export function recoverIxs(owner: PublicKey, mint: PublicKey, meta: PublicKey, payer: PublicKey): TransactionInstruction[] {
  const ata = ataOf(owner, mint);
  const [vault] = deriveVault(mint);
  const w = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: true });
  const r = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false });
  const ixs = [
    createAssociatedTokenAccountIdempotentInstruction(owner, ata, owner, mint),
    new TransactionInstruction({
      programId: EPHEMERAL_SPL_TOKEN_PROGRAM_ID,
      keys: [w(payer), w(meta), w(deriveShuttleAta(meta, mint)[0]), w(deriveShuttleWalletAta(mint, meta)), w(ata), r(mint), r(vault),
        w(deriveVaultAta(mint, vault)), r(TOKEN_PROGRAM_ID)],
      data: Buffer.from([32]),
    }),
  ];
  if (mint.equals(NATIVE_MINT)) ixs.push(createCloseAccountInstruction(ata, owner, owner));
  return ixs;
}

export type ShuttleEnd = { done: true } | { done: false; parked: { meta: PublicKey; payer: PublicKey; amount: bigint } | null };
/** Wait for a shuttle to finish (its metadata account closes, ~2 s on devnet). Not closed in time: parked (record back
 * on Solana with money on it, recover it) or still moving (leave it). */
export async function waitShuttle(base: Connection, owner: PublicKey, mint: PublicKey, shuttleId: number, seconds = 90): Promise<ShuttleEnd> {
  const [meta] = deriveShuttleEphemeralAta(owner, mint, shuttleId);
  for (let i = 0; i < seconds / 2; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    if ((await base.getAccountInfo(meta, "confirmed").catch(() => undefined)) === null) return { done: true };
  }
  const [m, rec] = await base.getMultipleAccountsInfo([meta, deriveShuttleAta(meta, mint)[0]], "confirmed");
  if (m && rec && rec.owner.equals(EPHEMERAL_SPL_TOKEN_PROGRAM_ID) && rec.data.length >= 72 && rec.data.readBigUInt64LE(64) > 0n) {
    return { done: false, parked: { meta, payer: new PublicKey(m.data.subarray(32, 64)), amount: rec.data.readBigUInt64LE(64) } };
  }
  return { done: false, parked: null };
}
