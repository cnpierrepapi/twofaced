// The five CoinGecko markets (PLAN 14a). Ids and sides match the program's constants.rs; the clock is the keeper's.
// HIS MODEL (8 Dec): a round opens, betting and the measurement run together, and the result shows when it closes.
// No counting phase after betting, rounds never overlap: the next one opens the moment the last one closes.
//   spacing  a new round opens every `spacing` seconds on each lane
//   betting  the round itself: betting is open for all of it (= spacing)
//   run      0: nothing is measured after betting closes
//   delay    SETTLE_GAP: close_ts = lock_ts + 2 s, because the program wants lock < close; settling opens then
// Measured during the round [open, close): births = pools created in [open - LAG, close - LAG) (CoinGecko lists a new
// pool ~1-1.5 min after it's made, so the shifted window is complete at close); $100 club = the class born in the hour
// before the round opened, $100+ h1 volume read at close; Crown = the #1 at open, top 3 at close; race = open to close.

export type MarketKind = "over_under" | "crown" | "race";

export interface MarketDef {
  id: number;
  key: "births_1h" | "club_100" | "crown" | "births_15m" | "race";
  name: string;
  /** what the question asks, in one line (the app writes the line / champion / categories into it) */
  question: string;
  kind: MarketKind;
  /** side 1 / side 2 as the app shows them */
  sides: [string, string];
  spacing: number;
  betting: number;
  run: number;
  delay: number;
}

/** Category race: side 1 / side 2 (CoinGecko category ids). */
export const RACE_CATEGORIES = ["solana-meme-coins", "ai-agents"] as const;
/** Crown: HOLDS if the pool that led when the round opened is in this many top places at close (program: CROWN_TOP_N). */
export const CROWN_TOP_N = 3;
/** Seconds between betting closing (lock) and settling (close): the program needs lock < close. */
export const SETTLE_GAP = 2;
/** Births count pools created in [open - LAG, close - LAG): CoinGecko lists a new pool ~1-1.5 min after it's made. */
export const BIRTHS_LAG = 120;

export const CG_MARKETS: MarketDef[] = [
  {
    id: 0, key: "births_1h", name: "Births next hour", kind: "over_under", sides: ["OVER", "UNDER"],
    question: "New Solana pools CoinGecko lists during this hour-long round",
    spacing: 3600, betting: 3600, run: 0, delay: SETTLE_GAP,
  },
  {
    id: 1, key: "club_100", name: "$100 club", kind: "over_under", sides: ["OVER", "UNDER"],
    question: "Pools born in the hour before the round opened that trade $100+ during the round",
    spacing: 3600, betting: 3600, run: 0, delay: SETTLE_GAP,
  },
  {
    id: 2, key: "crown", name: "Crown", kind: "crown", sides: ["HOLDS", "FALLS"],
    question: "Is the #1 trending Solana pool when the round opens still top 3 when it closes?",
    spacing: 300, betting: 300, run: 0, delay: SETTLE_GAP,
  },
  {
    id: 3, key: "births_15m", name: "Births next 15 min", kind: "over_under", sides: ["OVER", "UNDER"],
    question: "New Solana pools CoinGecko lists during this 15-minute round",
    spacing: 900, betting: 900, run: 0, delay: SETTLE_GAP,
  },
  {
    id: 4, key: "race", name: "Category race", kind: "race", sides: ["SOLANA MEME", "AI AGENTS"],
    question: "Solana Meme vs AI Agents: whose market cap gains more, in percent, during this 30-minute round?",
    spacing: 1800, betting: 1800, run: 0, delay: SETTLE_GAP,
  },
];

export function marketDef(id: number): MarketDef {
  const m = CG_MARKETS[id];
  if (!m) throw new Error(`no market ${id}`);
  return m;
}
