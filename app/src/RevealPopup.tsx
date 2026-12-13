import { useEffect, useRef, useState } from 'react'
import { revealCard, inDigestWindow, digestReady, digestLines, DIGEST_WINDOW, type RevealCard } from './lib/revealpop'
import { burst } from './Landed'
import { wantsConfetti } from './lib/landed'
import { Link } from './Link'
import type { LiveState, RevealView } from './lib/game'
import { roundCard, type RoundCard } from './lib/sharecard'
import { ShareSheet } from './ShareSheet'
import { CgCredit } from './Market'

/** share = your share card for that round (a win), when you played it */
type Pop = { kind: 'one'; card: RevealCard; share: RoundCard | null } | { kind: 'digest'; lines: string[] }
const keyOf = (v: RevealView) => `${v.slotId}:${v.round}`
const CLOSE_AFTER_MS = 20_000

/** The reveal popup (his ask 8 Dec): one after each round with players closes, or one digest of all five markets at
 * the top of the hour. `only` = a market id on that market's own page (single popups for it alone; the digest shows
 * everywhere). Closes by itself after 20 s; a new reveal replaces it. Never takes keyboard focus, and waits while
 * someone is typing, so it can't pull you out of a bet. */
export function RevealPopup({ state, me, only }: { state: LiveState | null; me: string | null; only: number | null }) {
  const seen = useRef<Set<string> | null>(null)
  const digestHour = useRef(-1)
  const [pop, setPop] = useState<Pop | null>(null)
  const [sharing, setSharing] = useState<RoundCard | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!state) return
    const now = state.now > 0 ? state.now : Math.floor(Date.now() / 1000)
    if (!seen.current) { seen.current = new Set(state.reveals.map(keyOf)); return } // nothing pops for old rounds on load
    const fresh = state.reveals.filter((v) => !seen.current!.has(keyOf(v)))
    const typing = typeof document !== 'undefined' && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')
    if (typing) return // try again on the next update, once they're done typing
    fresh.forEach((v) => seen.current!.add(keyOf(v)))
    const hour = now - (now % 3600)
    // the digest: gathered over the first 6.5 min of the hour, shown once (a little grace after the window)
    if (digestHour.current !== hour && now - hour < DIGEST_WINDOW + 120 && digestReady(state.reveals, now)) {
      const thisHour = state.reveals.filter((v) => v.settledAt >= hour)
      if (thisHour.some((v) => v.players.length > 0)) { digestHour.current = hour; setPop({ kind: 'digest', lines: digestLines(state.reveals, now) }); return }
    }
    if (inDigestWindow(now)) return // singles wait for the digest
    const single = fresh.filter((v) => v.players.length > 0 && (only === null || v.market === only)).sort((a, b) => b.settledAt - a.settledAt)[0]
    if (single) setPop({ kind: 'one', card: revealCard(single, me, state.handles, state.markets?.names ?? {}), share: me ? roundCard(single, me, state.handles) : null })
  }, [state, me, only])

  useEffect(() => {
    if (!pop) return
    const t = setTimeout(() => setPop(null), CLOSE_AFTER_MS)
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPop(null) }
    window.addEventListener('keydown', onKey)
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const stop = pop.kind === 'one' && pop.card.won && canvas.current && wantsConfetti(reduce) ? burst(canvas.current) : () => {}
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); stop() }
  }, [pop])

  if (!pop) return sharing ? <ShareSheet card={sharing} onClose={() => setSharing(null)} /> : null
  const close = () => setPop(null)
  return (
    <div className="scrim reveal-scrim" onClick={close}>
      <canvas ref={canvas} className="confetti" aria-hidden />
      <div className="landed revealpop" role="dialog" aria-modal="false" aria-labelledby="revealpop-title" aria-live="polite" onClick={(e) => e.stopPropagation()}>
        {pop.kind === 'one' ? (
          <>
            <h2 id="revealpop-title">{pop.card.title}</h2>
            {pop.card.lines.map((line) => <p key={line}>{line}</p>)}
            <CgCredit />
            {pop.card.you && <p className={`revealpop-you ${pop.card.won ? 'won' : ''}`}>{pop.card.you}</p>}
            {pop.share && <button className="landed-ok revealpop-share" onClick={() => { setSharing(pop.share); setPop(null) }}>Share your card</button>}
            <div className="revealpop-acts">
              <Link to={{ page: 'round', slot: pop.card.slot, round: pop.card.round }} className="revealpop-link">See the round</Link>
              <button className="landed-ok" onClick={close}>Got it</button>
            </div>
          </>
        ) : (
          <>
            <h2 id="revealpop-title">The hour's reveals</h2>
            <ul className="digest">{pop.lines.map((line) => { const i = line.indexOf(':'); return <li key={line}><b>{line.slice(0, i + 1)}</b>{line.slice(i + 1)}</li> })}</ul>
            <CgCredit />
            <button className="landed-ok" onClick={close}>Got it</button>
          </>
        )}
        <span className="revealpop-timer" aria-hidden />
      </div>
    </div>
  )
}
