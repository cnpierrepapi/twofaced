import { test } from 'node:test'
import assert from 'node:assert/strict'
import { netOf } from './net.ts'
import { revealCard } from './revealpop.ts'
import { roundCard } from './sharecard.ts'
import { historyRow } from './profile.ts'

test('a crumb is breaking even, either way, in every currency', () => {
  assert.equal(netOf(0.002000002, 0.002, 'SOL'), 0) // his test rounds, Crown 21:50 and 23:30 on 12 Dec
  assert.equal(netOf(0.002000001, 0.002, 'SOL'), 0)
  assert.equal(netOf(0.001999999, 0.002, 'SOL'), 0)
  assert.equal(netOf(10.000004, 10, 'SKR'), 0)
})
test('real results are exact, however small', () => {
  assert.equal(netOf(0.002001579, 0.002, 'SOL'), 0.000001579) // the smallest real one so far
  assert.equal(netOf(5.001056, 5, 'SKR'), 0.001056)
  assert.equal(netOf(0, 0.002, 'SOL'), -0.002)
  assert.equal(netOf(0.00000014, 0.0000001, 'SOL'), 0.00000004) // a 100-lamport bet that won 40% did win
})
const seat = (o: any) => ({ wallet: 'x', call: 1, realSide: 1, amount: 0.002, payout: 0.002, profit: 0, challenges: [], challengeRight: [], challengeMoved: [], paid: true, ...o })
const round = (payout: number): any => ({
  slotId: 9, round: 1, market: 2, currency: 'SOL', result: 1, settledAt: 1_796_000_000, visibleUp: 1, visibleDown: 1, realUp: 1, realDown: 1, fee: 0,
  facts: { line: 0, subject: null, lockA: 0, lockB: 0, closeA: 0, closeB: 0, closeTop: [], hashes: { open: null, lock: null, close: null }, voidReason: 0 },
  players: [seat({ wallet: 'me', call: 2, payout, profit: payout - 0.002 }), seat({ wallet: 'them' })],
})
test('the pop-up, the share card and the history all say the same thing', () => {
  const even = round(0.002000002)
  const pop = revealCard(even, 'me', {}, {})
  assert.equal(pop.you, 'You broke even.')
  assert.equal(pop.won, false) // no confetti for nothing
  assert.equal(roundCard(even, 'me', {}), null)
  assert.equal(historyRow(even, 'me')!.profit, 0)
  const win = round(0.003)
  assert.equal(revealCard(win, 'me', {}, {}).you, 'You won 0.001 SOL.')
  assert.equal(roundCard(win, 'me', {})!.net, 0.001)
  assert.equal(historyRow(win, 'me')!.profit, 0.001)
})
