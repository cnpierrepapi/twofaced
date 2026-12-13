// "Your round closed": one notification per round you bet in, set on the phone itself when the bet shows up at the
// table (no push server). The phone can't know the result while the app sleeps, so it says the round is in and opens it.
// Pure; tests in roundalert.test.ts.
import { MARKETS } from '../../../app/src/lib/markets.ts'
import { roundName } from '../../../app/src/lib/roundname.ts'
import type { LiveSeat } from '../../../app/src/lib/profile.ts'

export interface RoundAlert { id: string; at: number; title: string; body: string; url: string }

/** Seconds after the close when the result is normally in: the hourly markets count a whole hour of pools first. */
export const settleWait = (market: number) => ((MARKETS[market]?.betting ?? 0) >= 3600 ? 75 : 20)
export const alertId = (slotId: number, round: number) => `round-${slotId}-${round}`
export const roundUrl = (slotId: number, round: number) => `/r/${slotId}/${round}`

export function alertFor(seat: Pick<LiveSeat, 'slotId' | 'round' | 'market' | 'lockTs' | 'status'>, now: number, timeZone?: string): RoundAlert | null {
  const m = MARKETS[seat.market]
  if (!m || seat.status !== 'betting') return null
  const at = seat.lockTs + settleWait(seat.market)
  if (at <= now) return null
  return { id: alertId(seat.slotId, seat.round), at, title: `${m.short} ${roundName(seat.lockTs, timeZone)} closed`, body: 'Tap to see who was lying.', url: roundUrl(seat.slotId, seat.round) }
}

/** What to set and what to take back, given what's already set: new bets get one, and a result you've already seen in the
 * app takes its notification back. */
export function alertPlan(o: { seats: Parameters<typeof alertFor>[0][]; revealed: { slotId: number; round: number }[]; set: ReadonlySet<string>; now: number; on: boolean }): { add: RoundAlert[]; cancel: string[] } {
  const done = new Set(o.revealed.map((v) => alertId(v.slotId, v.round)))
  const cancel = [...o.set].filter((id) => !o.on || done.has(id))
  if (!o.on) return { add: [], cancel }
  const add = o.seats.map((x) => alertFor(x, o.now)).filter((a): a is RoundAlert => !!a && !o.set.has(a.id) && !done.has(a.id))
  return { add, cancel }
}

/** Only our own round pages may be opened from a notification. */
export const safeUrl = (u: unknown): string | null => (typeof u === 'string' && /^\/r\/\d{1,3}\/\d{1,9}$/.test(u) ? u : null)
