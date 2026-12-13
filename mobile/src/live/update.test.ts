import test from 'node:test'
import assert from 'node:assert/strict'
import { CHECK_EVERY_MS, dueForCheck, parseRelease, worthShowing } from './update.ts'

const good = { version: '1.0.1', versionCode: 2, url: 'https://github.com/cnpierrepapi/twofaced/releases/latest' }
const p = (o: any) => parseRelease(JSON.stringify({ ...good, ...o }))

test('a good file is read', () => assert.deepEqual(p({}), good))
test('anything odd is no notice (the server answers its web page for unknown addresses)', () => {
  assert.equal(parseRelease('<!doctype html><html></html>'), null)
  assert.equal(parseRelease(''), null)
  assert.equal(parseRelease('null'), null)
  for (const bad of [{ versionCode: '2' }, { versionCode: 0 }, { versionCode: 1.5 }, { version: 'new' }, { version: undefined }]) assert.equal(p(bad), null)
})
test('only our own https pages can be opened', () => {
  for (const url of ['http://twofaced.fun/app', 'https://twofaced.fun.evil.com/a.apk', 'https://evil.com/https://twofaced.fun/', 'https://github.com/someone/twofaced/releases', 'javascript:alert(1)', 'intent://x']) assert.equal(p({ url }), null)
  assert.ok(p({ url: 'https://twofaced.fun/android' }))
})
test('shown only when newer, and not again once closed', () => {
  const r = p({})
  assert.equal(worthShowing(r, 1, 0), true)
  assert.equal(worthShowing(r, 2, 0), false)
  assert.equal(worthShowing(r, 3, 0), false)
  assert.equal(worthShowing(r, 1, 2), false)
  assert.equal(worthShowing(p({ versionCode: 3 }), 1, 2), true)
  assert.equal(worthShowing(null, 1, 0), false)
})
test('asks at launch, then at most every 6 hours', () => {
  assert.equal(dueForCheck(0, Date.now()), true)
  assert.equal(dueForCheck(1000, 1000 + CHECK_EVERY_MS - 1), false)
  assert.equal(dueForCheck(1000, 1000 + CHECK_EVERY_MS), true)
})
