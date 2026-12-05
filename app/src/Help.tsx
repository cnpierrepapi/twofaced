import { useEffect, useRef, useState } from 'react'
import { markGuideSeen, shouldShowGuide } from './lib/guide'

const store = () => (typeof window === 'undefined' ? undefined : window.localStorage)

/** The "How to play" button in the pinned top bar on every page, and the how-to-play guide it opens (also opens by itself on a first visit). */
export function Help() {
  const [open, setOpen] = useState(() => shouldShowGuide(store()))
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button ref={button} className="help-btn" aria-label="Help" aria-haspopup="dialog" onClick={() => setOpen(true)}><span className="q" aria-hidden>?</span><span className="help-word">How to play</span></button>
      {open && <Guide onClose={() => { setOpen(false); button.current?.focus() }} />}
    </>
  )
}

/** The how-to-play dialog on its own (the landing page opens it from its own button). */
export function Guide({ onClose }: { onClose: () => void }) {
  const closeBtn = useRef<HTMLButtonElement>(null)
  const open = true
  const close = () => {
    markGuideSeen(store())
    onClose()
  }

  useEffect(() => {
    if (!open) return
    closeBtn.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <>
      {open && (
        <div className="scrim" onClick={close}>
          <div className="guide" role="dialog" aria-modal="true" aria-label="How to play" onClick={(e) => e.stopPropagation()}>
            <header>
              <h2>How to play</h2>
              <button ref={closeBtn} className="x" aria-label="Close" onClick={close}>×</button>
            </header>
            <ol className="steps">
              <li><b>Pick where your money really goes.</b> UP or DOWN. Nobody sees it until the reveal.</li>
              <li><b>Pick what you tell the table.</b> Same side if you're playing it straight. The other side if you're bluffing. Everyone sees this one.</li>
              <li><b>Pick how much.</b> Any amount, no cap. SOL tables pay in SOL, USDC tables in USDC.</li>
              <li><b>Read the table.</b> Once your bet is in you get 3 call-outs. Hit LIAR or HONEST on anyone's call.</li>
              <li><b>The reveal.</b> The price locks, the round runs, then every real bet comes out. Winners split the pot.</li>
            </ol>
            <p className="stakes">Read someone right and you take a cut of their winnings. Read them wrong and they take a cut of yours. Only winnings move, never stakes.</p>
            <div className="faq">
              <details>
                <summary>What do LIAR and HONEST actually do?</summary>
                <p>LIAR says their money is on the other side of what they told the table. HONEST says it's on the same side. Both pay the same way: right read, you take a cut of their winnings. Wrong read, they take a cut of yours.</p>
                <p>If the person you read lost the round, there's nothing to take. It still counts toward your Read score though.</p>
              </details>
              <details>
                <summary>What can other people see?</summary>
                <p>Your call, your seat at the table, and who you called out. The bar shows calls weighted by the real money behind them, and it updates two bets at a time so no single bet gives itself away.</p>
                <p>Your real side and your amount stay sealed inside MagicBlock's private rollup until the round settles. Even we can't read them.</p>
              </details>
              <details>
                <summary>Why did I get my money back?</summary>
                <p>If nobody had money on the winning side, there's nobody to pay, so everyone gets their bet back. Same if the price closes exactly where it locked.</p>
              </details>
              <details>
                <summary>What are "honest 7 of 9" and "reads 3/5"?</summary>
                <p>Honest is how often a player's call matched their real bet, over every round they've played. Reads is how many of their call-outs landed. Both are public and live on chain.</p>
              </details>
              <details>
                <summary>How long is a round, and what's the fee?</summary>
                <p>Betting runs 15 minutes, then the price locks and the round runs another 30. A new round opens every 15 minutes on each market.</p>
                <p>The house takes 3% of the pot, and never more than the losing side put in.</p>
              </details>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
