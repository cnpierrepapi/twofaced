// The connected player: wallet, play key, sign-in to the private rollup, balances, and every money action with honest
// status ("Waiting for your wallet...", "Confirming...", then the result with a link).
//
// PLAN 16 (his pick 7 Dec): the PLAY KEY is the player (lib/playkey.ts). The wallet signs one message at sign-in (the
// play key comes from that signature) and plain transfers into the play key when money goes in or a take-out fee is
// due. Everything else (seat, first add, shuttle adds and take-outs, bets, call-outs, sending money home) is signed by
// the play key with no popup, because Phantom blocks rollup bets ("Failed to simulate") and token approvals.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, type TransactionInstruction } from '@solana/web3.js'
import { TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction } from '@solana/spl-token'
import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { DELEGATION_PROGRAM_ID, EPHEMERAL_SPL_TOKEN_PROGRAM_ID, deriveEphemeralAta, deriveShuttleEphemeralAta, getAuthToken } from '@magicblock-labs/ephemeral-rollups-sdk'
import nacl from 'tweetnacl'
import { ADDS_PAUSED_NOTE, addsPaused } from './addpause'
import { askDrip, wantsDrip } from './drip'
import { ENDPOINTS, betPda, decodeBet, profilePda, type Network } from './game'
import { DECIMALS, currenciesFor, mintOf, type Currency } from './currency'
import {
  SHUTTLE_FEE_LAMPORTS, SHUTTLE_META_SIZE, challengeIx, depositPlan, joinIxs, newShuttleId, parseShuttleMeta, placeBetIxs,
  recoverPlan, shuttleAddPlan, shuttleOutPlan, shuttleRecord, toUnits, tokenAccount,
} from './tx'
import { betLanded, calloutLanded, type Landed } from './landed'
import { derivePlayKey, fundPlan, homePlan, loadPlayKey, playKeyMessage, savePlayKey, sweepPlan, takeOutTopUp, TX_FEE_LAMPORTS } from './playkey'

export type Busy = { kind: 'idle' } | { kind: 'wallet' | 'confirming'; what: string } | { kind: 'done'; what: string; link: string } | { kind: 'error'; what: string; message: string }
/** wallet = in the connected wallet; inPlay/units = the play key's game balance on the rollup; live = the rollup has
 * the game account (a later add can use the shuttle); held = what sits in the play key itself on Solana (tokens). */
export interface Money { wallet: number | null; inPlay: number | null; units: bigint | null; onRollup: boolean; live: boolean; held: bigint; keyAccount: boolean }
/** Money a shuttle carried that never merged (it sits on Solana until someone runs eSPL #32 for it). */
export interface Parked { meta: string; payer: string; currency: Currency; units: bigint; amount: number; since: number }
export interface PlayerState {
  /** the play key: the player in the game (seat, bets, names, profile) */
  address: string | null
  /** the connected wallet */
  wallet: string | null
  signedIn: boolean
  joined: boolean | null
  /** wallet SOL */
  sol: number | null
  /** SOL in the play key on Solana (fees, its reserve, anything waiting to go home) */
  keyLamports: bigint
  money: Record<Currency, Money>
  parked: Parked[]
  busy: Busy
}

const empty: Money = { wallet: null, inPlay: null, units: null, onRollup: false, live: false, held: 0n, keyAccount: false }
/** A shuttle in flight is briefly unmerged too (~1-3 s); only call it parked after this long. */
const PARKED_AFTER_MS = 45_000
const FEE_SOL = Number(SHUTTLE_FEE_LAMPORTS) / 1e9
const TOKEN_ACCOUNT_SIZE = 165
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** Public RPC nodes refuse bursts ("429 Too many requests"): try again after 1.5 s, 3 s, 6 s before giving up. */
export async function retry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn() } catch (e: any) {
      if (i >= tries - 1 || !/429|Too many requests|fetch failed|Failed to fetch|timed out/i.test(`${e?.message ?? e}`)) throw e
      await wait(1500 * 2 ** i)
    }
  }
}
const TOKEN_KEY = (w: string, net: Network) => `tf-tee-${net}-${w}`

