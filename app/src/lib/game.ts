// TWO FACED game model shared by the browser and the server: addresses, decoding, and the plain view of a round.
import { Buffer } from 'buffer'
import { PublicKey } from '@solana/web3.js'
import { BorshAccountsCoder } from '@anchor-lang/core'
import idl from '../twofaced.idl.json'
import type { ProfileView } from './record.ts'
import { DECIMALS, SLOT_IDS as ALL_SLOTS, currencyOfMint, type Currency } from './currency.ts'
import type { Facts, MarketsLive } from './markets.ts'

export const IDL = idl as any
export const PROGRAM_ID = new PublicKey(IDL.address)
export const coder = new BorshAccountsCoder(IDL)

export type Network = 'devnet' | 'mainnet'
export const ENDPOINTS: Record<Network, { base: string; tee: string }> = {
  devnet: { base: 'https://api.devnet.solana.com', tee: 'https://devnet-tee.magicblock.app' },
  mainnet: { base: 'https://api.mainnet-beta.solana.com', tee: 'https://mainnet-tee.magicblock.app' },
}
/** What the browser talks to for Solana (wallet balances, deposits, withdrawals). Solana's free public devnet node
 * rate-limits hard per IP, so devnet uses MagicBlock's devnet node. Mainnet: to be decided (a paid or partner RPC). */
/** Public fallback RPCs. The page itself talks to our server's /rpc (server/rpc.ts), which uses Helius when
 * HELIUS_API_KEY is set and these otherwise. */
export const BROWSER_RPC: Record<Network, string> = {
  devnet: 'https://rpc.magicblock.app/devnet',
  mainnet: 'https://api.mainnet-beta.solana.com',
}
export const TEE_VALIDATOR = new PublicKey('MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo')

/** The five CoinGecko markets (markets.ts); 40 tables: 0-19 SOL, 20-39 USDC (currency.ts). */
export { MARKETS, type MarketInfo } from './markets.ts'
export const SLOT_IDS = ALL_SLOTS
export const USDC_DECIMALS = 6
export type { Currency } from './currency.ts'
export { SIDE_UP, SIDE_DOWN, RESULT } from './consts.ts'

const u16 = (v: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b }
const pda = (seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0]
export const configPda = pda([Buffer.from('config')])
/** Seed "table" since the CoinGecko markets (7 Dec): fresh addresses, nothing shared with the old price tables. */
export const slotPda = (slotId: number) => pda([Buffer.from('table'), u16(slotId)])
export const poolPda = (slotId: number) => pda([Buffer.from('pool'), slotPda(slotId).toBuffer()])
export const betPda = (slotId: number, player: PublicKey) => pda([Buffer.from('bet'), slotPda(slotId).toBuffer(), player.toBuffer()])
/** Seed "player" since 5 Dec (profiles gained a SOL P&L field). */
export const profilePda = (player: PublicKey) => pda([Buffer.from('player'), player.toBuffer()])

// ------------------------------------------------------------------ plain views (what the server sends browsers)

export type Status = 'free' | 'open' | 'locked' | 'settled'
export interface ChallengeView { target: number; saysLie: boolean }
export interface PlayerView { wallet: string; call: number; challenges: ChallengeView[]; paid: boolean }
export interface RoundView {
  slotId: number
  market: number
  /** the table's stake currency; every amount in this view is in it (whole SOL or dollars) */
  currency: Currency
  status: Status
  round: number
  openTs: number
  lockTs: number
  closeTs: number
  /** what the keeper reported on the round (line, pool, category caps, fingerprints, refund reason) */
  facts: Facts
  visibleUp: number // money on the bar, in the table's currency
  visibleDown: number
  players: PlayerView[]
  result: number
  realUp: number
  realDown: number
  fee: number
}
export interface RevealView {
  slotId: number
  market: number
  /** missing on reveals saved before 5 Dec: those are USDC */
  currency?: Currency
  round: number
  result: number
  facts: Facts
  visibleUp: number
  visibleDown: number
  realUp: number
  realDown: number
  fee: number
  settledAt: number
  players: (PlayerView & { realSide: number; amount: number; payout: number; profit: number; challengeRight: boolean[]; challengeMoved: number[] })[]
}
export interface LiveState {
  network: Network
  now: number
  rounds: RoundView[]
  /** the keeper's live CoinGecko numbers (null when it can't be reached) */
  markets: MarketsLive | null
  reveals: RevealView[] // newest first, a few per market
  /** Public track records of everyone at an open or running table, by wallet (refreshed every ~30 s). */
  profiles: Record<string, ProfileView>
  /** Claimed handles, by wallet. */
  handles: Record<string, string>
}

