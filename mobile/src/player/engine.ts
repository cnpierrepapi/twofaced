// The phone's player: wallet, play key, sign-in to the private rollup, balances, and every money action with honest
// status. A port of the web app's lib/usePlayer.ts (same steps, same plans, same plain words), as plain code so Node
// can test it (engine.test.ts). The hook (usePhonePlayer.ts) plugs in Mobile Wallet Adapter and Android's encrypted
// storage. PLAN 16: the wallet signs ONE message at sign-in (the play key comes from it) and plain transfers into the
// play key; the play key signs everything else, no popup. His call 10 Dec: the play key is remembered on the phone.
import { Keypair, PublicKey, SystemProgram, Transaction, type TransactionInstruction } from '@solana/web3.js'
import { TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token'
import { DELEGATION_PROGRAM_ID, EPHEMERAL_SPL_TOKEN_PROGRAM_ID, deriveEphemeralAta, deriveShuttleEphemeralAta } from '@magicblock-labs/ephemeral-rollups-sdk'
import { ADDS_PAUSED_NOTE, addsPaused } from '../../../app/src/lib/addpause.ts'
import { betPda, decodeBet, profilePda, type Network } from '../../../app/src/lib/game.ts'
import { DECIMALS, currenciesFor, mintOf, type Currency } from '../../../app/src/lib/currency.ts'
import {
  SHUTTLE_FEE_LAMPORTS, SHUTTLE_META_SIZE, challengeIx, depositPlan, joinIxs, newShuttleId, parseShuttleMeta, placeBetIxs,
  recoverPlan, shuttleAddPlan, shuttleOutPlan, shuttleRecord, toUnits, tokenAccount,
} from '../../../app/src/lib/tx.ts'
import { betLanded, calloutLanded, type Landed } from '../../../app/src/lib/landed.ts'
import { derivePlayKey, fundPlan, homePlan, playKeyMessage, sweepPlan, takeOutTopUp, TX_FEE_LAMPORTS } from '../../../app/src/lib/playkey.ts'
import { explorerLink } from './links.ts'
import { wantsDrip } from '../../../app/src/lib/drip.ts'
import { emptyMoney, type Busy, type Money, type Parked, type PlayerState } from './types.ts'

/** The few Connection calls the engine makes (a real @solana/web3.js Connection fits). */
export interface ConnLike {
  getMultipleAccountsInfo(keys: PublicKey[], c?: any): Promise<({ lamports: number; owner: PublicKey; data: Buffer } | null)[]>
  getAccountInfo(key: PublicKey, c?: any): Promise<{ lamports: number; owner: PublicKey; data: Buffer } | null>
  getBalance(key: PublicKey, c?: any): Promise<number>
  getLatestBlockhash(c?: any): Promise<{ blockhash: string; lastValidBlockHeight: number }>
  getMinimumBalanceForRentExemption(size: number): Promise<number>
  getProgramAccounts(program: PublicKey, c?: any): Promise<readonly { pubkey: PublicKey; account: { data: Buffer } }[]>
  sendRawTransaction(raw: Buffer | Uint8Array, o?: any): Promise<string>
  getSignatureStatuses(sigs: string[]): Promise<{ value: ({ confirmationStatus?: string; err: unknown } | null)[] }>
}
export interface WalletPort {
  connect(): Promise<PublicKey>
  disconnect(): Promise<void>
  /** the 64-byte ed25519 signature over `message` */
  signMessage(message: Uint8Array): Promise<Uint8Array>
  signTransaction(tx: Transaction): Promise<Transaction>
}
export interface StorePort { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void>; del(k: string): Promise<void> }
export interface EngineDeps {
  network: Network
  base: ConnLike
  tee: (token: string) => ConnLike
  authToken: (k: Keypair) => Promise<{ token: string; expiresAt: number }>
  wallet: WalletPort
  store: StorePort
  sleep: (ms: number) => Promise<void>
  onChange: (s: EngineState) => void
  /** free devnet SOL for a wallet with almost none (server drip); absent = never asked */
  drip?: (wallet: string) => Promise<{ sent: boolean; message: string }>
}
export interface EngineState extends PlayerState { connecting: boolean; justLanded: Landed | null }

const PARKED_AFTER_MS = 45_000
const TOKEN_ACCOUNT_SIZE = 165
export const FEE_SOL = Number(SHUTTLE_FEE_LAMPORTS) / 1e9
const keyName = (net: Network) => `tf-playkey-${net}`
const teeName = (net: Network) => `tf-tee-${net}`

/** Connect found no wallet app to talk to. Status (ui/Shell.tsx) adds the buttons that get you one. */
export const NO_WALLET_APP = 'You need a Solana wallet app on this phone first. Get one, then come back and tap Connect.'
export const noWalletApp = (b: Busy) => b.kind === 'error' && b.message === NO_WALLET_APP

/** Plain-language errors (no codes, no blame). Same words as the web app. */
export function plain(e: any): string {
  const m = `${e?.message ?? e}`
  if (e?.code === 'ERROR_WALLET_NOT_FOUND' || /no installed wallet/i.test(m)) return NO_WALLET_APP
  if (/ADDS_PAUSED/.test(m)) return ADDS_PAUSED_NOTE
  if (/User rejected|rejected the request|declined|cancel/i.test(m)) return 'You closed the wallet window. Nothing was sent.'
  if (/insufficient|0x1\b|Attempt to debit/i.test(m)) return 'Not enough in the wallet for that, plus the network fee.'
  if (/BettingClosed|6006/.test(m)) return 'Betting just closed for this round.'
  if (/AlreadyBet|6009/.test(m)) return 'You already have a bet in this round.'
  if (/RoundFull|6010/.test(m)) return 'This round is full (32 players). Catch the next one.'
  if (/NoBetInRound|6012/.test(m)) return 'Place a bet in this round first, then call people out.'
  if (/TooManyChallenges|6016/.test(m)) return 'You have used all 3 call-outs this round.'
  if (/DuplicateChallenge|6015/.test(m)) return 'You already called that player out.'
  if (/NOT_LIVE/.test(m)) return 'Your first add is still reaching the game. Try again in a few seconds.'
  if (/MORE_THAN_IN_PLAY/.test(m)) return 'That is more than you have in play.'
  if (/STILL_MOVING/.test(m)) return 'The network is slow. Your money is on its way: check your balance in a minute.'
  if (/NO_PLAY_KEY/.test(m)) return 'Sign in first (top right).'
  if (/NO_WALLET/.test(m)) return 'Connect your wallet first (top right).'
  if (/blockhash|timed out|not confirmed/i.test(m)) return 'The network was slow and it timed out. Check your balance, then try again.'
  return 'That did not go through. Nothing was taken. Try again in a moment.'
}

/** Public nodes refuse bursts ("429"): try again after 1.5 s, 3 s, 6 s. */
async function retry<T>(fn: () => Promise<T>, sleep: (ms: number) => Promise<void>, tries = 4): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn() } catch (e: any) {
      if (i >= tries - 1 || !/429|Too many requests|fetch failed|Failed to fetch|timed out|Network request failed/i.test(`${e?.message ?? e}`)) throw e
      await sleep(1500 * 2 ** i)
    }
  }
}

