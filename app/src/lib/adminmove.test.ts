// Tests first (13 Dec): moving the game's admin to another wallet. The program has no "set admin" instruction: the old
// admin closes the config and the new admin makes it again, both in ONE transaction with two signatures. The new admin's
// wallet signs first and may put its own instructions anywhere (Phantom puts some in FRONT, seen live 13 Dec), so every
// transaction is looked at before the old admin signs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Buffer } from 'buffer'
import { ComputeBudgetProgram, Keypair, SystemProgram, Transaction, TransactionInstruction, VersionedTransaction } from '@solana/web3.js'
import nacl from 'tweetnacl'
import { LIGHTHOUSE, MoveBox, buildMove, checkSigned, cosign, makePlan, readPlan, type ConfigView } from './adminmove.ts'
import { IDL, PROGRAM_ID, configPda } from './game.ts'

const oldAdmin = Keypair.generate(), phone = Keypair.generate(), stranger = Keypair.generate()
const blockhash = Keypair.generate().publicKey.toBase58()
const cfg: ConfigView = { admin: oldAdmin.publicKey, keeper: Keypair.generate().publicKey, treasury: Keypair.generate().publicKey, fee_bps: 300 }
const plan = makePlan('devnet', cfg, phone.publicKey)
const disc = (name: string) => Buffer.from(IDL.instructions.find((i: any) => i.name === name).discriminator)
const CLOSE = 2, INIT = 3
const walletSigns = (who = phone, edit?: (t: Transaction) => void) => {
  const t = buildMove(plan, blockhash); edit?.(t); t.partialSign(who)
  return new Uint8Array(t.serialize({ requireAllSignatures: false, verifySignatures: false }))
}
const guardIx = () => new TransactionInstruction({ programId: LIGHTHOUSE, keys: [{ pubkey: phone.publicKey, isSigner: true, isWritable: false }], data: Buffer.from([5, 1, 2]) })
const price = (n: number) => ComputeBudgetProgram.setComputeUnitPrice({ microLamports: n })
const validSigs = (raw: Uint8Array) => {
  const t = VersionedTransaction.deserialize(raw), m = t.message.serialize()
  return t.signatures.map((s, i) => nacl.sign.detached.verify(m, s, t.message.staticAccountKeys[i].toBytes()))
}
const why = (raw: Uint8Array) => { const r = checkSigned(plan, raw); return r.ok ? 'ok' : r.why }

test('the move = compute settings, close_config by the old admin, init_config by the new one; nothing else, no transfers', () => {
  const t = buildMove(plan, blockhash)
  assert.equal(t.instructions.length, 4)
  const close = t.instructions[CLOSE], init = t.instructions[INIT]
  assert.ok(t.instructions.slice(0, 2).every((i) => i.programId.equals(ComputeBudgetProgram.programId)))
  assert.ok([close, init].every((i) => i.programId.equals(PROGRAM_ID)))
  assert.deepEqual(close.data, disc('close_config'))
  assert.ok(close.keys[0].pubkey.equals(oldAdmin.publicKey) && close.keys[0].isSigner && close.keys[1].pubkey.equals(configPda))
  assert.deepEqual(init.data.subarray(0, 8), disc('init_config'))
  assert.ok(init.keys[0].pubkey.equals(phone.publicKey) && init.keys[0].isSigner)
  assert.ok(t.feePayer!.equals(phone.publicKey) && t.recentBlockhash === blockhash)
})

test('keeper, fee wallet and fee are carried over exactly', () => {
  const init = buildMove(plan, blockhash).instructions[INIT]
  assert.ok(init.keys[2].pubkey.equals(cfg.keeper) && init.keys[3].pubkey.equals(cfg.treasury))
  assert.equal(init.data.readUInt16LE(8), 300)
})

test('refused: no config, or already the admin', () => {
  assert.throws(() => makePlan('devnet', null, phone.publicKey), /NO_CONFIG/)
  assert.throws(() => makePlan('devnet', cfg, oldAdmin.publicKey), /SAME/)
})

test('reading the plan: ready, done, stale or unreadable', () => {
  const r = readPlan(plan, cfg)
  assert.equal(r.state, 'ready')
  if (r.state === 'ready') assert.deepEqual([r.from, r.to, r.keeper, r.treasury, r.feePercent], [oldAdmin.publicKey.toBase58(), phone.publicKey.toBase58(), cfg.keeper.toBase58(), cfg.treasury.toBase58(), 3])
  assert.equal(readPlan(plan, { ...cfg, admin: phone.publicKey }).state, 'done')
  const x = stranger.publicKey
  for (const c of [{ ...cfg, keeper: x }, { ...cfg, treasury: x }, { ...cfg, fee_bps: 301 }, { ...cfg, admin: x }, { ...cfg, admin: phone.publicKey, keeper: x }, null]) assert.equal(readPlan(plan, c).state, 'stale')
  assert.equal(readPlan({ ...plan, newAdmin: 'nope' }, cfg).state, 'bad')
})

test('wallet signed it: passes, and the old admin\'s signature completes it', () => {
  const raw = walletSigns()
  assert.equal(why(raw), 'ok')
  assert.deepEqual(validSigs(cosign(plan, raw, oldAdmin)), [true, true])
  assert.throws(() => cosign(plan, raw, stranger), /NOT_ADMIN/)
})

