// Sentences for the stats pages (tests in statstext.test.ts). Plain words; small samples are named, not hidden.
import { MARKET_NAMES, RESULT } from './consts.ts'
import { sideWord } from './markets.ts'
import { amount, type Currency } from './currency.ts'
import { lockOf, roundName } from './roundname.ts'

export const pct = (x: number) => `${Math.round(x * 100)}%`
export function edgeText(x: number) {
  const p = Math.round(x * 100)
  return p > 0 ? `+${p}%` : `${p}%`
}

/** "Needs 10 call-outs. Has 3." `where` qualifies the noun: "Needs 10 call-outs on them. Has none yet." */
export function needText(has: number, floor: number, noun: string, where = '') {
  return `Needs ${floor} ${noun}s${where ? ` ${where}` : ''}. Has ${has === 0 ? 'none yet' : has}.`
}

/** The leaderboard's top line. Only names a reader if even the low end of their range beats the bar. */
export function boardHeadline(top: { name: string; lo: number } | null) {
  if (!top || top.lo <= 0) return 'Nobody has proven they can read the table. Yet.'
  return `${top.name} reads this table better than luck.`
}

export function roundHeadline(r: { market: number; settledAt: number; result: number; visibleUp: number; visibleDown: number; realUp: number; realDown: number }, timeZone?: string) {
  // rounds are named by when betting closes (his feedback 8 Dec), never by a per-table number
  const name = `${MARKET_NAMES[r.market] ?? 'Market'} ${roundName(lockOf(r.market, r.settledAt), timeZone)}`
  if (r.result !== RESULT.UP && r.result !== RESULT.DOWN) return `${name} was called off. Everyone got their stake back.`
  const won = sideWord(r.market, r.result)
  if (r.visibleUp === r.visibleDown) return `${name}: ${won} won. The bar was split.`
  const bar = sideWord(r.market, r.visibleUp > r.visibleDown ? RESULT.UP : RESULT.DOWN)
  return `${name}: ${won} won. ${bar === won ? 'The bar got it right.' : `The bar said ${bar}.`}`
}

export function calloutLine(reader: string, target: string, saysLie: boolean, right: boolean, moved: number, currency: Currency = 'USDC') {
  const usd = (v: number) => amount(v, currency)
  const what = `${reader} called ${target} ${saysLie ? 'a liar' : 'honest'}.`
  if (right) return `${what} Right. ${moved > 0 ? `Took ${usd(moved)}.` : 'No profit to take.'}`
  return `${what} Wrong. ${moved > 0 ? `Paid ${usd(moved)}.` : 'Nothing to pay.'}`
}
