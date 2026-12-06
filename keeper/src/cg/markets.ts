// The five CoinGecko markets (PLAN 14a). Ids and sides match the program's constants.rs; the clock is the keeper's.
//   spacing  a new round opens every `spacing` seconds on each lane
//   betting  seconds of betting (= spacing, so one round is always taking bets)
//   run      seconds from lock to the end of what's measured
//   delay    seconds after that before the one snapshot that settles it (late indexing: count it at a fixed delay)
// On chain: lock_ts = open boundary + betting, close_ts = lock_ts + run + delay (settling opens then, for 5 minutes).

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
/** Crown: HOLDS if the pool that led at lock is in this many top places at close (program: CROWN_TOP_N). */
export const CROWN_TOP_N = 3;

export const CG_MARKETS: MarketDef[] = [
  {
    id: 0, key: "births_1h", name: "Births next hour", kind: "over_under", sides: ["OVER", "UNDER"],
    question: "New Solana pools in the hour after betting closes",
    spacing: 3600, betting: 3600, run: 3600, delay: 300,
  },
  {
    id: 1, key: "club_100", name: "$100 club", kind: "over_under", sides: ["OVER", "UNDER"],
    question: "Pools born in the hour before betting closes that trade $100+ in the hour after",
    spacing: 3600, betting: 3600, run: 3600, delay: 60,
  },
  {
    id: 2, key: "crown", name: "Crown", kind: "crown", sides: ["HOLDS", "FALLS"],
    question: "Is the #1 trending Solana pool when betting closes still top 3 five minutes later?",
    spacing: 300, betting: 300, run: 300, delay: 0,
  },
  {
    id: 3, key: "births_15m", name: "Births next 15 min", kind: "over_under", sides: ["OVER", "UNDER"],
    question: "New Solana pools in the 15 minutes after betting closes",
    spacing: 900, betting: 900, run: 900, delay: 300,
  },
  {
    id: 4, key: "race", name: "Category race", kind: "race", sides: ["SOLANA MEME", "AI AGENTS"],
    question: "Solana Meme vs AI Agents: whose market cap gains more, in percent, in the 30 minutes after betting closes?",
    spacing: 1800, betting: 1800, run: 1800, delay: 0,
  },
];

export function marketDef(id: number): MarketDef {
  const m = CG_MARKETS[id];
  if (!m) throw new Error(`no market ${id}`);
  return m;
}
