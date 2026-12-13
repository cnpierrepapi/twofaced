// The live tables for every screen: one stream for the whole app (LiveProvider), a server-time clock ticking every
// 250 ms for the countdowns, and "connected" for the live / reconnecting tag.
import { createContext, createElement, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import EventSource from 'react-native-sse'
import type { LiveState } from '../../../app/src/lib/game.ts'
import { FeedClient } from './feedclient'
import { LAB, SERVER } from '../config'

export interface Live { state: LiveState | null; connected: boolean; now: number }
const Ctx = createContext<Live>({ state: null, connected: false, now: Date.now() / 1000 })

export function LiveProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LiveState | null>(null)
  const [connected, setConnected] = useState(false)
  const [now, setNow] = useState(() => Date.now() / 1000)
  const client = useRef<FeedClient | null>(null)
  useEffect(() => {
    const c = new FeedClient({
      url: `${SERVER}/api/live`,
      // pollingInterval 0: react-native-sse reconnects on its own otherwise; FeedClient does it (2 s, one stream)
      open: (u) => new EventSource(u, { pollingInterval: 0, lineEndingCharacter: '\n' }) as any,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
      nowMs: () => Date.now(),
      onState: setState,
      onConnected: setConnected,
    })
    client.current = c
    c.start()
    // check the stream 4x a second, but redraw only when the shown second changes (countdowns are whole seconds):
    // 1 redraw a second instead of 4 saves battery and lets Android's accessibility tree settle
    // lab builds (CI only) tick every 5 s so Android's screen reader gets quiet moments to read the screen; the app
    // players install ticks every second
    const step = LAB ? 5 : 1
    const t = setInterval(() => { c.check(); const n = Math.floor(c.now() / step) * step; setNow((p) => (p === n ? p : n)) }, 250)
    return () => { c.stop(); clearInterval(t) }
  }, [])
  return createElement(Ctx.Provider, { value: { state, connected, now } }, children)
}

export const useLive = () => useContext(Ctx)
