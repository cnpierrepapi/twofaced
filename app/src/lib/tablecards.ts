// Small rules for the market cards (his bug report 8 Dec, Race 18:8). Tests in tablecards.test.ts.
import type { RevealView, RoundView } from './game.ts'

/** The newest reveal of this market + currency that had players; empty rounds don't take the card. */
export function lastPlayedReveal(reveals: RevealView[], market: number, cur: string): RevealView | null {
  return reveals.find((v) => v.market === market && (v.currency ?? 'USDC') === cur && v.players.length > 0) ?? null
}

/** Round numbers count per table (four tables per market), so a round is "table N · round R". */
export const tableRound = (slotId: number, round: number) => `table ${(slotId % 4) + 1} · round ${round}`

/** The running line's tag: YOUR BET when you're in that round (so a locked bet never looks lost), plus its number. */
export function runningLabel(r: Pick<RoundView, 'slotId' | 'round' | 'players'>, me: string | null): { tag: 'YOUR BET' | 'RUNNING'; round: string } {
  return { tag: me && r.players.some((p) => p.wallet === me) ? 'YOUR BET' : 'RUNNING', round: tableRound(r.slotId, r.round) }
}
