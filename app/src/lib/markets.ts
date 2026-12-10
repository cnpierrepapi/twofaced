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
    question: 'How many new Solana pools does CoinGecko list during this hour?', betting: 3600, run: 0, delay: 2,
  },
  {
    id: 1, key: 'club_100', name: '$100 club', short: '$100 club', kind: 'over_under', sides: ['OVER', 'UNDER'],
    question: 'Pools born in the hour before this round opened. How many trade $100 or more during the round?', betting: 3600, run: 0, delay: 2,
  },
  {
    id: 2, key: 'crown', name: 'Crown', short: 'Crown', kind: 'crown', sides: ['HOLDS', 'FALLS'],
    question: 'The #1 trending Solana pool when this round opened. Is it still top 3 when the round closes?', betting: 300, run: 0, delay: 2,
  },
  {
    id: 3, key: 'births_15m', name: 'Births next 15 min', short: 'Births 15m', kind: 'over_under', sides: ['OVER', 'UNDER'],
    question: 'How many new Solana pools does CoinGecko list during these 15 minutes?', betting: 900, run: 0, delay: 2,
  },
  {
    id: 4, key: 'race', name: 'Category race', short: 'Race', kind: 'race', sides: ['SOLANA MEME', 'AI AGENTS'],
    question: 'Solana memes or AI agents. Whose market cap grows more, in percent, during this round?', betting: 1800, run: 0, delay: 2,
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
  /** top = live trending; champions = each open Crown round's champion, named when the round opened */
  crown: { top: { address: string; name: string }[]; champions?: { lockTs: number; address: string; name: string }[] } | null
  race: { a: number; b: number } | null
  /** stake-token prices for display (SKR on mainnet, CoinGecko /simple/price via the keeper); empty when none */
  prices?: { SKR?: { usd: number; change24h: number | null; at: number } }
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

/** One line on a betting card, or null. His model 8 Dec: no "so far" or "right now" lines; only Crown's champion for this
 * round (the #1 pool when it opened), which the question is about. */
export function openNote(market: number, live: MarketsLive | null, lockTs: number): string | null {
  if (MARKETS[market]?.key !== 'crown') return null
  const c = live?.crown?.champions?.find((x) => x.lockTs === lockTs)
  return c ? `Champion: ${c.name || poolName(c.address, live?.names ?? {})}` : null
}

/** The saved CoinGecko snapshot behind a fingerprint (served by our web server from the keeper). */
export function proofHref(market: number, hash: string | null): string | null {
  const key = MARKETS[market]?.key
  return key && hash && /^[0-9a-f]{64}$/.test(hash) ? `/proof/${key}/${hash}.json.gz` : null
}
