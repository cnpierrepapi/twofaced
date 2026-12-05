// Table sets and currencies (5 Dec, PLAN 13). Pure, no Solana imports (the landing can use it).
//   slot_id = set * 12 + market * 4 + index    set 1 = SOL tables (12-23), set 2 = USDC tables (24-35, test-USDC on devnet)
// Set 0 (0-11) is retired (stale escrow copies on the devnet rollup after the 5 Dec reset). Mirrors keeper/src/keeper/lanes.ts.

export type Currency = 'SOL' | 'USDC'
export const CURRENCIES: Currency[] = ['SOL', 'USDC']
export const SLOTS_PER_MARKET = 4
export const SLOTS_PER_SET = 12
export const SLOT_IDS = [1, 2].flatMap((set) => Array.from({ length: SLOTS_PER_SET }, (_, i) => set * SLOTS_PER_SET + i))
export const NATIVE_MINT = 'So11111111111111111111111111111111111111112'
export const DECIMALS: Record<Currency, number> = { SOL: 9, USDC: 6 }
/** Stake tokens per network: wrapped SOL everywhere; USDC is our test-USDC on devnet, Circle's USDC on mainnet. */
export const MINTS: Record<'devnet' | 'mainnet', Record<Currency, string>> = {
  devnet: { SOL: NATIVE_MINT, USDC: 'HtpQsMBC48XspTJkHMMwrhieCmXVK7Q1sEm1oG5Rz2rk' },
  mainnet: { SOL: NATIVE_MINT, USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
}

export const setOf = (slotId: number) => Math.floor(slotId / SLOTS_PER_SET)
export const laneOf = (slotId: number) => Math.floor(slotId / SLOTS_PER_MARKET)
export const currencyOfSlot = (slotId: number): Currency => (setOf(slotId) === 1 ? 'SOL' : 'USDC')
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

/**
 * Does this wallet have a bet still riding at a table of this currency (open, running, or paying out)? Then money
 * can't leave the rollup yet: the payout goes into the player's game account, which has to stay on the rollup.
 */
export function hasLiveSeat(rounds: { currency: Currency; status: string; players: { wallet: string }[] }[], wallet: string, c: Currency): boolean {
  return rounds.some((r) => r.currency === c && r.status !== 'free' && r.players.some((p) => p.wallet === wallet))
}
