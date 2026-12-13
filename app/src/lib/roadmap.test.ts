// The /roadmap page (his order 7 Dec: every item he puts on the roadmap gets listed there, linked from the homepage).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ROADMAP, landingPage } from './roadmap.ts'

test('every item he put on the roadmap is listed', () => {
  const titles = ROADMAP.map((i) => i.title.toLowerCase()).join(' | ')
  for (const want of ['usdc tables', 'upgrade', 'perps', 'opinion markets']) assert.match(titles, new RegExp(want), want)
  // his call 7 Dec evening: the launchpad came off the roadmap, opinion markets took its place
  assert.doesNotMatch(titles, /launchpad/)
})

test('the upgrade-authority move is dated Q1 2027 and tied to the post-quantum era (his words)', () => {
  const up = ROADMAP.find((i) => /upgrade/i.test(i.title))!
  assert.match(up.body, /Q1 2027/)
  assert.match(up.body, /post-quantum/i)
})

test('the move off the deploy key is shown as done (13 Dec); only the post-quantum step is left', () => {
  const up = ROADMAP.find((i) => /upgrade/i.test(i.title))!
  assert.doesNotMatch(up.title, /off the deploy key/i)
  assert.doesNotMatch(up.body, /right now the key that deployed/i)
  assert.match(up.body, /13 December/)
})

test('mainnet copy counts the SKR tables too (live since 10 Dec)', () => {
  const usdc = ROADMAP.find((i) => /usdc/i.test(i.title))!
  assert.match(usdc.body, /20 SOL/)
  assert.match(usdc.body, /20 SKR/)
  assert.doesNotMatch(usdc.body, /opens on/i)
  const any = ROADMAP.find((i) => /any chain/i.test(i.title))!
  assert.match(any.body, /SOL or SKR/)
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

test('the crowd gets personas with opinion markets, funded, source not named (his call 8 Dec)', () => {
  const p = ROADMAP.find((i) => /crowd gets faces/i.test(i.title))!
  assert.ok(p, 'crowd personas item listed')
  assert.equal(p.when, 'later')
  assert.match(p.body, /opinion markets/i)
  assert.match(p.body, /persona/)
  assert.match(p.body, /fund/)
  assert.match(p.body, /really on/)
  // his call: say they are funded, never where the money comes from
  assert.doesNotMatch(p.body, /marketing|budget|3%|fee/i)
  assert.ok(ROADMAP.indexOf(p) > ROADMAP.findIndex((i) => /opinion markets/i.test(i.title)), 'comes after opinion markets')
})

test('more CoinGecko markets and more data sources are on the roadmap (his call 8 Dec)', () => {
  const m = ROADMAP.find((i) => /more markets/i.test(i.title))!
  assert.ok(m, 'more markets item listed')
  assert.match(m.body, /CoinGecko/)
  assert.match(m.body, /other data sources/)
})

test('the call-out cap removal is off the roadmap: it shipped on both networks (his call 10 Dec)', () => {
  assert.equal(ROADMAP.find((i) => /whole profit/i.test(i.title)), undefined)
})

test('play from any chain: Aurora Intents brings money in and takes winnings home (his ask 9 Dec)', () => {
  const a = ROADMAP.find((i) => /any chain/i.test(i.title))!
  assert.ok(a, 'any-chain item listed')
  assert.equal(a.when, 'next')
  assert.match(a.body, /Aurora Intents/)
  assert.match(a.body, /SOL/)
  assert.match(a.body, /deposit address/)
  assert.match(a.body, /Taking out/, 'says the way back too')
  // realistic place: after the three items already in the works, before everything marked later
  const idx = ROADMAP.indexOf(a)
  assert.equal(idx, ROADMAP.findLastIndex((i) => i.when === 'next'), 'last of the next items')
  // no claim we haven't tested: signing in with a non-Solana wallet is still an open question
  assert.doesNotMatch(a.body, /no (Solana )?wallet|without a (Solana )?wallet|MetaMask/i)
})
