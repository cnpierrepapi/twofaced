// Placing a bluff, in the order it always had: 1 real side (hidden), 2 public call, 3 amount, 4 place. Each step opens once
// the one before it is done. On the phone it sits in a slide-up panel with the place button pinned under it, so the button
// stays in sight above the keyboard, and the button itself does whatever is missing (connect, sign in, add money).
import { useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import Svg, { Path, Rect } from 'react-native-svg'
import { SIDE_DOWN, SIDE_UP, type RoundView } from '../../../app/src/lib/game.ts'
import { betFlow } from '../../../app/src/lib/betflow.ts'
import { DECIMALS, amount, type Currency } from '../../../app/src/lib/currency.ts'
import { MARKETS } from '../../../app/src/lib/markets.ts'
import { clock } from '../../../app/src/lib/format.ts'
import { roundName } from '../../../app/src/lib/roundname.ts'
import { ACCENT, C, F } from '../theme'
import { Btn, Dim, Mono, T } from './bits'
import { EMPTY_BOX, shown, tapped, typed, type AmountBox } from './amountbox'
import { cardAsk, nextStep } from './cards'
import { Sheet } from './Sheet'
import { Status } from './Shell'
import { useLive } from '../live/useLive'
import type { Player } from '../player/types'

const CHIPS: Record<Currency, number[]> = { USDC: [5, 10, 25, 100], SOL: [0.01, 0.05, 0.1, 0.5], SKR: [10, 25, 50, 100] }
/** The unit shown in the "other amount" box, and its name for screen readers (same as the web). */
const UNIT: Record<Currency, { mark: string; spoken: string }> = { USDC: { mark: '$', spoken: 'dollars' }, SOL: { mark: 'SOL', spoken: 'SOL' }, SKR: { mark: 'SKR', spoken: 'SKR' } }
type Sides = readonly [string, string]
const nameOf = (sides: Sides) => (s: number | null) => (s === SIDE_UP ? sides[0] : s === SIDE_DOWN ? sides[1] : '')
const LockIcon = () => <Svg width={10} height={11} viewBox="0 0 10 11"><Rect x="1" y="5" width="8" height="6" rx="1" fill={C.gold} /><Path d="M3 5V3.5a2 2 0 0 1 4 0V5" stroke={C.gold} strokeWidth="1.4" fill="none" /></Svg>

/** What's picked so far. Kept while you step out to add money, so you come back to the same bet. */
export interface Draft { real: number | null; call: number | null; box: AmountBox }
export const EMPTY_DRAFT: Draft = { real: null, call: null, box: EMPTY_BOX }

function SidePick({ value, onPick, label, sides }: { value: number | null; onPick: (s: number) => void; label: string; sides: Sides }) {
  return (
    <View style={s.pick} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {[SIDE_UP, SIDE_DOWN].map((side) => {
        const on = value === side
        const col = side === SIDE_UP ? C.up : C.down
        const text = side === SIDE_UP ? `▲ ${sides[0]}` : `▼ ${sides[1]}`
        return (
          <Pressable key={side} accessibilityRole="radio" accessibilityLabel={`${label}: ${text}`} accessibilityState={{ checked: on }} onPress={() => onPick(side)}
            style={[s.side, on && { backgroundColor: col, borderColor: col }]}>
            <T style={[s.sideTxt, on && { color: C.dark }]}>{text}</T>
          </Pressable>
        )
      })}
    </View>
  )
}

export function BetSheet({ round, player, draft, setDraft, onClose, onAdd, onNext }: {
  round: RoundView; player: Player; draft: Draft; setDraft: (d: Draft) => void; onClose: () => void; onAdd: () => void; onNext: (() => void) | null
}) {
  const { state, now } = useLive()
  const m = MARKETS[round.market]
  const currency = round.currency
  const sides = m.sides
  const left = round.lockTs - now
  const bettingOpen = left > 0
  const [sent, setSent] = useState(false)
  const { real, call, box } = draft
  const limits = { min: 10 ** -DECIMALS[currency], max: Infinity }
  const name = nameOf(sides)
  const inPlay = player.money[currency].inPlay
  // the wallet part is the button's job here, so the flow only checks the bet itself
  const f = betFlow({ real, call, amount: box.amount }, { limits, wallet: true, bettingOpen, alreadyBet: false, currency })
  const next = nextStep({ wallet: player.wallet, signedIn: player.signedIn, inPlay }, box.amount)
  const working = player.busy.kind === 'wallet' || player.busy.kind === 'confirming'
  const step = f.step === 'read' ? 4 : f.step
  const st = (n: number) => [s.step, step === n ? s.now : step > n ? s.done : s.later]
  const Num = ({ n }: { n: number }) => <View style={[s.n, step === n && { backgroundColor: C.gold }, step > n && { backgroundColor: C.up }]}><Mono style={[s.nTxt, step >= n && { color: C.dark }]}>{n}</Mono></View>

  const button = !bettingOpen
    ? { title: onNext ? 'Go to the next round' : 'Round closed', go: onNext ?? onClose, off: false }
    : next === 'connect' ? { title: player.connecting ? 'Connecting…' : 'Connect wallet', go: () => void player.connect(), off: player.connecting }
    : next === 'signin' ? { title: working ? 'Check your wallet…' : 'Sign in to play', go: () => void player.signIn(), off: working }
    : next === 'add' && f.canPlace ? { title: `Add ${currency}`, go: onAdd, off: working }
    : { title: working ? 'Placing it…' : 'Place your bluff', off: !f.canPlace || working, go: () => {
        if (real == null || call == null) return
        setSent(true)
        void player.bet({ slotId: round.slotId, currency, sides, call, real, text: box.text })
      } }
  const note = !bettingOpen ? 'Betting closed on this one while you were picking.'
    : next === 'signin' ? 'You sign one message. It makes your play key. Nothing moves.'
    : next === 'add' && f.canPlace ? `You have ${amount(inPlay ?? 0, currency)} in play.`
    : f.reason ?? (f.canPlace ? `${amount(box.amount ?? 0, currency)} on ${name(real)}, hidden. The table sees ${name(call)}.` : null)

  return (
    <Sheet title={m.short} edge={ACCENT[m.id]} onClose={onClose} typeLast
      aside={<View style={{ alignItems: 'flex-end' }}><Mono style={[s.count, left < 30 && { color: C.down }]}>{clock(Math.max(0, left))}</Mono><Dim style={{ fontSize: 11 }}>{roundName(round.lockTs)}</Dim></View>}
      footer={<>
        {(sent || next !== 'place') && player.busy.kind === 'error' && <Status p={player} />}
        {note && <T style={[s.note, f.canPlace && next === 'place' && { color: C.ink, fontFamily: F.sansSemi }]}>{note}</T>}
        <Btn title={button.title} onPress={button.go} disabled={button.off} style={s.place} textStyle={{ fontSize: 17 }} label={button.title === 'Place your bluff' ? 'Place your bluff now' : button.title} />
      </>}>
      <Dim style={s.ask}>{cardAsk(round, round.market, state?.markets ?? null)}</Dim>
      <View style={st(1)}>
        <View style={s.head}><Num n={1} /><T style={s.headTxt}>Where your money really goes</T><View style={s.lock}><LockIcon /><Mono style={s.lockTxt}>HIDDEN</Mono></View></View>
        <SidePick label="Real side" sides={sides} value={real} onPick={(x) => setDraft({ ...draft, real: x })} />
      </View>
      <View style={st(2)}>
        <View style={s.head}><Num n={2} /><T style={s.headTxt}>What you tell the table</T><Mono style={[s.lockTxt, { marginLeft: 'auto', color: C.dim }]}>PUBLIC</Mono></View>
        {step >= 2 && <SidePick label="Your call" sides={sides} value={call} onPick={(x) => setDraft({ ...draft, call: x })} />}
        {f.bluff != null && <T style={[s.verdict, { color: f.bluff ? C.gold : C.honest }]}>{f.bluff ? 'Bluffing.' : 'Playing it straight.'}</T>}
      </View>
      <View style={st(3)}>
        <View style={s.head}><Num n={3} /><T style={s.headTxt}>How much</T><Mono style={[s.lockTxt, { marginLeft: 'auto', color: C.dim }]}>ANY AMOUNT</Mono></View>
        {step >= 3 && (
          <View style={s.amount}>
            {CHIPS[currency].map((c) => (
              <Pressable key={c} accessibilityRole="button" accessibilityLabel={`Bet ${amount(c, currency, { short: true })}`} onPress={() => setDraft({ ...draft, box: tapped(c) })}
                style={[s.chip, box.amount === c && { backgroundColor: C.gold, borderColor: C.gold }]}>
                <Mono style={[s.chipTxt, box.amount === c && { color: C.goldInk }]}>{c}</Mono>
              </Pressable>
            ))}
            <View style={s.custom}>
              <TextInput accessibilityLabel={`Amount in ${UNIT[currency].spoken}`} keyboardType="decimal-pad" placeholder="Other amount" placeholderTextColor={C.dim}
                value={shown(box)} style={s.input} onChangeText={(v) => setDraft({ ...draft, box: typed(v) })} />
              <Mono style={{ color: C.dim }}>{UNIT[currency].mark}</Mono>
            </View>
          </View>
        )}
      </View>
    </Sheet>
  )
}

const s = StyleSheet.create({
  ask: { fontSize: 14, lineHeight: 19, marginBottom: 10 },
  count: { fontFamily: F.monoBold, fontSize: 20, lineHeight: 24 },
  step: { paddingVertical: 11, paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: C.line },
  now: { borderLeftColor: C.gold },
  done: { borderLeftColor: '#7aa02c' },
  later: { opacity: 0.5 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  headTxt: { fontSize: 14.5, fontFamily: F.sansBold, flexShrink: 1 },
  n: { width: 20, height: 20, borderRadius: 10, backgroundColor: C.line, alignItems: 'center', justifyContent: 'center' },
  nTxt: { fontSize: 11, fontFamily: F.monoBold },
  lock: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 4 },
  lockTxt: { fontSize: 10, fontFamily: F.monoBold, letterSpacing: 1, color: C.gold },
  pick: { flexDirection: 'row', gap: 8, marginTop: 10 },
  side: { flex: 1, minHeight: 52, borderWidth: 1, borderColor: C.line, backgroundColor: C.field, borderRadius: 6, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  sideTxt: { fontFamily: F.sansBold, fontSize: 15, textAlign: 'center' },
  verdict: { marginTop: 9, fontSize: 13, fontFamily: F.sansBold },
  amount: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  chip: { flexGrow: 1, flexBasis: '20%', minHeight: 48, borderWidth: 1, borderColor: C.line, backgroundColor: C.field, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  chipTxt: { fontSize: 14.5, fontFamily: F.monoBold },
  custom: { flexBasis: '100%', flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: C.line, backgroundColor: C.field, paddingHorizontal: 14, borderRadius: 6, minHeight: 52 },
  input: { flex: 1, color: C.ink, fontFamily: F.monoBold, fontSize: 17, paddingVertical: 0, minHeight: 50 },
  note: { fontSize: 13.5, lineHeight: 18, color: C.dim },
  place: { minHeight: 54, borderRadius: 6 },
})
