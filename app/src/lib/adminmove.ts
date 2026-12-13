// Moving the game's admin to another wallet (13 Dec). The program has no "set admin" instruction, but the admin may close
// the config and whoever signs next may make it again, so one transaction does both: the old admin closes, the new admin
// re-makes it with the same keeper, fee wallet and fee. There is no moment without a config.
// Two signatures are needed. The new admin's wallet signs FIRST (Phantom's own advice for two signers), on a transaction
// that can't expire (a durable nonce). The old admin's signature for exactly that transaction sits in the plan file. If
// the wallet adds its own safety checks, that signature no longer fits: the result comes out as text, is checked again,
// and the old admin signs that version by hand. Tests: adminmove.test.ts. Used by approve.html and scripts/adminmove.ts.
import { Buffer } from 'buffer'
import { ComputeBudgetProgram, PublicKey, SystemProgram, Transaction, TransactionInstruction, VersionedTransaction, type Keypair, type VersionedMessage } from '@solana/web3.js'
import nacl from 'tweetnacl'
import { IDL, PROGRAM_ID, configPda, type Network } from './game.ts'

/** The checks wallets add ("this must still be true after the transaction"). It can stop a transaction, not move money. */
export const LIGHTHOUSE = new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95')
const COMPUTE_UNITS = 100_000
const PRICE_MICROLAMPORTS = 50_000
const MAX_PRIORITY_LAMPORTS = 1_000_000

export interface ConfigView { admin: PublicKey; keeper: PublicKey; treasury: PublicKey; fee_bps: number }
export interface MoveInput { network: Network; cfg: ConfigView | null; newAdmin: PublicKey; nonceAccount: PublicKey; nonce: string }
export interface MovePlan {
  network: Network; oldAdmin: string; newAdmin: string; keeper: string; treasury: string; feeBps: number
  nonceAccount: string; nonce: string
  /** the unsigned transaction, base64 */
  tx: string
  /** the old admin's signature for exactly that transaction, base64 */
  oldSignature: string
}
export type PlanState =
  | { state: 'ready'; from: string; to: string; keeper: string; treasury: string; feePercent: number }
  | { state: 'done'; to: string }
  | { state: 'stale' } | { state: 'bad'; why: string }
export type WalletResult =
  | { kind: 'ready'; raw: Uint8Array }
  | { kind: 'changed'; text: string; added: string[] }
  | { kind: 'refused'; why: string }

function configIx(name: 'close_config' | 'init_config', args: Buffer, keys: PublicKey[]): TransactionInstruction {
  const def = IDL.instructions.find((i: any) => i.name === name)
  return new TransactionInstruction({
    programId: PROGRAM_ID, data: Buffer.concat([Buffer.from(def.discriminator), args]),
    keys: def.accounts.map((a: any, i: number) => ({ pubkey: keys[i], isSigner: !!a.signer, isWritable: !!a.writable })),
  })
}

export function buildMove(o: MoveInput): Transaction {
  if (!o.cfg) throw new Error('NO_CONFIG')
  if (o.cfg.admin.equals(o.newAdmin)) throw new Error('SAME')
  const fee = Buffer.alloc(2); fee.writeUInt16LE(o.cfg.fee_bps)
  return new Transaction({ feePayer: o.newAdmin, recentBlockhash: o.nonce }).add(
    SystemProgram.nonceAdvance({ noncePubkey: o.nonceAccount, authorizedPubkey: o.cfg.admin }),
    ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNITS }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRICE_MICROLAMPORTS }),
    configIx('close_config', Buffer.alloc(0), [o.cfg.admin, configPda]),
    configIx('init_config', fee, [o.newAdmin, configPda, o.cfg.keeper, o.cfg.treasury, SystemProgram.programId]),
  )
}

const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64')
const un64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'))

export function makePlan(o: MoveInput, oldAdmin: Keypair): MovePlan {
  if (o.cfg && !o.cfg.admin.equals(oldAdmin.publicKey)) throw new Error('NOT_ADMIN')
  const tx = buildMove(o), cfg = o.cfg!
  return {
    network: o.network, oldAdmin: cfg.admin.toBase58(), newAdmin: o.newAdmin.toBase58(), keeper: cfg.keeper.toBase58(),
    treasury: cfg.treasury.toBase58(), feeBps: cfg.fee_bps, nonceAccount: o.nonceAccount.toBase58(), nonce: o.nonce,
    tx: b64(tx.serialize({ requireAllSignatures: false, verifySignatures: false })),
    oldSignature: b64(nacl.sign.detached(tx.serializeMessage(), oldAdmin.secretKey)),
  }
}

/** The transaction the plan's own words describe, built again from scratch (never trusted from the file). */
function expected(p: MovePlan): Transaction {
  return buildMove({
    network: p.network, nonceAccount: new PublicKey(p.nonceAccount), nonce: p.nonce, newAdmin: new PublicKey(p.newAdmin),
    cfg: { admin: new PublicKey(p.oldAdmin), keeper: new PublicKey(p.keeper), treasury: new PublicKey(p.treasury), fee_bps: p.feeBps },
  })
}

