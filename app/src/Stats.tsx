// The stats pages: the leaderboard (/board), a player (/p/<wallet>) and a round (/r/<slot>/<round>).
// Everything comes from /api/stats/*. Small samples show what's missing instead of a number.
import { useEffect, useState, type ReactNode } from 'react'
import './stats.css'
import { MARKETS, type RevealView } from './lib/game'
import { MARKET_NAMES } from './lib/consts'
import { aliasFor } from './lib/names'
import { short } from './lib/format'
import { settledText, sideWord, voidText } from './lib/markets'
import { ProofLinks } from './Market'
import { CURRENCIES, amount, type Currency } from './lib/currency'
import { useCurrency } from './lib/useCurrency'
import type { Baseline, Boards, Edge, MarketStats, PlayerStats, Rate, Rating } from './lib/stats'
import { boardHeadline, calloutLine, edgeText, needText, pct, roundHeadline } from './lib/statstext'
import { Mask } from './Mask'
import { Link } from './Link'

type Win = '24h' | '7d' | 'all'
const WINDOWS: { id: Win; label: string }[] = [{ id: '24h', label: '24h' }, { id: '7d', label: '7 days' }, { id: 'all', label: 'All time' }]
const nameOf = (w: string, handles: Record<string, string>) => (handles[w] ? `@${handles[w]}` : aliasFor(w))
const signed = (v: number, c: Currency) => (v === 0 ? amount(0, c) : amount(v, c, { signed: true }))

/** Money on these pages is one currency at a time; reading skill counts every round. */
function CurrencySeg({ cur, onPick }: { cur: Currency; onPick: (c: Currency) => void }) {
  return (
    <div className="seg cur-seg" role="radiogroup" aria-label="Money in">
      {CURRENCIES.map((c) => <button key={c} role="radio" aria-checked={cur === c} className={cur === c ? 'on' : ''} onClick={() => onPick(c)}>{c}</button>)}
    </div>
  )
}

function useJson<T>(url: string, refreshMs = 60_000) {
  const [state, setState] = useState<{ data: T | null; error: string | null; url: string }>({ data: null, error: null, url })
  useEffect(() => {
    let live = true
    const load = () => fetch(url).then(async (r) => {
      const body = await r.json().catch(() => null)
      if (!live) return
      if (!r.ok) setState({ data: null, error: body?.error ?? `Error ${r.status}`, url })
      else setState({ data: body as T, error: null, url })
    }).catch(() => live && setState((s) => ({ ...s, error: s.data ? null : 'Could not reach the server. Retrying.' })))
    load()
    const id = setInterval(load, refreshMs)
    return () => { live = false; clearInterval(id) }
  }, [url, refreshMs])
  return state.url === url ? state : { data: null, error: null, url }
}

function Share({ label = 'Copy link' }: { label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button className="sp-share" onClick={async () => {
      const url = window.location.href
      try {
        if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ url })
        else await navigator.clipboard.writeText(url)
        setDone(true); setTimeout(() => setDone(false), 1800)
      } catch { /* closed the share sheet */ }
    }}>{done ? 'Link copied' : label}</button>
  )
}

/** Where someone's real skill probably sits: the range against the bar (0). */
function RangeBar({ edge, label }: { edge: Edge; label: string }) {
  const lim = 0.5
  const x = (v: number) => `${((Math.max(-lim, Math.min(lim, v)) + lim) / (2 * lim)) * 100}%`
  const good = edge.lo > 0
  return (
    <div className={`range ${good ? 'good' : ''}`} role="img" aria-label={`${label} ${edgeText(edge.value)}, likely between ${edgeText(edge.lo)} and ${edgeText(edge.hi)}`}>
      <span className="zero" style={{ left: '50%' }} />
      <span className="span" style={{ left: x(edge.lo), width: `calc(${x(edge.hi)} - ${x(edge.lo)})` }} />
      <span className="dot" style={{ left: x(edge.value) }} />
    </div>
  )
}

