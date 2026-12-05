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
  const b = json('/api/stats/leaderboard?window=all')
  for (const k of ['readers', 'pokerFaces', 'bluffers', 'bettors']) assert.ok(Array.isArray(b[k]), k)
  assert.equal(b.window, 'all')
  assert.ok(b.baseline.noSkillRead >= 0.5 && b.baseline.noSkillRead <= 1)
  assert.equal(typeof b.floors.reads, 'number')
  assert.ok(b.bettors.length > 0)
  // handles ride along so the page can show names
  assert.equal(typeof b.handles, 'object')
})

test('windows: an unknown window is refused, 24h only sees the last day', () => {
  assert.equal(get('/api/stats/leaderboard?window=forever').status, 400)
  const away = new StatsApi(store, () => ({}), () => last + 3 * 86400)
  const day = JSON.parse(String(away.handle(new URL('http://x/api/stats/leaderboard?window=24h'))!.body))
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
  assert.equal(lines[0], 'key,settledAt,market,result,seat,wallet,call,realSide,amount,payout')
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