export function readPlan(p: MovePlan, live: ConfigView | null): PlanState {
  try {
    const want = expected(p).serializeMessage()
    if (!want.equals(Transaction.from(un64(p.tx)).serializeMessage())) return { state: 'bad', why: 'the transaction is not the one described' }
    if (!nacl.sign.detached.verify(want, un64(p.oldSignature), new PublicKey(p.oldAdmin).toBytes())) return { state: 'bad', why: 'the old admin\'s signature does not fit' }
  } catch { return { state: 'bad', why: 'unreadable' } }
  if (!live) return { state: 'stale' }
  const same = live.keeper.toBase58() === p.keeper && live.treasury.toBase58() === p.treasury && live.fee_bps === p.feeBps
  if (same && live.admin.toBase58() === p.newAdmin) return { state: 'done', to: p.newAdmin }
  if (!same || live.admin.toBase58() !== p.oldAdmin) return { state: 'stale' }
  return { state: 'ready', from: p.oldAdmin, to: p.newAdmin, keeper: p.keeper, treasury: p.treasury, feePercent: p.feeBps / 100 }
}

type Plain = { program: string; keys: string[]; data: Buffer }
function plain(m: VersionedMessage): Plain[] {
  const k = m.staticAccountKeys.map((x) => x.toBase58())
  return m.compiledInstructions.map((i) => ({ program: k[i.programIdIndex], keys: i.accountKeyIndexes.map((n) => k[n]), data: Buffer.from(i.data) }))
}
const sameIx = (a: Plain, b: Plain) => a.program === b.program && a.data.equals(b.data) && a.keys.join() === b.keys.join()
const BUDGET = ComputeBudgetProgram.programId.toBase58()

/** What the wallet may have changed: nothing but compute settings (within a cap) and Lighthouse checks. */
function inspect(p: MovePlan, t: VersionedTransaction): { ok: true; added: string[] } | { ok: false; why: string } {
  const m = t.message
  if (m.addressTableLookups.length) return { ok: false, why: 'LOOKUP_TABLES' }
  const signers = m.staticAccountKeys.slice(0, m.header.numRequiredSignatures).map((k) => k.toBase58())
  if (signers.length !== 2 || signers[0] !== p.newAdmin || signers[1] !== p.oldAdmin) return { ok: false, why: 'SIGNERS' }
  if (m.recentBlockhash !== p.nonce) return { ok: false, why: 'NONCE' }
  const want = plain(VersionedTransaction.deserialize(un64(p.tx)).message).filter((i) => i.program !== BUDGET)
  const got = plain(m)
  if (!got.length || !sameIx(got[0], want[0])) return { ok: false, why: 'NONCE_NOT_FIRST' }
  const ours = got.filter((i) => i.program !== BUDGET && i.program !== LIGHTHOUSE.toBase58())
  if (ours.length !== want.length || !ours.every((i, n) => sameIx(i, want[n]))) return { ok: false, why: 'INSTRUCTIONS' }
  let units = 200_000 * got.length, price = 0n
  for (const i of got) if (i.program === BUDGET) {
    if (i.data[0] === 2) units = i.data.readUInt32LE(1)
    if (i.data[0] === 3) price = i.data.readBigUInt64LE(1)
  }
  if (BigInt(units) * price / 1_000_000n > BigInt(MAX_PRIORITY_LAMPORTS)) return { ok: false, why: 'FEE_TOO_HIGH' }
  return { ok: true, added: [...new Set(got.filter((i) => i.program === LIGHTHOUSE.toBase58()).map((i) => i.program))] }
}

/** Looks at what the wallet handed back. Only `ready` may be sent. */
export function afterWallet(p: MovePlan, signed: Uint8Array): WalletResult {
  try {
    const t = VersionedTransaction.deserialize(signed), message = t.message.serialize()
    const seen = inspect(p, t)
    if (!seen.ok) return { kind: 'refused', why: seen.why }
    if (t.signatures[0].every((b) => b === 0)) return { kind: 'refused', why: 'NOT_SIGNED' }
    if (!nacl.sign.detached.verify(message, t.signatures[0], new PublicKey(p.newAdmin).toBytes())) return { kind: 'refused', why: 'BAD_SIGNATURE' }
    const old = un64(p.oldSignature)
    if (nacl.sign.detached.verify(message, old, new PublicKey(p.oldAdmin).toBytes())) {
      t.signatures[1] = old
      return { kind: 'ready', raw: t.serialize() }
    }
    return { kind: 'changed', text: toText(signed), added: seen.added }
  } catch { return { kind: 'refused', why: 'UNREADABLE' } }
}

const MARK = 'TFMOVE1:'
export const toText = (raw: Uint8Array) => MARK + b64(raw)
export function fromText(s: string): Uint8Array {
  const t = s.replace(/\s+/g, '')
  if (!t.startsWith(MARK) || t.length <= MARK.length) throw new Error('NOT_A_MOVE_TEXT')
  return un64(t.slice(MARK.length))
}

/** The old admin's side of a changed transaction: checked again from zero, then signed. */
export function cosign(p: MovePlan, text: string, oldAdmin: Keypair): Uint8Array {
  if (oldAdmin.publicKey.toBase58() !== p.oldAdmin) throw new Error('NOT_ADMIN')
  const signed = fromText(text), r = afterWallet(p, signed)
  if (r.kind === 'refused') throw new Error(`REFUSED ${r.why}`)
  if (r.kind === 'ready') return r.raw
  const t = VersionedTransaction.deserialize(signed)
  t.signatures[1] = nacl.sign.detached(t.message.serialize(), oldAdmin.secretKey)
  return t.serialize()
}
