// His bug report 8 Dec (Race 18:8): at the lock his round left the big card for a thin "RUNNING · 5p" line that didn't
// say it was his, and the last-reveal card showed an empty round (17:8, "REFUNDED · No bets") right under it.
// Rounds are named by when betting closes, never by table (his feedback the same morning).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lastPlayedReveal, runningLabel, tableOrder } from './tablecards.ts'

const rv = (market: number, round: number, settledAt: number, players: number, currency = 'SOL') =>
  ({ market, round, settledAt, currency, players: Array.from({ length: players }, () => ({})) }) as any

test('the last-reveal card skips rounds nobody played', () => {
  const reveals = [rv(4, 8, 300, 0), rv(4, 8, 200, 2), rv(2, 40, 250, 3)] // newest first, like the live state
  assert.equal(lastPlayedReveal(reveals, 4, 'SOL')?.settledAt, 200)
  assert.equal(lastPlayedReveal(reveals, 2, 'SOL')?.round, 40)
  assert.equal(lastPlayedReveal([rv(4, 8, 300, 0)], 4, 'SOL'), null)
  assert.equal(lastPlayedReveal(reveals, 4, 'USDC'), null)
})

test('a table never reorders: whoever is listed keeps their place when others join', () => {
  assert.deepEqual(tableOrder(4, 2), [2, 0, 1, 3])
  assert.deepEqual(tableOrder(3, -1), [0, 1, 2])
  for (let n = 1; n < 12; n++) assert.deepEqual(tableOrder(n + 1, 0).slice(0, n), tableOrder(n, 0))
})

test('a running round says YOUR BET when you are in it, and always names the round by its close time', () => {
  const r = { slotId: 18, round: 8, lockTs: Date.parse('2026-12-08T08:00:00Z') / 1000, players: [{ wallet: 'A' }, { wallet: 'ME' }] } as any
  assert.deepEqual(runningLabel(r, 'ME', 'UTC'), { tag: 'YOUR BET', round: '08:00 round' })
  assert.deepEqual(runningLabel(r, 'B', 'UTC'), { tag: 'RUNNING', round: '08:00 round' })
  assert.deepEqual(runningLabel(r, null, 'UTC'), { tag: 'RUNNING', round: '08:00 round' })
})
