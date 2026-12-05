// The "Place your bluff" flow, in order: 1 where your money really goes (hidden), 2 what you tell the table
// (public), 3 how much, 4 place it. Only after the bet is in do call-outs open ('read').

export interface BetDraft { real: number | null; call: number | null; amount: number | null }
import { amount as fmt, type Currency } from './currency.ts'

export interface FlowContext { limits: { min: number; max: number }; wallet: boolean; bettingOpen: boolean; alreadyBet: boolean; currency?: Currency }
export interface Flow {
  step: 1 | 2 | 3 | 4 | 'read'
  /** true = the call differs from the real side; null until both are picked. */
  bluff: boolean | null
  canPlace: boolean
  reason: string | null
}

export function betFlow(d: BetDraft, c: FlowContext): Flow {
  if (c.alreadyBet) return { step: 'read', bluff: null, canPlace: false, reason: null }
  const bluff = d.real != null && d.call != null ? d.real !== d.call : null
  if (d.real == null) return { step: 1, bluff, canPlace: false, reason: null }
  if (d.call == null) return { step: 2, bluff, canPlace: false, reason: null }
  const amountOk = d.amount != null && Number.isFinite(d.amount) && d.amount >= c.limits.min && d.amount <= c.limits.max
  if (d.amount == null) return { step: 3, bluff, canPlace: false, reason: null }
  if (!amountOk) {
    // USDC tables before 5 Dec had a $1-$100 range; since then the lowest possible bet and no maximum
    const cur = c.currency ?? 'USDC'
    const reason = Number.isFinite(c.limits.max) ? (cur === 'USDC' ? `Bet between $${c.limits.min} and $${c.limits.max}` : `Bet between ${fmt(c.limits.min, cur)} and ${fmt(c.limits.max, cur)}`) : `Bet at least ${fmt(c.limits.min, cur)}`
    return { step: 3, bluff, canPlace: false, reason }
  }
  if (!c.bettingOpen) return { step: 4, bluff, canPlace: false, reason: 'Betting is closed for this round' }
  if (!c.wallet) return { step: 4, bluff, canPlace: false, reason: 'Connect a wallet to place it' }
  return { step: 4, bluff, canPlace: true, reason: null }
}
