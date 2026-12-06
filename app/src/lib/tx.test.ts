// What the wallet flow sends (built from the IDL, no network): the same account lists the keeper and the 5 Dec devnet
// rehearsal used, amounts turned into base units without float errors, the first-add plan, and the shuttle add / take-out /
// recover plans per currency (the money flow tested on devnet 6 Dec).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Keypair, PublicKey, SystemProgram } from '@solana/web3.js'
import { ASSOCIATED_TOKEN_PROGRAM_ID, NATIVE_MINT, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token'
import {
  EPHEMERAL_SPL_TOKEN_PROGRAM_ID, DELEGATION_PROGRAM_ID, deriveShuttleAta, deriveShuttleEphemeralAta, deriveShuttleWalletAta, deriveVault, deriveVaultAta,
} from '@magicblock-labs/ephemeral-rollups-sdk'
import { PROGRAM_ID, betPda, profilePda, slotPda } from './game.ts'
import {
  SHUTTLE_FEE_LAMPORTS, SHUTTLE_META_SIZE, challengeIx, depositPlan, joinIxs, parseShuttleMeta, placeBetIxs, recoverPlan, shuttleAddPlan,
  shuttleOutPlan, toUnits,
} from './tx.ts'

const me = Keypair.generate().publicKey
const USDC = new PublicKey('HtpQsMBC48XspTJkHMMwrhieCmXVK7Q1sEm1oG5Rz2rk')

test('amounts typed in the app become exact base units (no float drift), bad input is refused', () => {
  assert.equal(toUnits('0.1', 'SOL'), 100_000_000n)
  assert.equal(toUnits('0.3', 'SOL'), 300_000_000n) // 0.1 + 0.2 style float traps
  assert.equal(toUnits('1', 'USDC'), 1_000_000n)
  assert.equal(toUnits('29.10', 'USDC'), 29_100_000n)
  assert.equal(toUnits('0.000000001', 'SOL'), 1n)
  assert.equal(toUnits('.5', 'SOL'), 500_000_000n)
  for (const bad of ['', 'abc', '-1', '0.0000000001', '1e3', '1.2.3']) assert.equal(toUnits(bad, 'SOL'), null, bad)
  assert.equal(toUnits('0.0000001', 'USDC'), null, 'USDC has 6 decimals')
})

test('place a bet: place_bet + protect_bet, signed by the player alone, into the table\'s own token account', () => {
  const ixs = placeBetIxs({ player: me, slotId: 12, mint: NATIVE_MINT, call: 1, real: 2, amount: 10_000_000n })
  assert.equal(ixs.length, 2)
  for (const ix of ixs) assert.ok(ix.programId.equals(PROGRAM_ID))
  const keys = ixs[0].keys
  assert.deepEqual(keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58()), [me.toBase58()])
  const has = (p: PublicKey) => keys.some((k) => k.pubkey.equals(p))
  assert.ok(has(slotPda(12)) && has(betPda(12, me)))
  assert.ok(has(getAssociatedTokenAddressSync(NATIVE_MINT, me, true)), 'player wrapped-SOL account')
  assert.ok(has(getAssociatedTokenAddressSync(NATIVE_MINT, slotPda(12), true)), 'the table escrow')
  assert.ok(has(TOKEN_PROGRAM_ID))
  // data: discriminator + call + real + amount (u64 LE)
  assert.deepEqual([...ixs[0].data.subarray(8, 10)], [1, 2])
  assert.equal(ixs[0].data.readBigUInt64LE(10), 10_000_000n)
})

test('call-out: one instruction, the player signs, target index and LIAR/HONEST in the data', () => {
  const ix = challengeIx({ player: me, slotId: 3, target: 7, saysLie: true })
  assert.deepEqual(ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner]), [[me.toBase58(), true], [slotPda(3).toBase58(), false]])
  assert.deepEqual([...ix.data.subarray(8)], [7, 1])
})

test('first visit: create + delegate the player record at the "player" seed', () => {
  const ixs = joinIxs(me)
  assert.equal(ixs.length, 2)
  assert.ok(ixs[0].keys.some((k) => k.pubkey.equals(profilePda(me))))
  assert.ok(ixs[1].keys.some((k) => k.pubkey.equals(DELEGATION_PROGRAM_ID)))
})

test('FIRST add of SOL (legacy, no shuttle fee): wrap (send lamports + sync) then move into the game, one signature; set-up steps only when missing', () => {
  const fresh = depositPlan({ owner: me, mint: NATIVE_MINT, amount: 50_000_000n, eataExists: false, eataDelegated: false })
  const names = fresh.map((s) => s.what)
  assert.deepEqual(names, ['token account', 'wrap SOL', 'sync', 'game account', 'move in', 'hand to the rollup'])
  const wrap = fresh.find((s) => s.what === 'wrap SOL')!.ix
  assert.ok(wrap.programId.equals(SystemProgram.programId))
  // a returning player whose game account is already on the rollup: just top up (no re-delegation)
  const again = depositPlan({ owner: me, mint: NATIVE_MINT, amount: 1n, eataExists: true, eataDelegated: true })
  assert.deepEqual(again.map((s) => s.what), ['token account', 'wrap SOL', 'sync', 'move in'])
  for (const s of again) assert.ok(!s.ix.keys.some((k) => k.isSigner && !k.pubkey.equals(me)), 'only the owner signs')
  // USDC: no wrapping
  assert.deepEqual(depositPlan({ owner: me, mint: USDC, amount: 1n, eataExists: true, eataDelegated: false }).map((s) => s.what),
    ['token account', 'move in', 'hand to the rollup'])
})

