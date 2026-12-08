// His feedback 8 Dec: "table N · round R" was plumbing. A round is named by when its betting closes: "the 08:30 round".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lockOf, roundName } from './roundname.ts'

const at = (hhmmss: string) => Date.parse(`2026-12-08T${hhmmss}Z`) / 1000

test('a saved round gets back its betting-close time from when it settled (real mainnet settle times, 8 Dec)', () => {
  assert.equal(lockOf(2, at('09:05:03')), at('09:00:00'), 'Crown: 5 min run, no delay')
  assert.equal(lockOf(4, at('08:00:04')), at('07:30:00'), 'Race: 30 min run')
  assert.equal(lockOf(1, at('09:01:04')), at('08:00:00'), '$100 club: 1 h run, 60 s delay')
  assert.equal(lockOf(0, at('09:05:21')), at('08:00:00'), 'Births 1h: 1 h run, 5 min delay')
  assert.equal(lockOf(3, at('09:05:08')), at('08:45:00'), 'Births 15m: 15 min run, 5 min delay')
  assert.equal(lockOf(2, at('09:09:59')), at('09:00:00'), 'a settle that ran late still names the right round')
})

test('the name is the betting-close time, hh:mm', () => {
  assert.equal(roundName(at('08:30:00'), 'UTC'), '08:30 round')
  assert.equal(roundName(at('23:05:00'), 'UTC'), '23:05 round')
  assert.equal(roundName(at('08:30:00'), 'Europe/Malta'), '09:30 round')
})
