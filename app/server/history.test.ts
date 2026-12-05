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
    lockPrice: String(Math.round(r.lockPrice! * 1e8)), closePrice: String(Math.round(r.closePrice! * 1e8)),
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
