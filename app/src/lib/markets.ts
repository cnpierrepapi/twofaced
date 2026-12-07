// The five CoinGecko markets as the app shows them (7 Dec, PLAN 14). Pure, no Solana imports, so the landing and the
// server can use it. Ids, keys, sides and clocks match keeper/src/cg/markets.ts and the program's constants.rs
// (markets.test.ts checks the keeper's list). On chain every market has side 1 and side 2; these are their words.

export type MarketKind = 'over_under' | 'crown' | 'race'
export interface MarketInfo {
  id: number
  key: 'births_1h' | 'club_100' | 'crown' | 'births_15m' | 'race'
  /** card title */
  name: string
  /** short label for lists, tickers and stats ("Crown round 14") */
  short: string
  kind: MarketKind
  /** the question on the card */
  question: string
  /** side 1 / side 2 */
  sides: readonly [string, string]
  betting: number
  run: number
  delay: number
}

export const MARKETS: readonly MarketInfo[] = [
  {
    id: 0, key: 'births_1h', name: 'Births next hour', short: 'Births 1h', kind: 'over_under', sides: ['OVER', 'UNDER'],
    question: 'How many new Solana pools show up in the hour after betting closes?', betting: 3600, run: 3600, delay: 300,
  },
  {
    id: 1, key: 'club_100', name: '$100 club', short: '$100 club', kind: 'over_under', sides: ['OVER', 'UNDER'],
    question: 'Pools born in the last hour of betting. How many trade $100 or more in the hour after?', betting: 3600, run: 3600, delay: 60,
  },
  {
    id: 2, key: 'crown', name: 'Crown', short: 'Crown', kind: 'crown', sides: ['HOLDS', 'FALLS'],
    question: 'The #1 trending Solana pool when betting closes. Is it still top 3 five minutes later?', betting: 300, run: 300, delay: 0,
  },
  {
    id: 3, key: 'births_15m', name: 'Births next 15 min', short: 'Births 15m', kind: 'over_under', sides: ['OVER', 'UNDER'],
    question: 'How many new Solana pools show up in the 15 minutes after betting closes?', betting: 900, run: 900, delay: 300,
  },
  {
    id: 4, key: 'race', name: 'Category race', short: 'Race', kind: 'race', sides: ['SOLANA MEME', 'AI AGENTS'],
    question: 'Solana memes or AI agents. Whose market cap grows more, in percent, in the 30 minutes after betting closes?', betting: 1800, run: 1800, delay: 0,
  },
]
/** Fastest first, so there's always something about to happen at the top. */
export const MARKET_ORDER = [2, 3, 4, 0, 1] as const
export const MARKET_NAMES = MARKETS.map((m) => m.short)
/** The race's two categories, side 1 then side 2. */
export const RACE_NAMES = ['Solana Meme', 'AI Agents'] as const
/** Crown: HOLDS if the pool named at lock is in this many top places at the close (program: CROWN_TOP_N). */
export const CROWN_TOP = 3

/** Why a round refunded everyone (program state.rs VOID_*). */
export const VOID = { NONE: 0, NO_WINNER: 1, LATE_LOCK: 2, LATE_SETTLE: 3, TIE: 4, BAD_DATA: 5 } as const

export function sideWord(market: number, side: number): string {
  const m = MARKETS[market]
  return m && (side === 1 || side === 2) ? m.sides[side - 1] : '?'
}

// ------------------------------------------------------------------ what the keeper reported on a round

/** Everything the keeper reported on a round, as the table holds it (numbers whole; fingerprints hex, null = none). */
export interface Facts {
  /** OVER/UNDER line: OVER wins on a count above it */
  line: number
  /** Crown: the pool named at lock (null before lock and for the other markets) */
  subject: string | null
  /** race: category caps at lock (a, b) and at close; OVER/UNDER: the count is closeA */
  lockA: number
  lockB: number
  closeA: number
  closeB: number
  /** Crown: the top pools at the close */
  closeTop: string[]
  hashes: { open: string | null; lock: string | null; close: string | null }
  voidReason: number
}
export const emptyFacts = (): Facts => ({
  line: 0, subject: null, lockA: 0, lockB: 0, closeA: 0, closeB: 0, closeTop: [], hashes: { open: null, lock: null, close: null }, voidReason: 0,
})

/** The keeper's live numbers (its GET /markets), as the web server passes them on. */
export interface MarketsLive {
  at: number
  births: { last15m: number; last1h: number; rounds: { market: number; lockTs: number; end: number; soFar: number }[] } | null
  crown: { top: { address: string; name: string }[] } | null
  race: { a: number; b: number } | null
  /** pool names seen so far, by address (a Crown pool keeps its name after it leaves the top 3) */
  names: Record<string, string>
}

// ------------------------------------------------------------------ sentences

