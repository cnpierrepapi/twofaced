// The frame every screen sits in. A top-level screen (Tables, Leaderboard, Me) has its title and your balance on top and
// the menu below it; a screen you opened from there has a back arrow. Also what's shared by all of them: the currency, the
// one slide-up panel that can be open, the pop-ups, and the round notifications.
import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import Svg, { Path } from 'react-native-svg'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { currenciesFor, type Currency } from '../../../app/src/lib/currency.ts'
import type { RoundView } from '../../../app/src/lib/game.ts'
import { C } from '../theme'
import { NET } from '../config'
import { useLive } from '../live/useLive'
import { useUpdate } from '../live/useUpdate'
import { useRoundAlerts, type Alerts } from '../live/useRoundAlerts'
import { usePlayer } from '../player/usePhonePlayer'
import { Anton, Dim } from './bits'
import { BetSheet, EMPTY_DRAFT, type Draft } from './BetPanel'
import { openRound } from './cards'
import { MoneySheet, Purse } from './Purse'
import { Guide, LandedDialog, RevealPop, UpdateStrip, useGuide } from './Shell'

// ---------------------------------------------------------------- the currency, one choice for every screen
const CUR_KEY = 'twofaced.currency'
const CurCtx = createContext<{ cur: Currency; setCur: (c: Currency) => void }>({ cur: 'SOL', setCur: () => {} })
export function CurProvider({ children }: { children: ReactNode }) {
  const [cur, set] = useState<Currency>('SOL')
  useEffect(() => { void AsyncStorage.getItem(CUR_KEY).then((v) => { const c = currenciesFor(NET).find((x) => x === v); if (c) set(c) }) }, [])
  const setCur = useCallback((c: Currency) => { set(c); void AsyncStorage.setItem(CUR_KEY, c) }, [])
  return createElement(CurCtx.Provider, { value: { cur, setCur } }, children)
}
export const useCur = () => useContext(CurCtx)

// ---------------------------------------------------------------- what any screen can open
type Open = { kind: 'money'; cur: Currency } | { kind: 'bet'; slotId: number; round: number } | null
interface Chrome { openMoney: (c?: Currency) => void; openBet: (r: RoundView) => void; guide: ReturnType<typeof useGuide>; update: ReturnType<typeof useUpdate>; alerts: Alerts }
const ChromeCtx = createContext<Chrome | null>(null)
export function useChrome(): Chrome { const c = useContext(ChromeCtx); if (!c) throw new Error('useChrome outside AppChrome'); return c }

export function AppChrome({ children }: { children: ReactNode }) {
  const guide = useGuide()
  const update = useUpdate()
  const { state, now } = useLive()
  const p = usePlayer()
  const { cur, setCur } = useCur()
  const alerts = useRoundAlerts(state, p.address)
  const [open, setOpen] = useState<Open>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const close = useCallback(() => setOpen(null), [])

  const openMoney = useCallback((c?: Currency) => setOpen({ kind: 'money', cur: c ?? cur }), [cur])
  const openBet = useCallback((r: RoundView) => setOpen({ kind: 'bet', slotId: r.slotId, round: r.round }), [])

  const round = open?.kind === 'bet' ? state?.rounds.find((r) => r.slotId === open.slotId && r.round === open.round) ?? null : null
  // the panel is done when its bet is at the table (or the round it was for is gone)
  const iBet = !!round && !!p.address && round.players.some((x) => x.wallet === p.address)
  const gone = open?.kind === 'bet' && !!state && !round
  useEffect(() => { if (open?.kind === 'bet' && (iBet || gone || p.justLanded)) setOpen(null) }, [open, iBet, gone, p.justLanded])

  const key = open?.kind === 'bet' ? `${open.slotId}:${open.round}` : ''
  const next = round ? openRound(state, round.market, round.currency, now) : null
  const value = useMemo(() => ({ openMoney, openBet, guide, update, alerts }), [openMoney, openBet, guide, update, alerts])
  return (
    <ChromeCtx.Provider value={value}>
      {children}
      {open?.kind === 'money' && <MoneySheet p={p} cur={open.cur} onClose={close} />}
      {open?.kind === 'bet' && round && !p.justLanded && (
        <BetSheet key={key} round={round} player={p} draft={drafts[key] ?? EMPTY_DRAFT} setDraft={(d) => setDrafts((x) => ({ ...x, [key]: d }))} onClose={close}
          onAdd={() => { setCur(round.currency); openMoney(round.currency) }} onNext={next && next.round !== round.round ? () => openBet(next) : null} />
      )}
      <LandedDialog p={p} askAlerts={!alerts.asked} onAlerts={() => void alerts.turn(true)} />
      <RevealPop state={state} me={p.address} hold={open !== null || !!p.justLanded} />
      {guide.open && <Guide onClose={guide.close} />}
    </ChromeCtx.Provider>
  )
}

