// The player for every screen: PlayerEngine with the phone's real parts plugged in. Mobile Wallet Adapter (the wallet
// app on the phone), Android's encrypted storage (expo-secure-store: the remembered play key), our server's /rpc for
// Solana and MagicBlock's rollup for bets. One engine for the whole app (PlayerProvider).
import { createContext, createElement, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Connection, PublicKey, Transaction } from '@solana/web3.js'
import { useMobileWallet } from '@wallet-ui/react-native-web3js'
import { usePathname } from 'expo-router'
import { getAuthToken } from '@magicblock-labs/ephemeral-rollups-sdk'
import * as SecureStore from 'expo-secure-store'
import nacl from 'tweetnacl'
import { ENDPOINTS } from '../../../app/src/lib/game.ts'
import { askDrip } from '../../../app/src/lib/drip.ts'
import { SERVER, NET } from '../config'
import { PlayerEngine, FEE_SOL, TX_FEE, type EngineState } from './engine'
import type { Player } from './types'

/** MWA hands back the signed payload: the signature alone, or the message followed by its signature(s). */
export function signatureFrom(signed: Uint8Array, message: Uint8Array): Uint8Array {
  if (signed.length === 64) return signed
  const extra = signed.length - message.length
  if (extra > 0 && extra % 64 === 0) {
    const sigs = Array.from({ length: extra / 64 }, (_, i) => signed.slice(message.length + i * 64, message.length + (i + 1) * 64))
    if (sigs.some((x) => x.some((b, i) => b !== sigs[0][i]))) throw new Error(`${sigs.length} signatures on one message differ`)
    return sigs[0]
  }
  throw new Error(`unexpected signed length ${signed.length} (message ${message.length})`)
}

const Ctx = createContext<Player | null>(null)

export function PlayerProvider({ children }: { children: ReactNode }) {
  const mwa = useMobileWallet()
  const mwaRef = useRef(mwa)
  mwaRef.current = mwa
  const [st, setSt] = useState<EngineState | null>(null)
  const engine = useMemo(() => {
    const base = new Connection(`${SERVER}/rpc`, 'confirmed')
    return new PlayerEngine({
      network: NET,
      base: base as any,
      tee: (token) => new Connection(`${ENDPOINTS[NET].tee}?token=${token}`, 'confirmed') as any,
      authToken: (k) => getAuthToken(ENDPOINTS[NET].tee, k.publicKey, async (m: Uint8Array) => nacl.sign.detached(m, k.secretKey)),
      wallet: {
        connect: async () => (await mwaRef.current.connect()).publicKey as PublicKey,
        disconnect: async () => { await mwaRef.current.disconnect() },
        signMessage: async (m) => signatureFrom((await mwaRef.current.signMessages([m]))[0], m),
        signTransaction: async (tx) => (await mwaRef.current.signTransactions(tx)) as Transaction,
      },
      store: {
        get: (k) => SecureStore.getItemAsync(k),
        set: (k, v) => SecureStore.setItemAsync(k, v),
        del: (k) => SecureStore.deleteItemAsync(k),
      },
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      onChange: (s) => setSt(s),
      drip: (w) => askDrip(SERVER, w),
    })
  }, [])

  // a wallet the wallet app already remembers for this phone: no popup on launch
  const known = mwa.account?.publicKey?.toBase58() ?? null
  // the CI bench (twofaced://lab, lab builds only) drives the wallet itself: the app stays out of it (no adopt, no drip)
  const path = usePathname()
  useEffect(() => {
    if (path === '/lab') return
    if (known && engine.state.wallet !== known) void engine.adopt(new PublicKey(known))
  }, [known, engine, path])

  // balances every 20 s while a wallet is connected
  useEffect(() => {
    if (!st?.wallet) return
    const id = setInterval(() => void engine.refresh(), 20_000)
    return () => clearInterval(id)
  }, [st?.wallet, st?.address, engine])

  const s = st ?? engine.state
  const player: Player = {
    ...s,
    connect: () => engine.connect(), disconnect: () => engine.disconnect(), signIn: () => engine.signIn(), refresh: () => engine.refresh(),
    deposit: (c, t) => engine.deposit(c, t), withdraw: (c, t, a) => engine.withdraw(c, t, a), recover: (x) => engine.recover(x), sendHome: () => engine.sendHome(),
    addCost: (c, u) => engine.addCost(c, u), outCost: () => engine.outCost(), feeSol: FEE_SOL, txFeeLamports: TX_FEE,
    bet: (o) => engine.bet(o), challenge: (o) => engine.challenge(o), readMyBets: (x) => engine.readMyBets(x),
    clearBusy: () => engine.clearBusy(), clearLanded: () => engine.clearLanded(),
  }
  return createElement(Ctx.Provider, { value: player }, children)
}

export function usePlayer(): Player {
  const p = useContext(Ctx)
  if (!p) throw new Error('usePlayer outside PlayerProvider')
  return p
}
