// The app reads the CoinGecko tables (7 Dec): fresh "table" addresses, and every number the keeper reported on the
// round (line, pool, category caps, close top 3, snapshot fingerprints, refund reason). Accounts are built with the
// program's own layout (the IDL), so a field in the wrong place fails here, not on the live site.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Buffer } from 'buffer'
import { PublicKey } from '@solana/web3.js'
import anchor from '@anchor-lang/core' // the whole module: Node 22 can't see BN as a named export, Node 24 can
import { PROGRAM_ID, coder, decodeBet, decodeReveal, decodeRound, poolPda, slotPda, betPda } from './game.ts'

const { BN } = anchor

const KEY = (n: number) => new PublicKey(Buffer.alloc(32, n))
const ZERO = new PublicKey(Buffer.alloc(32))
const NATIVE = new PublicKey('So11111111111111111111111111111111111111112')
const TEST_USDC = new PublicKey('HtpQsMBC48XspTJkHMMwrhieCmXVK7Q1sEm1oG5Rz2rk')
const SKR = new PublicKey('SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3')
const hash = (n: number) => Array.from({ length: 32 }, () => n)

function slot(o: Record<string, unknown> = {}) {
  const roster = Array.from({ length: 32 }, (_, i) => ({
    player: i < 3 ? KEY(i + 1) : ZERO, call: i < 3 ? 1 + (i % 2) : 0,
    challenges: [{ target: 1, says_lie: 1 }, { target: 255, says_lie: 0 }, { target: 255, says_lie: 0 }],
    challenge_count: i === 0 ? 1 : 0, paid: false,
  }))
  return {
    slot_id: 8, market: 2, slot_index: 0, bump: 254, status: { Settled: {} }, round_number: 14n,
    open_ts: 1000n, lock_ts: 1300n, close_ts: 1600n, lock_a: 0n, close_a: 0n,
    visible_up: 3_000_000n, visible_down: 1_000_000n, player_count: 3, roster,
    result: 1, real_up: 2_000_000n, real_down: 2_000_000n, fee: 120_000n, dust: 0n, paid_count: 0, mint: NATIVE,
    min_bet: 1n, max_bet: 18446744073709551615n, line: 0n, subject: KEY(9), lock_b: 0n, close_b: 0n,
    close_top: [KEY(7), KEY(9), KEY(8)], close_top_count: 3, open_hash: hash(0), lock_hash: hash(0xab), close_hash: hash(0xcd), void_reason: 0,
    ...o,
  }
}
// the coder wants BN for 64-bit numbers; the tests write them as bigint
const bn = (v: unknown): unknown => typeof v === 'bigint' ? new BN(v.toString()) : Array.isArray(v) ? v.map(bn)
  : v && typeof v === 'object' && !(v instanceof PublicKey) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, bn(x)])) : v
// the coder's own encode() writes into a fixed 1,000-byte buffer (a table is 1,719), so use its layout directly
async function enc(name: string, v: unknown) {
  const buf = Buffer.alloc(8192)
  const len = (coder as any).accountLayouts.get(name).layout.encode(bn(v), buf)
  return Buffer.concat([coder.accountDiscriminator(name), buf.subarray(0, len)])
}

test('tables live at the "table" seed; pools and bets follow the table', () => {
  const u16 = Buffer.alloc(2); u16.writeUInt16LE(25)
  const want = PublicKey.findProgramAddressSync([Buffer.from('table'), u16], PROGRAM_ID)[0]
  assert.ok(slotPda(25).equals(want))
  assert.ok(poolPda(25).equals(PublicKey.findProgramAddressSync([Buffer.from('pool'), want.toBuffer()], PROGRAM_ID)[0]))
  assert.ok(betPda(25, KEY(1)).equals(PublicKey.findProgramAddressSync([Buffer.from('bet'), want.toBuffer(), KEY(1).toBuffer()], PROGRAM_ID)[0]))
})

