import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ADDS_PAUSED_NOTE, addsPaused } from './addpause.ts'

test('adds are paused on mainnet only', () => {
  assert.equal(addsPaused('mainnet'), true)
  assert.equal(addsPaused('devnet'), false)
})

test('the pause note says why in plain words, with no em dashes', () => {
  assert.match(ADDS_PAUSED_NOTE, /paused/)
  assert.match(ADDS_PAUSED_NOTE, /MagicBlock/)
  assert.doesNotMatch(ADDS_PAUSED_NOTE, /—/)
})
