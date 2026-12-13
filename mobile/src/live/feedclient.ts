// The live feed on the phone: the same /api/live stream the server sends every player (a full state once, then only
// what changed each second), applied with the shared applyPatch. Plain code with the stream, timers and clock passed
// in, so Node can test it (feedclient.test.ts). The hook (useLive.ts) gives it react-native-sse.
import { applyPatch, type Patch } from '../../../app/src/lib/feed.ts'
import type { LiveState } from '../../../app/src/lib/game.ts'

export interface StreamLike {
  addEventListener(type: 'open' | 'message' | 'error', fn: (e: any) => void): void
  close(): void
}

export interface FeedDeps {
  url: string
  open: (url: string) => StreamLike
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (t: unknown) => void
  nowMs: () => number
  onState: (s: LiveState) => void
  onConnected: (on: boolean) => void
}

export const RECONNECT_MS = 2000
/** The server sends a message every second (each carries its clock). This long with nothing = the stream is dead, even
 * when it ended without an error (react-native-sse goes silent when a server restart ends the stream cleanly). */
export const QUIET_MS = 6000

export class FeedClient {
  private stream: StreamLike | null = null
  private timer: unknown = null
  private state: LiveState | null = null
  private offset = 0
  private stopped = false
  private lastHeard = 0
  constructor(private d: FeedDeps) {}

  /** Server time in seconds (the phone's clock plus the offset the last message showed). */
  now() { return this.d.nowMs() / 1000 + this.offset }

  start() {
    this.stopped = false
    const s = this.d.open(this.d.url)
    this.stream = s
    this.lastHeard = this.d.nowMs()
    s.addEventListener('open', () => { if (this.stream === s) this.d.onConnected(true) })
    s.addEventListener('message', (e) => {
      if (this.stream !== s) return
      this.lastHeard = this.d.nowMs()
      let p: Patch
      try { p = JSON.parse(String(e?.data)) } catch { return }
      if (typeof p?.now === 'number') this.offset = p.now - this.d.nowMs() / 1000
      this.state = applyPatch(this.state, p)
      this.d.onState(this.state)
    })
    s.addEventListener('error', () => { if (this.stream === s) this.drop() })
  }

  /** Called on the clock tick: a stream quiet for QUIET_MS is treated like one that errored. */
  check() {
    if (this.stream && !this.stopped && this.d.nowMs() - this.lastHeard > QUIET_MS) this.drop()
  }

  private drop() {
    const s = this.stream
    if (!s || this.stopped) return
    this.d.onConnected(false)
    s.close()
    this.stream = null
    this.timer = this.d.setTimer(() => { this.timer = null; if (!this.stopped) this.start() }, RECONNECT_MS)
  }

  stop() {
    this.stopped = true
    if (this.timer != null) this.d.clearTimer(this.timer)
    this.timer = null
    this.stream?.close()
  }
}
