// The devnet drip (his ask 10 Dec): a player who connects with almost no test SOL gets 0.1 from the drip wallet, so
// judges and new players can play without hunting for a faucet. He funded the drip wallet (10 devnet SOL = 99 drips).
// Limits: one per wallet ever (kept on the volume, survives restarts), 3 per IP per day, 30 per day. Devnet only:
// refused unless the server runs devnet AND the RPC answers with devnet's genesis hash. The key stays on the server.
import fs from 'node:fs'
import { PublicKey } from '@solana/web3.js'

export const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
export const DRIP_LAMPORTS = 100_000_000n
/** Wallets holding this much or more don't need a drip. */
export const DRIP_BELOW_LAMPORTS = 50_000_000n
const FEE = 5_000n
const FAUCET = 'faucet.solana.com'

export interface DripDeps {
  network: string
  /** where the drip records live (one per wallet), on the persistent volume */
  file: string
  genesis: () => Promise<string>
  balance: (wallet: string) => Promise<bigint>
  potBalance: () => Promise<bigint>
  send: (to: string, lamports: bigint) => Promise<string>
  now: () => number
}
export type DripResult = { ok: true; sig: string; lamports: number } | { ok: false; reason: 'not_devnet' | 'bad_wallet' | 'has_sol' | 'already' | 'ip_limit' | 'daily_cap' | 'dry' | 'error'; message: string }

const MESSAGES = {
  not_devnet: 'Free test SOL is only on devnet.',
  bad_wallet: "That isn't a wallet address.",
  has_sol: '',
  already: 'This wallet already got its free test SOL.',
  ip_limit: 'This connection has had its free test SOL for today. Try again tomorrow.',
  daily_cap: `Today's free test SOL is gone. Get some at ${FAUCET}.`,
  dry: `The free test SOL ran out. Get some at ${FAUCET}.`,
  error: "Couldn't send test SOL right now. Try again in a minute.",
} as const

interface Saved { wallets: Record<string, { at: number; sig: string }>; days: Record<string, number> }

export class Drip {
  private saved: Saved
  private ipDay = ''
  private perIp = new Map<string, number>()
  private inFlight = new Set<string>()
  constructor(private d: DripDeps, private limits = { perIpDay: 3, perDay: 30 }) {
    try { this.saved = JSON.parse(fs.readFileSync(d.file, 'utf8')) } catch { this.saved = { wallets: {}, days: {} } }
    this.saved.wallets ??= {}
    this.saved.days ??= {}
  }

  private save() {
    const tmp = `${this.d.file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.saved))
    fs.renameSync(tmp, this.d.file)
  }
  private no(reason: Exclude<DripResult, { ok: true }>['reason']): DripResult { return { ok: false, reason, message: MESSAGES[reason] } }

  async give(wallet: string, ip: string): Promise<DripResult> {
    if (this.d.network !== 'devnet') return this.no('not_devnet')
    try { if (!PublicKey.isOnCurve(new PublicKey(wallet).toBytes())) return this.no('bad_wallet') } catch { return this.no('bad_wallet') }
    if (this.saved.wallets[wallet] || this.inFlight.has(wallet)) return this.no('already')
    this.inFlight.add(wallet) // taken before any await: a second tap at the same moment sees it
    try {
      const day = new Date(this.d.now()).toISOString().slice(0, 10)
      if (day !== this.ipDay) { this.ipDay = day; this.perIp.clear() }
      if ((await this.d.genesis()) !== DEVNET_GENESIS) return this.no('not_devnet')
      if ((await this.d.balance(wallet)) >= DRIP_BELOW_LAMPORTS) return this.no('has_sol')
      if ((this.perIp.get(ip) ?? 0) >= this.limits.perIpDay) return this.no('ip_limit')
      if ((this.saved.days[day] ?? 0) >= this.limits.perDay) return this.no('daily_cap')
      if ((await this.d.potBalance()) < DRIP_LAMPORTS + FEE) return this.no('dry')
      let sig: string
      try { sig = await this.d.send(wallet, DRIP_LAMPORTS) } catch (e) {
        console.error('[drip] send failed:', (e as Error)?.message ?? e)
        return this.no('error')
      }
      this.perIp.set(ip, (this.perIp.get(ip) ?? 0) + 1)
      this.saved.days[day] = (this.saved.days[day] ?? 0) + 1
      this.saved.wallets[wallet] = { at: Math.floor(this.d.now() / 1000), sig }
      this.save()
      return { ok: true, sig, lamports: Number(DRIP_LAMPORTS) }
    } finally { this.inFlight.delete(wallet) }
  }
}
