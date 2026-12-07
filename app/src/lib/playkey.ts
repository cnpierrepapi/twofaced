// The play key (PLAN 16, his pick 7 Dec). Phantom test-runs every transaction on Solana and blocks two kinds we need:
// rollup bets (the table belongs to the rollup, so the test-run fails) and token approvals ("this dApp can withdraw
// your funds later"). So the wallet signs one plain message at sign-in; its signature is hashed into a game key, the
// play key, which is the player in the game: it holds the game money, bets, calls people out, adds and takes out,
// all without popups. The wallet only signs that message and plain transfers into the play key. Same wallet + same
// message = same signature (ed25519 is deterministic) = same play key, so a closed tab never loses anything.
//
// Money rules: Solana won't leave a plain account between 0 and ~0.00089 SOL, so the play key keeps RESERVE_LAMPORTS
// at all times, or goes to exactly 0 when everything goes home. Every amount the wallet pays is computed up front.
import { Keypair, PublicKey, SystemProgram, type TransactionInstruction } from '@solana/web3.js'
import {
  NATIVE_MINT, createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token'
import { SHUTTLE_FEE_LAMPORTS } from './tx.ts'
import type { Currency } from './currency.ts'

/** Kept in the play key for fees; above Solana's minimum for a plain account (890,880 lamports). */
export const RESERVE_LAMPORTS = 1_000_000n
/** One Solana transaction fee (one signature). */
export const TX_FEE_LAMPORTS = 5_000n
/** First add: seat record, game account, wrapped-SOL account, rollup hand-over, fees. Measured 8,297,130 lamports on
 * devnet (7 Dec e2e). What isn't used stays in the play key and goes home with "send it all". */
export const FIRST_SETUP_LAMPORTS = 9_500_000n
/** Mainnet rent is about twice devnet's (650,240 vs 329,600 lamports for an empty account, 7 Dec), so mainnet gets the
 * all-rent upper bound (8,297,130 * 650,240 / 329,600 = 16,368,632) rounded up, until a mainnet first add is measured. */
export const FIRST_SETUP_MAINNET_LAMPORTS = 17_000_000n
export const firstSetupFor = (network: string | undefined) => (network === 'mainnet' ? FIRST_SETUP_MAINNET_LAMPORTS : FIRST_SETUP_LAMPORTS)

export function playKeyMessage(wallet: string, network: string): string {
  return [
    'TWO FACED play key',
    '',
    'Signing this makes your play key for app.twofaced.fun. Your game money lives with that key.',
    'Only sign this on app.twofaced.fun. Anyone with this signature can spend your game money.',
    'Signing moves nothing in this wallet.',
    '',
    `Wallet: ${wallet}`,
    `Network: ${network}`,
    'Version: 1',
  ].join('\n')
}

/** sha256(signature) is the play key's seed. */
export async function derivePlayKey(signature: Uint8Array): Promise<Keypair> {
  const seed = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(signature)))
  return Keypair.fromSeed(seed)
}

const ata = (owner: PublicKey, mint: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true)

/** What the wallet sends the play key before an add: the stake (SOL) or the tokens (USDC), plus whatever SOL the play
 * key is short of for this add's fees while keeping its reserve. The stake always comes from the wallet. */
export function fundPlan(o: {
  wallet: PublicKey; playKey: PublicKey; currency: Currency; mint: PublicKey; units: bigint; first: boolean; playKeyLamports: bigint
  /** deposit for a play key token account that has to be made again (e.g. after a parked-money recovery closed it) */
  extraLamports?: bigint
  network?: string
}): { lamports: bigint; ixs: TransactionInstruction[] } {
  const fees = (o.first ? firstSetupFor(o.network) : SHUTTLE_FEE_LAMPORTS + TX_FEE_LAMPORTS) + (o.extraLamports ?? 0n)
  const short = fees + RESERVE_LAMPORTS - o.playKeyLamports
  const lamports = (o.currency === 'SOL' ? o.units : 0n) + (short > 0n ? short : 0n)
  const ixs: TransactionInstruction[] = []
  if (lamports > 0n) ixs.push(SystemProgram.transfer({ fromPubkey: o.wallet, toPubkey: o.playKey, lamports }))
  if (o.currency !== 'SOL') {
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(o.wallet, ata(o.playKey, o.mint), o.playKey, o.mint))
    ixs.push(createTransferInstruction(ata(o.wallet, o.mint), ata(o.playKey, o.mint), o.wallet, o.units))
  }
  return { lamports, ixs }
}

/** SOL the wallet tops up before a take-out: the shuttle fee and two transaction fees (shuttle out, send home). */
export function takeOutTopUp(playKeyLamports: bigint, extraLamports = 0n): bigint {
  const short = SHUTTLE_FEE_LAMPORTS + 2n * TX_FEE_LAMPORTS + RESERVE_LAMPORTS + extraLamports - playKeyLamports
  return short > 0n ? short : 0n
}

/** A take-out that landed in the play key goes on to the wallet (signed and paid by the play key). */
export function homePlan(o: { playKey: PublicKey; wallet: PublicKey; currency: Currency; mint: PublicKey; units: bigint }): TransactionInstruction[] {
  if (o.currency === 'SOL') return [SystemProgram.transfer({ fromPubkey: o.playKey, toPubkey: o.wallet, lamports: o.units })]
  return [
    createAssociatedTokenAccountIdempotentInstruction(o.playKey, ata(o.wallet, o.mint), o.wallet, o.mint),
    createTransferInstruction(ata(o.playKey, o.mint), ata(o.wallet, o.mint), o.playKey, o.units),
  ]
}

/** Everything the play key holds on Solana, home: tokens to the wallet, then all SOL less the fee, so the play key ends
 * at exactly 0. Its token accounts stay open (a take-out needs them; their deposits stay parked in them). Empty when it
 * isn't worth a fee. */
export function sweepPlan(o: { playKey: PublicKey; wallet: PublicKey; lamports: bigint; tokens: { mint: PublicKey; units: bigint }[] }): TransactionInstruction[] {
  const ixs: TransactionInstruction[] = []
  for (const t of o.tokens) {
    if (t.units > 0n && !t.mint.equals(NATIVE_MINT)) {
      ixs.push(createAssociatedTokenAccountIdempotentInstruction(o.playKey, ata(o.wallet, t.mint), o.wallet, t.mint))
      ixs.push(createTransferInstruction(ata(o.playKey, t.mint), ata(o.wallet, t.mint), o.playKey, t.units))
    }
  }
  if (o.lamports > TX_FEE_LAMPORTS) ixs.push(SystemProgram.transfer({ fromPubkey: o.playKey, toPubkey: o.wallet, lamports: o.lamports - TX_FEE_LAMPORTS }))
  return ixs
}

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
const keyName = (network: string, wallet: string) => `tf-playkey-${network}-${wallet}`

/** Kept in this tab only (sessionStorage). Lost on close, made again from one message signature. */
export function savePlayKey(store: Store, network: string, wallet: string, k: Keypair | null) {
  if (!k) return store.removeItem(keyName(network, wallet))
  store.setItem(keyName(network, wallet), JSON.stringify(Array.from(k.secretKey)))
}

export function loadPlayKey(store: Store, network: string, wallet: string): Keypair | null {
  try {
    const v = JSON.parse(store.getItem(keyName(network, wallet)) ?? 'null')
    if (!Array.isArray(v) || v.length !== 64) return null
    return Keypair.fromSecretKey(Uint8Array.from(v))
  } catch { return null }
}
