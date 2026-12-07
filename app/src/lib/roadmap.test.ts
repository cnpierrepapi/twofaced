// The /roadmap page (his order 7 Dec: every item he puts on the roadmap gets listed there, linked from the homepage).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ROADMAP, landingPage } from './roadmap.ts'

test('every item he put on the roadmap is listed', () => {
  const titles = ROADMAP.map((i) => i.title.toLowerCase()).join(' | ')
  for (const want of ['usdc tables', 'upgrade', 'perps', 'opinion markets', 'whole profit']) assert.match(titles, new RegExp(want), want)
  // his call 7 Dec evening: the launchpad came off the roadmap, opinion markets took its place
  assert.doesNotMatch(titles, /launchpad/)
})

test('the upgrade-authority move is dated Q1 2027 and tied to the post-quantum era (his words)', () => {
  const up = ROADMAP.find((i) => /upgrade/i.test(i.title))!
  assert.match(up.body, /Q1 2027/)
  assert.match(up.body, /post-quantum/i)
})

test('opinion markets says why following a KOL stops paying here', () => {
  const om = ROADMAP.find((i) => /opinion markets/i.test(i.title))!
  for (const want of [/KOL/, /hidden/i, /HONEST/]) assert.match(om.body, want)
})

test('each item says what it is and when; plain copy, no em dashes', () => {
  for (const i of ROADMAP) {
    assert.ok(i.title && i.body.length > 20, i.title)
    assert.ok(i.when === 'next' || i.when === 'later', i.title)
    assert.doesNotMatch(`${i.title} ${i.body}`, /—/, `${i.title}: em dash`)
  }
  assert.ok(ROADMAP.findIndex((i) => i.when === 'later') > ROADMAP.findLastIndex((i) => i.when === 'next'), 'next items first')
})

test('/roadmap opens the roadmap page; everything else is the town', () => {
  assert.equal(landingPage('/roadmap'), 'roadmap')
  assert.equal(landingPage('/roadmap/'), 'roadmap')
  assert.equal(landingPage('/'), 'town')
  assert.equal(landingPage('/anything'), 'town')
})

test('the call-out cap removal is listed as next and says both directions (his call 7 Dec)', () => {
  const cap = ROADMAP.find((i) => /whole profit/i.test(i.title))!
  assert.equal(cap.when, 'next')
  assert.match(cap.body, /bet size/)
  assert.match(cap.body, /lost/)
  assert.match(cap.body, /misread/)
})
