// Round history in SQLite (node:sqlite, built into Node 22+, so no native build). Lives on the web volume next to
// reveals.jsonl. Every revealed round goes in once (key = slot:round): the full reveal as JSON for the round page,
// plus flat bets and call-outs tables for the stats and the exports.
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { RevealView } from '../src/lib/game.ts'
import { rowsOf, roundKey, type BetRow, type ChallengeRow, type Dataset, type RoundRow } from '../src/lib/stats.ts'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS rounds (
  key TEXT PRIMARY KEY, slot_id INTEGER, market INTEGER, round INTEGER, result INTEGER, settled_at INTEGER,
  lock_price REAL, close_price REAL, visible_up REAL, visible_down REAL, real_up REAL, real_down REAL, fee REAL, players INTEGER,
  reveal TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bets (
  key TEXT, seat INTEGER, settled_at INTEGER, market INTEGER, result INTEGER, wallet TEXT, call INTEGER, real_side INTEGER, amount REAL, payout REAL,
  PRIMARY KEY (key, seat)
);
CREATE TABLE IF NOT EXISTS challenges (
  key TEXT, reader_seat INTEGER, idx INTEGER, settled_at INTEGER, market INTEGER, target_seat INTEGER, reader TEXT, target TEXT,
  says_lie INTEGER, right INTEGER, moved REAL,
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
    this.db.exec(SCHEMA)
    // 5 Dec: SOL tables next to USDC tables. Files from before get the column; their rows are all USDC.
    for (const t of ['rounds', 'bets', 'challenges']) {
      const cols = (this.db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name)
      if (!cols.includes('currency')) this.db.exec(`ALTER TABLE ${t} ADD COLUMN currency TEXT NOT NULL DEFAULT 'USDC'`)
    }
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
      this.db.prepare(`INSERT INTO rounds (key, slot_id, market, round, result, settled_at, lock_price, close_price, visible_up, visible_down,
        real_up, real_down, fee, players, reveal, currency) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        x.key, x.slotId, x.market, x.round, x.result, x.settledAt, x.lockPrice, x.closePrice, x.visibleUp, x.visibleDown, x.realUp, x.realDown, x.fee, x.players, JSON.stringify(r), x.currency)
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
      key: r.key, slotId: r.slot_id, market: r.market, currency: r.currency ?? 'USDC', round: r.round, result: r.result, settledAt: r.settled_at, lockPrice: r.lock_price, closePrice: r.close_price,
      visibleUp: r.visible_up, visibleDown: r.visible_down, realUp: r.real_up, realDown: r.real_down, fee: r.fee, players: r.players,
    }))
    const bets = (this.db.prepare('SELECT * FROM bets ORDER BY settled_at, key, seat').all() as any[]).map(betRow)
    const challenges = (this.db.prepare('SELECT * FROM challenges ORDER BY settled_at, key, reader_seat, idx').all() as any[]).map((c): ChallengeRow => ({
      key: c.key, settledAt: c.settled_at, market: c.market, currency: c.currency ?? 'USDC', readerSeat: c.reader_seat, idx: c.idx, targetSeat: c.target_seat,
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

const betRow = (b: any): BetRow => ({ key: b.key, settledAt: b.settled_at, market: b.market, currency: b.currency ?? 'USDC', result: b.result, seat: b.seat, wallet: b.wallet, call: b.call, realSide: b.real_side, amount: b.amount, payout: b.payout })

/** The keeper's round_result event (with `detail`, from keeper-2 on) as a reveal. null when it has no seat detail. */
export function fromKeeperEvent(ev: any): RevealView | null {
  const d = ev?.detail
  if (!d || !Array.isArray(d.seats)) return null
  const px = (raw: unknown) => { const n = Number(raw ?? 0); return n === 0 ? null : n * 1e-8 }
  const result = ev.result === 'up' ? 1 : ev.result === 'down' ? 2 : 3
  return {
    slotId: ev.slotId, market: ev.market, currency: ev.currency === 'SOL' ? 'SOL' : 'USDC', round: ev.round, result, lockPrice: px(ev.lockPrice), closePrice: px(ev.closePrice),
    visibleUp: d.visibleUp, visibleDown: d.visibleDown, realUp: d.realUp, realDown: d.realDown, fee: ev.fee, settledAt: ev.ts,
    players: d.seats.map((s: any) => ({
      wallet: s.wallet, call: s.call, paid: false, realSide: s.realSide, amount: s.amount, payout: s.payout, profit: s.payout - s.amount,
      challenges: s.challenges.map((c: any) => ({ target: c.target, saysLie: !!c.saysLie })),
      challengeRight: s.challenges.map((c: any) => !!c.right),
      challengeMoved: s.challenges.map((c: any) => c.moved),
    })),
  }
}
