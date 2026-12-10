// Table sets and currencies (7 Dec, PLAN 14). Pure, no Solana imports (the landing can use it).
//   slot_id = set * 20 + market * 4 + index    set 0 = SOL tables (0-19), set 1 = USDC tables (20-39, test-USDC on devnet),
//                                              set 2 = SKR tables (40-59, mainnet only; his call 10 Dec)
// The CoinGecko tables live at fresh "table" addresses. Mirrors keeper/src/keeper/lanes.ts (currency.test.ts checks).

export type Currency = 'SOL' | 'USDC' | 'SKR'
/** Every currency, in set order (index = set). Use currenciesFor(network) for the ones a network actually runs. */
export const CURRENCIES: Currency[] = ['SOL', 'USDC', 'SKR']
export const SLOTS_PER_MARKET = 4
export const MARKET_COUNT = 5
export const SLOTS_PER_SET = SLOTS_PER_MARKET * MARKET_COUNT
const SET_CURRENCY: Currency[] = CURRENCIES
/** Table sets per network: mainnet runs SOL and SKR (his calls 7 + 10 Dec; USDC tables are on the roadmap), devnet SOL
 * and test-USDC. Same rule as keeper/src/keeper/lanes.ts setsFor. */
export const setsFor = (network?: string) => (network === 'mainnet' ? [0, 2] : [0, 1])
export const slotIdsFor = (network?: string) => setsFor(network).flatMap((set) => Array.from({ length: SLOTS_PER_SET }, (_, i) => set * SLOTS_PER_SET + i))
export const currenciesFor = (network?: string): Currency[] => setsFor(network).map((set) => CURRENCIES[set])
/** Every table on devnet (both sets). */
export const SLOT_IDS = slotIdsFor('devnet')
export const NATIVE_MINT = 'So11111111111111111111111111111111111111112'
export const DECIMALS: Record<Currency, number> = { SOL: 9, USDC: 6, SKR: 6 }
/** Stake tokens per network: wrapped SOL everywhere; USDC is our test-USDC on devnet, Circle's USDC on mainnet; SKR is
 * Solana Mobile's token (CoinGecko "seeker"), mainnet only. */
export const MINTS: Record<'devnet' | 'mainnet', Partial<Record<Currency, string>>> = {
  devnet: { SOL: NATIVE_MINT, USDC: 'HtpQsMBC48XspTJkHMMwrhieCmXVK7Q1sEm1oG5Rz2rk' },
  mainnet: { SOL: NATIVE_MINT, USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', SKR: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3' },
}
/** The mint of a currency on a network (throws if the network doesn't run it). */
export function mintOf(network: 'devnet' | 'mainnet', c: Currency): string {
  const m = MINTS[network][c]
  if (!m) throw new Error(`no ${c} on ${network}`)
  return m
}
const BY_MINT = new Map<string, Currency>(Object.values(MINTS).flatMap((m) => Object.entries(m).map(([c, mint]) => [mint!, c as Currency] as const)))

export const setOf = (slotId: number) => Math.floor(slotId / SLOTS_PER_SET)
export const laneOf = (slotId: number) => Math.floor(slotId / SLOTS_PER_MARKET)
export const marketOfSlot = (slotId: number) => laneOf(slotId) % MARKET_COUNT
export const currencyOfSlot = (slotId: number): Currency => SET_CURRENCY[setOf(slotId)] ?? 'USDC'
/** A table's currency from its mint, from the fixed list: an unknown mint is a mistake, never quietly read as USDC. */
export function currencyOfMint(mint: string): Currency {
  const c = BY_MINT.get(mint)
  if (!c) throw new Error(`unknown stake mint ${mint}`)
  return c
}

/** A dollar price: two significant digits under $1 ("$0.0083"), cents above ("$1,234.50"). */
export function usdPrice(usd: number): string {
  return usd < 1 ? `$${Number(usd.toPrecision(2))}` : `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** "1 SKR = $0.0083, ▼ 3.2% in 24 h": a token's price next to its tables (CoinGecko, via the keeper; display only). */
export function priceLine(c: Currency, p: { usd: number; change24h: number | null }): string {
  const head = `1 ${c} = ${usdPrice(p.usd)}`
  if (p.change24h == null) return head
  const pct = Math.abs(p.change24h).toFixed(1)
  return pct === '0.0' ? `${head}, flat in 24 h` : `${head}, ${p.change24h > 0 ? '▲' : '▼'} ${pct}% in 24 h`
}

/** ?c=sol / ?c=usdc / ?c=skr in links. SOL is the main currency (his call 5 Dec). */
export function parseCurrency(v: string | null | undefined): Currency {
  const c = String(v ?? '').toUpperCase()
  return c === 'USDC' || c === 'SKR' ? c : 'SOL'
}

/**
 * An amount in its own currency: "$29.10", "0.0291 SOL", "12.5 SKR". SOL shows up to 4 decimals, or every digit it
 * needs for amounts smaller than that (the 1-lamport minimum reads 0.000000001 SOL, never 0). SKR shows up to 2
 * decimals (0 when short), or every digit under 0.01 (the 1-unit minimum reads 0.000001 SKR).
 */
export function amount(v: number, c: Currency, opts: { short?: boolean; signed?: boolean } = {}): string {
  const sign = opts.signed ? (v > 0 ? '+' : v < 0 ? '-' : '') : v < 0 ? '-' : ''
  const a = Math.abs(v)
  if (c === 'USDC') {
    if (a > 0 && a < 0.01) return `${sign}$${a.toFixed(6).replace(/0+$/, '')}`
    const d = opts.short ? 0 : 2
    return `${sign}$${a.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`
  }
  if (c === 'SKR') {
    const s = a === 0 ? '0' : a < 0.01 ? a.toFixed(6).replace(/0+$/, '') : a.toLocaleString('en-US', { maximumFractionDigits: opts.short ? 0 : 2 })
    return `${sign}${s} SKR`
  }
  let s: string
  if (a === 0) s = '0'
  else if (a >= 0.0001) s = a.toLocaleString('en-US', { maximumFractionDigits: opts.short ? 3 : 4 })
  else s = a.toFixed(9).replace(/0+$/, '')
  return `${sign}${s} SOL`
}
