// The devnet drip: 0.1 test SOL from the drip wallet to a player who connects with almost none, so judges and new
// players can play without hunting for a faucet. His ask 10 Dec; limits are mine (agreed): one per wallet ever,
// 3 per IP per day, 30 per day, devnet only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Keypair } from '@solana/web3.js'
import { Drip, DEVNET_GENESIS, DRIP_LAMPORTS, type DripDeps } from './drip.ts'

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'drip-')), 'drip.json')
const W = () => Keypair.generate().publicKey.toBase58()

function setup(o: Partial<DripDeps> & { balances?: Record<string, bigint>; pot?: bigint } = {}) {
  const sent: { to: string; lamports: bigint }[] = []
  const balances = o.balances ?? {}
  let pot = o.pot ?? 10_000_000_000n
  let clock = Date.UTC(2026, 11, 10, 12)
  const deps: DripDeps = {
    network: 'devnet',
    file: o.file ?? tmp(),
    genesis: async () => DEVNET_GENESIS,
    balance: async (w) => balances[w] ?? 0n,
    potBalance: async () => pot,
    send: async (to, lamports) => { sent.push({ to, lamports }); pot -= lamports + 5000n; return `sig${sent.length}` },
    now: () => clock,
    ...o,
  }
  return { d: new Drip(deps), deps, sent, tick: (ms: number) => { clock += ms } }
}

test('sends exactly 0.1 SOL to a new wallet with almost no SOL', async () => {
  const { d, sent } = setup()
  const w = W()
  const r = await d.give(w, '1.1.1.1')
  assert.equal(r.ok, true)
  assert.deepEqual(sent, [{ to: w, lamports: DRIP_LAMPORTS }])
  assert.equal(DRIP_LAMPORTS, 100_000_000n)
})

test('a wallet that already has 0.05 SOL or more gets nothing (no error shown)', async () => {
  const w = W()
  const { d, sent } = setup({ balances: { [w]: 50_000_000n } })
  const r = await d.give(w, '1.1.1.1')
  assert.deepEqual(r, { ok: false, reason: 'has_sol', message: '' })
  assert.equal(sent.length, 0)
})

test('one drip per wallet, ever, even after the server restarts', async () => {
  const t = setup()
  const w = W()
  assert.equal((await t.d.give(w, '1.1.1.1')).ok, true)
  const again = await t.d.give(w, '2.2.2.2')
  assert.equal(again.ok === false && again.reason, 'already')
  const restarted = new Drip(t.deps)
  const third = await restarted.give(w, '3.3.3.3')
  assert.equal(third.ok === false && third.reason, 'already')
  assert.equal(t.sent.length, 1)
})

test('3 per IP per day, then the next day it opens again', async () => {
  const t = setup()
  for (let i = 0; i < 3; i++) assert.equal((await t.d.give(W(), '9.9.9.9')).ok, true)
  const r = await t.d.give(W(), '9.9.9.9')
  assert.equal(r.ok === false && r.reason, 'ip_limit')
  t.tick(24 * 3600_000)
  assert.equal((await t.d.give(W(), '9.9.9.9')).ok, true)
})

test('30 per day in total, across all visitors', async () => {
  const t = setup()
  for (let i = 0; i < 30; i++) assert.equal((await t.d.give(W(), `10.0.0.${i}`)).ok, true)
  const r = await t.d.give(W(), '10.0.1.1')
  assert.equal(r.ok === false && r.reason, 'daily_cap')
  assert.match(r.ok === false ? r.message : '', /faucet\.solana\.com/)
})

test('when the drip wallet runs dry it says so and points to the faucet', async () => {
  const t = setup({ pot: 50_000_000n })
  const r = await t.d.give(W(), '1.1.1.1')
  assert.equal(r.ok === false && r.reason, 'dry')
  assert.match(r.ok === false ? r.message : '', /ran out.*faucet\.solana\.com/)
  assert.equal(t.sent.length, 0)
})

test('never on mainnet, and never when the RPC is not devnet', async () => {
  const a = setup({ network: 'mainnet' })
  const r1 = await a.d.give(W(), '1.1.1.1')
  assert.equal(r1.ok === false && r1.reason, 'not_devnet')
  const b = setup({ genesis: async () => '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' })
  const r2 = await b.d.give(W(), '1.1.1.1')
  assert.equal(r2.ok === false && r2.reason, 'not_devnet')
  assert.equal(a.sent.length + b.sent.length, 0)
})

test('a bad address is refused', async () => {
  const t = setup()
  const r = await t.d.give('not-a-wallet', '1.1.1.1')
  assert.equal(r.ok === false && r.reason, 'bad_wallet')
})

test('two taps at once from the same wallet send only once', async () => {
  const t = setup()
  const w = W()
  const [a, b] = await Promise.all([t.d.give(w, '1.1.1.1'), t.d.give(w, '1.1.1.1')])
  assert.equal([a, b].filter((x) => x.ok).length, 1)
  assert.equal(t.sent.length, 1)
})

test('a send that fails does not use up the wallet (it can try again)', async () => {
  let fail = true
  const t = setup({ send: async () => { if (fail) throw new Error('blockhash not found'); return 'sigX' } })
  const w = W()
  const r = await t.d.give(w, '1.1.1.1')
  assert.equal(r.ok === false && r.reason, 'error')
  fail = false
  assert.equal((await t.d.give(w, '1.1.1.1')).ok, true)
})
