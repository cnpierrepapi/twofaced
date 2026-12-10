import { useEffect, useState } from 'react'
import { MARKETS, sideWord } from './lib/markets'
import { RESULT } from './lib/consts'
import { roundName } from './lib/roundname'
import { Link } from './Link'
import { CgCredit } from './Market'
import type { Currency } from './lib/currency'
import type { LiveState } from './lib/game'

interface Row {
  slotId: number; round: number; market: number; settledAt: number; lockTs: number; result: number; voidReason: number
  players: number; lying: number; visibleUp: number; visibleDown: number; realUp: number; realDown: number
}

const PAGE = 24
const pct = (a: number, b: number) => Math.round(a + b > 0 ? (a / (a + b)) * 100 : 50)
const dayOf = (ts: number) => new Date(ts * 1000).toDateString()
function dayLabel(ts: number): string {
  const d = dayOf(ts)
  if (d === new Date().toDateString()) return 'Today'
  if (d === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday'
  return new Date(ts * 1000).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

/** Every round of one market, newest first (his ask 8 Dec): when, who won, how many played and lied. */
export function MarketHistory({ market, cur, state }: { market: number; cur: Currency; state: LiveState }) {
  const m = MARKETS[market]
  const [rows, setRows] = useState<Row[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [shown, setShown] = useState(PAGE)
  // refetch whenever a new round of this market is revealed
  const newest = state.reveals.find((v) => v.market === market)?.settledAt ?? 0
  useEffect(() => {
    let live = true
    fetch(`/api/stats/history/${market}?currency=${cur}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((b) => { if (live) { setRows(b.rounds); setFailed(false) } })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [market, cur, newest])

  return (
    <section className="history" aria-label={`${m.name} history`}>
      <header className="history-head">
        <h3>History</h3>
        {rows && <span className="mono dim">{rows.length} rounds · {rows.filter((r) => r.players === 0).length} with no bets</span>}
      </header>
      <CgCredit />
      {failed && !rows && <p className="quiet">Couldn't load the history. It retries when the next round comes in.</p>}
      {!rows && !failed && <p className="quiet">Loading the rounds…</p>}
      {rows && rows.length === 0 && <p className="quiet">No rounds yet.</p>}
      {rows && rows.length > 0 && (
        <ol className="history-list">
          {rows.slice(0, shown).map((r, i) => {
            const newDay = i === 0 || dayOf(rows[i - 1].lockTs) !== dayOf(r.lockTs)
            const played = r.players > 0
            const isVoid = r.result !== RESULT.UP && r.result !== RESULT.DOWN
            const outcome = !played ? 'no bets' : isVoid ? 'refunded' : `${sideWord(market, r.result)} won`
            const body = (
              <>
                <span className="h-time mono">{roundName(r.lockTs).replace(' round', '')}</span>
                <span className={`h-out ${!played || isVoid ? 'dim' : r.result === RESULT.UP ? 'up' : 'down'}`}>{outcome}</span>
                <span className="h-n mono">{played ? `${r.players} ${r.players === 1 ? 'player' : 'players'}` : ''}</span>
                <span className="h-gap mono">{played && !isVoid ? `${m.sides[0]}: table ${pct(r.visibleUp, r.visibleDown)}% · money ${pct(r.realUp, r.realDown)}%` : ''}</span>
                <span className="h-lied mono">{played && !isVoid ? `${r.lying} lied` : ''}</span>
              </>
            )
            return (
              <li key={`${r.slotId}:${r.round}`}>
                {newDay && <div className="h-day">{dayLabel(r.lockTs)}</div>}
                {played
                  ? <Link to={{ page: 'round', slot: r.slotId, round: r.round }} className={`h-row ${isVoid ? 'void' : ''}`} title="See this round">{body}</Link>
                  : <div className="h-row empty">{body}</div>}
              </li>
            )
          })}
        </ol>
      )}
      {rows && rows.length > shown && <button className="sp-show" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, rows.length - shown)} more</button>}
    </section>
  )
}
