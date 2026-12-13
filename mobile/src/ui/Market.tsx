// One market on its own screen: this round (question, time, calls, the table with LIAR / HONEST), what just closed, the last
// result and the history. "Place your bluff" stays fixed under it. Also the pieces other screens share (credit, proof links).
import { Linking, Pressable, StyleSheet, View } from 'react-native'
import { router } from 'expo-router'
import { MARKETS, RESULT, SIDE_UP, type LiveState, type RevealView, type RoundView } from '../../../app/src/lib/game.ts'
import { clock } from '../../../app/src/lib/format.ts'
import { amount, type Currency } from '../../../app/src/lib/currency.ts'
import { rowActions, MAX_CALLS } from '../../../app/src/lib/challenge.ts'
import { recordOf } from '../../../app/src/lib/record.ts'
import { tableLabels } from '../../../app/src/lib/names.ts'
import { lineLabel, proofHref, settledText, sideWord, voidText, type Facts } from '../../../app/src/lib/markets.ts'
import { lastPlayedReveal, runningLabel, tableOrder } from '../../../app/src/lib/tablecards.ts'
import { netOf } from '../../../app/src/lib/net.ts'
import { lockOf, roundName } from '../../../app/src/lib/roundname.ts'
import { CG_ATTRIBUTION } from '../../../app/src/lib/attribution.ts'
import { C, F, alpha } from '../theme'
import { SERVER } from '../config'
import { Anton, Btn, Dim, Expander, K, Mono, T } from './bits'
import { Mask } from './Mask'
import { aboutTable, callCounts, cardAsk, championOf, openRound, shortSides } from './cards'
import { Status } from './Shell'
import { MarketHistory } from './Stats'
import { useChrome, useCur } from './Screen'
import { useLive } from '../live/useLive'
import { usePlayer } from '../player/usePhonePlayer'
import type { Player } from '../player/types'

const pctUp = (up: number, down: number) => (up + down > 0 ? (up / (up + down)) * 100 : 50)
export const goPlayer = (wallet: string) => router.push({ pathname: '/p/[wallet]', params: { wallet } })
export const goRound = (slot: number, round: number) => router.push({ pathname: '/r/[slot]/[round]', params: { slot: String(slot), round: String(round) } })

/** Calls weighted by the real money behind them (it moves two bets at a time). Thin on the cards, labelled on the market. */
export function CallBar({ r, big = false }: { r: RoundView; big?: boolean }) {
  const total = r.visibleUp + r.visibleDown
  const pct = pctUp(r.visibleUp, r.visibleDown)
  const [a, b] = shortSides(r.market)
  return (
    <View style={{ gap: 5 }}>
      <View style={[s.bar, big && { height: 14, borderRadius: 7 }]} accessibilityLabel={total ? `The money behind the calls: ${pct.toFixed(0)}% ${a}` : 'The money shows after 2 bets'}>
        {total > 0 && <><View style={{ width: `${pct}%`, backgroundColor: C.up }} /><View style={{ width: `${100 - pct}%`, backgroundColor: C.down }} /></>}
      </View>
      {big && (total > 0
        ? <View style={s.barRow}><Mono style={s.barTxt}>{amount(r.visibleUp, r.currency, { short: true })} on {a}</Mono><Mono style={s.barTxt}>{amount(r.visibleDown, r.currency, { short: true })} on {b}</Mono></View>
        : <Dim style={{ fontSize: 12.5 }}>The money shows after 2 bets.</Dim>)}
    </View>
  )
}

/** The CoinGecko credit, right by the data it covers (their attribution guide: approved line, linked, next to the data). */
export function CgCredit({ style }: { style?: any }) {
  return (
    <Dim style={[{ fontSize: 11.5 }, style]}>
      {CG_ATTRIBUTION.lead}
      <Dim style={{ fontSize: 11.5, textDecorationLine: 'underline' }} accessibilityRole="link" onPress={() => void Linking.openURL(CG_ATTRIBUTION.url)}>{CG_ATTRIBUTION.link}</Dim>
    </Dim>
  )
}

