// Your money: the balance button in the header, and the slide-up panel it opens (connect, sign in, add, take out).
import { useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import { DECIMALS, amount, type Currency } from '../../../app/src/lib/currency.ts'
import { toUnits } from '../../../app/src/lib/tx.ts'
import { ADDS_PAUSED_NOTE, addsPaused } from '../../../app/src/lib/addpause.ts'
import { C, F } from '../theme'
import { NET } from '../config'
import { Btn, Dim, K, Mono, T } from './bits'
import { Sheet } from './Sheet'
import { Status } from './Shell'
import { dots } from './amountbox'
import type { Player } from '../player/types'

const sol = (lamports: bigint) => amount(Number(lamports) / 1e9, 'SOL')

export function Purse({ p, cur, onOpen }: { p: Player; cur: Currency; onOpen: () => void }) {
  const m = p.money[cur]
  const title = !p.wallet ? (p.connecting ? 'Connecting…' : 'Connect') : !p.signedIn ? 'Sign in' : m.inPlay == null ? '…' : amount(m.inPlay, cur, { short: true })
  const ready = p.signedIn
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={ready ? `Your money in play, ${title}. Add or take out.` : title} onPress={onOpen} hitSlop={6}
      style={({ pressed }) => [s.pill, !ready && { backgroundColor: C.gold, borderColor: C.gold }, pressed && { opacity: 0.8 }]}>
      {ready ? <Mono style={s.pillMoney}>{title}</Mono> : <T style={s.pillTxt}>{title}</T>}
      {ready && p.parked.length > 0 && <View style={s.alert} />}
    </Pressable>
  )
}

/** What the wallet will actually pay or get, in plain words, before it pops up (web WalletBar costLine). */
function costLine(p: Player, cur: Currency, text: string, adding: boolean): string | null {
  const units = toUnits(text, cur)
  if (!units || units <= 0n) return null
  const v = amount(Number(units) / 10 ** DECIMALS[cur], cur)
  if (!adding) {
    const top = p.outCost()
    return top > 0n ? `${v} lands in your wallet. Your wallet covers the ${p.feeSol} SOL transfer fee.` : `${v} lands in your wallet. The ${p.feeSol} SOL transfer fee comes from your play key.`
  }
  const plan = p.addCost(cur, units)
  if (!plan) return null
  const first = !p.money[cur].onRollup
  const fees = cur === 'SOL' ? plan.lamports - units : plan.lamports
  if (cur === 'SOL') {
    if (first) return `You pay ${sol(plan.lamports)}: ${v} into the game and ${sol(fees)} to set up your seat. What the set-up doesn't use stays in your play key.`
    return fees > 0n ? `You pay ${sol(plan.lamports)}: ${v} plus ${sol(fees)} for the ${p.feeSol} SOL transfer fee.` : `You pay ${v}. The ${p.feeSol} SOL transfer fee comes from your play key.`
  }
  return fees > 0n ? `You pay ${v} and ${sol(fees)} for fees${first ? ' and your seat' : ''}.` : `You pay ${v}. The fees come from your play key.`
}

export function MoneySheet({ p, cur, onClose }: { p: Player; cur: Currency; onClose: () => void }) {
  if (!p.wallet || !p.signedIn) return <SignInSheet p={p} onClose={onClose} />
  return <AddTakeSheet p={p} cur={cur} onClose={onClose} />
}

function SignInSheet({ p, onClose }: { p: Player; onClose: () => void }) {
  const working = p.busy.kind === 'wallet' || p.connecting
  const connected = !!p.wallet
  return (
    <Sheet title={connected ? 'Sign in to play' : 'Connect your wallet'} onClose={onClose}
      footer={<>
        {p.busy.kind === 'error' && <Status p={p} />}
        <Btn title={working ? 'Check your wallet…' : connected ? 'Sign in to play' : 'Connect wallet'} disabled={working} onPress={() => void (connected ? p.signIn() : p.connect())} style={s.main} textStyle={{ fontSize: 17 }} />
      </>}>
      <T style={s.p}>{connected ? 'You sign one message. It makes your play key, which signs your bets so your wallet stays out of the way. Nothing moves.' : 'Use the Solana wallet app on this phone. Connecting only shows us your address.'}</T>
    </Sheet>
  )
}

