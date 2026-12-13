// The leaderboard, a player, a round, and a market's history. Everything comes from the server's /api/stats/*. On the phone
// the list or your own result comes first and the explaining sits under it. Small samples show what's missing, not a number.
import { useEffect, useState, type ReactNode } from 'react'
import { Linking, Pressable, Share, StyleSheet, View } from 'react-native'
import { MARKETS, RESULT, type LiveState, type RevealView } from '../../../app/src/lib/game.ts'
import { MARKET_NAMES } from '../../../app/src/lib/consts.ts'
import { aliasFor } from '../../../app/src/lib/names.ts'
import { clock, short } from '../../../app/src/lib/format.ts'
import { settledText, sideWord, voidText } from '../../../app/src/lib/markets.ts'
import { liveSeats, type HistoryRow } from '../../../app/src/lib/profile.ts'
import { netOf } from '../../../app/src/lib/net.ts'
import { amount, currenciesFor, type Currency } from '../../../app/src/lib/currency.ts'
import type { Baseline, Boards, Edge, MarketStats, PlayerStats, Rate, Rating } from '../../../app/src/lib/stats.ts'
import { boardHeadline, calloutLine, edgeText, needText, pct } from '../../../app/src/lib/statstext.ts'
import { fetchCard, profileShareUrl, roundCard, type ShareCard } from '../../../app/src/lib/sharecard.ts'
import { lockOf, roundName } from '../../../app/src/lib/roundname.ts'
import { C, F, alpha } from '../theme'
import { NET, SERVER } from '../config'
import { Anton, Btn, Dim, Expander, K, Mono, T } from './bits'
import { Mask } from './Mask'
import { CgCredit, ProofLinks, goPlayer, goRound } from './Market'
import { ShareSheet } from './ShareSheet'
import type { Player } from '../player/types'

type Win = '24h' | '7d' | 'all'
const WINDOWS: { id: Win; label: string }[] = [{ id: '24h', label: '24h' }, { id: '7d', label: '7 days' }, { id: 'all', label: 'All time' }]
const nameOf = (w: string, handles: Record<string, string>) => (handles[w] ? `@${handles[w]}` : aliasFor(w))
const signed = (v: number, c: Currency) => (v === 0 ? amount(0, c) : amount(v, c, { signed: true }))

export function useJson<T>(path: string, refreshMs = 60_000) {
  const [state, setState] = useState<{ data: T | null; error: string | null; path: string }>({ data: null, error: null, path })
  useEffect(() => {
    let live = true
    const load = () => fetch(SERVER + path).then(async (r) => {
      const body = await r.json().catch(() => null)
      if (!live) return
      if (!r.ok) setState({ data: null, error: body?.error ?? `Error ${r.status}`, path })
      else setState({ data: body as T, error: null, path })
    }).catch(() => live && setState((s) => ({ ...s, error: s.data ? null : 'Could not reach TWO FACED. Retrying.' })))
    load()
    const id = setInterval(load, refreshMs)
    return () => { live = false; clearInterval(id) }
  }, [path, refreshMs])
  return state.path === path ? state : { data: null, error: null, path }
}

/** A row of choices (web .seg): radio buttons that look like one control. */
export function Seg<X extends string>({ value, options, onPick, label }: { value: X; options: { id: X; label: string }[]; onPick: (x: X) => void; label: string }) {
  return (
    <View style={s.seg} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((o, i) => (
        <Pressable key={o.id} accessibilityRole="radio" accessibilityLabel={`${label}: ${o.label}`} accessibilityState={{ checked: value === o.id }} onPress={() => onPick(o.id)}
          style={[s.segBtn, i > 0 && { borderLeftWidth: 1, borderLeftColor: C.line }, value === o.id && { backgroundColor: C.ink }]}>
          <T style={[s.segTxt, value === o.id && { color: C.dark }]}>{o.label}</T>
        </Pressable>
      ))}
    </View>
  )
}
/** The currencies this network runs (mainnet SOL + SKR), same as the tables' switch. */
export const CUR_OPTIONS: { id: Currency; label: string }[] = currenciesFor(NET).map((c) => ({ id: c, label: c }))

function ShareLink({ url, label = 'Share' }: { url: string; label?: string }) {
  return <Btn title={label} kind="ghost" onPress={() => void Share.share({ message: url })} style={{ alignSelf: 'flex-start' }} />
}

function RangeBar({ edge, label }: { edge: Edge; label: string }) {
  const lim = 0.2
  const x = (v: number) => ((Math.max(-lim, Math.min(lim, v)) + lim) / (2 * lim)) * 100
  const good = edge.lo > 0
  return (
    <View style={s.range} accessibilityLabel={`${label} ${edgeText(edge.value)}, likely between ${edgeText(edge.lo)} and ${edgeText(edge.hi)}`}>
      <View style={[s.zero, { left: '50%' }]} />
      <View style={[s.span, { left: `${x(edge.lo)}%`, width: `${x(edge.hi) - x(edge.lo)}%`, backgroundColor: good ? alpha(C.up, 0.5) : alpha(C.dim, 0.45) }]} />
      <View style={[s.dot, { left: `${x(edge.value)}%`, backgroundColor: good ? C.up : C.ink }]} />
    </View>
  )
}

function Loading({ error }: { error: string | null }) {
  return error ? <Dim style={s.msg}>{error}</Dim> : <View style={{ gap: 8, paddingVertical: 12 }} accessibilityLabel="Loading">{[0, 1, 2].map((i) => <View key={i} style={s.skel} />)}</View>
}

