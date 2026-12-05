// Abuse limits for the public web server: live-feed seats per visitor and in total, and a per-visitor rate
// limit for writes (handle claims).
import type http from 'node:http'

export class ConnLimiter {
  private open = new Map<string, number>()
  private total = 0
  constructor(private perIp: number, private max: number) {}
  count(ip: string) { return this.open.get(ip) ?? 0 }
  acquire(ip: string): boolean {
    if (this.total >= this.max || this.count(ip) >= this.perIp) return false
    this.open.set(ip, this.count(ip) + 1)
    this.total++
    return true
  }
  release(ip: string) {
    const n = this.count(ip)
    if (n <= 0) return
    if (n === 1) this.open.delete(ip); else this.open.set(ip, n - 1)
    this.total--
  }
}

/** Fixed-window limiter. Old windows are dropped as soon as a new one starts, so memory stays small. */
export class RateLimiter {
  private window = -1
  private hits = new Map<string, number>()
  constructor(private limit: number, private windowMs: number) {}
  size() { return this.hits.size }
  allow(key: string, nowMs = Date.now()): boolean {
    const w = Math.floor(nowMs / this.windowMs)
    if (w !== this.window) { this.window = w; this.hits.clear() }
    const n = (this.hits.get(key) ?? 0) + 1
    this.hits.set(key, n)
    return n <= this.limit
  }
}

export function clientIp(headers: http.IncomingHttpHeaders | Record<string, string | string[] | undefined>, socketIp: string | undefined): string {
  const xff = headers['x-forwarded-for']
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim()
  return first || socketIp || 'unknown'
}