/** "check it": the saved CoinGecko snapshots behind a round's numbers. */
export function ProofLinks({ market, facts }: { market: number; facts: Facts }) {
  const links = (['open', 'lock', 'close'] as const).map((k) => ({ k, href: proofHref(market, facts.hashes[k]) })).filter((x): x is { k: 'open' | 'lock' | 'close'; href: string } => !!x.href)
  if (!links.length) return null
  const label = { open: 'line', lock: 'at lock', close: 'at close' }
  return (
    <Mono style={s.proof}>check it:{' '}
      {links.map((x, i) => <Mono key={x.k} style={s.proof}>{i > 0 && ' · '}<Mono style={[s.proof, { color: C.gold }]} onPress={() => void Linking.openURL(SERVER + x.href)}>{label[x.k]}</Mono></Mono>)}
    </Mono>
  )
}

/** Everyone at the table: name, record, their call, the call-outs they've taken, and your LIAR / HONEST buttons. */
function Table({ r, state, me, now, player }: { r: RoundView; state: LiveState; me: string | null; now: number; player: Player }) {
  const working = player.busy.kind === 'wallet' || player.busy.kind === 'confirming'
  const labels = tableLabels(r.players.map((p) => p.wallet), state.handles)
  const received = r.players.map(() => ({ lie: 0, truth: 0 }))
  r.players.forEach((p) => p.challenges.forEach((c) => { if (received[c.target]) received[c.target][c.saysLie ? 'lie' : 'truth']++ }))
  const meIndex = me ? r.players.findIndex((p) => p.wallet === me) : -1
  const order = tableOrder(r.players.length, meIndex)
  const sample = rowActions({ me, round: r, now, target: meIndex === 0 ? 1 : 0 })
  return (
    <View>
      <T style={[s.hint, (sample.enabled) && { color: C.ink }]}>
        {sample.enabled || sample.callsLeft != null
          ? <>You have <T style={{ color: C.gold, fontFamily: F.sansBold, fontSize: 12.5 }}>{sample.callsLeft} of {MAX_CALLS}</T> call-outs left. Right read takes their winnings, wrong read gives them yours.</>
          : sample.reason}
      </T>
      {order.map((i) => {
        const p = r.players[i]
        const a = rowActions({ me, round: r, now, target: i })
        const rec = recordOf(state.profiles[p.wallet])
        const can = a.enabled && player.signedIn && !working
        const { lie, truth } = received[i]
        return (
          <View key={p.wallet} style={[s.row, a.kind === 'you' && { backgroundColor: alpha(C.gold, 0.07) }]}>
            <Pressable accessibilityRole="button" accessibilityLabel={`Open ${labels[i]}'s record`} onPress={() => goPlayer(p.wallet)} style={s.rowTop}>
              <Mask wallet={p.wallet} size={34} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <T numberOfLines={1} style={s.name}>{a.kind === 'you' ? 'You' : labels[i]}</T>
                <Dim numberOfLines={1} style={{ fontSize: 12 }}>{rec.honest}{rec.reads ? `, ${rec.reads}` : ''}</Dim>
              </View>
              <T style={[s.call, p.call === SIDE_UP ? { backgroundColor: alpha(C.up, 0.14), color: C.up } : { backgroundColor: alpha(C.down, 0.14), color: C.down }]}>says {shortSides(r.market)[p.call - 1]}</T>
            </Pressable>
            {lie + truth > 0 && (
              <Dim style={s.heard}>{lie > 0 && <T style={{ fontSize: 12.5, color: C.lie }}>{lie} said LIAR</T>}{lie > 0 && truth > 0 ? ', ' : ''}{truth > 0 && <T style={{ fontSize: 12.5, color: C.honest }}>{truth} said HONEST</T>}</Dim>
            )}
            {a.kind !== 'you' && (a.picked
              ? <T style={[s.picked, { color: a.picked === 'liar' ? C.lie : C.honest }]}>You said {a.picked.toUpperCase()}</T>
              : (
                <View style={s.acts}>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Call ${labels[i]} a liar`} disabled={!can} style={({ pressed }) => [s.act, { borderColor: C.lie, opacity: can ? 1 : 0.35 }, pressed && { backgroundColor: alpha(C.lie, 0.2) }]}
                    onPress={() => void player.challenge({ slotId: r.slotId, target: i, saysLie: true, targetName: labels[i] })}><T style={[s.actTxt, { color: C.lie }]}>LIAR</T></Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Call ${labels[i]} honest`} disabled={!can} style={({ pressed }) => [s.act, { borderColor: C.honest, opacity: can ? 1 : 0.35 }, pressed && { backgroundColor: alpha(C.honest, 0.2) }]}
                    onPress={() => void player.challenge({ slotId: r.slotId, target: i, saysLie: false, targetName: labels[i] })}><T style={[s.actTxt, { color: C.honest }]}>HONEST</T></Pressable>
                </View>
              ))}
          </View>
        )
      })}
    </View>
  )
}

