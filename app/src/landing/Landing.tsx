import { useEffect, useMemo, useRef, useState } from 'react'
import { useLive } from '../lib/useLive'
import { MARKET_NAMES, RESULT } from '../lib/consts'
import { sideWord } from '../lib/markets'
import { aliasFor } from '../lib/names'
import { recordOf } from '../lib/record'
import { Guide } from '../Help'
import { X_URL, heroTagParts, netTag } from '../lib/beta'
import { PauseNotice } from '../PauseNotice'
import { AndroidApp } from './AndroidApp'
import { createCity, SEATS, type City } from './city'
import { KIND_NAME, kindFor } from './characters'

export const appUrl = () => {
  const h = location.hostname
  if (h === 'twofaced.fun' || h === 'www.twofaced.fun') return 'https://app.twofaced.fun/'
  return '/app.html'
}
const stills = new URLSearchParams(location.search).has('stills')
const MIN_CROWD = 10
/** Seat order round a table: the first few people sit apart, not shoulder to shoulder. */
const SPREAD = [0, 3, 6, 2, 5, 1, 4]

/** Passers-by so the city is never empty when the tables are quiet (no name card on them). */
const EXTRAS = Array.from({ length: MIN_CROWD }, (_, i) => `extra-${i}-${'x'.repeat(30)}`)

