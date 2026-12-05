// Starts the real web server on a data folder holding a reveals.jsonl, and checks the history is built from it on
// boot and served by the stats API and the export. Needs `npm run build` first (the server serves dist).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const PORT = 19900 + Math.floor(Math.random() * 90)
const get = (p: string) => new Promise<{ status: number; type: string; body: string }>((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: PORT, path: p, headers: { host: 'app.twofaced.fun' } }, (res) => {
    let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => resolve({ status: res.statusCode!, type: String(res.headers['content-type']), body: b }))
  }).on('error', reject)
})

test('the server builds its history from reveals.jsonl on boot and serves stats and exports', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-stats-'))
  const fixture = fs.readFileSync(new URL('./fixtures-reveals.jsonl', import.meta.url), 'utf8')
  // per network + season since the 5 Dec reset (index.ts HISTORY_FILES)
  fs.writeFileSync(path.join(dataDir, 'reveals.devnet-s2.jsonl'), fixture)
  const rounds = fixture.split('\n').filter(Boolean).length
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NETWORK: 'devnet', TELEGRAM_BOT_TOKEN: '' }, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stdout.on('data', (d) => (log += d))
  child.stderr.on('data', (d) => (log += d))
  try {
    for (let i = 0; i < 50 && !/web on :/.test(log); i++) await new Promise((r) => setTimeout(r, 200))
    assert.match(log, new RegExp(`history: ${rounds} rounds`))
    const board = await get('/api/stats/leaderboard?window=all&currency=USDC')
    assert.equal(board.status, 200)
    assert.ok(JSON.parse(board.body).bettors.length > 0)
    const exp = await get('/api/export/rounds.csv')
    assert.equal(exp.status, 200)
    assert.match(exp.type, /text\/csv/)
    assert.equal(exp.body.trim().split('\n').length, rounds + 1)
    assert.ok([400, 404].includes((await get('/api/stats/player/%2e%2e')).status)) // refused, never a crash
    assert.equal((await get('/api/stats/player/not-a-wallet')).status, 400)
  } finally { child.kill() }
})