test('wallet put its own compute settings and safety checks in front, between and after: still passes (what Phantom did live)', () => {
  const edits: ((t: Transaction) => void)[] = [
    (t) => { t.instructions.unshift(guardIx()) },
    (t) => { t.instructions.push(guardIx()) },
    (t) => { t.instructions.splice(CLOSE, 0, guardIx()) },
    (t) => { t.instructions.splice(0, 2); t.instructions.unshift(ComputeBudgetProgram.setComputeUnitLimit({ units: 60_000 }), price(80_000)); t.instructions.unshift(guardIx()); t.instructions.push(guardIx()) },
  ]
  for (const e of edits) {
    const raw = walletSigns(phone, e)
    assert.equal(why(raw), 'ok')
    assert.deepEqual(validSigs(cosign(plan, raw, oldAdmin)), [true, true])
  }
})

test('refused: a priority fee above 0.001 SOL', () => {
  assert.equal(why(walletSigns(phone, (t) => { t.instructions[1] = price(50_000_000_000) })), 'FEE_TOO_HIGH')
})

test('refused: anything else slipped in, taken out, reordered or edited; nothing gets the old admin\'s signature', () => {
  const swap = (n: number, f: (i: TransactionInstruction) => Partial<TransactionInstruction>) => (t: Transaction) => { const i = t.instructions[n]; t.instructions[n] = new TransactionInstruction({ programId: i.programId, data: i.data, keys: i.keys, ...f(i) } as any) }
  const bad: [string, (t: Transaction) => void][] = [
    ['a SOL transfer', (t) => { t.instructions.push(SystemProgram.transfer({ fromPubkey: oldAdmin.publicKey, toPubkey: stranger.publicKey, lamports: 1 })) }],
    ['an unknown program', (t) => { t.instructions.push(new TransactionInstruction({ programId: stranger.publicKey, keys: [], data: Buffer.alloc(0) })) }],
    ['a second config close', (t) => { t.instructions.push(t.instructions[CLOSE]) }],
    ['close without init', (t) => { t.instructions.splice(INIT, 1) }],
    ['init before close', (t) => { t.instructions.reverse() }],
    ['another keeper', swap(INIT, (i) => ({ keys: i.keys.map((k, n) => (n === 2 ? { ...k, pubkey: stranger.publicKey } : k)) }))],
    ['another fee', swap(INIT, (i) => { const d = Buffer.from(i.data); d.writeUInt16LE(9999, 8); return { data: d } })],
    ['an extra signer', (t) => { t.instructions.push(new TransactionInstruction({ programId: LIGHTHOUSE, keys: [{ pubkey: stranger.publicKey, isSigner: true, isWritable: false }], data: Buffer.alloc(1) })) }],
  ]
  for (const [name, edit] of bad) {
    const raw = walletSigns(phone, edit), r = checkSigned(plan, raw)
    assert.equal(r.ok, false, name)
    if (!r.ok) assert.ok(r.shape.length > 0, `${name}: says what was in it`)
    assert.throws(() => cosign(plan, raw, oldAdmin), /REFUSED/, name)
  }
})

test('refused: no signature, a broken one, another wallet\'s plan, nonsense', () => {
  const none = new Uint8Array(buildMove(plan, blockhash).serialize({ requireAllSignatures: false, verifySignatures: false }))
  assert.equal(why(none), 'NOT_SIGNED')
  const broken = walletSigns(); broken[10] ^= 1
  assert.equal(why(broken), 'BAD_SIGNATURE')
  assert.equal(checkSigned(makePlan('devnet', cfg, stranger.publicKey), walletSigns()).ok, false)
  assert.equal(why(new Uint8Array([1, 2, 3])), 'UNREADABLE')
})

test('it fits in one transaction with room for a wallet\'s own checks', () => {
  assert.ok(walletSigns().length <= 1232 - 350, `size ${walletSigns().length}`)
})

// ---- the website's mailbox: holds one signed move for the old admin's side to collect

const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64')

test('mailbox: takes only a real signed move, hands it over, forgets it after 90 seconds', () => {
  const box = new MoveBox(plan)
  assert.equal(box.take(0), null)
  assert.deepEqual(box.put(b64(walletSigns()), 1000), { ok: true })
  assert.equal(box.take(2000), b64(walletSigns()))
  assert.equal(box.take(1000 + 90_001), null)
  assert.equal(box.put(b64(walletSigns(phone, (t) => { t.instructions.splice(INIT, 1) })), 0).ok, false)
  for (const junk of ['', 'x', 'A'.repeat(5000), null, 5, {}]) assert.equal(box.put(junk as any, 0).ok, false)
})

test('mailbox: junk never pushes out a real one, a newer real one replaces it', () => {
  const box = new MoveBox(plan), first = b64(walletSigns()), second = b64(walletSigns(phone, (t) => { t.instructions.push(guardIx()) }))
  box.put(first, 0); box.put('junk', 1)
  assert.equal(box.take(2), first)
  box.put(second, 3)
  assert.equal(box.take(4), second)
})

test('mailbox: knows whether the old admin\'s side is listening', () => {
  const box = new MoveBox(plan)
  assert.equal(box.listening(0), false)
  box.take(1000)
  assert.equal(box.listening(5000), true)
  assert.equal(box.listening(1000 + 10_001), false)
})

test('mailbox: closed when there is no plan', () => {
  const box = new MoveBox(null)
  assert.equal(box.put(b64(walletSigns()), 0).ok, false)
  box.take(0); assert.equal(box.listening(1), false)
})

test('the old admin\'s side refuses a half signed for anyone else, whatever the website says', () => {
  const t = buildMove(makePlan('devnet', cfg, stranger.publicKey), blockhash); t.partialSign(stranger)
  const raw = new Uint8Array(t.serialize({ requireAllSignatures: false, verifySignatures: false }))
  assert.throws(() => cosign(plan, raw, oldAdmin), /REFUSED SIGNERS/)
})
