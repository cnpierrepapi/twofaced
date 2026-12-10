import { test } from 'node:test'
import assert from 'node:assert/strict'
import { askDrip, wantsDrip, DRIP_SENT } from './drip.ts'

test('ask only on devnet, only once the balance is known, only under 0.05 SOL', () => {
  assert.equal(wantsDrip('devnet', 0), true)
  assert.equal(wantsDrip('devnet', 0.0499), true)
  assert.equal(wantsDrip('devnet', 0.05), false)
  assert.equal(wantsDrip('devnet', null), false)
  assert.equal(wantsDrip('mainnet', 0), false)
  assert.equal(wantsDrip(undefined, 0), false)
})

test('a sent drip says so in plain words', async () => {
  const fake = async (url: string, init: any) => {
    assert.equal(url, 'https://x/api/drip')
    assert.deepEqual(JSON.parse(init.body), { wallet: 'W1' })
    return { json: async () => ({ ok: true, sig: 's', lamports: 100_000_000 }) } as any
  }
  assert.deepEqual(await askDrip('https://x', 'W1', fake as any), { sent: true, message: DRIP_SENT })
  assert.equal(DRIP_SENT, 'We sent you 0.1 test SOL to play with.')
})

test('a refusal passes the server words through; "already has SOL" stays silent', async () => {
  const say = (body: unknown) => async () => ({ json: async () => body }) as any
  assert.deepEqual(await askDrip('', 'W', say({ ok: false, reason: 'dry', message: 'The free test SOL ran out. Get some at faucet.solana.com.' })), { sent: false, message: 'The free test SOL ran out. Get some at faucet.solana.com.' })
  assert.deepEqual(await askDrip('', 'W', say({ ok: false, reason: 'has_sol', message: '' })), { sent: false, message: '' })
})

test('the server unreachable: a calm line, never a crash', async () => {
  const down = async () => { throw new Error('Network request failed') }
  assert.deepEqual(await askDrip('', 'W', down as any), { sent: false, message: "Couldn't reach the free test SOL. Try again in a minute." })
})
