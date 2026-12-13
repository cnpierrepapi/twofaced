// What a round did to you, as people would say it. When someone reads you right they take your whole profit, and dividing
// it between readers can leave a crumb: 1 to 4 of the smallest unit in 818 of 12,308 results up to 13 Dec (the next real
// one was over 1,000). "You won 0.000000002 SOL" is nonsense, so a crumb counts as breaking even. Balances are untouched:
// this is only what we say about the round. Tests in net.test.ts.
import { DECIMALS, type Currency } from './currency.ts'

const CRUMB_UNITS = 50
const CRUMB_SHARE = 0.0001

/** Payout minus stake, or 0 when all that's left is a crumb: under 50 of the smallest unit AND under 0.01% of the bet (so a
 * tiny bet's real win still counts). */
export function netOf(payout: number, stake: number, c: Currency): number {
  const unit = 10 ** DECIMALS[c]
  const units = Math.round((payout - stake) * unit)
  if (Math.abs(units) < CRUMB_UNITS && Math.abs(units) < stake * unit * CRUMB_SHARE) return 0
  return units / unit
}
