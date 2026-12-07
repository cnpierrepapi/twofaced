// The data layer's maths: turns revealed rounds into per-player and per-market numbers that treat reading people
// as a skill you can measure. Pure functions (tests in stats.test.ts); the server feeds them rows from SQLite.
//
// The ideas, in plain words:
// - A bluff is a public call that differs from the real (hidden) side.
// - Read accuracy is how often your call-outs were right. On its own it says little: if 80% of calls are honest,
//   someone who always says "honest" is right 80% of the time with zero skill. So the read EDGE is accuracy minus
//   that no-skill baseline (the most common answer in the same window).
// - Poker face is the mirror: how often the people reading you got it wrong, against how often readers are wrong
//   in general.
// - Every rate comes with a 95% interval (Wilson) and a sample floor. Below the floor we show the count only.
//   Leaderboards rank by the low end of the interval, so ten lucky reads can't beat a long, good record.
// - Money is split three ways: betting (the round itself), reading (call-outs you made), face (call-outs on you).
// - Ratings: every call-out is a duel between the reader's reading rating and the target's poker-face rating (Elo).
import type { RevealView } from './game.ts'
import type { Currency } from './currency.ts'
import { RESULT } from './consts.ts'

export interface RoundRow {
  key: string; slotId: number; market: number; currency: Currency; round: number; result: number; settledAt: number
  /** what settled it (see markets.ts Facts) */
  line: number; lockA: number; lockB: number; closeA: number; closeB: number; subject: string | null; voidReason: number
  visibleUp: number; visibleDown: number; realUp: number; realDown: number; fee: number; players: number
}
export interface BetRow { key: string; settledAt: number; market: number; currency: Currency; result: number; seat: number; wallet: string; call: number; realSide: number; amount: number; payout: number }
export interface ChallengeRow {
  key: string; settledAt: number; market: number; currency: Currency; readerSeat: number; idx: number; targetSeat: number
  reader: string; target: string; saysLie: boolean; right: boolean; moved: number
}
export interface Dataset { rounds: RoundRow[]; bets: BetRow[]; challenges: ChallengeRow[] }

/** Minimum samples before a rate is shown or ranked. */
export const FLOORS = { rounds: 10, reads: 10, readAt: 10 }

export const roundKey = (slotId: number, round: number) => `${slotId}:${round}`

export function rowsOf(r: RevealView): Dataset {
  const key = roundKey(r.slotId, r.round)
  const currency: Currency = r.currency ?? 'USDC' // reveals saved before 5 Dec are all USDC
  const base = { key, settledAt: r.settledAt, market: r.market, currency }
  return {
    rounds: [{
      key, slotId: r.slotId, market: r.market, currency, round: r.round, result: r.result, settledAt: r.settledAt,
      line: r.facts.line, lockA: r.facts.lockA, lockB: r.facts.lockB, closeA: r.facts.closeA, closeB: r.facts.closeB, subject: r.facts.subject, voidReason: r.facts.voidReason,
      visibleUp: r.visibleUp, visibleDown: r.visibleDown, realUp: r.realUp, realDown: r.realDown, fee: r.fee, players: r.players.length,
    }],
    bets: r.players.map((p, seat) => ({ ...base, result: r.result, seat, wallet: p.wallet, call: p.call, realSide: p.realSide, amount: p.amount, payout: p.payout })),
    challenges: r.players.flatMap((p, seat) => p.challenges.map((c, idx) => ({
      ...base, readerSeat: seat, idx, targetSeat: c.target, reader: p.wallet, target: r.players[c.target]?.wallet ?? '?',
      saysLie: c.saysLie, right: !!p.challengeRight[idx], moved: p.challengeMoved[idx] ?? 0,
    }))),
  }
}

/** Only one currency's rounds, bets and call-outs (money is never added across currencies). */
export function forCurrency(d: Dataset, c: Currency): Dataset {
  return { rounds: d.rounds.filter((r) => r.currency === c), bets: d.bets.filter((b) => b.currency === c), challenges: d.challenges.filter((x) => x.currency === c) }
}

export function inWindow(d: Dataset, since: number): Dataset {
  return { rounds: d.rounds.filter((r) => r.settledAt >= since), bets: d.bets.filter((b) => b.settledAt >= since), challenges: d.challenges.filter((c) => c.settledAt >= since) }
}

// ------------------------------------------------------------------ intervals

export function wilson(k: number, n: number, z = 1.96): { p: number; lo: number; hi: number } | null {
  if (n <= 0) return null
  const p = k / n, z2 = z * z
  const mid = (p + z2 / (2 * n)) / (1 + z2 / n)
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n)
  return { p, lo: Math.max(0, mid - half), hi: Math.min(1, mid + half) }
}

