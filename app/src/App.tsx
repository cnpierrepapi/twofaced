import { MARKETS } from './lib/game'
import { useLive } from './lib/useLive'
import { Market, RevealBand } from './Market'
import { Help } from './Help'
import { Link, useRoute } from './Link'
import { BoardPage, PlayerPage, RoundPage } from './Stats'
import { CURRENCIES } from './lib/currency'
import { useCurrency } from './lib/useCurrency'

/** Devnet preview only: ?as=<wallet> shows the tables as that player sees them (read-only, nothing is signed). */
function previewWallet(network: string | undefined) {
  if (network !== 'devnet' || typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get('as')
}

export default function App() {
  const { state, connected, now } = useLive()
  const route = useRoute()
  const onTables = route.page === 'tables'
  const me = previewWallet(state?.network)
  const [cur, setCur] = useCurrency()
  const players = new Set(state?.rounds.flatMap((r) => r.players.map((p) => p.wallet)) ?? []).size
  const liveBets = state?.rounds.reduce((a, r) => a + (r.status === 'open' ? r.players.length : 0), 0) ?? 0
  return (
    <div className="page">
      <nav className="navbar" aria-label="Pages">
        <Link to={{ page: 'tables' }} className={`pagelink ${onTables ? 'on' : ''}`}>Tables</Link>
        <Link to={{ page: 'board' }} className={`pagelink ${route.page !== 'tables' ? 'on' : ''}`}>Stats</Link>
        <Help />
      </nav>
      <header className={`top ${onTables ? '' : 'compact'}`}>
        <Link to={{ page: 'tables' }} className="wordmark-link" title="Back to the tables">
          <h1 className="wordmark" aria-label="TWO FACED">
            <span className="two">TWO</span>
            <span className="faced">FACED</span>
          </h1>
        </Link>
        <div className="pitch">
          <p className="line">Call it in public. Bet it in private.<br />Catch the liars, or be one.</p>
          <p className="sub">UP or DOWN on SOL, BTC and WIF. Everyone sees your call. Nobody sees your real bet until the reveal.</p>
        </div>
        <div className="side">
          <div className="side-row">
            <span className={`net ${connected ? 'on' : ''}`}>{state?.network === 'mainnet' ? 'MAINNET BETA' : 'DEVNET'} · {connected ? 'live' : 'connecting'}</span>
            <button className="wallet" disabled title="Wallet sign-in is the next build">{me ? `Viewing as ${me.slice(0, 4)}…` : 'Connect wallet'}</button>
          </div>
          <div className="stats mono">
            <div><b>{players}</b><span>at the tables</span></div>
            <div><b>{liveBets}</b><span>bets open now</span></div>
          </div>
        </div>
      </header>
      {onTables && (
        <div className="curbar">
          <span className="curbar-k">Play in</span>
          <div className="curseg" role="radiogroup" aria-label="Which tables: staked in SOL or USDC">
            {CURRENCIES.map((c) => <button key={c} role="radio" aria-checked={cur === c} className={cur === c ? 'on' : ''} onClick={() => setCur(c)}>{c}</button>)}
          </div>
          <span className="curbar-note">{cur === 'SOL' ? 'Bet SOL, win SOL.' : state?.network === 'mainnet' ? 'Bet USDC, win USDC.' : 'Bet test-USDC, win test-USDC. Play money.'}</span>
        </div>
      )}
      {onTables && state && <RevealBand state={state} cur={cur} />}
      {onTables && (
        <main className="tables">
          {state ? MARKETS.map((m) => <Market key={m.id} m={m} state={state} now={now} me={me} cur={cur} />) : <p className="loading">Pulling up a chair…</p>}
        </main>
      )}
      {route.page === 'board' && <BoardPage />}
      {route.page === 'player' && <PlayerPage key={route.wallet} wallet={route.wallet} />}
      {route.page === 'round' && <RoundPage key={`${route.slot}:${route.round}`} slot={route.slot} round={route.round} />}
    </div>
  )
}
