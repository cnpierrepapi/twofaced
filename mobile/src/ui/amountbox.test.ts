import test from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY_BOX, dots, shown, tapped, typed, type AmountBox } from './amountbox.ts'
import { toUnits } from '../../../app/src/lib/tx.ts'

/** A person typing: every key is added to whatever the box shows at that moment. */
const type = (keys: string, from: AmountBox = EMPTY_BOX) => [...keys].reduce((b, k) => typed(shown(b) + k), from)

test('typing past a quick pick keeps every digit (0.015 must never become 5)', () => {
  for (const v of ['0.015', '0.055', '0.12', '0.55', '250', '1000', '105', '0.002', '7']) {
    const b = type(v)
    assert.equal(shown(b), v)
    assert.equal(b.amount, Number(v))
    assert.equal(b.text, v)
  }
})
test('what is placed is what the box shows', () => {
  assert.equal(toUnits(type('0.015').text, 'SOL'), 15_000_000n)
  assert.equal(toUnits(type('250').text, 'SKR'), 250_000_000n)
})
test('a tapped quick pick leaves the box empty, and typing after it starts fresh', () => {
  const b = tapped(0.01)
  assert.equal(shown(b), '')
  assert.equal(b.amount, 0.01)
  assert.equal(toUnits(b.text, 'SOL'), 10_000_000n)
  assert.equal(type('0.02', b).text, '0.02')
})
test('a comma keyboard works', () => {
  assert.equal(dots('0,5'), '0.5')
  assert.equal(type('0,015').amount, 0.015)
})
test('clearing the box clears the amount', () => assert.equal(typed('').amount, null))