test('a Crown table decodes: pool named at lock, close top 3, fingerprints (empty = null)', async () => {
  const r = decodeRound(8, await enc('RoundSlot', slot()))
  assert.equal(r.market, 2)
  assert.equal(r.currency, 'SOL')
  assert.equal(r.status, 'settled')
  assert.equal(r.round, 14)
  assert.equal(r.players.length, 3)
  assert.deepEqual(r.players[0].challenges, [{ target: 1, saysLie: true }])
  assert.equal(r.visibleUp, 0.003)
  assert.equal(r.facts.subject, KEY(9).toBase58())
  assert.deepEqual(r.facts.closeTop, [KEY(7), KEY(9), KEY(8)].map((k) => k.toBase58()))
  assert.deepEqual(r.facts.hashes, { open: null, lock: 'ab'.repeat(32), close: 'cd'.repeat(32) })
  assert.equal(r.facts.voidReason, 0)
})

test('an OVER/UNDER table decodes its line and count; no pool named means null', async () => {
  const r = decodeRound(20, await enc('RoundSlot', slot({ slot_id: 20, market: 0, subject: ZERO, close_top: [ZERO, ZERO, ZERO], close_top_count: 0, line: 2346n, close_a: 2512n, mint: TEST_USDC })))
  assert.equal(r.currency, 'USDC')
  // an SKR table (set 2, mainnet) decodes as SKR
  assert.equal(decodeRound(40, await enc('RoundSlot', slot({ slot_id: 40, mint: SKR }))).currency, 'SKR')
  // a mint the game doesn't know is a mistake, not quietly USDC
  await assert.rejects(async () => decodeRound(20, await enc('RoundSlot', slot({ slot_id: 20, mint: KEY(5) }))), /unknown stake mint/)
  assert.equal(r.facts.line, 2346)
  assert.equal(r.facts.closeA, 2512)
  assert.equal(r.facts.subject, null)
  assert.deepEqual(r.facts.closeTop, [])
})

test('a race table decodes both category caps at lock and close, and a refund reason', async () => {
  const r = decodeRound(16, await enc('RoundSlot', slot({ slot_id: 16, market: 4, subject: ZERO, close_top_count: 0, result: 3, void_reason: 4,
    lock_a: 1_705_607_760n, lock_b: 2_516_077_298n, close_a: 1_712_000_000n, close_b: 2_520_000_000n })))
  assert.deepEqual([r.facts.lockA, r.facts.lockB, r.facts.closeA, r.facts.closeB], [1_705_607_760, 2_516_077_298, 1_712_000_000, 2_520_000_000])
  assert.equal(r.facts.voidReason, 4)
})

test('a reveal keeps the facts next to every real bet', async () => {
  const r = decodeRound(8, await enc('RoundSlot', slot()))
  const z = (n: number) => Array.from({ length: 32 }, () => n)
  const pool = await enc('Pool', {
    slot: slotPda(8), bump: 1, round_number: 14n, real_side: [2, 1, 2, ...z(0).slice(3)], amount: [1_000_000n, 2_000_000n, 1_000_000n, ...z(0).slice(3).map(BigInt)],
    pending_up: 0n, pending_down: 0n, pending_count: 0, profit: z(0).map(BigInt), final_payout: [0n, 3_880_000n, 0n, ...z(0).slice(3).map(BigInt)],
    challenge_right: Array.from({ length: 32 }, () => [1, 0, 0]), challenge_moved: Array.from({ length: 32 }, () => [0n, 0n, 0n]),
  })
  const v = decodeReveal(r, pool, 1700)
  assert.deepEqual(v.facts, r.facts)
  assert.deepEqual(v.players.map((p) => [p.realSide, p.amount, p.payout]), [[2, 0.001, 0], [1, 0.002, 0.00388], [2, 0.001, 0]])
  assert.deepEqual(v.players[0].challengeRight, [true])
})

test('your own bet (readable only with your sign-in): real side and amount, in the table currency', async () => {
  const data = await enc('Bet', { slot: slotPda(8), player: KEY(1), round_number: 14n, index: 2, call: 2, real_side: 1, amount: 500_000_000n, bump: 255 })
  assert.deepEqual(decodeBet(data, 'SOL'), { round: 14, seat: 2, call: 2, realSide: 1, amount: 0.5 })
  assert.equal(decodeBet(data, 'USDC').amount, 500)
})
