import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { LiveState, PlayerView, RevealView, RoundView } from './game.ts'
import { applyPatch, diffState } from './feed.ts'
import { emptyFacts, type MarketsLive } from './markets.ts'

// ------------------------------------------------------------------ a believable state and random changes to it
let seed = 7
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]
const wallet = () => Array.from({ length: 44 }, () => pick([...'123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'])).join('')
const WALLETS = Array.from({ length: 40 }, wallet)

const player = (): PlayerView => ({ wallet: pick(WALLETS), call: pick([1, 2]), challenges: [], paid: false })
const round = (slotId: number): RoundView => ({
  slotId, market: Math.floor(slotId / 4) % 5, currency: slotId >= 20 ? 'SOL' : 'USDC', status: pick(['open', 'locked', 'settled', 'free'] as const), round: 100 + slotId,
  openTs: 1000, lockTs: 1900, closeTs: 3700, facts: { ...emptyFacts(), line: 2346 }, visibleUp: 10, visibleDown: 20,
  players: Array.from({ length: Math.floor(rand() * 30) }, player), result: 0, realUp: 0, realDown: 0, fee: 0,
})
let revealN = 0
const reveal = (): RevealView => {
  const r = round(Math.floor(rand() * 12))
  return { slotId: r.slotId, market: r.market, round: 500 + revealN++, result: pick([1, 2, 3]), facts: { ...emptyFacts(), line: 2346, closeA: 2400 },
    visibleUp: 1, visibleDown: 2, realUp: 3, realDown: 4, fee: 0.1, settledAt: 2000 + revealN,
    players: r.players.map((p) => ({ ...p, realSide: 1, amount: 5, payout: 9, profit: 4, challengeRight: [], challengeMoved: [] })) }
}
const liveNumbers = (at: number): MarketsLive => ({
  at, births: { last15m: Math.floor(rand() * 600), last1h: Math.floor(rand() * 2500), rounds: [{ market: 0, lockTs: 1900, end: 5500, soFar: Math.floor(rand() * 2500) }] },
  crown: { top: [{ address: pick(WALLETS), name: 'WETH / SOL' }] }, race: { a: 1_705_607_760, b: Math.floor(rand() * 3e9) }, names: { [WALLETS[0]]: 'WETH / SOL' },
})
const base = (): LiveState => ({
  network: 'devnet', now: 1500,
  rounds: Array.from({ length: 12 }, (_, i) => round(i)),
  markets: liveNumbers(1),
  reveals: Array.from({ length: 18 }, reveal),
  profiles: Object.fromEntries(WALLETS.map((w) => [w, { rounds: 10, trueCalls: 6, bluffs: 4, bluffsWon: 2, reads: 3, rightReads: 1, netPnl: 1.5 }])),
  handles: {},
})
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x))

function mutate(s: LiveState): LiveState {
  const n = clone(s)
  n.now += 1
  const k = rand()
  if (k < 0.3) n.rounds[Math.floor(rand() * n.rounds.length)].players.push(player())
  else if (k < 0.4) n.rounds[Math.floor(rand() * n.rounds.length)].status = pick(['open', 'locked', 'settled', 'free'] as const)
  else if (k < 0.45 && n.rounds.length > 1) n.rounds.splice(Math.floor(rand() * n.rounds.length), 1) // a slot fails to read
  else if (k < 0.5 && n.rounds.length < 12) { const have = new Set(n.rounds.map((r) => r.slotId)); const id = [...Array(12).keys()].find((i) => !have.has(i))!; n.rounds.push(round(id)); n.rounds.sort((a, b) => a.slotId - b.slotId) }
  else if (k < 0.6) { n.reveals.unshift(reveal()); n.reveals = n.reveals.slice(0, 18) }
  else if (k < 0.65) n.reveals = n.reveals.slice(1) // an old reveal drops off
  else if (k < 0.75) { const w = pick(WALLETS); const was = n.profiles[w] ?? { rounds: 0, trueCalls: 0, bluffs: 0, bluffsWon: 0, reads: 0, rightReads: 0, netPnl: 0 }; n.profiles[w] = { ...was, rounds: was.rounds + 1 } }
  else if (k < 0.78) delete n.profiles[pick(Object.keys(n.profiles))]
  else if (k < 0.82) n.handles[pick(WALLETS)] = `h${Math.floor(rand() * 1000)}`
  else if (k < 0.92) n.markets = liveNumbers(n.now) // the keeper's numbers move
  else if (k < 0.95) n.markets = null // the keeper can't be reached
  // else: nothing but the clock
  return n
}

// ------------------------------------------------------------------ tests

test('a first message (from nothing) rebuilds the whole state', () => {
  const s = base()
  assert.deepEqual(applyPatch(null, diffState(null, s)), s)
})

test('a full message replaces whatever the browser had (reconnects)', () => {
  const stale = base(), s = mutate(mutate(base()))
  assert.deepEqual(applyPatch(stale, diffState(null, s)), s)
})

test('5,000 random seconds: rebuilt state always equals the real one', () => {
  let real = base()
  let browser = applyPatch(null, diffState(null, real))
  for (let i = 0; i < 5_000; i++) {
    const next = mutate(real)
    browser = applyPatch(browser, diffState(real, next))
    real = next
    assert.deepEqual(browser, real, `diverged at step ${i}`)
  }
})

test('a quiet second sends only the clock', () => {
  const a = base(), b = { ...clone(a), now: a.now + 1 }
  const p = diffState(a, b)
  assert.deepEqual(Object.keys(p).sort(), ['now'])
})

test('one new bet sends that round only, a few % of the full state', () => {
  const a = base(), b = clone(a)
  b.now++
  b.rounds[3].players.push(player())
  const p = diffState(a, b)
  assert.equal(p.rounds?.length, 1)
  assert.equal(p.rounds?.[0].slotId, 3)
  assert.equal(p.reveals, undefined)
  assert.ok(JSON.stringify(p).length < JSON.stringify(b).length * 0.05, `${JSON.stringify(p).length} vs ${JSON.stringify(b).length}`)
})

test('a new reveal sends that reveal and the order, not the old ones again', () => {
  const a = base(), b = clone(a)
  b.reveals.unshift(reveal()); b.reveals = b.reveals.slice(0, 18)
  const p = diffState(a, b)
  assert.equal(p.reveals?.add.length, 1)
  assert.equal(p.reveals?.order.length, 18)
})

test('patches never share objects with the server state (no accidental mutation)', () => {
  const a = base(), b = mutate(a)
  const browser = applyPatch(null, diffState(null, a))
  const next = applyPatch(browser, diffState(a, b))
  next.rounds.forEach((r) => r.players.push(player()))
  assert.notDeepEqual(next, b)
  assert.deepEqual(applyPatch(applyPatch(null, diffState(null, a)), diffState(a, b)), b)
})
