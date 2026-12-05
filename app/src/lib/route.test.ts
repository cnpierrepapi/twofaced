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
