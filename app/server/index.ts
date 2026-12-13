// TWO FACED web server (Railway `web`): serves the built app and one shared live feed.
//   GET /api/live   server-sent events: the whole public state once, then each second only what changed (feed.ts)
//   GET /api/state  the same state as plain JSON
//   POST /api/handle  claim a handle: { wallet, handle, issued, signature } (signed message, see handles.ts)
//   POST /api/drip    { wallet }: 0.1 free devnet SOL for a player with almost none (drip.ts; devnet only)
//   GET /proof/<market>/<sha256>.json.gz  a sealed CoinGecko snapshot, passed through from the keeper (keeperfeed.ts)
// Reads only public accounts on the rollup, without logging in (tables, profiles, and pools after their reveal),
// plus the keeper's live CoinGecko numbers every 30 s (the browser never talks to CoinGecko or the keeper).
import { RPC_MAX_BODY, checkRpcBody, rpcUpstream } from './rpc.ts'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js'
import { Drip } from './drip.ts'
import {
  ENDPOINTS, MARKETS, decodeProfile, decodeReveal, decodeRound, poolPda, profilePda, slotPda,
  type LiveState, type Network, type RevealView, type RoundView,
} from '../src/lib/game.ts'
import { PoolNames, parseKeeperMarkets, proofPath } from './keeperfeed.ts'
import type { ProfileView } from '../src/lib/record.ts'
import { HandleStore } from './handles.ts'
import { slotIdsFor } from '../src/lib/currency.ts'
import zlib from 'node:zlib'
import { diffState } from '../src/lib/feed.ts'
import { guard, safeUrl } from './httpsafe.ts'
import { ConnLimiter, RateLimiter, clientIp } from './limits.ts'
import { alertFor, notifierFromEnv, watchSite } from './alerts.ts'
import { HistoryStore } from './history.ts'
import { StatsApi } from './statsapi.ts'
import { injectMeta, metaFor, robotsTxt, sitemapXml } from './og.ts'
import { ASSETLINKS_PATH, assetLinksJson } from './assetlinks.ts'
import { CardService } from './card.ts'
import { MoveBox, type MovePlan } from '../src/lib/adminmove.ts'
import { JudgePass } from './judge.ts'
import { utils as anchorUtils } from '@anchor-lang/core'

const feedSeats = new ConnLimiter(8, 2000) // live-feed connections: per visitor, total
const claimRate = new RateLimiter(10, 60_000) // handle claims per visitor per minute
const dripRate = new RateLimiter(5, 60_000) // drip asks per visitor per minute (the drip's own limits are per day)
const statsRate = new RateLimiter(120, 60_000) // stats pages per visitor per minute
const exportRate = new RateLimiter(20, 60_000) // data exports per visitor per minute
const judgeRate = new RateLimiter(20, 60_000) // the judges' link, per visitor per minute
const approveRate = new RateLimiter(180, 60_000) // admin move calls per visitor per minute (the old admin's side asks every second)

