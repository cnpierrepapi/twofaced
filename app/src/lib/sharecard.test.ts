// Share cards (his ask 9 Dec): which card a player gets for a round, what it says, and the profile card's numbers.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roundCard, profileCard, postText, cardLine, roundShareUrl, profileShareUrl, xIntent, roundCardImage, profileCardImage } from './sharecard.ts'
import { rowsOf, type Dataset } from './stats.ts'
import { aliasFor } from './names.ts'
import type { RevealView } from './game.ts'

const A = 'Hp4U9fhuq5ib7TqSsRMAS1qH3uzsFCJxY7kFAtwjHZ48'
const B = '8SjYNGpVKhuW8xr9aE1sJqKcU7zH9Hk4tq2GmKkQx3Rz'
const C = 'Dzmxk2qJFjEeFEc7gLvsEC9uWdbjWAiLcRS7GHXLVF9s'
const D = '76FqL1WPXw6p2T1VDvt1KfQd9UaLsqJ8s6fTu8dT2kGw'
const facts = { line: 0, subject: null, lockA: 0, lockB: 0, closeA: 0, closeB: 0, closeTop: [], hashes: { open: null, lock: null, close: null }, voidReason: 0 }
const p = (wallet: string, call: number, realSide: number, amount: number, payout: number, challenges: { target: number; saysLie: boolean }[] = [], right: boolean[] = [], moved: number[] = []) =>
  ({ wallet, call, realSide, amount, payout, profit: payout - amount, challenges, challengeRight: right, challengeMoved: moved, paid: true })

// Crown (market 2), FALLS (2) won; betting closed 9 Dec 2026 14:00 UTC (Crown rounds are 5 min; settles 2 s later).
// A bluffed (said HOLDS, bet FALLS) and won. B honest HOLDS, lost. C honest FALLS, won, and called A a LIAR rightly
// (took 0.004). D bluffed (said FALLS, bet HOLDS) and lost.
const LOCK = Date.UTC(2026, 11, 9, 14, 0) / 1000
const crown = (over: Partial<RevealView> = {}): RevealView => ({
  slotId: 9, market: 2, currency: 'SOL', round: 40, result: 2, facts, settledAt: LOCK + 2,
  visibleUp: 0.65, visibleDown: 0.35, realUp: 0.19, realDown: 0.81, fee: 0.0003,
  players: [p(A, 1, 2, 0.01, 0.016), p(B, 1, 1, 0.01, 0), p(C, 2, 2, 0.01, 0.018, [{ target: 0, saysLie: true }], [true], [0.004]), p(D, 2, 1, 0.01, 0)],
  ...over,
})

test('a bluff that won gets the bluff card: what they said, what they bet, the net', () => {
  const c = roundCard(crown(), A, {})!
  assert.equal(c.kind, 'bluff')
  assert.equal(c.said, 'HOLDS')
  assert.equal(c.bet, 'FALLS')
  assert.ok(Math.abs(c.net - 0.006) < 1e-12)
  assert.equal(c.stake, 0.01)
  assert.equal(c.marketName, 'Crown')
  assert.equal(c.when, '9 Dec, 14:00 UTC')
  assert.equal(c.name, aliasFor(A))
})

test('a right call-out that took money beats everything else: the caught card names the target', () => {
  const c = roundCard(crown(), C, {})!
  assert.equal(c.kind, 'caught')
  assert.equal(c.target, aliasFor(A))
  assert.equal(c.saysLie, true)
  assert.equal(c.moved, 0.004)
})

test('the caught card picks the call-out that took the most', () => {
  const v = crown()
  v.players[2] = p(C, 2, 2, 0.01, 0.02, [{ target: 0, saysLie: true }, { target: 3, saysLie: true }], [true, true], [0.001, 0.003])
  const c = roundCard(v, C, {})!
  assert.equal(c.target, aliasFor(D))
  assert.equal(c.moved, 0.003)
})

