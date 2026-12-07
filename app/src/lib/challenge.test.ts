import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyFacts } from './markets.ts'
import { SIDE_DOWN, SIDE_UP, type PlayerView, type RoundView } from './game.ts'
import { MAX_CALLS, rowActions } from './challenge.ts'

const ME = 'Me1111111111111111111111111111111111111111'
const p = (wallet: string, call = SIDE_UP, challenges: PlayerView['challenges'] = []): PlayerView => ({ wallet, call, challenges, paid: false })
const round = (players: PlayerView[], extra: Partial<RoundView> = {}): RoundView => ({
  slotId: 0, market: 0, currency: 'USDC', status: 'open', round: 7, openTs: 1000, lockTs: 1900, closeTs: 3700,
  facts: emptyFacts(), visibleUp: 0, visibleDown: 0, players, result: 0, realUp: 0, realDown: 0, fee: 0, ...extra,
})
const NOW = 1500

test('the program allows 3 calls per round', () => assert.equal(MAX_CALLS, 3))

test('your own row is marked YOU, never callable', () => {
  const r = round([p('A'), p(ME)])
  const a = rowActions({ me: ME, round: r, now: NOW, target: 1 })
  assert.equal(a.kind, 'you')
  assert.equal(a.enabled, false)
})

test('no wallet: buttons off, says connect', () => {
  const a = rowActions({ me: null, round: round([p('A')]), now: NOW, target: 0 })
  assert.equal(a.enabled, false)
  assert.equal(a.reason, 'Connect a wallet to call people out')
})

test('no bet in this round: buttons off, says bet first', () => {
  const a = rowActions({ me: ME, round: round([p('A'), p('B')]), now: NOW, target: 0 })
  assert.equal(a.enabled, false)
  assert.equal(a.reason, 'Bet first to call people out')
})

test('with a bet, open betting, calls left: buttons on, 3 left', () => {
  const a = rowActions({ me: ME, round: round([p('A'), p(ME)]), now: NOW, target: 0 })
  assert.equal(a.enabled, true)
  assert.equal(a.reason, null)
  assert.equal(a.callsLeft, 3)
})

test('already called this player: shows your pick, buttons off', () => {
  const r = round([p('A'), p('B'), p(ME, SIDE_DOWN, [{ target: 0, saysLie: true }])])
  const a = rowActions({ me: ME, round: r, now: NOW, target: 0 })
  assert.equal(a.enabled, false)
  assert.equal(a.picked, 'liar')
  assert.equal(a.callsLeft, 2)
  const b = rowActions({ me: ME, round: round([p('A'), p(ME, SIDE_UP, [{ target: 0, saysLie: false }])]), now: NOW, target: 0 })
  assert.equal(b.picked, 'honest')
})

test('all 3 calls used: other rows off, says none left', () => {
  const calls = [0, 1, 2].map((t) => ({ target: t, saysLie: true }))
  const r = round([p('A'), p('B'), p('C'), p('D'), p(ME, SIDE_UP, calls)])
  const a = rowActions({ me: ME, round: r, now: NOW, target: 3 })
  assert.equal(a.enabled, false)
  assert.equal(a.callsLeft, 0)
  assert.equal(a.reason, 'No calls left this round')
})

test('betting closed (locked, or past the lock time): buttons off, says closed', () => {
  const players = [p('A'), p(ME)]
  for (const r of [round(players, { status: 'locked' }), round(players), round(players, { status: 'settled' })]) {
    const now = r.status === 'open' ? r.lockTs : NOW // at lock time the program already refuses
    const a = rowActions({ me: ME, round: r, now, target: 0 })
    assert.equal(a.enabled, false)
    assert.equal(a.reason, 'Betting is closed')
  }
})

test('closed wins over every other reason (the program checks it first)', () => {
  const a = rowActions({ me: null, round: round([p('A')], { status: 'locked' }), now: NOW, target: 0 })
  assert.equal(a.reason, 'Betting is closed')
})