const NETWORK = (process.env.NETWORK || 'devnet') as Network
/** The tables this network runs (mainnet: the 20 SOL tables, 7 Dec; USDC tables are on the roadmap). */
const SLOT_IDS = slotIdsFor(NETWORK)
const RPC_UPSTREAM = rpcUpstream(NETWORK, process.env.HELIUS_API_KEY) // the key never leaves the server
const rpcRate = new RateLimiter(300, 60_000) // browser RPC calls per visitor per minute (one player uses ~40)
const PORT = Number(process.env.PORT || 8080)
const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data')
const DIST = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'dist')
const tee = new Connection(ENDPOINTS[NETWORK].tee, 'confirmed')
fs.mkdirSync(DATA_DIR, { recursive: true })
// an admin move waiting for the phone (approve.html); no file = the mailbox is closed
const moveBox = new MoveBox((() => { try { return JSON.parse(fs.readFileSync(path.join(DIST, 'approve.json'), 'utf8')) as MovePlan } catch { return null } })())
// History files per network and season. Season 3 on devnet = the CoinGecko tables (7 Dec, 40 fresh tables that count
// rounds from 1 again), so the season 1-2 files (price rounds) would clash. They stay on the volume untouched.
// Mainnet starts its own files.
const SEASON: Record<Network, number> = { devnet: 3, mainnet: 1 }
const TAG = `${NETWORK}-s${SEASON[NETWORK]}`
const REVEALS_FILE = path.join(DATA_DIR, `reveals.${TAG}.jsonl`)
const handles = new HandleStore(path.join(DATA_DIR, 'handles.json'))
// the drip wallet key (env DRIP_KEY, a JSON byte array) stays on the server; no key = the drip says it is off
const dripKey = (() => { try { return process.env.DRIP_KEY ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(process.env.DRIP_KEY))) : null } catch { console.error('[drip] DRIP_KEY unreadable'); return null } })()
const dripConn = new Connection(RPC_UPSTREAM, 'confirmed')
const drip = dripKey ? new Drip({
  network: NETWORK,
  file: path.join(DATA_DIR, `drip.${NETWORK}.json`),
  genesis: () => dripConn.getGenesisHash(),
  balance: async (w) => BigInt(await dripConn.getBalance(new PublicKey(w), 'confirmed')),
  potBalance: async () => BigInt(await dripConn.getBalance(dripKey.publicKey, 'confirmed')),
  send: async (to, lamports) => {
    const { blockhash, lastValidBlockHeight } = await dripConn.getLatestBlockhash('confirmed')
    const tx = new Transaction({ feePayer: dripKey.publicKey, blockhash, lastValidBlockHeight }).add(SystemProgram.transfer({ fromPubkey: dripKey.publicKey, toPubkey: new PublicKey(to), lamports }))
    tx.sign(dripKey)
    const sig = await dripConn.sendRawTransaction(tx.serialize())
    await dripConn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed')
    return sig
  },
  now: () => Date.now(),
}) : null
// the judges' link (judge.ts): mainnet only (JUDGE_TEST=1 tries it on devnet). If its file is damaged it stays off.
const GENESIS: Record<Network, string> = { mainnet: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' }
const judge = (() => {
  if (NETWORK !== 'mainnet' && process.env.JUDGE_TEST !== '1') return null
  const status = async (sig: string) => { const s = (await dripConn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0]; return !s || s.confirmationStatus === 'processed' ? 'unknown' as const : s.err ? 'failed' as const : 'landed' as const }
  try {
    return new JudgePass({
      file: path.join(DATA_DIR, `judge.${NETWORK}.json`),
      rightNetwork: async () => (await dripConn.getGenesisHash()) === GENESIS[NETWORK],
      balance: async (a) => BigInt(await dripConn.getBalance(a, 'confirmed')),
      sign: async (from, to, lamports) => {
        const { blockhash, lastValidBlockHeight } = await dripConn.getLatestBlockhash('confirmed')
        const tx = new Transaction({ feePayer: from.publicKey, blockhash, lastValidBlockHeight }).add(SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: new PublicKey(to), lamports }))
        tx.sign(from)
        return { sig: anchorUtils.bytes.bs58.encode(tx.signature!), raw: tx.serialize() }
      },
      send: async (raw, sig) => {
        await dripConn.sendRawTransaction(raw, { maxRetries: 5 })
        for (let i = 0; i < 40; i++) {
          const s = await status(sig)
          if (s === 'landed') return
          if (s === 'failed') throw new Error('failed on chain')
          await new Promise((r) => setTimeout(r, 1000))
        }
        throw new Error('not confirmed in 40 s')
      },
      status, now: () => Date.now(),
    })
  } catch (e) { console.error('[judge] off:', `${(e as Error)?.message ?? e}`.slice(0, 100)); return null }
})()
if (judge) {
  console.log(`[judge] pot ${judge.address} | link /judge/${judge.code}`)
  const home = () => judge.sendHome().then((sent) => { if (sent) console.log('[judge] over: what was left went home') }).catch((e) => console.error('[judge] home:', `${e?.message ?? e}`.slice(0, 100)))
  setInterval(() => void home(), 3_600_000); void home()
}
// every revealed round, for the stats pages and exports (rebuilt from the reveals file if the database is new)
const history = new HistoryStore(path.join(DATA_DIR, `history.${TAG}.db`))
const imported = history.importJsonl(REVEALS_FILE)
const stats = new StatsApi(history, () => handles.all())
// share card images (card.ts): 30 fresh draws per visitor per minute, the last 300 kept in memory
const cards = new CardService(history, () => handles.all(), { perMinute: 30, keep: 300 })
console.log(`history: ${history.dataset().rounds.length} rounds (${imported} new from reveals.jsonl)`)

