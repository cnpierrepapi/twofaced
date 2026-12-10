// The public stats API over the history store (tests in statsapi.test.ts).
//   GET /api/stats/leaderboard?window=24h|7d|all&currency=SOL|USDC|SKR   readers, poker faces, bluffers, bettors + baseline
//   GET /api/stats/player/<wallet>?window=...&currency=...            one player's numbers, ratings and recent rounds
//   Reading skill counts every round; money (bettors, bluffers, P&L) is one currency at a time (default SOL).
//   GET /api/stats/round/<slot>/<round>               one round's full reveal
//   GET /api/stats/markets?window=...                 honesty, bluff gap, calls vs money, honesty by hour
//   GET /api/export/{rounds,bets,challenges}.{csv,json}?since=<unix seconds>
//   GET /api/stats/history/<market>?currency=SOL|USDC|SKR  one market's rounds, newest first (up to 300)
// Results are cached for 30 s, and cleared whenever a new round comes in.
import { historyRow } from '../src/lib/profile.ts'
import { FLOORS, forCurrency, inWindow, leaderboards, marketStats, playerStats, ratings, type Dataset, type Rating } from '../src/lib/stats.ts'
import type { Currency } from '../src/lib/currency.ts'
import { MARKETS } from '../src/lib/markets.ts'
import { lockOf } from '../src/lib/roundname.ts'
import type { HistoryStore } from './history.ts'

export interface Reply { status: number; type: string; body: string }
const WINDOWS: Record<string, number> = { '24h': 86_400, '7d': 7 * 86_400, all: 0 }
const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const TTL_MS = 30_000

const ok = (body: unknown): Reply => ({ status: 200, type: 'application/json', body: JSON.stringify(body) })
const err = (status: number, error: string): Reply => ({ status, type: 'application/json', body: JSON.stringify({ error }) })

