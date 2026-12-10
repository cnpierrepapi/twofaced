import { useState } from 'react'
import { MARKETS, RESULT, SIDE_UP, type LiveState, type MarketInfo, type RevealView, type RoundView } from './lib/game'
import { clock } from './lib/format'
import { DECIMALS, amount, type Currency } from './lib/currency'
import { rowActions, MAX_CALLS } from './lib/challenge'
import { recordOf } from './lib/record'
import { tableLabels } from './lib/names'
import { lineLabel, openNote, proofHref, settledText, sideWord, voidText, type Facts } from './lib/markets'
import { Link } from './Link'
import { Mask } from './Mask'
import { BetPanel } from './BetPanel'
import type { Player } from './lib/usePlayer'
import { lastPlayedReveal, runningLabel } from './lib/tablecards'
import { lockOf, roundName } from './lib/roundname'
import { CG_ATTRIBUTION } from './lib/attribution'

const pctUp = (up: number, down: number) => (up + down > 0 ? (up / (up + down)) * 100 : 50)
const cadence = (m: MarketInfo) => (m.betting >= 3600 ? 'every hour' : `every ${m.betting / 60} min`)

/** A header button that opens and closes the section under it (caret, aria-expanded, keyboard). */
function Expander({ title, summary, children, defaultOpen = false, className = '' }: { title: React.ReactNode; summary?: React.ReactNode; children: React.ReactNode; defaultOpen?: boolean; className?: string }) {
  const [open, setOpen] = useState(defaultOpen)
  // opens by itself when its reason appears later (e.g. the table, right after you bet), never closes on its own
  const [wasDefault, setWasDefault] = useState(defaultOpen)
  if (defaultOpen !== wasDefault) { setWasDefault(defaultOpen); if (defaultOpen) setOpen(true) }
  return (
    <div className={`exp ${open ? 'open' : ''} ${className}`}>
      <button className="exp-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="caret" aria-hidden>{open ? '▾' : '▸'}</span>
        <span className="exp-title">{title}</span>
        {summary != null && <span className="exp-sum">{summary}</span>}
      </button>
      {open && <div className="exp-body">{children}</div>}
    </div>
  )
}

/** The bar everyone sees: calls weighted by the real money behind them (published 2+ bets at a time). */
function Bar({ up, down, cur, m }: { up: number; down: number; cur: Currency; m: MarketInfo }) {
  const total = up + down
  const pct = pctUp(up, down)
  return (
    <div className="bar" role="img" aria-label={total ? `Calls weighted by money: ${pct.toFixed(0)}% ${m.sides[0]}` : 'No money on the bar yet'}>
      <div className="bar-up" style={{ width: `${pct}%` }} />
      <div className="bar-down" style={{ width: `${100 - pct}%` }} />
      {total === 0 && <span className="bar-empty">the money shows after 2 bets</span>}
      {total > 0 && <><span className="bar-l mono">▲ {amount(up, cur, { short: true })}</span><span className="bar-r mono">{amount(down, cur, { short: true })} ▼</span></>}
    </div>
  )
}

/** The CoinGecko credit, right by the data it covers (their attribution guide). `inline` for use inside a line of text. */
export function CgCredit({ inline = false }: { inline?: boolean } = {}) {
  const body = <>{CG_ATTRIBUTION.lead}<a href={CG_ATTRIBUTION.url} target="_blank" rel="noopener">{CG_ATTRIBUTION.link}</a></>
  return inline ? <span className="cg-credit">{body}</span> : <p className="cg-credit">{body}</p>
}

/** "check it": the saved CoinGecko snapshots behind a round's numbers. */
export function ProofLinks({ market, facts }: { market: number; facts: Facts }) {
  const links = (['open', 'lock', 'close'] as const)
    .map((k) => ({ k, href: proofHref(market, facts.hashes[k]) }))
    .filter((x): x is { k: 'open' | 'lock' | 'close'; href: string } => !!x.href)
  if (!links.length) return null
  const label = { open: 'line', lock: 'at lock', close: 'at close' }
  return (
    <span className="proof">
      check it:{' '}
      {links.map((x, i) => <span key={x.k}>{i > 0 && ' · '}<a href={x.href} title={`CoinGecko snapshot ${x.k === 'open' ? 'behind the line' : x.k === 'lock' ? 'when betting closed' : 'that settled it'}. Fingerprint ${facts.hashes[x.k]}, also on chain.`}>{label[x.k]}</a></span>)}
    </span>
  )
}

