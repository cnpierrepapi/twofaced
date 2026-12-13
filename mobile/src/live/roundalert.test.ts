import test from 'node:test'
import assert from 'node:assert/strict'
import { alertFor, alertPlan, safeUrl } from './roundalert.ts'

const T = 1_765_540_800
const seat = (o: any = {}) => ({ slotId: 8, round: 12, market: 2, lockTs: T, status: 'betting' as const, ...o })

test('one clear line that opens the right round, a moment after the close', () => {
  assert.deepEqual(alertFor(seat(), T - 100, 'UTC'), { id: 'round-8-12', at: T + 20, title: 'Crown 12:00 round closed', body: 'Tap to see who was lying.', url: '/r/8/12' })
  assert.equal(alertFor(seat({ market: 0 }), T - 100)!.at, T + 75)
})
test('nothing for a round that is already closed', () => {
  assert.equal(alertFor(seat({ status: 'running' }), T - 1), null)
  assert.equal(alertFor(seat(), T + 20), null)
})
test('each bet gets exactly one, and seeing the result takes it back', () => {
  const first = alertPlan({ seats: [seat()], revealed: [], set: new Set(), now: T - 100, on: true })
  assert.deepEqual([first.add.length, first.cancel], [1, []])
  assert.equal(alertPlan({ seats: [seat()], revealed: [], set: new Set(['round-8-12']), now: T - 50, on: true }).add.length, 0)
  assert.deepEqual(alertPlan({ seats: [], revealed: [{ slotId: 8, round: 12 }], set: new Set(['round-8-12']), now: T + 5, on: true }), { add: [], cancel: ['round-8-12'] })
})
test('switched off: nothing new, and the ones already set are taken back', () => {
  assert.deepEqual(alertPlan({ seats: [seat()], revealed: [], set: new Set(['round-9-1']), now: T - 100, on: false }), { add: [], cancel: ['round-9-1'] })
})
test('a notification can only open a round page', () => {
  assert.equal(safeUrl('/r/8/12'), '/r/8/12')
  for (const u of ['https://evil.com', '/lab', '/r/8/12/../../p/x', null, 5, '/r/8/12?x=1']) assert.equal(safeUrl(u), null)
})
