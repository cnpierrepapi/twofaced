import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import nacl from 'tweetnacl'
import { Keypair } from '@solana/web3.js'
import { HandleStore, handleMessage } from './handles.ts'

const NOW = 1_796_460_000
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tf-handles-')), 'handles.json')
function signed(kp: Keypair, handle: string, issued = NOW) {
  const msg = new TextEncoder().encode(handleMessage(handle, kp.publicKey.toBase58(), issued))
  return { wallet: kp.publicKey.toBase58(), handle, issued, signature: Buffer.from(nacl.sign.detached(msg, kp.secretKey)).toString('base64') }
}

test('the message says what signing does, in plain words', () => {
  const m = handleMessage('kate', 'W', NOW)
  assert.match(m, /kate/)
  assert.match(m, /can't move funds/i)
})

test('a valid signature saves the handle, and it survives a restart', () => {
  const file = tmp()
  const kp = Keypair.generate()
  const s = new HandleStore(file)
  assert.deepEqual(s.claim(signed(kp, 'degen_kate'), NOW), { ok: true, handle: 'degen_kate' })
  assert.equal(s.all()[kp.publicKey.toBase58()], 'degen_kate')
  assert.equal(new HandleStore(file).all()[kp.publicKey.toBase58()], 'degen_kate')
})

test('a signature from another wallet is refused', () => {
  const s = new HandleStore(tmp())
  const kp = Keypair.generate(), other = Keypair.generate()
  const req = { ...signed(other, 'kate'), wallet: kp.publicKey.toBase58() }
  assert.equal(s.claim(req, NOW).ok, false)
  assert.equal(s.all()[kp.publicKey.toBase58()], undefined)
})

test('a tampered handle (signed one name, asked for another) is refused', () => {
  const s = new HandleStore(tmp())
  const kp = Keypair.generate()
  assert.equal(s.claim({ ...signed(kp, 'kate'), handle: 'admin_kate' }, NOW).ok, false)
})

test('a taken handle is refused, ignoring upper/lower case', () => {
  const s = new HandleStore(tmp())
  const a = Keypair.generate(), b = Keypair.generate()
  assert.equal(s.claim(signed(a, 'Kate'), NOW).ok, true)
  const r = s.claim(signed(b, 'kATE'), NOW)
  assert.equal(r.ok, false)
  assert.equal((r as any).error, 'That handle is taken')
})

test('bad length or characters are refused with the rule', () => {
  const s = new HandleStore(tmp())
  const kp = Keypair.generate()
  for (const h of ['ab', 'a'.repeat(17), 'has space', 'emoji😀', 'dash-name', '']) {
    const r = s.claim(signed(kp, h), NOW)
    assert.equal(r.ok, false, h)
    assert.equal((r as any).error, 'Use 3 to 16 letters, numbers or _')
  }
})

test('reserved names are refused', () => {
  const s = new HandleStore(tmp())
  for (const h of ['twofaced', 'Admin', 'keeper', 'support']) assert.equal(s.claim(signed(Keypair.generate(), h), NOW).ok, false, h)
})

test('an old or future-dated signature is refused (no replays)', () => {
  const s = new HandleStore(tmp())
  const kp = Keypair.generate()
  assert.equal(s.claim(signed(kp, 'kate', NOW - 601), NOW).ok, false)
  assert.equal(s.claim(signed(kp, 'kate', NOW + 601), NOW).ok, false)
  assert.equal(s.claim(signed(kp, 'kate', NOW - 30), NOW).ok, true)
})

test('changing your handle frees the old one', () => {
  const s = new HandleStore(tmp())
  const a = Keypair.generate(), b = Keypair.generate()
  assert.equal(s.claim(signed(a, 'kate'), NOW).ok, true)
  assert.equal(s.claim(signed(a, 'kate2'), NOW).ok, true)
  assert.equal(s.all()[a.publicKey.toBase58()], 'kate2')
  assert.equal(s.claim(signed(b, 'kate'), NOW).ok, true)
})

test('garbage input never throws', () => {
  const s = new HandleStore(tmp())
  for (const bad of [{}, { wallet: 'x', handle: 'kate', issued: NOW, signature: '!!' }, { wallet: 1, handle: null } as any]) {
    assert.equal(s.claim(bad as any, NOW).ok, false)
  }
})
