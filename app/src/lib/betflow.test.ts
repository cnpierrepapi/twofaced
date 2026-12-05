import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SIDE_DOWN, SIDE_UP } from './game.ts'
import { betFlow, type BetDraft } from './betflow.ts'

const LIMITS = { min: 1, max: 100 }
const draft = (o: Partial<BetDraft> = {}): BetDraft => ({ real: null, call: null, amount: null, ...o })
const ctx = { limits: LIMITS, wallet: true, bettingOpen: true, alreadyBet: false }

test('step 1 first: where your money really goes', () => {
  const f = betFlow(draft(), ctx)
  assert.equal(f.step, 1)
  assert.equal(f.canPlace, false)
})

test('step 2 only after step 1: what you tell the table', () => {
  assert.equal(betFlow(draft({ real: SIDE_UP }), ctx).step, 2)
  // a call picked without a real side does not skip step 1
  assert.equal(betFlow(draft({ call: SIDE_UP }), ctx).step, 1)
})

test('step 3 after both picks: how much', () => {
  assert.equal(betFlow(draft({ real: SIDE_UP, call: SIDE_DOWN }), ctx).step, 3)
})

test('bluff or honest is named the moment both picks are in', () => {
  assert.equal(betFlow(draft({ real: SIDE_UP, call: SIDE_DOWN }), ctx).bluff, true)
  assert.equal(betFlow(draft({ real: SIDE_UP, call: SIDE_UP }), ctx).bluff, false)
  assert.equal(betFlow(draft({ real: SIDE_UP }), ctx).bluff, null)
})

test('amount must sit inside the limits, with the rule in the message', () => {
  for (const amount of [0, 0.5, 101, NaN]) {
    const f = betFlow(draft({ real: SIDE_UP, call: SIDE_UP, amount }), ctx)
    assert.equal(f.canPlace, false, String(amount))
    assert.equal(f.reason, 'Bet between $1 and $100')
  }
})

test('all three in, wallet on, betting open: ready to place (step 4)', () => {
  const f = betFlow(draft({ real: SIDE_DOWN, call: SIDE_UP, amount: 25 }), ctx)
  assert.equal(f.step, 4)
  assert.equal(f.canPlace, true)
  assert.equal(f.reason, null)
})

test('no wallet: can fill the steps, cannot place, says connect', () => {
  const f = betFlow(draft({ real: SIDE_DOWN, call: SIDE_UP, amount: 25 }), { ...ctx, wallet: false })
  assert.equal(f.canPlace, false)
  assert.equal(f.reason, 'Connect a wallet to place it')
})

test('betting closed: cannot place, says closed', () => {
  const f = betFlow(draft({ real: SIDE_DOWN, call: SIDE_UP, amount: 25 }), { ...ctx, bettingOpen: false })
  assert.equal(f.canPlace, false)
  assert.equal(f.reason, 'Betting is closed for this round')
})

test('already bet this round: the flow is done and call-outs are the next step', () => {
  const f = betFlow(draft(), { ...ctx, alreadyBet: true })
  assert.equal(f.step, 'read')
  assert.equal(f.canPlace, false)
})

test('mainnet beta limit ($10) is respected', () => {
  const f = betFlow(draft({ real: SIDE_UP, call: SIDE_UP, amount: 11 }), { ...ctx, limits: { min: 1, max: 10 } })
  assert.equal(f.reason, 'Bet between $1 and $10')
})

test('SOL tables: the lowest possible bet and no maximum, said in SOL', () => {
  const ctx = { limits: { min: 1e-9, max: Infinity }, wallet: true, bettingOpen: true, alreadyBet: false, currency: 'SOL' as const }
  assert.equal(betFlow({ real: 1, call: 2, amount: 0 }, ctx).reason, 'Bet at least 0.000000001 SOL')
  assert.equal(betFlow({ real: 1, call: 2, amount: 250 }, ctx).canPlace, true)
  const usd = { ...ctx, limits: { min: 0.000001, max: Infinity }, currency: 'USDC' as const }
  assert.equal(betFlow({ real: 1, call: 2, amount: 0 }, usd).reason, 'Bet at least $0.000001')
})
