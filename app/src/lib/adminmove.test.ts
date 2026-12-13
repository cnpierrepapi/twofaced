// Tests first (13 Dec): moving the game's admin to another wallet. The program has no "set admin" instruction: the old
// admin closes the config and the new admin makes it again, both in ONE transaction with two signatures. The new admin's
// wallet signs first and may add its own safety checks, so every changed transaction is looked at before it counts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Buffer } from 'buffer'
import { ComputeBudgetProgram, Keypair, NONCE_ACCOUNT_LENGTH, PublicKey, SystemProgram, Transaction, TransactionInstruction, VersionedTransaction } from '@solana/web3.js'
import nacl from 'tweetnacl'
import { LIGHTHOUSE, afterWallet, buildMove, cosign, makePlan, readPlan, toText, fromText, type ConfigView } from './adminmove.ts'
import { IDL, PROGRAM_ID, configPda } from './game.ts'

const oldAdmin = Keypair.generate(), phone = Keypair.generate(), stranger = Keypair.generate()
const nonceAccount = Keypair.generate().publicKey
const nonce = Keypair.generate().publicKey.toBase58()
const cfg: ConfigView = { admin: oldAdmin.publicKey, keeper: Keypair.generate().publicKey, treasury: Keypair.generate().publicKey, fee_bps: 300 }
const disc = (name: string) => Buffer.from(IDL.instructions.find((i: any) => i.name === name).discriminator)
const input = { network: 'devnet' as const, cfg, newAdmin: phone.publicKey, nonceAccount, nonce }
const plan = () => makePlan(input, oldAdmin)
const unsigned = (p = plan()) => Transaction.from(Buffer.from(p.tx, 'base64'))
/** What a wallet hands back: the transaction signed by `who` only. `edit` = what the wallet changed before signing. */
const walletSigns = (who = phone, edit?: (t: Transaction) => void, p = plan()) => {
  const t = unsigned(p)
  if (edit) { edit(t); (t as any)._message = undefined; (t as any)._json = undefined }
  t.partialSign(who)
  return new Uint8Array(t.serialize({ requireAllSignatures: false, verifySignatures: false }))
}
const guardIx = () => new TransactionInstruction({ programId: LIGHTHOUSE, keys: [{ pubkey: phone.publicKey, isSigner: false, isWritable: false }], data: Buffer.from([5, 1, 2]) })
const validSigs = (raw: Uint8Array) => {
  const t = VersionedTransaction.deserialize(raw), m = t.message.serialize()
  return t.signatures.map((s, i) => nacl.sign.detached.verify(m, s, t.message.staticAccountKeys[i].toBytes()))
}

test('the move = nonce, compute limits, close_config by the old admin, init_config by the new one; nothing else', () => {
  const t = buildMove(input)
  assert.equal(t.instructions.length, 5)
  const [adv, , , close, init] = t.instructions
  assert.ok(adv.programId.equals(SystemProgram.programId) && adv.data.readUInt32LE(0) === 4, 'the nonce goes first or it does not count')
  assert.ok(adv.keys[0].pubkey.equals(nonceAccount) && adv.keys[2].pubkey.equals(oldAdmin.publicKey))
  assert.deepEqual(close.data, disc('close_config'))
  assert.ok(close.keys[0].pubkey.equals(oldAdmin.publicKey) && close.keys[0].isSigner && close.keys[1].pubkey.equals(configPda))
  assert.deepEqual(init.data.subarray(0, 8), disc('init_config'))
  assert.ok(init.keys[0].pubkey.equals(phone.publicKey) && init.keys[0].isSigner)
  assert.ok(t.feePayer!.equals(phone.publicKey))
  assert.equal(t.recentBlockhash, nonce)
  assert.ok([close, init].every((i) => i.programId.equals(PROGRAM_ID)))
})

