// Tables, the screen the app opens on: your open bets, then one short card per market. A card is a name, the time left, one
// question, what people say and one button. Everything else is one tap away on the market's own screen.
import { Pressable, StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import { MARKETS, MARKET_ORDER } from '../../../app/src/lib/markets.ts'
import { clock } from '../../../app/src/lib/format.ts'
import { MAX_CALLS } from '../../../app/src/lib/challenge.ts'
import { liveSeats } from '../../../app/src/lib/profile.ts'
import { priceLine } from '../../../app/src/lib/currency.ts'
import { C, F, ACCENT, alpha } from '../theme'
import { useLive } from '../live/useLive'
import { usePlayer } from '../player/usePhonePlayer'
import { Anton, Dim, Mono, T } from './bits'
import { callCounts, cardAsk, openRound, shortSides } from './cards'
import { CallBar, CgCredit } from './Market'
import { useChrome, useCur } from './Screen'
import { CUR_OPTIONS, Seg } from './Stats'

const goMarket = (id: number) => router.push({ pathname: '/m/[key]', params: { key: MARKETS[id].key } })

/** Rounds you're in, soonest first. Only there when you have one. */
function YourBets() {
  const { state, now } = useLive()
  const p = usePlayer()
  const { setCur } = useCur()
  const seats = state && p.address ? liveSeats(state.rounds, p.address, now) : []
  if (!seats.length) return null
  return (
    <View style={{ gap: 8, marginBottom: 16 }}>
      <T style={s.label}>Your bets</T>
      {seats.map((x) => {
        const left = MAX_CALLS - x.made.length
        const open = x.status === 'betting'
        return (
          <Pressable key={x.slotId} accessibilityRole="button" accessibilityLabel={`Your bet on ${MARKETS[x.market].name}`} onPress={() => { setCur(x.currency); goMarket(x.market) }} style={({ pressed }) => [s.mine, pressed && s.pressed]}>
            <View style={{ flex: 1, gap: 2 }}>
              <T style={s.mineName}>{MARKETS[x.market].short} <Dim style={{ fontSize: 13 }}>{x.currency}</Dim></T>
              <T style={{ fontSize: 13.5, color: C.body }}>You said <T style={{ fontSize: 13.5, fontFamily: F.sansBold, color: x.call === 1 ? C.up : C.down }}>{shortSides(x.market)[x.call - 1]}</T>{open && left > 0 ? `. ${left} call-${left === 1 ? 'out' : 'outs'} left` : ''}</T>
            </View>
            {open ? <Mono style={s.time}>{clock(Math.max(0, x.lockTs - now))}</Mono> : <T style={{ color: C.gold, fontFamily: F.sansSemi, fontSize: 13.5 }}>Result coming</T>}
          </Pressable>
        )
      })}
    </View>
  )
}

function Card({ id }: { id: number }) {
  const { state, now } = useLive()
  const { cur } = useCur()
  const p = usePlayer()
  const { openBet } = useChrome()
  const m = MARKETS[id]
  const r = openRound(state, id, cur, now)
  const left = r ? r.lockTs - now : 0
  const iBet = !!r && !!p.address && r.players.some((x) => x.wallet === p.address)
  const [up, down] = r ? callCounts(r) : [0, 0]
  const [a, b] = shortSides(id)
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Open ${m.name}`} onPress={() => goMarket(id)} style={({ pressed }) => [s.card, { borderLeftColor: ACCENT[id] }, pressed && s.pressed]}>
      <View style={s.top}>
        <Anton numberOfLines={1} style={s.name}>{m.short}</Anton>
        <Mono style={[s.time, r != null && left < 30 && { color: C.down }]} accessibilityLabel={r ? `${clock(left)} left` : 'Next round opens soon'}>{r ? clock(left) : 'soon'}</Mono>
      </View>
      <T numberOfLines={2} style={s.ask}>{cardAsk(r, id, state?.markets ?? null)}</T>
      <View style={s.bottom}>
        <View style={{ flex: 1, gap: 6 }}>
          {up + down > 0
            ? <><View style={s.says}><T style={[s.say, { color: C.up }]}>{up} {a}</T><T style={[s.say, { color: C.down }]}>{down} {b}</T></View>{r && <CallBar r={r} />}</>
            : <Dim style={{ fontSize: 13.5 }}>{r ? 'Nobody in yet. Be the first face.' : 'Next round opens in a moment.'}</Dim>}
        </View>
        {iBet
          ? <View style={[s.bet, s.in]}><T style={{ color: C.up, fontFamily: F.sansBold, fontSize: 14 }}>You're in</T></View>
          : <Pressable accessibilityRole="button" accessibilityLabel={`Bet on ${m.name}`} disabled={!r} onPress={() => r && openBet(r)} hitSlop={4} style={({ pressed }) => [s.bet, { opacity: !r ? 0.4 : pressed ? 0.8 : 1 }]}><T style={s.betTxt}>Bet</T></Pressable>}
      </View>
    </Pressable>
  )
}

export function TablesScreen() {
  const { state } = useLive()
  const { cur, setCur } = useCur()
  const { guide } = useChrome()
  const skr = cur === 'SKR' ? state?.markets?.prices?.SKR : undefined
  return (
    <View style={{ paddingHorizontal: 14, paddingTop: 6 }}>
      {guide.fresh && (
        <View style={s.fresh}>
          <T accessibilityRole="button" onPress={guide.show} style={{ flex: 1, fontSize: 14.5, paddingVertical: 14 }}>New here? <T style={{ fontFamily: F.sansBold, color: C.gold, fontSize: 14.5 }}>How to play</T></T>
          <Pressable accessibilityRole="button" accessibilityLabel="Hide" onPress={guide.dismiss} style={s.x}><Dim style={{ fontSize: 22, lineHeight: 26 }}>×</Dim></Pressable>
        </View>
      )}
      <YourBets />
      <View style={s.cur}>
        <Seg label="Play in" value={cur} options={CUR_OPTIONS} onPick={setCur} />
        <View style={{ flex: 1, alignItems: 'flex-end', gap: 1 }}>
          {skr && <Dim style={{ fontSize: 12, textAlign: 'right' }}>{priceLine('SKR', skr)}</Dim>}
          <CgCredit />
        </View>
      </View>
      {state ? <View style={{ gap: 10 }}>{MARKET_ORDER.map((id) => <Card key={id} id={id} />)}</View>
        : <View style={{ gap: 10 }} accessibilityLabel="Loading the tables">{[0, 1, 2, 3].map((i) => <View key={i} style={[s.card, { height: 132, borderLeftColor: C.line, opacity: 0.6 }]} />)}</View>}
    </View>
  )
}

const s = StyleSheet.create({
  label: { fontFamily: F.sansBold, fontSize: 13.5, color: C.dim },
  fresh: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.panel2, borderRadius: 8, paddingLeft: 14, marginBottom: 12 },
  x: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  mine: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 8, borderWidth: 1, borderColor: alpha(C.gold, 0.55), backgroundColor: alpha(C.gold, 0.07) },
  mineName: { fontFamily: F.sansBold, fontSize: 15 },
  cur: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  card: { backgroundColor: C.panel, borderLeftWidth: 4, borderRadius: 8, paddingTop: 11, paddingBottom: 12, paddingHorizontal: 14 },
  pressed: { backgroundColor: '#1b1b24' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  name: { fontSize: 21, lineHeight: 28, flexShrink: 1, letterSpacing: 0.2 },
  time: { fontFamily: F.monoBold, fontSize: 18 },
  ask: { fontSize: 14, lineHeight: 19, color: C.question, marginTop: 1, marginBottom: 10 },
  bottom: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  says: { flexDirection: 'row', justifyContent: 'space-between' },
  say: { fontFamily: F.sansBold, fontSize: 13 },
  bet: { minWidth: 84, minHeight: 48, paddingHorizontal: 14, borderRadius: 6, backgroundColor: C.ink, alignItems: 'center', justifyContent: 'center' },
  in: { backgroundColor: 'transparent', borderWidth: 1, borderColor: alpha(C.up, 0.5) },
  betTxt: { color: C.dark, fontFamily: F.sansBold, fontSize: 16 },
})