function csv(rows: Record<string, unknown>[], columns: string[]): string {
  const cell = (v: unknown) => { const s = v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? '1' : '0') : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  return [columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\n') + '\n'
}
const COLUMNS = {
  rounds: ['key', 'slotId', 'market', 'currency', 'round', 'result', 'settledAt', 'line', 'lockA', 'lockB', 'closeA', 'closeB', 'subject', 'voidReason', 'visibleUp', 'visibleDown', 'realUp', 'realDown', 'fee', 'players'],
  bets: ['key', 'settledAt', 'market', 'currency', 'result', 'seat', 'wallet', 'call', 'realSide', 'amount', 'payout'],
  challenges: ['key', 'settledAt', 'market', 'currency', 'readerSeat', 'idx', 'targetSeat', 'reader', 'target', 'saysLie', 'right', 'moved'],
} as const

export class StatsApi {
  private cache = new Map<string, { at: number; reply: Reply }>()
  private allRatings: Record<string, Rating> | null = null
  constructor(private store: HistoryStore, private handles: () => Record<string, string>, private now = () => Math.floor(Date.now() / 1000)) {}

  /** A new round came in: drop cached answers. */
  invalidate() { this.cache.clear(); this.allRatings = null }

  handle(url: URL): Reply | null {
    const p = url.pathname
    if (!p.startsWith('/api/stats/') && !p.startsWith('/api/export/')) return null
    const key = p + url.search
    const hit = this.cache.get(key)
    if (hit && Date.now() - hit.at < TTL_MS) return hit.reply
    const reply = this.route(url)
    if (reply.status === 200) {
      if (this.cache.size > 500) this.cache.clear()
      this.cache.set(key, { at: Date.now(), reply })
    }
    return reply
  }

  private ratings() { return (this.allRatings ??= ratings(this.store.dataset().challenges)) }

  private windowed(url: URL): { name: string; data: Dataset } | null {
    const name = url.searchParams.get('window') ?? 'all'
    if (!(name in WINDOWS)) return null
    const all = this.store.dataset()
    return { name, data: WINDOWS[name] ? inWindow(all, this.now() - WINDOWS[name]) : all }
  }

  private currency(url: URL): Currency | null {
    const c = (url.searchParams.get('currency') ?? 'SOL').toUpperCase()
    return c === 'SOL' || c === 'USDC' || c === 'SKR' ? c : null
  }

  private route(url: URL): Reply {
    const parts = url.pathname.split('/').filter(Boolean) // api, stats|export, ...
    if (parts[1] === 'export') return this.export(parts[2] ?? '', url)
    const what = parts[2]
    const currency = this.currency(url)
    if (!currency) return err(400, 'currency must be SOL, USDC or SKR')
    if (what === 'leaderboard') {
      const w = this.windowed(url)
      if (!w) return err(400, 'window must be 24h, 7d or all')
      const skill = leaderboards(w.data, 20, FLOORS, this.ratings())
      const money = leaderboards(forCurrency(w.data, currency), 20, FLOORS, this.ratings())
      return ok({ window: w.name, currency, floors: FLOORS, updatedAt: this.now(), ...skill, bluffers: money.bluffers, bettors: money.bettors, handles: this.handles() })
    }
    if (what === 'markets') {
      const w = this.windowed(url)
      if (!w) return err(400, 'window must be 24h, 7d or all')
      return ok({ window: w.name, markets: marketStats(w.data) })
    }
    if (what === 'player') {
      const wallet = parts[3] ?? ''
      if (!WALLET.test(wallet)) return err(400, 'not a wallet address')
      const w = this.windowed(url)
      if (!w) return err(400, 'window must be 24h, 7d or all')
      const { baseline, players } = playerStats(w.data)
      const mine = playerStats(forCurrency(w.data, currency)).players[wallet]
      const money = mine?.pnl ?? { total: 0, betting: 0, read: 0, face: 0 }
      const all = players[wallet]
      // skill from every round; money and volume from this currency only
      const stats = all ? { ...all, volume: mine?.volume ?? 0, pnl: money } : null
      // every round, newest first (up to 200): how it went, what settled it, and the call-outs both ways
      const recent = this.store.playerRounds(wallet, 200).flatMap((b) => {
        const v = this.store.round(...(b.key.split(':').map(Number) as [number, number]))
        const row = v ? historyRow(v, wallet) : null
        return row ? [{ ...row, face: b.call === b.realSide ? 'honest' : 'bluff', won: row.outcome === 'won' }] : []
      })
      return ok({ wallet, handle: this.handles()[wallet] ?? null, window: w.name, currency, floors: FLOORS, baseline, stats, money, rating: this.ratings()[wallet] ?? null, recent })
    }
    if (what === 'history') {
      // one market's rounds, newest first (his ask 8 Dec: a history panel on each market page)
      const market = Number(parts[3])
      if (!/^\d+$/.test(parts[3] ?? '') || !MARKETS[market]) return err(400, 'market must be 0 to 4')
      const data = this.store.dataset()
      const lying = new Map<string, number>()
      for (const b of data.bets) if (b.market === market && b.call !== b.realSide) lying.set(b.key, (lying.get(b.key) ?? 0) + 1)
      const rounds = data.rounds
        .filter((r) => r.market === market && r.currency === currency)
        .sort((a, b) => b.settledAt - a.settledAt)
        .slice(0, 300)
        .map((r) => ({
          slotId: r.slotId, round: r.round, market: r.market, settledAt: r.settledAt, lockTs: lockOf(r.market, r.settledAt),
          result: r.result, voidReason: r.voidReason, players: r.players, lying: lying.get(r.key) ?? 0,
          visibleUp: r.visibleUp, visibleDown: r.visibleDown, realUp: r.realUp, realDown: r.realDown,
        }))
      return ok({ market, currency, rounds })
    }
    if (what === 'round') {
      const slot = Number(parts[3]), round = Number(parts[4])
      if (!Number.isInteger(slot) || !Number.isInteger(round) || slot < 0 || round < 0) return err(400, 'round must be /round/<slot>/<round>')
      const reveal = this.store.round(slot, round)
      if (!reveal) return err(404, 'no such round (yet)')
      const vis = reveal.visibleUp + reveal.visibleDown, real = reveal.realUp + reveal.realDown
      const bluffGap = vis > 0 && real > 0 ? Math.abs(reveal.visibleUp / vis - reveal.realUp / real) : 0
      const names = this.handles()
      return ok({ reveal, bluffGap, handles: Object.fromEntries(reveal.players.filter((p) => names[p.wallet]).map((p) => [p.wallet, names[p.wallet]])) })
    }
    return err(404, 'not found')
  }

  private export(file: string, url: URL): Reply {
    const m = /^(rounds|bets|challenges)\.(csv|json)$/.exec(file)
    if (!m) return err(404, 'exports: rounds, bets or challenges, as .csv or .json')
    const since = Number(url.searchParams.get('since') ?? 0)
    if (!Number.isFinite(since) || since < 0) return err(400, 'since must be a unix time in seconds')
    const table = m[1] as keyof typeof COLUMNS
    const rows = (this.store.dataset()[table] as unknown as Record<string, unknown>[]).filter((r) => (r.settledAt as number) >= since)
    if (m[2] === 'json') return ok(rows)
    return { status: 200, type: 'text/csv; charset=utf-8', body: csv(rows, [...COLUMNS[table]]) }
  }
}
