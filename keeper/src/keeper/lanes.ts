// Table sets and lanes (5 Dec, PLAN 13). Pure: no network, no IDL.
//   slot_id = set * 12 + market * 4 + index      set 0 = USDC tables (test-USDC on devnet), set 1 = SOL tables
//   lane    = set * 3 + market = floor(slot_id / 4)   each lane opens its own round every 15 minutes

export const SLOTS_PER_MARKET = 4;
export const MARKET_COUNT = 3;
export const SLOTS_PER_SET = SLOTS_PER_MARKET * MARKET_COUNT;
export const TABLE_SETS = 2;
export const SLOT_IDS = Array.from({ length: SLOTS_PER_SET * TABLE_SETS }, (_, i) => i);
export const LANES = Array.from({ length: MARKET_COUNT * TABLE_SETS }, (_, i) => i);
const MARKET_NAMES = ["SOL", "BTC", "WIF"];
const SET_CURRENCY = ["USDC", "SOL"] as const;

export const laneOf = (slotId: number) => Math.floor(slotId / SLOTS_PER_MARKET);
export const marketOfLane = (lane: number) => lane % MARKET_COUNT;
export const marketOfSlot = (slotId: number) => marketOfLane(laneOf(slotId));
export const setOf = (slotId: number) => Math.floor(slotId / SLOTS_PER_SET);
export const setOfLane = (lane: number) => Math.floor(lane / MARKET_COUNT);
/** "SOL/USDC" = the SOL price market at a USDC table; "BTC/SOL" = the BTC market staked in SOL. */
export const laneName = (lane: number) => `${MARKET_NAMES[marketOfLane(lane)]}/${SET_CURRENCY[setOfLane(lane)]}`;

export const NATIVE_MINT = "So11111111111111111111111111111111111111112";
export type CurrencyCode = "SOL" | "USDC";
export interface Currency { code: CurrencyCode; decimals: number }
/** Wrapped SOL has 9 decimals; every other stake token here is USDC (real on mainnet, test-USDC on devnet). */
export function currencyOf(mint: { toBase58(): string } | string): Currency {
  const m = typeof mint === "string" ? mint : mint.toBase58();
  return m === NATIVE_MINT ? { code: "SOL", decimals: 9 } : { code: "USDC", decimals: 6 };
}
/** Base units -> whole units (lamports -> SOL, micro-USDC -> USDC). */
export const units = (amount: bigint, decimals: number) => Number(amount) / 10 ** decimals;

/**
 * Test-bot stake sizes (devnet). r1 picks the bucket, r2 the size inside it. SOL stakes are small on purpose: the
 * bots' SOL is real devnet SOL and 3% of every pot leaves their loop for the treasury.
 */
export function pickStake(code: CurrencyCode, r1: number, r2: number): bigint {
  if (code === "USDC") {
    if (r1 < 0.05) return 100_000_000n;
    return BigInt(1 + Math.min(39, Math.floor(r2 * 40))) * 1_000_000n;
  }
  if (r1 < 0.02) return 1n; // the lowest possible bet, so the 1-unit minimum runs live
  if (r1 < 0.07) return 10_000_000n; // 0.01 SOL
  return BigInt(1 + Math.min(19, Math.floor(r2 * 20))) * 100_000n; // 0.0001 - 0.002 SOL
}

/** The bots' refill chain per currency: top up anyone below `below` by `amount`, if the donor keeps `donorKeeps`. */
export function refillRule(code: CurrencyCode): { below: bigint; amount: bigint; donorKeeps: bigint } {
  return code === "USDC"
    ? { below: 100_000_000n, amount: 500_000_000n, donorKeeps: 700_000_000n }
    : { below: 10_000_000n, amount: 20_000_000n, donorKeeps: 40_000_000n };
}

/**
 * A bot may hand its balance back to Solana (to withdraw) only when no live table of that currency holds a seat of
 * theirs: a pay-out into an account that has left the rollup would fail and hold the round up.
 */
export function canExit(
  wallet: string, set: number, slots: { slotId: number; status: string; players: { toString(): string }[] }[],
): boolean {
  return !slots.some((s) => setOf(s.slotId) === set && s.status !== "free" && s.players.some((p) => p.toString() === wallet));
}
