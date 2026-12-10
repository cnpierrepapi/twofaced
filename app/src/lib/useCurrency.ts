// Which tables you're looking at: SOL (the main currency, his call 5 Dec), SKR (mainnet) or USDC (devnet). Kept in the
// link (?c=skr / ?c=usdc) so a
// shared link opens on the same tables, and remembered on this device. Every page follows the same choice.
import { useEffect, useState } from 'react'
import { CURRENCIES, parseCurrency, type Currency } from './currency'

const KEY = 'tf-currency'
const EVENT = 'tf-currency'

function current(): Currency {
  if (typeof window === 'undefined') return 'SOL'
  const q = new URLSearchParams(window.location.search).get('c')
  if (q) return parseCurrency(q)
  try { return parseCurrency(window.localStorage.getItem(KEY)) } catch { return 'SOL' }
}

/** `options` = the currencies this network has tables in (mainnet: SOL only, 7 Dec); a choice it doesn't have shows the first. */
export function useCurrency(options: Currency[] = CURRENCIES): [Currency, (c: Currency) => void] {
  const [picked, setC] = useState<Currency>(current)
  const c = options.includes(picked) ? picked : options[0]
  useEffect(() => {
    const sync = () => setC(current())
    window.addEventListener(EVENT, sync)
    window.addEventListener('popstate', sync)
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('popstate', sync) }
  }, [])
  const set = (next: Currency) => {
    try { window.localStorage.setItem(KEY, next) } catch { /* private mode */ }
    const q = new URLSearchParams(window.location.search)
    if (next === 'SOL') q.delete('c'); else q.set('c', next.toLowerCase())
    const s = q.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${s ? `?${s}` : ''}`)
    window.dispatchEvent(new Event(EVENT))
  }
  return [c, set]
}

/** The currency switch (SOL | SKR on mainnet, SOL | USDC on devnet). */
export const CURRENCY_LABEL: Record<Currency, string> = { SOL: 'SOL', USDC: 'USDC', SKR: 'SKR' }
