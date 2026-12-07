// Table sets (7 Dec, PLAN 14): slot_id = set * 20 + market * 4 + index. Set 0 = SOL tables (0-19), set 1 = USDC
// tables (20-39, test-USDC on devnet). Mirrors keeper/src/keeper/lanes.ts (checked against it below).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SLOT_IDS, currenciesFor, slotIdsFor, amount, currencyOfMint, currencyOfSlot, laneOf, marketOfSlot, parseCurrency, setOf } from './currency.ts'
// the keeper lives outside the web app's folder (Railway builds app/ on its own), so its code loads only when tests run
const keeperLanes = await import(new URL('../../../keeper/src/keeper/lanes.ts', import.meta.url).href)

test('40 tables: 0-19 SOL, 20-39 USDC, 4 tables per market, 5 markets per set', () => {
  assert.equal(SLOT_IDS.length, 40)
  assert.deepEqual([SLOT_IDS[0], SLOT_IDS[39]], [0, 39])
  assert.deepEqual([0, 19, 20, 39].map(setOf), [0, 0, 1, 1])
  assert.deepEqual([0, 4, 19, 20, 39].map(laneOf), [0, 1, 4, 5, 9])
  assert.deepEqual([0, 8, 19, 20, 28, 39].map(marketOfSlot), [0, 2, 4, 0, 2, 4])
  assert.deepEqual([0, 19, 20, 39].map(currencyOfSlot), ['SOL', 'SOL', 'USDC', 'USDC'])
})

test('the same numbering as the keeper, table by table', () => {
  assert.deepEqual(SLOT_IDS, keeperLanes.SLOT_IDS)
  for (const s of SLOT_IDS) {
    assert.equal(laneOf(s), keeperLanes.laneOf(s))
    assert.equal(marketOfSlot(s), keeperLanes.marketOfSlot(s))
    assert.equal(currencyOfSlot(s), keeperLanes.setCurrency(keeperLanes.setOf(s)))
  }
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

test('mainnet shows SOL tables only, devnet both; same split as the keeper', () => {
  assert.deepEqual(currenciesFor('mainnet'), ['SOL'])
  assert.deepEqual(currenciesFor('devnet'), ['SOL', 'USDC'])
  assert.deepEqual(slotIdsFor('mainnet'), Array.from({ length: 20 }, (_, i) => i))
  assert.deepEqual(slotIdsFor('devnet'), SLOT_IDS)
  for (const n of ['mainnet', 'devnet']) assert.deepEqual(slotIdsFor(n), keeperLanes.slotIdsFor(n))
})

