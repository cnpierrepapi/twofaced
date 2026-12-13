// Small rules for the market cards (his bug report 8 Dec, Race 18:8). Tests in tablecards.test.ts.
import type { RevealView, RoundView } from './game.ts'
import { roundName } from './roundname.ts'

/** The newest reveal of this market + currency that had players; empty rounds don't take the card. */
export function lastPlayedReveal(reveals: RevealView[], market: number, cur: string): RevealView | null {
  return reveals.find((v) => v.market === market && (v.currency ?? 'USDC') === cur && v.players.length > 0) ?? null
}

/** The order people are listed at a table: you, then everyone in the order they sat down. Newcomers go to the bottom and
 * nobody ever moves, because a row that jumps as you tap calls out the wrong person (it did, 12 Dec). */
export const tableOrder = (players: number, me: number): number[] =>
  [...(me >= 0 ? [me] : []), ...Array.from({ length: players }, (_, i) => i).filter((i) => i !== me)]

/** The running line's tag: YOUR BET when you're in that round (so a locked bet never looks lost), plus its number. */
export function runningLabel(r: Pick<RoundView, 'lockTs' | 'players'>, me: string | null, timeZone?: string): { tag: 'YOUR BET' | 'RUNNING'; round: string } {
  return { tag: me && r.players.some((p) => p.wallet === me) ? 'YOUR BET' : 'RUNNING', round: roundName(r.lockTs, timeZone) }
}
