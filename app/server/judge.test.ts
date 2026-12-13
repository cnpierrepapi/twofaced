// Tests first (13 Dec): the judges' link. Five wallets get 0.02 SOL each to play a real round, until 22 Dec; then what is
// left goes home. The link's code and the pot's key are made on the server and never leave it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Keypair, PublicKey } from '@solana/web3.js'
import { JUDGE, JudgePass, type JudgeDeps } from './judge.ts'

const HOUR = 3_600_000, T0 = Date.UTC(2026, 11, 14, 12)
const wallet = () => Keypair.generate().publicKey.toBase58()
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tf-judge-')), 'judge.json')
function setup(o: Partial<JudgeDeps> & { pot?: bigint; file?: string } = {}) {
  const c = { pot: o.pot ?? 102_000_000n, now: T0, sent: [] as { to: string; lamports: bigint }[], landed: new Set<string>(), failBefore: false, failAfter: false, n: 0 }
  const deps: JudgeDeps = {
    file: o.file ?? tmp(), rightNetwork: async () => true,
    balance: async () => c.pot,
    sign: async (_k, to, lamports) => ({ sig: `sig${++c.n}`, raw: new Uint8Array(Buffer.from(JSON.stringify({ to, lamports: String(lamports), sig: `sig${c.n}` }))) }),
    send: async (raw) => {
      if (c.failBefore) throw new Error('network')
      const t = JSON.parse(Buffer.from(raw).toString()); c.sent.push({ to: t.to, lamports: BigInt(t.lamports) }); c.pot -= BigInt(t.lamports) + 5000n; c.landed.add(t.sig)
      if (c.failAfter) throw new Error('timed out')
    },
    status: async (sig) => (c.landed.has(sig) ? 'landed' : 'unknown'),
    now: () => c.now, ...o,
  }
  return { c, deps, j: new JudgePass(deps) }
}
const give = async (j: JudgePass, w = wallet(), code = j.code) => j.claim(code, w)

test('what he agreed: 0.02 SOL each, 5 judges, ends with 22 December, the rest goes to his phone wallet', () => {
  assert.equal(JUDGE.lamports, 20_000_000n); assert.equal(JUDGE.places, 5)
  assert.equal(new Date(JUDGE.until).toISOString(), '2026-12-23T00:00:00.000Z')
  assert.equal(JUDGE.home, '4LcUop4Pz8FV5CV4BrK8SHqNwbDGxQHyAH3ujqcZyNUo')
})

test('a judge gets 0.02 SOL once, and the count goes down', async () => {
  const { j, c } = setup(), w = wallet()
  const r = await give(j, w)
  assert.equal(r.ok, true); assert.deepEqual(c.sent, [{ to: w, lamports: 20_000_000n }])
  assert.equal((await j.view(j.code))!.left, 4)
  const again = await give(j, w)
  assert.equal(again.ok, true, 'a second tap shows it was sent, it does not scold'); assert.equal(c.sent.length, 1)
})

test('five get it, the sixth is told they are gone; the pot covers all five', async () => {
  const { j, c } = setup()
  for (let i = 0; i < 5; i++) assert.equal((await give(j)).ok, true, `judge ${i + 1}`)
  const r = await give(j)
  assert.equal(r.ok, false); if (!r.ok) assert.equal(r.reason, 'used_up')
  assert.equal(c.sent.length, 5); assert.equal((await j.view(j.code))!.state, 'used_up')
})

test('wrong link: says nothing about the pass, sends nothing', async () => {
  const { j, c } = setup()
  for (const code of ['', 'x', j.code.slice(0, -1), j.code + 'a', j.code.toLowerCase() === j.code ? j.code.toUpperCase() : j.code.toLowerCase()]) {
    assert.equal(await j.view(code), null)
    const r = await give(j, wallet(), code); assert.equal(r.ok, false); if (!r.ok) assert.equal(r.reason, 'bad_link')
  }
  assert.equal(c.sent.length, 0); assert.ok(j.code.length >= 20)
})

