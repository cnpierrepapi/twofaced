import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ADDS_PAUSED_NOTE, addsPaused } from './addpause.ts'

test('adds are open on both networks again (mainnet reopened 10 Dec evening)', () => {
  assert.equal(addsPaused('mainnet'), false)
  assert.equal(addsPaused('devnet'), false)
})

test('the pause note says why in plain words, with no em dashes', () => {
  assert.match(ADDS_PAUSED_NOTE, /paused/)
  assert.match(ADDS_PAUSED_NOTE, /MagicBlock/)
  assert.doesNotMatch(ADDS_PAUSED_NOTE, /—/)
})

test('the back-on-mainnet notice shows on mainnet only; the devnet pause notice is off', async () => {
  const { showBackNotice, showPauseNotice, BACK_NOTICE, PAUSE_NOTICE } = await import('./addpause.ts')
  assert.equal(showBackNotice('mainnet'), true)
  assert.equal(showBackNotice('devnet'), false)
  assert.equal(showBackNotice(undefined), false)
  assert.doesNotMatch(`${BACK_NOTICE.lead} ${BACK_NOTICE.body}`, /—/)
  assert.match(BACK_NOTICE.why, /#back-on-mainnet$/)
  assert.equal(showPauseNotice('devnet'), false)
  assert.equal(showPauseNotice('mainnet'), false)
  assert.equal(showPauseNotice(undefined), false)
  assert.doesNotMatch(`${PAUSE_NOTICE.lead} ${PAUSE_NOTICE.body}`, /—/)
  assert.match(PAUSE_NOTICE.faucet, /^https:\/\/faucet\.solana\.com$/)
})