test('later add through the shuttle: wrap SOL first, then the shuttle; only the owner signs; same id in every shuttle account', async () => {
  const id = 123_456
  const steps = await shuttleAddPlan({ owner: me, mint: NATIVE_MINT, amount: 5_000_000n, shuttleId: id })
  assert.deepEqual(steps.slice(0, 3).map((s) => s.what), ['token account', 'wrap SOL', 'sync'])
  assert.ok(steps.length > 3 && steps.slice(3).every((s) => s.what === 'shuttle in'))
  assert.ok(steps.some((s) => s.ix.programId.equals(EPHEMERAL_SPL_TOKEN_PROGRAM_ID)))
  const [meta] = deriveShuttleEphemeralAta(me, NATIVE_MINT, id)
  assert.ok(steps.some((s) => s.ix.keys.some((k) => k.pubkey.equals(meta))), 'shuttle metadata for this id')
  for (const s of steps) for (const k of s.ix.keys) if (k.isSigner) assert.ok(k.pubkey.equals(me), 'only the owner signs')
  // USDC: nothing to wrap
  const u = await shuttleAddPlan({ owner: me, mint: USDC, amount: 1n, shuttleId: id })
  assert.deepEqual(u.filter((s) => s.what !== 'shuttle in').map((s) => s.what), ['token account'])
})

test('take-out through the shuttle: one Solana transaction, no hand-back from the rollup, owner signs alone', async () => {
  const sol = await shuttleOutPlan({ owner: me, mint: NATIVE_MINT, amount: 4_000_000n, shuttleId: 7 })
  assert.ok(sol.length > 0 && sol.every((s) => s.what === 'shuttle out'))
  assert.ok(sol.some((s) => s.ix.programId.equals(EPHEMERAL_SPL_TOKEN_PROGRAM_ID)))
  for (const s of sol) for (const k of s.ix.keys) if (k.isSigner) assert.ok(k.pubkey.equals(me))
  // the SOL take-out lands as plain SOL (eSPL native delivery), so no wSOL account is created for it
  const ataProgram = (st: { ix: { programId: PublicKey } }[]) => st.filter((s) => s.ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).length
  assert.equal(ataProgram(sol), 0)
  // USDC: make sure the wallet's USDC account exists to receive it
  assert.equal(ataProgram(await shuttleOutPlan({ owner: me, mint: USDC, amount: 1n, shuttleId: 7 })), 1)
})

test('recover parked money (eSPL #32): data [32], the 9 accounts in the order the program reads them, SOL unwrapped after', () => {
  const meta = Keypair.generate().publicKey
  const steps = recoverPlan({ owner: me, mint: NATIVE_MINT, meta, payer: me })
  assert.deepEqual(steps.map((s) => s.what), ['token account', 'recover', 'unwrap'])
  const ix = steps[1].ix
  assert.ok(ix.programId.equals(EPHEMERAL_SPL_TOKEN_PROGRAM_ID))
  assert.deepEqual([...ix.data], [32])
  const [vault] = deriveVault(NATIVE_MINT)
  const want = [
    [me, true], [meta, true], [deriveShuttleAta(meta, NATIVE_MINT)[0], true], [deriveShuttleWalletAta(NATIVE_MINT, meta), true],
    [getAssociatedTokenAddressSync(NATIVE_MINT, me, true), true], [NATIVE_MINT, false], [vault, false],
    [deriveVaultAta(NATIVE_MINT, vault), true], [TOKEN_PROGRAM_ID, false],
  ] as const
  assert.deepEqual(ix.keys.map((k) => [k.pubkey.toBase58(), k.isWritable, k.isSigner]), want.map(([p, w]) => [p.toBase58(), w, false]))
  assert.deepEqual(recoverPlan({ owner: me, mint: USDC, meta, payer: me }).map((s) => s.what), ['token account', 'recover'])
})

test('shuttle metadata is read from its 72 bytes: owner, payer, id', () => {
  const payer = Keypair.generate().publicKey
  const b = Buffer.alloc(SHUTTLE_META_SIZE)
  me.toBuffer().copy(b, 0); payer.toBuffer().copy(b, 32); b.writeUInt32LE(4_000_000_001, 64)
  const m = parseShuttleMeta(b)
  assert.ok(m.owner.equals(me) && m.payer.equals(payer))
  assert.equal(m.id, 4_000_000_001)
  assert.equal(SHUTTLE_FEE_LAMPORTS, 3_000_000n)
})