test('bad addresses get nothing: typos, an Ethereum address, a program address', async () => {
  const { j, c } = setup(), pda = PublicKey.findProgramAddressSync([Buffer.from('x')], Keypair.generate().publicKey)[0].toBase58()
  for (const w of ['', 'hello', '0x83722Dc94b0710B20fc655a1D94E2b1846e1ae06', pda, wallet().slice(0, 20)]) { const r = await give(j, w); assert.equal(r.ok, false); if (!r.ok) assert.equal(r.reason, 'bad_wallet') }
  assert.equal(c.sent.length, 0)
})

test('two taps at once, or ten wallets at once, never pay twice or past five', async () => {
  const a = setup(), w = wallet()
  await Promise.all([give(a.j, w), give(a.j, w), give(a.j, w)]); assert.equal(a.c.sent.length, 1)
  const b = setup(); await Promise.all(Array.from({ length: 10 }, () => give(b.j))); assert.equal(b.c.sent.length, 5)
})

test('the send timed out but landed: the next tap finds it, no second payment', async () => {
  const { j, c } = setup(), w = wallet()
  c.failAfter = true
  assert.equal((await give(j, w)).ok, true, 'it looks on the chain before calling it a failure')
  c.failAfter = false; assert.equal((await give(j, w)).ok, true); assert.equal(c.sent.length, 1)
})

test('the send never landed: told to wait, then it can be tried again and keeps its place', async () => {
  const { j, c } = setup(), w = wallet()
  c.failBefore = true
  const r = await give(j, w); assert.equal(r.ok, false); if (!r.ok) assert.equal(r.reason, 'slow')
  c.failBefore = false
  const soon = await give(j, w); assert.equal(soon.ok, false, 'the first one could still land'); assert.equal(c.sent.length, 0)
  c.now += 3 * 60_000
  assert.equal((await give(j, w)).ok, true); assert.equal(c.sent.length, 1); assert.equal((await j.view(j.code))!.left, 4)
})

test('not funded yet, or the wrong network: nothing is sent and no place is used', async () => {
  const dry = setup({ pot: 10_000_000n }); const r = await give(dry.j)
  assert.equal(r.ok, false); if (!r.ok) assert.equal(r.reason, 'dry')
  assert.equal((await dry.j.view(dry.j.code))!.left, 5); assert.equal((await dry.j.view(dry.j.code))!.state, 'dry')
  const wrong = setup({ rightNetwork: async () => false }); assert.equal((await give(wrong.j)).ok, false); assert.equal(wrong.c.sent.length, 0)
})

test('a restart keeps the link, the key and who already got it', async () => {
  const file = tmp(), a = setup({ file }), w = wallet()
  await give(a.j, w)
  const b = setup({ file })
  assert.equal(b.j.code, a.j.code); assert.equal(b.j.address, a.j.address); assert.equal((await b.j.view(b.j.code))!.left, 4)
  await give(b.j, w); assert.equal(b.c.sent.length, 0)
})

test('a damaged file stops it, it never makes a new key over a pot with money in it', () => {
  const file = tmp(); fs.writeFileSync(file, '{"code":"abc"')
  assert.throws(() => setup({ file }))
  assert.equal(fs.readFileSync(file, 'utf8'), '{"code":"abc"')
})

test('after 22 December: no more claims, and everything left goes home exactly once', async () => {
  const { j, c } = setup()
  await give(j); assert.equal(await j.sendHome(), false, 'not before the end'); assert.equal(c.sent.length, 1)
  c.now = JUDGE.until + HOUR
  const r = await give(j); assert.equal(r.ok, false); if (!r.ok) assert.equal(r.reason, 'over')
  const left = c.pot
  assert.equal(await j.sendHome(), true); assert.deepEqual(c.sent[1], { to: JUDGE.home, lamports: left - 5000n }); assert.equal(c.pot, 0n)
  assert.equal(await j.sendHome(), false); assert.equal(c.sent.length, 2)
})

test('what the page sees holds no key and no wallet addresses', async () => {
  const { j, deps } = setup(), w = wallet(); await give(j, w)
  const s = JSON.stringify(await j.view(j.code)); assert.ok(!s.includes(w))
  const saved = JSON.parse(fs.readFileSync(deps.file, 'utf8')); assert.ok(!s.includes(String(saved.key.slice(0, 8)))); assert.ok(!s.includes(j.code))
})