export class PlayerEngine {
  state: EngineState = { address: null, wallet: null, signedIn: false, joined: null, sol: null, keyLamports: 0n, money: { SOL: { ...emptyMoney }, USDC: { ...emptyMoney }, SKR: { ...emptyMoney } }, parked: [], busy: { kind: 'idle' }, connecting: false, justLanded: null }
  private walletKey: PublicKey | null = null
  private key: Keypair | null = null
  private teeConn: ConnLike | null = null
  private firstSeen = new Map<string, number>()
  private needScan = true
  private dripAsked = new Set<string>()
  constructor(private d: EngineDeps) {}

  private set(p: Partial<EngineState>) { this.state = { ...this.state, ...p }; this.d.onChange(this.state) }
  private busy(b: Busy) { this.set({ busy: b }) }
  private r<T>(fn: () => Promise<T>) { return retry(fn, this.d.sleep) }
  private mint(c: Currency) { return new PublicKey(mintOf(this.d.network, c)) }
  /** The currencies this network runs (mainnet SOL + SKR, devnet SOL + test-USDC); same rule as the web. */
  private get cs() { return currenciesFor(this.d.network) }

  // ---------------------------------------------------------------- wallet + play key
  /** Connect the wallet (one popup), then bring back a play key this phone remembers for it (no second popup). */
  async connect() {
    this.set({ connecting: true, busy: { kind: 'idle' } })
    try {
      const w = await this.d.wallet.connect()
      this.switchTo(w)
      await this.restore()
    } catch (e) { this.busy({ kind: 'error', what: 'connect', message: plain(e) }) }
    this.set({ connecting: false })
    await this.refresh()
    await this.maybeDrip()
  }