test('keeper, fee wallet and fee are carried over exactly', () => {
  const init = buildMove(input).instructions[4]
  assert.ok(init.keys[2].pubkey.equals(cfg.keeper) && init.keys[3].pubkey.equals(cfg.treasury))
  assert.equal(init.data.readUInt16LE(8), 300)
})

test('no SOL or token transfer is in there', () => {
  for (const i of buildMove(input).instructions) if (i.programId.equals(SystemProgram.programId)) assert.equal(i.data.readUInt32LE(0), 4)
})

test('refused: no config, already the admin, or the wrong key on this side', () => {
  assert.throws(() => buildMove({ ...input, cfg: null }), /NO_CONFIG/)
  assert.throws(() => buildMove({ ...input, newAdmin: oldAdmin.publicKey }), /SAME/)
  assert.throws(() => makePlan(input, stranger), /NOT_ADMIN/)
})

test('the plan carries no secret key, and its signature is the old admin\'s', () => {
  const p = plan(), s = JSON.stringify(p)
  assert.ok(!s.includes(Buffer.from(oldAdmin.secretKey).toString('base64')) && !s.includes(JSON.stringify(Array.from(oldAdmin.secretKey))))
  const m = unsigned(p).serializeMessage()
  assert.ok(nacl.sign.detached.verify(m, Buffer.from(p.oldSignature, 'base64'), oldAdmin.publicKey.toBytes()))
})

test('the page gets the transaction with no signature on it, so the wallet signs first', () => {
  assert.ok(unsigned().signatures.every((s) => s.signature === null))
})

test('reading the plan: ready when it matches the live config, and it says who changes to whom', () => {
  const r = readPlan(plan(), cfg)
  assert.equal(r.state, 'ready')
  if (r.state !== 'ready') return
  assert.equal(r.from, oldAdmin.publicKey.toBase58()); assert.equal(r.to, phone.publicKey.toBase58())
  assert.equal(r.keeper, cfg.keeper.toBase58()); assert.equal(r.treasury, cfg.treasury.toBase58()); assert.equal(r.feePercent, 3)
})

test('reading the plan: done once the new admin is in charge', () => {
  assert.equal(readPlan(plan(), { ...cfg, admin: phone.publicKey }).state, 'done')
})

test('reading the plan: stale when the live keeper, fee wallet, fee or admin is not what the plan was made from', () => {
  const x = stranger.publicKey
  for (const c of [{ ...cfg, keeper: x }, { ...cfg, treasury: x }, { ...cfg, fee_bps: 301 }, { ...cfg, admin: x }, null]) assert.equal(readPlan(plan(), c).state, 'stale')
})

test('reading the plan: a tampered plan file is refused', () => {
  const p = plan()
  assert.equal(readPlan({ ...p, newAdmin: stranger.publicKey.toBase58() }, cfg).state, 'bad')
  assert.equal(readPlan({ ...p, oldSignature: Buffer.alloc(64).toString('base64') }, cfg).state, 'bad')
  assert.equal(readPlan({ ...p, tx: 'AAAA' }, cfg).state, 'bad')
  const other = makePlan({ ...input, cfg: { ...cfg, treasury: stranger.publicKey } }, oldAdmin)
  assert.equal(readPlan({ ...p, tx: other.tx }, cfg).state, 'bad')
})

test('wallet signed it unchanged: both signatures are on, ready to send', () => {
  const p = plan(), r = afterWallet(p, walletSigns(phone, undefined, p))
  assert.equal(r.kind, 'ready')
  if (r.kind === 'ready') assert.deepEqual(validSigs(r.raw), [true, true])
})

test('wallet added its own safety check: not sent, comes out as text, and the old admin can then sign that version', () => {
  const p = plan()
  const r = afterWallet(p, walletSigns(phone, (t) => t.instructions.push(guardIx()), p))
  assert.equal(r.kind, 'changed')
  if (r.kind !== 'changed') return
  assert.deepEqual(r.added, [LIGHTHOUSE.toBase58()])
  const raw = cosign(p, r.text, oldAdmin)
  assert.deepEqual(validSigs(raw), [true, true])
  assert.throws(() => cosign(p, r.text, stranger), /NOT_ADMIN/)
})