// ------------------------------------------------------------------ the live state

let state: LiveState = { network: NETWORK, now: 0, rounds: [], markets: null, reveals: [], profiles: {}, handles: {} }

// the keeper's live CoinGecko numbers, every 30 s; after 3 failed reads in a row the page shows none (not stale ones)
const KEEPER_URL = (process.env.KEEPER_URL || 'https://keeper-production-30228dc7.up.railway.app').replace(/\/$/, '')
const poolNames = new PoolNames()
let markets: LiveState['markets'] = null
let keeperMisses = 0
async function pullMarkets() {
  try {
    const r = await fetch(`${KEEPER_URL}/markets`, { signal: AbortSignal.timeout(10_000) })
    const m = r.ok ? parseKeeperMarkets(await r.json(), poolNames) : null
    if (!m) throw new Error(`keeper /markets ${r.status}`)
    markets = m
    keeperMisses = 0
  } catch (e: any) {
    if (++keeperMisses >= 3) markets = null
    if (keeperMisses % 10 === 1) console.error(`keeper numbers: ${`${e?.message ?? e}`.slice(0, 120)}`)
  }
}
setInterval(() => void pullMarkets(), 30_000)
void pullMarkets()
const revealed = new Set<string>()
let reveals: RevealView[] = []
// history survives restarts
if (fs.existsSync(REVEALS_FILE)) {
  for (const line of fs.readFileSync(REVEALS_FILE, 'utf8').split('\n')) {
    try { const r = JSON.parse(line) as RevealView; reveals.push(r); revealed.add(`${r.slotId}:${r.round}`) } catch { /* torn line */ }
  }
  reveals = reveals.slice(-300)
}

async function captureReveal(r: RoundView) {
  const key = `${r.slotId}:${r.round}`
  if (revealed.has(key) || r.round === 0 || r.result === 0) return
  const info = await tee.getAccountInfo(poolPda(r.slotId), 'confirmed')
  if (!info || !info.data.length) return // still private, or already re-hidden by the next round
  const v = decodeReveal(r, info.data, Math.floor(Date.now() / 1000))
  revealed.add(key)
  reveals.push(v)
  if (reveals.length > 300) reveals = reveals.slice(-300)
  fs.appendFileSync(REVEALS_FILE, JSON.stringify(v) + '\n')
  try { if (history.ingest(v)) stats.invalidate() } catch (e: any) { console.error(`history ingest failed: ${e?.message ?? e}`) }
}

// track records of everyone at an open or running table, refreshed every 30 s (100 accounts per read)
let profiles: Record<string, ProfileView> = {}
let profilesAt = 0
async function refreshProfiles(rounds: RoundView[]) {
  const wallets = [...new Set(rounds.filter((r) => r.status === 'open' || r.status === 'locked').flatMap((r) => r.players.map((p) => p.wallet)))]
  const fresh = wallets.some((w) => !profiles[w])
  if (!fresh && Date.now() - profilesAt < 30_000) return
  profilesAt = Date.now()
  const next: Record<string, ProfileView> = {}
  for (let i = 0; i < wallets.length; i += 100) {
    const chunk = wallets.slice(i, i + 100)
    const infos = await tee.getMultipleAccountsInfo(chunk.map((w) => profilePda(new PublicKey(w))), 'confirmed')
    infos.forEach((info, k) => {
      if (!info?.data.length) return
      try { const { player: _p, ...v } = decodeProfile(info.data); next[chunk[k]] = v } catch { /* not a profile */ }
    })
  }
  profiles = next
}