export function Landing() {
  const { state, connected } = useLive()
  const [tagMain, tagBeta] = heroTagParts(state?.network)
  const canvas = useRef<HTMLCanvasElement>(null)
  const city = useRef<City | null>(null)
  const [tip, setTip] = useState<{ x: number; y: number; wallet: string } | null>(null)
  const [guide, setGuide] = useState(false)
  const [more, setMore] = useState(false)
  const [ticker, setTicker] = useState<string | null>(null)
  const seen = useRef<Set<string> | null>(null)

  useEffect(() => {
    if (!canvas.current) return
    city.current = createCity(canvas.current, { mobile: matchMedia('(max-width: 760px)').matches, stills })
    ;(window as any).__city = city.current
    return () => city.current?.dispose()
  }, [])

  // everyone at an open or running table; the first few of each open round stand at that market's card table
  const people = useMemo(() => {
    // one card table per market; its SOL and USDC rounds share the 7 seats, first come first seated
    const seats = new Map<string, { table: number; seat: number }>()
    const taken = new Map<number, number>()
    for (const r of state?.rounds ?? []) {
      if (r.status !== 'open') continue
      for (const p of r.players) {
        const k = taken.get(r.market) ?? 0
        if (k >= SEATS) break
        if (seats.has(p.wallet)) continue
        seats.set(p.wallet, { table: r.market, seat: SPREAD[k] })
        taken.set(r.market, k + 1)
      }
    }
    const live = [...new Set(state?.rounds.filter((r) => r.status === 'open' || r.status === 'locked').flatMap((r) => r.players.map((p) => p.wallet)) ?? [])]
    return live.slice(0, 48).map((wallet) => ({ wallet, ...seats.get(wallet) }))
  }, [state?.rounds])
  const players = people.map((p) => p.wallet)

  useEffect(() => {
    if (!city.current || !state) return
    const extras = players.length < MIN_CROWD ? EXTRAS.slice(0, MIN_CROWD - players.length).map((w) => ({ wallet: w, extra: true })) : []
    city.current.setPeople([...people, ...extras])
    ;(window as any).__ready = true
  }, [people, state])

  // reveals: flash the bluffers who are walking the city, and say what happened
  useEffect(() => {
    if (!state) return
    const keys = state.reveals.map((r) => `${r.slotId}:${r.round}`)
    if (!seen.current) { seen.current = new Set(keys); return }
    for (const r of state.reveals) {
      const k = `${r.slotId}:${r.round}`
      if (seen.current.has(k)) continue
      seen.current.add(k)
      if (r.result === RESULT.VOID || r.players.length < 2) continue
      const liars = r.players.filter((p) => p.call !== p.realSide)
      city.current?.flash(liars.map((p) => p.wallet))
      setTicker(`${MARKET_NAMES[r.market]} · ${sideWord(r.market, r.result)} WON · ${liars.length} of ${r.players.length} were lying`)
    }
  }, [state?.reveals])

  useEffect(() => { if (!ticker) return; const t = setTimeout(() => setTicker(null), 9000); return () => clearTimeout(t) }, [ticker])

  const show = (e: React.PointerEvent) => {
    const w = city.current?.pick(e.clientX, e.clientY)
    setTip(w && !w.startsWith('extra-') ? { x: e.clientX, y: e.clientY, wallet: w } : null)
  }
  // hover shows a name card (mouse); a tap shows it too, but a drag only turns the camera
  const onMove = (e: React.PointerEvent) => { if (e.pointerType === 'mouse' && !e.buttons) show(e); else if (e.buttons) setTip(null) }
  const onUp = (e: React.PointerEvent) => { if (!city.current?.dragging()) show(e) }

  const atTables = players.length
  const openBets = state?.rounds.reduce((a, r) => a + (r.status === 'open' ? r.players.length : 0), 0) ?? 0
  const last = state?.reveals.find((r) => r.result !== RESULT.VOID && r.players.length > 1)
  const lastLine = last ? `${MARKET_NAMES[last.market]} · ${sideWord(last.market, last.result)} won · ${last.players.filter((p) => p.call !== p.realSide).length} of ${last.players.length} lying` : null
  const rec = tip ? recordOf(state?.profiles[tip.wallet]) : null

  return (
    <div className="lp">
      <canvas ref={canvas} className="lp-city" onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => setTip(null)} />

      <header className="lp-top">
        <a className="lp-mark" href="/" aria-label="TWO FACED"><span className="two">TWO</span><span className="faced">FACED</span></a>
        <nav>
          <button className="lp-link" onClick={() => setGuide(true)}>How to play</button>
          <a className="lp-link" href="/roadmap">Roadmap</a>
          <a className="lp-link" href="/litepaper">Litepaper</a>
          <a className="lp-link" href={X_URL} target="_blank" rel="noopener noreferrer">X</a>
          <a className="lp-launch" href={appUrl()}>Launch app</a>
        </nav>
      </header>

      <section className="lp-hero">
        <PauseNotice network={state?.network} variant="card" />
        <span className="lp-tag">{tagMain}{tagBeta && <span className="lp-nowrap"> · {tagBeta}</span>}</span>
        <h1>Say one thing.<br /><em>Bet another.</em></h1>
        <p id="lp-desc" className={`lp-desc ${more ? 'open' : ''}`}>Your call goes out to the whole table. Your real bet stays sealed until the round ends. Read the table right and you take the liars' winnings.</p>
        <div className="lp-cta">
          <a className="lp-launch big" href={appUrl()}>Launch app</a>
          <AndroidApp />
          <span className="lp-note">Everyone walking around down there is a real player at the tables right now. Tap one to see how honest they've been.</span>
        </div>
        <div className="lp-sub">
          <button className="lp-more" aria-expanded={more} aria-controls="lp-desc" onClick={() => setMore(!more)}>{more ? 'Less' : 'What is this?'}</button>
          <a className="lp-sublink" href="/litepaper">Litepaper</a>
          <a className="lp-sublink" href="/roadmap">Roadmap</a>
          <a className="lp-sublink" href={X_URL} target="_blank" rel="noopener noreferrer">X</a>
        </div>
      </section>
      <span className="lp-drag mono" aria-hidden>drag to look around</span>

      <footer className="lp-live mono" aria-live="polite">
        <span className={`dot ${connected ? 'on' : ''}`} />
        <span><b>{atTables}</b> at the tables</span>
        <span><b>{openBets}</b> {openBets === 1 ? 'bet' : 'bets'} open</span>
        {(ticker ?? lastLine) && <span className={`lp-tick ${ticker ? 'fresh' : ''}`}>{ticker ?? `last reveal: ${lastLine}`}</span>}
        <span className={`lp-net ${state?.network === 'mainnet' ? 'beta' : ''}`}>{netTag(state?.network)}</span>
      </footer>

      {tip && rec && (
        <div className="lp-tip" style={{ left: tip.x, top: tip.y }}>
          <b>{state?.handles[tip.wallet] ? `@${state.handles[tip.wallet]}` : aliasFor(tip.wallet)}</b>
          <span className="kind">{KIND_NAME[kindFor(tip.wallet)]}</span>
          <span className="rec">{rec.honest}{rec.reads ? ` · ${rec.reads}` : ''}</span>
        </div>
      )}
      {guide && <Guide network={state?.network} onClose={() => setGuide(false)} arenaHref={appUrl()} />}
    </div>
  )
}
