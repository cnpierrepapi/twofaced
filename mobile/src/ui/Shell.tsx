// What can sit over any screen: the status line, the newer-version line, the how-to-play guide, the "it's in" dialog and
// the result pop-up.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AccessibilityInfo, Animated, Dimensions, Linking, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import * as Haptics from 'expo-haptics'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router, usePathname } from 'expo-router'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { stakeLine } from '../../../app/src/lib/beta.ts'
import { revealCard, digestLines, type RevealCard } from '../../../app/src/lib/revealpop.ts'
import { roundCard, type RoundCard } from '../../../app/src/lib/sharecard.ts'
import type { LiveState } from '../../../app/src/lib/game.ts'
import { keyOf, nextPop } from '../live/popups'
import type { Release } from '../live/update'
import { C, F, alpha } from '../theme'
import { NET } from '../config'
import { Anton, Btn, Dim, K, Mono, T } from './bits'
import { CgCredit, goRound } from './Market'
import { ShareSheet } from './ShareSheet'
import { noWalletApp } from '../player/engine'
import type { Player } from '../player/types'

// ---------------------------------------------------------------- status line
/** Solflare is on Solana Mobile's own list of wallets that work with apps like this; the list has the others. */
const WALLETS = [['Get Solflare', 'https://play.google.com/store/apps/details?id=com.solflare.mobile'], ['Other wallets', 'https://wallets.solanamobile.com']] as const

export function Status({ p }: { p: Player }) {
  const b = p.busy
  if (b.kind === 'idle') return null
  if (noWalletApp(b) && b.kind === 'error') return (
    <View style={[s.status, { borderLeftColor: C.gold, flexDirection: 'column', alignItems: 'stretch', gap: 10 }]} accessibilityLiveRegion="polite">
      <T style={{ fontSize: 14, lineHeight: 20 }}>{b.message}</T>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {WALLETS.map(([title, url]) => <Btn key={url} title={title} kind="ghost" onPress={() => void Linking.openURL(url)} style={{ flex: 1 }} />)}
      </View>
    </View>
  )
  const edge = b.kind === 'done' ? C.up : b.kind === 'error' ? C.lie : C.gold
  return (
    <View style={[s.status, { borderLeftColor: edge }]} accessibilityLiveRegion="polite">
      <T style={{ fontSize: 13, flex: 1 }}>
        {b.kind === 'wallet' && <>Waiting for your wallet: {b.what}…</>}
        {b.kind === 'confirming' && <>Confirming: {b.what}…</>}
        {b.kind === 'done' && <>Done: {b.what}.{b.link ? <T style={{ color: C.gold, fontSize: 13 }} onPress={() => void Linking.openURL(b.link)}> See it on chain</T> : null}</>}
        {b.kind === 'error' && <>{b.message}</>}
      </T>
      {(b.kind === 'done' || b.kind === 'error') && <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={p.clearBusy} style={s.x28}><Dim style={{ fontSize: 18 }}>×</Dim></Pressable>}
    </View>
  )
}

// ---------------------------------------------------------------- newer version (the app comes from our site, not a store)
export function UpdateStrip({ release, onClose }: { release: Release | null; onClose: () => void }) {
  if (!release) return null
  return (
    <View style={s.update} accessibilityLiveRegion="polite">
      <T style={{ fontSize: 13.5, flex: 1 }}>New version out: {release.version}</T>
      <Pressable accessibilityRole="button" accessibilityLabel={`Get version ${release.version}`} onPress={() => void Linking.openURL(release.url)} style={s.updateGet}><T style={{ fontSize: 13.5, fontFamily: F.sansBold, color: C.gold }}>Get it</T></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Not now" onPress={onClose} style={s.updateGet}><Dim style={{ fontSize: 20 }}>×</Dim></Pressable>
    </View>
  )
}

// ---------------------------------------------------------------- confetti (the peak moment), off when reduce motion is on
/** Falls from the top of the screen in FRONT of the dialog (his call 10 Dec: from under the box it looked hidden), fades
 * out in about 1.6 s, never takes a tap. */
