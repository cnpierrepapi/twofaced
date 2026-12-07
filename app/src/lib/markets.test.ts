// The five CoinGecko markets as the app shows them (7 Dec, PLAN 14d): same ids, keys, sides and clocks as the keeper
// (checked against keeper/src/cg/markets.ts), and the plain sentences for the line, the result, a refund and a
// round that's running. Pure: no Solana imports.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MARKETS, MARKET_ORDER, VOID, CROWN_TOP, emptyFacts, leanOf, lineLabel, openNote, pctChange, proofHref, settledText, sideWord, voidText,
  type Facts, type MarketsLive,
} from './markets.ts'
// the keeper lives outside the web app's folder (Railway builds app/ on its own), so its code loads only when tests run
const { CG_MARKETS, CROWN_TOP_N } = await import(new URL('../../../keeper/src/cg/markets.ts', import.meta.url).href)

const HK = 'HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF'
const GT = 'GTHKH8s82ZR8GTSFZ1dUu6wfdxhy59wpMShxzG5zjiPm'
const F5 = 'F5Y3cT58Mn7DBcoyrejuBRKmyRMH5VRKMWCiMm18aiNJ'
const QQ = 'QQQQ8s82ZR8GTSFZ1dUu6wfdxhy59wpMShxzG5zjiPm'
const names = { [HK]: 'WETH / SOL', [GT]: 'ZEC / USDC' }
const facts = (f: Partial<Facts>): Facts => ({ ...emptyFacts(), ...f })

test('same five markets as the keeper: ids, keys, sides and clocks', () => {
  assert.equal(MARKETS.length, CG_MARKETS.length)
  for (const k of CG_MARKETS) {
    const m = MARKETS[k.id]
    assert.equal(m.id, k.id)
    assert.equal(m.key, k.key)
    assert.equal(m.kind, k.kind)
    assert.deepEqual([...m.sides], k.sides)
    assert.deepEqual([m.betting, m.run, m.delay], [k.betting, k.run, k.delay])
  }
  assert.equal(CROWN_TOP, CROWN_TOP_N)
  assert.deepEqual([...MARKET_ORDER].sort(), [0, 1, 2, 3, 4], 'every market shown once')
  for (const m of MARKETS) assert.ok(!/—/.test(m.name + m.question), 'no em dashes in copy')
})

test('side words per market (1 and 2 as on chain)', () => {
  assert.deepEqual([sideWord(0, 1), sideWord(0, 2)], ['OVER', 'UNDER'])
  assert.deepEqual([sideWord(2, 1), sideWord(2, 2)], ['HOLDS', 'FALLS'])
  assert.deepEqual([sideWord(4, 1), sideWord(4, 2)], ['SOLANA MEME', 'AI AGENTS'])
  assert.equal(sideWord(9, 1), '?')
  assert.equal(sideWord(0, 3), '?')
})

test('a line reads as half a pool, so a round can never tie', () => {
  assert.equal(lineLabel(2346), '2,346.5')
  assert.equal(lineLabel(107), '107.5')
  assert.equal(lineLabel(0), '0.5')
})

test('what settled it, in one sentence per market', () => {
  assert.equal(settledText(0, facts({ line: 2346, closeA: 2512 }), names), '2,512 new pools. The line was 2,346.5.')
  assert.equal(settledText(3, facts({ line: 626, closeA: 600 }), names), '600 new pools. The line was 626.5.')
  assert.equal(settledText(1, facts({ line: 107, closeA: 112 }), names), '112 new pools traded $100+. The line was 107.5.')
  assert.equal(settledText(2, facts({ subject: HK, closeTop: [GT, HK, F5] }), names), 'WETH / SOL was #2 at the close.')
  assert.equal(settledText(2, facts({ subject: HK, closeTop: [GT, F5, QQ] }), names), 'WETH / SOL fell out of the top 3.')
  assert.equal(settledText(2, facts({ subject: F5, closeTop: [F5] }), {}), 'F5Y3…aiNJ was #1 at the close.')
  assert.equal(settledText(4, facts({ lockA: 1_000_000, closeA: 1_012_400, lockB: 2_000_000, closeB: 2_017_400 }), names), 'Solana Meme +1.24%, AI Agents +0.87%.')
  assert.equal(settledText(4, facts({ lockA: 1_000_000, closeA: 990_000, lockB: 2_000_000, closeB: 2_000_000 }), names), 'Solana Meme -1.00%, AI Agents 0.00%.')
  assert.equal(settledText(2, facts({}), names), '', 'nothing reported, nothing said')
})