const n = (x: any) => Number(x.toString())
const units = (x: any, c: Currency) => n(x) / 10 ** DECIMALS[c]
const DEFAULT_KEY = PublicKey.default.toBase58()
const hex = (b: number[] | Uint8Array) => { const h = Buffer.from(b).toString('hex'); return /^0+$/.test(h) ? null : h }

/** The keeper's reports on a table, as plain numbers and strings. */
function factsOf(raw: any): Facts {
  const subject = (raw.subject as PublicKey).toBase58()
  return {
    line: n(raw.line), subject: subject === DEFAULT_KEY ? null : subject,
    lockA: n(raw.lock_a), lockB: n(raw.lock_b), closeA: n(raw.close_a), closeB: n(raw.close_b),
    closeTop: (raw.close_top as PublicKey[]).slice(0, raw.close_top_count).map((k) => k.toBase58()),
    hashes: { open: hex(raw.open_hash), lock: hex(raw.lock_hash), close: hex(raw.close_hash) },
    voidReason: raw.void_reason,
  }
}

export function decodeRound(slotId: number, data: Buffer | Uint8Array): RoundView {
  const raw: any = coder.decode('RoundSlot', Buffer.from(data))
  const count: number = raw.player_count
  const currency = currencyOfMint((raw.mint as PublicKey).toBase58())
  const usd = (x: any) => units(x, currency)
  return {
    slotId,
    market: raw.market,
    currency,
    status: Object.keys(raw.status)[0].toLowerCase() as Status,
    round: n(raw.round_number),
    openTs: n(raw.open_ts),
    lockTs: n(raw.lock_ts),
    closeTs: n(raw.close_ts),
    facts: factsOf(raw),
    visibleUp: usd(raw.visible_up),
    visibleDown: usd(raw.visible_down),
    players: (raw.roster as any[]).slice(0, count).map((e) => ({
      wallet: (e.player as PublicKey).toBase58(),
      call: e.call,
      challenges: (e.challenges as any[]).slice(0, e.challenge_count).map((c) => ({ target: c.target, saysLie: c.says_lie === 1 })),
      paid: !!e.paid,
    })),
    result: raw.result,
    realUp: usd(raw.real_up),
    realDown: usd(raw.real_down),
    fee: usd(raw.fee),
  }
}

export function decodeReveal(round: RoundView, poolData: Buffer | Uint8Array, settledAt: number): RevealView {
  const pool: any = coder.decode('Pool', Buffer.from(poolData))
  const usd = (x: any) => units(x, round.currency)
  return {
    slotId: round.slotId, market: round.market, currency: round.currency, round: round.round, result: round.result,
    facts: round.facts, visibleUp: round.visibleUp, visibleDown: round.visibleDown,
    realUp: round.realUp, realDown: round.realDown, fee: round.fee, settledAt,
    players: round.players.map((p, i) => ({
      ...p,
      realSide: pool.real_side[i],
      amount: usd(pool.amount[i]),
      payout: usd(pool.final_payout[i]),
      profit: usd(pool.final_payout[i]) - usd(pool.amount[i]),
      challengeRight: (pool.challenge_right[i] as number[]).slice(0, p.challenges.length).map((x) => x === 1),
      challengeMoved: (pool.challenge_moved[i] as any[]).slice(0, p.challenges.length).map(usd),
    })),
  }
}

/** A player's public Profile account (their running record). */
export function decodeProfile(data: Buffer | Uint8Array): ProfileView & { player: string } {
  const raw: any = coder.decode('Profile', Buffer.from(data))
  return {
    player: (raw.player as PublicKey).toBase58(),
    rounds: raw.rounds, trueCalls: raw.true_calls, bluffs: raw.bluffs, bluffsWon: raw.bluffs_won,
    reads: raw.reads, rightReads: raw.right_reads, netPnl: n(raw.net_pnl) / 10 ** USDC_DECIMALS, netPnlSol: n(raw.net_pnl_sol) / 10 ** DECIMALS.SOL,
  }
}

/** The player's own bet on a table (private on the rollup: only a signed-in owner can read it). */
export function decodeBet(data: Buffer | Uint8Array, currency: Currency) {
  const raw: any = coder.decode('Bet', Buffer.from(data))
  return { round: n(raw.round_number), seat: raw.index as number, call: raw.call as number, realSide: raw.real_side as number, amount: units(raw.amount, currency) }
}