function Confetti({ go }: { go: boolean }) {
  const [reduce, setReduce] = useState(true)
  useEffect(() => { void AccessibilityInfo.isReduceMotionEnabled().then(setReduce) }, [])
  const parts = useRef(Array.from({ length: 80 }, () => ({ x: Math.random(), dx: (Math.random() - 0.5) * 0.25, delay: Math.random() * 250, rot: Math.random() * 360, w: 6 + Math.random() * 5, color: ['#ffcc4d', '#c6ff3d', '#ff3d8b', '#f2f0ea', '#5ec8ff'][Math.floor(Math.random() * 5)], t: new Animated.Value(0) }))).current
  useEffect(() => {
    if (!go || reduce) return
    parts.forEach((p) => p.t.setValue(0))
    const a = Animated.parallel(parts.map((p) => Animated.timing(p.t, { toValue: 1, duration: 1300 + Math.random() * 500, delay: p.delay, useNativeDriver: true })))
    a.start()
    return () => a.stop()
  }, [go, reduce])
  if (!go || reduce) return null
  const { width: W, height: H } = Dimensions.get('window')
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {parts.map((p, i) => (
        <Animated.View key={i} style={{ position: 'absolute', left: W * p.x, top: -20, width: p.w, height: p.w / 2, backgroundColor: p.color,
          opacity: p.t.interpolate({ inputRange: [0, 0.75, 1], outputRange: [1, 1, 0] }),
          transform: [
            { translateX: p.t.interpolate({ inputRange: [0, 1], outputRange: [0, p.dx * W] }) },
            { translateY: p.t.interpolate({ inputRange: [0, 1], outputRange: [0, H * 0.95] }) },
            { rotate: p.t.interpolate({ inputRange: [0, 1], outputRange: [`${p.rot}deg`, `${p.rot + 720}deg`] }) },
          ] }} />
      ))}
    </View>
  )
}

// ---------------------------------------------------------------- dialogs
function Dialog({ children, onClose, edge = C.up, label, confetti = false }: { children: ReactNode; onClose: () => void; edge?: string; label: string; confetti?: boolean }) {
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <Pressable style={s.scrim} onPress={onClose} accessibilityLabel="Dismiss">
        <Pressable style={[s.landed, { borderTopColor: edge }]} onPress={() => {}} accessibilityViewIsModal accessibilityLabel={label}>{children}</Pressable>
      </Pressable>
      <Confetti go={confetti} />
    </Modal>
  )
}

/** "Your bet is in" / "You called X a LIAR", once the transaction lands. */
export function LandedDialog({ p, askAlerts, onAlerts }: { p: Player; askAlerts: boolean; onAlerts: () => void }) {
  const title = p.justLanded?.title ?? null
  useEffect(() => { if (title) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}) }, [title])
  if (!p.justLanded) return null
  const offer = askAlerts && p.justLanded.title === 'Your bet is in'
  return (
    <Dialog onClose={p.clearLanded} label={p.justLanded.title} confetti>
      <Anton style={s.dlgH}>{p.justLanded.title}</Anton>
      {p.justLanded.body.map((line) => <T key={line} style={s.dlgP}>{line}</T>)}
      {offer && <Btn title="Tell me when the round closes" kind="up" onPress={() => { p.clearLanded(); onAlerts() }} style={{ marginBottom: 10, minHeight: 52 }} />}
      <Btn title={offer ? 'No thanks' : 'Got it'} kind={offer ? 'ghost' : 'gold'} onPress={p.clearLanded} style={{ minHeight: 52 }} />
    </Dialog>
  )
}

type Pop = { kind: 'one'; card: RevealCard; share: RoundCard | null } | { kind: 'digest'; lines: string[] }

/** The reveal pop-up: one after each round YOU were in closes, or one digest at the top of an hour you played (the rule
 * is live/popups.ts). 20 s, then gone. */