  /** Free devnet SOL (his ask 10 Dec): asked once per wallet, only on devnet, only under 0.05 SOL. */
  private async maybeDrip() {
    const w = this.state.wallet
    if (!w || !this.d.drip || this.dripAsked.has(w) || !wantsDrip(this.d.network, this.state.sol)) return
    this.dripAsked.add(w)
    const r = await this.d.drip(w)
    if (r.sent) { this.busy({ kind: 'done', what: 'we sent you 0.1 test SOL to play with', link: '' }); await this.d.sleep(2500); await this.refresh() }
    else if (r.message) this.busy({ kind: 'error', what: 'free test SOL', message: r.message })
  }

  /** The wallet app already knows this phone (Mobile Wallet Adapter remembers it between launches): no popup. */
  async adopt(w: PublicKey) {
    this.switchTo(w)
    await this.restore()
    await this.refresh()
    await this.maybeDrip()
  }

  /** A wallet (new or the same). A DIFFERENT wallet drops the play key and rollup sign-in in memory (10 Dec: Fake Wallet
   * handed back a new account mid-add, and the app showed the new wallet next to the old wallet's play key; "send it all
   * home" would then have paid the wrong wallet). restore() then brings back this wallet's own key if the phone has it. */
  private switchTo(w: PublicKey) {
    if (this.walletKey && !this.walletKey.equals(w)) {
      this.key = null
      this.teeConn = null
      this.set({ address: null, signedIn: false, joined: null, keyLamports: 0n, money: { SOL: { ...emptyMoney }, USDC: { ...emptyMoney }, SKR: { ...emptyMoney } }, parked: [] })
    }
    this.walletKey = w
    this.set({ wallet: w.toBase58() })
  }

  private async restore() {
    const w = this.walletKey
    if (!w) return
    try {
      const saved = JSON.parse((await this.d.store.get(keyName(this.d.network))) ?? 'null')
      if (!saved || saved.wallet !== w.toBase58()) return
      const k = Keypair.fromSecretKey(Uint8Array.from(saved.key))
      await this.useKey(k)
    } catch { /* sign in again */ }
  }

  private async useKey(k: Keypair) {
    this.key = k
    this.set({ address: k.publicKey.toBase58() })
    let tok: { token: string; expiresAt: number } | null = null
    try { const t = JSON.parse((await this.d.store.get(teeName(this.d.network))) ?? 'null'); if (t && t.key === k.publicKey.toBase58() && t.expiresAt > Date.now() + 60_000) tok = t } catch { /* none */ }
    if (!tok) {
      const t = await this.d.authToken(k)
      tok = t
      await this.d.store.set(teeName(this.d.network), JSON.stringify({ key: k.publicKey.toBase58(), token: t.token, expiresAt: t.expiresAt }))
    }
    this.teeConn = this.d.tee(tok.token)
    this.set({ signedIn: true })
  }

  /** One message signature: it makes the play key (same wallet, same key, every time, same as on the web). */
  async signIn() {
    const w = this.walletKey
    if (!w) return this.busy({ kind: 'error', what: 'sign in', message: plain(new Error('NO_WALLET')) })
    this.busy({ kind: 'wallet', what: 'sign in' })
    try {
      const sig = await this.d.wallet.signMessage(new TextEncoder().encode(playKeyMessage(w.toBase58(), this.d.network)))
      const k = await derivePlayKey(sig)
      await this.d.store.set(keyName(this.d.network), JSON.stringify({ wallet: w.toBase58(), key: Array.from(k.secretKey) }))
      await this.useKey(k)
      this.busy({ kind: 'idle' })
      this.needScan = true
      await this.refresh()
    } catch (e) { this.busy({ kind: 'error', what: 'sign in', message: plain(e) }) }
  }