test('wallet changed the priority fee: fine when small, refused when it would cost more than 0.001 SOL', () => {
  const p = plan(), price = (n: number) => (t: Transaction) => { t.instructions[2] = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: n }) }
  assert.equal(afterWallet(p, walletSigns(phone, price(60_000), p)).kind, 'changed')
  const r = afterWallet(p, walletSigns(phone, price(50_000_000_000), p))
  assert.equal(r.kind, 'refused'); if (r.kind === 'refused') assert.equal(r.why, 'FEE_TOO_HIGH')
})

test('refused: anything else slipped in, taken out, reordered or edited', () => {
  const p = plan()
  const bad: [string, (t: Transaction) => void][] = [
    ['a SOL transfer', (t) => { t.instructions.push(SystemProgram.transfer({ fromPubkey: oldAdmin.publicKey, toPubkey: stranger.publicKey, lamports: 1 })) }],
    ['an unknown program', (t) => { t.instructions.push(new TransactionInstruction({ programId: stranger.publicKey, keys: [], data: Buffer.alloc(0) })) }],
    ['a second config close', (t) => { t.instructions.push(t.instructions[3]) }],
    ['close without init', (t) => { t.instructions.splice(4, 1) }],
    ['another keeper', (t) => { const i = t.instructions[4]; t.instructions[4] = new TransactionInstruction({ programId: i.programId, data: i.data, keys: i.keys.map((k, n) => (n === 2 ? { ...k, pubkey: stranger.publicKey } : k)) }) }],
    ['another fee', (t) => { const i = t.instructions[4], d = Buffer.from(i.data); d.writeUInt16LE(9999, 8); t.instructions[4] = new TransactionInstruction({ programId: i.programId, data: d, keys: i.keys }) }],
    ['the nonce not first', (t) => { t.instructions.unshift(guardIx()) }],
    ['another nonce value', (t) => { t.recentBlockhash = stranger.publicKey.toBase58() }],
  ]
  for (const [name, edit] of bad) assert.equal(afterWallet(p, walletSigns(phone, edit, p)).kind, 'refused', name)
})

test('refused: an extra signer, another wallet, no signature, or a broken one', () => {
  const p = plan()
  const extra = walletSigns(phone, (t) => { t.instructions.push(new TransactionInstruction({ programId: LIGHTHOUSE, keys: [{ pubkey: stranger.publicKey, isSigner: true, isWritable: false }], data: Buffer.alloc(1) })) }, p)
  assert.equal(afterWallet(p, extra).kind, 'refused')
  const none = new Uint8Array(unsigned(p).serialize({ requireAllSignatures: false, verifySignatures: false }))
  const r = afterWallet(p, none); assert.equal(r.kind, 'refused'); if (r.kind === 'refused') assert.equal(r.why, 'NOT_SIGNED')
  const broken = walletSigns(phone, undefined, p); broken[10] ^= 1
  assert.equal(afterWallet(p, broken).kind, 'refused')
  assert.equal(afterWallet(p, new Uint8Array([1, 2, 3])).kind, 'refused')
})

test('the text survives being pasted with line breaks and spaces, and nonsense is refused', () => {
  const raw = walletSigns(), t = toText(raw)
  assert.match(t, /^TFMOVE1:/)
  assert.deepEqual(fromText(`  ${t.slice(0, 40)}\n${t.slice(40)} \n`), raw)
  for (const s of ['', 'hello', 'TFMOVE1:', t.slice(0, -5)]) assert.throws(() => cosign(plan(), s, oldAdmin))
})

test('it fits in one transaction with room for a wallet\'s own checks', () => {
  assert.ok(walletSigns().length <= 1232 - 250, `size ${walletSigns().length}`)
  assert.equal(NONCE_ACCOUNT_LENGTH, 80)
  assert.ok(new PublicKey(LIGHTHOUSE))
})
