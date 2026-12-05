// Starts the real web server (built dist) and checks which page each host gets. Needs `npm run build` first.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const PORT = 19000 + Math.floor(Math.random() * 900)
const get = (p: string, host: string) => new Promise<string>((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p, headers: { host } }, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve(b)) }).on('error', reject)
})

test('twofaced.fun serves the landing, app.twofaced.fun serves the app', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-route-'))
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NETWORK: 'devnet' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stdout.on('data', (d) => (log += d))
  try {
    for (let i = 0; i < 50 && !/web on :/.test(log); i++) await new Promise((r) => setTimeout(r, 200))
    const landing = /src="\/assets\/index-/, app = /src="\/assets\/app-/
    assert.match(await get('/', 'twofaced.fun'), landing)
    assert.match(await get('/', 'www.twofaced.fun'), landing)
    assert.match(await get('/', 'web-production-155e8909.up.railway.app'), landing)
    assert.match(await get('/', 'app.twofaced.fun'), app)
    assert.match(await get('/some/deep/link', 'app.twofaced.fun'), app)
    assert.match(await get('/app', 'twofaced.fun'), app)
    assert.match(await get('/app.html', 'twofaced.fun'), app)
    assert.match(await get('/unknown', 'twofaced.fun'), landing)
  } finally { child.kill() }
})