test('percent change, exact enough for the race', () => {
  assert.equal(pctChange(1_705_607_760, 1_705_607_760), 0)
  assert.ok(Math.abs(pctChange(100, 101)! - 1) < 1e-12)
  assert.equal(pctChange(0, 5), null)
})

test('why a round was refunded', () => {
  assert.equal(voidText(facts({ voidReason: VOID.NO_WINNER }), 0), 'No bets.')
  assert.equal(voidText(facts({ voidReason: VOID.NO_WINNER }), 1), 'Only one player. Stake returned.')
  assert.equal(voidText(facts({ voidReason: VOID.NO_WINNER }), 5), 'Nobody backed the winning side. Everyone got their stake back.')
  assert.equal(voidText(facts({ voidReason: VOID.LATE_LOCK }), 5), "The round didn't lock on time. Everyone got their stake back.")
  assert.equal(voidText(facts({ voidReason: VOID.LATE_SETTLE }), 5), 'The result came in late. Everyone got their stake back.')
  assert.equal(voidText(facts({ voidReason: VOID.TIE }), 5), 'Dead heat. Everyone got their stake back.')
  assert.equal(voidText(facts({ voidReason: VOID.BAD_DATA }), 5), "CoinGecko's numbers didn't check out. Everyone got their stake back.")
})

const live: MarketsLive = {
  at: 1000,
  births: { last15m: 274, last1h: 1153, rounds: [{ market: 0, lockTs: 500, end: 4100, soFar: 1200 }, { market: 3, lockTs: 800, end: 1700, soFar: 700 }] },
  crown: { top: [{ address: GT, name: 'ZEC / USDC' }, { address: HK, name: 'WETH / SOL' }, { address: F5, name: 'QRL / SOL' }] },
  race: { a: 1_005_000, b: 1_998_000 },
  names,
}

test('who is ahead while a round runs', () => {
  const r = (market: number, f: Partial<Facts>, lockTs = 500) => ({ market, lockTs, facts: facts(f) })
  assert.deepEqual(leanOf(r(0, { line: 2346 }), live), { side: 2, text: '1,200 so far. 1,147 more and OVER wins.' })
  assert.deepEqual(leanOf(r(3, { line: 626 }, 800), live), { side: 1, text: '700 so far. Already over the line.' })
  assert.equal(leanOf(r(0, { line: 2346 }, 999), live), null, 'no count for that round yet')
  assert.deepEqual(leanOf(r(1, { line: 107 }), live), { side: 0, text: 'Counted 1 minute after the hour.' })
  assert.deepEqual(leanOf(r(2, { subject: HK }), live), { side: 1, text: 'WETH / SOL is #2 right now.' })
  assert.deepEqual(leanOf(r(2, { subject: QQ }), live), { side: 2, text: 'QQQQ…jiPm is out of the top 3 right now.' })
  assert.deepEqual(leanOf(r(4, { lockA: 1_000_000, lockB: 2_000_000 }), live), { side: 1, text: 'Solana Meme +0.50%, AI Agents -0.10%.' })
  assert.equal(leanOf(r(4, { lockA: 1_000_000, lockB: 2_000_000 }), null), null)
  assert.equal(leanOf(r(4, { lockA: 1_000_000, lockB: 2_000_000 }), { ...live, race: null }), null)
})

test('a note on the betting card, from the live numbers', () => {
  assert.equal(openNote(0, live), '1,153 new pools in the last hour.')
  assert.equal(openNote(3, live), '274 new pools in the last 15 minutes.')
  assert.equal(openNote(2, live), '#1 right now: ZEC / USDC')
  assert.equal(openNote(1, live), null)
  assert.equal(openNote(4, live), null)
  assert.equal(openNote(0, null), null)
})

test('proof links go to the saved CoinGecko snapshot, by market and fingerprint', () => {
  const h = 'ab'.repeat(32)
  assert.equal(proofHref(2, h), `/proof/crown/${h}.json.gz`)
  assert.equal(proofHref(1, h), `/proof/club_100/${h}.json.gz`)
  assert.equal(proofHref(0, null), null)
  assert.equal(proofHref(0, 'nothex'), null)
})