let failures = 0
async function tick() {
  try {
    // 40 tables: two reads (100 accounts max per read is plenty, but a smaller answer comes back faster)
    const rounds: RoundView[] = []
    for (let i = 0; i < SLOT_IDS.length; i += 20) {
      const ids = SLOT_IDS.slice(i, i + 20)
      const infos = await tee.getMultipleAccountsInfo(ids.map(slotPda), 'confirmed')
      ids.forEach((s, k) => { const info = infos[k]; if (info?.data.length) rounds.push(decodeRound(s, info.data)) })
    }
    for (const r of rounds) if (r.status === 'settled' || (r.status === 'free' && r.result !== 0)) await captureReveal(r).catch(() => {})
    await refreshProfiles(rounds).catch(() => {})
    const perMarket = MARKETS.map((m) => reveals.filter((x) => x.market === m.id).slice(-6)).flat()
    publish({ network: NETWORK, now: Math.floor(Date.now() / 1000), rounds, markets, reveals: perMarket.sort((a, b) => b.settledAt - a.settledAt), profiles, handles: handles.all() })
    failures = 0
  } catch (e: any) {
    if (++failures % 10 === 1) console.error(`read failed (${failures}): ${`${e?.message ?? e}`.slice(0, 160)}`)
  }
}
setInterval(() => void tick(), 1000)
void tick()

// ------------------------------------------------------------------ HTTP

const clients = new Set<http.ServerResponse>()
/** Swap in the new state and send every browser only what changed. */
function publish(next: LiveState) {
  const msg = `data: ${JSON.stringify(diffState(state, next))}\n\n`
  state = next
  for (const c of clients) c.write(msg)
}

/** gzip when the browser accepts it (text only); built files are compressed once and kept. */
const gzCache = new Map<string, Buffer>()
function send(req: http.IncomingMessage, res: http.ServerResponse, status: number, headers: Record<string, string>, body: Buffer | string, cacheKey?: string) {
  const ok = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? '')) && /json|javascript|css|html|svg/.test(headers['content-type'] ?? '')
  if (!ok) { res.writeHead(status, headers); res.end(body); return }
  let gz = cacheKey ? gzCache.get(cacheKey) : undefined
  if (!gz) { gz = zlib.gzipSync(body, { level: 6 }); if (cacheKey) gzCache.set(cacheKey, gz) }
  res.writeHead(status, { ...headers, 'content-encoding': 'gzip', vary: 'accept-encoding' })
  res.end(gz)
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2', '.webp': 'image/webp',
  '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
}