test('a right call of HONEST is a caught card too, worded as a trust call', () => {
  const v = crown()
  v.players[2] = p(C, 2, 2, 0.01, 0.012, [{ target: 1, saysLie: false }], [true], [0.002])
  const c = roundCard(v, C, {})!
  assert.equal(c.kind, 'caught')
  assert.equal(c.saysLie, false)
  assert.match(postText(c), /honest/)
})

test('an honest winner with no call-outs gets the honest card', () => {
  const v = crown()
  v.players[2] = p(C, 2, 2, 0.01, 0.018)
  const c = roundCard(v, C, {})!
  assert.equal(c.kind, 'honest')
  assert.equal(c.said, 'FALLS')
  assert.equal(c.bet, 'FALLS')
})

test('no card for a loss, a wrong or empty call-out, a refunded round, or someone not at the table', () => {
  assert.equal(roundCard(crown(), B, {}), null) // honest, lost
  assert.equal(roundCard(crown(), D, {}), null) // bluffed, lost
  assert.equal(roundCard(crown({ result: 3 }), A, {}), null) // refunded
  assert.equal(roundCard(crown(), 'So11111111111111111111111111111111111111112', {}), null)
  const v = crown()
  v.players[1] = p(B, 1, 1, 0.01, 0, [{ target: 0, saysLie: false }], [false], [0.002]) // wrong call-out
  assert.equal(roundCard(v, B, {}), null)
  const w = crown()
  w.players[1] = p(B, 1, 1, 0.01, 0, [{ target: 0, saysLie: true }], [true], [0]) // right, but nothing to take, and lost the bet
  assert.equal(roundCard(w, B, {}), null)
})

test('a bluff whose side won but whose call-outs ate the profit gets no card', () => {
  const v = crown()
  v.players[0] = p(A, 1, 2, 0.01, 0.009)
  assert.equal(roundCard(v, A, {}), null)
})

test('names: claimed handles win, and clashing names at one table get told apart', () => {
  assert.equal(roundCard(crown(), A, { [A]: 'alice' })!.name, '@alice')
  assert.equal(roundCard(crown(), C, { [A]: 'alice' })!.target, '@alice')
})

test('reveals saved before 5 Dec have no currency and are USDC', () => {
  const c = roundCard(crown({ currency: undefined }), A, {})!
  assert.equal(c.currency, 'USDC')
})

test('post text: first person, the numbers, no em dashes; the card line names the player', () => {
  const bluff = roundCard(crown(), A, {})!
  assert.equal(postText(bluff), 'Told the table HOLDS. Bet FALLS. +0.006 SOL on Crown.')
  assert.match(cardLine(bluff), new RegExp(`^${aliasFor(A)} told the table HOLDS and bet FALLS\\. \\+0\\.006 SOL\\.$`))
  const caught = roundCard(crown(), C, {})!
  assert.equal(postText(caught), `Caught ${aliasFor(A)} lying on Crown. Took 0.004 SOL off them.`)
  for (const c of [bluff, caught]) for (const s of [postText(c), cardLine(c)]) assert.doesNotMatch(s, /—|–/)
})

// ------------------------------------------------------------------ profile

const data = (...vs: RevealView[]): Dataset => {
  const out: Dataset = { rounds: [], bets: [], challenges: [] }
  for (const v of vs) { const d = rowsOf(v); out.rounds.push(...d.rounds); out.bets.push(...d.bets); out.challenges.push(...d.challenges) }
  return out
}

test('the profile card: rounds, honest count, bluffs won, reads, P&L in their currency', () => {
  const d = data(crown(), crown({ round: 41, settledAt: LOCK + 302 }))
  const c = profileCard(d, A, {})!
  assert.equal(c.rounds, 2)
  assert.equal(c.honest, 0)
  assert.equal(c.bluffsWon, 2)
  assert.equal(c.reads, null)
  assert.equal(c.currency, 'SOL')
  assert.ok(Math.abs(c.pnl - 0.012) < 1e-9)
  const cc = profileCard(d, C, {})!
  assert.deepEqual(cc.reads, { k: 2, n: 2 })
})

