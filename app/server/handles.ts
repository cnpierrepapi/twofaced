// Claimed handles: a player signs one plain message with their wallet; the server checks it and keeps
// wallet -> handle in a JSON file on the volume. Nothing on chain.
import fs from 'node:fs'
import path from 'node:path'
import nacl from 'tweetnacl'
import { PublicKey } from '@solana/web3.js'

const HANDLE_RE = /^[A-Za-z0-9_]{3,16}$/
const RESERVED = new Set(['twofaced', 'two_faced', 'admin', 'keeper', 'support', 'mod', 'moderator', 'official', 'treasury'])
/** How far a signature's time may be from the server's (seconds). */
export const MAX_SKEW = 600

export function handleMessage(handle: string, wallet: string, issued: number): string {
  return `TWO FACED\nClaim the handle @${handle} for ${wallet}.\nIssued at ${issued}.\nThis only proves the wallet is yours. It can't move funds.`
}

export interface ClaimRequest { wallet: string; handle: string; issued: number; signature: string }
export type ClaimResult = { ok: true; handle: string } | { ok: false; error: string }

export class HandleStore {
  private byWallet: Record<string, string> = {}

  constructor(private file: string) {
    try { this.byWallet = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { this.byWallet = {} }
  }

  all(): Record<string, string> { return { ...this.byWallet } }

  claim(req: ClaimRequest, now: number): ClaimResult {
    const bad = (error: string): ClaimResult => ({ ok: false, error })
    if (!req || typeof req.wallet !== 'string' || typeof req.handle !== 'string' || typeof req.signature !== 'string' || typeof req.issued !== 'number') {
      return bad('Something was missing. Try again.')
    }
    const { wallet, handle, issued, signature } = req
    if (!HANDLE_RE.test(handle)) return bad('Use 3 to 16 letters, numbers or _')
    if (RESERVED.has(handle.toLowerCase())) return bad('That handle is reserved')
    if (Math.abs(now - issued) > MAX_SKEW) return bad('That signature is too old. Sign again.')
    let key: Uint8Array
    try { key = new PublicKey(wallet).toBytes() } catch { return bad('That wallet address is not valid') }
    const sig = Buffer.from(signature, 'base64')
    const msg = new TextEncoder().encode(handleMessage(handle, wallet, issued))
    if (sig.length !== 64 || !nacl.sign.detached.verify(msg, sig, key)) return bad('The signature does not match this wallet')
    const lower = handle.toLowerCase()
    const owner = Object.entries(this.byWallet).find(([w, h]) => h.toLowerCase() === lower && w !== wallet)
    if (owner) return bad('That handle is taken')
    this.byWallet[wallet] = handle
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.byWallet))
    fs.renameSync(tmp, this.file)
    return { ok: true, handle }
  }
}