http.createServer(guard((req, res) => {
  const url = safeUrl(req.url)!
  const ip = clientIp(req.headers, req.socket.remoteAddress)
  if (url.pathname === '/api/live') {
    if (!feedSeats.acquire(ip)) { res.writeHead(429, { 'content-type': 'text/plain', 'retry-after': '30' }); return res.end('too many live connections') }
    req.on('close', () => feedSeats.release(ip))
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'access-control-allow-origin': '*' })
    res.write(`data: ${JSON.stringify(diffState(null, state))}\n\n`)
    clients.add(res)
    req.on('close', () => clients.delete(res))
    return
  }
  if (url.pathname === '/api/state') {
    return send(req, res, 200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, JSON.stringify(state))
  }
  if (url.pathname === '/api/drip' && req.method === 'POST') {
    const out = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(JSON.stringify(body)) }
    if (!dripRate.allow(ip)) return out(429, { ok: false, reason: 'ip_limit', message: 'Too many tries. Wait a minute.' })
    if (!drip) return out(503, { ok: false, reason: 'dry', message: 'Free test SOL is off right now. Get some at faucet.solana.com.' })
    let body = ''
    req.on('data', (c) => { body += c; if (body.length > 512) req.destroy() })
    req.on('end', () => {
      let wallet = ''
      try { wallet = String(JSON.parse(body).wallet ?? '') } catch { /* bad body */ }
      void drip.give(wallet, ip).then((r) => out(r.ok ? 200 : r.reason === 'error' ? 502 : 200, r)).catch(() => out(500, { ok: false, reason: 'error', message: "Couldn't send test SOL right now. Try again in a minute." }))
    })
    return
  }
  if (url.pathname === '/api/judge') {
    const out = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) }
    if (!judgeRate.allow(ip)) return out(429, { ok: false, reason: 'too_many' })
    if (!judge) return out(404, { ok: false, reason: 'bad_link' })
    if (req.method !== 'POST') return void judge.view(url.searchParams.get('code') ?? '').then((v) => (v ? out(200, v) : out(404, { ok: false, reason: 'bad_link' }))).catch(() => out(502, { ok: false, reason: 'slow' }))
    let body = ''
    req.on('data', (c) => { body += c; if (body.length > 512) req.destroy() })
    req.on('end', () => {
      let code = '', wallet = ''
      try { const b = JSON.parse(body); code = String(b.code ?? ''); wallet = String(b.wallet ?? '') } catch { /* bad body */ }
      void judge.claim(code, wallet).then((r) => out(200, r)).catch(() => out(502, { ok: false, reason: 'slow' }))
    })
    return
  }
  if (url.pathname.startsWith('/judge/') && fs.existsSync(path.join(DIST, 'judge.html'))) {
    return send(req, res, 200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' }, fs.readFileSync(path.join(DIST, 'judge.html')))
  }
  // the admin move's mailbox (lib/adminmove.ts): the phone posts its signed half, the old admin's side collects it
  if (url.pathname === '/api/approve' || url.pathname === '/api/approve/next') {
    const out = (status: number, body: unknown) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) }
    if (!approveRate.allow(ip)) return out(429, { ok: false, why: 'TOO_MANY' })
    if (url.pathname === '/api/approve/next') return out(200, { tx: moveBox.take(Date.now()) })
    if (req.method !== 'POST') return out(200, { listening: moveBox.listening(Date.now()) })
    let body = ''
    req.on('data', (c) => { body += c; if (body.length > 2048) req.destroy() })
    req.on('end', () => {
      let tx: unknown = null
      try { tx = JSON.parse(body).tx } catch { /* bad body */ }
      const r = moveBox.put(tx, Date.now())
      out(r.ok ? 200 : 400, r)
    })
    return
  }
  if (url.pathname === '/api/handle' && req.method === 'POST') {
    if (!claimRate.allow(ip)) { res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '60' }); return res.end(JSON.stringify({ ok: false, error: 'Too many tries. Wait a minute.' })) }
    let body = ''
    req.on('data', (c) => { body += c; if (body.length > 4096) req.destroy() })
    req.on('end', () => {
      let result
      try { result = handles.claim(JSON.parse(body), Math.floor(Date.now() / 1000)) } catch { result = { ok: false, error: 'Something was missing. Try again.' } }
      if (result.ok) publish({ ...state, handles: handles.all() })
      res.writeHead(result.ok ? 200 : 400, { 'content-type': 'application/json' })
      res.end(JSON.stringify(result))
    })
    return
  }
  if (url.pathname === '/rpc' && req.method === 'POST') {
    if (!rpcRate.allow(ip)) { res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '20' }); return res.end('{"error":"too many requests"}') }
    let body = ''
    req.on('data', (c) => { body += c; if (body.length > RPC_MAX_BODY) req.destroy() })
    req.on('end', () => {
      const ok = checkRpcBody(body)
      if (!ok.ok) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: ok.error })) }
      fetch(RPC_UPSTREAM, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(30_000) })
        .then(async (r) => { res.writeHead(r.status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(await r.text()) })
        .catch(() => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' }); res.end('{"error":"upstream"}') })
    })
    return
  }
  if (url.pathname.startsWith('/api/stats/') || url.pathname.startsWith('/api/export/')) {
    const limiter = url.pathname.startsWith('/api/export/') ? exportRate : statsRate
    if (!limiter.allow(ip)) { res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '60' }); return res.end(JSON.stringify({ error: 'Too many requests. Wait a minute.' })) }
    const r = stats.handle(url)!
    return send(req, res, r.status, { 'content-type': r.type, 'cache-control': r.status === 200 ? 'public, max-age=30' : 'no-store', 'access-control-allow-origin': '*' }, r.body)
  }
  if (url.pathname.startsWith('/proof/')) {
    const p = proofPath(url.pathname)
    if (!p || !statsRate.allow(ip)) { res.writeHead(p ? 429 : 404, { 'content-type': 'text/plain' }); return res.end(p ? 'too many requests' : 'not found') }
    fetch(`${KEEPER_URL}${p}`, { signal: AbortSignal.timeout(15_000) })
      .then(async (r) => {
        if (!r.ok) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found') }
        const body = Buffer.from(await r.arrayBuffer())
        // sealed files never change (the name is their fingerprint)
        res.writeHead(200, { 'content-type': 'application/gzip', 'content-disposition': `attachment; filename="${p.split('/').slice(2).join('-')}"`, 'cache-control': 'public, max-age=31536000, immutable', 'access-control-allow-origin': '*' })
        res.end(body)
      })
      .catch(() => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain' }); res.end('keeper unreachable') })
    return
  }
  if (url.pathname.startsWith('/card/')) {
    cards.handle(url.pathname, ip)
      .then((r) => { res.writeHead(r!.status, { 'content-type': r!.type, 'cache-control': r!.cache, 'access-control-allow-origin': '*' }); res.end(r!.body) })
      .catch((e) => { console.error(`card failed: ${`${e?.message ?? e}`.slice(0, 160)}`); if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' }); res.end('card failed') })
    return
  }
  if (url.pathname === ASSETLINKS_PATH) return send(req, res, 200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600', 'access-control-allow-origin': '*' }, assetLinksJson())
  if (url.pathname === '/robots.txt') return send(req, res, 200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' }, robotsTxt(String(req.headers.host ?? '')))
  if (url.pathname === '/sitemap.xml') return send(req, res, 200, { 'content-type': 'application/xml', 'cache-control': 'public, max-age=900' }, sitemapXml(String(req.headers.host ?? ''), history))
  if (url.pathname === '/healthz') { res.writeHead(200); return res.end('ok') }
  // the built app, with every unknown path falling back to index.html
  const file = path.join(DIST, path.normalize(url.pathname).replace(/^([/\\])+/, ''))
  // app.twofaced.fun (and /app paths anywhere) get the app; every other host gets the landing page
  const host = String(req.headers.host ?? '').toLowerCase()
  const page = host.startsWith('app.') || /^\/app(\/|\.html|$)/.test(url.pathname) ? 'app.html' : 'index.html'
  const target = url.pathname !== '/' && file.startsWith(DIST) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(DIST, page)
  if (!fs.existsSync(target)) { res.writeHead(503); return res.end('app not built') }
  const isHtml = target.endsWith('.html')
  const headers = { 'content-type': MIME[path.extname(target)] ?? 'application/octet-stream', 'cache-control': isHtml || url.pathname === '/app-version.json' ? 'no-cache' : url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=86400' }
  // shared player / round / board links get their own title and preview line; a round link with ?by=<wallet> (and every
  // player link) gets that player's share card as its picture
  const by = url.searchParams.get('by')
  const meta = page === 'app.html' && target.endsWith('app.html') ? metaFor(url.pathname, history, handles.all(), by) : null
  if (meta) return send(req, res, 200, headers, injectMeta(fs.readFileSync(target, 'utf8'), { url: `https://app.twofaced.fun${url.pathname}`, ...meta }))
  send(req, res, 200, headers, fs.readFileSync(target), target)
})).listen(PORT, '0.0.0.0', () => console.log(`web on :${PORT} (${NETWORK})`))

// a clean exit on Railway's stop signal (needs the process started directly with node, not through npm)
process.on('SIGTERM', () => { console.log('stop (SIGTERM)'); process.exit(0) })

// Telegram alerts (same bot as the keeper; off without TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID): the web watches the
// keeper, the keeper watches the web, and a web crash says so before Railway restarts it.
const notifier = notifierFromEnv()
const alert = (ev: { type: string; [k: string]: unknown }) => { const a = alertFor(ev, MARKETS.map((m) => m.name), `TWO FACED ${NETWORK}`); if (a) notifier?.notify(a) }
if (notifier) watchSite(process.env.KEEPER_HEALTH_URL || 'https://keeper-production-30228dc7.up.railway.app/', (r) => { console.log(`keeper ${r.state} (${r.downSeconds}s)`); alert({ type: 'site', name: 'keeper', ...r }) })
const die = async (e: unknown) => {
  const message = String((e as Error)?.stack ?? e).slice(0, 300)
  console.error(`crash: ${message}`)
  alert({ type: 'crash', name: 'web app', message })
  await notifier?.flush()
  process.exit(1)
}
process.on('uncaughtException', (e) => void die(e))
process.on('unhandledRejection', (e) => void die(e))