export interface Rate { k: number; n: number; p: number | null; lo: number | null; hi: number | null; enough: boolean }
function rate(k: number, n: number, floor: number): Rate {
  const w = wilson(k, n)
  return { k, n, p: w?.p ?? null, lo: w?.lo ?? null, hi: w?.hi ?? null, enough: n >= floor }
}
export interface Edge { value: number; lo: number; hi: number }
const edge = (r: Rate, baseline: number): Edge | null => (r.enough && r.p !== null ? { value: r.p - baseline, lo: r.lo! - baseline, hi: r.hi! - baseline } : null)

// ------------------------------------------------------------------ players

export interface Baseline {
  /** Share of all calls in the window that were honest. */
  honestShare: number
  /** What a reader with no skill gets right by always giving the most common answer. */
  noSkillRead: number
  /** How often call-outs were right, across everyone. */
  readerAccuracy: number
}
export interface PlayerStats {
  wallet: string
  rounds: number
  volume: number
  bluffs: number
  bluffsWon: number
  honest: Rate
  reads: Rate | null
  readEdge: Edge | null
  /** As a target: k = readers who got you wrong, n = times you were called out. */
  fooled: Rate | null
  faceEdge: Edge | null
  pnl: { total: number; betting: number; read: number; face: number }
}

const won = (side: number, result: number) => (result === RESULT.UP || result === RESULT.DOWN) && side === result

export function playerStats(d: Dataset, floors = FLOORS): { baseline: Baseline; players: Record<string, PlayerStats> } {
  const players: Record<string, PlayerStats> = {}
  const get = (w: string) => (players[w] ??= {
    wallet: w, rounds: 0, volume: 0, bluffs: 0, bluffsWon: 0, honest: rate(0, 0, floors.rounds), reads: null, readEdge: null, fooled: null, faceEdge: null,
    pnl: { total: 0, betting: 0, read: 0, face: 0 },
  })
  const honestK: Record<string, number> = {}
  let honestAll = 0
  for (const b of d.bets) {
    const p = get(b.wallet)
    p.rounds++
    p.volume += b.amount
    p.pnl.total += b.payout - b.amount
    if (b.call === b.realSide) { honestAll++; honestK[b.wallet] = (honestK[b.wallet] ?? 0) + 1 } else {
      p.bluffs++
      if (won(b.realSide, b.result)) p.bluffsWon++
    }
  }
  const readK: Record<string, number> = {}, readN: Record<string, number> = {}, foolK: Record<string, number> = {}, foolN: Record<string, number> = {}
  let rightAll = 0
  for (const c of d.challenges) {
    const reader = get(c.reader), target = get(c.target)
    reader.pnl.read += c.right ? c.moved : -c.moved
    target.pnl.face += c.right ? -c.moved : c.moved
    readN[c.reader] = (readN[c.reader] ?? 0) + 1
    foolN[c.target] = (foolN[c.target] ?? 0) + 1
    if (c.right) { rightAll++; readK[c.reader] = (readK[c.reader] ?? 0) + 1 } else foolK[c.target] = (foolK[c.target] ?? 0) + 1
  }
  const honestShare = d.bets.length ? honestAll / d.bets.length : 0
  const baseline: Baseline = {
    honestShare,
    noSkillRead: Math.max(honestShare, 1 - honestShare),
    readerAccuracy: d.challenges.length ? rightAll / d.challenges.length : 0,
  }
  for (const p of Object.values(players)) {
    p.honest = rate(honestK[p.wallet] ?? 0, p.rounds, floors.rounds)
    if (readN[p.wallet]) { p.reads = rate(readK[p.wallet] ?? 0, readN[p.wallet], floors.reads); p.readEdge = edge(p.reads, baseline.noSkillRead) }
    if (foolN[p.wallet]) { p.fooled = rate(foolK[p.wallet] ?? 0, foolN[p.wallet], floors.readAt); p.faceEdge = edge(p.fooled, 1 - baseline.readerAccuracy) }
    p.pnl.betting = p.pnl.total - p.pnl.read - p.pnl.face
    for (const k of ['total', 'betting', 'read', 'face'] as const) p.pnl[k] = Math.round(p.pnl[k] * 1e6) / 1e6
  }
  return { baseline, players }
}

// ------------------------------------------------------------------ ratings

export interface Rating { reader: number; face: number; readerN: number; faceN: number }
export const RATING_START = 1200
const RATING_K = 24