export function RevealPop({ state, me, hold }: { state: LiveState | null; me: string | null; hold: boolean }) {
  const seen = useRef<Set<string> | null>(null)
  const digestHour = useRef(-1)
  const [pop, setPop] = useState<Pop | null>(null)
  const path = usePathname()
  const [sharing, setSharing] = useState<RoundCard | null>(null)
  useEffect(() => {
    // never over a bet you're in the middle of: it waits until the panel closes
    if (!state || (hold && seen.current)) return
    const now = state.now > 0 ? state.now : Math.floor(Date.now() / 1000)
    if (!seen.current) { seen.current = new Set(state.reveals.map(keyOf)); return }
    const next = nextPop({ state, me, only: null, seen: seen.current, digestHour: digestHour.current, now })
    state.reveals.forEach((v) => seen.current!.add(keyOf(v)))
    if (!next || (next.kind === 'one' && path === `/r/${next.view.slotId}/${next.view.round}`)) return // you're already looking at it
    if (next.kind === 'digest') { digestHour.current = now - (now % 3600); setPop({ kind: 'digest', lines: digestLines(state.reveals, now) }); return }
    setPop({ kind: 'one', card: revealCard(next.view, me, state.handles, state.markets?.names ?? {}), share: me ? roundCard(next.view, me, state.handles) : null })
  }, [state, me, hold, path])
  useEffect(() => { if (!pop) return; const t = setTimeout(() => setPop(null), 20_000); return () => clearTimeout(t) }, [pop])
  if (!pop) return sharing ? <ShareSheet card={sharing} onClose={() => setSharing(null)} /> : null
  const close = () => setPop(null)
  return (
    <Dialog onClose={close} edge={C.gold} label={pop.kind === 'one' ? pop.card.title : "The hour's reveals"} confetti={pop.kind === 'one' && pop.card.won}>
      {pop.kind === 'one' ? (
        <>
          <Anton style={s.dlgH}>{pop.card.title}</Anton>
          {pop.card.lines.map((line) => <T key={line} style={s.dlgP}>{line}</T>)}
          <CgCredit style={{ marginBottom: 12 }} />
          {pop.card.you && <T style={[s.dlgP, { fontFamily: F.sansBold, color: pop.card.won ? C.up : C.ink }]}>{pop.card.you}</T>}
          {pop.share && <Btn title="Share your card" kind="up" onPress={() => { setSharing(pop.share); setPop(null) }} style={{ marginBottom: 8 }} />}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Btn title="See the round" kind="ghost" onPress={() => { const c = pop.card; close(); goRound(c.slot, c.round) }} />
            <Btn title="Got it" onPress={close} style={{ flex: 1 }} />
          </View>
        </>
      ) : (
        <>
          <Anton style={s.dlgH}>The hour's reveals</Anton>
          {pop.lines.map((line) => { const i = line.indexOf(':'); return <T key={line} style={[s.dlgP, s.digest]}><T style={{ fontFamily: F.sansBold }}>{line.slice(0, i + 1)}</T>{line.slice(i + 1)}</T> })}
          <CgCredit style={{ marginTop: 4, marginBottom: 12 }} />
          <Btn title="Got it" onPress={close} />
        </>
      )}
    </Dialog>
  )
}

