// The web's view of the keeper (7 Dec, PLAN 14c/14d): its live CoinGecko numbers (GET /markets on the keeper, read
// every 30 s) and its sealed proof files (GET /proof/...), passed through so "check it" links stay on our domain.
// The browser never talks to CoinGecko or to the keeper. Anything malformed is dropped, part by part.
import type { MarketsLive } from '../src/lib/markets.ts'
import { MARKETS } from '../src/lib/markets.ts'

const SOLANA_KEY = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
const obj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Pool names by address, most recently seen kept, oldest forgotten past `max`. */
export class PoolNames {
  private m = new Map<string, string>()
  constructor(private max = 500) {}
  add(address: string, name: string) {
    this.m.delete(address)
    this.m.set(address, name)
    while (this.m.size > this.max) this.m.delete(this.m.keys().next().value!)
  }
  all(): Record<string, string> { return Object.fromEntries(this.m) }
}

/** The keeper's /markets answer as the page needs it; null when the answer isn't an object at all. */
export function parseKeeperMarkets(json: unknown, names: PoolNames): MarketsLive | null {
  if (!obj(json) || !num(json.at)) return null
  const b = json.births
  const births = obj(b) && num(b.last15m) && num(b.last1h) && Array.isArray(b.rounds)
    ? {
        last15m: b.last15m, last1h: b.last1h,
        rounds: b.rounds.filter((r: any) => obj(r) && num(r.market) && num(r.lockTs) && num(r.end) && num(r.soFar))
          .map((r: any) => ({ market: r.market, lockTs: r.lockTs, end: r.end, soFar: r.soFar })),
      }
    : null
  const c = json.crown
  const crown = obj(c) && Array.isArray(c.top)
    ? {
        top: c.top.filter((t: any) => obj(t) && typeof t.address === 'string' && SOLANA_KEY.test(t.address) && typeof t.name === 'string')
          .map((t: any) => ({ address: t.address as string, name: (t.name as string).trim().slice(0, 60) })),
        // each open Crown round's champion, named when the round opened (his model 8 Dec)
        champions: (Array.isArray(c.champions) ? c.champions : [])
          .filter((t: any) => obj(t) && num(t.lockTs) && typeof t.address === 'string' && SOLANA_KEY.test(t.address))
          .map((t: any) => ({ lockTs: t.lockTs as number, address: t.address as string, name: typeof t.name === 'string' ? t.name.trim().slice(0, 60) : '' })),
      }
    : null
  for (const t of crown?.top ?? []) names.add(t.address, t.name)
  for (const t of crown?.champions ?? []) if (t.name) names.add(t.address, t.name)
  const r = json.race
  const race = obj(r) && num(r.a) && num(r.b) && r.a > 0 && r.b > 0 ? { a: r.a, b: r.b } : null
  // the SKR price next to the SKR tables (display only); change24h may be negative
  const p = obj(json.prices) ? json.prices.SKR : null
  const prices: MarketsLive['prices'] = obj(p) && num(p.usd) && p.usd > 0 && num(p.at)
    ? { SKR: { usd: p.usd, change24h: typeof p.change24h === 'number' && Number.isFinite(p.change24h) ? p.change24h : null, at: p.at } }
    : {}
  return { at: json.at, births, crown, race, prices, names: names.all() }
}

const PROOF_DIRS = new Set([...MARKETS.map((m) => m.key), 'batch'])
/** The keeper path behind a /proof link, or null: only /proof/<market or batch>/<64 lowercase hex>.json.gz. */
export function proofPath(pathname: string): string | null {
  const m = /^\/proof\/([a-z0-9_]+)\/([0-9a-f]{64})\.json\.gz$/.exec(pathname)
  return m && PROOF_DIRS.has(m[1] as any) ? pathname : null
}
