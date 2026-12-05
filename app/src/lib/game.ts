// TWO FACED game model shared by the browser and the server: addresses, decoding, and the plain view of a round.
import { Buffer } from 'buffer'
import { PublicKey } from '@solana/web3.js'
import { BorshAccountsCoder } from '@anchor-lang/core'
import idl from '../twofaced.idl.json'
import type { ProfileView } from './record.ts'

export const IDL = idl as any
export const PROGRAM_ID = new PublicKey(IDL.address)
export const coder = new BorshAccountsCoder(IDL)

export type Network = 'devnet' | 'mainnet'
export const ENDPOINTS: Record<Network, { base: string; tee: string }> = {
  devnet: { base: 'https://api.devnet.solana.com', tee: 'https://devnet-tee.magicblock.app' },
  mainnet: { base: 'https://api.mainnet-beta.solana.com', tee: 'https://mainnet-tee.magicblock.app' },
}
export const TEE_VALIDATOR = new PublicKey('MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo')
export const ORACLE_PROGRAM = new PublicKey('PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd')

export const SLOTS_PER_MARKET = 4
export const MARKETS = [
  { id: 0, name: 'SOL', feed: new PublicKey('ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu'), decimals: 2 },
  { id: 1, name: 'BTC', feed: new PublicKey('71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr'), decimals: 0 },
  { id: 2, name: 'WIF', feed: new PublicKey('Cy6KSY9DCcJ5HiKL3H4ir6XiSC1PczCCJj7LEe9Y8A7x'), decimals: 4 },
] as const
export const SLOT_IDS = Array.from({ length: MARKETS.length * SLOTS_PER_MARKET }, (_, i) => i)
export const PRICE_EXPONENT = -8
export const USDC_DECIMALS = 6
export const SIDE_UP = 1
export const SIDE_DOWN = 2
export const RESULT = { NONE: 0, UP: 1, DOWN: 2, VOID: 3 } as const

const u16 = (v: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b }
const pda = (seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0]
export const configPda = pda([Buffer.from('config')])
export const slotPda = (slotId: number) => pda([Buffer.from('slot'), u16(slotId)])
export const poolPda = (slotId: number) => pda([Buffer.from('pool'), slotPda(slotId).toBuffer()])
export const betPda = (slotId: number, player: PublicKey) => pda([Buffer.from('bet'), slotPda(slotId).toBuffer(), player.toBuffer()])
export const profilePda = (player: PublicKey) => pda([Buffer.from('profile'), player.toBuffer()])

// ------------------------------------------------------------------ plain views (what the server sends browsers)

export type Status = 'free' | 'open' | 'locked' | 'settled'
export interface ChallengeView { target: number; saysLie: boolean }
export interface PlayerView { wallet: string; call: number; challenges: ChallengeView[]; paid: boolean }
export interface RoundView {
  slotId: number
  market: number
  status: Status
  round: number
  openTs: number
  lockTs: number
  closeTs: number
  lockPrice: number | null // in dollars
  closePrice: number | null
  visibleUp: number // dollars on the bar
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
  round: number
  result: number
  lockPrice: number | null
  closePrice: number | null
  visibleUp: number
  visibleDown: number
  realUp: number
  realDown: number
  fee: number
  settledAt: number
  players: (PlayerView & { realSide: number; amount: number; payout: number; profit: number; challengeRight: boolean[]; challengeMoved: number[] })[]
}
export interface PriceView { price: number; publishTs: number }
export interface LiveState {
  network: Network
  now: number
  rounds: RoundView[]
  prices: Record<number, PriceView | null>
  reveals: RevealView[] // newest first, a few per market
  /** Public track records of everyone at an open or running table, by wallet (refreshed every ~30 s). */
  profiles: Record<string, ProfileView>
  /** Claimed handles, by wallet. */
  handles: Record<string, string>
}

const n = (x: any) => Number(x.toString())
const usd = (x: any) => n(x) / 10 ** USDC_DECIMALS
const px = (x: any) => (n(x) === 0 ? null : n(x) * 10 ** PRICE_EXPONENT)

export function decodeRound(slotId: number, data: Buffer | Uint8Array): RoundView {
  const raw: any = coder.decode('RoundSlot', Buffer.from(data))
  const count: number = raw.player_count
  return {
    slotId,
    market: raw.market,
    status: Object.keys(raw.status)[0].toLowerCase() as Status,
    round: n(raw.round_number),
    openTs: n(raw.open_ts),
    lockTs: n(raw.lock_ts),
    closeTs: n(raw.close_ts),
    lockPrice: px(raw.lock_price),
    closePrice: px(raw.close_price),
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
  return {
    slotId: round.slotId, market: round.market, round: round.round, result: round.result,
    lockPrice: round.lockPrice, closePrice: round.closePrice, visibleUp: round.visibleUp, visibleDown: round.visibleDown,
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
    reads: raw.reads, rightReads: raw.right_reads, netPnl: n(raw.net_pnl) / 10 ** USDC_DECIMALS,
  }
}

/** Oracle feed by offset, the same checks as the program (owner, layout, own address, positive price). */
export function decodeFeed(address: PublicKey, owner: PublicKey | undefined, data: Buffer | Uint8Array | undefined): PriceView | null {
  if (!owner || !data || !owner.equals(ORACLE_PROGRAM) || data.length < 101 || data[40] !== 1) return null
  const b = Buffer.from(data)
  if (!b.subarray(41, 73).equals(address.toBuffer())) return null
  const raw = Number(b.readBigInt64LE(73))
  if (raw <= 0) return null
  return { price: raw * 10 ** PRICE_EXPONENT, publishTs: Number(b.readBigInt64LE(93)) }
}
