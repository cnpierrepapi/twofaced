import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ConnLimiter, RateLimiter, clientIp } from './limits.ts'

test('live-feed connections are capped per visitor and in total', () => {
  const l = new ConnLimiter(3, 5)
  assert.ok(l.acquire('a')); assert.ok(l.acquire('a')); assert.ok(l.acquire('a'))
  assert.equal(l.acquire('a'), false, '4th from the same visitor refused')
  assert.ok(l.acquire('b')); assert.ok(l.acquire('c'))
  assert.equal(l.acquire('d'), false, 'total cap reached')
  l.release('a')
  assert.ok(l.acquire('d'), 'a closed tab frees a seat')
  assert.equal(l.count('a'), 2)
})

test('releasing more than acquired never goes negative', () => {
  const l = new ConnLimiter(2, 10)
  l.release('x'); l.release('x')
  assert.equal(l.count('x'), 0)
  assert.ok(l.acquire('x')); assert.ok(l.acquire('x')); assert.equal(l.acquire('x'), false)
})

test('handle claims are rate limited per visitor, and the window resets', () => {
  const r = new RateLimiter(5, 60_000)
  for (let i = 0; i < 5; i++) assert.ok(r.allow('a', 1_000))
  assert.equal(r.allow('a', 1_000), false)
  assert.ok(r.allow('b', 1_000), 'other visitors unaffected')
  assert.ok(r.allow('a', 61_001), 'next window')
})

test('rate limiter forgets old visitors (memory stays small)', () => {
  const r = new RateLimiter(1, 1_000)
  for (let i = 0; i < 10_000; i++) r.allow(`ip${i}`, 0)
  r.allow('new', 5_000)
  assert.ok(r.size() <= 1, `kept ${r.size()}`)
})

test('client IP comes from the first x-forwarded-for entry (Railway proxy), else the socket', () => {
  assert.equal(clientIp({ 'x-forwarded-for': '1.2.3.4, 10.0.0.1' }, '10.0.0.9'), '1.2.3.4')
  assert.equal(clientIp({}, '10.0.0.9'), '10.0.0.9')
  assert.equal(clientIp({ 'x-forwarded-for': ['5.6.7.8'] }, undefined), '5.6.7.8')
  assert.equal(clientIp({}, undefined), 'unknown')
})
