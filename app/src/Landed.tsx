import { useEffect, useRef } from 'react'
import { wantsConfetti, type Landed } from './lib/landed'

/** A short confetti burst on a canvas over the page (about 1.8 s), then it removes itself. */
export function burst(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return () => {}
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = (canvas.width = window.innerWidth * dpr)
  const h = (canvas.height = window.innerHeight * dpr)
  const colors = ['#ffcc4d', '#c6ff3d', '#ff3d8b', '#f2f0ea', '#5ec8ff']
  const parts = Array.from({ length: 140 }, () => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.6
    const speed = (8 + Math.random() * 10) * dpr
    return {
      x: w / 2 + (Math.random() - 0.5) * w * 0.2, y: h * 0.62,
      vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      size: (5 + Math.random() * 6) * dpr, spin: Math.random() * Math.PI, vspin: (Math.random() - 0.5) * 0.4,
      color: colors[Math.floor(Math.random() * colors.length)],
    }
  })
  const start = performance.now()
  let raf = 0
  const frame = (t: number) => {
    const age = t - start
    ctx.clearRect(0, 0, w, h)
    for (const p of parts) {
      p.vy += 0.35 * dpr; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.spin += p.vspin
      ctx.save()
      ctx.globalAlpha = Math.max(0, 1 - age / 1800)
      ctx.translate(p.x, p.y); ctx.rotate(p.spin)
      ctx.fillStyle = p.color
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2)
      ctx.restore()
    }
    if (age < 1800) raf = requestAnimationFrame(frame)
    else ctx.clearRect(0, 0, w, h)
  }
  raf = requestAnimationFrame(frame)
  return () => cancelAnimationFrame(raf)
}

/** "Your bet is in" / "You called X a LIAR": shown once the transaction lands. Got it, Escape or a click outside closes. */
export function LandedDialog({ landed, onClose }: { landed: Landed | null; onClose: () => void }) {
  const ok = useRef<HTMLButtonElement>(null)
  // the page re-renders every second (round clocks): keep the latest onClose without restarting the effect
  const close = useRef(onClose)
  close.current = onClose
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!landed) return
    ok.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current() }
    window.addEventListener('keydown', onKey)
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const stop = canvas.current && wantsConfetti(reduce) ? burst(canvas.current) : () => {}
    return () => { window.removeEventListener('keydown', onKey); stop() }
  }, [landed])
  if (!landed) return null
  return (
    <div className="scrim landed-scrim" onClick={onClose}>
      {/* between the dark backdrop and the card, so it flies around the words, not over them */}
      <canvas ref={canvas} className="confetti" aria-hidden />
      <div className="landed" role="dialog" aria-modal="true" aria-labelledby="landed-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="landed-title">{landed.title}</h2>
        {landed.body.map((line) => <p key={line}>{line}</p>)}
        <button ref={ok} className="landed-ok" onClick={onClose}>Got it</button>
      </div>
    </div>
  )
}