/** Plain-language errors (no codes, no blame). */
function plain(e: any): string {
  const m = `${e?.message ?? e}`
  if (/ADDS_PAUSED/.test(m)) return ADDS_PAUSED_NOTE
  if (/User rejected|rejected the request|declined/i.test(m)) return 'You closed the wallet window. Nothing was sent.'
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
  if (/blockhash|timed out|not confirmed/i.test(m)) return 'The network was slow and it timed out. Check your balance, then try again.'
  return 'That did not go through. Nothing was taken. Try again in a moment.'
}

export function explorerLink(sig: string, network: Network, rollup: boolean): string {
  const cluster = network === 'mainnet' ? '' : '?cluster=devnet'
  if (!rollup) return `https://explorer.solana.com/tx/${sig}${cluster}`
  return `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(ENDPOINTS[network].tee)}`
}

const teeConnection = (network: Network, token: string) => new Connection(`${ENDPOINTS[network].tee}?token=${token}`, 'confirmed')

export function usePlayer(network: Network) {
  const { publicKey, signMessage, signTransaction, connected } = useWallet()
  const { connection: base } = useConnection()
  const [tee, setTee] = useState<Connection | null>(null)
  const [key, setKey] = useState<Keypair | null>(null)
  const [st, setSt] = useState<PlayerState>({ address: null, wallet: null, signedIn: false, joined: null, sol: null, keyLamports: 0n, money: { SOL: empty, USDC: empty, SKR: empty }, parked: [], busy: { kind: 'idle' } })
  const busy = (b: Busy) => setSt((s) => ({ ...s, busy: b }))
  // the "it's in" dialog after a bet or a call-out lands (his pick 7 Dec night)
  const [justLanded, setJustLanded] = useState<Landed | null>(null)
  const wallet = publicKey?.toBase58() ?? null
  const address = key?.publicKey.toBase58() ?? null
  /** The currencies this network runs (mainnet SOL + SKR, devnet SOL + test-USDC): balances, parked money and sweeps
   * look at these only. */
  const cs = currenciesFor(network)
  const mint = (c: Currency) => new PublicKey(mintOf(network, c))

  /** The play key signs in to the private rollup itself (a local signature, no wallet popup). Tokens last 30 days. */
  const teeFor = useCallback(async (k: Keypair) => {
    const name = TOKEN_KEY(k.publicKey.toBase58(), network)
    try {
      const saved = JSON.parse(sessionStorage.getItem(name) ?? 'null')
      if (saved && saved.expiresAt > Date.now() + 60_000) return teeConnection(network, saved.token)
    } catch { /* nothing saved */ }
    const { token, expiresAt } = await getAuthToken(ENDPOINTS[network].tee, k.publicKey, async (m: Uint8Array) => nacl.sign.detached(m, k.secretKey))
    sessionStorage.setItem(name, JSON.stringify({ token, expiresAt }))
    return teeConnection(network, token)
  }, [network])

  // a play key from earlier in this tab
  useEffect(() => {
    setTee(null)
    setKey(null)
    if (!wallet) return
    const k = loadPlayKey(sessionStorage, network, wallet)
    if (!k) return
    setKey(k)
    teeFor(k).then(setTee).catch(() => { /* sign in again */ })
  }, [wallet, network, teeFor])

  /** One message signature: it makes the play key (same wallet, same key, every time), which then signs in to the rollup. */
  const signIn = useCallback(async () => {
    if (!publicKey || !signMessage) return busy({ kind: 'error', what: 'sign in', message: 'This wallet cannot sign messages. Try Phantom, Solflare or Backpack.' })
    busy({ kind: 'wallet', what: 'sign in' })
    try {
      const signature = await signMessage(new TextEncoder().encode(playKeyMessage(publicKey.toBase58(), network)))
      const k = await derivePlayKey(signature)
      savePlayKey(sessionStorage, network, publicKey.toBase58(), k)
      setKey(k)
      setTee(await teeFor(k))
      busy({ kind: 'idle' })
    } catch (e) { busy({ kind: 'error', what: 'sign in', message: plain(e) }) }
  }, [publicKey, signMessage, network, teeFor])

  // Parked money: shuttle metadata accounts the play key owns (72 bytes, owner first) whose balance record is back on
  // Solana with money on it. One indexed query; the first sighting starts a clock so a shuttle still in flight isn't flagged.
  // Scanned at sign-in, after every add / take-out, and while a sighting waits to be confirmed; never on idle polls
  // (getProgramAccounts costs 10x a balance read on Helius).
  const firstSeen = useRef(new Map<string, number>())
  const needScan = useRef(true)
  const findParked = useCallback(async (owner: PublicKey): Promise<Parked[]> => {
    const metas = await retry(() => base.getProgramAccounts(EPHEMERAL_SPL_TOKEN_PROGRAM_ID, {
      commitment: 'confirmed', filters: [{ dataSize: SHUTTLE_META_SIZE }, { memcmp: { offset: 0, bytes: owner.toBase58() } }],
    }))
    if (!metas.length) { firstSeen.current.clear(); needScan.current = false; return [] }
    const pairs = metas.flatMap((m) => cs.map((c) => ({ m, c, rec: shuttleRecord(m.pubkey, mint(c)) })))
    const recs = await retry(() => base.getMultipleAccountsInfo(pairs.map((x) => x.rec), 'confirmed'))
    const now = Date.now(), out: Parked[] = []
    needScan.current = false
    pairs.forEach(({ m, c }, i) => {
      const r = recs[i]
      if (!r || !r.owner.equals(EPHEMERAL_SPL_TOKEN_PROGRAM_ID) || r.data.length < 72) return
      const units = r.data.readBigUInt64LE(64)
      if (units === 0n) return
      const id = m.pubkey.toBase58()
      const since = firstSeen.current.get(id) ?? now
      firstSeen.current.set(id, since)
      if (now - since < PARKED_AFTER_MS) { needScan.current = true; return }
      out.push({ meta: id, payer: parseShuttleMeta(m.account.data).payer.toBase58(), currency: c, units, amount: Number(units) / 10 ** DECIMALS[c], since })
    })
    return out
  }, [base, network])

  // balances: the wallet (SOL + each currency), the play key on Solana (SOL + tokens), its game balance on the rollup,
  // whether its game account is on the rollup, its seat record
  const refresh = useCallback(async () => {
    if (!publicKey) return
    try {
      const k = key?.publicKey
      const addrs = [publicKey, ...cs.map((c) => tokenAccount(publicKey, mint(c)))]
      if (k) addrs.push(k, profilePda(k), ...cs.flatMap((c) => [tokenAccount(k, mint(c)), deriveEphemeralAta(k, mint(c))[0]]))
      const all = await retry(() => base.getMultipleAccountsInfo(addrs, 'confirmed'))
      const sol = all[0]?.lamports ?? 0
      const money = { SOL: { ...empty }, USDC: { ...empty }, SKR: { ...empty } } as Record<Currency, Money>
      const n = cs.length
      for (const [i, c] of cs.entries()) {
        const d = 10 ** DECIMALS[c]
        const w = all[1 + i]
        money[c].wallet = c === 'SOL' ? sol / 1e9 : w && w.data.length >= 72 ? Number(w.data.readBigUInt64LE(64)) / d : 0
        if (!k) continue
        const held = all[3 + n + i * 2], eata = all[3 + n + i * 2 + 1]
        money[c].keyAccount = !!held && held.owner.equals(TOKEN_PROGRAM_ID)
        money[c].held = money[c].keyAccount && held!.data.length >= 72 ? held!.data.readBigUInt64LE(64) : 0n
        money[c].onRollup = !!eata && eata.owner.equals(DELEGATION_PROGRAM_ID)
        if (tee && money[c].onRollup) {
          const inPlay = await tee.getAccountInfo(tokenAccount(k, mint(c)), 'confirmed').catch(() => null)
          // live = the rollup holds a healthy copy (token program owner); a stale copy can't take a shuttle
          money[c].live = !!inPlay && inPlay.data.length >= 72 && inPlay.owner.equals(TOKEN_PROGRAM_ID)
          money[c].units = money[c].live ? inPlay!.data.readBigUInt64LE(64) : 0n
          money[c].inPlay = Number(money[c].units) / d
        } else { money[c].inPlay = money[c].onRollup ? null : 0; money[c].units = money[c].onRollup ? null : 0n }
      }
      const keyLamports = k ? BigInt(all[1 + n]?.lamports ?? 0) : 0n
      const prof = k ? all[2 + n] : null
      const parked = k && needScan.current ? await findParked(k).catch(() => null) : null
      setSt((s) => ({
        ...s, address: k?.toBase58() ?? null, wallet: publicKey.toBase58(), signedIn: !!tee && !!k, sol: sol / 1e9, keyLamports, money,
        joined: k ? !!prof && prof.owner.equals(DELEGATION_PROGRAM_ID) : null, parked: parked ?? s.parked,
      }))
    } catch { /* keep the last numbers; the next refresh tries again */ }
  }, [publicKey, key, base, tee, network, findParked])

  // One balance read on connect / sign-in, then every 20 s. The timer calls the LATEST refresh through a ref and only
  // restarts when the wallet, its sign-in or the network changes: keyed on `refresh` itself it restarted on every
  // re-render and read balances ~5 times a second (6 Dec, 298 reads/min idle, our /rpc limiter answered 429).
  const refreshRef = useRef(refresh)
  useEffect(() => { refreshRef.current = refresh })
  const signedIn = !!tee && !!key
  useEffect(() => {
    if (!connected) { setSt((s) => ({ ...s, address: null, wallet: null, signedIn: false, joined: null, sol: null, keyLamports: 0n, money: { SOL: empty, USDC: empty, SKR: empty }, parked: [] })); return }
    void refreshRef.current()
    const id = window.setInterval(() => void refreshRef.current(), 20_000)
    return () => window.clearInterval(id)
  }, [connected, wallet, address, signedIn, network])

  // Free devnet SOL (his ask 10 Dec): a wallet that connects with under 0.05 test SOL gets 0.1 from our drip, once.
  const dripAsked = useRef(new Set<string>())
  useEffect(() => {
    if (!wallet || !wantsDrip(network, st.sol) || dripAsked.current.has(wallet)) return
    dripAsked.current.add(wallet)
    void askDrip('', wallet).then((r) => {
      if (r.sent) { busy({ kind: 'done', what: 'we sent you 0.1 test SOL to play with', link: '' }); setTimeout(() => void refreshRef.current(), 2500) }
      else if (r.message) busy({ kind: 'error', what: 'free test SOL', message: r.message })
    })
  }, [wallet, network, st.sol])

  /** Send and wait for "confirmed". `by` = 'wallet' (a popup) or the play key (signs here, no popup, pays the fee). */
  const send = useCallback(async (conn: Connection, ixs: TransactionInstruction[], what: string, rollup: boolean, final: boolean, by: 'wallet' | Keypair): Promise<string> => {
    const { blockhash, lastValidBlockHeight } = await retry(() => conn.getLatestBlockhash('confirmed'))
    let raw: Buffer
    if (by === 'wallet') {
      if (!publicKey || !signTransaction) throw new Error('no wallet')
      const tx = new Transaction({ feePayer: publicKey, blockhash, lastValidBlockHeight }).add(...ixs)
      busy({ kind: 'wallet', what })
      raw = (await signTransaction(tx)).serialize()
    } else {
      const tx = new Transaction({ feePayer: by.publicKey, blockhash, lastValidBlockHeight }).add(...ixs)
      tx.sign(by)
      raw = tx.serialize()
    }
    busy({ kind: 'confirming', what })
    const sig = await retry(() => conn.sendRawTransaction(raw, { skipPreflight: false }))
    // poll for "confirmed" (no long-lived socket to drop); give up when the blockhash expires (~60-90 s)
    for (let i = 0; ; i++) {
      const s = (await retry(() => conn.getSignatureStatuses([sig]))).value[0]
      if (s?.err) throw new Error(JSON.stringify(s.err))
      if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) break
      if (i > 60) throw new Error('not confirmed: timed out')
      await wait(1500)
    }
    if (final) busy({ kind: 'done', what, link: explorerLink(sig, network, rollup) })
    return sig
  }, [publicKey, signTransaction, network])

  const run = useCallback(async (what: string, fn: () => Promise<unknown>) => {
    busy({ kind: 'idle' })
    try { await fn() } catch (e: any) {
      // the raw reason, for support (the node's own words, e.g. "Blockhash not found"); the screen shows plain words
      console.error(`[twofaced] ${what} failed:`, e?.transactionError?.message ?? '', e?.message ?? e, e?.logs ?? e?.transactionLogs ?? '')
      busy({ kind: 'error', what, message: plain(e) })
    }
    needScan.current = true
    void refresh()
  }, [refresh])

  const need = () => {
    if (!publicKey || !key) throw new Error('NO_PLAY_KEY')
    return { w: publicKey, k: key }
  }
  const lamportsOf = async (a: PublicKey) => BigInt(await retry(() => base.getBalance(a, 'confirmed')))
  /** The deposit for the play key's own token account, if it has to be made (0 when it exists). */
  const accountDeposit = async (k: PublicKey, c: Currency) => {
    const info = await retry(() => base.getAccountInfo(tokenAccount(k, mint(c)), 'confirmed'))
    return info ? 0n : BigInt(await retry(() => base.getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SIZE)))
  }

  /** After a shuttle transaction: wait until MagicBlock has carried it across (the shuttle's metadata account closes,
   * ~2 s in the 6 Dec test). If it is still there after 40 s the next refresh decides (parked or slow). */
  const landed = async (k: PublicKey, c: Currency, id: number, what: string) => {
    busy({ kind: 'confirming', what: `${what}: arriving` })
    const [meta] = deriveShuttleEphemeralAta(k, mint(c), id)
    for (let i = 0; i < 20; i++) {
      await wait(2000)
      const info = await retry(() => base.getAccountInfo(meta, 'confirmed')).catch(() => undefined)
      if (info === null) return
    }
    throw new Error('STILL_MOVING')
  }

  /** What an add will cost the wallet, before it signs (see playkey.fundPlan). */
  const addCost = (c: Currency, units: bigint) => {
    if (!publicKey || !key) return null
    return fundPlan({ wallet: publicKey, playKey: key.publicKey, currency: c, mint: mint(c), units, first: !st.money[c].onRollup, playKeyLamports: st.keyLamports, network })
  }

  // Adding: the wallet sends the money (and any fee the play key is short of) to the play key: one popup. Then the play
  // key moves it into the game: the first add hands the game account to the rollup (no shuttle fee); every later add
  // uses the shuttle (0.003 SOL), and only once the rollup has the game account, so the shuttle can't arrive first and park.
  const deposit = (c: Currency, text: string) => run(`add ${c}`, async () => {
    if (addsPaused(network)) throw new Error('ADDS_PAUSED')
    const { w, k } = need()
    const amount = toUnits(text, c)
    if (!amount || amount <= 0n) throw new Error('bad amount')
    const m = st.money[c]
    const first = !m.onRollup
    if (!first && (!tee || !m.live)) throw new Error('NOT_LIVE')
    const extra = !first && c === 'SOL' ? await accountDeposit(k.publicKey, c) : 0n
    const plan = fundPlan({ wallet: w, playKey: k.publicKey, currency: c, mint: mint(c), units: amount, first, playKeyLamports: await lamportsOf(k.publicKey), extraLamports: extra, network })
    if (plan.ixs.length) await send(base, plan.ixs, `add ${c}: wallet to your play key`, false, false, 'wallet')
    if (first) {
      const prof = await retry(() => base.getAccountInfo(profilePda(k.publicKey), 'confirmed'))
      if (!prof || !prof.owner.equals(DELEGATION_PROGRAM_ID)) await send(base, joinIxs(k.publicKey), 'set up your seat', false, false, k)
      const [eata] = deriveEphemeralAta(k.publicKey, mint(c))
      const info = await retry(() => base.getAccountInfo(eata, 'confirmed'))
      const steps = depositPlan({ owner: k.publicKey, mint: mint(c), amount, eataExists: !!info, eataDelegated: !!info && info.owner.equals(DELEGATION_PROGRAM_ID) })
      await send(base, steps.map((s) => s.ix), `add ${c}`, false, true, k)
      return
    }
    const id = newShuttleId()
    const steps = await shuttleAddPlan({ owner: k.publicKey, mint: mint(c), amount, shuttleId: id })
    const sig = await send(base, steps.map((s) => s.ix), `add ${c}`, false, false, k)
    await landed(k.publicKey, c, id, `add ${c}`)
    busy({ kind: 'done', what: `add ${c}`, link: explorerLink(sig, network, false) })
  })

  /** What a take-out will cost the wallet, before it signs (the fee top-up; 0 when the play key covers it). */
  const outCost = () => takeOutTopUp(st.keyLamports)

  // Taking out: the play key shuttles it out of the game (the game account stays on the rollup, bets keep riding), then
  // sends it on to the wallet. The wallet only tops up the 0.003 SOL fee when the play key is short of it.
  const withdraw = (c: Currency, text: string, all: boolean) => run(`take out ${c}`, async () => {
    const { w, k } = need()
    if (!tee) throw new Error('NO_PLAY_KEY')
    const have = st.money[c].units ?? 0n
    const amount = all ? have : toUnits(text, c)
    if (!amount || amount <= 0n) throw new Error('bad amount')
    if (amount > have) throw new Error('MORE_THAN_IN_PLAY')
    const extra = await accountDeposit(k.publicKey, c)
    const top = takeOutTopUp(await lamportsOf(k.publicKey), extra)
    if (top > 0n) await send(base, [SystemProgram.transfer({ fromPubkey: w, toPubkey: k.publicKey, lamports: top })], `take out ${c}: the transfer fee`, false, false, 'wallet')
    const pre = extra > 0n ? [createAssociatedTokenAccountIdempotentInstruction(k.publicKey, tokenAccount(k.publicKey, mint(c)), k.publicKey, mint(c))] : []
    const id = newShuttleId()
    const steps = await shuttleOutPlan({ owner: k.publicKey, mint: mint(c), amount, shuttleId: id })
    await send(base, [...pre, ...steps.map((s) => s.ix)], `take out ${c}`, false, false, k)
    await landed(k.publicKey, c, id, `take out ${c}`)
    await send(base, homePlan({ playKey: k.publicKey, wallet: w, currency: c, mint: mint(c), units: amount }), `take out ${c}: to your wallet`, false, true, k)
  })

  /** Everything the play key holds on Solana goes to the wallet (it ends at 0; signed by the play key, no popup). */
  const sendHome = () => run('send it all to your wallet', async () => {
    const { w, k } = need()
    const tokens = cs.filter((c) => st.money[c].keyAccount).map((c) => ({ mint: mint(c), units: st.money[c].held }))
    const ixs = sweepPlan({ playKey: k.publicKey, wallet: w, lamports: await lamportsOf(k.publicKey), tokens })
    if (!ixs.length) return busy({ kind: 'done', what: 'nothing to send', link: '' })
    await send(base, ixs, 'send it all to your wallet', false, true, k)
  })

  // Parked money back to the play key (eSPL #32), then home. Anyone may run #32; the money can only go to its owner.
  const recover = (x: Parked) => run(`recover ${x.currency}`, async () => {
    const { w, k } = need()
    const steps = recoverPlan({ owner: k.publicKey, mint: mint(x.currency), meta: new PublicKey(x.meta), payer: new PublicKey(x.payer) })
    const top = takeOutTopUp(await lamportsOf(k.publicKey))
    if (top > 0n) await send(base, [SystemProgram.transfer({ fromPubkey: w, toPubkey: k.publicKey, lamports: top })], `recover ${x.currency}: the network fee`, false, false, 'wallet')
    await send(base, steps.map((s) => s.ix), `recover ${x.currency}`, false, false, k)
    await send(base, homePlan({ playKey: k.publicKey, wallet: w, currency: x.currency, mint: mint(x.currency), units: x.units }), `recover ${x.currency}: to your wallet`, false, true, k)
    firstSeen.current.delete(x.meta)
    setSt((s) => ({ ...s, parked: s.parked.filter((p) => p.meta !== x.meta) }))
  })

  /** `sides` = the market's two side names (side 1, side 2), for the "it's in" dialog. */
  const bet = (o: { slotId: number; currency: Currency; call: number; real: number; text: string; sides: readonly [string, string] }) => run('place your bluff', async () => {
    const { k } = need()
    if (!tee) throw new Error('NO_PLAY_KEY')
    const amount = toUnits(o.text, o.currency)
    if (!amount || amount <= 0n) throw new Error('bad amount')
    await send(tee, placeBetIxs({ player: k.publicKey, slotId: o.slotId, mint: mint(o.currency), call: o.call, real: o.real, amount }), 'place your bluff', true, true, k)
    const side = (s: number) => (s === 1 ? o.sides[0] : o.sides[1])
    setJustLanded(betLanded({ call: side(o.call), real: side(o.real), amountText: o.text.trim(), currency: o.currency }))
  })

  /** `targetName` = the name the table shows for that player, for the "it's in" dialog. */
  const challenge = (o: { slotId: number; target: number; saysLie: boolean; targetName: string }) => run(o.saysLie ? 'call LIAR' : 'call HONEST', async () => {
    const { k } = need()
    if (!tee) throw new Error('NO_PLAY_KEY')
    await send(tee, [challengeIx({ player: k.publicKey, slotId: o.slotId, target: o.target, saysLie: o.saysLie })], o.saysLie ? 'call LIAR' : 'call HONEST', true, true, k)
    setJustLanded(calloutLanded({ target: o.targetName, saysLie: o.saysLie }))
  })

  /** Your own hidden bets on these tables (only readable with your sign-in). Keyed by slot id; a bet from an older
   * round on the same table is left out. */
  const readMyBets = useCallback(async (seats: { slotId: number; round: number; currency: Currency }[]) => {
    const out: Record<number, { realSide: number; amount: number }> = {}
    if (!key || !tee || !seats.length) return out
    const infos = await tee.getMultipleAccountsInfo(seats.map((x) => betPda(x.slotId, key.publicKey)), 'confirmed')
    infos.forEach((info, i) => {
      if (!info?.data.length) return
      try { const b = decodeBet(info.data, seats[i].currency); if (b.round === seats[i].round) out[seats[i].slotId] = { realSide: b.realSide, amount: b.amount } } catch { /* not a bet */ }
    })
    return out
  }, [key, tee])

  return {
    ...st, address, wallet, signedIn, signIn, refresh, deposit, withdraw, recover, sendHome, addCost, outCost,
    feeSol: FEE_SOL, txFeeLamports: TX_FEE_LAMPORTS, bet, challenge, readMyBets, clearBusy: () => busy({ kind: 'idle' }),
    justLanded, clearLanded: () => setJustLanded(null),
  }
}
export type Player = ReturnType<typeof usePlayer>
