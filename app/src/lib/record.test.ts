import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recordOf } from './record.ts'

const prof = (o: Partial<{ rounds: number; trueCalls: number; bluffs: number; bluffsWon: number; reads: number; rightReads: number; netPnl: number }>) =>
  ({ rounds: 0, trueCalls: 0, bluffs: 0, bluffsWon: 0, reads: 0, rightReads: 0, netPnl: 0, ...o })

test('honest record and read record in plain words', () => {
  const r = recordOf(prof({ rounds: 9, trueCalls: 7, bluffs: 2, reads: 5, rightReads: 3 }))
  assert.equal(r.honest, 'honest 7 of 9')
  assert.equal(r.reads, 'reads 3/5')
  assert.equal(r.newFace, false)
})

test('no rounds yet = new face, no fake numbers', () => {
  const r = recordOf(prof({}))
  assert.equal(r.newFace, true)
  assert.equal(r.honest, 'new face')
  assert.equal(r.reads, null)
})

test('missing profile (never played) = new face too', () => {
  assert.equal(recordOf(null).newFace, true)
})

test('rounds but no reads yet: reads hidden', () => {
  assert.equal(recordOf(prof({ rounds: 2, trueCalls: 1, bluffs: 1 })).reads, null)
})

test('honest share as a 0-1 number for the meter', () => {
  assert.equal(recordOf(prof({ rounds: 4, trueCalls: 3, bluffs: 1 })).honestShare, 0.75)
  assert.equal(recordOf(null).honestShare, null)
})
