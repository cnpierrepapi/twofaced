// What every screen can read and do with the player. Same shape as the web app's usePlayer (lib/usePlayer.ts), so the
// screens port one to one; the phone fills it with Mobile Wallet Adapter and Android's encrypted storage.
import type { TransactionInstruction } from '@solana/web3.js'
import type { Currency } from '../../../app/src/lib/currency.ts'
import type { Landed } from '../../../app/src/lib/landed.ts'

export type Busy = { kind: 'idle' } | { kind: 'wallet' | 'confirming'; what: string } | { kind: 'done'; what: string; link: string } | { kind: 'error'; what: string; message: string }
export interface Money { wallet: number | null; inPlay: number | null; units: bigint | null; onRollup: boolean; live: boolean; held: bigint; keyAccount: boolean }
export interface Parked { meta: string; payer: string; currency: Currency; units: bigint; amount: number; since: number }

export interface PlayerState {
  /** the play key: the player in the game */
  address: string | null
  /** the connected wallet */
  wallet: string | null
  signedIn: boolean
  joined: boolean | null
  sol: number | null
  keyLamports: bigint
  money: Record<Currency, Money>
  parked: Parked[]
  busy: Busy
}

export interface Player extends PlayerState {
  connecting: boolean
  connect: () => Promise<void>
  disconnect: () => Promise<void>
  signIn: () => Promise<void>
  refresh: () => Promise<void>
  deposit: (c: Currency, text: string) => Promise<void>
  withdraw: (c: Currency, text: string, all: boolean) => Promise<void>
  recover: (x: Parked) => Promise<void>
  sendHome: () => Promise<void>
  addCost: (c: Currency, units: bigint) => { lamports: bigint; ixs: TransactionInstruction[] } | null
  outCost: () => bigint
  feeSol: number
  txFeeLamports: bigint
  bet: (o: { slotId: number; currency: Currency; call: number; real: number; text: string; sides: readonly [string, string] }) => Promise<void>
  challenge: (o: { slotId: number; target: number; saysLie: boolean; targetName: string }) => Promise<void>
  readMyBets: (seats: { slotId: number; round: number; currency: Currency }[]) => Promise<Record<number, { realSide: number; amount: number }>>
  clearBusy: () => void
  justLanded: Landed | null
  clearLanded: () => void
}

export const emptyMoney: Money = { wallet: null, inPlay: null, units: null, onRollup: false, live: false, held: 0n, keyAccount: false }