// ---------------------------------------------------------------- leaderboard
type BoardData = Boards & { window: Win; floors: { rounds: number; reads: number; readAt: number }; handles: Record<string, string> }
type Tab = 'readers' | 'pokerFaces' | 'bluffers' | 'bettors'
const TABS: { id: Tab; label: string; blurb: string }[] = [
  { id: 'readers', label: 'Readers', blurb: "Everyone with enough call-outs, scored against the bar. Below zero means worse than always giving the common answer. Ranked by the bottom of each range, so a lucky streak can't top a long record." },
  { id: 'pokerFaces', label: 'Poker faces', blurb: 'People the table keeps reading wrong.' },
  { id: 'bluffers', label: 'Bluffers', blurb: 'Said one side, bet the other, and won anyway.' },
  { id: 'bettors', label: 'Bettors', blurb: 'Money made on the rounds themselves. Call-outs not counted.' },
]

export function BoardScreen({ cur, setCur }: { cur: Currency; setCur: (c: Currency) => void }) {
  const [tab, setTab] = useState<Tab>('readers')
  const [win, setWin] = useState<Win>('all')
  const board = useJson<BoardData>(`/api/stats/leaderboard?window=${win}&currency=${cur}`)
  const markets = useJson<{ markets: MarketStats[] }>(`/api/stats/markets?window=${win}`)
  const b = board.data
  const top = b?.readers[0]
  const t = TABS.find((x) => x.id === tab)!
  return (
    <View style={s.page}>
      <View style={s.tabs} accessibilityRole="tablist">
        {TABS.map((x) => (
          <Pressable key={x.id} accessibilityRole="tab" accessibilityState={{ selected: tab === x.id }} onPress={() => setTab(x.id)} style={[s.tabBtn, tab === x.id && { borderBottomColor: C.up }]}>
            <T style={[s.tabTxt, tab === x.id && { color: C.ink }]}>{x.label}</T>
          </Pressable>
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
        <Seg label="Time window" value={win} options={WINDOWS} onPick={setWin} />
        <Seg label="Money in" value={cur} options={CUR_OPTIONS} onPick={setCur} />
      </View>
      <Dim style={s.blurb}>{tab === 'readers' && b ? `${boardHeadline(top ? { name: nameOf(top.wallet, b.handles), lo: top.readEdge!.lo } : null)} Always saying "${b.baseline.honestShare >= 0.5 ? 'honest' : 'liar'}" is right ${pct(b.baseline.noSkillRead)} of the time. That's the bar.` : t.blurb}</Dim>
      {!b ? <Loading error={board.error} /> : <BoardList tab={tab} b={b} cur={cur} />}
      <View style={{ marginTop: 18, borderTopWidth: 1, borderTopColor: C.line }}>
        <Expander title="The market" summary={markets.data ? marketSummary(markets.data.markets) : undefined} style={s.moreExp}>
          {markets.data ? <MarketTable markets={markets.data.markets} /> : <Loading error={markets.error} />}
        </Expander>
        <Expander title="How these numbers work" style={s.moreExp}><HowItWorks baseline={b?.baseline} floors={b?.floors} /></Expander>
        <Expander title="Download the data" summary="CSV or JSON, every round" style={s.moreExp}>
          <T style={s.p}>Every revealed round, every bet and every call-out. Free to use. New rounds land as they settle.</T>
          {(['rounds', 'bets', 'challenges'] as const).map((f) => (
            <View key={f} style={{ flexDirection: 'row', gap: 14, paddingVertical: 8, alignItems: 'center' }}>
              <T style={{ flex: 1 }}>{f === 'challenges' ? 'Call-outs' : f[0].toUpperCase() + f.slice(1)}</T>
              <T style={s.link} onPress={() => void Linking.openURL(`${SERVER}/api/export/${f}.csv`)}>CSV</T>
              <T style={s.link} onPress={() => void Linking.openURL(`${SERVER}/api/export/${f}.json`)}>JSON</T>
            </View>
          ))}
        </Expander>
      </View>
    </View>
  )
}

function BoardList({ tab, b, cur }: { tab: Tab; b: BoardData; cur: Currency }) {
  const rows = b[tab] as (PlayerStats & { rating?: number })[]
  if (!rows.length) {
    const empty: Record<Tab, string> = {
      readers: `Nobody has ${b.floors.reads} call-outs in this window yet. Give it a few rounds.`,
      pokerFaces: `Nobody has been called out ${b.floors.readAt} times in this window yet.`,
      bluffers: `Nobody with ${b.floors.rounds} rounds has bluffed in this window yet.`,
      bettors: `No ${cur} rounds in this window yet.`,
    }
    return <Dim style={s.msg}>{empty[tab]}</Dim>
  }
  return (
    <View>
      {rows.map((p, i) => (
        <Pressable key={p.wallet} accessibilityRole="link" accessibilityLabel={`${i + 1}. ${nameOf(p.wallet, b.handles)}`} onPress={() => goPlayer(p.wallet)} style={s.lrow}>
          <Mono style={s.rank}>{i + 1}</Mono>
          <Mask wallet={p.wallet} size={30} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <T numberOfLines={1} style={s.who}>{nameOf(p.wallet, b.handles)}</T>
            {tab === 'readers' && <Mono style={s.fact}>{p.reads!.k}/{p.reads!.n} right · rating {p.rating}</Mono>}
            {tab === 'pokerFaces' && <Mono style={s.fact}>fooled {p.fooled!.k} of {p.fooled!.n} · rating {p.rating}</Mono>}
            {tab === 'bluffers' && <Mono style={[s.fact, { color: p.pnl.face >= 0 ? C.up : C.down }]}>bluffed {p.bluffs} of {p.rounds} · {signed(p.pnl.face, cur)} from call-outs</Mono>}
            {tab === 'bettors' && <Mono style={s.fact}>{p.rounds} {p.rounds === 1 ? 'round' : 'rounds'} · staked {amount(p.volume, cur, { short: true })}</Mono>}
            {tab === 'readers' && <RangeBar edge={p.readEdge!} label="Read edge" />}
            {tab === 'pokerFaces' && <RangeBar edge={p.faceEdge!} label="Poker face edge" />}
          </View>
          {tab === 'readers' && <Mono style={[s.big, p.readEdge!.lo > 0 && { color: C.up }]}>{edgeText(p.readEdge!.value)}</Mono>}
          {tab === 'pokerFaces' && <Mono style={[s.big, p.faceEdge!.lo > 0 && { color: C.up }]}>{edgeText(p.faceEdge!.value)}</Mono>}
          {tab === 'bluffers' && <Mono style={s.big}>{p.bluffsWon} <Mono style={{ fontSize: 12, color: C.dim }}>won</Mono></Mono>}
          {tab === 'bettors' && <Mono style={[s.big, { color: p.pnl.betting >= 0 ? C.up : C.down }]}>{signed(p.pnl.betting, cur)}</Mono>}
        </Pressable>
      ))}
    </View>
  )
}

function marketSummary(ms: MarketStats[]) {
  const sum = (f: (m: MarketStats) => Rate) => ms.reduce((a, m) => ({ k: a.k + f(m).k, n: a.n + f(m).n }), { k: 0, n: 0 })
  const c = sum((m) => m.callSideRight), mo = sum((m) => m.moneySideRight)
  if (!c.n) return 'No settled rounds yet'
  return `Calls picked the winner ${pct(c.k / c.n)}, the money ${pct(mo.k / mo.n)}`
}

function MarketTable({ markets }: { markets: MarketStats[] }) {
  return (
    <View>
      <T style={s.p}>The bar shows what people say. The real money is what they did. Here's how often each one backed the winner, and how far apart they were.</T>
      {markets.map((m) => (
        <View key={m.market} style={s.mcard}>
          <T style={{ fontFamily: F.sansBold, marginBottom: 6 }}>{MARKET_NAMES[m.market]}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
            <View><K>Honest calls</K><Mono>{m.honest.p === null ? '–' : pct(m.honest.p)}</Mono></View>
            <View><K>Gap</K><Mono>{Math.round(m.bluffGap * 100)} pts</Mono></View>
            <View><K>Calls right</K><Mono>{m.callSideRight.k}/{m.callSideRight.n}</Mono></View>
            <View><K>Money right</K><Mono>{m.moneySideRight.k}/{m.moneySideRight.n}</Mono></View>
          </View>
          <K style={{ marginTop: 8 }}>Honesty by hour (UTC)</K>
          <View style={s.hours} accessibilityLabel="Share of honest calls for each hour of the day, UTC">
            {m.byHour.map((x) => <View key={x.hour} style={{ flex: 1, height: x.n ? `${Math.max(8, (x.k / x.n) * 100)}%` : 3, opacity: x.n ? 1 : 0.25, backgroundColor: C.honest }} />)}
          </View>
        </View>
      ))}
    </View>
  )
}

function HowItWorks({ baseline, floors }: { baseline?: Baseline; floors?: { reads: number; rounds: number } }) {
  const bar = baseline ? pct(baseline.noSkillRead) : 'about 60%'
  const P = ({ b, children }: { b: string; children: ReactNode }) => <T style={s.p}><T style={{ fontFamily: F.sansBold }}>{b}</T> {children}</T>
  return (
    <View>
      <P b="Read edge.">How often your call-outs were right, minus the bar. The bar is what you'd score with zero skill, just giving the most common answer every time. Right now that's {bar}. A weather forecaster who says "sunny" every day in Malta is right a lot. That doesn't make them good.</P>
      <P b="The range.">Ten lucky calls look like genius. So every number comes with a range where your real skill probably sits, and the board ranks by the bottom of it. Under {floors?.reads ?? 10} call-outs you don't get a number at all, just a count.</P>
      <P b="Poker face.">The other side of it. How often the people who called you out got it wrong, against how often readers miss in general.</P>
      <P b="Ratings.">Every call-out is a duel between the reader and the person they called. Win and you take points off them. Everyone starts at 1200, like chess.</P>
      <P b="Money.">Split three ways: what the round itself paid you, what your call-outs won or lost, and what other people's call-outs on you won or lost.</P>
      {NET === 'devnet' && <Dim style={s.p}>On devnet most seats are test bots that guess at random, so nobody should beat the bar yet. If one did, the maths would be wrong.</Dim>}
    </View>
  )
}

// ---------------------------------------------------------------- player
interface PlayerData {
  wallet: string; handle: string | null; floors: { rounds: number; reads: number; readAt: number }; baseline: Baseline
  stats: PlayerStats | null; rating: Rating | null; currency: Currency
  recent: (HistoryRow & { face: 'honest' | 'bluff' })[]
}
const side = (sd: number, market: number) => sideWord(market, sd)
const OUTCOME_WORD = { won: 'WON', lost: 'LOST', refunded: 'REFUNDED' } as const

export function PlayerScreen({ wallet, state, now, player, cur, setCur }: { wallet: string; state: LiveState | null; now: number; player: Player; cur: Currency; setCur: (c: Currency) => void }) {
  const [win, setWin] = useState<Win>('all')
  const { data, error } = useJson<PlayerData>(`/api/stats/player/${wallet}?window=${win}&currency=${cur}`, 20_000)
  const [sharing, setSharing] = useState<ShareCard | null>(null)
  const isMe = player.address === wallet
  const name = data?.handle ? `@${data.handle}` : aliasFor(wallet)
  return (
    <View style={s.page}>
      <View style={s.person}>
        <Mask wallet={wallet} size={52} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T numberOfLines={1} style={{ fontFamily: F.sansBold, fontSize: 19 }}>{name}</T>
          <Mono style={{ color: C.dim, fontSize: 12 }}>{short(wallet)}</Mono>
        </View>
        {isMe && data?.stats
          ? <Btn title="Share card" kind="ghost" onPress={() => void fetchCard(`${SERVER}/card/p/${wallet}.json`).then((c) => c && setSharing(c))} />
          : <ShareLink url={profileShareUrl(wallet)} />}
      </View>
      {state && <InPlay wallet={wallet} state={state} now={now} player={player} isMe={isMe} />}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginVertical: 12 }}>
        <Seg label="Time window" value={win} options={[{ id: '24h', label: 'Last 24h' }, { id: 'all', label: 'All time' }]} onPick={setWin} />
        <Seg label="Money in" value={cur} options={CUR_OPTIONS} onPick={setCur} />
      </View>
      {!data ? <Loading error={error} /> : !data.stats ? <Dim style={s.msg}>{win === '24h' ? 'No finished rounds in the last 24 hours.' : 'No finished rounds yet.'}</Dim> : <PlayerBody d={data} win={win} handles={state?.handles ?? {}} names={state?.markets?.names ?? {}} />}
      {sharing && <ShareSheet card={sharing} onClose={() => setSharing(null)} />}
    </View>
  )
}

function InPlay({ wallet, state, now, player, isMe }: { wallet: string; state: LiveState; now: number; player: Player; isMe: boolean }) {
  const seats = liveSeats(state.rounds, wallet, now)
  const [mine, setMine] = useState<Record<number, { realSide: number; amount: number }>>({})
  const want = isMe && player.signedIn ? seats.map((x) => `${x.slotId}:${x.round}`).join(',') : ''
  useEffect(() => {
    if (!want) return
    let live = true
    player.readMyBets(seats.map((x) => ({ slotId: x.slotId, round: x.round, currency: x.currency }))).then((b) => { if (live) setMine(b) }).catch(() => {})
    return () => { live = false }
  }, [want]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!seats.length) return null
  return (
    <View style={{ marginBottom: 6 }}>
      <T style={s.h3}>In play now · {seats.length}</T>
      {seats.map((x) => {
        const bet = mine[x.slotId]
        return (
          <View key={x.slotId} style={s.ip}>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'baseline' }}>
              <Mono style={[s.tag, x.status === 'betting' && { color: C.up }]}>{x.status === 'betting' ? 'BETTING' : x.status === 'running' ? 'CLOSED' : 'PAYING'}</Mono>
              <Mono style={{ fontSize: 13, flex: 1 }}>{MARKET_NAMES[x.market]} {roundName(x.lockTs)} <Mono style={{ color: C.dim, fontSize: 13 }}>{x.currency}</Mono></Mono>
              <Mono style={{ fontFamily: F.monoBold }}>{x.endsAt ? clock(x.endsAt - now) : ''}</Mono>
            </View>
            <T style={{ fontSize: 13, marginTop: 4 }}>said <T style={{ fontFamily: F.sansBold, fontSize: 13 }}>{side(x.call, x.market)}</T>{bet && <> · really <T style={{ fontFamily: F.sansBold, fontSize: 13, color: bet.realSide === 1 ? C.up : C.down }}>{side(bet.realSide, x.market)} {amount(bet.amount, x.currency)}</T> <Dim style={{ fontSize: 11.5 }}>(only you see this)</Dim></>}</T>
            {(x.made.length > 0 || x.liarCalls > 0 || x.honestCalls > 0) && (
              <Dim style={{ fontSize: 11.5, marginTop: 4 }}>
                {x.made.length > 0 && <>You called {x.made.map((m, i) => `${i > 0 ? ', ' : ''}${nameOf(m.wallet, state.handles)} ${m.saysLie ? 'a liar' : 'honest'}`).join('')}. </>}
                {(x.liarCalls > 0 || x.honestCalls > 0) && <>On {isMe ? 'you' : 'them'}: {x.liarCalls > 0 ? `LIAR ×${x.liarCalls} ` : ''}{x.honestCalls > 0 ? `HONEST ×${x.honestCalls}` : ''}</>}
              </Dim>
            )}
          </View>
        )
      })}
      {isMe && !player.signedIn && <Dim style={{ fontSize: 11.5 }}>Sign in to see your hidden side and amount here.</Dim>}
    </View>
  )
}

