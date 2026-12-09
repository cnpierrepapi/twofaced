// Link previews: a shared player or round link shows a real title and line in X / Telegram, built on the server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RevealView } from '../src/lib/game.ts'
import { HistoryStore } from './history.ts'
import { injectMeta, metaFor, robotsTxt, sitemapXml } from './og.ts'

const reveals: RevealView[] = fs.readFileSync(new URL('./fixtures-reveals.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const store = new HistoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'twofaced-og-')), 'h.db'))
for (const r of reveals) store.ingest(r)
const HTML = fs.readFileSync(new URL('../app.html', import.meta.url), 'utf8')

test('a round link gets the round headline', () => {
  const r = reveals[0]
  const m = metaFor(`/r/${r.slotId}/${r.round}`, store, {})!
  // rounds are named by when betting closes; link previews have no viewer time zone, so they say UTC
  assert.match(m.title, /\d\d:\d\d UTC round/)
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

test('injected tags replace the default block (no duplicates), keep the image tags, and escape everything', () => {
  const out = injectMeta(HTML, { title: 'Hi <script>', description: 'a "quoted" & thing', url: 'https://app.twofaced.fun/p/x' })
  assert.match(out, /<title>Hi &lt;script&gt;<\/title>/)
  assert.match(out, /property="og:description" content="a &quot;quoted&quot; &amp; thing"/)
  assert.match(out, /rel="canonical" href="https:\/\/app.twofaced.fun\/p\/x"/)
  assert.ok(!out.includes('Hi <script>'))
  for (const tag of ['<title>', 'property="og:title"', 'property="og:url"', 'name="twitter:title"', 'rel="canonical"', 'property="og:image"', 'name="twitter:card"']) {
    assert.equal(out.split(tag).length - 1, 1, `exactly one ${tag}`)
  }
})

test('both pages carry what X, Telegram, WhatsApp and Discord read', () => {
  for (const file of ['../index.html', '../app.html']) {
    const html = fs.readFileSync(new URL(file, import.meta.url), 'utf8')
    for (const tag of ['og:title', 'og:description', 'og:image', 'og:image:width', 'og:url', 'twitter:card', 'twitter:image', 'rel="icon"', 'apple-touch-icon', 'rel="manifest"', 'theme-color', 'rel="canonical"']) {
      assert.ok(html.includes(tag), `${file} is missing ${tag}`)
    }
    const img = /property="og:image" content="https:\/\/[^"]+\/([^"]+)"/.exec(html)![1]
    const size = fs.statSync(new URL(`../public/${img}`, import.meta.url)).size
    assert.ok(size < 300_000, `${img} is ${size} bytes (WhatsApp skips big images)`)
  }
})

test('robots and sitemap are per host, and keep crawlers out of the API', () => {
  assert.match(robotsTxt('twofaced.fun'), /Sitemap: https:\/\/twofaced.fun\/sitemap.xml/)
  assert.match(robotsTxt('app.twofaced.fun'), /Disallow: \/api\//)
  assert.match(robotsTxt('app.twofaced.fun'), /Sitemap: https:\/\/app.twofaced.fun\/sitemap.xml/)
  const landing = sitemapXml('twofaced.fun', store)
  assert.match(landing, /<loc>https:\/\/twofaced.fun\/<\/loc>/)
  assert.ok(!landing.includes('/r/'))
  const app = sitemapXml('app.twofaced.fun', store)
  assert.match(app, /<loc>https:\/\/app.twofaced.fun\/board<\/loc>/)
  assert.match(app, /<loc>https:\/\/app.twofaced.fun\/r\/\d+\/\d+<\/loc>/)
  // an unknown host (someone's proxy) never gets our sitemap URLs pointed at it
  assert.match(robotsTxt('evil.example'), /Sitemap: https:\/\/twofaced.fun\/sitemap.xml/)
})

// ------------------------------------------------------------------ share cards (his ask 9 Dec)

import { roundCard, roundCardImage, cardLine } from '../src/lib/sharecard.ts'
const withCard = reveals.flatMap((r) => r.players.map((p) => ({ r, w: p.wallet, card: roundCard(r, p.wallet, {}) }))).filter((x) => x.card)
const noCard = reveals.flatMap((r) => r.players.map((p) => ({ r, w: p.wallet, card: roundCard(r, p.wallet, {}) }))).filter((x) => !x.card && x.r.result !== 3)

test('a round link shared by a winner previews their card, in third person', () => {
  const { r, w, card } = withCard[0]
  const m = metaFor(`/r/${r.slotId}/${r.round}`, store, {}, w)!
  assert.equal(m.image?.url, `https://app.twofaced.fun${roundCardImage(card!)}`)
  assert.equal(m.description, cardLine(card!))
  const out = injectMeta(HTML, { ...m, url: `https://app.twofaced.fun/r/${r.slotId}/${r.round}?by=${w}` })
  const url = m.image!.url
  for (const tag of ['property="og:image"', 'property="og:image:secure_url"', 'name="twitter:image"']) assert.ok(out.includes(`${tag} content="${url}"`), tag)
  assert.match(out, /property="og:image:type" content="image\/png"/)
  assert.ok(!out.includes('/og-app-v'), 'the default picture is gone')
  for (const tag of ['property="og:image"', 'name="twitter:image"', 'property="og:image:alt"', 'name="twitter:image:alt"']) assert.equal(out.split(tag).length - 1, 1, `exactly one ${tag}`)
})

test('a round link by someone with no card, or with junk in ?by, keeps the normal picture', () => {
  assert.ok(noCard.length > 0)
  const { r, w } = noCard[0]
  assert.equal(metaFor(`/r/${r.slotId}/${r.round}`, store, {}, w)!.image, undefined)
  assert.equal(metaFor(`/r/${r.slotId}/${r.round}`, store, {}, '"><script>')!.image, undefined)
  assert.equal(metaFor(`/r/${r.slotId}/${r.round}`, store, {}, null)!.image, undefined)
})

test('a player link previews their profile card', () => {
  const w = reveals[0].players[0].wallet
  const m = metaFor(`/p/${w}`, store, {})!
  assert.match(m.image?.url ?? '', new RegExp(`^https://app[.]twofaced[.]fun/card/p/${w}[.]png[?]v=[0-9a-z]+$`))
  assert.equal(metaFor('/p/So11111111111111111111111111111111111111112', store, {})!.image, undefined)
})
