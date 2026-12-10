// The web reads the keeper's live CoinGecko numbers (GET /markets) and passes proof files through (GET /proof/...).
// Only well-formed numbers and names get into the page; a bad answer from the keeper drops that part, not the page.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PoolNames, parseKeeperMarkets, proofPath } from './keeperfeed.ts'

const HK = 'HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF'
const GT = 'GTHKH8s82ZR8GTSFZ1dUu6wfdxhy59wpMShxzG5zjiPm'
// what the live keeper answered on 7 Dec (trimmed)
const LIVE = {
  at: 1796632726, network: 'devnet',
  births: { at: 1796632663, last15m: 274, last1h: 1153, rounds: [{ market: 0, lockTs: 1796630400, end: 1796634000, soFar: 738 }, { market: 3, lockTs: 1796632200, end: 1796633100, soFar: 128 }] },
  crown: { at: 1796632663, top: [{ id: `solana_${HK}`, address: HK, name: 'WETH / SOL' }, { id: `solana_${GT}`, address: GT, name: 'ZEC / USDC' }] },
  race: { at: 1796632663, a: 1705607760, b: 2516077298 },
  proof: { snapshots: '...', memo: '...' },
}

test('the live answer comes through as the page needs it', () => {
  const names = new PoolNames()
  const m = parseKeeperMarkets(LIVE, names)!
  assert.equal(m.at, 1796632726)
  assert.deepEqual(m.births, { last15m: 274, last1h: 1153, rounds: LIVE.births.rounds })
  assert.deepEqual(m.crown, { top: [{ address: HK, name: 'WETH / SOL' }, { address: GT, name: 'ZEC / USDC' }], champions: [] })
  // each open Crown round's champion comes through (his model 8 Dec), junk dropped, its name remembered
  const withChamp = parseKeeperMarkets({ ...LIVE, crown: { ...LIVE.crown, champions: [{ lockTs: 900, address: GT, name: 'ZEC / USDC' }, { lockTs: 'x', address: '<script>' }] } }, new PoolNames())!
  assert.deepEqual(withChamp.crown?.champions, [{ lockTs: 900, address: GT, name: 'ZEC / USDC' }])
  assert.equal(withChamp.names[GT], 'ZEC / USDC')
  assert.deepEqual(m.race, { a: 1705607760, b: 2516077298 })
  assert.deepEqual(m.names, { [HK]: 'WETH / SOL', [GT]: 'ZEC / USDC' })
})

test('pool names are remembered after a pool leaves the top 3 (a Crown round names its pool at the reveal)', () => {
  const names = new PoolNames()
  parseKeeperMarkets(LIVE, names)
  const later = parseKeeperMarkets({ ...LIVE, crown: { top: [{ address: GT, name: 'ZEC / USDC' }] } }, names)!
  assert.equal(later.names[HK], 'WETH / SOL')
})

test('the name memory has a limit and forgets the oldest first', () => {
  const names = new PoolNames(2)
  names.add('A'.repeat(43), 'a'); names.add('B'.repeat(43), 'b'); names.add('A'.repeat(43), 'a'); names.add('C'.repeat(43), 'c')
  assert.deepEqual(Object.keys(names.all()).sort(), ['A'.repeat(43), 'C'.repeat(43)])
})

test('bad parts are dropped, good parts kept', () => {
  const names = new PoolNames()
  assert.equal(parseKeeperMarkets(null, names), null)
  assert.equal(parseKeeperMarkets('nope', names), null)
  const m = parseKeeperMarkets({ ...LIVE, births: { last15m: 'x' }, race: { a: -1, b: 2 } }, names)!
  assert.equal(m.births, null)
  assert.equal(m.race, null)
  assert.ok(m.crown)
  const odd = parseKeeperMarkets({ ...LIVE, crown: { top: [{ address: '<script>', name: 'x' }, { address: HK, name: 'y'.repeat(500) }] } }, new PoolNames())!
  assert.deepEqual(odd.crown!.top.map((t) => t.address), [HK], 'not a Solana address: dropped')
  assert.equal(odd.crown!.top[0].name.length, 60, 'long names cut')
  const noRounds = parseKeeperMarkets({ ...LIVE, births: { ...LIVE.births, rounds: [{ market: 'x' }, { market: 0, lockTs: 1, end: 2, soFar: 3 }] } }, names)!
  assert.deepEqual(noRounds.births!.rounds, [{ market: 0, lockTs: 1, end: 2, soFar: 3 }])
})

test('SKR price (his SKR tables, 10 Dec): passed through when well formed, a falling price keeps its minus sign', () => {
  const m = parseKeeperMarkets({ ...LIVE, prices: { SKR: { usd: 0.00829412, change24h: -3.2, at: 1796632700 } } }, new PoolNames())!
  assert.deepEqual(m.prices, { SKR: { usd: 0.00829412, change24h: -3.2, at: 1796632700 } })
  assert.deepEqual(parseKeeperMarkets({ ...LIVE, prices: { SKR: { usd: 0.008, change24h: null, at: 1 } } }, new PoolNames())!.prices, { SKR: { usd: 0.008, change24h: null, at: 1 } })
  // no prices, or a broken one: none (never a made-up number); unknown tokens are ignored
  assert.deepEqual(parseKeeperMarkets(LIVE, new PoolNames())!.prices, {})
  for (const bad of [{ SKR: { usd: 0 } }, { SKR: { usd: -1, at: 1 } }, { SKR: { usd: '0.008', at: 1 } }, { SKR: 'x' }, 'x', { DOGE: { usd: 1, at: 1 } }]) {
    assert.deepEqual(parseKeeperMarkets({ ...LIVE, prices: bad }, new PoolNames())!.prices, {}, JSON.stringify(bad))
  }
})

test('proof paths: only /proof/<market or batch>/<64 hex>.json.gz', () => {
  const h = 'ab'.repeat(32)
  for (const k of ['births_1h', 'club_100', 'crown', 'births_15m', 'race', 'batch']) assert.equal(proofPath(`/proof/${k}/${h}.json.gz`), `/proof/${k}/${h}.json.gz`)
  for (const bad of [`/proof/other/${h}.json.gz`, `/proof/crown/${h.slice(2)}.json.gz`, `/proof/crown/${h}.json`, `/proof/../${h}.json.gz`,
    `/proof/crown/${h}.json.gz/..`, `/proof/crown/${'AB'.repeat(32)}.json.gz`, '/proof/', '/markets']) assert.equal(proofPath(bad), null, bad)
})
