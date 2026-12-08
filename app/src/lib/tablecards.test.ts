// His bug report 8 Dec (Race 18:8): at the lock his round left the big card for a thin "RUNNING · 5p" line that didn't
// say it was his, and the last-reveal card showed an empty round (17:8, "REFUNDED · No bets") right under it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lastPlayedReveal, runningLabel, tableRound } from './tablecards.ts'

const rv = (market: number, round: number, settledAt: number, players: number, currency = 'SOL') =>
  ({ market, round, settledAt, currency, players: Array.from({ length: players }, () => ({})) }) as any

test('the last-reveal card skips rounds nobody played', () => {
  const reveals = [rv(4, 8, 300, 0), rv(4, 8, 200, 2), rv(2, 40, 250, 3)] // newest first, like the live state
  assert.equal(lastPlayedReveal(reveals, 4, 'SOL')?.settledAt, 200)
  assert.equal(lastPlayedReveal(reveals, 2, 'SOL')?.round, 40)
  assert.equal(lastPlayedReveal([rv(4, 8, 300, 0)], 4, 'SOL'), null)
  assert.equal(lastPlayedReveal(reveals, 4, 'USDC'), null)
})

test('a running round says YOUR BET when you are in it, and always names the round', () => {
  const r = { slotId: 18, round: 8, players: [{ wallet: 'A' }, { wallet: 'ME' }] } as any
  assert.deepEqual(runningLabel(r, 'ME'), { tag: 'YOUR BET', round: 'table 3 · round 8' })
  assert.deepEqual(runningLabel(r, 'B'), { tag: 'RUNNING', round: 'table 3 · round 8' })
  assert.deepEqual(runningLabel(r, null), { tag: 'RUNNING', round: 'table 3 · round 8' })
})

test('round numbers count per table, so every label names the table too (Race 16:8 and 18:8 are different rounds)', () => {
  assert.equal(tableRound(16, 8), 'table 1 · round 8')
  assert.equal(tableRound(18, 8), 'table 3 · round 8')
  assert.equal(tableRound(9, 45), 'table 2 · round 45')
  assert.notEqual(tableRound(16, 8), tableRound(18, 8))
})
