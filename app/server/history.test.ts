// The history store (SQLite on the web volume): loading the same round twice changes nothing, it survives a
// restart, it can rebuild from the reveals file and from the keeper's round_result events, and it reads back what
// the stats and pages need.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RevealView } from '../src/lib/game.ts'
import { rowsOf } from '../src/lib/stats.ts'
import { HistoryStore, fromKeeperEvent } from './history.ts'

const FIXTURE = new URL('./fixtures-reveals.jsonl', import.meta.url)
const reveals: RevealView[] = fs.readFileSync(FIXTURE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'twofaced-history-'))
const counts = (s: HistoryStore) => { const d = s.dataset(); return [d.rounds.length, d.bets.length, d.challenges.length] }

test('the fixture is real live data (sanity)', () => {
  assert.ok(reveals.length >= 10)
  assert.ok(reveals.every((r) => r.players.length > 0))
})

test('ingesting the same rounds twice stores them once', () => {
  const s = new HistoryStore(path.join(tmp(), 'h.db'))
  for (const r of reveals) assert.equal(s.ingest(r), true)
  const once = counts(s)
  for (const r of reveals) assert.equal(s.ingest(r), false)
  assert.deepEqual(counts(s), once)
  const want = reveals.map(rowsOf)
  assert.deepEqual(once, [want.length, want.reduce((a, d) => a + d.bets.length, 0), want.reduce((a, d) => a + d.challenges.length, 0)])
  s.close()
})

test('the store survives a restart and gives back exactly the rows it was given', () => {
  const file = path.join(tmp(), 'h.db')
  const a = new HistoryStore(file)
  for (const r of reveals) a.ingest(r)
  a.close()
  const b = new HistoryStore(file)
  const d = b.dataset()
  const want = reveals.map(rowsOf)
  const sortB = (x: { key: string; seat: number }[]) => [...x].sort((p, q) => (p.key < q.key ? -1 : p.key > q.key ? 1 : p.seat - q.seat))
  assert.deepEqual(sortB(d.bets), sortB(want.flatMap((w) => w.bets)))
  assert.equal(d.challenges.length, want.flatMap((w) => w.challenges).length)
  assert.deepEqual(b.round(reveals[0].slotId, reveals[0].round), reveals[0])
  b.close()
})

test('rebuilds from a reveals.jsonl file, skipping torn lines', () => {
  const dir = tmp()
  const file = path.join(dir, 'reveals.jsonl')
  fs.writeFileSync(file, reveals.map((r) => JSON.stringify(r)).join('\n') + '\n{"torn":')
  const s = new HistoryStore(path.join(dir, 'h.db'))
  assert.equal(s.importJsonl(file), reveals.length)
  assert.equal(s.importJsonl(file), 0)
  s.close()
})

test("a keeper round_result event with seat detail turns into the same reveal the web saw", () => {
  const r = reveals[0]
  const ev = {
    ts: r.settledAt, type: 'round_result', market: r.market, slotId: r.slotId, round: r.round,
    result: r.result === 1 ? 'up' : r.result === 2 ? 'down' : 'void', players: r.players.length, fee: r.fee,
    // what the keeper logs since 7 Dec: numbers as strings, fingerprints as hex (all zeros = none), the refund reason as a word
    line: r.facts.line, lockA: String(r.facts.lockA), lockB: String(r.facts.lockB), closeA: String(r.facts.closeA), closeB: String(r.facts.closeB),
    subject: '11111111111111111111111111111111', closeTop: [],
    hashes: { open: r.facts.hashes.open ?? '00'.repeat(32), lock: r.facts.hashes.lock ?? '00'.repeat(32), close: r.facts.hashes.close ?? '00'.repeat(32) },
    voidReason: r.result === 3 ? 'one_sided' : undefined,
    detail: {
      visibleUp: r.visibleUp, visibleDown: r.visibleDown, realUp: r.realUp, realDown: r.realDown,
      seats: r.players.map((p) => ({
        wallet: p.wallet, call: p.call, realSide: p.realSide, amount: p.amount, payout: p.payout,
        challenges: p.challenges.map((c, j) => ({ target: c.target, saysLie: c.saysLie, right: p.challengeRight[j], moved: p.challengeMoved[j] })),
      })),
    },
  }
  const v = fromKeeperEvent(ev)!
  assert.deepEqual(rowsOf(v), rowsOf(r))
  assert.equal(fromKeeperEvent({ ...ev, detail: undefined }), null) // older events carry no seats
})

test('a player history lists their rounds newest first, with their seat', () => {
  const s = new HistoryStore(path.join(tmp(), 'h.db'))
  for (const r of reveals) s.ingest(r)
  const wallet = reveals[0].players[0].wallet
  const h = s.playerRounds(wallet, 50)
  assert.ok(h.length >= 1)
  for (let i = 1; i < h.length; i++) assert.ok(h[i - 1].settledAt >= h[i].settledAt)
  assert.ok(h.every((x) => x.wallet === wallet))
  s.close()
})

test('the facts behind each round are stored and come back: the round page and the rows', () => {
  const s = new HistoryStore(path.join(tmp(), 'f.db'))
  const r = reveals[0]
  s.ingest(r)
  assert.deepEqual(s.round(r.slotId, r.round)!.facts, r.facts)
  const row = s.dataset().rounds[0]
  assert.deepEqual([row.line, row.closeA, row.voidReason], [r.facts.line, r.facts.closeA, r.facts.voidReason])
  s.close()
})

test("keeper refund words map to the program's reason codes", () => {
  const ev = (voidReason: string) => ({ ts: 1, type: 'round_result', market: 0, slotId: 20, round: 3, result: 'void', voidReason, fee: 0,
    line: 10, lockA: '0', lockB: '0', closeA: '0', closeB: '0', subject: '11111111111111111111111111111111', closeTop: [], hashes: {},
    detail: { visibleUp: 0, visibleDown: 0, realUp: 0, realDown: 0, seats: [] } })
  assert.deepEqual(['no_bets', 'one_sided', 'late_lock', 'late_settle', 'tie', 'bad_data'].map((w) => fromKeeperEvent(ev(w))!.facts.voidReason), [1, 1, 2, 3, 4, 5])
  const crown = fromKeeperEvent({ ...ev('tie'), result: 'up', voidReason: undefined, subject: 'HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF', closeTop: ['GTHKH8s82ZR8GTSFZ1dUu6wfdxhy59wpMShxzG5zjiPm'], hashes: { lock: 'ab'.repeat(32) } })!
  assert.equal(crown.facts.subject, 'HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF')
  assert.deepEqual(crown.facts.closeTop, ['GTHKH8s82ZR8GTSFZ1dUu6wfdxhy59wpMShxzG5zjiPm'])
  assert.deepEqual(crown.facts.hashes, { open: null, lock: 'ab'.repeat(32), close: null })
  assert.equal(crown.facts.voidReason, 0)
})

test('keeper events carry the table currency (keeper-3); older events are USDC', () => {
  const base = { ts: 1, type: 'round_result', market: 0, slotId: 0, round: 3, result: 'up', fee: 0.0003, line: 1, lockA: '0', lockB: '0', closeA: '2', closeB: '0',
    detail: { visibleUp: 0.01, visibleDown: 0, realUp: 0.01, realDown: 0, seats: [] } }
  assert.equal(fromKeeperEvent({ ...base, currency: 'SOL' })!.currency, 'SOL')
  assert.equal(fromKeeperEvent(base)!.currency, 'USDC')
})
