import { useMemo } from 'react'
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react'
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui'
import '@solana/wallet-adapter-react-ui/styles.css'
import { netTag } from './lib/beta'
import { PauseNotice } from './PauseNotice'
import { LandedDialog } from './Landed'
import { RevealPopup } from './RevealPopup'
import { MarketHistory } from './MarketHistory'
import { BROWSER_RPC, MARKETS, type LiveState, type Network } from './lib/game'
import { MARKET_ORDER } from './lib/markets'
import { useLive } from './lib/useLive'
import { CgCredit, Market, RevealBand } from './Market'
import { Help } from './Help'
import { Link, useRoute } from './Link'
import { BoardPage, PlayerPage, RoundPage } from './Stats'
import { currenciesFor, priceLine } from './lib/currency'
import { useCurrency } from './lib/useCurrency'
import { usePlayer } from './lib/usePlayer'
import { Status, WalletBar } from './WalletBar'

/** Devnet preview only: ?as=<wallet> shows the tables as that player sees them (read-only, nothing is signed). */
function previewWallet(network: string | undefined) {
  if (network !== 'devnet' || typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get('as')
}

/** Wallets (Phantom, Solflare, Backpack and any other Solana wallet that announces itself) on the game's network. */
export default function App() {
  const live = useLive()
  const network: Network = live.state?.network ?? 'devnet'
  // through our server's /rpc, so the RPC key stays on the server (falls back to the public RPC outside the browser)
  const endpoint = typeof window !== 'undefined' ? `${window.location.origin}/rpc` : BROWSER_RPC[network]
  const wallets = useMemo(() => [], [])
  return (
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <Game {...live} network={network} />
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  )
}

function Game({ state, connected, now, network }: { state: LiveState | null; connected: boolean; now: number; network: Network }) {
  const route = useRoute()
  const onTables = route.page === 'tables'
  // one market on its own page (his ask 8 Dec): /m/crown etc.
  const single = route.page === 'market' ? MARKETS.find((m) => m.key === route.key) ?? null : null
  const player = usePlayer(network)
  const me = player.address ?? previewWallet(state?.network)
  const mine = route.page === 'player' && !!player.address && route.wallet === player.address
  const curOptions = currenciesFor(network)
  const [cur, setCur] = useCurrency(curOptions)
  const players = new Set(state?.rounds.flatMap((r) => r.players.map((p) => p.wallet)) ?? []).size
  const liveBets = state?.rounds.reduce((a, r) => a + (r.status === 'open' ? r.players.length : 0), 0) ?? 0
  return (
    <div className="page">
      <PauseNotice network={state?.network} variant="strip" />
      <nav className="navbar" aria-label="Pages">
        <Link to={{ page: 'tables' }} className={`pagelink ${onTables || single ? 'on' : ''}`}>Tables</Link>
        <Link to={{ page: 'board' }} className={`pagelink ${route.page !== 'tables' && route.page !== 'market' && !mine ? 'on' : ''}`}>Stats</Link>
        {player.address && <Link to={{ page: 'player', wallet: player.address }} className={`pagelink ${mine ? 'on' : ''}`}>My profile</Link>}
        <Help network={network} />
      </nav>
      <LandedDialog landed={player.justLanded} onClose={player.clearLanded} />
      <RevealPopup state={state} me={me} only={single ? single.id : null} />
      <header className={`top ${onTables || single ? '' : 'compact'}`}>
        <Link to={{ page: 'tables' }} className="wordmark-link" title="Back to the tables">
          <h1 className="wordmark" aria-label="TWO FACED">
            <span className="two">TWO</span>
            <span className="faced">FACED</span>
          </h1>
        </Link>
        <div className="pitch">
          <p className="line">Call it in public. Bet it in private.<br />Catch the liars, or be one.</p>
          <p className="sub">Five markets on live Solana data, settled by CoinGecko. Everyone sees your call. Nobody sees your real bet until the reveal.</p>
        </div>
        <div className="side">
          <div className="side-row">
            <span className={`net ${connected ? 'on' : ''}`}>{netTag(state?.network)} · {connected ? 'live' : 'connecting'}</span>
            <WalletBar p={player} cur={cur} network={network} />
          </div>
          <div className="stats mono">
            <div><b>{players}</b><span>at the tables</span></div>
            <div><b>{liveBets}</b><span>{liveBets === 1 ? 'bet' : 'bets'} open now</span></div>
          </div>
        </div>
      </header>
      {(onTables || single) && (
        <div className="curbar">
          <span className="curbar-k">Play in</span>
          <div className="curseg" role="radiogroup" aria-label={`Which tables: staked in ${curOptions.join(' or ')}`}>
            {curOptions.map((c) => <button key={c} role="radio" aria-checked={cur === c} className={cur === c ? 'on' : ''} onClick={() => setCur(c)}>{c}</button>)}
          </div>
          <span className="curbar-note">{cur === 'USDC' && state?.network !== 'mainnet' ? 'Bet test-USDC, win test-USDC. Play money.' : `Bet ${cur}, win ${cur}.`}
            {/* SKR tables: its live price, so an SKR bet has a dollar meaning; no price shown rather than an old one */}
            {cur === 'SKR' && state?.markets?.prices?.SKR && <> {priceLine('SKR', state.markets.prices.SKR)}. <CgCredit inline /></>}
          </span>
        </div>
      )}
      {(onTables || single) && player.signedIn && player.busy.kind !== 'idle' && <div className="txbar"><Status p={player} /></div>}
      {onTables && state && <RevealBand state={state} cur={cur} />}
      {onTables && (
        <main className="tables">
          {state ? MARKET_ORDER.map((id) => MARKETS[id]).map((m) => <Market key={m.id} m={m} state={state} now={now} me={me} cur={cur} player={player} />) : <p className="loading">Pulling up a chair…</p>}
        </main>
      )}
      {single && state && (
        <main className="tables one">
          <Market m={single} state={state} now={now} me={me} cur={cur} player={player} />
          <MarketHistory market={single.id} cur={cur} state={state} />
        </main>
      )}
      {route.page === 'board' && <BoardPage network={network} />}
      {route.page === 'player' && <PlayerPage key={route.wallet} wallet={route.wallet} state={state} now={now} player={player} network={network} />}
      {route.page === 'round' && <RoundPage key={`${route.slot}:${route.round}`} slot={route.slot} round={route.round} me={me} />}
    </div>
  )
}