/** A round that just closed, for the few seconds until its result lands. */
function Closing({ r, me }: { r: RoundView; me: string | null }) {
  const label = runningLabel(r, me)
  const mine = label.tag === 'YOUR BET'
  return (
    <View style={[s.runline, mine && { borderColor: C.gold, borderWidth: 1 }]}>
      <T style={[s.tag, mine && { color: C.gold }]}>{mine ? 'Your bet' : 'Closed'}</T>
      <T style={{ fontFamily: F.sansBold, flex: 1 }}>Result coming…</T>
      <Mono style={{ color: C.dim, fontSize: 12 }}>{label.round} · {r.players.length}p</Mono>
    </View>
  )
}

/** The last reveal: a one-line headline, the detail behind a tap. */
function Reveal({ v, state }: { v: RevealView; state: LiveState }) {
  const cur: Currency = v.currency ?? 'USDC'
  const m = MARKETS[v.market]
  const names = state.markets?.names ?? {}
  const isVoid = v.result !== RESULT.UP && v.result !== RESULT.DOWN
  const head = (
    <View>
      <Anton style={[s.result, { color: v.result === RESULT.UP ? C.up : v.result === RESULT.DOWN ? C.down : C.dim }]}>{isVoid ? 'REFUNDED' : `${sideWord(v.market, v.result)} WON`}</Anton>
      <Dim style={{ fontSize: 12.5 }}>{roundName(lockOf(v.market, v.settledAt))}</Dim>
    </View>
  )
  if (isVoid) return <View style={s.reveal}><View style={s.revline}>{head}<Dim style={{ fontSize: 13, flexShrink: 1, textAlign: 'right' }}>{voidText(v.facts, v.players.length)}</Dim></View></View>
  const visUp = pctUp(v.visibleUp, v.visibleDown)
  const realUp = pctUp(v.realUp, v.realDown)
  const bluffers = v.players.filter((p) => p.call !== p.realSide)
  const labels = tableLabels(v.players.map((p) => p.wallet), state.handles)
  const right = v.players.reduce((a, p) => a + p.challengeRight.filter(Boolean).length, 0)
  const total = v.players.reduce((a, p) => a + p.challenges.length, 0)
  const top = v.players.map((p, i) => ({ p, i })).filter((x) => netOf(x.p.payout, x.p.amount, cur) > 0).sort((a, b) => b.p.profit - a.p.profit).slice(0, 3)
  return (
    <Expander style={s.reveal} title={head} label={`${isVoid ? 'Refunded' : `${sideWord(v.market, v.result)} won`}, details`}
      summary={<T style={{ fontSize: 13.5, color: C.body }}>{bluffers.length} of {v.players.length} lied</T>}>
      <T style={s.settled}>{settledText(v.market, v.facts, names)} </T>
      <ProofLinks market={v.market} facts={v.facts} />
      <View style={s.gap}>
        <View style={{ flex: 1 }}><K>the table said</K><Mono style={s.gapV}>{visUp.toFixed(0)}% {m.sides[0]}</Mono></View>
        <View style={{ flex: 1 }}><K>the money said</K><Mono style={s.gapV}>{realUp.toFixed(0)}% {m.sides[0]}</Mono></View>
        <View style={{ flex: 1 }}><K>reads right</K><Mono style={s.gapV}>{right}/{total}</Mono></View>
      </View>
      {bluffers.length > 0 && (
        <View style={{ gap: 6, marginBottom: 8 }}>
          <K>caught bluffing</K>
          <View style={s.faces}>{bluffers.slice(0, 16).map((p) => <Mask key={p.wallet} wallet={p.wallet} size={22} exposed />)}</View>
        </View>
      )}
      {top.map(({ p, i }) => (
        <View key={p.wallet} style={s.earner}>
          <T style={{ fontSize: 13, textDecorationLine: 'underline' }} onPress={() => goPlayer(p.wallet)}>{labels[i]}</T>
          <Mono style={{ fontSize: 13, color: C.up }}>{amount(p.profit, cur, { signed: true })}</Mono>
        </View>
      ))}
      <Mono style={{ fontSize: 11.5, color: C.dim, marginTop: 4 }}>pot {amount(v.realUp + v.realDown, cur, { short: true })} · fee {amount(v.fee, cur)} · <Mono style={{ fontSize: 11.5, color: C.ink, textDecorationLine: 'underline' }} onPress={() => goRound(v.slotId, v.round)}>every seat, every call-out</Mono></Mono>
    </Expander>
  )
}