const GUIDE_KEY = 'twofaced.guide.seen'
const FAQ: [string, string[]][] = [
  ['What do LIAR and HONEST actually do?', ["LIAR says their money is on the other side of what they told the table. HONEST says it's on the same side. Both pay the same way: right read, you take their winnings. Wrong read, they take yours. If a few of you have a claim on the same player, you split it by bet size.", "If the person you read lost the round, there's nothing to take. It still counts toward your Read score though."]],
  ['What can other people see?', ['Your call, your seat at the table, and who you called out. The bar shows calls weighted by the real money behind them, and it updates two bets at a time so no single bet gives itself away.', "Your real side and your amount stay sealed inside MagicBlock's private rollup until the round settles. Even we can't read them."]],
  ['Why did I get my money back?', ["If nobody had money on the winning side, there's nobody to pay, so everyone gets their bet back. Same if the race ends dead even, or the numbers come in late."]],
  ['Where do the numbers come from?', ["CoinGecko. Our keeper reads it at fixed times and saves the exact answer it got. That file's fingerprint goes on chain with the round.", "Every result has a \"check it\" link to the saved file. Count it yourself if you don't trust us. That's the point."]],
  ['What are "honest 7 of 9" and "reads 3/5"?', ["Honest is how often a player's call matched their real bet, over every round they've played. Reads is how many of their call-outs landed. Both are public and live on chain."]],
  ["How long is a round, and what's the fee?", ['Each market runs on its own clock. Crown every 5 minutes, Births 15 min every 15, the race every 30, Births next hour and the $100 club every hour.', 'Betting stays open the whole round. When it closes, the result shows up.', 'The house takes 3% of what the winners win. Never your stake. Win 1 SOL off the losing side and you keep 0.97 of it.']],
]

/** How to play: one line on the tables until you've opened or closed it, and always under Me. Never over a first visit. */
export function useGuide() {
  const [open, setOpen] = useState(false)
  const [fresh, setFresh] = useState(false)
  useEffect(() => { void AsyncStorage.getItem(GUIDE_KEY).then((v) => { if (!v) setFresh(true) }) }, [])
  const seen = () => { setFresh(false); void AsyncStorage.setItem(GUIDE_KEY, '1') }
  return { open, fresh, show: () => { setOpen(true); seen() }, close: () => setOpen(false), dismiss: seen }
}

export function Guide({ onClose }: { onClose: () => void }) {
  const insets = useSafeAreaInsets()
  const [faq, setFaq] = useState<number | null>(null)
  const steps: [string, string][] = [
    ['Pick where your money really goes.', 'OVER or UNDER, HOLDS or FALLS, memes or AI. Nobody sees it until the reveal.'],
    ['Pick what you tell the table.', "Same side if you're playing it straight. The other side if you're bluffing. Everyone sees this one."],
    ['Pick how much.', stakeLine(NET)],
    ['Read the table.', "Once your bet is in you get 3 call-outs. Hit LIAR or HONEST on anyone's call."],
    ['The reveal.', "When the round closes, CoinGecko's number comes in and every real bet comes out at once. Winners split the pot."],
  ]
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <View style={[s.scrim, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}>
        <View style={s.guide} accessibilityViewIsModal accessibilityLabel="How to play">
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <Anton style={{ fontSize: 28 }}>How to play</Anton>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={s.x44}><Dim style={{ fontSize: 22 }}>×</Dim></Pressable>
          </View>
          <ScrollView>
            {steps.map(([b, rest], i) => (
              <View key={b} style={{ flexDirection: 'row', gap: 10, marginBottom: 9 }}>
                <Anton style={{ color: C.gold, fontSize: 22, width: 20 }}>{i + 1}</Anton>
                <T style={{ flex: 1, fontSize: 14.5, lineHeight: 21, color: C.body }}><T style={{ fontFamily: F.sansBold, fontSize: 14.5 }}>{b}</T> {rest}</T>
              </View>
            ))}
            <T style={s.stakes}>Read someone right and you take their winnings. Read them wrong and they take yours. Only winnings move, never stakes.</T>
            {FAQ.map(([q, ps], i) => (
              <View key={q} style={{ borderTopWidth: 1, borderTopColor: C.line }}>
                <Pressable accessibilityRole="button" accessibilityState={{ expanded: faq === i }} onPress={() => setFaq(faq === i ? null : i)} style={{ paddingVertical: 11 }}>
                  <T style={{ fontFamily: F.sansBold }}><Dim>{faq === i ? '▾ ' : '▸ '}</Dim>{q}</T>
                </Pressable>
                {faq === i && ps.map((x) => <T key={x} style={{ fontSize: 13.5, lineHeight: 20, color: '#c9c7d2', marginBottom: 10 }}>{x}</T>)}
              </View>
            ))}
            <Btn title="Go to the tables" onPress={() => { onClose(); router.navigate('/') }} style={{ marginTop: 18, minHeight: 52 }} textStyle={{ fontSize: 17 }} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  )
}

