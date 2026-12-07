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
  // per network + season: devnet season 3 = the CoinGecko tables (7 Dec)
  fs.writeFileSync(path.join(dataDir, 'reveals.devnet-s3.jsonl'), fixture)
  const rounds = fixture.split('\n').filter(Boolean).length
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NETWORK: 'devnet', TELEGRAM_BOT_TOKEN: '', KEEPER_URL: 'http://127.0.0.1:9' }, stdio: ['ignore', 'pipe', 'pipe'] })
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

test("the keeper's live numbers reach the page, and proof files pass through (only well-formed paths)", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-keeper-'))
  const h = 'ab'.repeat(32)
  const gz = Buffer.from([0x1f, 0x8b, 1, 2, 3])
  // a stand-in keeper: /markets and one proof file
  const keeper = http.createServer((req, res) => {
    if (req.url === '/markets') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ at: 1, births: { last15m: 274, last1h: 1153, rounds: [] }, crown: { top: [{ address: 'HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF', name: 'WETH / SOL' }] }, race: { a: 5, b: 6 } })) }
    if (req.url === `/proof/crown/${h}.json.gz`) { res.writeHead(200, { 'content-type': 'application/gzip' }); return res.end(gz) }
    res.writeHead(404); res.end()
  })
  await new Promise<void>((r) => keeper.listen(0, '127.0.0.1', r))
  const kport = (keeper.address() as any).port
  const port = PORT + 100
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, NETWORK: 'devnet', TELEGRAM_BOT_TOKEN: '', KEEPER_URL: `http://127.0.0.1:${kport}` }, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  child.stdout.on('data', (d) => (log += d)); child.stderr.on('data', (d) => (log += d))
  const at = (p: string) => new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p }, (res) => { const b: Buffer[] = []; res.on('data', (d) => b.push(d)); res.on('end', () => resolve({ status: res.statusCode!, body: Buffer.concat(b) })) }).on('error', reject)
  })
  try {
    for (let i = 0; i < 50 && !/web on :/.test(log); i++) await new Promise((r) => setTimeout(r, 200))
    let markets: any = null
    for (let i = 0; i < 30 && !markets; i++) { markets = JSON.parse((await at('/api/state')).body.toString()).markets; if (!markets) await new Promise((r) => setTimeout(r, 300)) }
    assert.equal(markets?.births?.last1h, 1153, log)
    assert.equal(markets.names.HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF, 'WETH / SOL')
    const proof = await at(`/proof/crown/${h}.json.gz`)
    assert.equal(proof.status, 200)
    assert.deepEqual(proof.body, gz)
    assert.equal((await at(`/proof/crown/${'cd'.repeat(32)}.json.gz`)).status, 404)
    // a dot-dot path is tidied to /markets before routing: it gets the web page, never the keeper's answer
    const sneaky = await at('/proof/../markets')
    assert.ok(!sneaky.body.toString().includes('"births"'))
  } finally { child.kill(); keeper.close() }
})
