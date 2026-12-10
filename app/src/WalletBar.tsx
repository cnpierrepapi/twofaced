// The wallet corner (top right): Connect wallet -> Sign in to play -> your money in play, which opens the money panel
// (add / take out, per currency, and the play key). Every action says what's happening and ends with a link to the
// transaction. PLAN 16: the play key (lib/playkey.ts) is the player; the wallet only signs the sign-in message and
// plain transfers into the play key, so Phantom never sees a transaction it can't test-run.
import { useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { WalletReadyState } from '@solana/wallet-adapter-base'
import { useWalletModal } from '@solana/wallet-adapter-react-ui'
import { DECIMALS, amount, type Currency } from './lib/currency'
import { Link } from './Link'
import { aliasFor } from './lib/names'
import { toUnits } from './lib/tx'
import { isMobileBrowser, walletBrowseLinks } from './lib/mobilewallet'
import type { Player } from './lib/usePlayer'
import type { Network } from './lib/game'
import { ADDS_PAUSED_NOTE, addsPaused } from './lib/addpause'

export function Status({ p }: { p: Player }) {
  const b = p.busy
  if (b.kind === 'idle') return null
  return (
    <p className={`txstatus ${b.kind}`} role="status" aria-live="polite">
      {b.kind === 'wallet' && <>Waiting for your wallet: {b.what}…</>}
      {b.kind === 'confirming' && <>Confirming: {b.what}…</>}
      {b.kind === 'done' && <>Done: {b.what}.{b.link && <> <a href={b.link} target="_blank" rel="noreferrer">See it on chain</a></>}</>}
      {b.kind === 'error' && <>{b.message}</>}
      {(b.kind === 'done' || b.kind === 'error') && <button className="txclose" aria-label="Dismiss" onClick={p.clearBusy}>×</button>}
    </p>
  )
}

const sol = (lamports: bigint) => amount(Number(lamports) / 1e9, 'SOL')

/** What the wallet will actually pay or get, in plain words, before it pops up. */
function costLine(p: Player, cur: Currency, text: string, adding: boolean): string | null {
  const units = toUnits(text, cur)
  if (!units || units <= 0n) return null
  const v = amount(Number(units) / (cur === 'SOL' ? 1e9 : 1e6), cur)
  if (!adding) {
    const top = p.outCost()
    return top > 0n ? `${v} lands in your wallet. Your wallet covers the ${p.feeSol} SOL transfer fee.` : `${v} lands in your wallet. The ${p.feeSol} SOL transfer fee comes from your play key.`
  }
  const plan = p.addCost(cur, units)
  if (!plan) return null
  const first = !p.money[cur].onRollup
  const fees = cur === 'SOL' ? plan.lamports - units : plan.lamports
  if (cur === 'SOL') {
    if (first) return `You pay ${sol(plan.lamports)}: ${v} into the game and ${sol(fees)} to set up your seat. What the set-up doesn't use stays in your play key.`
    return fees > 0n ? `You pay ${sol(plan.lamports)}: ${v} plus ${sol(fees)} for the ${p.feeSol} SOL transfer fee.` : `You pay ${v}. The ${p.feeSol} SOL transfer fee comes from your play key.`
  }
  return fees > 0n ? `You pay ${v} and ${sol(fees)} for fees${first ? ' and your seat' : ''}.` : `You pay ${v}. The fees come from your play key.`
}

/** The play key: who it is, what it holds on Solana, and one button to send all of that home. */
function PlayKey({ p, working }: { p: Player; working: boolean }) {
  // tokens the play key holds on Solana (USDC on devnet, SKR on mainnet), each in its own unit
  const tokens = (['USDC', 'SKR'] as const).filter((c) => p.money[c].held > 0n)
  const worth = p.keyLamports > p.txFeeLamports || tokens.length > 0
  return (
    <div className="mp-key">
      <p>Your play key signs your bets, so no wallet popups. On Solana it holds <b className="mono">{sol(p.keyLamports)}</b>{tokens.map((c) => <span key={c}> and <b className="mono">{amount(Number(p.money[c].held) / 10 ** DECIMALS[c], c)}</b></span>)}.</p>
      {worth && <button className="mp-go ghost" disabled={working} onClick={() => void p.sendHome()}>Send it all to my wallet</button>}
      <p className="why">The key lives in this tab only. Signing in again brings it back. Anyone with it could spend your game money, so only sign in on app.twofaced.fun.</p>
    </div>
  )
}

function MoneyPanel({ p, cur, network, onClose }: { p: Player; cur: Currency; network: string; onClose: () => void }) {
  const { disconnect } = useWallet()
  const [inText, setIn] = useState('')
  const [outText, setOut] = useState('')
  const m = p.money[cur]
  const working = p.busy.kind === 'wallet' || p.busy.kind === 'confirming'
  const addCost = costLine(p, cur, inText, true)
  const outCost = costLine(p, cur, outText, false)
  return (
    <div className="moneypanel" role="dialog" aria-label={`Your ${cur}`}>
      <div className="mp-head">
        {p.address ? <Link to={{ page: 'player', wallet: p.address }} className="mp-me" onGo={onClose} title="Your profile: every round, won or lost">{aliasFor(p.address)} · profile</Link> : null}
        <span className="mono dim" data-playkey={p.address ?? ''} title="Your play key">{p.address ? `${p.address.slice(0, 4)}…${p.address.slice(-4)}` : ''}</span>
        <button className="txclose" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <div className="mp-bal">
        <div><span className="k">in play</span><b className="mono">{m.inPlay == null ? '…' : amount(m.inPlay, cur)}</b></div>
        <div><span className="k">in your wallet</span><b className="mono">{m.wallet == null ? '…' : amount(m.wallet, cur)}</b></div>
      </div>
      {p.parked.map((x) => (
        <div className="mp-parked" key={x.meta} role="alert">
          <p><b className="mono">{amount(x.amount, x.currency)}</b> did not reach the game. It is safe on Solana and only you can get it.</p>
          <button className="mp-go" disabled={working} onClick={() => void p.recover(x)}>Send it back to my wallet</button>
        </div>
      ))}
      {addsPaused(network as Network) ? <p className="mp-paused" role="note">{ADDS_PAUSED_NOTE}</p> : <>
        <form className="mp-row" onSubmit={(e) => { e.preventDefault(); void p.deposit(cur, inText) }}>
          <label><span className="k">Add {cur}</span><input inputMode="decimal" placeholder={cur === 'SOL' ? '0.05' : cur === 'SKR' ? '100' : '10'} value={inText} onChange={(e) => setIn(e.target.value)} /></label>
          <button className="mp-go" disabled={working || !inText}>Add</button>
        </form>
        {addCost && <p className="why">{addCost}</p>}
      </>}
      <form className="mp-row" onSubmit={(e) => { e.preventDefault(); void p.withdraw(cur, outText, false) }}>
        <label><span className="k">Take out</span><input inputMode="decimal" placeholder="amount" value={outText} onChange={(e) => setOut(e.target.value)} /></label>
        <button className="mp-go ghost" disabled={working || !outText || !m.onRollup}>Take out</button>
        <button type="button" className="mp-go ghost" disabled={working || !m.units} onClick={() => void p.withdraw(cur, '', true)}>All</button>
      </form>
      {outCost && <p className="why">{outCost}</p>}
      <p className="why">Take out any time, even with a bet riding. It lands in seconds{cur === 'SOL' ? ' as plain SOL' : ''}. After your first add, each add or take-out has a {p.feeSol} SOL transfer fee (MagicBlock's).</p>
      <PlayKey p={p} working={working} />
      {network !== 'mainnet' && <p className="why">Devnet. Need test SOL? <a href="https://faucet.solana.com" target="_blank" rel="noreferrer">faucet.solana.com</a></p>}
      <Status p={p} />
      <button className="mp-off" onClick={() => void disconnect()}>Disconnect</button>
    </div>
  )
}

/** On a phone with no wallet the browser can see: reopen this page inside the wallet app, where it connects. */
function OpenInWallet({ onClose }: { onClose: () => void }) {
  return (
    <div className="scrim" onClick={onClose}>
      <div className="open-in" role="dialog" aria-modal="true" aria-label="Open in your wallet app" onClick={(e) => e.stopPropagation()}>
        <p>Your phone's browser can't see your wallet. Open TWO FACED in your wallet app and connect there.</p>
        {walletBrowseLinks(window.location.href).map((w) => <a key={w.name} className="mp-go open-in-go" href={w.href}>Open in {w.name}</a>)}
        <button className="mp-off" onClick={onClose}>Cancel</button>
      </div>
    </div>
  )
}

export function WalletBar({ p, cur, network }: { p: Player; cur: Currency; network: string }) {
  const { connected, connecting, wallets } = useWallet()
  const { setVisible } = useWalletModal()
  const [open, setOpen] = useState(false)
  const [openIn, setOpenIn] = useState(false)
  // a wallet the page can reach (extension, wallet browser, or Android's Mobile Wallet Adapter) gets the normal list
  const reachable = wallets.some((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable)
  const connect = () => (!reachable && isMobileBrowser(navigator.userAgent, navigator.maxTouchPoints) ? setOpenIn(true) : setVisible(true))
  if (!connected) return (
    <>
      <button className="wallet" onClick={connect}>{connecting ? 'Connecting…' : 'Connect wallet'}</button>
      {openIn && <OpenInWallet onClose={() => setOpenIn(false)} />}
    </>
  )
  if (!p.signedIn) {
    return (
      <div className="signin">
        <button className="wallet" onClick={() => void p.signIn()} disabled={p.busy.kind === 'wallet'}>{p.busy.kind === 'wallet' ? 'Check your wallet…' : 'Sign in to play'}</button>
        <span className="why">You sign one message. It makes your play key. Nothing moves.</span>
        {(p.busy.kind === 'error' || p.busy.kind === 'done') && <Status p={p} />}
      </div>
    )
  }
  const m = p.money[cur]
  return (
    <div className="walletwrap">
      <button className="wallet on" aria-expanded={open} onClick={() => setOpen(!open)}>
        {m.inPlay == null ? '…' : amount(m.inPlay, cur, { short: true })} in play{p.parked.length > 0 && <span className="dot" aria-label="money to recover"> ●</span>} <span aria-hidden>{open ? '▾' : '▸'}</span>
      </button>
      {open && <MoneyPanel p={p} cur={cur} network={network} onClose={() => setOpen(false)} />}
    </div>
  )
}
