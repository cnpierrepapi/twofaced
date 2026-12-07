// The sentences the stats pages show, from the numbers. Plain words, no em dashes, honest about small samples.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardHeadline, calloutLine, edgeText, needText, pct, roundHeadline } from './statstext.ts'

test('percentages and signed edges', () => {
  assert.equal(pct(0.598), '60%')
  assert.equal(edgeText(0.068), '+7%')
  assert.equal(edgeText(-0.131), '-13%')
  assert.equal(edgeText(0.001), '0%')
})

test('below the floor we say how many more are needed, not a number', () => {
  assert.equal(needText(3, 10, 'call-out'), 'Needs 10 call-outs. Has 3.')
  assert.equal(needText(1, 10, 'round'), 'Needs 10 rounds. Has 1.')
  assert.equal(needText(0, 10, 'call-out'), 'Needs 10 call-outs. Has none yet.')
  // the poker-face tile counts call-outs made ON the player (7 Dec: the words came out as "Has none yet. on them")
  assert.equal(needText(0, 10, 'call-out', 'on them'), 'Needs 10 call-outs on them. Has none yet.')
  assert.equal(needText(4, 10, 'call-out', 'on them'), 'Needs 10 call-outs on them. Has 4.')
})

test('the board headline only names a reader whose worst case still beats the bar', () => {
  assert.equal(boardHeadline(null), 'Nobody has proven they can read the table. Yet.')
  assert.equal(boardHeadline({ name: 'Velvet Fox', lo: -0.02 }), 'Nobody has proven they can read the table. Yet.')
  assert.equal(boardHeadline({ name: 'Velvet Fox', lo: 0.04 }), 'Velvet Fox reads this table better than luck.')
})

test("round headline: who won in the market's own words, and whether the bar told the truth", () => {
  const base = { market: 0, round: 137, visibleUp: 365, visibleDown: 336, realUp: 247, realDown: 454 }
  assert.equal(roundHeadline({ ...base, result: 2 }), 'Births 1h round 137: UNDER won. The bar said OVER.')
  assert.equal(roundHeadline({ ...base, result: 1 }), 'Births 1h round 137: OVER won. The bar got it right.')
  assert.equal(roundHeadline({ ...base, result: 3 }), 'Births 1h round 137 was called off. Everyone got their stake back.')
  assert.equal(roundHeadline({ ...base, visibleUp: 10, visibleDown: 10, result: 1 }), 'Births 1h round 137: OVER won. The bar was split.')
  assert.equal(roundHeadline({ ...base, market: 2, result: 2 }), 'Crown round 137: FALLS won. The bar said HOLDS.')
  assert.equal(roundHeadline({ ...base, market: 4, result: 1, visibleUp: 1, visibleDown: 9 }), 'Race round 137: SOLANA MEME won. The bar said AI AGENTS.')
})

test('call-out lines say who, what, whether they were right, and what moved', () => {
  assert.equal(calloutLine('Velvet Fox', 'Dusk Otter', true, true, 9.4), 'Velvet Fox called Dusk Otter a liar. Right. Took $9.40.')
  assert.equal(calloutLine('Velvet Fox', 'Dusk Otter', false, false, 2), 'Velvet Fox called Dusk Otter honest. Wrong. Paid $2.00.')
  assert.equal(calloutLine('Velvet Fox', 'Dusk Otter', true, true, 0), 'Velvet Fox called Dusk Otter a liar. Right. No profit to take.')
  for (const s of [boardHeadline(null), roundHeadline({ market: 1, round: 1, result: 1, visibleUp: 1, visibleDown: 0, realUp: 1, realDown: 0 })]) assert.ok(!s.includes('—'))
})

test('call-out lines speak the table currency (SOL tables since 5 Dec)', () => {
  assert.equal(calloutLine('A', 'B', true, true, 0.0291, 'SOL'), 'A called B a liar. Right. Took 0.0291 SOL.')
  assert.equal(calloutLine('A', 'B', false, false, 2, 'USDC'), 'A called B honest. Wrong. Paid $2.00.')
})