function Expander({ title, summary, children, open: start = false }: { title: ReactNode; summary?: ReactNode; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(start)
  return (
    <div className={`sp-exp ${open ? 'open' : ''}`}>
      <button className="exp-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="caret" aria-hidden>{open ? '▾' : '▸'}</span>
        <span className="exp-title">{title}</span>
        {summary && <span className="exp-sum">{summary}</span>}
      </button>
      {open && <div className="sp-exp-body">{children}</div>}
    </div>
  )
}

function Loading({ error }: { error: string | null }) {
  return error ? <p className="sp-msg">{error}</p> : <div className="sp-skel" aria-label="Loading"><span /><span /><span /></div>
}

// ------------------------------------------------------------------ leaderboard

type BoardData = Boards & { window: Win; floors: { rounds: number; reads: number; readAt: number }; handles: Record<string, string> }
type Tab = 'readers' | 'pokerFaces' | 'bluffers' | 'bettors'
const TABS: { id: Tab; label: string; blurb: string }[] = [
  { id: 'readers', label: 'Readers', blurb: 'Call-outs that beat the bar. Ranked by the low end of the range, so a lucky streak can\'t top a long record.' },
  { id: 'pokerFaces', label: 'Poker faces', blurb: 'People the table keeps reading wrong.' },
  { id: 'bluffers', label: 'Bluffers', blurb: 'Said one side, bet the other, and won anyway.' },
  { id: 'bettors', label: 'Bettors', blurb: 'Money made on the rounds themselves. Call-outs not counted.' },
]

function readSearch(): { tab: Tab; win: Win } {
  const q = new URLSearchParams(window.location.search)
  const tab = TABS.some((t) => t.id === q.get('tab')) ? (q.get('tab') as Tab) : 'readers'
  const win = WINDOWS.some((w) => w.id === q.get('w')) ? (q.get('w') as Win) : 'all'
  return { tab, win }
}

export function BoardPage() {
  const [{ tab, win }, setSel] = useState(readSearch)
  const select = (next: { tab: Tab; win: Win }) => {
    setSel(next)
    window.history.replaceState(null, '', `${window.location.pathname}?tab=${next.tab}&w=${next.win}${cur === 'USDC' ? '&c=usdc' : ''}`)
  }
  const [cur, setCur] = useCurrency()
  const board = useJson<BoardData>(`/api/stats/leaderboard?window=${win}&currency=${cur}`)
  const markets = useJson<{ markets: MarketStats[] }>(`/api/stats/markets?window=${win}`)
  const b = board.data
  const top = b?.readers[0]
  const t = TABS.find((x) => x.id === tab)!
  return (
    <section className="sp board">
      <div className="sp-hero">
        <p className="sp-kicker">Leaderboard</p>
        <h2>{b ? boardHeadline(top ? { name: nameOf(top.wallet, b.handles), lo: top.readEdge!.lo } : null) : 'Who can read the table?'}</h2>
        {b && <p className="sp-sub">Saying "{b.baseline.honestShare >= 0.5 ? 'honest' : 'liar'}" every time is right <b className="mono">{pct(b.baseline.noSkillRead)}</b> of the time. That's the bar. Beat it and you can read people.</p>}
        <div className="seg" role="radiogroup" aria-label="Time window">
          {WINDOWS.map((w) => <button key={w.id} role="radio" aria-checked={win === w.id} className={win === w.id ? 'on' : ''} onClick={() => select({ tab, win: w.id })}>{w.label}</button>)}
        </div>
        <CurrencySeg cur={cur} onPick={setCur} />
      </div>

      <div className="sp-tabs" role="tablist">
        {TABS.map((x) => <button key={x.id} role="tab" aria-selected={tab === x.id} className={tab === x.id ? 'on' : ''} onClick={() => select({ tab: x.id, win })}>{x.label}</button>)}
      </div>
      <p className="sp-blurb">{t.blurb}</p>
      {!b ? <Loading error={board.error} /> : <BoardList tab={tab} b={b} cur={cur} />}

      <div className="sp-more">
        <Expander title="The market" summary={markets.data ? marketSummary(markets.data.markets) : undefined}>
          {markets.data ? <MarketTable markets={markets.data.markets} /> : <Loading error={markets.error} />}
        </Expander>
        <Expander title="How these numbers work"><HowItWorks baseline={b?.baseline} floors={b?.floors} /></Expander>
        <Expander title="Download the data" summary="CSV or JSON, every round">
          <p className="sp-p">Every revealed round, every bet and every call-out. Free to use. New rounds land as they settle.</p>
          <ul className="sp-dl">
            {(['rounds', 'bets', 'challenges'] as const).map((f) => (
              <li key={f}><span>{f === 'challenges' ? 'Call-outs' : f[0].toUpperCase() + f.slice(1)}</span><a href={`/api/export/${f}.csv`} download>CSV</a><a href={`/api/export/${f}.json`}>JSON</a></li>
            ))}
          </ul>
        </Expander>
      </div>
    </section>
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
    return <p className="sp-msg">{empty[tab]}</p>
  }
  return (
    <ol className="sp-list">
      {rows.map((p, i) => (
        <li key={p.wallet}>
          <span className="rank mono">{i + 1}</span>
          <Mask wallet={p.wallet} size={30} />
          <Link to={{ page: 'player', wallet: p.wallet }} className="sp-who">{nameOf(p.wallet, b.handles)}</Link>
          {tab === 'readers' && <>
            <span className="fact mono">{p.reads!.k}/{p.reads!.n} right</span>
            <b className={`big mono ${p.readEdge!.lo > 0 ? 'up' : ''}`}>{edgeText(p.readEdge!.value)}</b>
            <RangeBar edge={p.readEdge!} label="Read edge" />
            <span className="rt mono" title="Reader rating. Everyone starts at 1200.">{p.rating}</span>
          </>}
          {tab === 'pokerFaces' && <>
            <span className="fact mono">fooled {p.fooled!.k} of {p.fooled!.n}</span>
            <b className={`big mono ${p.faceEdge!.lo > 0 ? 'up' : ''}`}>{edgeText(p.faceEdge!.value)}</b>
            <RangeBar edge={p.faceEdge!} label="Poker face edge" />
            <span className="rt mono" title="Poker face rating. Everyone starts at 1200.">{p.rating}</span>
          </>}
          {tab === 'bluffers' && <>
            <span className="fact mono">bluffed {p.bluffs} of {p.rounds}</span>
            <b className="big mono">{p.bluffsWon} won</b>
            <span className={`fact mono ${p.pnl.face >= 0 ? 'up' : 'down'}`} title="Money from people calling them out">{signed(p.pnl.face, cur)} from call-outs</span>
          </>}
          {tab === 'bettors' && <>
            <span className="fact mono">{p.rounds} rounds</span>
            <b className={`big mono ${p.pnl.betting >= 0 ? 'up' : 'down'}`}>{signed(p.pnl.betting, cur)}</b>
            <span className="fact mono dim">staked {amount(p.volume, cur, { short: true })}</span>
          </>}
        </li>
      ))}
    </ol>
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
    <div className="sp-markets">
      <p className="sp-p">The bar shows what people <i>say</i>. The real money is what they <i>did</i>. Here's how often each one backed the winner, and how far apart they were.</p>
      <table>
        <thead><tr><th>Market</th><th>Honest calls</th><th>Gap</th><th>Calls right</th><th>Money right</th><th>Honesty by hour (UTC)</th></tr></thead>
        <tbody>
          {markets.map((m) => (
            <tr key={m.market}>
              <th scope="row">{MARKET_NAMES[m.market]}</th>
              <td className="mono">{m.honest.p === null ? '–' : pct(m.honest.p)}</td>
              <td className="mono">{Math.round(m.bluffGap * 100)} pts</td>
              <td className="mono">{m.callSideRight.k}/{m.callSideRight.n}</td>
              <td className="mono">{m.moneySideRight.k}/{m.moneySideRight.n}</td>
              <td><Hours h={m.byHour} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Hours({ h }: { h: MarketStats['byHour'] }) {
  return (
    <span className="hours" aria-label="Share of honest calls for each hour of the day, UTC">
      {h.map((x) => <i key={x.hour} title={x.n ? `${String(x.hour).padStart(2, '0')}:00 UTC: honest ${x.k} of ${x.n}` : `${x.hour}:00 UTC: no calls`} style={{ height: x.n ? `${Math.max(8, (x.k / x.n) * 100)}%` : '3px', opacity: x.n ? 1 : 0.25 }} />)}
    </span>
  )
}

function HowItWorks({ baseline, floors }: { baseline?: Baseline; floors?: { reads: number; rounds: number } }) {
  const bar = baseline ? pct(baseline.noSkillRead) : 'about 60%'
  return (
    <div className="sp-how">
      <p><b>Read edge.</b> How often your call-outs were right, minus the bar. The bar is what you'd score with zero skill, just giving the most common answer every time. Right now that's {bar}. A weather forecaster who says "sunny" every day in Malta is right a lot. That doesn't make them good.</p>
      <p><b>The range.</b> Ten lucky calls look like genius. So every number comes with a range where your real skill probably sits, and the board ranks by the bottom of it. Under {floors?.reads ?? 10} call-outs you don't get a number at all, just a count.</p>
      <p><b>Poker face.</b> The other side of it. How often the people who called you out got it wrong, against how often readers miss in general.</p>
      <p><b>Ratings.</b> Every call-out is a duel between the reader and the person they called. Win and you take points off them. Everyone starts at 1200, like chess.</p>
      <p><b>Money.</b> Split three ways: what the round itself paid you, what your call-outs won or lost, and what other people's call-outs on you won or lost.</p>
      <p className="dim">On devnet most seats are test bots that guess at random, so nobody should beat the bar yet. If one did, the maths would be wrong.</p>
    </div>
  )
}

// ------------------------------------------------------------------ player

interface PlayerData {
  wallet: string; handle: string | null; floors: { rounds: number; reads: number; readAt: number }; baseline: Baseline
  stats: PlayerStats | null; rating: Rating | null
  currency: Currency
  recent: { key: string; settledAt: number; market: number; currency?: Currency; result: number; call: number; realSide: number; amount: number; payout: number; profit: number; face: 'honest' | 'bluff'; won: boolean }[]
}
const side = (s: number, market: number) => sideWord(market, s)

const PLAYER_WINDOWS: { id: Win; label: string }[] = [{ id: '24h', label: 'Last 24h' }, { id: 'all', label: 'All time' }]

export function PlayerPage({ wallet }: { wallet: string }) {
  const [win, setWin] = useState<Win>(() => (new URLSearchParams(window.location.search).get('w') === '24h' ? '24h' : 'all'))
  const pick = (w: Win) => { setWin(w); window.history.replaceState(null, '', `${window.location.pathname}${w === 'all' ? '' : '?w=24h'}`) }
  const [cur, setCur] = useCurrency()
  const { data, error } = useJson<PlayerData>(`/api/stats/player/${wallet}?window=${win}&currency=${cur}`)
  const name = data?.handle ? `@${data.handle}` : aliasFor(wallet)
  return (
    <section className="sp player">
      <Link to={{ page: 'board' }} className="sp-back">Leaderboard</Link>
      <div className="sp-hero row">
        <Mask wallet={wallet} size={72} />
        <div>
          <p className="sp-kicker">Player</p>
          <h2>{name}</h2>
          <p className="sp-sub mono" title={wallet}>{short(wallet)}</p>
        </div>
        <Share />
      </div>
      <div className="seg player-seg" role="radiogroup" aria-label="Time window">
        {PLAYER_WINDOWS.map((w) => <button key={w.id} role="radio" aria-checked={win === w.id} className={win === w.id ? 'on' : ''} onClick={() => pick(w.id)}>{w.label}</button>)}
      </div>
      <CurrencySeg cur={cur} onPick={setCur} />
      {!data ? <Loading error={error} /> : !data.stats ? <p className="sp-msg">{win === '24h' ? 'No rounds in the last 24 hours.' : 'No rounds for this wallet yet.'}</p> : <PlayerBody d={data} win={win} />}
    </section>
  )
}

function PlayerBody({ d, win }: { d: PlayerData; win: Win }) {
  const s = d.stats!
  const [more, setMore] = useState(false)
  const shown = more ? d.recent : d.recent.slice(0, 5)
  return (
    <>
      <div className="tiles">
        <div className="tile">
          <span className="t-label">Read edge</span>
          {s.readEdge ? <>
            <b className={`t-big mono ${s.readEdge.lo > 0 ? 'up' : ''}`}>{edgeText(s.readEdge.value)}</b>
            <RangeBar edge={s.readEdge} label="Read edge" />
            <span className="t-note">Right {s.reads!.k} of {s.reads!.n}. The bar is {pct(d.baseline.noSkillRead)}.</span>
          </> : <span className="t-need">{needText(s.reads?.n ?? 0, d.floors.reads, 'call-out')}</span>}
        </div>
        <div className="tile">
          <span className="t-label">Poker face</span>
          {s.faceEdge ? <>
            <b className={`t-big mono ${s.faceEdge.lo > 0 ? 'up' : ''}`}>{edgeText(s.faceEdge.value)}</b>
            <RangeBar edge={s.faceEdge} label="Poker face edge" />
            <span className="t-note">Fooled {s.fooled!.k} of {s.fooled!.n} readers. Readers miss {pct(1 - d.baseline.readerAccuracy)} of the time.</span>
          </> : <span className="t-need">{needText(s.fooled?.n ?? 0, d.floors.readAt, 'call-out')} on them</span>}
        </div>
        <div className="tile">
          <span className="t-label">Honesty</span>
          <b className="t-big mono">{s.honest.k}<span className="dim">/{s.rounds}</span></b>
          <span className="t-note">Honest {s.honest.k} of {s.rounds} rounds. Bluffed {s.bluffs}, won {s.bluffsWon} of those.</span>
        </div>
        <div className="tile">
          <span className="t-label">Money in {d.currency}</span>
          <b className={`t-big mono ${s.pnl.total >= 0 ? 'up' : 'down'}`}>{signed(s.pnl.total, d.currency)}</b>
          <dl className="t-split mono">
            <dt>Betting</dt><dd>{signed(s.pnl.betting, d.currency)}</dd>
            <dt>Reading</dt><dd>{signed(s.pnl.read, d.currency)}</dd>
            <dt>Being read</dt><dd>{signed(s.pnl.face, d.currency)}</dd>
          </dl>
        </div>
      </div>
      {win === '24h' && <p className="sp-p">Numbers above cover the last 24 hours. Ratings and recent rounds are all-time.</p>}
      {d.rating && <p className="sp-ratings mono" title="Every call-out is a duel. Everyone starts at 1200.">Reader rating <b>{Math.round(d.rating.reader)}</b> <span className="dim">({d.rating.readerN})</span> · Poker face rating <b>{Math.round(d.rating.face)}</b> <span className="dim">({d.rating.faceN})</span></p>}
      <h3 className="sp-h3">Recent rounds</h3>
      <ul className="sp-rounds">
        {shown.map((r) => {
          const [slot, round] = r.key.split(':').map(Number)
          return (
            <li key={r.key}>
              <Link to={{ page: 'round', slot, round }} className="rr">
                <span className="mono dim">{MARKET_NAMES[r.market]} #{round}</span>
                <span>said <b>{side(r.call, r.market)}</b>, bet <b>{side(r.realSide, r.market)}</b></span>
                <span className={`sp-tag ${r.face === 'bluff' ? 'b' : 'h'}`}>{r.face === 'bluff' ? 'BLUFF' : 'HONEST'}</span>
                <span className={`mono ${r.profit > 0 ? 'up' : r.profit < 0 ? 'down' : 'dim'}`}>{r.profit === 0 ? 'even' : signed(r.profit, r.currency ?? 'USDC')}</span>
              </Link>
            </li>
          )
        })}
      </ul>
      {d.recent.length > 5 && <button className="sp-show" onClick={() => setMore(!more)}>{more ? 'Show fewer' : `Show ${d.recent.length - 5} more`}</button>}
    </>
  )
}

// ------------------------------------------------------------------ round

export function RoundPage({ slot, round }: { slot: number; round: number }) {
  const { data, error } = useJson<{ reveal: RevealView; bluffGap: number; handles: Record<string, string> }>(`/api/stats/round/${slot}/${round}`, 600_000)
  return (
    <section className="sp round">
      <Link to={{ page: 'board' }} className="sp-back">Leaderboard</Link>
      {!data ? <Loading error={error} /> : <RoundBody v={data.reveal} gap={data.bluffGap} handles={data.handles} />}
    </section>
  )
}

function SplitBar({ label, up, down, cur, sides }: { label: string; up: number; down: number; cur: Currency; sides: readonly [string, string] }) {
  const total = up + down || 1
  return (
    <div className="split">
      <span className="split-label">{label}</span>
      <div className="split-bar" role="img" aria-label={`${label}: ${sides[0]} ${amount(up, cur, { short: true })}, ${sides[1]} ${amount(down, cur, { short: true })}`}>
        <span className="u" style={{ width: `${(up / total) * 100}%` }}>{up / total >= 0.12 && <>{sides[0]} {pct(up / total)}</>}</span>
        <span className="d" style={{ width: `${(down / total) * 100}%` }}>{down / total >= 0.12 && <>{sides[1]} {pct(down / total)}</>}</span>
      </div>
    </div>
  )
}

function RoundBody({ v, gap, handles }: { v: RevealView; gap: number; handles: Record<string, string> }) {
  const m = MARKETS[v.market]
  const cur: Currency = v.currency ?? 'USDC'
  const names = v.players.map((p) => nameOf(p.wallet, handles))
  const bluffs = v.players.filter((p) => p.call !== p.realSide).length
  const callouts = v.players.flatMap((p, i) => p.challenges.map((c, j) => ({ i, c, right: p.challengeRight[j], moved: p.challengeMoved[j] ?? 0 })))
  const when = new Date(v.settledAt * 1000)
  return (
    <>
      <div className="sp-hero row">
        <div className="grow">
          <p className="sp-kicker">{m.name} · {cur} table · round {v.round} · settled {when.toISOString().slice(11, 16)} UTC {when.toISOString().slice(0, 10)}</p>
          <h2>{roundHeadline(v)}</h2>
          <p className="sp-settled">{v.result === 1 || v.result === 2 ? settledText(v.market, v.facts, {}) : voidText(v.facts, v.players.length)} <ProofLinks market={v.market} facts={v.facts} /></p>
          <p className="sp-sub mono">{v.players.length} players · {bluffs} bluffing · pot {amount(v.realUp + v.realDown, cur, { short: true })}</p>
        </div>
        <div className="sp-gap">
          <b className="mono">{Math.round(gap * 100)}<small>pts</small></b>
          <span>between what the table said and where the money went</span>
        </div>
        <Share />
      </div>
      <div className="splits">
        <SplitBar label="What the table said" up={v.visibleUp} down={v.visibleDown} cur={cur} sides={m.sides} />
        <SplitBar label="Where the money really was" up={v.realUp} down={v.realDown} cur={cur} sides={m.sides} />
      </div>

      {callouts.length > 0 && (
        <Expander title={`Call-outs (${callouts.length})`} summary={`${callouts.filter((x) => x.right).length} right`} open={callouts.length <= 8}>
          <ul className="sp-calls">
            {callouts.map(({ i, c, right, moved }, k) => (
              <li key={k} className={right ? 'ok' : 'miss'}>{calloutLine(names[i], names[c.target] ?? '?', c.saysLie, right, moved, cur)}</li>
            ))}
          </ul>
        </Expander>
      )}

      <h3 className="sp-h3">Every seat</h3>
      <div className="seats-wrap">
        <table className="seats">
          <thead><tr><th>Player</th><th>Said</th><th>Really bet</th><th className="num">Stake</th><th className="num">Got back</th></tr></thead>
          <tbody>
            {v.players.map((p, i) => {
              const bluff = p.call !== p.realSide
              return (
                <tr key={p.wallet} className={bluff ? 'is-bluff' : ''}>
                  <td><span className="seat-who"><Mask wallet={p.wallet} size={22} exposed={bluff} /><Link to={{ page: 'player', wallet: p.wallet }}>{names[i]}</Link>{bluff && <span className="sp-tag b">BLUFF</span>}</span></td>
                  <td className={p.call === 1 ? 'up' : 'down'}>{side(p.call, v.market)}</td>
                  <td className={p.realSide === 1 ? 'up' : 'down'}>{side(p.realSide, v.market)}</td>
                  <td className="num mono">{amount(p.amount, cur)}</td>
                  <td className={`num mono ${p.profit > 0 ? 'up' : p.profit < 0 ? 'dim' : ''}`}>{amount(p.payout, cur)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="sp-foot dim">Calls are public the moment they're made. Real bets stay sealed until the reveal.</p>
    </>
  )
}