function Tile({ label, children }: { label: string; children: ReactNode }) {
  return <View style={s.tile}><K>{label}</K>{children}</View>
}

function PlayerBody({ d, win, handles, names }: { d: PlayerData; win: Win; handles: Record<string, string>; names: Record<string, string> }) {
  const st = d.stats!
  const [shown, setShown] = useState(10)
  const won = d.recent.filter((r) => r.outcome === 'won').length, lost = d.recent.filter((r) => r.outcome === 'lost').length
  return (
    <>
      <View style={s.tiles}>
        <Tile label="Read edge">
          {st.readEdge ? <>
            <Mono style={[s.tBig, st.readEdge.lo > 0 && { color: C.up }]}>{edgeText(st.readEdge.value)}</Mono>
            <RangeBar edge={st.readEdge} label="Read edge" />
            <Dim style={s.tNote}>Right {st.reads!.k} of {st.reads!.n}. The bar is {pct(d.baseline.noSkillRead)}.</Dim>
          </> : <Dim style={s.tNote}>{needText(st.reads?.n ?? 0, d.floors.reads, 'call-out')}</Dim>}
        </Tile>
        <Tile label="Poker face">
          {st.faceEdge ? <>
            <Mono style={[s.tBig, st.faceEdge.lo > 0 && { color: C.up }]}>{edgeText(st.faceEdge.value)}</Mono>
            <RangeBar edge={st.faceEdge} label="Poker face edge" />
            <Dim style={s.tNote}>Fooled {st.fooled!.k} of {st.fooled!.n} readers. Readers miss {pct(1 - d.baseline.readerAccuracy)} of the time.</Dim>
          </> : <Dim style={s.tNote}>{needText(st.fooled?.n ?? 0, d.floors.readAt, 'call-out', 'on them')}</Dim>}
        </Tile>
        <Tile label="Honesty">
          <Mono style={s.tBig}>{st.honest.k}<Mono style={[s.tBig, { color: C.dim }]}>/{st.rounds}</Mono></Mono>
          <Dim style={s.tNote}>Honest {st.honest.k} of {st.rounds} rounds. Bluffed {st.bluffs}, won {st.bluffsWon} of those.</Dim>
        </Tile>
        <Tile label={`Money in ${d.currency}`}>
          <Mono style={[s.tBig, { color: st.pnl.total >= 0 ? C.up : C.down }]}>{signed(st.pnl.total, d.currency)}</Mono>
          {([['Betting', st.pnl.betting], ['Reading', st.pnl.read], ['Being read', st.pnl.face]] as const).map(([k, v]) => (
            <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Dim style={{ fontSize: 12 }}>{k}</Dim><Mono style={{ fontSize: 12 }}>{signed(v, d.currency)}</Mono></View>
          ))}
        </Tile>
      </View>
      {win === '24h' && <Dim style={s.p}>Numbers above cover the last 24 hours. Ratings and history are all-time.</Dim>}
      {d.rating && <Mono style={{ fontSize: 12.5, marginBottom: 10 }}>Reader rating <Mono style={{ fontFamily: F.monoBold }}>{Math.round(d.rating.reader)}</Mono> <Mono style={{ color: C.dim }}>({d.rating.readerN})</Mono> · Poker face rating <Mono style={{ fontFamily: F.monoBold }}>{Math.round(d.rating.face)}</Mono> <Mono style={{ color: C.dim }}>({d.rating.faceN})</Mono></Mono>}
      <T style={s.h3}>History · {d.recent.length} {d.recent.length === 1 ? 'round' : 'rounds'} · won {won} · lost {lost}</T>
      {d.recent.slice(0, shown).map((r) => <HistoryItem key={r.key} r={r} handles={handles} names={names} />)}
      {d.recent.length > shown && <Btn title={`Show ${Math.min(20, d.recent.length - shown)} more`} kind="ghost" onPress={() => setShown(shown + 20)} style={{ alignSelf: 'flex-start', marginTop: 10 }} />}
    </>
  )
}

