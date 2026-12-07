// Table sets and currencies (7 Dec, PLAN 14). Pure, no Solana imports (the landing can use it).
//   slot_id = set * 20 + market * 4 + index    set 0 = SOL tables (0-19), set 1 = USDC tables (20-39, test-USDC on devnet)
// The CoinGecko tables live at fresh "table" addresses. Mirrors keeper/src/keeper/lanes.ts (currency.test.ts checks).

export type Currency = 'SOL' | 'USDC'
export const CURRENCIES: Currency[] = ['SOL', 'USDC']
export const SLOTS_PER_MARKET = 4
export const MARKET_COUNT = 5
export const SLOTS_PER_SET = SLOTS_PER_MARKET * MARKET_COUNT
const SET_CURRENCY: Currency[] = ['SOL', 'USDC']
/** Table sets per network: mainnet runs the SOL tables only (his call 7 Dec; USDC tables are on the roadmap). Same rule
 * as keeper/src/keeper/lanes.ts setsFor. */
export const setsFor = (network?: string) => (network === 'mainnet' ? [0] : [0, 1])
export const slotIdsFor = (network?: string) => setsFor(network).flatMap((set) => Array.from({ length: SLOTS_PER_SET }, (_, i) => set * SLOTS_PER_SET + i))
export const currenciesFor = (network?: string): Currency[] => setsFor(network).map((set) => CURRENCIES[set])
/** Every table on devnet (both sets). */
export const SLOT_IDS = slotIdsFor('devnet')
export const NATIVE_MINT = 'So11111111111111111111111111111111111111112'
export const DECIMALS: Record<Currency, number> = { SOL: 9, USDC: 6 }
/** Stake tokens per network: wrapped SOL everywhere; USDC is our test-USDC on devnet, Circle's USDC on mainnet. */
export const MINTS: Record<'devnet' | 'mainnet', Record<Currency, string>> = {
  devnet: { SOL: NATIVE_MINT, USDC: 'HtpQsMBC48XspTJkHMMwrhieCmXVK7Q1sEm1oG5Rz2rk' },
  mainnet: { SOL: NATIVE_MINT, USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
}

export const setOf = (slotId: number) => Math.floor(slotId / SLOTS_PER_SET)
export const laneOf = (slotId: number) => Math.floor(slotId / SLOTS_PER_MARKET)
export const marketOfSlot = (slotId: number) => laneOf(slotId) % MARKET_COUNT
export const currencyOfSlot = (slotId: number): Currency => SET_CURRENCY[setOf(slotId)] ?? 'USDC'
export const currencyOfMint = (mint: string): Currency => (mint === NATIVE_MINT ? 'SOL' : 'USDC')

/** ?c=sol / ?c=usdc in links. SOL is the main currency (his call 5 Dec). */
export function parseCurrency(v: string | null | undefined): Currency {
  return String(v ?? '').toUpperCase() === 'USDC' ? 'USDC' : 'SOL'
}

/**
 * An amount in its own currency: "$29.10", "0.0291 SOL". SOL shows up to 4 decimals, or every digit it needs for
 * amounts smaller than that (the 1-lamport minimum reads 0.000000001 SOL, never 0).
 */
export function amount(v: number, c: Currency, opts: { short?: boolean; signed?: boolean } = {}): string {
  const sign = opts.signed ? (v > 0 ? '+' : v < 0 ? '-' : '') : v < 0 ? '-' : ''
  const a = Math.abs(v)
  if (c === 'USDC') {
    if (a > 0 && a < 0.01) return `${sign}$${a.toFixed(6).replace(/0+$/, '')}`
    const d = opts.short ? 0 : 2
    return `${sign}$${a.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`
  }
  let s: string
  if (a === 0) s = '0'
  else if (a >= 0.0001) s = a.toLocaleString('en-US', { maximumFractionDigits: opts.short ? 3 : 4 })
  else s = a.toFixed(9).replace(/0+$/, '')
  return `${sign}${s} SOL`
}
