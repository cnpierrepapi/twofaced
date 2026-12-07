// The connected player: wallet, sign-in to the private rollup, balances, and every money action with honest status
// ("Waiting for your wallet...", "Confirming...", then the result with a link). Transactions are signed by the wallet
// and sent by us: Solana ones to the base network, game ones to MagicBlock's rollup.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Connection, PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js'
import { TOKEN_PROGRAM_ID } from '@solana/spl-token'
import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { DELEGATION_PROGRAM_ID, EPHEMERAL_SPL_TOKEN_PROGRAM_ID, deriveEphemeralAta, deriveShuttleEphemeralAta, getAuthToken } from '@magicblock-labs/ephemeral-rollups-sdk'
import { ENDPOINTS, betPda, decodeBet, profilePda, type Network } from './game'
import { CURRENCIES, MINTS, type Currency } from './currency'
import {
  SHUTTLE_FEE_LAMPORTS, SHUTTLE_META_SIZE, challengeIx, depositPlan, joinIxs, newShuttleId, parseShuttleMeta, placeBetIxs,
  recoverPlan, shuttleAddPlan, shuttleOutPlan, shuttleRecord, toUnits, tokenAccount,
} from './tx'

export type Busy = { kind: 'idle' } | { kind: 'wallet' | 'confirming'; what: string } | { kind: 'done'; what: string; link: string } | { kind: 'error'; what: string; message: string }
/** inPlay/units = the game balance on the rollup; live = the rollup has the game account (a later add can use the shuttle). */
export interface Money { wallet: number | null; inPlay: number | null; units: bigint | null; onRollup: boolean; live: boolean }
/** Money a shuttle carried that never merged (it sits on Solana until someone runs eSPL #32 for it). */
export interface Parked { meta: string; payer: string; currency: Currency; units: bigint; amount: number; since: number }
export interface PlayerState {
  address: string | null
  signedIn: boolean
  joined: boolean | null
  sol: number | null
  money: Record<Currency, Money>
  parked: Parked[]
  busy: Busy
}

const empty: Money = { wallet: null, inPlay: null, units: null, onRollup: false, live: false }
/** A shuttle in flight is briefly unmerged too (~1-3 s); only call it parked after this long. */
const PARKED_AFTER_MS = 45_000
const FEE_SOL = Number(SHUTTLE_FEE_LAMPORTS) / 1e9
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
  if (/User rejected|rejected the request|declined/i.test(m)) return 'You closed the wallet window. Nothing was sent.'
  if (/insufficient|0x1\b|Attempt to debit/i.test(m)) return 'Not enough in the wallet for that, plus the network fee.'
  if (/BettingClosed|6006/.test(m)) return 'Betting just closed for this round.'
  if (/AlreadyBet|6009/.test(m)) return 'You already have a bet in this round.'
  if (/RoundFull|6010/.test(m)) return 'This round is full (32 players). Catch the next one.'
  if (/NoBetInRound|6012/.test(m)) return 'Place a bet in this round first, then call people out.'
  if (/TooManyChallenges|6016/.test(m)) return 'You have used all 3 call-outs this round.'
  if (/DuplicateChallenge|6015/.test(m)) return 'You already called that player out.'
  if (/NOT_LIVE/.test(m)) return 'Your first add is still reaching the game. Try again in a few seconds.'
  if (/FEE_SHORT/.test(m)) return `Each add or take-out after your first costs a 0.003 SOL transfer fee. Your wallet needs a little more SOL for it.`
  if (/MORE_THAN_IN_PLAY/.test(m)) return 'That is more than you have in play.'
  if (/STILL_MOVING/.test(m)) return 'The network is slow. Your money is on its way: check your balance in a minute.'
  if (/blockhash|timed out|not confirmed/i.test(m)) return 'The network was slow and it timed out. Check your balance, then try again.'
  return 'That did not go through. Nothing was taken. Try again in a moment.'
}

export function explorerLink(sig: string, network: Network, rollup: boolean): string {
  const cluster = network === 'mainnet' ? '' : '?cluster=devnet'
  if (!rollup) return `https://explorer.solana.com/tx/${sig}${cluster}`
  return `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(ENDPOINTS[network].tee)}`
}