function HistoryItem({ r, handles, names }: { r: PlayerData['recent'][number]; handles: Record<string, string>; names: Record<string, string> }) {
  const col = r.outcome === 'won' ? C.up : r.outcome === 'lost' ? C.down : C.dim
  return (
    <Expander style={s.hi} label={`${OUTCOME_WORD[r.outcome]} ${MARKET_NAMES[r.market]}`}
      title={<View style={{ gap: 2 }}>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'baseline' }}>
          <Mono style={{ color: col, fontFamily: F.monoBold, fontSize: 12 }}>{OUTCOME_WORD[r.outcome]}</Mono>
          <Mono style={{ color: C.dim, fontSize: 12 }}>{MARKET_NAMES[r.market]} {roundName(lockOf(r.market, r.settledAt))}</Mono>
        </View>
        <T style={{ fontSize: 13 }}>said <T style={{ fontFamily: F.sansBold, fontSize: 13 }}>{side(r.call, r.market)}</T>, bet <T style={{ fontFamily: F.sansBold, fontSize: 13 }}>{side(r.realSide, r.market)}</T>{r.face === 'bluff' ? '  BLUFF' : ''}</T>
      </View>}
      summary={<Mono style={{ fontSize: 13, color: r.profit > 0 ? C.up : r.profit < 0 ? C.down : C.dim }}>{r.profit === 0 ? 'even' : signed(r.profit, r.currency)}</Mono>}>
      <Mono style={{ color: C.dim, fontSize: 12, marginBottom: 6 }}>{amount(r.amount, r.currency)} → {amount(r.payout, r.currency)}</Mono>
      <T style={s.p}>{r.outcome === 'refunded' ? 'Called off. Everyone got their stake back.' : `${sideWord(r.market, r.result)} won. ${settledText(r.market, r.facts, names)}`}</T>
      <ProofLinks market={r.market} facts={r.facts} />
      {r.made.map((c, i) => <T key={`m${i}`} style={[s.p, { color: c.right ? C.up : C.down }]}>{calloutLine('You', nameOf(c.wallet, handles), c.saysLie, c.right, c.moved, r.currency).replace('You called', 'Called')}</T>)}
      {r.received.map((c, i) => <T key={`r${i}`} style={[s.p, { color: c.right ? C.down : C.up }]}>{nameOf(c.wallet, handles)} called this {c.saysLie ? 'a lie' : 'honest'}. {c.right ? `They were right${c.moved > 0 ? `: took ${amount(c.moved, r.currency)}` : ''}.` : `They were wrong${c.moved > 0 ? `: paid ${amount(c.moved, r.currency)}` : ''}.`}</T>)}
      <T style={s.link} onPress={() => goRound(r.slotId, r.round)}>See the whole round</T>
    </Expander>
  )
}

