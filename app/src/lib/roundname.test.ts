// His feedback 8 Dec: "table N · round R" was plumbing. A round is named by when it closes (= when its result shows).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lockOf, roundName } from './roundname.ts'

const at = (hhmmss: string) => Date.parse(`2026-12-08T${hhmmss}Z`) / 1000

test('a saved round gets back its close time from when it settled (his model 8 Dec: settles 2 s after close)', () => {
  assert.equal(lockOf(2, at('09:05:03')), at('09:05:00'), 'Crown')
  assert.equal(lockOf(4, at('09:30:04')), at('09:30:00'), 'Race')
  assert.equal(lockOf(1, at('10:00:05')), at('10:00:00'), '$100 club')
  assert.equal(lockOf(0, at('10:00:03')), at('10:00:00'), 'Births 1h')
  assert.equal(lockOf(3, at('09:45:02')), at('09:45:00'), 'Births 15m')
  assert.equal(lockOf(2, at('09:09:59')), at('09:05:00'), 'a settle that ran late still names the right round')
})

test('the name is the betting-close time, hh:mm', () => {
  assert.equal(roundName(at('08:30:00'), 'UTC'), '08:30 round')
  assert.equal(roundName(at('23:05:00'), 'UTC'), '23:05 round')
  assert.equal(roundName(at('08:30:00'), 'Europe/Malta'), '09:30 round')
})