/** Only after a few seconds without the feed, so a normal start never shows it. */
function Offline() {
  const { connected } = useLive()
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (connected) { setLate(false); return }
    const t = setTimeout(() => setLate(true), 4000)
    return () => clearTimeout(t)
  }, [connected])
  if (!late) return null
  return <View style={s.offline} accessibilityLiveRegion="polite"><Dim style={{ fontSize: 13, color: C.gold }}>No connection. Trying again…</Dim></View>
}

/** One screen. `back` = opened from another one (arrow, no menu under it); `footer` = its one main action, always in reach. */
export function Screen({ title, children, testID, back = false, purse = true, footer, under }: { title: ReactNode; children: ReactNode; testID?: string; back?: boolean; purse?: boolean; footer?: ReactNode; under?: ReactNode }) {
  const p = usePlayer()
  const { cur } = useCur()
  const { openMoney, update } = useChrome()
  const insets = useSafeAreaInsets()
  const [pulling, setPulling] = useState(false)
  const ref = useRef<any>(null)
  return (
    <View style={[s.page, { paddingTop: insets.top }]} testID={testID}>
      <View style={s.head}>
        {back && (
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.navigate('/'))} style={s.back}>
            <Svg width={24} height={24} viewBox="0 0 24 24"><Path d="M20 12H5M11 5l-7 7 7 7" stroke={C.ink} strokeWidth={2.2} fill="none" strokeLinecap="round" strokeLinejoin="round" /></Svg>
          </Pressable>
        )}
        <View style={{ flex: 1, paddingLeft: back ? 0 : 16 }}>{typeof title === 'string' ? <Anton numberOfLines={1} style={s.title} accessibilityRole="header">{title}</Anton> : title}</View>
        {purse && <Purse p={p} cur={cur} onOpen={() => openMoney()} />}
      </View>
      {under}
      <UpdateStrip release={update.release} onClose={update.close} />
      <Offline />
      <ScrollView ref={ref} style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: footer || !back ? 24 : insets.bottom + 24 }}
        refreshControl={<RefreshControl refreshing={pulling} tintColor={C.gold} colors={[C.gold]} progressBackgroundColor={C.panel2} onRefresh={() => { setPulling(true); void p.refresh().finally(() => setPulling(false)) }} />}>
        {children}
      </ScrollView>
      {footer && <View style={[s.foot, { paddingBottom: insets.bottom + 12 }]}>{footer}</View>}
    </View>
  )
}

/** The name, small: this is the app's header, not a poster. */
export const Wordmark = () => (
  <View accessibilityRole="header" accessibilityLabel="TWO FACED" style={{ flexDirection: 'row', gap: 5 }}>
    <Anton style={[s.title, { color: C.up }]}>TWO</Anton><Anton style={[s.title, { color: C.down }]}>FACED</Anton>
  </View>
)

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingRight: 14, gap: 6 },
  back: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 23, lineHeight: 30, letterSpacing: 0.3 },
  offline: { paddingHorizontal: 16, paddingVertical: 8, backgroundColor: C.panel2 },
  foot: { paddingHorizontal: 16, paddingTop: 12, backgroundColor: C.panel, borderTopWidth: 1, borderTopColor: C.line },
})
