// Moving the game's admin to another wallet (13 Dec). The program has no "set admin" instruction, but the admin may close
// the config and whoever signs next may make it again, so one transaction does both: the old admin closes, the new admin
// re-makes it with the same keeper, fee wallet and fee. There is no moment without a config.
// Two signatures are needed, and the new admin's wallet signs FIRST (Phantom's own advice for two signers). It may put its
// own compute settings and safety checks anywhere, so the old admin signs second, live, after the result is checked here:
//   approve.html (phone) -> POST /api/approve (MoveBox) -> scripts/adminmove.ts listen (has the old key) -> Solana
// A durable nonce can't be used: it must be the first instruction and Phantom puts its own in front (seen live 13 Dec).
// Tests: adminmove.test.ts.
import { Buffer } from 'buffer'
import { ComputeBudgetProgram, PublicKey, SystemProgram, Transaction, TransactionInstruction, VersionedTransaction, type Keypair, type VersionedMessage } from '@solana/web3.js'
import nacl from 'tweetnacl'
import { IDL, PROGRAM_ID, configPda, type Network } from './game.ts'

/** The checks wallets add ("this must still be true after the transaction"). They can stop a transaction, not move money. */
export const LIGHTHOUSE = new PublicKey('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95')
const BUDGET = ComputeBudgetProgram.programId.toBase58()
const COMPUTE_UNITS = 100_000
const PRICE_MICROLAMPORTS = 50_000
const MAX_PRIORITY_LAMPORTS = 1_000_000n

export interface ConfigView { admin: PublicKey; keeper: PublicKey; treasury: PublicKey; fee_bps: number }
/** Public facts only: who hands over to whom, and what must stay the same. */
export interface MovePlan { network: Network; oldAdmin: string; newAdmin: string; keeper: string; treasury: string; feeBps: number }
export type PlanState =
  | { state: 'ready'; from: string; to: string; keeper: string; treasury: string; feePercent: number }
  | { state: 'done' } | { state: 'stale' } | { state: 'bad' }
/** `shape` = the programs in the transaction, in order, so a refusal can be understood from a screenshot. */
export type Checked = { ok: true } | { ok: false; why: string; shape: string }

export function makePlan(network: Network, cfg: ConfigView | null, newAdmin: PublicKey): MovePlan {
  if (!cfg) throw new Error('NO_CONFIG')
  if (cfg.admin.equals(newAdmin)) throw new Error('SAME')
  return { network, oldAdmin: cfg.admin.toBase58(), newAdmin: newAdmin.toBase58(), keeper: cfg.keeper.toBase58(), treasury: cfg.treasury.toBase58(), feeBps: cfg.fee_bps }
}

export function readPlan(p: MovePlan, live: ConfigView | null): PlanState {
  try { for (const a of [p.oldAdmin, p.newAdmin, p.keeper, p.treasury]) new PublicKey(a) } catch { return { state: 'bad' } }
  if (!live || live.keeper.toBase58() !== p.keeper || live.treasury.toBase58() !== p.treasury || live.fee_bps !== p.feeBps) return { state: 'stale' }
  if (live.admin.toBase58() === p.newAdmin) return { state: 'done' }
  if (live.admin.toBase58() !== p.oldAdmin) return { state: 'stale' }
  return { state: 'ready', from: p.oldAdmin, to: p.newAdmin, keeper: p.keeper, treasury: p.treasury, feePercent: p.feeBps / 100 }
}

function configIx(name: 'close_config' | 'init_config', args: Buffer, keys: PublicKey[]): TransactionInstruction {
  const def = IDL.instructions.find((i: any) => i.name === name)
  return new TransactionInstruction({
    programId: PROGRAM_ID, data: Buffer.concat([Buffer.from(def.discriminator), args]),
    keys: def.accounts.map((a: any, i: number) => ({ pubkey: keys[i], isSigner: !!a.signer, isWritable: !!a.writable })),
  })
}

export function buildMove(p: MovePlan, blockhash: string): Transaction {
  const fee = Buffer.alloc(2); fee.writeUInt16LE(p.feeBps)
  const from = new PublicKey(p.oldAdmin), to = new PublicKey(p.newAdmin)
  return new Transaction({ feePayer: to, recentBlockhash: blockhash }).add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNITS }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRICE_MICROLAMPORTS }),
    configIx('close_config', Buffer.alloc(0), [from, configPda]),
    configIx('init_config', fee, [to, configPda, new PublicKey(p.keeper), new PublicKey(p.treasury), SystemProgram.programId]),
  )
}
/** The unsigned move as bytes (for a trial run). */
export const moveBytes = (p: MovePlan, blockhash: string) => new Uint8Array(buildMove(p, blockhash).serialize({ requireAllSignatures: false, verifySignatures: false }))

