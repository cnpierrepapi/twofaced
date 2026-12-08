// A player's page (7 Dec, his ask): how each round they played went, and the tables they're at right now.
// Pure, so the server (history) and the browser (in play) use the same rules. Tests in profile.test.ts.
import type { RevealView, RoundView } from './game.ts'
import type { Currency } from './currency.ts'
import type { Facts } from './markets.ts'

export type Outcome = 'won' | 'lost' | 'refunded'
/** One call-out: `wallet` is the other player (the target for ones you made, the reader for ones made on you). */
export interface CallOut { wallet: string; saysLie: boolean; right: boolean; moved: number }
export interface HistoryRow {
  key: string; slotId: number; round: number; market: number; currency: Currency; settledAt: number
  result: number; outcome: Outcome; call: number; realSide: number; amount: number; payout: number; profit: number
  facts: Facts
  /** call-outs this player made */
  made: CallOut[]
  /** call-outs other players made on this player (right = the reader was right) */
  received: CallOut[]
}

/** Won if the real money was on the side that won; a round called off refunds everyone. */
export function outcomeOf(result: number, realSide: number): Outcome {
  if (result !== 1 && result !== 2) return 'refunded'
  return realSide === result ? 'won' : 'lost'
}

const cents = (v: number) => Math.round(v * 1e9) / 1e9

export function historyRow(v: RevealView, wallet: string): HistoryRow | null {
  const i = v.players.findIndex((p) => p.wallet === wallet)
  if (i < 0) return null
  const p = v.players[i]
  const received: CallOut[] = []
  v.players.forEach((q) => q.challenges.forEach((c, j) => {
    if (c.target === i) received.push({ wallet: q.wallet, saysLie: c.saysLie, right: !!q.challengeRight[j], moved: q.challengeMoved[j] ?? 0 })
  }))
  return {
    key: `${v.slotId}:${v.round}`, slotId: v.slotId, round: v.round, market: v.market, currency: v.currency ?? 'USDC', settledAt: v.settledAt,
    result: v.result, outcome: outcomeOf(v.result, p.realSide), call: p.call, realSide: p.realSide,
    amount: p.amount, payout: p.payout, profit: cents(p.payout - p.amount), facts: v.facts,
    made: p.challenges.map((c, j) => ({ wallet: v.players[c.target]?.wallet ?? '?', saysLie: c.saysLie, right: !!p.challengeRight[j], moved: p.challengeMoved[j] ?? 0 })),
    received,
  }
}

export interface LiveSeat {
  slotId: number; round: number; market: number; currency: Currency
  /** when betting closes: names the round ("the 08:30 round") */
  lockTs: number
  /** betting = still taking bets; running = betting closed, being counted; paying = settled, paying out */
  status: 'betting' | 'running' | 'paying'
  /** when betting closes (betting) or the count ends (running); null once paying */
  endsAt: number | null
  call: number
  made: { wallet: string; saysLie: boolean }[]
  liarCalls: number
  honestCalls: number
}

/** Every table the player is seated at right now, soonest to finish first. */
export function liveSeats(rounds: RoundView[], wallet: string, now: number): LiveSeat[] {
  const out: LiveSeat[] = []
  for (const r of rounds) {
    if (r.status === 'free') continue
    const i = r.players.findIndex((p) => p.wallet === wallet)
    if (i < 0) continue
    const p = r.players[i]
    const status = r.status === 'settled' ? 'paying' : r.status === 'open' && now < r.lockTs ? 'betting' : 'running'
    let liarCalls = 0, honestCalls = 0
    for (const q of r.players) for (const c of q.challenges) if (c.target === i) c.saysLie ? liarCalls++ : honestCalls++
    out.push({
      slotId: r.slotId, round: r.round, market: r.market, currency: r.currency, status, lockTs: r.lockTs,
      endsAt: status === 'paying' ? null : status === 'betting' ? r.lockTs : r.closeTs,
      call: p.call, made: p.challenges.map((c) => ({ wallet: r.players[c.target]?.wallet ?? '?', saysLie: c.saysLie })), liarCalls, honestCalls,
    })
  }
  return out.sort((a, b) => (a.endsAt ?? -Infinity) - (b.endsAt ?? -Infinity))
}
