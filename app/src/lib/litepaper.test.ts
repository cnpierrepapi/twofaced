// The litepaper (twofaced.fun/litepaper): plain copy that states the real rules. Numbers here must match the program
// (fee 3% of winnings, 3 call-outs, 32 seats, 20 SOL tables) and the keeper (line = median of the last 6).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LITEPAPER } from './litepaper.ts'
import { landingPage } from './roadmap.ts'

const all = LITEPAPER.sections.map((s) => [s.title, ...s.body, ...(s.list ?? [])].join(' ')).join(' ')

test('it covers the game, call-outs, the markets, how it is built, money, records and what is next', () => {
  const titles = LITEPAPER.sections.map((s) => s.title.toLowerCase())
  for (const want of ['round', 'call-outs', 'coingecko', 'built', 'money', 'record', 'next']) assert.ok(titles.some((t) => t.includes(want)), want)
})

test('the rules it states are the rules the program runs', () => {
  assert.match(all, /3% of what winners win/)
  assert.match(all, /three call-outs/)
  assert.match(all, /median of that market's last six/)
  assert.match(all, /0\.003 SOL/)
  assert.match(all, /MagicBlock/)
  assert.match(all, /sha256/)
  assert.match(all, /20 SOL tables/)
})

test('the call-out example adds up: shares by bet size, capped at each claimant\'s own profit', () => {
  // B made 0.40; A bet 0.30 (made 0.25), C bet 0.10 (made 0.09): shares 0.30 and 0.10, capped to 0.25 and 0.09, B keeps 0.06
  // in thousandths of a SOL: B's 400 split 300:100 by bet size, capped at 250 and 90
  const share = (bet: number) => (400 * bet) / (300 + 100)
  assert.deepEqual([Math.min(share(300), 250), Math.min(share(100), 90)], [250, 90])
  assert.equal(250 + 90 + 60, 400)
  assert.match(all, /A gets 0\.25, C gets 0\.09, and B keeps 0\.06/)
})

test('plain copy: no em dashes; links to the roadmap; /litepaper opens it', () => {
  assert.doesNotMatch(`${LITEPAPER.title} ${LITEPAPER.lede.join(' ')} ${all}`, /—/)
  assert.ok(LITEPAPER.sections.some((s) => s.link?.href === '/roadmap'))
  assert.equal(landingPage('/litepaper'), 'litepaper')
})