type Plain = { program: string; keys: string[]; data: Buffer }
function plain(m: VersionedMessage): Plain[] {
  const k = m.staticAccountKeys.map((x) => x.toBase58())
  return m.compiledInstructions.map((i) => ({ program: k[i.programIdIndex], keys: i.accountKeyIndexes.map((n) => k[n]), data: Buffer.from(i.data) }))
}
const sameIx = (a: Plain, b: Plain) => a.program === b.program && a.data.equals(b.data) && a.keys.join() === b.keys.join()

/** Is this exactly the planned move, signed by the new admin's wallet? The wallet may add compute settings (within a
 * cap) and Lighthouse checks, anywhere. Nothing else. */
export function checkSigned(p: MovePlan, signed: Uint8Array): Checked {
  let shape = ''
  const no = (why: string): Checked => ({ ok: false, why, shape })
  try {
    const t = VersionedTransaction.deserialize(signed), m = t.message
    if (m.addressTableLookups.length) return no('LOOKUP_TABLES')
    const got = plain(m)
    shape = got.map((i) => `${i.program.slice(0, 8)}:${i.data.subarray(0, 2).toString('hex')}`).join(' ')
    const signers = m.staticAccountKeys.slice(0, m.header.numRequiredSignatures).map((k) => k.toBase58())
    if (signers.length !== 2 || signers[0] !== p.newAdmin || signers[1] !== p.oldAdmin) return no('SIGNERS')
    const want = plain(VersionedTransaction.deserialize(moveBytes(p, m.recentBlockhash)).message).filter((i) => i.program !== BUDGET)
    const ours = got.filter((i) => i.program !== BUDGET && i.program !== LIGHTHOUSE.toBase58())
    if (ours.length !== want.length || !ours.every((i, n) => sameIx(i, want[n]))) return no('INSTRUCTIONS')
    let units = 200_000 * got.length, price = 0n
    for (const i of got) if (i.program === BUDGET) {
      if (i.data[0] === 2) units = i.data.readUInt32LE(1)
      if (i.data[0] === 3) price = i.data.readBigUInt64LE(1)
    }
    if (BigInt(units) * price / 1_000_000n > MAX_PRIORITY_LAMPORTS) return no('FEE_TOO_HIGH')
    if (t.signatures[0].every((b) => b === 0)) return no('NOT_SIGNED')
    if (!nacl.sign.detached.verify(m.serialize(), t.signatures[0], new PublicKey(p.newAdmin).toBytes())) return no('BAD_SIGNATURE')
    return { ok: true }
  } catch { return no('UNREADABLE') }
}

/** The old admin's side: checked again from zero, then signed. */
export function cosign(p: MovePlan, signed: Uint8Array, oldAdmin: Keypair): Uint8Array {
  if (oldAdmin.publicKey.toBase58() !== p.oldAdmin) throw new Error('NOT_ADMIN')
  const r = checkSigned(p, signed)
  if (!r.ok) throw new Error(`REFUSED ${r.why} (${r.shape})`)
  const t = VersionedTransaction.deserialize(signed)
  t.signatures[1] = nacl.sign.detached(t.message.serialize(), oldAdmin.secretKey)
  return t.serialize()
}

const KEEP_MS = 90_000 // a Solana transaction is only good for about a minute
const LISTENING_MS = 10_000
const MAX_TEXT = 1700 // 1232 bytes as base64
/** The website's mailbox: one signed move, waiting for the old admin's side. Only the new admin's wallet can fill it. */
export class MoveBox {
  private held: { tx: string; at: number } | null = null
  private asked = -Infinity
  private plan: MovePlan | null
  constructor(plan: MovePlan | null) { this.plan = plan }
  put(tx: unknown, now: number): { ok: true } | { ok: false; why: string } {
    if (!this.plan || typeof tx !== 'string' || !tx || tx.length > MAX_TEXT) return { ok: false, why: 'NOT_A_MOVE' }
    const r = checkSigned(this.plan, new Uint8Array(Buffer.from(tx, 'base64')))
    if (!r.ok) return { ok: false, why: r.why }
    this.held = { tx, at: now }
    return { ok: true }
  }
  take(now: number): string | null {
    this.asked = now
    return this.held && now - this.held.at <= KEEP_MS ? this.held.tx : null
  }
  listening(now: number): boolean { return !!this.plan && now - this.asked <= LISTENING_MS }
}