// ---------------------------------------------------------------- round
export function RoundScreen({ slot, round, me, pools }: { slot: number; round: number; me: string | null; pools: Record<string, string> }) {
  // a notification can open this a moment before the result is in, so it keeps asking until it is
  const [done, setDone] = useState(false)
  const { data, error } = useJson<{ reveal: RevealView; bluffGap: number; handles: Record<string, string> }>(`/api/stats/round/${slot}/${round}`, done ? 600_000 : 5_000)
  useEffect(() => { if (data) setDone(true) }, [data])
  return (
    <View style={s.page}>
      {data ? <RoundBody v={data.reveal} gap={data.bluffGap} handles={data.handles} pools={pools} me={me} />
        : error ? <View style={{ paddingVertical: 24, gap: 6 }}><T style={{ fontFamily: F.sansBold, fontSize: 18 }}>Result coming</T><Dim style={{ fontSize: 14.5, lineHeight: 21 }}>CoinGecko's number isn't in yet. It shows up here by itself.</Dim></View>
        : <Loading error={null} />}
    </View>
  )
}

/** What this round did to you, in one line. */
function Mine({ v, me }: { v: RevealView; me: string | null }) {
  const p = me ? v.players.find((x) => x.wallet === me) : undefined
  if (!p) return null
  const cur: Currency = v.currency ?? 'USDC'
  const net = netOf(p.payout, p.amount, cur)
  const isVoid = v.result !== RESULT.UP && v.result !== RESULT.DOWN
  return (
    <View style={[s.mineBox, { borderLeftColor: isVoid || net === 0 ? C.dim : net > 0 ? C.up : C.down }]}>
      <T style={{ fontFamily: F.sansBold, fontSize: 18 }}>{isVoid ? 'You got your bet back' : net > 0 ? `You won ${amount(net, cur)}` : net < 0 ? `You lost ${amount(-net, cur)}` : 'You broke even'}</T>
      <T style={{ fontSize: 14, color: C.body }}>You said {side(p.call, v.market)} and bet {amount(p.amount, cur)} on {side(p.realSide, v.market)}.</T>
    </View>
  )
}

