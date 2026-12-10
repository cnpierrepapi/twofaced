// CoinGecko attribution (Long Tail rules + brand.coingecko.com/resources/attribution-guide, read 10 Dec): one of their
// approved lines, linked to CoinGecko, next to the data. Our markets mix CoinGecko and on-chain (GeckoTerminal) data, all
// fetched through the CoinGecko API, so the line that covers both is "Powered by CoinGecko API" -> coingecko.com/en/api/.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CG_ATTRIBUTION } from './attribution.ts'

test('the approved wording, split so only "CoinGecko API" is the link', () => {
  assert.equal(CG_ATTRIBUTION.lead, 'Powered by ')
  assert.equal(CG_ATTRIBUTION.link, 'CoinGecko API')
  assert.equal(CG_ATTRIBUTION.lead + CG_ATTRIBUTION.link, 'Powered by CoinGecko API')
})

test('links to the CoinGecko API page with their optional referral tag, nothing else', () => {
  const u = new URL(CG_ATTRIBUTION.url)
  assert.equal(u.origin + u.pathname, 'https://www.coingecko.com/en/api/')
  assert.equal(u.searchParams.get('utm_source'), 'twofaced')
  assert.equal(u.searchParams.get('utm_medium'), 'referral')
  assert.equal([...u.searchParams.keys()].length, 2)
})

test('never implies a partnership', () => {
  assert.doesNotMatch(CG_ATTRIBUTION.lead + CG_ATTRIBUTION.link, /partner|endorsed|official/i)
})
