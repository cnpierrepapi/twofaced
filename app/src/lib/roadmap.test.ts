// The /roadmap page (his order 7 Dec: every item he puts on the roadmap gets listed there, linked from the homepage).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ROADMAP, landingPage } from './roadmap.ts'

test('every item he put on the roadmap is listed', () => {
  const titles = ROADMAP.map((i) => i.title.toLowerCase()).join(' | ')
  for (const want of ['usdc tables', 'upgrade', 'perps', 'launchpad']) assert.match(titles, new RegExp(want), want)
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