function SplitBar({ label, up, down, cur, sides }: { label: string; up: number; down: number; cur: Currency; sides: readonly [string, string] }) {
  const total = up + down || 1
  return (
    <View style={{ marginBottom: 10 }}>
      <K style={{ marginBottom: 4 }}>{label}</K>
      <View style={s.split} accessibilityLabel={`${label}: ${sides[0]} ${amount(up, cur, { short: true })}, ${sides[1]} ${amount(down, cur, { short: true })}`}>
        <View style={{ width: `${(up / total) * 100}%`, backgroundColor: C.up, justifyContent: 'center', paddingLeft: 6 }}>{up / total >= 0.12 && <Mono style={s.splitTxt}>{sides[0]} {pct(up / total)}</Mono>}</View>
        <View style={{ width: `${(down / total) * 100}%`, backgroundColor: C.down, justifyContent: 'center', alignItems: 'flex-end', paddingRight: 6 }}>{down / total >= 0.12 && <Mono style={s.splitTxt}>{sides[1]} {pct(down / total)}</Mono>}</View>
      </View>
    </View>
  )
}

function RoundBody({ v, gap, handles, me, pools }: { v: RevealView; gap: number; handles: Record<string, string>; me: string | null; pools: Record<string, string> }) {
  const m = MARKETS[v.market]
  const cur: Currency = v.currency ?? 'USDC'
  const names = v.players.map((p) => nameOf(p.wallet, handles))
  const bluffs = v.players.filter((p) => p.call !== p.realSide).length
  const callouts = v.players.flatMap((p, i) => p.challenges.map((c, j) => ({ i, c, right: p.challengeRight[j], moved: p.challengeMoved[j] ?? 0 })))
  const when = new Date(v.settledAt * 1000)
  const card = me ? roundCard(v, me, handles) : null
  const [sharing, setSharing] = useState<ShareCard | null>(null)
  return (
    <>
      <View style={{ gap: 6, marginBottom: 14 }}>
        <Dim style={{ fontSize: 13.5 }}>{m.name}, {roundName(lockOf(v.market, v.settledAt))}, {cur}, {when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</Dim>
        <Anton style={{ fontSize: 30, lineHeight: 38, color: v.result === RESULT.UP ? C.up : v.result === RESULT.DOWN ? C.down : C.dim }}>{v.result === RESULT.UP || v.result === RESULT.DOWN ? `${side(v.result, v.market)} won` : 'Refunded'}</Anton>
        <T style={{ fontSize: 14.5, lineHeight: 20, color: C.body }}>{v.result === RESULT.UP || v.result === RESULT.DOWN ? settledText(v.market, v.facts, pools) : voidText(v.facts, v.players.length)}</T>
        <CgCredit />
      </View>
      <Mine v={v} me={me} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 18 }}>
        {card && <Btn title="Share your card" onPress={() => setSharing(card)} />}
        <ShareLink url={`https://app.twofaced.fun/r/${v.slotId}/${v.round}`} label="Share the round" />
      </View>
      <SplitBar label="What the table said" up={v.visibleUp} down={v.visibleDown} cur={cur} sides={m.sides} />
      <SplitBar label="Where the money really was" up={v.realUp} down={v.realDown} cur={cur} sides={m.sides} />
      <Dim style={{ fontSize: 13.5, lineHeight: 19, marginBottom: 6 }}>{bluffs} of {v.players.length} were lying. The talk and the money were {Math.round(gap * 100)} points apart. Pot {amount(v.realUp + v.realDown, cur, { short: true })}.</Dim>
      <ProofLinks market={v.market} facts={v.facts} />
      {callouts.length > 0 && (
        <Expander title={`Call-outs (${callouts.length})`} summary={`${callouts.filter((x) => x.right).length} right`} style={s.moreExp}>
          {callouts.map(({ i, c, right, moved }, k) => <T key={k} style={[s.p, { color: right ? C.up : C.dim }]}>{calloutLine(names[i], names[c.target] ?? '?', c.saysLie, right, moved, cur)}</T>)}
        </Expander>
      )}
      <T style={s.h3}>Every seat</T>
      {v.players.map((p, i) => {
        const bluff = p.call !== p.realSide
        return (
          <View key={p.wallet} style={[s.seat, bluff && { backgroundColor: alpha(C.lie, 0.06) }]}>
            <Mask wallet={p.wallet} size={22} exposed={bluff} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T numberOfLines={1} style={{ fontFamily: F.sansSemi, textDecorationLine: 'underline' }} onPress={() => goPlayer(p.wallet)}>{names[i]}{bluff ? '  BLUFF' : ''}</T>
              <Mono style={{ fontSize: 12 }}>said <Mono style={{ fontSize: 12, color: p.call === 1 ? C.up : C.down }}>{side(p.call, v.market)}</Mono> · bet <Mono style={{ fontSize: 12, color: p.realSide === 1 ? C.up : C.down }}>{side(p.realSide, v.market)}</Mono></Mono>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Mono style={{ fontSize: 12 }}>{amount(p.amount, cur)}</Mono>
              <Mono style={{ fontSize: 12, color: p.profit > 0 ? C.up : C.dim }}>→ {amount(p.payout, cur)}</Mono>
            </View>
          </View>
        )
      })}
      <Dim style={[s.p, { marginTop: 12 }]}>Calls are public the moment they're made. Real bets stay sealed until the reveal.</Dim>
      {sharing && <ShareSheet card={sharing} onClose={() => setSharing(null)} />}
    </>
  )
}