  /** Disconnect also forgets the play key on this phone (signing in again brings it back). */
  async disconnect() {
    try { await this.d.wallet.disconnect() } catch { /* already gone */ }
    await this.d.store.del(keyName(this.d.network))
    await this.d.store.del(teeName(this.d.network))
    this.walletKey = null; this.key = null; this.teeConn = null
    this.set({ address: null, wallet: null, signedIn: false, joined: null, sol: null, keyLamports: 0n, money: { SOL: { ...emptyMoney }, USDC: { ...emptyMoney }, SKR: { ...emptyMoney } }, parked: [], busy: { kind: 'idle' } })
  }

  // ---------------------------------------------------------------- balances
  private async findParked(owner: PublicKey): Promise<Parked[]> {
    const metas = await this.r(() => this.d.base.getProgramAccounts(EPHEMERAL_SPL_TOKEN_PROGRAM_ID, {
      commitment: 'confirmed', filters: [{ dataSize: SHUTTLE_META_SIZE }, { memcmp: { offset: 0, bytes: owner.toBase58() } }],
    }))
    if (!metas.length) { this.firstSeen.clear(); this.needScan = false; return [] }
    const pairs = metas.flatMap((m) => this.cs.map((c) => ({ m, c, rec: shuttleRecord(m.pubkey, this.mint(c)) })))
    const recs = await this.r(() => this.d.base.getMultipleAccountsInfo(pairs.map((x) => x.rec), 'confirmed'))
    const now = Date.now(), out: Parked[] = []
    this.needScan = false
    pairs.forEach(({ m, c }, i) => {
      const rec = recs[i]
      if (!rec || !rec.owner.equals(EPHEMERAL_SPL_TOKEN_PROGRAM_ID) || rec.data.length < 72) return
      const units = rec.data.readBigUInt64LE(64)
      if (units === 0n) return
      const id = m.pubkey.toBase58()
      const since = this.firstSeen.get(id) ?? now
      this.firstSeen.set(id, since)
      if (now - since < PARKED_AFTER_MS) { this.needScan = true; return }
      out.push({ meta: id, payer: parseShuttleMeta(Uint8Array.from(m.account.data)).payer.toBase58(), currency: c, units, amount: Number(units) / 10 ** DECIMALS[c], since })
    })
    return out
  }

  async refresh() {
    const w = this.walletKey
    if (!w) return
    try {
      const k = this.key?.publicKey
      const cs = this.cs
      const addrs = [w, ...cs.map((c) => tokenAccount(w, this.mint(c)))]
      if (k) addrs.push(k, profilePda(k), ...cs.flatMap((c) => [tokenAccount(k, this.mint(c)), deriveEphemeralAta(k, this.mint(c))[0]]))
      const all = await this.r(() => this.d.base.getMultipleAccountsInfo(addrs, 'confirmed'))
      const sol = all[0]?.lamports ?? 0
      const money = { SOL: { ...emptyMoney }, USDC: { ...emptyMoney }, SKR: { ...emptyMoney } } as Record<Currency, Money>
      const n = cs.length
      for (const [i, c] of cs.entries()) {
        const dec = 10 ** DECIMALS[c]
        const wa = all[1 + i]
        money[c].wallet = c === 'SOL' ? sol / 1e9 : wa && wa.data.length >= 72 ? Number(wa.data.readBigUInt64LE(64)) / dec : 0
        if (!k) continue
        const held = all[3 + n + i * 2], eata = all[3 + n + i * 2 + 1]
        money[c].keyAccount = !!held && held.owner.equals(TOKEN_PROGRAM_ID)
        money[c].held = money[c].keyAccount && held!.data.length >= 72 ? held!.data.readBigUInt64LE(64) : 0n
        money[c].onRollup = !!eata && eata.owner.equals(DELEGATION_PROGRAM_ID)
        if (this.teeConn && money[c].onRollup) {
          const inPlay = await this.teeConn.getAccountInfo(tokenAccount(k, this.mint(c)), 'confirmed').catch(() => null)
          money[c].live = !!inPlay && inPlay.data.length >= 72 && inPlay.owner.equals(TOKEN_PROGRAM_ID)
          money[c].units = money[c].live ? inPlay!.data.readBigUInt64LE(64) : 0n
          money[c].inPlay = Number(money[c].units) / dec
        } else { money[c].inPlay = money[c].onRollup ? null : 0; money[c].units = money[c].onRollup ? null : 0n }
      }
      const keyLamports = k ? BigInt(all[1 + n]?.lamports ?? 0) : 0n
      const prof = k ? all[2 + n] : null
      const parked = k && this.needScan ? await this.findParked(k).catch(() => null) : null
      this.set({ sol: sol / 1e9, keyLamports, money, joined: k ? !!prof && prof.owner.equals(DELEGATION_PROGRAM_ID) : null, parked: parked ?? this.state.parked })
    } catch { /* keep the last numbers; the next refresh tries again */ }
  }

