import { useEffect, useState } from 'react'
import { postText, profileCardImage, profileShareUrl, roundCardImage, roundShareUrl, xIntent, type ShareCard } from './lib/sharecard'

/** The share sheet (his ask 9 Dec): the player's card, then Post on X, the phone's share menu with the picture, Save
 * image, Copy link. Opened only by the card's owner. The link carries the card, so X shows it under the post. */
export function ShareSheet({ card, onClose }: { card: ShareCard; onClose: () => void }) {
  const src = card.type === 'profile' ? profileCardImage(card) : roundCardImage(card)
  const link = card.type === 'profile' ? profileShareUrl(card.wallet) : roundShareUrl(card.slot, card.round, card.wallet)
  const text = postText(card)
  const file = card.type === 'profile' ? `twofaced-${card.name.replace(/\W+/g, '')}.png` : `twofaced-${card.slot}-${card.round}.png`
  const [img, setImg] = useState<'loading' | 'ok' | 'failed'>('loading')
  const [note, setNote] = useState('')
  const canShareFiles = typeof navigator !== 'undefined' && !!navigator.canShare && navigator.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const flash = (s: string) => { setNote(s); setTimeout(() => setNote(''), 2000) }
  const shareImage = async () => {
    try {
      const blob = await (await fetch(src)).blob()
      await navigator.share({ files: [new File([blob], file, { type: 'image/png' })], text: `${text} ${link}` })
    } catch (e: any) {
      if (e?.name !== 'AbortError') flash("Couldn't open the share menu. Try Save image.")
    }
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); flash('Link copied') } catch { flash("Couldn't copy. Long-press the picture to save it.") }
  }

  return (
    <div className="scrim" onClick={onClose}>
      <div className="landed sharesheet" role="dialog" aria-modal="true" aria-labelledby="sharesheet-title" onClick={(e) => e.stopPropagation()}>
        <button className="sharesheet-x" onClick={onClose} aria-label="Close">×</button>
        <h2 id="sharesheet-title">Your card</h2>
        <div className={`sharesheet-img ${img}`}>
          <img src={src} alt={text} width={1200} height={630} onLoad={() => setImg('ok')} onError={() => setImg('failed')} />
          {img === 'failed' && <p>The card didn't load. Try again in a minute.</p>}
        </div>
        <p className="sharesheet-text">{text}</p>
        <div className="sharesheet-acts">
          <a className="landed-ok sharesheet-x-post" href={xIntent(text, link)} target="_blank" rel="noopener noreferrer">Post on X</a>
          {canShareFiles && <button className="sharesheet-btn" onClick={shareImage}>Share image</button>}
          <a className="sharesheet-btn" href={src} download={file}>Save image</a>
          <button className="sharesheet-btn" onClick={copy}>Copy link</button>
        </div>
        <p className="sharesheet-note" aria-live="polite">{note}</p>
      </div>
    </div>
  )
}

/** "Share your card": a gold button that opens the sheet. `load` fetches the card when it isn't known up front. */
export function ShareCardButton({ card, load, className = 'sp-share sp-share-card' }: { card?: ShareCard | null; load?: () => Promise<ShareCard | null>; className?: string }) {
  const [open, setOpen] = useState<ShareCard | null>(null)
  const [busy, setBusy] = useState(false)
  const [miss, setMiss] = useState(false)
  if (!card && !load) return null
  return (
    <>
      <button className={className} disabled={busy} onClick={async () => {
        if (card) return setOpen(card)
        setBusy(true)
        try {
          const c = await load!()
          if (c) setOpen(c)
          else { setMiss(true); setTimeout(() => setMiss(false), 2500) }
        } finally { setBusy(false) }
      }}>{busy ? 'Getting your card…' : miss ? "Couldn't get your card. Try again." : 'Share your card'}</button>
      {open && <ShareSheet card={open} onClose={() => setOpen(null)} />}
    </>
  )
}