/** Your own wallet's address, to send it SOL or check it. Some wallet apps never show it (the emulator's test wallet). */
function WalletAddress({ wallet }: { wallet: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => { Clipboard.setString(wallet); setCopied(true); setTimeout(() => setCopied(false), 2500) }
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={copied ? 'Address copied' : 'Copy your wallet address'} onPress={copy} style={({ pressed }) => [s.addr, pressed && { opacity: 0.7 }]}>
      <Dim style={{ fontSize: 13.5, flex: 1 }}>Your wallet <Mono style={{ fontSize: 13, color: C.ink }}>{wallet.slice(0, 5)}…{wallet.slice(-5)}</Mono></Dim>
      <T accessibilityLiveRegion="polite" style={{ fontFamily: F.sansBold, fontSize: 14, color: copied ? C.up : C.gold }}>{copied ? 'Copied' : 'Copy address'}</T>
    </Pressable>
  )
}

function AddTakeSheet({ p, cur, onClose }: { p: Player; cur: Currency; onClose: () => void }) {
  const [side, setSide] = useState<'add' | 'out'>('add')
  const [text, setText] = useState('')
  const m = p.money[cur]
  const working = p.busy.kind === 'wallet' || p.busy.kind === 'confirming'
  const adding = side === 'add'
  const paused = adding && addsPaused(NET)
  const cost = costLine(p, cur, text, adding)
  // tokens the play key holds on Solana (USDC on devnet, SKR on mainnet), each in its own unit
  const tokens = (['USDC', 'SKR'] as const).filter((c) => p.money[c].held > 0n)
  const worth = p.keyLamports > p.txFeeLamports || tokens.length > 0
  const go = () => { const t = text; setText(''); void (adding ? p.deposit(cur, t) : p.withdraw(cur, t, false)) }
  return (
    <Sheet title="Your money" onClose={onClose}
      footer={<>
        <Status p={p} />
        {cost && <Dim style={s.note}>{cost}</Dim>}
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Btn title={working ? 'Working on it…' : adding ? `Add ${cur}` : 'Take it out'} disabled={working || paused || !text || (!adding && !m.onRollup)} onPress={go} style={[s.main, { flex: 1 }]} textStyle={{ fontSize: 17 }} />
          {!adding && <Btn title="All" label="Take out all" kind="ghost" disabled={working || !m.units} onPress={() => { setText(''); void p.withdraw(cur, '', true) }} style={[s.main, { minWidth: 76 }]} />}
        </View>
      </>}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={s.bal}><K>in play</K><Mono style={s.balN} accessibilityLabel={`In play ${m.inPlay == null ? 'loading' : amount(m.inPlay, cur)}`}>{m.inPlay == null ? '…' : amount(m.inPlay, cur)}</Mono></View>
        <View style={s.bal}><K>in your wallet</K><Mono style={s.balN}>{m.wallet == null ? '…' : amount(m.wallet, cur)}</Mono></View>
      </View>
      {p.wallet && <WalletAddress wallet={p.wallet} />}
      {p.parked.map((x) => (
        <View key={x.meta} style={s.parked} accessibilityRole="alert">
          <T style={{ fontSize: 13.5, lineHeight: 19 }}><Mono style={{ fontFamily: F.monoBold }}>{amount(x.amount, x.currency)}</Mono> did not reach the game. It is safe on Solana and only you can get it.</T>
          <Btn title="Send it back to my wallet" disabled={working} onPress={() => void p.recover(x)} style={{ alignSelf: 'flex-start' }} />
        </View>
      ))}
      <View style={s.two} accessibilityRole="tablist">
        {(['add', 'out'] as const).map((x) => (
          <Pressable key={x} accessibilityRole="tab" accessibilityState={{ selected: side === x }} accessibilityLabel={x === 'add' ? 'Add money' : 'Take money out'} onPress={() => { setSide(x); setText('') }} style={[s.twoBtn, side === x && { backgroundColor: C.ink }]}>
            <T style={[s.twoTxt, side === x && { color: C.dark }]}>{x === 'add' ? 'Add' : 'Take out'}</T>
          </Pressable>
        ))}
      </View>
      {paused ? <T style={s.parked}>{ADDS_PAUSED_NOTE}</T> : (
        <View style={s.box}>
          <TextInput accessibilityLabel={adding ? `Amount of ${cur} to add` : `Amount of ${cur} to take out`} keyboardType="decimal-pad" placeholder={cur === 'SOL' ? '0.05' : cur === 'SKR' ? '100' : '10'} placeholderTextColor={C.dim} value={text} onChangeText={(v) => setText(dots(v))} style={s.input} />
          <Mono style={{ color: C.dim }}>{cur}</Mono>
        </View>
      )}
      <Dim style={s.note}>{adding ? `After your first add, each move has a ${p.feeSol} SOL transfer fee (MagicBlock's).` : `Any time, even with a bet riding. It lands in seconds. Each move has a ${p.feeSol} SOL transfer fee (MagicBlock's).`}</Dim>
      {worth && (
        <View style={s.key}>
          <T style={{ fontSize: 13.5, lineHeight: 19 }}>Your play key also holds <Mono style={{ fontFamily: F.monoBold, fontSize: 13 }}>{sol(p.keyLamports)}</Mono>{tokens.map((c) => <T key={c} style={{ fontSize: 13.5 }}> and <Mono style={{ fontFamily: F.monoBold, fontSize: 13 }}>{amount(Number(p.money[c].held) / 10 ** DECIMALS[c], c)}</Mono></T>)} on Solana, for fees.</T>
          <T accessibilityRole="button" onPress={working ? undefined : () => void p.sendHome()} style={[s.link, working && { opacity: 0.45 }]}>Send it all to my wallet</T>
        </View>
      )}
    </Sheet>
  )
}

