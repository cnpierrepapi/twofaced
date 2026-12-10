// Live USD prices of the stake tokens that aren't dollars or SOL (his SKR tables, 10 Dec): shown next to the SKR
// tables so a player knows what an SKR bet is worth. Display only: nothing on chain or in settlement reads it.
// One CoinGecko /simple/price call per live pass (~2 min) while SKR tables run (about 720 calls a day, Analyst key).
import type { CgClient } from "./client.js";

export const SIMPLE_PRICE_PATH = "/simple/price";
/** CoinGecko coin id per stake token we price. */
export const PRICE_IDS = { SKR: "seeker" } as const;
export type PricedToken = keyof typeof PRICE_IDS;
export interface TokenPrice { usd: number; change24h: number | null; at: number }

/** Reads one coin's USD price out of a /simple/price answer; null if it isn't there or isn't a positive number. */
export function parsePrice(body: unknown, id: string, at: number): TokenPrice | null {
  const row = body && typeof body === "object" ? (body as Record<string, any>)[id] : null;
  const usd = row?.usd;
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0) return null;
  const ch = row.usd_24h_change;
  return { usd, change24h: typeof ch === "number" && Number.isFinite(ch) ? ch : null, at };
}

/** The live prices of these tokens (a token whose price can't be read is left out). */
export async function readPrices(client: CgClient, tokens: PricedToken[], at: number): Promise<Partial<Record<PricedToken, TokenPrice>>> {
  if (!tokens.length) return {};
  const body = await client.get(SIMPLE_PRICE_PATH, { ids: tokens.map((t) => PRICE_IDS[t]).join(","), vs_currencies: "usd", include_24hr_change: "true" });
  const out: Partial<Record<PricedToken, TokenPrice>> = {};
  for (const t of tokens) {
    const p = parsePrice(body, PRICE_IDS[t], at);
    if (p) out[t] = p;
  }
  return out;
}