test('profile P&L never adds SOL and USDC together: it uses the currency they bet most', () => {
  const d = data(crown(), crown({ round: 41, currency: 'USDC', slotId: 29 }), crown({ round: 42, currency: 'USDC', slotId: 29 }))
  const c = profileCard(d, A, {})!
  assert.equal(c.currency, 'USDC')
  assert.ok(Math.abs(c.pnl - 0.012) < 1e-9)
})

test('profile rank: only a top-10 place, and the bettors board only counts when betting is in profit', () => {
  const d = data(crown())
  const a = profileCard(d, A, {})!
  assert.deepEqual(a.rank, { board: 'bettor', place: 1 })
  const b = profileCard(d, B, {})!
  assert.equal(b.rank, null) // last on the bettors board, in the red
})

test('no profile card for a wallet with no rounds', () => {
  assert.equal(profileCard(data(crown()), 'So11111111111111111111111111111111111111112', {}), null)
})

test('profile post text', () => {
  const c = profileCard(data(crown()), C, {})!
  assert.equal(postText(c), 'My TWO FACED record: honest 1 of 1, reads right 1 of 1. Can you read me?') // no "0 bluffs won"
  const a = profileCard(data(crown()), A, {})!
  assert.equal(postText(a), 'My TWO FACED record: honest 0 of 1, 1 bluff won. Can you read me?')
})

// ------------------------------------------------------------------ links

test('links: the share link carries the player, the card image is versioned by the name on it', () => {
  assert.equal(roundShareUrl(9, 40, A), `https://app.twofaced.fun/r/9/40?by=${A}`)
  assert.equal(profileShareUrl(A), `https://app.twofaced.fun/p/${A}`)
  const c = roundCard(crown(), A, {})!
  const img = roundCardImage(c)
  assert.match(img, new RegExp(`^/card/r/9/40/${A}\\.png\\?v=[0-9a-z]+$`))
  assert.notEqual(img, roundCardImage(roundCard(crown(), A, { [A]: 'alice' })!))
  const pc = profileCard(data(crown()), A, {})!
  assert.notEqual(profileCardImage(pc), profileCardImage(profileCard(data(crown(), crown({ round: 41 })), A, {})!))
  assert.equal(xIntent('Hi & bye', 'https://app.twofaced.fun/p/x'), 'https://x.com/intent/post?text=Hi%20%26%20bye&url=https%3A%2F%2Fapp.twofaced.fun%2Fp%2Fx')
})

// His rule 10 Dec: a round card only when the player is UP on the round altogether (payout - stake > 0, where the
// payout already counts the right side, their call-outs and other people's call-outs on them). His real round, Crown
// 10 Dec 14:40 UTC (slot 8 round 117): bet 0.01 on HOLDS, FALLS won, called Merry Quail HONEST rightly and took
// 0.003355807, so -0.006644193 on the round. It showed a "called it right" card; it must show none.
test('a right call-out in a round you lost overall: no card', () => {
  const v = crown({ players: [p(A, 2, 2, 0.0019, 0.002810863), p(D, 2, 1, 0.01, 0.003355807, [{ target: 0, saysLie: false }], [true], [0.003355807])] })
  assert.equal(roundCard(v, D, {}), null)
})

test('a right call-out in a round you came out ahead on: the caught card, with the net', () => {
  const v = crown({ players: [p(A, 2, 2, 0.0019, 0.0005), p(D, 2, 1, 0.001, 0.0018, [{ target: 0, saysLie: false }], [true], [0.0018])] })
  const c = roundCard(v, D, {})!
  assert.equal(c.kind, 'caught')
  assert.ok(c.net > 0)
  assert.equal(c.net, 0.0008)
})

test('exactly even on the round: no card', () => {
  const v = crown({ players: [p(A, 2, 2, 0.002, 0.001), p(D, 2, 1, 0.001, 0.001, [{ target: 0, saysLie: false }], [true], [0.001])] })
  assert.equal(roundCard(v, D, {}), null)
})