const s = StyleSheet.create({
  pill: { minHeight: 40, minWidth: 72, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: '#3a3a48', backgroundColor: C.panel2, alignItems: 'center', justifyContent: 'center' },
  pillTxt: { color: C.goldInk, fontFamily: F.sansBold, fontSize: 14 },
  pillMoney: { fontFamily: F.monoBold, fontSize: 14 },
  alert: { position: 'absolute', right: 2, top: 2, width: 9, height: 9, borderRadius: 5, backgroundColor: C.gold },
  main: { minHeight: 54, borderRadius: 6 },
  p: { fontSize: 15, lineHeight: 22, color: C.body, paddingBottom: 6 },
  note: { fontSize: 13, lineHeight: 18 },
  bal: { flex: 1, backgroundColor: C.panel2, borderRadius: 6, padding: 12, gap: 4 },
  addr: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, marginBottom: 6 },
  balN: { fontSize: 19, fontFamily: F.monoBold },
  parked: { borderWidth: 1, borderColor: C.gold, borderRadius: 6, padding: 12, marginBottom: 12, gap: 8, fontSize: 13.5, lineHeight: 19 },
  two: { flexDirection: 'row', borderWidth: 1, borderColor: C.line, borderRadius: 6, overflow: 'hidden', marginBottom: 10 },
  twoBtn: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  twoTxt: { fontFamily: F.sansBold, fontSize: 15, color: C.dim },
  box: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: C.field, borderWidth: 1, borderColor: C.line, borderRadius: 6, paddingHorizontal: 14, minHeight: 56, marginBottom: 10 },
  input: { flex: 1, color: C.ink, fontFamily: F.monoBold, fontSize: 20, paddingVertical: 0, minHeight: 54 },
  key: { borderLeftWidth: 3, borderLeftColor: C.up, backgroundColor: C.panel2, borderRadius: 4, paddingTop: 10, paddingHorizontal: 12, marginTop: 14 },
  link: { color: C.gold, fontFamily: F.sansBold, fontSize: 14, paddingVertical: 13 },
})