const s = StyleSheet.create({
  status: { marginTop: 10, paddingVertical: 9, paddingHorizontal: 10, borderRadius: 2, backgroundColor: C.panel2, borderLeftWidth: 3, flexDirection: 'row', alignItems: 'center', gap: 8 },
  x28: { minWidth: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center' },
  x44: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  strip: { backgroundColor: C.gold, paddingVertical: 10, paddingHorizontal: 16, borderBottomWidth: 2, borderBottomColor: '#000' },
  stripTxt: { color: C.goldInk, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  update: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 4, minHeight: 48, backgroundColor: C.panel2, borderBottomWidth: 1, borderBottomColor: C.line },
  updateGet: { minWidth: 48, minHeight: 48, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
  topbar: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 4, paddingHorizontal: 8, minHeight: 52, backgroundColor: 'rgba(8,8,11,0.95)', borderBottomWidth: 1, borderBottomColor: C.line },
  tab: { minHeight: 48, paddingHorizontal: 12, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabTxt: { fontFamily: F.sansBold, color: C.dim, fontSize: 14 },
  helpBtn: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', marginLeft: 6 },
  q: { width: 32, height: 32, borderRadius: 16, backgroundColor: C.gold, alignItems: 'center', justifyContent: 'center' },
  walletBtn: { alignSelf: 'flex-start' },
  scrim: { flex: 1, backgroundColor: 'rgba(4,4,6,0.72)', justifyContent: 'center', padding: 10 },
  panel: { backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, borderRadius: 3, paddingTop: 14, paddingHorizontal: 16, paddingBottom: 12, maxHeight: '92%' },
  mpHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  mpMe: { fontSize: 15, fontFamily: F.sansBold, textDecorationLine: 'underline', textDecorationColor: C.gold },
  bal: { fontSize: 18, fontFamily: F.monoBold },
  parked: { borderWidth: 1, borderColor: C.gold, borderRadius: 2, padding: 10, marginBottom: 10, gap: 8 },
  paused: { borderWidth: 1, borderColor: C.gold, borderRadius: 2, padding: 10, marginBottom: 10, fontSize: 13, lineHeight: 18 },
  mpRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: 8 },
  input: { backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, color: C.ink, borderRadius: 2, paddingHorizontal: 10, minHeight: 48, fontSize: 15, fontFamily: F.sans, marginTop: 4 },
  go: { minWidth: 56, paddingHorizontal: 12 },
  why: { marginTop: 8, fontSize: 12.5 },
  key: { borderLeftWidth: 3, borderLeftColor: C.up, backgroundColor: C.panel2, borderRadius: 2, paddingVertical: 9, paddingHorizontal: 12, marginTop: 12, marginBottom: 4, gap: 8 },
  landed: { backgroundColor: '#121218', borderWidth: 1, borderColor: C.line, borderTopWidth: 4, borderRadius: 4, paddingTop: 18, paddingHorizontal: 18, paddingBottom: 16 },
  dlgH: { fontSize: 26, lineHeight: 30, marginBottom: 10 },
  dlgP: { fontSize: 15, lineHeight: 22, color: C.body, marginBottom: 10 },
  digest: { borderTopWidth: 1, borderTopColor: C.line, paddingTop: 9, fontSize: 14.5 },
  guide: { backgroundColor: '#121218', borderWidth: 1, borderColor: C.line, borderTopWidth: 4, borderTopColor: C.gold, borderRadius: 4, paddingTop: 16, paddingHorizontal: 16, paddingBottom: 18, maxHeight: '96%' },
  stakes: { marginBottom: 14, paddingVertical: 10, paddingHorizontal: 12, backgroundColor: alpha(C.gold, 0.08), borderLeftWidth: 3, borderLeftColor: C.gold, fontSize: 13.5, lineHeight: 19 },
})
