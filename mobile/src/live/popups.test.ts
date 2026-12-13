import test from 'node:test'
import assert from 'node:assert/strict'
import { keyOf, nextPop } from './popups.ts'

const HOUR = 1_765_540_800 // on the hour
const view = (slotId: number, round: number, market: number, settledAt: number, wallets: string[]): any =>
  ({ slotId, round, market, settledAt, result: 1, players: wallets.map((wallet) => ({ wallet })) })
const ask = (reveals: any[], o: any = {}) => nextPop({ state: { reveals } as any, me: 'me', only: null, seen: new Set(), digestHour: -1, now: HOUR + 900, ...o })

test('a round you were in pops up', () => {
  const v = view(8, 1, 2, HOUR + 890, ['a', 'me'])
  assert.deepEqual(ask([v]), { kind: 'one', view: v })
})
test("a round you weren't in never does", () => assert.equal(ask([view(8, 1, 2, HOUR + 890, ['a', 'b'])]), null))
test('signed out: nothing pops up, not even on the hour', () => {
  const all = [0, 1, 2, 3, 4].map((m) => view(m * 4, 1, m, HOUR + 20, ['a']))
  assert.equal(ask(all, { me: null }), null)
  assert.equal(ask(all, { me: null, now: HOUR + 30 }), null)
})
test("your round is found even when someone else's closed after it", () => {
  const mine = view(8, 1, 2, HOUR + 880, ['me']), theirs = view(0, 1, 0, HOUR + 890, ['a'])
  assert.deepEqual(ask([theirs, mine]), { kind: 'one', view: mine })
})
test('the same round never pops twice', () => {
  const v = view(8, 1, 2, HOUR + 890, ['me'])
  assert.equal(ask([v], { seen: new Set([keyOf(v)]) }), null)
})
test('on the hour: the summary if you played it, nothing if you did not, once per hour', () => {
  const others = [0, 1, 2, 3].map((m) => view(m * 4, 1, m, HOUR + 20, ['a']))
  const withMe = [...others, view(16, 1, 4, HOUR + 25, ['me'])]
  assert.deepEqual(ask(withMe, { now: HOUR + 30 }), { kind: 'digest' })
  assert.equal(ask([...others, view(16, 1, 4, HOUR + 25, ['b'])], { now: HOUR + 30 }), null)
  assert.equal(ask(withMe, { now: HOUR + 30, digestHour: HOUR }), null)
})
test('a round you played last hour does not bring up this hour\'s summary', () => {
  const now = [0, 1, 2, 3, 4].map((m) => view(m * 4, 2, m, HOUR + 20, ['a']))
  assert.equal(ask([...now, view(8, 1, 2, HOUR - 100, ['me'])], { now: HOUR + 30 }), null)
})
