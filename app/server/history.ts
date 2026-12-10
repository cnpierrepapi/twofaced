// Round history in SQLite (node:sqlite, built into Node 22+, so no native build). Lives on the web volume next to
// reveals.jsonl. Every revealed round goes in once (key = slot:round): the full reveal as JSON for the round page,
// plus flat bets and call-outs tables for the stats and the exports.
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { RevealView } from '../src/lib/game.ts'
import type { Facts } from '../src/lib/markets.ts'
import { rowsOf, roundKey, type BetRow, type ChallengeRow, type Dataset, type RoundRow } from '../src/lib/stats.ts'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS rounds (
  key TEXT PRIMARY KEY, slot_id INTEGER, market INTEGER, round INTEGER, result INTEGER, settled_at INTEGER,
  line INTEGER, lock_a INTEGER, lock_b INTEGER, close_a INTEGER, close_b INTEGER, subject TEXT, void_reason INTEGER,
  visible_up REAL, visible_down REAL, real_up REAL, real_down REAL, fee REAL, players INTEGER,
  reveal TEXT NOT NULL, currency TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bets (
  key TEXT, seat INTEGER, settled_at INTEGER, market INTEGER, result INTEGER, wallet TEXT, call INTEGER, real_side INTEGER, amount REAL, payout REAL,
  currency TEXT NOT NULL, PRIMARY KEY (key, seat)
);
CREATE TABLE IF NOT EXISTS challenges (
  key TEXT, reader_seat INTEGER, idx INTEGER, settled_at INTEGER, market INTEGER, target_seat INTEGER, reader TEXT, target TEXT,
  says_lie INTEGER, right INTEGER, moved REAL, currency TEXT NOT NULL,
  PRIMARY KEY (key, reader_seat, idx)
);
CREATE INDEX IF NOT EXISTS bets_wallet ON bets (wallet, settled_at);
CREATE INDEX IF NOT EXISTS rounds_time ON rounds (settled_at);
`

export class HistoryStore {
  private db: DatabaseSync
  private cache: Dataset | null = null
  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
    // one file per network and season (index.ts): the CoinGecko season (devnet s3, 7 Dec) starts with this schema
    this.db.exec(SCHEMA)
  }
  close() { this.db.close() }

  /** Store one revealed round. false = it was already there (nothing changes). */
  ingest(r: RevealView): boolean {
    const key = roundKey(r.slotId, r.round)
    if (this.db.prepare('SELECT 1 FROM rounds WHERE key = ?').get(key)) return false
    const d = rowsOf(r)
    const x = d.rounds[0]
    this.db.exec('BEGIN')
    try {
      this.db.prepare(`INSERT INTO rounds (key, slot_id, market, round, result, settled_at, line, lock_a, lock_b, close_a, close_b, subject, void_reason,
        visible_up, visible_down, real_up, real_down, fee, players, reveal, currency) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        x.key, x.slotId, x.market, x.round, x.result, x.settledAt, x.line, x.lockA, x.lockB, x.closeA, x.closeB, x.subject, x.voidReason,
        x.visibleUp, x.visibleDown, x.realUp, x.realDown, x.fee, x.players, JSON.stringify(r), x.currency)
      const bet = this.db.prepare('INSERT INTO bets (key, seat, settled_at, market, result, wallet, call, real_side, amount, payout, currency) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      for (const b of d.bets) bet.run(b.key, b.seat, b.settledAt, b.market, b.result, b.wallet, b.call, b.realSide, b.amount, b.payout, b.currency)
      const ch = this.db.prepare('INSERT INTO challenges (key, reader_seat, idx, settled_at, market, target_seat, reader, target, says_lie, right, moved, currency) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      for (const c of d.challenges) ch.run(c.key, c.readerSeat, c.idx, c.settledAt, c.market, c.targetSeat, c.reader, c.target, c.saysLie ? 1 : 0, c.right ? 1 : 0, c.moved, c.currency)
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
    if (this.cache) for (const k of ['rounds', 'bets', 'challenges'] as const) (this.cache[k] as unknown[]).push(...d[k])
    return true
  }

  /** Load every reveal in a JSON-lines file (the web's reveals.jsonl). Returns how many were new. */
  importJsonl(file: string): number {
    if (!fs.existsSync(file)) return 0
    let added = 0
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue
      let r: RevealView
      try { r = JSON.parse(line) } catch { continue }
      if (!r || typeof r.slotId !== 'number' || !Array.isArray(r.players)) continue
      if (this.ingest(r)) added++
    }
    return added
  }

  /** Every row, kept in memory after the first read (new rounds are appended as they come in). */
  dataset(): Dataset {
    if (this.cache) return this.cache
    const rounds = (this.db.prepare('SELECT * FROM rounds ORDER BY settled_at').all() as any[]).map((r): RoundRow => ({
      key: r.key, slotId: r.slot_id, market: r.market, currency: r.currency, round: r.round, result: r.result, settledAt: r.settled_at,
      line: r.line, lockA: r.lock_a, lockB: r.lock_b, closeA: r.close_a, closeB: r.close_b, subject: r.subject, voidReason: r.void_reason,
      visibleUp: r.visible_up, visibleDown: r.visible_down, realUp: r.real_up, realDown: r.real_down, fee: r.fee, players: r.players,
    }))
    const bets = (this.db.prepare('SELECT * FROM bets ORDER BY settled_at, key, seat').all() as any[]).map(betRow)
    const challenges = (this.db.prepare('SELECT * FROM challenges ORDER BY settled_at, key, reader_seat, idx').all() as any[]).map((c): ChallengeRow => ({
      key: c.key, settledAt: c.settled_at, market: c.market, currency: c.currency, readerSeat: c.reader_seat, idx: c.idx, targetSeat: c.target_seat,
      reader: c.reader, target: c.target, saysLie: !!c.says_lie, right: !!c.right, moved: c.moved,
    }))
    this.cache = { rounds, bets, challenges }
    return this.cache
  }

  /** The full reveal of one round, as it was captured. */
  round(slotId: number, round: number): RevealView | null {
    const row = this.db.prepare('SELECT reveal FROM rounds WHERE key = ?').get(roundKey(slotId, round)) as { reveal: string } | undefined
    return row ? JSON.parse(row.reveal) : null
  }

  playerRounds(wallet: string, limit = 50): BetRow[] {
    return (this.db.prepare('SELECT * FROM bets WHERE wallet = ? ORDER BY settled_at DESC LIMIT ?').all(wallet, limit) as any[]).map(betRow)
  }

  recentRounds(limit = 50): RevealView[] {
    return (this.db.prepare('SELECT reveal FROM rounds ORDER BY settled_at DESC LIMIT ?').all(limit) as { reveal: string }[]).map((r) => JSON.parse(r.reveal))
  }
}