  // ---------------------------------------------------------------- sending
  private async send(conn: ConnLike, ixs: TransactionInstruction[], what: string, rollup: boolean, final: boolean, by: 'wallet' | Keypair): Promise<string> {
    const { blockhash, lastValidBlockHeight } = await this.r(() => conn.getLatestBlockhash('confirmed'))
    let raw: Buffer
    if (by === 'wallet') {
      if (!this.walletKey) throw new Error('NO_WALLET')
      const tx = new Transaction({ feePayer: this.walletKey, blockhash, lastValidBlockHeight }).add(...ixs)
      this.busy({ kind: 'wallet', what })
      raw = (await this.d.wallet.signTransaction(tx)).serialize()
    } else {
      const tx = new Transaction({ feePayer: by.publicKey, blockhash, lastValidBlockHeight }).add(...ixs)
      tx.sign(by)
      raw = tx.serialize()
    }
    this.busy({ kind: 'confirming', what })
    const sig = await this.r(() => conn.sendRawTransaction(raw, { skipPreflight: false }))
    for (let i = 0; ; i++) {
      const st = (await this.r(() => conn.getSignatureStatuses([sig]))).value[0]
      if (st?.err) throw new Error(JSON.stringify(st.err))
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) break
      if (i > 60) throw new Error('not confirmed: timed out')
      await this.d.sleep(1500)
    }
    if (final) this.busy({ kind: 'done', what, link: explorerLink(sig, this.d.network, rollup) })
    return sig
  }

  private async run(what: string, fn: () => Promise<unknown>) {
    console.log(`[twofaced] start ${what}`) // CI reads this to know a tap reached the app
    this.busy({ kind: 'idle' })
    try { await fn() } catch (e: any) {
      console.error(`[twofaced] ${what} failed:`, e?.message ?? e)
      this.busy({ kind: 'error', what, message: plain(e) })
    }
    this.needScan = true
    await this.refresh()
    // and once more a few seconds later: a node that answers a beat behind can't leave a stale balance on screen
    void this.d.sleep(5000).then(() => this.refresh())
  }

  private need() {
    if (!this.walletKey || !this.key) throw new Error('NO_PLAY_KEY')
    return { w: this.walletKey, k: this.key }
  }
  private lamportsOf = async (a: PublicKey) => BigInt(await this.r(() => this.d.base.getBalance(a, 'confirmed')))
  private accountDeposit = async (k: PublicKey, c: Currency) => {
    const info = await this.r(() => this.d.base.getAccountInfo(tokenAccount(k, this.mint(c)), 'confirmed'))
    return info ? 0n : BigInt(await this.r(() => this.d.base.getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SIZE)))
  }
  /** After a shuttle: wait until MagicBlock has carried it across (its metadata account closes, ~2 s). */
  private async landed(k: PublicKey, c: Currency, id: number, what: string) {
    this.busy({ kind: 'confirming', what: `${what}: arriving` })
    const [meta] = deriveShuttleEphemeralAta(k, this.mint(c), id)
    for (let i = 0; i < 20; i++) {
      await this.d.sleep(2000)
      const info = await this.r(() => this.d.base.getAccountInfo(meta, 'confirmed')).catch(() => undefined)
      if (info === null) return
    }
    throw new Error('STILL_MOVING')
  }

  // ---------------------------------------------------------------- money
  addCost(c: Currency, units: bigint) {
    if (!this.walletKey || !this.key) return null
    return fundPlan({ wallet: this.walletKey, playKey: this.key.publicKey, currency: c, mint: this.mint(c), units, first: !this.state.money[c].onRollup, playKeyLamports: this.state.keyLamports, network: this.d.network })
  }
  outCost() { return takeOutTopUp(this.state.keyLamports) }

  deposit(c: Currency, text: string) {
    return this.run(`add ${c}`, async () => {
      if (addsPaused(this.d.network)) throw new Error('ADDS_PAUSED')
      const { w, k } = this.need()
      const amount = toUnits(text, c)
      if (!amount || amount <= 0n) throw new Error('bad amount')
      const m = this.state.money[c]
      const first = !m.onRollup
      if (!first && (!this.teeConn || !m.live)) throw new Error('NOT_LIVE')
      const extra = !first && c === 'SOL' ? await this.accountDeposit(k.publicKey, c) : 0n
      const plan = fundPlan({ wallet: w, playKey: k.publicKey, currency: c, mint: this.mint(c), units: amount, first, playKeyLamports: await this.lamportsOf(k.publicKey), extraLamports: extra, network: this.d.network })
      if (plan.ixs.length) await this.send(this.d.base, plan.ixs, `add ${c}: wallet to your play key`, false, false, 'wallet')
      if (first) {
        const prof = await this.r(() => this.d.base.getAccountInfo(profilePda(k.publicKey), 'confirmed'))
        if (!prof || !prof.owner.equals(DELEGATION_PROGRAM_ID)) await this.send(this.d.base, joinIxs(k.publicKey), 'set up your seat', false, false, k)
        const [eata] = deriveEphemeralAta(k.publicKey, this.mint(c))
        const info = await this.r(() => this.d.base.getAccountInfo(eata, 'confirmed'))
        const steps = depositPlan({ owner: k.publicKey, mint: this.mint(c), amount, eataExists: !!info, eataDelegated: !!info && info.owner.equals(DELEGATION_PROGRAM_ID) })
        await this.send(this.d.base, steps.map((s) => s.ix), `add ${c}`, false, true, k)
        return
      }
      const id = newShuttleId()
      const steps = await shuttleAddPlan({ owner: k.publicKey, mint: this.mint(c), amount, shuttleId: id })
      const sig = await this.send(this.d.base, steps.map((s) => s.ix), `add ${c}`, false, false, k)
      await this.landed(k.publicKey, c, id, `add ${c}`)
      this.busy({ kind: 'done', what: `add ${c}`, link: explorerLink(sig, this.d.network, false) })
    })
  }

  withdraw(c: Currency, text: string, all: boolean) {
    return this.run(`take out ${c}`, async () => {
      const { w, k } = this.need()
      if (!this.teeConn) throw new Error('NO_PLAY_KEY')
      const have = this.state.money[c].units ?? 0n
      const amount = all ? have : toUnits(text, c)
      if (!amount || amount <= 0n) throw new Error('bad amount')
      if (amount > have) throw new Error('MORE_THAN_IN_PLAY')
      const extra = await this.accountDeposit(k.publicKey, c)
      const top = takeOutTopUp(await this.lamportsOf(k.publicKey), extra)
      if (top > 0n) await this.send(this.d.base, [SystemProgram.transfer({ fromPubkey: w, toPubkey: k.publicKey, lamports: top })], `take out ${c}: the transfer fee`, false, false, 'wallet')
      const pre = extra > 0n ? [createAssociatedTokenAccountIdempotentInstruction(k.publicKey, tokenAccount(k.publicKey, this.mint(c)), k.publicKey, this.mint(c))] : []
      const id = newShuttleId()
      const steps = await shuttleOutPlan({ owner: k.publicKey, mint: this.mint(c), amount, shuttleId: id })
      await this.send(this.d.base, [...pre, ...steps.map((s) => s.ix)], `take out ${c}`, false, false, k)
      await this.landed(k.publicKey, c, id, `take out ${c}`)
      await this.send(this.d.base, homePlan({ playKey: k.publicKey, wallet: w, currency: c, mint: this.mint(c), units: amount }), `take out ${c}: to your wallet`, false, true, k)
    })
  }

  sendHome() {
    return this.run('send it all to your wallet', async () => {
      const { w, k } = this.need()
      const tokens = this.cs.filter((c) => this.state.money[c].keyAccount).map((c) => ({ mint: this.mint(c), units: this.state.money[c].held }))
      const ixs = sweepPlan({ playKey: k.publicKey, wallet: w, lamports: await this.lamportsOf(k.publicKey), tokens })
      if (!ixs.length) return this.busy({ kind: 'done', what: 'nothing to send', link: '' })
      await this.send(this.d.base, ixs, 'send it all to your wallet', false, true, k)
    })
  }

  recover(x: Parked) {
    return this.run(`recover ${x.currency}`, async () => {
      const { w, k } = this.need()
      const steps = recoverPlan({ owner: k.publicKey, mint: this.mint(x.currency), meta: new PublicKey(x.meta), payer: new PublicKey(x.payer) })
      const top = takeOutTopUp(await this.lamportsOf(k.publicKey))
      if (top > 0n) await this.send(this.d.base, [SystemProgram.transfer({ fromPubkey: w, toPubkey: k.publicKey, lamports: top })], `recover ${x.currency}: the network fee`, false, false, 'wallet')
      await this.send(this.d.base, steps.map((s) => s.ix), `recover ${x.currency}`, false, false, k)
      await this.send(this.d.base, homePlan({ playKey: k.publicKey, wallet: w, currency: x.currency, mint: this.mint(x.currency), units: x.units }), `recover ${x.currency}: to your wallet`, false, true, k)
      this.firstSeen.delete(x.meta)
      this.set({ parked: this.state.parked.filter((p) => p.meta !== x.meta) })
    })
  }

  // ---------------------------------------------------------------- play
  bet(o: { slotId: number; currency: Currency; call: number; real: number; text: string; sides: readonly [string, string] }) {
    return this.run('place your bluff', async () => {
      const { k } = this.need()
      if (!this.teeConn) throw new Error('NO_PLAY_KEY')
      const amount = toUnits(o.text, o.currency)
      if (!amount || amount <= 0n) throw new Error('bad amount')
      await this.send(this.teeConn, placeBetIxs({ player: k.publicKey, slotId: o.slotId, mint: this.mint(o.currency), call: o.call, real: o.real, amount }), 'place your bluff', true, true, k)
      const side = (s: number) => (s === 1 ? o.sides[0] : o.sides[1])
      this.set({ justLanded: betLanded({ call: side(o.call), real: side(o.real), amountText: o.text.trim(), currency: o.currency }) })
    })
  }

  challenge(o: { slotId: number; target: number; saysLie: boolean; targetName: string }) {
    return this.run(o.saysLie ? 'call LIAR' : 'call HONEST', async () => {
      const { k } = this.need()
      if (!this.teeConn) throw new Error('NO_PLAY_KEY')
      await this.send(this.teeConn, [challengeIx({ player: k.publicKey, slotId: o.slotId, target: o.target, saysLie: o.saysLie })], o.saysLie ? 'call LIAR' : 'call HONEST', true, true, k)
      this.set({ justLanded: calloutLanded({ target: o.targetName, saysLie: o.saysLie }) })
    })
  }

  async readMyBets(seats: { slotId: number; round: number; currency: Currency }[]) {
    const out: Record<number, { realSide: number; amount: number }> = {}
    const k = this.key, tee = this.teeConn
    if (!k || !tee || !seats.length) return out
    const infos = await tee.getMultipleAccountsInfo(seats.map((x) => betPda(x.slotId, k.publicKey)), 'confirmed')
    infos.forEach((info, i) => {
      if (!info?.data.length) return
      try { const b = decodeBet(info.data, seats[i].currency); if (b.round === seats[i].round) out[seats[i].slotId] = { realSide: b.realSide, amount: b.amount } } catch { /* not a bet */ }
    })
    return out
  }

  clearBusy() { this.busy({ kind: 'idle' }) }
  clearLanded() { this.set({ justLanded: null }) }
}

export const TX_FEE = TX_FEE_LAMPORTS
