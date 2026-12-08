import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hrefFor, parseRoute } from './route.ts'

const W = 'Hp4U9fhuq5ib7TqSsRMAS1qH3uzsFCJxY7kFAtwjHZ48'

test('paths map to pages, and back', () => {
  assert.deepEqual(parseRoute('/'), { page: 'tables' })
  assert.deepEqual(parseRoute('/board'), { page: 'board' })
  assert.deepEqual(parseRoute(`/p/${W}`), { page: 'player', wallet: W })
  assert.deepEqual(parseRoute('/r/2/128'), { page: 'round', slot: 2, round: 128 })
  for (const r of [{ page: 'tables' }, { page: 'board' }, { page: 'player', wallet: W }, { page: 'round', slot: 2, round: 128 }] as const) {
    assert.deepEqual(parseRoute(hrefFor(r)), r)
  }
})

test('the app also lives under /app and /app.html (the main domain and local dev)', () => {
  assert.deepEqual(parseRoute('/app.html'), { page: 'tables' })
  assert.deepEqual(parseRoute('/app/board'), { page: 'board' })
  assert.deepEqual(parseRoute('/app/r/0/5'), { page: 'round', slot: 0, round: 5 })
})

test('junk paths fall back to the tables, never a broken page', () => {
  for (const p of ['/p/not-a-wallet', '/r/x/1', '/r/1', '/whatever', '/p/', '/r/-1/2']) assert.deepEqual(parseRoute(p), { page: 'tables' }, p)
})

test('each market has its own page: /m/<market> (his ask 8 Dec, for recording one market)', () => {
  assert.deepEqual(parseRoute('/m/crown'), { page: 'market', key: 'crown' })
  assert.deepEqual(parseRoute('/m/births-1h'), { page: 'market', key: 'births_1h' })
  assert.deepEqual(parseRoute('/m/club-100'), { page: 'market', key: 'club_100' })
  assert.deepEqual(parseRoute('/m/births-15m'), { page: 'market', key: 'births_15m' })
  assert.deepEqual(parseRoute('/app/m/race'), { page: 'market', key: 'race' })
  for (const key of ['crown', 'births_1h', 'club_100', 'births_15m', 'race'] as const) assert.deepEqual(parseRoute(hrefFor({ page: 'market', key })), { page: 'market', key })
  assert.equal(hrefFor({ page: 'market', key: 'births_1h' }), '/m/births-1h')
  for (const p of ['/m/nope', '/m/', '/m/crown/x']) assert.deepEqual(parseRoute(p), { page: 'tables' }, p)
})