const betRow = (b: any): BetRow => ({ key: b.key, settledAt: b.settled_at, market: b.market, currency: b.currency, result: b.result, seat: b.seat, wallet: b.wallet, call: b.call, realSide: b.real_side, amount: b.amount, payout: b.payout })

const VOID_WORDS: Record<string, number> = { no_bets: 1, one_sided: 1, late_lock: 2, late_settle: 3, tie: 4, bad_data: 5 }
const DEFAULT_KEY = '11111111111111111111111111111111'
const hexOrNull = (h: unknown) => (typeof h === 'string' && /^[0-9a-f]{64}$/.test(h) && !/^0+$/.test(h) ? h : null)

/** The keeper's round_result event (7 Dec on: CoinGecko facts + seat detail) as a reveal. null when it has no seat detail. */
export function fromKeeperEvent(ev: any): RevealView | null {
  const d = ev?.detail
  if (!d || !Array.isArray(d.seats)) return null
  const num = (v: unknown) => Number(v ?? 0)
  const result = ev.result === 'up' ? 1 : ev.result === 'down' ? 2 : 3
  const facts: Facts = {
    line: num(ev.line), lockA: num(ev.lockA), lockB: num(ev.lockB), closeA: num(ev.closeA), closeB: num(ev.closeB),
    subject: ev.subject && ev.subject !== DEFAULT_KEY ? String(ev.subject) : null,
    closeTop: Array.isArray(ev.closeTop) ? ev.closeTop.map(String) : [],
    hashes: { open: hexOrNull(ev.hashes?.open), lock: hexOrNull(ev.hashes?.lock), close: hexOrNull(ev.hashes?.close) },
    voidReason: result === 3 ? VOID_WORDS[ev.voidReason] ?? 1 : 0,
  }
  return {
    slotId: ev.slotId, market: ev.market, currency: ev.currency === 'SOL' || ev.currency === 'SKR' ? ev.currency : 'USDC', round: ev.round, result, facts,
    visibleUp: d.visibleUp, visibleDown: d.visibleDown, realUp: d.realUp, realDown: d.realDown, fee: ev.fee, settledAt: ev.ts,
    players: d.seats.map((s: any) => ({
      wallet: s.wallet, call: s.call, paid: false, realSide: s.realSide, amount: s.amount, payout: s.payout, profit: s.payout - s.amount,
      challenges: s.challenges.map((c: any) => ({ target: c.target, saysLie: !!c.saysLie })),
      challengeRight: s.challenges.map((c: any) => !!c.right),
      challengeMoved: s.challenges.map((c: any) => c.moved),
    })),
  }
}
