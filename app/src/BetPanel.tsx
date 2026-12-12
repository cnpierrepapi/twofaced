import { useState } from 'react'
import { EMPTY_BOX, shown, tapped, typed } from './lib/amountbox'
import { SIDE_DOWN, SIDE_UP } from './lib/game'
import { betFlow, type BetDraft } from './lib/betflow'
import { amount, type Currency } from './lib/currency'
import type { Player } from './lib/usePlayer'

const CHIPS: Record<Currency, number[]> = { USDC: [5, 10, 25, 100], SOL: [0.01, 0.05, 0.1, 0.5], SKR: [10, 25, 50, 100] }
/** The unit shown in the "other amount" box, and its name for screen readers. */
const UNIT: Record<Currency, { mark: string; spoken: string }> = { USDC: { mark: '$', spoken: 'dollars' }, SOL: { mark: 'SOL', spoken: 'SOL' }, SKR: { mark: 'SKR', spoken: 'SKR' } }
const LockIcon = () => (
  <svg width="10" height="11" viewBox="0 0 10 11" aria-hidden><rect x="1" y="5" width="8" height="6" rx="1" fill="currentColor" /><path d="M3 5V3.5a2 2 0 0 1 4 0V5" stroke="currentColor" strokeWidth="1.4" fill="none" /></svg>
)
type Sides = readonly [string, string]
const nameOf = (sides: Sides) => (s: number | null) => (s === SIDE_UP ? sides[0] : s === SIDE_DOWN ? sides[1] : '')

function SidePick({ value, onPick, label, sides }: { value: number | null; onPick: (s: number) => void; label: string; sides: Sides }) {
  return (
    <div className="pick" role="radiogroup" aria-label={label}>
      {[SIDE_UP, SIDE_DOWN].map((s) => (
        <button key={s} role="radio" aria-checked={value === s} className={`sidebtn ${s === SIDE_UP ? 'up' : 'down'} ${value === s ? 'on' : ''}`} onClick={() => onPick(s)}>
          {s === SIDE_UP ? `▲ ${sides[0]}` : `▼ ${sides[1]}`}
        </button>
      ))}
    </div>
  )
}

/**
 * Place your bluff, in order: 1 real side (hidden), 2 public call, 3 amount, 4 place.
 * Each step opens once the one before it is done. Call-outs open after the bet is in.
 */
export function BetPanel({ player, bettingOpen, limits, currency, sides, onClose, onPlace }: {
  player: Player; bettingOpen: boolean; limits: { min: number; max: number }; currency: Currency; sides: Sides; onClose: () => void
  onPlace: (d: { call: number; real: number; text: string }) => void
}) {
  const [picks, setPicks] = useState<Omit<BetDraft, 'amount'>>({ real: null, call: null })
  const [box, setBox] = useState(EMPTY_BOX)
  const d: BetDraft = { ...picks, amount: box.amount }
  const name = nameOf(sides)
  // the amount exactly as typed (or the chip), so tiny amounts like 0.000000001 SOL go out exact
  const f0 = betFlow(d, { limits, wallet: !!player.address, bettingOpen, alreadyBet: false, currency })
  const inPlay = player.money[currency].inPlay
  const extra = f0.canPlace && !player.signedIn ? 'Sign in to play first (top right).'
    : f0.canPlace && inPlay != null && (d.amount ?? 0) > inPlay ? `You have ${amount(inPlay, currency)} in play. Add more first (top right).`
    : null
  const working = player.busy.kind === 'wallet' || player.busy.kind === 'confirming'
  const f = extra ? { ...f0, canPlace: false, reason: extra } : f0
  const chips = CHIPS[currency]
  const step = f.step === 'read' ? 5 : f.step
  const cls = (n: number) => `step ${step === n ? 'now' : step > n ? 'done' : 'later'}`
  return (
    <div className="betpanel">
      <div className={cls(1)}>
        <div className="step-head"><span className="n">1</span><b>Where your money really goes</b><span className="lock" title="Only you can see this"><LockIcon /> hidden</span></div>
        <SidePick label="Real side" sides={sides} value={d.real} onPick={(real) => setPicks({ ...picks, real })} />
      </div>
      <div className={cls(2)} aria-disabled={step < 2}>
        <div className="step-head"><span className="n">2</span><b>What you tell the table</b><span className="lock open">public</span></div>
        {step >= 2 && <SidePick label="Your call" sides={sides} value={d.call} onPick={(call) => setPicks({ ...picks, call })} />}
        {f.bluff != null && <p className={`verdict ${f.bluff ? 'v-bluff' : 'v-straight'}`}>{f.bluff ? `Bluffing: you'll say ${name(d.call)}, your money's on ${name(d.real)}.` : `Playing it straight: ${name(d.call)} both ways.`}</p>}
      </div>
      <div className={cls(3)} aria-disabled={step < 3}>
        <div className="step-head"><span className="n">3</span><b>How much</b><span className="lock">{Number.isFinite(limits.max) ? `${amount(limits.min, currency)} to ${amount(limits.max, currency)}` : `any amount, in ${currency}`}</span></div>
        {step >= 3 && (
          <div className="amount">
            {chips.filter((c) => c <= limits.max).map((c) => (
              <button key={c} className={`chip ${d.amount === c ? 'on' : ''}`} onClick={() => setBox(tapped(c))}>{amount(c, currency, { short: true })}</button>
            ))}
            <label className="custom"><span>{UNIT[currency].mark}</span><input inputMode="decimal" aria-label={`Amount in ${UNIT[currency].spoken}`} placeholder="other" value={shown(box)}
              onChange={(e) => setBox(typed(e.target.value))} /></label>
          </div>
        )}
      </div>
      <div className={cls(4)} aria-disabled={step < 4}>
        <div className="step-head"><span className="n">4</span><b>Place it</b></div>
        {step >= 3 && f.reason && <p className="why">{f.reason}</p>}
        {step === 4 && !f.reason && <p className="summary">{amount(d.amount ?? 0, currency)} on {name(d.real)}, hidden. The table sees {name(d.call)}.</p>}
        <div className="row">
          <button className="place" disabled={!f.canPlace || working} onClick={() => d.call != null && d.real != null && onPlace({ call: d.call, real: d.real, text: box.text })}>{working ? 'Check your wallet…' : 'Place your bluff'}</button>
          <button className="cancel" onClick={onClose}>Cancel</button>
        </div>
      </div>
      <div className="step later next">
        <div className="step-head"><span className="n">5</span><b>Read the table</b></div>
        <p className="why">Once your bet is in, LIAR and HONEST open up on everyone else's row. You get 3.</p>
      </div>
    </div>
  )
}