/** The market's fixed button: bet, or where you stand once you're in. */
export function MarketFooter({ market }: { market: number }) {
  const { state, now } = useLive()
  const { cur } = useCur()
  const p = usePlayer()
  const { openBet } = useChrome()
  const r = openRound(state, market, cur, now)
  const me = r && p.address ? r.players.find((x) => x.wallet === p.address) : undefined
  if (me) {
    const left = MAX_CALLS - me.challenges.length
    return <T style={s.inTxt}>Your bet is in. <T style={{ fontSize: 15, color: C.body }}>{left > 0 ? `${left} call-${left === 1 ? 'out' : 'outs'} left.` : 'All 3 call-outs used.'}</T></T>
  }
  return <Btn title={r ? 'Place your bluff' : 'Next round opens in a moment'} label={`Place your bluff on ${MARKETS[market].name}`} disabled={!r} onPress={() => r && openBet(r)} style={{ minHeight: 54, borderRadius: 6 }} textStyle={{ fontSize: 17 }} />
}

export function MarketScreen({ market }: { market: number }) {
  const { state, now } = useLive()
  const { cur } = useCur()
  const p = usePlayer()
  const me = p.address
  const m = MARKETS[market]
  if (!state) return <Dim style={{ padding: 40, fontSize: 15 }}>Pulling up a chair…</Dim>
  const r = openRound(state, market, cur, now)
  const closing = state.rounds.filter((x) => x.market === market && x.currency === cur && x.players.length > 0 && (x.status === 'locked' || x.status === 'settled' || (x.status === 'open' && now >= x.lockTs))).sort((a, b) => a.closeTs - b.closeTs)
  const last = lastPlayedReveal(state.reveals, market, cur)
  const left = r ? r.lockTs - now : 0
  const [up, down] = r ? callCounts(r) : [0, 0]
  const champ = r && m.kind === 'crown' ? championOf(state.markets, r.lockTs) : null
  return (
    <View style={{ paddingHorizontal: 16 }}>
      <View style={s.lead}>
        <View style={{ flex: 1, gap: 4 }}>
          {m.kind === 'over_under' && r && r.facts.line > 0
            ? <><Dim style={{ fontSize: 13 }}>The line</Dim><Mono style={s.bigN}>{lineLabel(r.facts.line)}</Mono></>
            : champ ? <><Dim style={{ fontSize: 13 }}>The #1 pool</Dim><T numberOfLines={1} style={s.champ}>{champ}</T></>
            : <T style={s.champ}>{cardAsk(r, market, state.markets)}</T>}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <Dim style={{ fontSize: 13 }}>{r ? roundName(r.lockTs) : 'Next round'}</Dim>
          <Mono style={[s.bigN, r != null && left < 30 && { color: C.down }]}>{r ? clock(left) : 'soon'}</Mono>
        </View>
      </View>
      <T style={s.question}>{m.question}</T>
      <CgCredit />
      {r && (
        <View style={s.calls}>
          <View style={s.barRow}><T style={[s.callN, { color: C.up }]}>{up} say {shortSides(market)[0]}</T><T style={[s.callN, { color: C.down }]}>{down} say {shortSides(market)[1]}</T></View>
          <CallBar r={r} big />
        </View>
      )}
      {closing.map((x) => <Closing key={x.slotId} r={x} me={me} />)}
      {p.busy.kind !== 'idle' && p.signedIn && aboutTable(p.busy.what) && <Status p={p} />}
      {r && r.players.length > 0 && <View style={{ marginTop: 20 }}><T style={s.h}>At the table</T><Table r={r} state={state} me={me} now={now} player={p} /></View>}
      {last && <View style={{ marginTop: 24 }}><T style={s.h}>Last result</T><Reveal v={last} state={state} /></View>}
      <MarketHistory market={market} cur={cur} state={state} />
    </View>
  )
}

