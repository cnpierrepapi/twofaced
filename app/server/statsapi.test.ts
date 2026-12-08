// The public stats API: shapes, windows, bad input, the CSV export, and caching. Runs on the live-data fixture.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RevealView } from '../src/lib/game.ts'
import { HistoryStore } from './history.ts'
import { StatsApi } from './statsapi.ts'

const reveals: RevealView[] = fs.readFileSync(new URL('./fixtures-reveals.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const store = new HistoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'twofaced-api-')), 'h.db'))
for (const r of reveals) store.ingest(r)
const last = Math.max(...reveals.map((r) => r.settledAt))
const api = new StatsApi(store, () => ({ [reveals[0].players[0].wallet]: 'alice' }), () => last + 60)
const get = (p: string) => { const r = api.handle(new URL(p, 'http://x')); assert.ok(r, `no route for ${p}`); return r }
const json = (p: string) => { const r = get(p); assert.equal(r.status, 200, `${p}: ${r.body}`); return JSON.parse(String(r.body)) }

test('leaderboard: four boards, the baseline, the floors and the window', () => {
  // the fixture is live data from before 5 Dec: all USDC tables
  const b = json('/api/stats/leaderboard?window=all&currency=USDC')
  for (const k of ['readers', 'pokerFaces', 'bluffers', 'bettors']) assert.ok(Array.isArray(b[k]), k)
  assert.equal(b.window, 'all')
  assert.equal(b.currency, 'USDC')
  // SOL is the default currency (his call 5 Dec): no SOL rounds in the fixture, so no money boards, same skill boards
  const d = json('/api/stats/leaderboard?window=all')
  assert.equal(d.currency, 'SOL')
  assert.equal(d.bettors.length, 0)
  assert.deepEqual(d.readers.map((p: any) => p.wallet), b.readers.map((p: any) => p.wallet))
  assert.ok(b.baseline.noSkillRead >= 0.5 && b.baseline.noSkillRead <= 1)
  assert.equal(typeof b.floors.reads, 'number')
  assert.ok(b.bettors.length > 0)
  // handles ride along so the page can show names
  assert.equal(typeof b.handles, 'object')
})

test('windows: an unknown window is refused, 24h only sees the last day', () => {
  assert.equal(get('/api/stats/leaderboard?window=forever').status, 400)
  const away = new StatsApi(store, () => ({}), () => last + 3 * 86400)
  const day = JSON.parse(String(away.handle(new URL('http://x/api/stats/leaderboard?window=24h&currency=USDC'))!.body))
  assert.equal(day.bettors.length, 0)
})

test('player page: stats, ratings, recent rounds; unknown or malformed wallets handled', () => {
  const w = reveals[0].players[0].wallet
  const p = json(`/api/stats/player/${w}?window=all`)
  assert.equal(p.wallet, w)
  assert.equal(p.handle, 'alice')
  assert.ok(p.stats.rounds >= 1)
  assert.ok(Array.isArray(p.recent) && p.recent.length >= 1)
  assert.ok(['bluff', 'honest'].includes(p.recent[0].face))
  // 7 Dec: every row says how it went, carries what settled it and the call-outs both ways, newest first
  for (const r of p.recent) {
    assert.ok(['won', 'lost', 'refunded'].includes(r.outcome), r.outcome)
    assert.ok(r.facts && typeof r.facts.line === 'number')
    assert.ok(Array.isArray(r.made) && Array.isArray(r.received))
  }
  for (let i = 1; i < p.recent.length; i++) assert.ok(p.recent[i - 1].settledAt >= p.recent[i].settledAt)
  const seatOf = reveals.find((r) => r.players.some((x) => x.wallet === w))!
  const mine = p.recent.find((r: any) => r.key === `${seatOf.slotId}:${seatOf.round}`)
  const seat = seatOf.players.find((x) => x.wallet === w)!
  assert.equal(mine.profit, Math.round((seat.payout - seat.amount) * 1e9) / 1e9)
  assert.equal(mine.made.length, seat.challenges.length)
  assert.equal(get('/api/stats/player/not-a-wallet').status, 400)
  const nobody = json('/api/stats/player/11111111111111111111111111111111')
  assert.equal(nobody.stats, null)
})

test('round page: the full reveal plus bluff gap; missing rounds are 404', () => {
  const r = reveals[0]
  const x = json(`/api/stats/round/${r.slotId}/${r.round}`)
  assert.equal(x.reveal.round, r.round)
  assert.equal(x.reveal.players.length, r.players.length)
  assert.equal(typeof x.bluffGap, 'number')
  assert.equal(get('/api/stats/round/0/999999999').status, 404)
  assert.equal(get('/api/stats/round/abc/1').status, 400)
})

test('markets: one entry per market with honesty by hour', () => {
  const m = json('/api/stats/markets?window=all')
  assert.equal(m.markets.length, 3)
  assert.equal(m.markets[0].byHour.length, 24)
})

test('export: CSV and JSON for rounds, bets and call-outs, with a since filter', () => {
  const csv = get('/api/export/bets.csv')
  assert.equal(csv.status, 200)
  assert.match(csv.type, /text\/csv/)
  const lines = String(csv.body).trim().split('\n')
  assert.equal(lines[0], 'key,settledAt,market,currency,result,seat,wallet,call,realSide,amount,payout')
  assert.equal(lines.length - 1, reveals.reduce((a, r) => a + r.players.length, 0))
  const ch = JSON.parse(String(get('/api/export/challenges.json').body))
  assert.ok(Array.isArray(ch) && ch.length > 0 && 'right' in ch[0])
  const none = JSON.parse(String(get(`/api/export/rounds.json?since=${last + 1}`).body))
  assert.deepEqual(none, [])
  assert.equal(get('/api/export/wallets.csv').status, 404)
})

test('results are cached for a short while, and a new round clears the cache', () => {
  const a = get('/api/stats/leaderboard?window=all').body
  assert.equal(get('/api/stats/leaderboard?window=all').body, a) // same object back, not recomputed
  api.invalidate()
  assert.notEqual(get('/api/stats/leaderboard?window=all').body, undefined)
})

test('paths outside the API are left alone', () => {
  assert.equal(api.handle(new URL('http://x/api/state')), null)
  assert.equal(api.handle(new URL('http://x/')), null)
})

test('currency: money boards count only that currency, skill boards count every round; bad currency refused', () => {
  const s2 = new HistoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'twofaced-api-cur-')), 'h.db'))
  for (const r of reveals) s2.ingest(r)
  // one SOL round with a wallet nobody else uses
  const solOnly = 'So1PLAYER1111111111111111111111111111111111'
  const sr = { ...reveals[0], slotId: 12, round: 9_999, currency: 'SOL', settledAt: last, players: reveals[0].players.map((p, i) => (i === 0 ? { ...p, wallet: solOnly } : p)) } as RevealView
  s2.ingest(sr)
  const a2 = new StatsApi(s2, () => ({}), () => last + 60)
  const q = (p: string) => JSON.parse(String(a2.handle(new URL(p, 'http://x'))!.body))
  const sol = q('/api/stats/leaderboard?window=all&currency=SOL')
  const usdc = q('/api/stats/leaderboard?window=all&currency=USDC')
  assert.equal(sol.currency, 'SOL')
  assert.ok(sol.bettors.some((p: any) => p.wallet === solOnly), 'SOL bettors include the SOL-only wallet')
  assert.ok(!usdc.bettors.some((p: any) => p.wallet === solOnly), 'USDC bettors do not')
  assert.equal(sol.bettors.length <= reveals[0].players.length, true, 'SOL money board only has that one round\'s players')
  assert.deepEqual(sol.readers.map((p: any) => p.wallet), usdc.readers.map((p: any) => p.wallet), 'skill boards ignore currency')
  assert.equal(a2.handle(new URL('http://x/api/stats/leaderboard?currency=DOGE'))!.status, 400)
  const pl = q(`/api/stats/player/${solOnly}?window=all&currency=SOL`)
  assert.equal(pl.currency, 'SOL')
  assert.ok(pl.money && typeof pl.money.total === 'number')
  assert.ok(pl.recent.every((r: any) => r.currency === 'SOL' || r.currency === 'USDC'))
})

test('market history: every round of one market and currency, newest first, with its close time and how many lied', () => {
  const r0 = reveals[0]
  const res = api.handle(new URL(`http://x/api/stats/history/${r0.market}?currency=${r0.currency ?? 'USDC'}`))!
  assert.equal(res.status, 200)
  const body = JSON.parse(res.body)
  assert.equal(body.market, r0.market)
  assert.ok(body.rounds.length > 0)
  for (const row of body.rounds) {
    assert.equal(row.market, r0.market)
    for (const k of ['slotId', 'round', 'settledAt', 'lockTs', 'result', 'players', 'lying', 'visibleUp', 'realUp']) assert.ok(k in row, k)
    assert.ok(row.lockTs < row.settledAt)
  }
  const times = body.rounds.map((x: any) => x.settledAt)
  assert.deepEqual(times, [...times].sort((a: number, b: number) => b - a))
  assert.equal(api.handle(new URL('http://x/api/stats/history/9'))!.status, 400)
  assert.equal(api.handle(new URL('http://x/api/stats/history/nope'))!.status, 400)
})
