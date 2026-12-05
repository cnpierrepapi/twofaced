// The web's copy of the keeper's alert module must stay identical, and the web's own alerts (keeper down,
// web crashed) must read right.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { alertFor, watchSite } from './alerts.ts'

test('app/server/alerts.ts is an exact copy of keeper/src/keeper/alerts.ts', () => {
  const here = fs.readFileSync(new URL('./alerts.ts', import.meta.url), 'utf8')
  const keeper = fs.readFileSync(new URL('../../keeper/src/keeper/alerts.ts', import.meta.url), 'utf8')
  assert.equal(here, keeper)
})

test('a web crash names the web, a keeper outage names the keeper', () => {
  assert.match(alertFor({ type: 'crash', name: 'web app', message: 'x' }, [])!.text, /web app crashed/)
  assert.match(alertFor({ type: 'crash', message: 'x' }, [])!.text, /keeper crashed/)
  assert.match(alertFor({ type: 'site', name: 'keeper', state: 'down', downSeconds: 80 }, [])!.text, /keeper has been down/)
})

test('watchSite reports down once after the grace period, then back up', async () => {
  const seen: string[] = []
  let up = false
  const stop = watchSite('http://x/', (r) => seen.push(r.state), 10, 0.03, (async () => { if (!up) throw new Error('ECONNREFUSED'); return new Response('ok') }) as typeof fetch)
  await new Promise((r) => setTimeout(r, 1200))
  up = true
  await new Promise((r) => setTimeout(r, 100))
  stop()
  assert.deepEqual(seen, ['down', 'up'])
})
