// The phone's live feed (same /api/live stream the server sends everyone): a full state, then only changes; the clock
// follows the server's; a dropped stream shows as "not connected" and reopens by itself. Run: npx tsx --test src
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FeedClient, type StreamLike } from './feedclient.ts'

class FakeStream implements StreamLike {
  static all: FakeStream[] = []
  handlers: Record<string, ((e: any) => void)[]> = {}
  closed = false
  constructor(public url: string) { FakeStream.all.push(this) }
  addEventListener(type: string, fn: (e: any) => void) { (this.handlers[type] ??= []).push(fn) }
  close() { this.closed = true }
  emit(type: string, e: any = {}) { for (const fn of this.handlers[type] ?? []) fn(e) }
}

const full = { full: true, network: 'devnet', now: 1000, rounds: [{ slotId: 8, round: 1, status: 'open', players: [] }], reveals: { add: [], order: [] } }
const tick = { now: 1001, rounds: [{ slotId: 8, round: 1, status: 'open', players: [{ wallet: 'A' }] }] }

function setup(nowMs = 500_000) {
  FakeStream.all = []
  const timers: { fn: () => void; ms: number }[] = []
  let clock = nowMs
  const states: any[] = []
  const conn: boolean[] = []
  const c = new FeedClient({
    url: 'https://example/api/live',
    open: (u) => new FakeStream(u),
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length },
    clearTimer: () => {},
    nowMs: () => clock,
    onState: (s) => states.push(s),
    onConnected: (on) => conn.push(on),
  })
  return { c, timers, states, conn, setClock: (ms: number) => { clock = ms } }
}

test('full state then a change: the state follows the server exactly', () => {
  const { c, states } = setup()
  c.start()
  const s = FakeStream.all[0]
  s.emit('open')
  s.emit('message', { data: JSON.stringify(full) })
  s.emit('message', { data: JSON.stringify(tick) })
  assert.equal(states.length, 2)
  assert.equal(states[1].network, 'devnet')
  assert.equal(states[1].rounds[0].players.length, 1)
})

test('the clock is the server clock, not the phone clock', () => {
  const { c, setClock } = setup(500_000) // phone thinks it is t=500 s
  c.start()
  FakeStream.all[0].emit('message', { data: JSON.stringify(full) }) // server says t=1000 s
  assert.equal(Math.round(c.now()), 1000)
  setClock(503_000) // 3 s later on the phone
  assert.equal(Math.round(c.now()), 1003)
})

test('connected only after the stream opens; a drop shows offline and reopens after 2 s', () => {
  const { c, timers, conn } = setup()
  c.start()
  const first = FakeStream.all[0]
  first.emit('open')
  assert.deepEqual(conn, [true])
  first.emit('error')
  assert.deepEqual(conn, [true, false])
  assert.equal(first.closed, true)
  assert.equal(timers.length, 1)
  assert.equal(timers[0].ms, 2000)
  timers[0].fn()
  assert.equal(FakeStream.all.length, 2, 'a new stream opened')
  assert.equal(FakeStream.all[1].url, 'https://example/api/live')
})

test('a broken message is ignored, the state stays', () => {
  const { c, states } = setup()
  c.start()
  const s = FakeStream.all[0]
  s.emit('message', { data: JSON.stringify(full) })
  s.emit('message', { data: '{not json' })
  assert.equal(states.length, 1)
})

test('stop closes the stream and no reconnect follows', () => {
  const { c, timers } = setup()
  c.start()
  c.stop()
  assert.equal(FakeStream.all[0].closed, true)
  FakeStream.all[0].emit('error')
  assert.equal(timers.length, 0)
})

test('a stream that goes quiet (server restart ends it without an error) shows offline and reopens', () => {
  const { c, timers, conn, setClock } = setup(500_000)
  c.start()
  const s = FakeStream.all[0]
  s.emit('open')
  s.emit('message', { data: JSON.stringify(full) })
  setClock(505_000)
  c.check() // 5 s quiet: still fine
  assert.deepEqual(conn, [true])
  setClock(506_500)
  c.check() // 6.5 s quiet: dead
  assert.deepEqual(conn, [true, false])
  assert.equal(s.closed, true)
  timers[0].fn()
  assert.equal(FakeStream.all.length, 2)
})

test('quiet before the first message counts too (a stream that never answers)', () => {
  const { c, conn, setClock } = setup(500_000)
  c.start()
  setClock(507_000)
  c.check()
  assert.deepEqual(conn, [false])
  assert.equal(FakeStream.all[0].closed, true)
})
