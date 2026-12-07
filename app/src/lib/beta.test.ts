// His order 7 Dec evening: mainnet is shown as a "live beta" wherever the network tag is visible.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { netTag, heroTag, heroTagParts, stakeLine, X_URL } from './beta.ts'

test('mainnet reads LIVE BETA everywhere the network shows; devnet stays DEVNET', () => {
  assert.equal(netTag('mainnet'), 'LIVE BETA')
  assert.equal(netTag('devnet'), 'DEVNET')
  assert.equal(netTag(undefined), 'DEVNET')
})

test('the hero tag carries the live beta on mainnet only', () => {
  assert.equal(heroTag('mainnet'), 'The first bluffing prediction market · live beta')
  assert.equal(heroTag('devnet'), 'The first bluffing prediction market')
})

test('how-to-play step 3 only names USDC tables where they exist (not on mainnet yet)', () => {
  assert.doesNotMatch(stakeLine('mainnet'), /USDC/)
  assert.match(stakeLine('devnet'), /USDC/)
  for (const n of ['mainnet', 'devnet']) assert.doesNotMatch(stakeLine(n), /—/)
})

test('on phones the live beta stays on one line: the hero tag comes in two parts', () => {
  assert.deepEqual(heroTagParts('mainnet'), ['The first bluffing prediction market', 'live beta'])
  assert.deepEqual(heroTagParts('devnet'), ['The first bluffing prediction market', null])
})

test('the X account is @twofaced_fun', () => {
  assert.equal(X_URL, 'https://x.com/twofaced_fun')
})
