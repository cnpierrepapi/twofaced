// The play key (PLAN 16, his pick 7 Dec): a game key derived from one wallet message signature, so the wallet only
// ever signs a message and plain transfers (Phantom blocks rollup bets and token approvals). Money math keeps the play
// key at 0 or above Solana's minimum for a plain account, and every amount the wallet pays is known before it signs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Keypair, PublicKey, SystemProgram } from '@solana/web3.js'
import { NATIVE_MINT, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token'
import {
  FIRST_SETUP_LAMPORTS, firstSetupFor, RESERVE_LAMPORTS, TX_FEE_LAMPORTS, derivePlayKey, fundPlan, homePlan, loadPlayKey, playKeyMessage,
  savePlayKey, sweepPlan, takeOutTopUp,
} from './playkey.ts'
import { SHUTTLE_FEE_LAMPORTS } from './tx.ts'

const wallet = Keypair.generate().publicKey
const usdc = Keypair.generate().publicKey
const sig = (n: number) => Uint8Array.from({ length: 64 }, (_, i) => (i * 7 + n) % 256)

test('the message names the site, the wallet and the network, and says where not to sign it', () => {
  const m = playKeyMessage(wallet.toBase58(), 'devnet')
  assert.match(m, /app\.twofaced\.fun/)
  assert.match(m, new RegExp(wallet.toBase58()))
  assert.match(m, /devnet/)
  assert.match(m, /Only sign this on app\.twofaced\.fun/)
  assert.notEqual(m, playKeyMessage(wallet.toBase58(), 'mainnet'), 'devnet and mainnet keys differ')
  assert.doesNotMatch(m, /—/, 'no em dashes')
})

test('same signature, same play key; another signature, another key', async () => {
  const a = await derivePlayKey(sig(1)), b = await derivePlayKey(sig(1)), c = await derivePlayKey(sig(2))
  assert.ok(a.publicKey.equals(b.publicKey))
  assert.ok(!a.publicKey.equals(c.publicKey))
  assert.ok(PublicKey.isOnCurve(a.publicKey.toBytes()), 'a normal key, so every MagicBlock route works for it')
})

test('first add of SOL: the wallet sends the stake + one-time set-up + the reserve, minus what the play key holds', () => {
  const p = Keypair.generate().publicKey
  const plan = fundPlan({ wallet, playKey: p, currency: 'SOL', mint: NATIVE_MINT, units: 30_000_000n, first: true, playKeyLamports: 0n })
  assert.equal(plan.lamports, 30_000_000n + FIRST_SETUP_LAMPORTS + RESERVE_LAMPORTS)
  assert.equal(plan.ixs.length, 1)
  assert.ok(plan.ixs[0].programId.equals(SystemProgram.programId))
  const again = fundPlan({ wallet, playKey: p, currency: 'SOL', mint: NATIVE_MINT, units: 10_000_000n, first: false, playKeyLamports: RESERVE_LAMPORTS + 2_000_000n })
  assert.equal(again.lamports, 10_000_000n + SHUTTLE_FEE_LAMPORTS + TX_FEE_LAMPORTS - 2_000_000n, 'later add: stake + shuttle fee + tx fee, less the spare')
  const covered = fundPlan({ wallet, playKey: p, currency: 'SOL', mint: NATIVE_MINT, units: 1n, first: false, playKeyLamports: 50_000_000n })
  assert.equal(covered.lamports, 1n, 'never less than the stake itself: the stake always comes from the wallet')
})

test('first-add set-up follows the network: mainnet rent is about twice devnet\'s (650,240 vs 329,600 for an empty account, 7 Dec)', () => {
  assert.equal(firstSetupFor('devnet'), FIRST_SETUP_LAMPORTS)
  // measured on mainnet 7 Dec (crowd member 1's set-up: record, rollup hand-over, game account): 10,080,680
  assert.ok(firstSetupFor('mainnet') >= 10_080_680n * 11n / 10n, 'mainnet covers the measured set-up with 10% to spare')
  assert.ok(firstSetupFor('mainnet') <= 12_000_000n, 'and no more than that: what the wallet sends up front stays close to the real cost')
  const p = Keypair.generate().publicKey
  const plan = fundPlan({ wallet, playKey: p, currency: 'SOL', mint: NATIVE_MINT, units: 1_000_000n, first: true, playKeyLamports: 0n, network: 'mainnet' })
  assert.equal(plan.lamports, 1_000_000n + firstSetupFor('mainnet') + RESERVE_LAMPORTS)
})

test('adding USDC: the tokens go to the play key\'s USDC account (made if missing), SOL only for fees', () => {
  const p = Keypair.generate().publicKey
  const plan = fundPlan({ wallet, playKey: p, currency: 'USDC', mint: usdc, units: 5_000_000n, first: false, playKeyLamports: 0n })
  assert.equal(plan.lamports, SHUTTLE_FEE_LAMPORTS + TX_FEE_LAMPORTS + RESERVE_LAMPORTS)
  const progs = plan.ixs.map((i) => i.programId.toBase58())
  assert.equal(progs[0], SystemProgram.programId.toBase58())
  const t = plan.ixs[plan.ixs.length - 1]
  assert.ok(t.programId.equals(TOKEN_PROGRAM_ID))
  assert.ok(t.keys[0].pubkey.equals(getAssociatedTokenAddressSync(usdc, wallet)))
  assert.ok(t.keys[1].pubkey.equals(getAssociatedTokenAddressSync(usdc, p)))
  assert.ok(t.keys[2].pubkey.equals(wallet) && t.keys[2].isSigner)
  assert.equal(Buffer.from(t.data).readBigUInt64LE(1), 5_000_000n)
})

test('taking out: the wallet tops up only the fee the play key is short of', () => {
  const need = SHUTTLE_FEE_LAMPORTS + 2n * TX_FEE_LAMPORTS + RESERVE_LAMPORTS
  assert.equal(takeOutTopUp(0n), need)
  assert.equal(takeOutTopUp(RESERVE_LAMPORTS), need - RESERVE_LAMPORTS)
  assert.equal(takeOutTopUp(need + 1n), 0n)
})

test('home: what landed in the play key goes to the wallet (SOL plain, USDC to the wallet\'s account)', () => {
  const pk = Keypair.generate().publicKey
  const sol = homePlan({ playKey: pk, wallet, currency: 'SOL', mint: NATIVE_MINT, units: 7n })
  assert.equal(sol.length, 1)
  assert.ok(sol[0].programId.equals(SystemProgram.programId))
  assert.ok(sol[0].keys[0].pubkey.equals(pk) && sol[0].keys[0].isSigner && sol[0].keys[1].pubkey.equals(wallet))
  const u = homePlan({ playKey: pk, wallet, currency: 'USDC', mint: usdc, units: 9n })
  const t = u[u.length - 1]
  assert.ok(t.keys[0].pubkey.equals(getAssociatedTokenAddressSync(usdc, pk)) && t.keys[1].pubkey.equals(getAssociatedTokenAddressSync(usdc, wallet)))
  assert.ok(t.keys[2].pubkey.equals(pk))
})

test('send everything home: tokens to the wallet, then all SOL less the fee, leaving exactly 0; token accounts stay', () => {
  const pk = Keypair.generate().publicKey
  const ixs = sweepPlan({ playKey: pk, wallet, lamports: 4_000_000n, tokens: [{ mint: usdc, units: 3n }, { mint: NATIVE_MINT, units: 0n }] })
  const last = ixs[ixs.length - 1]
  assert.ok(last.programId.equals(SystemProgram.programId))
  assert.equal(Buffer.from(last.data).readBigUInt64LE(4), 4_000_000n - TX_FEE_LAMPORTS)
  assert.equal(ixs.filter((i) => i.programId.equals(TOKEN_PROGRAM_ID) && i.data[0] === 9).length, 0, 'no closes: a take-out needs them')
  assert.equal(ixs.filter((i) => i.programId.equals(TOKEN_PROGRAM_ID) && i.data[0] === 3).length, 1, 'one token transfer (USDC 3)')
  assert.deepEqual(sweepPlan({ playKey: pk, wallet, lamports: TX_FEE_LAMPORTS, tokens: [] }), [], 'nothing worth a fee')
})

test('a missing play key token account adds its deposit to what the wallet sends', () => {
  const p = Keypair.generate().publicKey
  const a = fundPlan({ wallet, playKey: p, currency: 'SOL', mint: NATIVE_MINT, units: 10n, first: false, playKeyLamports: 0n })
  const b = fundPlan({ wallet, playKey: p, currency: 'SOL', mint: NATIVE_MINT, units: 10n, first: false, playKeyLamports: 0n, extraLamports: 1_500_000n })
  assert.equal(b.lamports - a.lamports, 1_500_000n)
  assert.equal(takeOutTopUp(0n, 1_500_000n) - takeOutTopUp(0n), 1_500_000n)
})

test('the play key is kept per wallet and network in the tab, and a broken entry is ignored', () => {
  const mem = new Map<string, string>()
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) }
  const k = Keypair.generate()
  savePlayKey(store, 'devnet', wallet.toBase58(), k)
  assert.ok(loadPlayKey(store, 'devnet', wallet.toBase58())?.publicKey.equals(k.publicKey))
  assert.equal(loadPlayKey(store, 'mainnet', wallet.toBase58()), null)
  mem.set([...mem.keys()][0], '[1,2,3]')
  assert.equal(loadPlayKey(store, 'devnet', wallet.toBase58()), null)
  savePlayKey(store, 'devnet', wallet.toBase58(), null)
  assert.equal(mem.size, 0)
})