/** Everyone at the table: name, record, their call, the call-outs they've taken, and your LIAR / HONEST buttons. */
function Table({ r, state, me, now, player }: { r: RoundView; state: LiveState; me: string | null; now: number; player: Player }) {
  const working = player.busy.kind === 'wallet' || player.busy.kind === 'confirming'
  const labels = tableLabels(r.players.map((p) => p.wallet), state.handles)
  const received = r.players.map(() => ({ lie: 0, truth: 0 }))
  r.players.forEach((p) => p.challenges.forEach((c) => { if (received[c.target]) received[c.target][c.saysLie ? 'lie' : 'truth']++ }))
  const meIndex = me ? r.players.findIndex((p) => p.wallet === me) : -1
  // you first, then the most called-out, then the newest
  const order = r.players.map((_, i) => i).reverse()
    .sort((a, b) => (b === meIndex ? 1 : 0) - (a === meIndex ? 1 : 0) || (received[b].lie + received[b].truth) - (received[a].lie + received[a].truth))
  const sample = rowActions({ me, round: r, now, target: meIndex === 0 ? 1 : 0 })
  return (
    <div className="table">
      <p className={`table-hint ${sample.enabled ? 'go' : ''}`}>
        {sample.enabled || sample.callsLeft != null
          ? <>You have <b>{sample.callsLeft} of {MAX_CALLS}</b> call-outs left. Right read takes a cut of their winnings, wrong read gives them a cut of yours.</>
          : sample.reason}
      </p>
      <ol className="roster">
        {order.map((i) => {
          const p = r.players[i]
          const a = rowActions({ me, round: r, now, target: i })
          const rec = recordOf(state.profiles[p.wallet])
          return (
            <li key={p.wallet} className={a.kind === 'you' ? 'me' : ''}>
              <Mask wallet={p.wallet} size={26} />
              <div className="who">
                <span className="line1">
                  <Link to={{ page: 'player', wallet: p.wallet }} className="name" title="Open their record">{labels[i]}</Link>
                  {received[i].lie > 0 && <span className="accuse lie" title={`${received[i].lie} called this a lie`}>LIAR ×{received[i].lie}</span>}
                  {received[i].truth > 0 && <span className="accuse truth" title={`${received[i].truth} called this honest`}>HONEST ×{received[i].truth}</span>}
                </span>
                <span className="rec" title={`${rec.honest}${rec.reads ? `, ${rec.reads}` : ''}`}>{rec.honest}{rec.reads ? ` · ${rec.reads}` : ''}</span>
              </div>
              <span className={`call ${p.call === SIDE_UP ? 'up' : 'down'}`}>{p.call === SIDE_UP ? '▲' : '▼'} {sideWord(r.market, p.call)}</span>
              {a.kind === 'you' ? <span className="you">YOU</span>
                : a.picked ? <span className={`picked ${a.picked}`}>you said {a.picked.toUpperCase()}</span>
                : (
                  <span className="acts" title={a.reason ?? undefined}>
                    <button className="act liar" disabled={!a.enabled || !player.signedIn || working} aria-label={`Call ${labels[i]} a liar`} onClick={() => void player.challenge({ slotId: r.slotId, target: i, saysLie: true, targetName: labels[i] })}>LIAR</button>
                    <button className="act honest" disabled={!a.enabled || !player.signedIn || working} aria-label={`Call ${labels[i]} honest`} onClick={() => void player.challenge({ slotId: r.slotId, target: i, saysLie: false, targetName: labels[i] })}>HONEST</button>
                  </span>
                )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function Betting({ r, m, state, me, now, player }: { r: RoundView; m: MarketInfo; state: LiveState; me: string | null; now: number; player: Player }) {
  const [betting, setBetting] = useState(false)
  const upCalls = r.players.filter((p) => p.call === SIDE_UP).length
  const left = r.lockTs - now
  const champion = openNote(m.id, state.markets, r.lockTs)
  const iBet = !!me && r.players.some((p) => p.wallet === me)
  const calledOut = r.players.reduce((a, p) => a + p.challenges.length, 0)
  // his call 5 Dec: the lowest possible bet (1 base unit) and no maximum, at every table
  const limits = { min: 10 ** -DECIMALS[r.currency], max: Infinity }
  return (
    <section className="card betting">
      <header>
        <span className="tag live">BETTING</span>
        <span className={`count mono ${left < 30 ? 'hot' : ''}`}>{clock(left)}</span>
        <span className="meta">{roundName(r.lockTs)} · until the round closes</span>
      </header>
      {champion && <p className="mnote mono">{champion}</p>}
      {m.kind === 'over_under' && r.facts.line > 0 && <p className="theline"><span>{m.sides[0]} / {m.sides[1]}</span><b className="mono">{lineLabel(r.facts.line)}</b></p>}
      <div className="calls">
        <div className="calls-up"><b className="mono">{upCalls}</b> say ▲ {m.sides[0]}</div>
        <div className="calls-down"><b className="mono">{r.players.length - upCalls}</b> say {m.sides[1]} ▼</div>
      </div>
      <Bar up={r.visibleUp} down={r.visibleDown} cur={r.currency} m={m} />
      {iBet ? <p className="in">Your bet is in. Now read the table.</p>
        : betting ? <BetPanel player={player} bettingOpen={left > 0} limits={limits} currency={r.currency} sides={m.sides} onClose={() => setBetting(false)}
            onPlace={(d) => void player.bet({ slotId: r.slotId, currency: r.currency, sides: m.sides, ...d })} />
        : <button className="bluff" onClick={() => setBetting(true)}>Place your bluff</button>}
      {r.players.length > 0
        ? <Expander className="table-exp" defaultOpen={iBet} title={`Table · ${r.players.length} ${r.players.length === 1 ? 'player' : 'players'}`} summary={<><span className="mini liar">LIAR</span><span className="mini honest">HONEST</span> {calledOut} call-outs</>}>
            <Table r={r} state={state} me={me} now={now} player={player} />
          </Expander>
        : <p className="quiet">No calls yet. Be the first face at the table.</p>}
    </section>
  )
}

/** His model 8 Dec: a round that just closed, for the few seconds until its result lands. One quiet line, no "right now". */
function Closing({ r, me }: { r: RoundView; me: string | null }) {
  const label = runningLabel(r, me)
  return (
    <div className={`runline ${label.tag === 'YOUR BET' ? 'mine' : ''}`}>
      <span className="tag">{label.tag === 'YOUR BET' ? 'YOUR BET' : 'CLOSED'}</span>
      <b className="lead">Result coming…</b>
      <span className="mono dim">{label.round} · {r.players.length}p</span>
      <span className="mono t" />
    </div>
  )
}

/** The last reveal: a one-line headline, the detail behind a click. */
function Reveal({ v, state }: { v: RevealView; state: LiveState }) {
  const cur: Currency = v.currency ?? 'USDC'
  const m = MARKETS[v.market]
  const names = state.markets?.names ?? {}
  const isVoid = v.result !== RESULT.UP && v.result !== RESULT.DOWN
  const head = (
    <>
      <span className={`result ${v.result === RESULT.UP ? 'up' : v.result === RESULT.DOWN ? 'down' : 'dim'}`}>{isVoid ? 'REFUNDED' : `${sideWord(v.market, v.result)} WON`}</span>
      <span className="dim nowrap"> · {roundName(lockOf(v.market, v.settledAt))}</span>
    </>
  )
  if (isVoid) return <div className="card reveal void"><div className="revline">{head}<span className="dim">{voidText(v.facts, v.players.length)}</span></div></div>
  const visUp = pctUp(v.visibleUp, v.visibleDown)
  const realUp = pctUp(v.realUp, v.realDown)
  const bluffers = v.players.filter((p) => p.call !== p.realSide)
  const labels = tableLabels(v.players.map((p) => p.wallet), state.handles)
  const right = v.players.reduce((a, p) => a + p.challengeRight.filter(Boolean).length, 0)
  const total = v.players.reduce((a, p) => a + p.challenges.length, 0)
  const top = v.players.map((p, i) => ({ p, i })).filter((x) => x.p.profit > 0).sort((a, b) => b.p.profit - a.p.profit).slice(0, 3)
  return (
    <Expander className="card reveal" title={head} summary={<span className="mono">gap <b className="gold">{Math.abs(visUp - realUp).toFixed(0)}</b> · {bluffers.length}/{v.players.length} lied</span>}>
      <p className="settled">{settledText(v.market, v.facts, names)} <ProofLinks market={v.market} facts={v.facts} /></p>
      <div className="gap">
        <div><span className="k">the table said</span><span className="mono">{visUp.toFixed(0)}% {m.sides[0]}</span></div>
        <div><span className="k">the money said</span><span className="mono">{realUp.toFixed(0)}% {m.sides[0]}</span></div>
        <div><span className="k">reads right</span><span className="mono">{right}/{total}</span></div>
      </div>
      {bluffers.length > 0 && (
        <div className="exposed">
          <span className="k">caught bluffing</span>
          <div className="faces">{bluffers.slice(0, 16).map((p) => <Mask key={p.wallet} wallet={p.wallet} size={22} exposed />)}</div>
        </div>
      )}
      {top.length > 0 && (
        <ul className="earners">
          {top.map(({ p, i }) => <li key={p.wallet}><Link to={{ page: 'player', wallet: p.wallet }}>{labels[i]}</Link><span className="mono up">{amount(p.profit, cur, { signed: true })}</span></li>)}
        </ul>
      )}
      <p className="dim small mono">pot {amount(v.realUp + v.realDown, cur, { short: true })} · fee {amount(v.fee, cur)} · <Link to={{ page: 'round', slot: v.slotId, round: v.round }}>every seat, every call-out</Link></p>
    </Expander>
  )
}

/** The latest reveal across all markets, full width: one line, open for the faces. */
export function RevealBand({ state, cur }: { state: LiveState; cur: Currency }) {
  const gapOf = (x: RevealView) => Math.abs(pctUp(x.visibleUp, x.visibleDown) - pctUp(x.realUp, x.realDown))
  const latest = MARKETS.map((mk) => state.reveals.find((x) => x.market === mk.id && (x.currency ?? 'USDC') === cur && x.result !== RESULT.VOID && x.players.length > 1)).filter(Boolean) as RevealView[]
  const v = latest.sort((a, b) => gapOf(b) - gapOf(a))[0]
  if (!v) return null
  const m = MARKETS[v.market]
  const visUp = pctUp(v.visibleUp, v.visibleDown)
  const realUp = pctUp(v.realUp, v.realDown)
  const bluffers = v.players.filter((p) => p.call !== p.realSide)
  const caught = v.players.reduce((a, p) => a + p.challengeRight.filter(Boolean).length, 0)
  return (
    <section className={`band ${v.result === RESULT.UP ? 'won-up' : 'won-down'}`}>
      <Expander
        title={<><span className="tag">JUST REVEALED</span><span className="band-mkt">{m.short}</span><span className="result">{sideWord(v.market, v.result)} WON</span></>}
        summary={<span className="band-sum mono">table said {visUp.toFixed(0)}% {m.sides[0]} → money said {realUp.toFixed(0)}% {m.sides[0]} · gap <b>{Math.abs(visUp - realUp).toFixed(0)}</b> · {bluffers.length} of {v.players.length} lying</span>}>
        <div className="band-faces">
          <span className="k">{settledText(v.market, v.facts, state.markets?.names ?? {})} {bluffers.length} were lying · {caught} reads landed</span>
          <div className="faces">{bluffers.slice(0, 24).map((p) => <Mask key={p.wallet} wallet={p.wallet} size={26} exposed />)}</div>
          <Link to={{ page: 'round', slot: v.slotId, round: v.round }} className="band-link">See every seat and call-out</Link>
        </div>
      </Expander>
    </section>
  )
}

export function Market({ m, state, now, me, cur, player }: { m: MarketInfo; state: LiveState; now: number; me: string | null; cur: Currency; player: Player }) {
  const mine = state.rounds.filter((r) => r.market === m.id && r.currency === cur)
  const open = mine.filter((r) => r.status === 'open' && now < r.lockTs).sort((a, b) => a.lockTs - b.lockTs)
  // closed, result not in yet (a few seconds); rounds nobody played don't need a line
  const closing = mine.filter((r) => r.players.length > 0 && (r.status === 'locked' || r.status === 'settled' || (r.status === 'open' && now >= r.lockTs))).sort((a, b) => a.closeTs - b.closeTs)
  const last = lastPlayedReveal(state.reveals, m.id, cur)
  return (
    <div className={`market m${m.id}`}>
      <div className="market-head">
        <h2><Link to={{ page: 'market', key: m.key }} className="market-link" title={`Open ${m.name} on its own page`}>{m.name}</Link></h2>
        <span className="every mono">{cadence(m)}</span>
      </div>
      <p className="question">{m.question}</p>
      <CgCredit />
      {open.length ? open.map((r) => <Betting key={r.slotId} r={r} m={m} state={state} me={me} now={now} player={player} />) : <p className="quiet">Next round opens soon.</p>}
      {closing.length > 0 && <div className="runs">{closing.map((r) => <Closing key={r.slotId} r={r} me={me} />)}</div>}
      {last && <Reveal v={last} state={state} />}
    </div>
  )
}