const n0 = (v: number) => v.toLocaleString('en-US')
export const lineLabel = (line: number) => `${n0(line)}.5`
const shortKey = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`
export const poolName = (address: string, names: Record<string, string>) => names[address] ?? shortKey(address)
export function pctChange(from: number, to: number): number | null {
  return from > 0 ? ((to - from) / from) * 100 : null
}
const signedPct = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
function raceLine(lockA: number, lockB: number, a: number, b: number): { text: string; side: 0 | 1 | 2 } | null {
  const pa = pctChange(lockA, a), pb = pctChange(lockB, b)
  if (pa === null || pb === null) return null
  return { text: `${RACE_NAMES[0]} ${signedPct(pa)}, ${RACE_NAMES[1]} ${signedPct(pb)}.`, side: pa > pb ? 1 : pb > pa ? 2 : 0 }
}

/** What settled a round, in one sentence ('' when nothing was reported). */
export function settledText(market: number, f: Facts, names: Record<string, string>): string {
  const m = MARKETS[market]
  if (!m) return ''
  if (m.kind === 'over_under') {
    if (f.line === 0 && f.closeA === 0) return ''
    return m.key === 'club_100'
      ? `${n0(f.closeA)} new pools traded $100+. The line was ${lineLabel(f.line)}.`
      : `${n0(f.closeA)} new pools. The line was ${lineLabel(f.line)}.`
  }
  if (m.kind === 'crown') {
    if (!f.subject || f.closeTop.length === 0) return ''
    const rank = f.closeTop.indexOf(f.subject)
    const who = poolName(f.subject, names)
    return rank >= 0 ? `${who} was #${rank + 1} at the close.` : `${who} fell out of the top ${CROWN_TOP}.`
  }
  return raceLine(f.lockA, f.lockB, f.closeA, f.closeB)?.text ?? ''
}

/** Why everyone got their stake back. */
export function voidText(f: Facts, players: number): string {
  if (players === 0) return 'No bets.'
  if (players === 1) return 'Only one player. Stake returned.'
  switch (f.voidReason) {
    case VOID.LATE_LOCK: return "The round didn't lock on time. Everyone got their stake back."
    case VOID.LATE_SETTLE: return 'The result came in late. Everyone got their stake back.'
    case VOID.TIE: return 'Dead heat. Everyone got their stake back.'
    case VOID.BAD_DATA: return "CoinGecko's numbers didn't check out. Everyone got their stake back."
    default: return 'Nobody backed the winning side. Everyone got their stake back.'
  }
}

/** A running round: who's ahead right now, from the keeper's live numbers. null = nothing to say yet. */
export function leanOf(r: { market: number; lockTs: number; facts: Facts }, live: MarketsLive | null): { side: 0 | 1 | 2; text: string } | null {
  const m = MARKETS[r.market]
  if (!m) return null
  if (m.key === 'club_100') return { side: 0, text: 'Counted 1 minute after the hour.' }
  if (!live) return null
  if (m.kind === 'over_under') {
    const c = live.births?.rounds.find((x) => x.market === r.market && x.lockTs === r.lockTs)
    if (!c) return null
    if (c.soFar > r.facts.line) return { side: 1, text: `${n0(c.soFar)} so far. Already over the line.` }
    return { side: 2, text: `${n0(c.soFar)} so far. ${n0(r.facts.line + 1 - c.soFar)} more and OVER wins.` }
  }
  if (m.kind === 'crown') {
    if (!r.facts.subject || !live.crown) return null
    const rank = live.crown.top.findIndex((t) => t.address === r.facts.subject)
    const who = poolName(r.facts.subject, live.names)
    return rank >= 0 && rank < CROWN_TOP ? { side: 1, text: `${who} is #${rank + 1} right now.` } : { side: 2, text: `${who} is out of the top ${CROWN_TOP} right now.` }
  }
  if (!live.race) return null
  return raceLine(r.facts.lockA, r.facts.lockB, live.race.a, live.race.b)
}

/** One line of live context on a betting card, or null. */
export function openNote(market: number, live: MarketsLive | null): string | null {
  if (!live) return null
  const key = MARKETS[market]?.key
  if (key === 'births_1h' && live.births) return `${n0(live.births.last1h)} new pools in the last hour.`
  if (key === 'births_15m' && live.births) return `${n0(live.births.last15m)} new pools in the last 15 minutes.`
  if (key === 'crown' && live.crown?.top[0]) return `#1 right now: ${live.crown.top[0].name}`
  return null
}

/** The saved CoinGecko snapshot behind a fingerprint (served by our web server from the keeper). */
export function proofHref(market: number, hash: string | null): string | null {
  const key = MARKETS[market]?.key
  return key && hash && /^[0-9a-f]{64}$/.test(hash) ? `/proof/${key}/${hash}.json.gz` : null
}
