import { useEffect, useRef, useState } from 'react'
import type { LiveState } from './game'

/** The server's live feed, plus a clock that follows the server's (so a slow PC clock can't break countdowns). */
export function useLive() {
  const [state, setState] = useState<LiveState | null>(null)
  const [connected, setConnected] = useState(false)
  const offset = useRef(0)
  const [now, setNow] = useState(() => Date.now() / 1000)

  useEffect(() => {
    let es: EventSource | null = null
    let retry: number | undefined
    const open = () => {
      es = new EventSource('/api/live')
      es.onopen = () => setConnected(true)
      es.onmessage = (m) => {
        const s = JSON.parse(m.data) as LiveState
        offset.current = s.now - Date.now() / 1000
        setState(s)
      }
      es.onerror = () => {
        setConnected(false)
        es?.close()
        retry = window.setTimeout(open, 2000)
      }
    }
    open()
    const t = window.setInterval(() => setNow(Date.now() / 1000 + offset.current), 250)
    return () => { es?.close(); window.clearInterval(t); window.clearTimeout(retry) }
  }, [])

  return { state, connected, now }
}
