// What a market card on the Tables screen says (12 Dec, the phone layout: name, time left, one question, the calls, one
// button). Pure; tests in cards.test.ts. The long question lives on the market's own screen.
import { lineLabel, MARKETS, type MarketsLive } from '../../../app/src/lib/markets.ts'
import type { LiveState, RoundView } from '../../../app/src/lib/game.ts'
import type { Currency } from '../../../app/src/lib/currency.ts'

/** Side names short enough for a card (the race's full names don't fit next to a button). */
export function shortSides(market: number): readonly [string, string] {
  return MARKETS[market]?.kind === 'race' ? ['MEMES', 'AI'] : (MARKETS[market]?.sides ?? ['?', '?'])
}

/** The pool a Crown round is about: named when it opened, or null until the keeper says. */
export function championOf(live: MarketsLive | null, lockTs: number): string | null {
  return live?.crown?.champions?.find((c) => c.lockTs === lockTs)?.name || null
}

/** The card's question, with this round's own numbers in it. */
export function cardAsk(r: Pick<RoundView, 'market' | 'lockTs' | 'facts'> | null, market: number, live: MarketsLive | null): string {
  const key = MARKETS[market]?.key
  const line = r && r.facts.line > 0 ? lineLabel(r.facts.line) : null
  if (key === 'crown') { const c = r && championOf(live, r.lockTs); return c ? `${c} is #1. Still top 3 at the close?` : 'Is the #1 pool still top 3 at the close?' }
  if (key === 'race') return 'Solana memes or AI agents. Who grows more?'
  if (key === 'club_100') return line ? `Over or under ${line} new pools trading $100+?` : 'How many new pools trade $100 or more?'
  return line ? `Over or under ${line} new pools?` : 'How many new pools get listed?'
}

/** The round a card bets on: the one open now that closes first. */
export function openRound(state: LiveState | null, market: number, cur: Currency, now: number): RoundView | null {
  return (state?.rounds ?? []).filter((r) => r.market === market && r.currency === cur && r.status === 'open' && now < r.lockTs)
    .sort((a, b) => a.lockTs - b.lockTs)[0] ?? null
}

/** "3 say HOLDS, 2 say FALLS" in two halves. */
export function callCounts(r: Pick<RoundView, 'players'>): [number, number] {
  const up = r.players.filter((p) => p.call === 1).length
  return [up, r.players.length - up]
}

/** The order people are listed at a table: you, then everyone in the order they sat down. Newcomers go to the bottom and
 * nobody ever moves, because a row that jumps as you tap calls out the wrong person (it did, 12 Dec). */
export const tableOrder = (players: number, me: number): number[] =>
  [...(me >= 0 ? [me] : []), ...Array.from({ length: players }, (_, i) => i).filter((i) => i !== me)]

/** What the bet button does next. It always does something useful: connect, sign in, add money, or place. */
export type NextStep = 'connect' | 'signin' | 'add' | 'place'
export function nextStep(p: { wallet: string | null; signedIn: boolean; inPlay: number | null }, want: number | null): NextStep {
  if (!p.wallet) return 'connect'
  if (!p.signedIn) return 'signin'
  if (p.inPlay != null && (p.inPlay <= 0 || (want ?? 0) > p.inPlay)) return 'add'
  return 'place'
}
