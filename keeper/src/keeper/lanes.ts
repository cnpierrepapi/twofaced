// Table sets and lanes (7 Dec, PLAN 14). Pure: no network, no IDL.
//   slot_id = set * 20 + market * 4 + index      set 0 = SOL tables (0-19), set 1 = USDC tables (20-39),
//                                                set 2 = SKR tables (40-59, mainnet only; his call 10 Dec)
//   lane    = set * 5 + market = floor(slot_id / 4)   each lane runs its market's own clock (cg/markets.ts)
// The CoinGecko tables live at fresh "table" addresses (program seed), so nothing here touches the old devnet tables.
import { CG_MARKETS } from "../cg/markets.js";

export const SLOTS_PER_MARKET = 4;
export const MARKET_COUNT = CG_MARKETS.length;
export const SLOTS_PER_SET = SLOTS_PER_MARKET * MARKET_COUNT;
/** Table sets per network: mainnet runs SOL and SKR (his calls 7 + 10 Dec; USDC tables are on the roadmap), devnet runs
 * SOL and test-USDC (there is no SKR on devnet). */
export const setsFor = (network: string | undefined) => (network === "mainnet" ? [0, 2] : [0, 1]);
export const ACTIVE_SETS = setsFor(process.env.NETWORK);
const SET_CURRENCY = ["SOL", "USDC", "SKR"] as const;
const slotsOf = (sets: number[]) => sets.flatMap((s) => Array.from({ length: SLOTS_PER_SET }, (_, i) => s * SLOTS_PER_SET + i));
const lanesOf = (sets: number[]) => sets.flatMap((s) => Array.from({ length: MARKET_COUNT }, (_, m) => s * MARKET_COUNT + m));
export const slotIdsFor = (network: string | undefined) => slotsOf(setsFor(network));
export const lanesFor = (network: string | undefined) => lanesOf(setsFor(network));
/** The live tables. */
export const SLOT_IDS = slotsOf(ACTIVE_SETS);
export const LANES = lanesOf(ACTIVE_SETS);
/** Retired tables the keeper still reads and finishes: none (the CoinGecko tables start fresh). */
export const DRAIN_SLOT_IDS: number[] = [];
export const DRAIN_LANES: number[] = [];
const SHORT_NAMES = ["Births 1h", "$100 club", "Crown", "Births 15m", "Race"];

export const laneOf = (slotId: number) => Math.floor(slotId / SLOTS_PER_MARKET);
export const marketOfLane = (lane: number) => lane % MARKET_COUNT;
export const marketOfSlot = (slotId: number) => marketOfLane(laneOf(slotId));
export const setOf = (slotId: number) => Math.floor(slotId / SLOTS_PER_SET);
export const setOfLane = (lane: number) => Math.floor(lane / MARKET_COUNT);
/** The stake currency of a table set (set 0 wrapped SOL, set 1 USDC, set 2 SKR). */
export const setCurrency = (set: number) => SET_CURRENCY[set];
/** "Crown/SOL" = the Crown market at a SOL table. */
export const laneName = (lane: number) => `${SHORT_NAMES[marketOfLane(lane)]}/${SET_CURRENCY[setOfLane(lane)]}`;

export const NATIVE_MINT = "So11111111111111111111111111111111111111112";
export type CurrencyCode = (typeof SET_CURRENCY)[number];
export interface Currency { code: CurrencyCode; decimals: number }
/** Every stake token the game knows, per network (devnet USDC = our test-USDC; SKR = Solana Mobile's token, mainnet only). */
const MINTS: Record<"devnet" | "mainnet", Partial<Record<CurrencyCode, string>>> = {
  devnet: { SOL: NATIVE_MINT, USDC: "HtpQsMBC48XspTJkHMMwrhieCmXVK7Q1sEm1oG5Rz2rk" },
  mainnet: { SOL: NATIVE_MINT, USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", SKR: "SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3" },
};
const DECIMALS: Record<CurrencyCode, number> = { SOL: 9, USDC: 6, SKR: 6 };
const BY_MINT = new Map<string, CurrencyCode>(
  Object.values(MINTS).flatMap((m) => Object.entries(m).map(([code, mint]) => [mint!, code as CurrencyCode] as const)),
);
/** A table's currency, from its mint. Only known mints: an unknown one is a mistake, never quietly read as USDC. */
export function currencyOf(mint: { toBase58(): string } | string): Currency {
  const m = typeof mint === "string" ? mint : mint.toBase58();
  const code = BY_MINT.get(m);
  if (!code) throw new Error(`unknown stake mint ${m}`);
  return { code, decimals: DECIMALS[code] };
}
/** The stake mint of a table set on a network. */
export function mintOfSet(network: string | undefined, set: number): string {
  const code = SET_CURRENCY[set];
  const mint = code && MINTS[network === "mainnet" ? "mainnet" : "devnet"][code];
  if (!mint) throw new Error(`no ${code ?? `set ${set}`} on ${network ?? "devnet"}`);
  return mint;
}
/** Base units -> whole units (lamports -> SOL, micro-USDC -> USDC, micro-SKR -> SKR). */
export const units = (amount: bigint, decimals: number) => Number(amount) / 10 ** decimals;

/**
 * Test-bot stake sizes (devnet). r1 picks the bucket, r2 the size inside it. SOL stakes are small on purpose: the
 * bots' SOL is real devnet SOL and 3% of every pot leaves their loop for the treasury.
 */
export function pickStake(code: CurrencyCode, r1: number, r2: number): bigint {
  if (code === "USDC" || code === "SKR") {
    if (r1 < 0.05) return 100_000_000n;
    return BigInt(1 + Math.min(39, Math.floor(r2 * 40))) * 1_000_000n;
  }
  if (r1 < 0.02) return 1n; // the lowest possible bet, so the 1-unit minimum runs live
  if (r1 < 0.07) return 10_000_000n; // 0.01 SOL
  return BigInt(1 + Math.min(19, Math.floor(r2 * 20))) * 100_000n; // 0.0001 - 0.002 SOL
}

/** The bots' refill chain per currency: top up anyone below `below` by `amount`, if the donor keeps `donorKeeps`. */
export function refillRule(code: CurrencyCode): { below: bigint; amount: bigint; donorKeeps: bigint } {
  return code !== "SOL"
    ? { below: 100_000_000n, amount: 500_000_000n, donorKeeps: 700_000_000n }
    : { below: 10_000_000n, amount: 20_000_000n, donorKeeps: 40_000_000n };
}
