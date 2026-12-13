// When a result pops up over the app (his call 12 Dec): only for rounds you were in. Other people's results stay on the
// market page. The hourly summary shows only in an hour you played. Pure; tests in popups.test.ts.
import type { LiveState, RevealView } from '../../../app/src/lib/game.ts'
import { DIGEST_WINDOW, digestReady, inDigestWindow } from '../../../app/src/lib/revealpop.ts'

export const keyOf = (v: RevealView) => `${v.slotId}:${v.round}`
/** Calling someone out needs a bet in the same round, so a seat at the table covers bets and call-outs both. */
export const iPlayed = (v: RevealView, me: string | null) => !!me && v.players.some((p) => p.wallet === me)

export type Next = { kind: 'one'; view: RevealView } | { kind: 'digest' } | null
export function nextPop(o: { state: LiveState; me: string | null; only: number | null; seen: ReadonlySet<string>; digestHour: number; now: number }): Next {
  const { state, me, only, seen, digestHour, now } = o
  const hour = now - (now % 3600)
  if (digestHour !== hour && now - hour < DIGEST_WINDOW + 120 && digestReady(state.reveals, now)
    && state.reveals.some((v) => v.settledAt >= hour && iPlayed(v, me))) return { kind: 'digest' }
  if (inDigestWindow(now)) return null
  const view = state.reveals.filter((v) => !seen.has(keyOf(v)) && iPlayed(v, me) && (only === null || v.market === only))
    .sort((a, b) => b.settledAt - a.settledAt)[0]
  return view ? { kind: 'one', view } : null
}