const s = StyleSheet.create({
  lead: { flexDirection: 'row', alignItems: 'flex-start', gap: 16, paddingTop: 6, paddingBottom: 12 },
  bigN: { fontFamily: F.monoBold, fontSize: 32, lineHeight: 38 },
  champ: { fontFamily: F.sansBold, fontSize: 21, lineHeight: 27 },
  question: { fontSize: 14.5, lineHeight: 20, color: C.question, marginBottom: 6 },
  calls: { marginTop: 16, gap: 8 },
  callN: { fontFamily: F.sansBold, fontSize: 16 },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: '#23232e', flexDirection: 'row' },
  barRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  barTxt: { fontSize: 12, color: C.dim },
  h: { fontFamily: F.sansBold, fontSize: 17, marginBottom: 6 },
  hint: { fontSize: 13.5, lineHeight: 19, color: C.dim, marginBottom: 6 },
  row: { paddingVertical: 10, paddingHorizontal: 4, borderTopWidth: 1, borderTopColor: C.line },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 48 },
  name: { fontSize: 15.5, fontFamily: F.sansBold },
  call: { fontSize: 12.5, fontFamily: F.sansBold, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 4, overflow: 'hidden' },
  heard: { fontSize: 12.5, marginTop: 2, marginLeft: 45 },
  picked: { fontSize: 14, fontFamily: F.sansBold, marginLeft: 45, marginTop: 6, marginBottom: 4 },
  acts: { flexDirection: 'row', gap: 10, marginLeft: 45, marginTop: 8 },
  act: { flex: 1, minHeight: 48, borderWidth: 1.5, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  actTxt: { fontSize: 14, fontFamily: F.sansBold, letterSpacing: 0.3 },
  inTxt: { fontFamily: F.sansBold, fontSize: 15, color: C.up, textAlign: 'center', paddingVertical: 14 },
  tag: { fontFamily: F.sansBold, fontSize: 13, color: C.dim },
  runline: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 14, backgroundColor: C.panel, borderRadius: 8, marginTop: 14 },
  reveal: { paddingHorizontal: 14, paddingVertical: 4, backgroundColor: C.panel, borderRadius: 8 },
  revline: { flexDirection: 'row', alignItems: 'baseline', gap: 10, paddingVertical: 12 },
  result: { fontSize: 21, lineHeight: 28, letterSpacing: 0.3 },
  settled: { fontSize: 14, lineHeight: 20, marginBottom: 4 },
  proof: { fontSize: 12, color: C.dim, marginBottom: 10 },
  gap: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  gapV: { fontSize: 14, fontFamily: F.monoBold },
  faces: { flexDirection: 'row', flexWrap: 'wrap', gap: 2 },
  earner: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
})
