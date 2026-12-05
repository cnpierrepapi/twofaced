// Table sets (5 Dec, PLAN 13): slots 0-11 = USDC tables (test-USDC on devnet), 12-23 = SOL tables. Mirrors keeper/lanes.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SLOT_IDS, amount, currencyOfMint, currencyOfSlot, hasLiveSeat, laneOf, parseCurrency, setOf } from './currency.ts'

test('24 tables: 12-23 SOL, 24-35 USDC (0-11 retired after the 5 Dec reset), lanes of 4', () => {
  assert.equal(SLOT_IDS.length, 24)
  assert.deepEqual([SLOT_IDS[0], SLOT_IDS[23]], [12, 35])
  assert.deepEqual([0, 12, 23, 24, 35].map(setOf), [0, 1, 1, 2, 2])
  assert.deepEqual([12, 23, 24, 35].map(laneOf), [3, 5, 6, 8])
  assert.deepEqual([12, 24, 0].map(currencyOfSlot), ['SOL', 'USDC', 'USDC'])
})

test('a mint names its currency: wrapped SOL is SOL, anything else is USDC', () => {
  assert.equal(currencyOfMint('So11111111111111111111111111111111111111112'), 'SOL')
  assert.equal(currencyOfMint('HtpQsMBC48XspTJkHMMwrhieCmXVK7Q1sEm1oG5Rz2rk'), 'USDC')
})

test('amounts read naturally in each currency', () => {
  assert.equal(amount(29.1, 'USDC'), '$29.10')
  assert.equal(amount(1234.5, 'USDC', { short: true }), '$1,235')
  assert.equal(amount(0.0291, 'SOL'), '0.0291 SOL')
  assert.equal(amount(2.5, 'SOL'), '2.5 SOL')
  assert.equal(amount(0.000000001, 'SOL'), '0.000000001 SOL') // the 1-lamport minimum, shown exactly
  assert.equal(amount(0, 'SOL'), '0 SOL')
  assert.equal(amount(-0.0105, 'SOL', { signed: true }), '-0.0105 SOL')
  assert.equal(amount(0.0105, 'SOL', { signed: true }), '+0.0105 SOL')
  assert.equal(amount(-3, 'USDC', { signed: true }), '-$3.00')
  assert.equal(amount(0.000001, 'USDC'), '$0.000001') // the 1-unit USDC minimum, shown exactly
})

test('the currency picker in links: sol / usdc, anything else falls back to SOL (the main currency)', () => {
  assert.equal(parseCurrency('usdc'), 'USDC')
  assert.equal(parseCurrency('SOL'), 'SOL')
  assert.equal(parseCurrency(null), 'SOL')
  assert.equal(parseCurrency('doge'), 'SOL')
})

test('no taking money out while a bet in that currency is still riding (its payout needs the account on the rollup)', () => {
  const me = 'Me11111111111111111111111111111111111111111'
  const rounds = [
    { currency: 'SOL' as const, status: 'settled' as const, players: [{ wallet: me }] },
    { currency: 'USDC' as const, status: 'free' as const, players: [{ wallet: me }] },
    { currency: 'USDC' as const, status: 'open' as const, players: [{ wallet: 'someone' }] },
  ]
  assert.equal(hasLiveSeat(rounds, me, 'SOL'), true)
  assert.equal(hasLiveSeat(rounds, me, 'USDC'), false)
})