export function usePlayer(network: Network) {
  const { publicKey, signMessage, signTransaction, connected } = useWallet()
  const { connection: base } = useConnection()
  const [tee, setTee] = useState<Connection | null>(null)
  const [st, setSt] = useState<PlayerState>({ address: null, signedIn: false, joined: null, sol: null, money: { SOL: empty, USDC: empty }, parked: [], busy: { kind: 'idle' } })
  const busy = (b: Busy) => setSt((s) => ({ ...s, busy: b }))
  const address = publicKey?.toBase58() ?? null
  const mint = (c: Currency) => new PublicKey(MINTS[network][c])

  // a sign-in from earlier on this device (the token lasts 30 days; it only lets this wallet read its own hidden data)
  useEffect(() => {
    setTee(null)
    if (!address) return
    try {
      const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY(address, network)) ?? 'null')
      if (saved && saved.expiresAt > Date.now() + 60_000) setTee(new Connection(`${ENDPOINTS[network].tee}?token=${saved.token}`, 'confirmed'))
    } catch { /* nothing saved */ }
  }, [address, network])

  const signIn = useCallback(async () => {
    if (!publicKey || !signMessage) return busy({ kind: 'error', what: 'sign in', message: 'This wallet cannot sign messages. Try Phantom, Solflare or Backpack.' })
    busy({ kind: 'wallet', what: 'sign in' })
    try {
      const { token, expiresAt } = await getAuthToken(ENDPOINTS[network].tee, publicKey, (m: Uint8Array) => signMessage(m))
      sessionStorage.setItem(TOKEN_KEY(publicKey.toBase58(), network), JSON.stringify({ token, expiresAt }))
      setTee(new Connection(`${ENDPOINTS[network].tee}?token=${token}`, 'confirmed'))
      busy({ kind: 'idle' })
    } catch (e) { busy({ kind: 'error', what: 'sign in', message: plain(e) }) }
  }, [publicKey, signMessage, network])

  // Parked money: shuttle metadata accounts this wallet owns (72 bytes, owner first) whose balance record is back on
  // Solana with money on it. One indexed query; the first sighting starts a clock so a shuttle still in flight isn't flagged.
  // Scanned at connect, after every add / take-out, and while a sighting waits to be confirmed; never on idle polls
  // (getProgramAccounts costs 10x a balance read on Helius).
  const firstSeen = useRef(new Map<string, number>())
  const needScan = useRef(true)
  const findParked = useCallback(async (owner: PublicKey): Promise<Parked[]> => {
    const metas = await retry(() => base.getProgramAccounts(EPHEMERAL_SPL_TOKEN_PROGRAM_ID, {
      commitment: 'confirmed', filters: [{ dataSize: SHUTTLE_META_SIZE }, { memcmp: { offset: 0, bytes: owner.toBase58() } }],
    }))
    if (!metas.length) { firstSeen.current.clear(); needScan.current = false; return [] }
    const pairs = metas.flatMap((m) => CURRENCIES.map((c) => ({ m, c, rec: shuttleRecord(m.pubkey, mint(c)) })))
    const recs = await retry(() => base.getMultipleAccountsInfo(pairs.map((x) => x.rec), 'confirmed'))
    const now = Date.now(), out: Parked[] = []
    needScan.current = false
    pairs.forEach(({ m, c }, i) => {
      const r = recs[i]
      if (!r || !r.owner.equals(EPHEMERAL_SPL_TOKEN_PROGRAM_ID) || r.data.length < 72) return
      const units = r.data.readBigUInt64LE(64)
      if (units === 0n) return
      const key = m.pubkey.toBase58()
      const since = firstSeen.current.get(key) ?? now
      firstSeen.current.set(key, since)
      if (now - since < PARKED_AFTER_MS) { needScan.current = true; return }
      out.push({ meta: key, payer: parseShuttleMeta(m.account.data).payer.toBase58(), currency: c, units, amount: Number(units) / (c === 'SOL' ? 1e9 : 1e6), since })
    })
    return out
  }, [base, network])

  // balances: wallet SOL, each currency in the wallet and in play, whether the game account is on the rollup, the player record
  const refresh = useCallback(async () => {
    if (!publicKey) return
    try {
      // one request for everything on Solana: the wallet, its token accounts, its game accounts, its player record
      const addrs = [publicKey, profilePda(publicKey), ...CURRENCIES.flatMap((c) => [tokenAccount(publicKey, mint(c)), deriveEphemeralAta(publicKey, mint(c))[0]])]
      const all = await retry(() => base.getMultipleAccountsInfo(addrs, 'confirmed'))
      const sol = all[0]?.lamports ?? 0
      const prof = all[1]
      const infos = all.slice(2)
      const money = { SOL: { ...empty }, USDC: { ...empty } } as Record<Currency, Money>
      for (const [k, c] of CURRENCIES.entries()) {
        const d = c === 'SOL' ? 1e9 : 1e6
        const walletAcc = infos[k * 2], eata = infos[k * 2 + 1]
        money[c].wallet = c === 'SOL' ? sol / 1e9 : walletAcc && walletAcc.data.length >= 72 ? Number(walletAcc.data.readBigUInt64LE(64)) / d : 0
        money[c].onRollup = !!eata && eata.owner.equals(DELEGATION_PROGRAM_ID)
        if (tee && money[c].onRollup) {
          const inPlay = await tee.getAccountInfo(tokenAccount(publicKey, mint(c)), 'confirmed').catch(() => null)
          // live = the rollup holds a healthy copy (token program owner); a stale copy can't take a shuttle
          money[c].live = !!inPlay && inPlay.data.length >= 72 && inPlay.owner.equals(TOKEN_PROGRAM_ID)
          money[c].units = money[c].live ? inPlay!.data.readBigUInt64LE(64) : 0n
          money[c].inPlay = Number(money[c].units) / d
        } else { money[c].inPlay = money[c].onRollup ? null : 0; money[c].units = money[c].onRollup ? null : 0n }
      }
      const parked = needScan.current ? await findParked(publicKey).catch(() => null) : null
      setSt((s) => ({ ...s, address: publicKey.toBase58(), signedIn: !!tee, joined: !!prof && prof.owner.equals(DELEGATION_PROGRAM_ID), sol: sol / 1e9, money, parked: parked ?? s.parked }))
    } catch { /* keep the last numbers; the next refresh tries again */ }
  }, [publicKey, base, tee, network, findParked])

  // One balance read on connect / sign-in, then every 20 s. The timer calls the LATEST refresh through a ref and only
  // restarts when the wallet, its sign-in or the network changes: keyed on `refresh` itself it restarted on every
  // re-render and read balances ~5 times a second (6 Dec, 298 reads/min idle, our /rpc limiter answered 429).
  const refreshRef = useRef(refresh)
  useEffect(() => { refreshRef.current = refresh })
  const signedIn = !!tee
  useEffect(() => {
    if (!connected) { setSt((s) => ({ ...s, address: null, signedIn: false, joined: null, sol: null, money: { SOL: empty, USDC: empty }, parked: [] })); return }
    void refreshRef.current()
    const id = window.setInterval(() => void refreshRef.current(), 20_000)
    return () => window.clearInterval(id)
  }, [connected, address, signedIn, network])

  /** Sign with the wallet, send ourselves, wait for "confirmed". */
  const send = useCallback(async (conn: Connection, ixs: TransactionInstruction[], what: string, rollup: boolean, final = true): Promise<string> => {
    if (!publicKey || !signTransaction) throw new Error('no wallet')
    const { blockhash, lastValidBlockHeight } = await retry(() => conn.getLatestBlockhash('confirmed'))
    const tx = new Transaction({ feePayer: publicKey, blockhash, lastValidBlockHeight }).add(...ixs)
    busy({ kind: 'wallet', what })
    const signed = await signTransaction(tx)
    busy({ kind: 'confirming', what })
    const raw = signed.serialize()
    const sig = await retry(() => conn.sendRawTransaction(raw, { skipPreflight: false }))
    // poll for "confirmed" (no long-lived socket to drop); give up when the blockhash expires (~60-90 s)
    for (let i = 0; ; i++) {
      const st = (await retry(() => conn.getSignatureStatuses([sig]))).value[0]
      if (st?.err) throw new Error(JSON.stringify(st.err))
      if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) break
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

  /** After a shuttle transaction: wait until MagicBlock has carried it across (the shuttle's metadata account closes,
   * ~2 s in the 6 Dec test), then say done. If it is still there after 40 s the next refresh decides (parked or slow). */
  const landed = async (c: Currency, id: number, sig: string, what: string) => {
    if (!publicKey) return
    busy({ kind: 'confirming', what: `${what}: arriving` })
    const [meta] = deriveShuttleEphemeralAta(publicKey, mint(c), id)
    for (let i = 0; i < 20; i++) {
      await wait(2000)
      const info = await retry(() => base.getAccountInfo(meta, 'confirmed')).catch(() => undefined)
      if (info === null) return busy({ kind: 'done', what, link: explorerLink(sig, network, false) })
    }
    throw new Error('STILL_MOVING')
  }
  const feeCheck = (extraLamports: bigint) => {
    const sol = st.sol ?? 0
    if (BigInt(Math.floor(sol * 1e9)) < SHUTTLE_FEE_LAMPORTS + extraLamports + 10_000n) throw new Error('FEE_SHORT')
  }

  // Adding: the first add moves the game account onto the rollup (no fee). Every later add uses the shuttle (0.003 SOL),
  // and only once the rollup has the game account, so the shuttle can't arrive first and park.
  const deposit = (c: Currency, text: string) => run(`add ${c}`, async () => {
    if (!publicKey) throw new Error('no wallet')
    const amount = toUnits(text, c)
    if (!amount || amount <= 0n) throw new Error('bad amount')
    const m = st.money[c]
    if (!m.onRollup) {
      if (st.joined === false) await send(base, joinIxs(publicKey), 'set up your seat', false)
      const [eata] = deriveEphemeralAta(publicKey, mint(c))
      const info = await retry(() => base.getAccountInfo(eata, 'confirmed'))
      const delegated = !!info && info.owner.equals(DELEGATION_PROGRAM_ID)
      if (!delegated) {
        const steps = depositPlan({ owner: publicKey, mint: mint(c), amount, eataExists: !!info, eataDelegated: false })
        await send(base, steps.map((s) => s.ix), `add ${c}`, false)
        return
      }
    }
    if (!tee) throw new Error('sign in first')
    if (!m.live) throw new Error('NOT_LIVE')
    feeCheck(c === 'SOL' ? amount : 0n)
    const id = newShuttleId()
    const steps = await shuttleAddPlan({ owner: publicKey, mint: mint(c), amount, shuttleId: id })
    const sig = await send(base, steps.map((s) => s.ix), `add ${c}`, false, false)
    await landed(c, id, sig, `add ${c}`)
  })

  // Taking out: always the shuttle. The game account stays on the rollup, so bets keep riding and the player can come back.
  const withdraw = (c: Currency, text: string, all: boolean) => run(`take out ${c}`, async () => {
    if (!publicKey || !tee) throw new Error('sign in first')
    const have = st.money[c].units ?? 0n
    const amount = all ? have : toUnits(text, c)
    if (!amount || amount <= 0n) throw new Error('bad amount')
    if (amount > have) throw new Error('MORE_THAN_IN_PLAY')
    feeCheck(0n)
    const id = newShuttleId()
    const steps = await shuttleOutPlan({ owner: publicKey, mint: mint(c), amount, shuttleId: id })
    const sig = await send(base, steps.map((s) => s.ix), `take out ${c}`, false, false)
    await landed(c, id, sig, `take out ${c}`)
  })

  // Parked money back to the wallet (eSPL #32). Anyone may run it; the money can only go to this wallet.
  const recover = (x: Parked) => run(`recover ${x.currency}`, async () => {
    if (!publicKey) throw new Error('no wallet')
    const steps = recoverPlan({ owner: publicKey, mint: mint(x.currency), meta: new PublicKey(x.meta), payer: new PublicKey(x.payer) })
    await send(base, steps.map((s) => s.ix), `recover ${x.currency}`, false)
    firstSeen.current.delete(x.meta)
    setSt((s) => ({ ...s, parked: s.parked.filter((p) => p.meta !== x.meta) }))
  })

  const bet = (o: { slotId: number; currency: Currency; call: number; real: number; text: string }) => run('place your bluff', async () => {
    if (!publicKey || !tee) throw new Error('sign in first')
    const amount = toUnits(o.text, o.currency)
    if (!amount || amount <= 0n) throw new Error('bad amount')
    await send(tee, placeBetIxs({ player: publicKey, slotId: o.slotId, mint: mint(o.currency), call: o.call, real: o.real, amount }), 'place your bluff', true)
  })

  const challenge = (o: { slotId: number; target: number; saysLie: boolean }) => run(o.saysLie ? 'call LIAR' : 'call HONEST', async () => {
    if (!publicKey || !tee) throw new Error('sign in first')
    await send(tee, [challengeIx({ player: publicKey, ...o })], o.saysLie ? 'call LIAR' : 'call HONEST', true)
  })

  /** Your own hidden bets on these tables (only readable with your sign-in). Keyed by slot id; a bet from an older
   * round on the same table is left out. */
  const readMyBets = useCallback(async (seats: { slotId: number; round: number; currency: Currency }[]) => {
    const out: Record<number, { realSide: number; amount: number }> = {}
    if (!publicKey || !tee || !seats.length) return out
    const infos = await tee.getMultipleAccountsInfo(seats.map((x) => betPda(x.slotId, publicKey)), 'confirmed')
    infos.forEach((info, i) => {
      if (!info?.data.length) return
      try { const b = decodeBet(info.data, seats[i].currency); if (b.round === seats[i].round) out[seats[i].slotId] = { realSide: b.realSide, amount: b.amount } } catch { /* not a bet */ }
    })
    return out
  }, [publicKey, tee])

  return { ...st, address, signedIn: !!tee, signIn, refresh, deposit, withdraw, recover, feeSol: FEE_SOL, bet, challenge, readMyBets, clearBusy: () => busy({ kind: 'idle' }) }
}
export type Player = ReturnType<typeof usePlayer>
