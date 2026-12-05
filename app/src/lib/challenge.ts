// What the LIAR / HONEST buttons on a player's row can do, checked in the same order as the program's
// `challenge` instruction so the screen never offers a call the chain would refuse.
import type { RoundView } from './game.ts'

/** MAX_CHALLENGES in the program. */
export const MAX_CALLS = 3

export interface RowActions {
  /** 'you' = your own row (no buttons); 'player' = someone you could call out. */
  kind: 'you' | 'player'
  enabled: boolean
  /** Why the buttons are off, in plain words (null when they're on, or when you already picked). */
  reason: string | null
  /** What you already called this player, if anything. */
  picked: 'liar' | 'honest' | null
  /** Calls you have left this round (null when you have no bet here). */
  callsLeft: number | null
}

export function rowActions({ me, round, now, target }: { me: string | null; round: RoundView; now: number; target: number }): RowActions {
  const myIndex = me ? round.players.findIndex((p) => p.wallet === me) : -1
  const mine = myIndex >= 0 ? round.players[myIndex] : null
  const callsLeft = mine ? MAX_CALLS - mine.challenges.length : null
  if (myIndex === target) return { kind: 'you', enabled: false, reason: null, picked: null, callsLeft }
  const earlier = mine?.challenges.find((c) => c.target === target)
  const picked = earlier ? (earlier.saysLie ? 'liar' : 'honest') : null
  const off = (reason: string | null): RowActions => ({ kind: 'player', enabled: false, reason, picked, callsLeft })

  if (round.status !== 'open' || now < round.openTs || now >= round.lockTs) return off('Betting is closed')
  if (!me) return off('Connect a wallet to call people out')
  if (!mine) return off('Bet first to call people out')
  if (picked) return off(null)
  if ((callsLeft ?? 0) <= 0) return off('No calls left this round')
  return { kind: 'player', enabled: true, reason: null, picked: null, callsLeft }
}
