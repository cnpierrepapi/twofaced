// A player's own page (7 Dec, his ask): every round they played says WON / LOST / REFUNDED with the money, the
// number that settled it and the call-outs both ways; tables they're at right now show as "in play".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { PlayerView, RevealView, RoundView } from './game.ts'
import { emptyFacts } from './markets.ts'
import { historyRow, liveSeats, outcomeOf } from './profile.ts'

const A = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
const B = 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'
const C = 'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC'

// A says OVER, bets OVER $10 and calls B a liar (right, takes $5). B says OVER, bets UNDER $10 (lost).
// C says UNDER, bets OVER $10 and calls A honest (right, nothing to take). OVER wins.
const reveal: RevealView = {
  slotId: 20, market: 0, currency: 'USDC', round: 7, result: 1, facts: { ...emptyFacts(), line: 2346, closeA: 2512 },
  visibleUp: 20, visibleDown: 10, realUp: 20, realDown: 10, fee: 0.3, settledAt: 1_800_000_000,
  players: [
    { wallet: A, call: 1, paid: true, challenges: [{ target: 1, saysLie: true }], realSide: 1, amount: 10, payout: 19.85, profit: 9.85, challengeRight: [true], challengeMoved: [5] },
    { wallet: B, call: 1, paid: true, challenges: [], realSide: 2, amount: 10, payout: 0, profit: -10, challengeRight: [], challengeMoved: [] },
    { wallet: C, call: 2, paid: true, challenges: [{ target: 0, saysLie: false }], realSide: 1, amount: 10, payout: 14.85, profit: 4.85, challengeRight: [true], challengeMoved: [0] },
  ],
}

test('a round is WON when the real side won, LOST when it did not, REFUNDED when the round was called off', () => {
  assert.equal(outcomeOf(1, 1), 'won')
  assert.equal(outcomeOf(2, 1), 'lost')
  assert.equal(outcomeOf(3, 1), 'refunded')
  assert.equal(outcomeOf(0, 2), 'refunded')
})

test('a history row: the money, what was said and bet, the facts, and call-outs made', () => {
  const r = historyRow(reveal, A)!
  assert.equal(r.key, '20:7')
  assert.equal(r.outcome, 'won')
  assert.deepEqual([r.call, r.realSide, r.amount, r.payout, r.profit], [1, 1, 10, 19.85, 9.85])
  assert.equal(r.currency, 'USDC')
  assert.equal(r.facts.closeA, 2512)
  assert.deepEqual(r.made, [{ wallet: B, saysLie: true, right: true, moved: 5 }])
  assert.deepEqual(r.received, [{ wallet: C, saysLie: false, right: true, moved: 0 }])
})

test('call-outs made on a player show who made them, whether they were right, and what moved', () => {
  const r = historyRow(reveal, B)!
  assert.equal(r.outcome, 'lost')
  assert.equal(r.profit, -10)
  assert.deepEqual(r.made, [])
  assert.deepEqual(r.received, [{ wallet: A, saysLie: true, right: true, moved: 5 }])
})

test('refunded rounds and strangers', () => {
  const v = { ...reveal, result: 3, players: reveal.players.map((p) => ({ ...p, payout: p.amount, profit: 0 })) }
  assert.equal(historyRow(v, B)!.outcome, 'refunded')
  assert.equal(historyRow(v, B)!.profit, 0)
  assert.equal(historyRow(reveal, 'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD'), null)
  // reveals saved before 5 Dec carry no currency: those were USDC tables
  const old = { ...reveal } as Partial<RevealView>
  delete old.currency
  assert.equal(historyRow(old as RevealView, A)!.currency, 'USDC')
})

const seat = (wallet: string, call = 1, challenges: PlayerView['challenges'] = []): PlayerView => ({ wallet, call, challenges, paid: false })
const round = (o: Partial<RoundView>): RoundView => ({
  slotId: 8, market: 2, currency: 'SOL', status: 'open', round: 5, openTs: 1000, lockTs: 1300, closeTs: 1600, facts: emptyFacts(),
  visibleUp: 0, visibleDown: 0, players: [], result: 0, realUp: 0, realDown: 0, fee: 0, ...o,
})

test('in play: every table the player sits at, soonest first, with their call and call-outs both ways', () => {
  const rounds = [
    round({ slotId: 12, market: 3, status: 'locked', lockTs: 900, closeTs: 2000, players: [seat(B, 2, [{ target: 1, saysLie: true }]), seat(A, 1)] }),
    round({ slotId: 8, players: [seat(A, 2, [{ target: 1, saysLie: false }, { target: 2, saysLie: true }]), seat(B), seat(C, 1, [{ target: 0, saysLie: true }])] }),
    round({ slotId: 9, status: 'free', players: [seat(A)] }),
    round({ slotId: 30, currency: 'USDC', players: [seat(B)] }),
    round({ slotId: 10, status: 'settled', closeTs: 1100, players: [seat(A)] }),
  ]
  const s = liveSeats(rounds, A, 1200)
  assert.deepEqual(s.map((x) => [x.slotId, x.status]), [[10, 'paying'], [8, 'betting'], [12, 'running']])
  const crown = s[1]
  assert.equal(crown.endsAt, 1300)
  assert.equal(crown.call, 2)
  assert.deepEqual(crown.made, [{ wallet: B, saysLie: false }, { wallet: C, saysLie: true }])
  assert.deepEqual([crown.liarCalls, crown.honestCalls], [1, 0])
  assert.equal(s[2].endsAt, 2000)
  // each seat carries its round's betting-close time, which names the round ("the 08:30 round")
  assert.equal(s[2].lockTs, 900)
  assert.equal(s[0].endsAt, null)
  // betting closed but the keeper hasn't locked yet: it's running, not betting
  assert.equal(liveSeats([round({ players: [seat(A)] })], A, 1400)[0].status, 'running')
  assert.deepEqual(liveSeats(rounds, 'DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD', 1200), [])
})
