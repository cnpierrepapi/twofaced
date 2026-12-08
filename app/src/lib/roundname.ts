// A round's name is when its betting closes: "the 08:30 round" (his feedback 8 Dec: tables are plumbing, not for players).
// Tests in roundname.test.ts.
import { MARKETS } from './markets.ts'

/** A saved round's betting-close time, from when it settled. Rounds are aligned to their market's clock (a round every
 * `betting` seconds) and settle `run` + `delay` seconds after betting closes, never a whole cycle late. */
export function lockOf(market: number, settledAt: number): number {
  const m = MARKETS[market]
  if (!m) return settledAt
  const t = settledAt - m.delay - m.run
  return t - (((t % m.betting) + m.betting) % m.betting)
}

/** "08:30 round", in the viewer's own time zone (or the one given). */
export function roundName(lockTs: number, timeZone?: string): string {
  const hhmm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(new Date(lockTs * 1000))
  return `${hhmm} round`
}
