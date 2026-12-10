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

test('the devnet notice shows only on devnet while mainnet is paused', async () => {
  const { showPauseNotice, PAUSE_NOTICE } = await import('./addpause.ts')
  assert.equal(showPauseNotice('devnet'), true)
  assert.equal(showPauseNotice('mainnet'), false)
  assert.equal(showPauseNotice(undefined), false)
  assert.doesNotMatch(`${PAUSE_NOTICE.lead} ${PAUSE_NOTICE.body}`, /—/)
  assert.match(PAUSE_NOTICE.faucet, /^https:\/\/faucet\.solana\.com$/)
})