/** Elo, one duel per call-out, oldest first. The reader's reading rating against the target's poker-face rating. */
export function ratings(challenges: ChallengeRow[]): Record<string, Rating> {
  const out: Record<string, Rating> = {}
  const get = (w: string) => (out[w] ??= { reader: RATING_START, face: RATING_START, readerN: 0, faceN: 0 })
  const ordered = [...challenges].sort((a, b) => a.settledAt - b.settledAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) || a.readerSeat - b.readerSeat || a.idx - b.idx)
  for (const c of ordered) {
    const r = get(c.reader), t = get(c.target)
    const expect = 1 / (1 + 10 ** ((t.face - r.reader) / 400))
    const delta = RATING_K * ((c.right ? 1 : 0) - expect)
    r.reader += delta
    t.face -= delta
    r.readerN++
    t.faceN++
  }
  return out
}

// ------------------------------------------------------------------ markets

export interface MarketStats {
  market: number
  rounds: number
  bets: number
  honest: Rate
  /** Average distance between the bar's UP share (calls) and the real money's UP share, 0-1. */
  bluffGap: number
  /** Rounds where the side most of the CALLS were on won. */
  callSideRight: Rate
  /** Rounds where the side most of the real MONEY was on won. */
  moneySideRight: Rate
  /** Honest share of calls by UTC hour (k honest of n calls). */
  byHour: { hour: number; k: number; n: number }[]
}

export function marketStats(d: Dataset, markets = [0, 1, 2]): MarketStats[] {
  return markets.map((market) => {
    const rounds = d.rounds.filter((r) => r.market === market && r.players > 0)
    const bets = d.bets.filter((b) => b.market === market)
    const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, k: 0, n: 0 }))
    for (const b of bets) { const h = hours[new Date(b.settledAt * 1000).getUTCHours()]; h.n++; if (b.call === b.realSide) h.k++ }
    let gap = 0, callK = 0, callN = 0, moneyK = 0, moneyN = 0
    for (const r of rounds) {
      const vis = r.visibleUp + r.visibleDown, real = r.realUp + r.realDown
      if (vis > 0 && real > 0) gap += Math.abs(r.visibleUp / vis - r.realUp / real)
      if (r.result !== RESULT.UP && r.result !== RESULT.DOWN) continue
      if (r.visibleUp !== r.visibleDown) { callN++; if ((r.visibleUp > r.visibleDown ? RESULT.UP : RESULT.DOWN) === r.result) callK++ }
      if (r.realUp !== r.realDown) { moneyN++; if ((r.realUp > r.realDown ? RESULT.UP : RESULT.DOWN) === r.result) moneyK++ }
    }
    return {
      market, rounds: rounds.length, bets: bets.length,
      honest: rate(bets.filter((b) => b.call === b.realSide).length, bets.length, FLOORS.rounds),
      bluffGap: rounds.length ? gap / rounds.length : 0,
      callSideRight: rate(callK, callN, FLOORS.rounds), moneySideRight: rate(moneyK, moneyN, FLOORS.rounds),
      byHour: hours,
    }
  })
}

// ------------------------------------------------------------------ leaderboards

export interface Boards {
  baseline: Baseline
  readers: (PlayerStats & { rating: number })[]
  pokerFaces: (PlayerStats & { rating: number })[]
  bluffers: PlayerStats[]
  bettors: PlayerStats[]
}

export function leaderboards(d: Dataset, limit = 20, floors = FLOORS, allTime?: Record<string, Rating>): Boards {
  const { baseline, players } = playerStats(d, floors)
  const rt = allTime ?? ratings(d.challenges)
  const list = Object.values(players)
  const withRating = (k: 'reader' | 'face') => (p: PlayerStats) => ({ ...p, rating: Math.round(rt[p.wallet]?.[k] ?? RATING_START) })
  return {
    baseline,
    readers: list.filter((p) => p.readEdge).sort((a, b) => b.readEdge!.lo - a.readEdge!.lo || b.reads!.n - a.reads!.n).slice(0, limit).map(withRating('reader')),
    pokerFaces: list.filter((p) => p.faceEdge).sort((a, b) => b.faceEdge!.lo - a.faceEdge!.lo || b.fooled!.n - a.fooled!.n).slice(0, limit).map(withRating('face')),
    bluffers: list.filter((p) => p.rounds >= floors.rounds && p.bluffs > 0).sort((a, b) => b.bluffsWon - a.bluffsWon || b.pnl.face - a.pnl.face).slice(0, limit),
    bettors: list.filter((p) => p.rounds > 0).sort((a, b) => b.pnl.betting - a.pnl.betting).slice(0, limit),
  }
}