// ---------------------------------------------------------------- one market's history
interface HRow { slotId: number; round: number; market: number; settledAt: number; lockTs: number; result: number; voidReason: number; players: number; lying: number; visibleUp: number; visibleDown: number; realUp: number; realDown: number }
const PAGE = 24
const pctOf = (a: number, b: number) => Math.round(a + b > 0 ? (a / (a + b)) * 100 : 50)
const dayOf = (ts: number) => new Date(ts * 1000).toDateString()
function dayLabel(ts: number): string {
  const d = dayOf(ts)
  if (d === new Date().toDateString()) return 'Today'
  if (d === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday'
  return new Date(ts * 1000).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

export function MarketHistory({ market, cur, state }: { market: number; cur: Currency; state: LiveState }) {
  const m = MARKETS[market]
  const [rows, setRows] = useState<HRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const newest = state.reveals.find((v) => v.market === market)?.settledAt ?? 0
  useEffect(() => {
    let live = true
    fetch(`${SERVER}/api/stats/history/${market}?currency=${cur}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((b) => { if (live) { setRows(b.rounds); setFailed(false) } })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [market, cur, newest])
  return (
    <View style={{ paddingTop: 26, paddingBottom: 8 }} accessibilityLabel={`${m.name} history`}>
      <View style={s.hHead}>
        <T style={{ fontFamily: F.sansBold, fontSize: 17 }}>History</T>
        {rows && <Mono style={{ color: C.dim, fontSize: 12 }}>{rows.length} rounds · {rows.filter((r) => r.players === 0).length} with no bets</Mono>}
      </View>
      {failed && !rows && <Dim style={s.msg}>Couldn't load the history. It retries when the next round comes in.</Dim>}
      {!rows && !failed && <Dim style={s.msg}>Loading the rounds…</Dim>}
      {rows && rows.length === 0 && <Dim style={s.msg}>No rounds yet.</Dim>}
      {rows?.slice(0, shown).map((r, i) => {
        const newDay = i === 0 || dayOf(rows[i - 1].lockTs) !== dayOf(r.lockTs)
        const played = r.players > 0
        const isVoid = r.result !== RESULT.UP && r.result !== RESULT.DOWN
        const outcome = !played ? 'no bets' : isVoid ? 'refunded' : `${sideWord(market, r.result)} won`
        return (
          <View key={`${r.slotId}:${r.round}`}>
            {newDay && <Mono style={s.hDay}>{dayLabel(r.lockTs).toUpperCase()}</Mono>}
            <Pressable accessibilityRole={played ? 'link' : undefined} disabled={!played} onPress={() => goRound(r.slotId, r.round)} style={s.hRow}>
              <Mono style={{ width: 48, fontSize: 14 }}>{roundName(r.lockTs).replace(' round', '')}</Mono>
              <T style={{ flex: 1, fontFamily: !played || isVoid ? F.sansSemi : F.sansBold, color: !played || isVoid ? C.dim : r.result === RESULT.UP ? C.up : C.down }}>{outcome}</T>
              <Mono style={{ fontSize: 12.5, color: '#b9b7c4' }}>{played ? `${r.players} ${r.players === 1 ? 'player' : 'players'}` : ''}</Mono>
            </Pressable>
            {played && !isVoid && <Mono style={s.hSub}>{m.sides[0]}: table {pctOf(r.visibleUp, r.visibleDown)}% · money {pctOf(r.realUp, r.realDown)}% · {r.lying} lied</Mono>}
          </View>
        )
      })}
      {rows && rows.length > shown && <Btn title={`Show ${Math.min(PAGE, rows.length - shown)} more`} kind="ghost" onPress={() => setShown(shown + PAGE)} style={{ alignSelf: 'flex-start', marginTop: 12 }} />}
    </View>
  )
}

const s = StyleSheet.create({
  page: { paddingHorizontal: 16, paddingTop: 6 },
  person: { flexDirection: 'row', gap: 12, alignItems: 'center', marginBottom: 14 },
  mineBox: { backgroundColor: C.panel, borderLeftWidth: 4, borderRadius: 8, paddingVertical: 13, paddingHorizontal: 14, gap: 4, marginBottom: 12 },
  seg: { flexDirection: 'row', borderWidth: 1, borderColor: C.line, borderRadius: 6, overflow: 'hidden', alignSelf: 'flex-start' },
  segBtn: { minHeight: 44, minWidth: 56, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  segTxt: { fontFamily: F.sansBold, color: C.dim, fontSize: 13.5 },
  tabs: { flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: C.line },
  tabBtn: { minHeight: 48, paddingHorizontal: 4, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabTxt: { fontFamily: F.sansBold, color: C.dim, fontSize: 14 },
  blurb: { fontSize: 13, lineHeight: 18, marginVertical: 10 },
  msg: { paddingVertical: 16, fontSize: 14 },
  skel: { height: 44, backgroundColor: C.panel, borderRadius: 3 },
  lrow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  rank: { width: 22, color: C.gold, fontSize: 13 },
  who: { fontFamily: F.sansBold, fontSize: 15 },
  fact: { fontSize: 11.5, color: C.dim, marginTop: 2 },
  big: { fontSize: 20, fontFamily: F.monoBold },
  range: { height: 8, marginTop: 6, backgroundColor: '#15151c', borderRadius: 4, overflow: 'hidden' },
  zero: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: C.dim },
  span: { position: 'absolute', top: 2, height: 4, borderRadius: 2 },
  dot: { position: 'absolute', top: 1, width: 6, height: 6, borderRadius: 3, marginLeft: -3 },
  moreExp: { borderBottomWidth: 1, borderBottomColor: C.line },
  p: { fontSize: 13.5, lineHeight: 19, marginBottom: 8, color: '#c9c7d2' },
  link: { color: C.gold, fontFamily: F.sansBold, textDecorationLine: 'underline', paddingVertical: 6 },
  mcard: { backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, borderRadius: 3, padding: 12, marginBottom: 8 },
  hours: { flexDirection: 'row', alignItems: 'flex-end', gap: 1, height: 28, marginTop: 4 },
  h3: { fontFamily: F.sansBold, fontSize: 15, marginTop: 14, marginBottom: 8 },
  tag: { fontFamily: F.monoBold, fontSize: 10.5, letterSpacing: 1.5, color: C.dim },
  ip: { backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, borderRadius: 3, padding: 10, marginBottom: 6 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  tile: { width: '48.5%', backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, borderRadius: 3, padding: 12, gap: 4 },
  tBig: { fontSize: 26, fontFamily: F.monoBold },
  tNote: { fontSize: 12, lineHeight: 16 },
  hi: { borderTopWidth: 1, borderTopColor: C.line },
  split: { height: 28, flexDirection: 'row', borderRadius: 2, overflow: 'hidden', backgroundColor: '#1a1a22' },
  splitTxt: { fontSize: 11.5, fontFamily: F.monoBold, color: '#08080b' },
  seat: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 4, borderTopWidth: 1, borderTopColor: C.line },
  hHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, borderBottomWidth: 1, borderBottomColor: C.line, paddingBottom: 8 },
  hDay: { marginTop: 14, marginBottom: 4, fontSize: 11, letterSpacing: 1.4, color: C.dim, fontFamily: F.monoBold },
  hRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, paddingVertical: 10, paddingHorizontal: 4, borderTopWidth: 1, borderTopColor: C.line, minHeight: 44 },
  hSub: { fontSize: 11.5, color: '#b9b7c4', paddingLeft: 62, marginTop: -6, paddingBottom: 6 },
})

export type { Win }
