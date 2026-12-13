// "Get the Android app" on the homepage: a button, and a small pop-up with the file and how to install it (the app comes
// from us, not a store, so Android asks one extra question). Hidden on iPhones and iPads.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ANDROID, deviceOf } from '../lib/android'
import { X_URL } from '../lib/beta'

export function AndroidApp() {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const device = deviceOf(navigator.userAgent, navigator.maxTouchPoints)
  if (device === 'ios') return null
  return (
    <>
      <button ref={button} className="lp-android" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <b>Get the Android app</b><span className="mono">beta · {ANDROID.size}</span>
      </button>
      {open && <Sheet computer={device === 'computer'} onClose={() => { setOpen(false); button.current?.focus() }} />}
    </>
  )
}

function Sheet({ computer, onClose }: { computer: boolean; onClose: () => void }) {
  const x = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    x.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  // outside the cream card, so the card's own text styles don't reach in
  return createPortal((
    <div className="scrim" onClick={onClose}>
      <div className="guide" role="dialog" aria-modal="true" aria-label="Get the Android app" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>On your phone</h2>
          <button ref={x} className="x" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <ol className="steps">
          <li><b>Download the file.</b> {computer ? 'Open twofaced.fun on your Android phone and tap this same button there.' : "Chrome says it might be harmful. It says that about any app file from outside the Play Store. Tap Download anyway, then open it."}</li>
          <li><b>Let Android install it.</b> It asks because the app comes from us and not the Play Store. Allow it, then tap Install.</li>
          <li><b>Connect your wallet.</b> You need a Solana wallet app on the same phone. Sign one message and you're at the tables.</li>
        </ol>
        <p className="stakes">It's a beta and the money is real, so start small. If something breaks on your phone, <a href={X_URL} target="_blank" rel="noopener noreferrer">tell us on X</a>.</p>
        <a className="go-arena" href={ANDROID.apk}>Download the APK</a>
        <p className="lp-apkinfo mono">v{ANDROID.version} · {ANDROID.size} · <a href={ANDROID.notes} target="_blank" rel="noopener noreferrer">what's in it</a></p>
      </div>
    </div>
  ), document.body)
}
