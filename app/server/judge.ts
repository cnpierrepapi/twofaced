// The judges' link (his call 13 Dec): five wallets get 0.02 SOL each, enough to play a real round on mainnet, until the
// end of 22 Dec. After that whatever is left goes to his phone wallet. The link is private: it's in the entry form, not
// in this repo. The server makes its code and the pot's key once and keeps both on its volume; neither is ever shown to
// a browser, and only the pot's address and the link go to the server's own log. Tests: judge.test.ts.
import crypto from 'node:crypto'
import fs from 'node:fs'
import { Keypair, PublicKey } from '@solana/web3.js'

export const JUDGE = {
  lamports: 20_000_000n,
  places: 5,
  until: Date.UTC(2026, 11, 23),
  home: '4LcUop4Pz8FV5CV4BrK8SHqNwbDGxQHyAH3ujqcZyNUo',
} as const
const FEE = 5_000n
/** Solana won't leave an account between 0 and about 0.00065 SOL, so the pot must keep more than that after a send. */
const KEEP = 1_000_000n
/** A transaction that hasn't landed by now never will (its blockhash is too old). */
const GIVE_UP_MS = 150_000

export interface JudgeDeps {
  file: string
  rightNetwork: () => Promise<boolean>
  balance: (a: PublicKey) => Promise<bigint>
  sign: (from: Keypair, to: string, lamports: bigint) => Promise<{ sig: string; raw: Uint8Array }>
  /** sends and waits until it's confirmed; throws if it can't tell */
  send: (raw: Uint8Array, sig: string) => Promise<void>
  status: (sig: string) => Promise<'landed' | 'failed' | 'unknown'>
  now: () => number
}
export type JudgeState = 'open' | 'used_up' | 'over' | 'dry'
export type JudgeResult = { ok: true; sig: string } | { ok: false; reason: 'bad_link' | 'bad_wallet' | 'used_up' | 'over' | 'dry' | 'slow' }
interface Saved { code: string; key: number[]; given: Record<string, { sig: string; at: number; landed: boolean }> }

const isWallet = (w: string) => { try { return PublicKey.isOnCurve(new PublicKey(w).toBytes()) } catch { return false } }

export class JudgePass {
  private saved: Saved
  private key: Keypair
  private queue: Promise<unknown> = Promise.resolve()
  private d: JudgeDeps
  constructor(d: JudgeDeps) {
    this.d = d
    if (fs.existsSync(d.file)) this.saved = JSON.parse(fs.readFileSync(d.file, 'utf8')) // a damaged file throws: never a new key over a full pot
    else {
      this.saved = { code: crypto.randomBytes(12).toString('hex'), key: Array.from(Keypair.generate().secretKey), given: {} }
      this.save()
    }
    this.key = Keypair.fromSecretKey(Uint8Array.from(this.saved.key))
  }
  get code() { return this.saved.code }
  get address() { return this.key.publicKey.toBase58() }

  private save() {
    const tmp = `${this.d.file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.saved), { mode: 0o600 })
    fs.renameSync(tmp, this.d.file)
  }
  private right(code: string) {
    const a = Buffer.from(String(code)), b = Buffer.from(this.saved.code)
    return a.length === b.length && crypto.timingSafeEqual(a, b)
  }
  private get left() { return Math.max(0, JUDGE.places - Object.keys(this.saved.given).length) }
  private get over() { return this.d.now() >= JUDGE.until }
  private async canPay() { return (await this.d.balance(this.key.publicKey)) >= JUDGE.lamports + FEE + KEEP }
  /** One at a time, so two taps can't both see a free place. */
  private inTurn<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.queue.then(fn, fn)
    this.queue = r.catch(() => {})
    return r
  }

  /** What the page shows. null = not a real link. */
  async view(code: string): Promise<{ state: JudgeState; left: number } | null> {
    if (!this.right(code)) return null
    const state = this.over ? 'over' : this.left === 0 ? 'used_up' : (await this.canPay()) ? 'open' : 'dry'
    return { state, left: this.left }
  }

  claim(code: string, wallet: string): Promise<JudgeResult> {
    const no = (reason: Extract<JudgeResult, { ok: false }>['reason']): JudgeResult => ({ ok: false, reason })
    if (!this.right(code)) return Promise.resolve(no('bad_link'))
    if (typeof wallet !== 'string' || !isWallet(wallet)) return Promise.resolve(no('bad_wallet'))
    return this.inTurn(async () => {
      const had = this.saved.given[wallet]
      if (had) {
        if (had.landed || (await this.d.status(had.sig)) === 'landed') { had.landed = true; this.save(); return { ok: true, sig: had.sig } }
        if (this.d.now() - had.at < GIVE_UP_MS) return no('slow')
      }
      if (this.over) return no('over')
      if (!had && this.left === 0) return no('used_up')
      if (!(await this.d.rightNetwork()) || !(await this.canPay())) return no('dry')
      const { sig, raw } = await this.d.sign(this.key, wallet, JUDGE.lamports)
      const mine = { sig, at: this.d.now(), landed: false }
      this.saved.given[wallet] = mine // written down before it is sent: a crash here can't pay twice
      this.save()
      try { await this.d.send(raw, sig); mine.landed = true } catch (e) {
        console.error('[judge] send:', `${(e as Error)?.message ?? e}`.slice(0, 120))
        mine.landed = (await this.d.status(sig).catch(() => 'unknown')) === 'landed'
      }
      this.save()
      return mine.landed ? { ok: true, sig } : no('slow')
    })
  }

  /** After the end: everything left goes to his phone wallet. true = it was sent. */
  sendHome(): Promise<boolean> {
    return this.inTurn(async () => {
      if (!this.over || !(await this.d.rightNetwork())) return false
      const left = await this.d.balance(this.key.publicKey)
      if (left <= FEE) return false
      const { sig, raw } = await this.d.sign(this.key, JUDGE.home, left - FEE)
      await this.d.send(raw, sig)
      return true
    })
  }
}
