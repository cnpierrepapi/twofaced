// The wallet corner (top right): Connect wallet -> Sign in to play -> your money in play, which opens the money panel
// (add / take out, per currency). Every action says what's happening and ends with a link to the transaction.
import { useState } from 'react'
import { useWallet } from '@solana/wallet-adapter-react'
import { useWalletModal } from '@solana/wallet-adapter-react-ui'
import { amount, type Currency } from './lib/currency'
import { Link } from './Link'
import { aliasFor } from './lib/names'
import type { Player } from './lib/usePlayer'

export function Status({ p }: { p: Player }) {
  const b = p.busy
  if (b.kind === 'idle') return null
  return (
    <p className={`txstatus ${b.kind}`} role="status" aria-live="polite">
      {b.kind === 'wallet' && <>Waiting for your wallet: {b.what}…</>}
      {b.kind === 'confirming' && <>Confirming: {b.what}…</>}
      {b.kind === 'done' && <>Done: {b.what}. <a href={b.link} target="_blank" rel="noreferrer">See it on chain</a></>}
      {b.kind === 'error' && <>{b.message}</>}
      {(b.kind === 'done' || b.kind === 'error') && <button className="txclose" aria-label="Dismiss" onClick={p.clearBusy}>×</button>}
    </p>
  )
}

/** What the wallet will actually pay or get, in plain words, before it pops up (fee included). */
function costLine(p: Player, cur: Currency, text: string, adding: boolean): string | null {
  const v = Number(text)
  if (!text || !Number.isFinite(v) || v <= 0) return null
  const firstAdd = adding && !p.money[cur].onRollup
  if (firstAdd) return `You pay ${amount(v, cur)}. No transfer fee on your first add.`
  const fee = p.feeSol
  if (adding) return cur === 'SOL' ? `You pay ${amount(v + fee, 'SOL')}: ${amount(v, 'SOL')} plus the ${fee} SOL transfer fee.` : `You pay ${amount(v, cur)} plus a ${fee} SOL transfer fee.`
  if (cur === 'SOL' && v <= fee) return `The ${fee} SOL transfer fee is more than ${amount(v, 'SOL')}. Take out more at once.`
  return `${amount(v, cur)} lands in your wallet. The ${fee} SOL transfer fee comes from your wallet.`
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
        <span className="mono dim">{p.address ? `${p.address.slice(0, 4)}…${p.address.slice(-4)}` : ''}</span>
        <button className="txclose" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <div className="mp-bal">
        <div><span className="k">in play</span><b className="mono">{m.inPlay == null ? '…' : amount(m.inPlay, cur)}</b></div>
        <div><span className="k">in your wallet</span><b className="mono">{m.wallet == null ? '…' : amount(m.wallet, cur)}</b></div>
      </div>
      {p.parked.map((x) => (
        <div className="mp-parked" key={x.meta} role="alert">
          <p><b className="mono">{amount(x.amount, x.currency)}</b> did not reach the game. It is safe on Solana and only your wallet can get it.</p>
          <button className="mp-go" disabled={working} onClick={() => void p.recover(x)}>Send it back to my wallet</button>
        </div>
      ))}
      <form className="mp-row" onSubmit={(e) => { e.preventDefault(); void p.deposit(cur, inText) }}>
        <label><span className="k">Add {cur}</span><input inputMode="decimal" placeholder={cur === 'SOL' ? '0.05' : '10'} value={inText} onChange={(e) => setIn(e.target.value)} /></label>
        <button className="mp-go" disabled={working || !inText}>Add</button>
      </form>
      {addCost && <p className="why">{addCost}</p>}
      {p.joined === false && <p className="why">Your first add also sets up your seat. One time, under 0.01 SOL.</p>}
      <form className="mp-row" onSubmit={(e) => { e.preventDefault(); void p.withdraw(cur, outText, false) }}>
        <label><span className="k">Take out</span><input inputMode="decimal" placeholder="amount" value={outText} onChange={(e) => setOut(e.target.value)} /></label>
        <button className="mp-go ghost" disabled={working || !outText || !m.onRollup}>Take out</button>
        <button type="button" className="mp-go ghost" disabled={working || !m.units} onClick={() => void p.withdraw(cur, '', true)}>All</button>
      </form>
      {outCost && <p className="why">{outCost}</p>}
      <p className="why">Take out any time, even with a bet riding. It lands in seconds{cur === 'SOL' ? ' as plain SOL' : ''}. After your first add, each add or take-out has a {p.feeSol} SOL transfer fee (MagicBlock's).</p>
      {network !== 'mainnet' && <p className="why">Devnet. Need test SOL? <a href="https://faucet.solana.com" target="_blank" rel="noreferrer">faucet.solana.com</a></p>}
      <Status p={p} />
      <button className="mp-off" onClick={() => void disconnect()}>Disconnect</button>
    </div>
  )
}

export function WalletBar({ p, cur, network }: { p: Player; cur: Currency; network: string }) {
  const { connected, connecting } = useWallet()
  const { setVisible } = useWalletModal()
  const [open, setOpen] = useState(false)
  if (!connected) return <button className="wallet" onClick={() => setVisible(true)}>{connecting ? 'Connecting…' : 'Connect wallet'}</button>
  if (!p.signedIn) {
    return (
      <div className="signin">
        <button className="wallet" onClick={() => void p.signIn()} disabled={p.busy.kind === 'wallet'}>{p.busy.kind === 'wallet' ? 'Check your wallet…' : 'Sign in to play'}</button>
        <span className="why">Proves the wallet is yours. It can't move funds.</span>
        {p.busy.kind === 'error' && <Status p={p} />}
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
