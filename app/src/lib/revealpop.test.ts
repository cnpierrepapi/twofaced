// Reveal popups (his ask 8 Dec): one after each round with players closes; at the top of the hour, when every market
// settles within a few minutes, one digest of all five instead.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { revealCard, inDigestWindow, digestReady, digestLines, DIGEST_WINDOW } from './revealpop.ts'
import type { RevealView } from './game.ts'

const A = 'Hp4U9fhuq5ib7TqSsRMAS1qH3uzsFCJxY7kFAtwjHZ48'
const B = '8SjYNGpVKhuW8xr9aE1sJqKcU7zH9Hk4tq2GmKkQx3Rz'
const C = 'Dzmxk2qJFjEeFEc7gLvsEC9uWdbjWAiLcRS7GHXLVF9s'
const facts = { line: 0, subject: null, lockA: 0, lockB: 0, closeA: 0, closeB: 0, closeTop: [], hashes: { open: null, lock: null, close: null }, voidReason: 0 }
const p = (wallet: string, call: number, realSide: number, amount: number, payout: number, challenges: { target: number; saysLie: boolean }[] = [], right: boolean[] = [], moved: number[] = []) =>
  ({ wallet, call, realSide, amount, payout, profit: Math.max(0, payout - amount), challenges, challengeRight: right, challengeMoved: moved, paid: true })

// Crown, FALLS (2) won. A bluffed (called HOLDS, really FALLS) and won; B honest HOLDS lost; C honest FALLS won and
// called A a LIAR correctly, taking 0.004.
const crown = (): RevealView => ({
  slotId: 9, market: 2, currency: 'SOL', round: 40, result: 2, facts, settledAt: 3600 * 100 + 10,
  visibleUp: 0.65, visibleDown: 0.35, realUp: 0.19, realDown: 0.81, fee: 0.0003,
  players: [p(A, 1, 2, 0.01, 0.016), p(B, 1, 1, 0.01, 0), p(C, 2, 2, 0.01, 0.018, [{ target: 0, saysLie: true }], [true], [0.004])],
})

test('a round card: who won, table against money, how many lied, the best read', () => {
  const c = revealCard(crown(), null, {}, {})
  assert.equal(c.title, 'Crown: FALLS won')
  const text = c.lines.join(' ')
  assert.match(text, /table said 65% HOLDS/)
  assert.match(text, /money said 19% HOLDS/)
  assert.match(text, /1 of 3 was lying/)
  assert.match(text, /called .+ a LIAR and took 0\.004/)
  assert.equal(c.you, null)
  assert.equal(c.won, false)
  assert.equal(c.href, '/r/9/40')
  assert.doesNotMatch(`${c.title} ${text}`, /—/)
})

test('your own line when you played: won, lost', () => {
  const won = revealCard(crown(), A, {}, {})
  assert.match(won.you ?? '', /^You won 0\.006/)
  assert.equal(won.won, true)
  const lost = revealCard(crown(), B, {}, {})
  assert.match(lost.you ?? '', /^You lost 0\.01/)
  assert.equal(lost.won, false)
})

test('a refunded round says why and gives the stake back', () => {
  const v = { ...crown(), result: 3, facts: { ...facts, voidReason: 1 }, players: [p(A, 1, 1, 0.01, 0.01), p(B, 2, 1, 0.01, 0.01)] }
  const c = revealCard(v, A, {}, {})
  assert.equal(c.title, 'Crown: refunded')
  assert.match(c.lines.join(' '), /Nobody backed the winning side/)
  assert.match(c.you ?? '', /got your 0\.01 .*back/)
})

test('the digest window: the first minute of every hour, when all five markets close together (his model 8 Dec)', () => {
  assert.equal(DIGEST_WINDOW, 60)
  assert.equal(inDigestWindow(3600 * 7), true)
  assert.equal(inDigestWindow(3600 * 7 + 59), true)
  assert.equal(inDigestWindow(3600 * 7 + 60), false)
  assert.equal(inDigestWindow(3600 * 7 + 300), false, "Crown's :05 round pops on its own")
})

test('the digest is ready once every market has settled this hour, or when the window ends', () => {
  const hour = 3600 * 100
  const at = (market: number, t: number) => ({ ...crown(), market, settledAt: t })
  const four = [0, 1, 2, 3].map((m) => at(m, hour + 3))
  assert.equal(digestReady(four, hour + 30), false)
  assert.equal(digestReady([...four, at(4, hour + 4)], hour + 30), true)
  assert.equal(digestReady(four, hour + 60), true, 'the window ended: show what came in')
  assert.equal(digestReady([at(2, hour - 300)], hour + 60), false, 'nothing from this hour: no digest')
})

test('digest lines: one per market, newest round this hour, empty tables say so', () => {
  const hour = 3600 * 100
  const empty = { ...crown(), market: 1, slotId: 4, players: [], result: 3, settledAt: hour + 60 }
  const lines = digestLines([crown(), empty], hour + 300)
  assert.equal(lines.length, 2)
  assert.match(lines[0], /^Crown: FALLS won. Table 65% HOLDS, money 19%. 1 of 3 lying.$/)
  assert.equal(lines[1], '$100 club: no bets.')
})
