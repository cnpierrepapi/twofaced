// The data layer's maths on hand-built rounds with answers worked out by hand: intervals, bluffs, the money split
// between betting and call-outs, the no-skill baseline, sample floors, ratings, market numbers and leaderboards.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RevealView } from './game.ts'
import { FLOORS, forCurrency, leaderboards, marketStats, playerStats, ratings, rowsOf, wilson, type Dataset } from './stats.ts'
import { emptyFacts } from './markets.ts'

const UP = 1, DOWN = 2, VOID = 3
type P = [wallet: string, call: number, real: number, amount: number, payout: number]
type C = [reader: number, target: number, saysLie: boolean, right: boolean, moved: number]

let clock = 1_800_000_000
function round(result: number, players: P[], challenges: C[] = [], extra: Partial<RevealView> = {}): RevealView {
  clock += 900
  const visUp = players.filter((p) => p[1] === UP).reduce((s, p) => s + p[3], 0)
  const realUp = players.filter((p) => p[2] === UP).reduce((s, p) => s + p[3], 0)
  const total = players.reduce((s, p) => s + p[3], 0)
  return {
    slotId: 0, market: 0, round: clock, result, facts: { ...emptyFacts(), line: 100, closeA: result === UP ? 101 : 99, voidReason: result === VOID ? 1 : 0 },
    visibleUp: visUp, visibleDown: total - visUp, realUp, realDown: total - realUp, fee: 0, settledAt: clock,
    players: players.map(([wallet, call, realSide, amount, payout], i) => {
      const mine = challenges.filter((c) => c[0] === i)
      return {
        wallet, call, realSide, amount, payout, profit: payout - amount, paid: true,
        challenges: mine.map((c) => ({ target: c[1], saysLie: c[2] })),
        challengeRight: mine.map((c) => c[3]),
        challengeMoved: mine.map((c) => c[4]),
      }
    }),
    ...extra,
  }
}
const data = (...rs: RevealView[]): Dataset => {
  const out: Dataset = { rounds: [], bets: [], challenges: [] }
  for (const r of rs) { const d = rowsOf(r); out.rounds.push(...d.rounds); out.bets.push(...d.bets); out.challenges.push(...d.challenges) }
  return out
}
const near = (a: number, b: number, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`)

test('wilson interval: known values, none for an empty sample', () => {
  assert.equal(wilson(0, 0), null)
  const w = wilson(5, 10)!
  near(w.p, 0.5); near(w.lo, 0.2366, 1e-3); near(w.hi, 0.7634, 1e-3)
  const all = wilson(10, 10)!
  near(all.hi, 1); assert.ok(all.lo > 0.69 && all.lo < 0.73)
})

test('rowsOf flattens a reveal into one round, one bet per seat, one row per call-out with both wallets', () => {
  const r = round(DOWN, [['A', UP, UP, 10, 0], ['B', UP, DOWN, 10, 10], ['C', DOWN, DOWN, 20, 28.8]], [[2, 1, true, true, 9.4]])
  const d = rowsOf(r)
  assert.equal(d.rounds.length, 1)
  assert.equal(d.bets.length, 3)
  assert.deepEqual(d.challenges.map((c) => [c.reader, c.target, c.saysLie, c.right, c.moved]), [['C', 'B', true, true, 9.4]])
  assert.equal(d.rounds[0].key, `0:${r.round}`)
})

test('bluffs, bluffs won and honesty: a bluff is a call that differs from the real side', () => {
  const d = data(
    round(DOWN, [['B', UP, DOWN, 10, 20], ['X', UP, UP, 10, 0]]), // B bluffs and wins
    round(UP, [['B', UP, DOWN, 10, 0], ['X', UP, UP, 10, 20]]), // B bluffs and loses
    round(UP, [['B', DOWN, DOWN, 10, 0], ['X', UP, UP, 10, 20]]), // B honest
    round(VOID, [['B', UP, DOWN, 10, 10], ['X', UP, UP, 10, 10]]), // void: a bluff, never a win
  )
  const b = playerStats(d).players.B
  assert.equal(b.rounds, 4)
  assert.equal(b.bluffs, 3)
  assert.equal(b.bluffsWon, 1)
  assert.equal(b.honest.k, 1)
  assert.equal(b.honest.n, 4)
})

test('money splits into betting, reading and being read, and the parts add up to the total', () => {
  // the program's own example (t33): C reads B's UP as a LIE, right, takes B's 9.40 profit
  const d = data(round(DOWN, [['A', UP, UP, 10, 0], ['B', UP, DOWN, 10, 10], ['C', DOWN, DOWN, 10, 28.8]], [[2, 1, true, true, 9.4]]))
  const s = playerStats(d).players
  near(s.C.pnl.read, 9.4); near(s.C.pnl.face, 0); near(s.C.pnl.betting, 9.4); near(s.C.pnl.total, 18.8)
  near(s.B.pnl.face, -9.4); near(s.B.pnl.betting, 9.4); near(s.B.pnl.total, 0)
  near(s.A.pnl.total, -10)
  for (const p of Object.values(s)) near(p.pnl.betting + p.pnl.read + p.pnl.face, p.pnl.total)
  // a wrong read pays the target (t34)
  const w = playerStats(data(round(DOWN, [['B', DOWN, DOWN, 10, 10], ['C', DOWN, DOWN, 10, 28.8]], [[0, 1, true, false, 9.4]]))).players
  near(w.B.pnl.read, -9.4); near(w.C.pnl.face, 9.4)
})

test('read edge is accuracy over the no-skill baseline (always giving the most common answer)', () => {
  // 10 rounds; every round 4 honest players and 1 liar (80% honest), and R calls out the liar or an honest player
  const rs: RevealView[] = []
  for (let i = 0; i < 10; i++) {
    const right = i < 9 // R is right 9 times out of 10
    rs.push(round(UP, [['R', UP, UP, 10, 12], ['H1', UP, UP, 10, 12], ['H2', UP, UP, 10, 12], ['H3', DOWN, DOWN, 10, 0], ['L', UP, DOWN, 10, 0]],
      [[0, 4, true, right, 0]]))
  }
  const { baseline, players } = playerStats(data(...rs))
  near(baseline.honestShare, 0.8)
  near(baseline.noSkillRead, 0.8)
  const r = players.R
  assert.equal(r.reads!.n, 10)
  assert.equal(r.reads!.k, 9)
  near(r.readEdge!.value, 0.1)
  near(r.readEdge!.lo, r.reads!.lo! - 0.8)
})

test('below the sample floor a player shows the count but no rate, edge or ranking', () => {
  const rs = [0, 1, 2].map(() => round(UP, [['R', UP, UP, 10, 20], ['L', UP, DOWN, 10, 0]], [[0, 1, true, true, 0]]))
  const r = playerStats(data(...rs)).players.R
  assert.equal(r.reads!.n, 3)
  assert.equal(r.reads!.enough, false)
  assert.equal(r.readEdge, null)
  assert.ok(FLOORS.reads > 3)
  assert.deepEqual(leaderboards(data(...rs)).readers, [])
})

test('poker face: how often readers got you wrong, against how often readers are wrong in general', () => {
  // T is read 10 times: 7 readers wrong. Elsewhere readers are right 10 of 10. Overall reader accuracy = 13/20.
  const rs: RevealView[] = []
  for (let i = 0; i < 10; i++) rs.push(round(UP, [[`r${i}`, UP, UP, 10, 10], ['T', UP, DOWN, 10, 10]], [[0, 1, true, i >= 7, 0]]))
  for (let i = 0; i < 10; i++) rs.push(round(UP, [['Q', UP, UP, 10, 10], ['S', UP, DOWN, 10, 10]], [[0, 1, true, true, 0]]))
  const { baseline, players } = playerStats(data(...rs))
  near(baseline.readerAccuracy, 13 / 20)
  const t = players.T
  assert.equal(t.fooled!.n, 10)
  assert.equal(t.fooled!.k, 7)
  near(t.faceEdge!.value, 0.7 - 7 / 20)
})

test('ratings: every call-out is a duel, points only move between reader and target, skill shows', () => {
  const rs: RevealView[] = []
  for (let i = 0; i < 30; i++) rs.push(round(UP, [['good', UP, UP, 10, 10], ['bad', UP, UP, 10, 10], ['T', UP, DOWN, 10, 10]], [[0, 2, true, true, 0], [1, 2, false, false, 0]]))
  const d = data(...rs)
  const r = ratings(d.challenges)
  const total = Object.values(r).reduce((s, x) => s + (x.reader - 1200) + (x.face - 1200), 0)
  near(total, 0, 1e-6)
  assert.ok(r.good.reader > 1300)
  assert.ok(r.bad.reader < 1100)
  assert.equal(r.good.readerN, 30)
  assert.equal(r.T.faceN, 60)
  // order matters for Elo, so the same rows always give the same answer
  assert.deepEqual(ratings([...d.challenges].reverse()), r)
})

test('market numbers: honesty, bluff gap, and whether the bar (calls) or the money picked the winner', () => {
  const d = data(
    // calls say UP 30-0, the real money is DOWN 20-10, DOWN wins: the money side was right, the call side wrong
    round(DOWN, [['A', UP, DOWN, 20, 30], ['B', UP, UP, 10, 0]]),
    // calls and money agree on UP, UP wins
    round(UP, [['A', UP, UP, 20, 30], ['B', DOWN, DOWN, 10, 0]]),
  )
  const m = marketStats(d)[0]
  assert.equal(m.market, 0)
  assert.equal(m.rounds, 2)
  near(m.honest.p!, 3 / 4)
  near(m.bluffGap, (Math.abs(1 - 1 / 3) + 0) / 2) // UP share on the bar minus UP share of the real money
  assert.deepEqual([m.callSideRight.k, m.callSideRight.n], [1, 2])
  assert.deepEqual([m.moneySideRight.k, m.moneySideRight.n], [2, 2])
  assert.equal(m.byHour.length, 24)
})

test('leaderboards rank by the low end of the interval, so a lucky short run cannot top a long good one', () => {
  const rs: RevealView[] = []
  // "steady": 40 reads, 36 right (90%). "lucky": 10 reads, all right (100%, but only 10). Honest share stays 50%.
  for (let i = 0; i < 40; i++) rs.push(round(UP, [['steady', UP, UP, 10, 10], ['x', UP, DOWN, 10, 10]], [[0, 1, i % 2 === 0, i < 36, 0]]))
  for (let i = 0; i < 10; i++) rs.push(round(UP, [['lucky', UP, UP, 10, 10], ['y', UP, DOWN, 10, 10]], [[0, 1, true, true, 0]]))
  const board = leaderboards(data(...rs))
  assert.deepEqual(board.readers.map((p) => p.wallet), ['steady', 'lucky'])
  assert.ok(board.readers[0].readEdge!.lo > board.readers[1].readEdge!.lo)
  for (const list of [board.readers, board.pokerFaces, board.bluffers, board.bettors]) assert.ok(list.length <= 20)
})

test('a window keeps only rounds settled inside it', async () => {
  const { inWindow } = await import('./stats.ts')
  const d = data(round(UP, [['A', UP, UP, 10, 10]]), round(UP, [['A', UP, UP, 10, 10]]))
  const last = d.rounds[1].settledAt
  assert.equal(inWindow(d, last - 1).rounds.length, 1)
  assert.equal(inWindow(d, 0).bets.length, 2)
})

// ------------------------------------------------------------------ currencies (5 Dec: SOL tables next to USDC tables)

test('every row carries its currency; rounds saved before 5 Dec count as USDC', () => {
  const old = round(UP, [['a', UP, UP, 10, 19.4], ['b', DOWN, DOWN, 10, 0]], [[1, 0, true, false, 0]])
  const sol = round(UP, [['a', UP, UP, 0.01, 0.0194], ['b', DOWN, DOWN, 0.01, 0]], [], { slotId: 12, currency: 'SOL' } as any)
  const d = data(old, sol)
  assert.deepEqual(d.rounds.map((r) => r.currency), ['USDC', 'SOL'])
  assert.deepEqual(d.bets.map((b) => b.currency), ['USDC', 'USDC', 'SOL', 'SOL'])
  assert.deepEqual(d.challenges.map((c) => c.currency), ['USDC'])
  const s = forCurrency(d, 'SOL')
  assert.equal(s.rounds.length, 1)
  assert.equal(s.bets.length, 2)
  near(playerStats(s).players.a.pnl.total, 0.0094)
})
