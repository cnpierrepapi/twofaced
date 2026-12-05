// Link previews: a shared player or round link shows a real title and line in X / Telegram, built on the server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RevealView } from '../src/lib/game.ts'
import { HistoryStore } from './history.ts'
import { injectMeta, metaFor } from './og.ts'

const reveals: RevealView[] = fs.readFileSync(new URL('./fixtures-reveals.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const store = new HistoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'twofaced-og-')), 'h.db'))
for (const r of reveals) store.ingest(r)
const HTML = '<html><head><meta charset="UTF-8" /><title>TWO FACED</title></head><body></body></html>'

test('a round link gets the round headline', () => {
  const r = reveals[0]
  const m = metaFor(`/r/${r.slotId}/${r.round}`, store, {})!
  assert.match(m.title, new RegExp(`round ${r.round}`))
  assert.match(m.description, /bluff/)
})

test('a player link gets their name and record, using a claimed handle when there is one', () => {
  const w = reveals[0].players[0].wallet
  const m = metaFor(`/p/${w}`, store, { [w]: 'alice' })!
  assert.match(m.title, /@alice/)
  assert.match(m.description, /honest \d+ of \d+/i)
})

test('other paths and unknown rounds get no special tags', () => {
  assert.equal(metaFor('/', store, {}), null)
  assert.equal(metaFor('/r/0/999999', store, {}), null)
})

test('injected tags replace the title, and anything from a handle is escaped', () => {
  const out = injectMeta(HTML, { title: 'Hi <script>', description: 'a "quoted" & thing', url: 'https://app.twofaced.fun/p/x' })
  assert.match(out, /<title>Hi &lt;script&gt;<\/title>/)
  assert.match(out, /property="og:description" content="a &quot;quoted&quot; &amp; thing"/)
  assert.ok(!out.includes('<script>'))
  assert.equal((out.match(/<title>/g) ?? []).length, 1)
})
