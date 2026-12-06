// Category race: market caps of the two categories from CoinGecko's /coins/categories (refreshes every ~5-6 min).
import { RACE_CATEGORIES } from "./markets.js";

export const CATEGORIES_PATH = "/coins/categories";

/** Whole-dollar market caps of side 1 (a) and side 2 (b). A missing category or an empty / zero cap is an error:
 * the keeper retries rather than reporting a 0 (at close the program would void on it, at lock it refuses it). */
export function raceCaps(body: any[], ids: readonly [string, string] = RACE_CATEGORIES): { a: number; b: number } {
  if (!Array.isArray(body)) throw new Error(`categories: not a list (${JSON.stringify(body).slice(0, 120)})`);
  const cap = (id: string) => {
    const c = body.find((x) => x?.id === id);
    const v = c ? Number(c.market_cap) : NaN;
    if (!c || c.market_cap == null || !Number.isFinite(v) || v <= 0) throw new Error(`categories: no market cap for ${id}`);
    const whole = Math.round(v);
    if (!Number.isSafeInteger(whole)) throw new Error(`categories: market cap of ${id} too large: ${v}`);
    return whole;
  };
  return { a: cap(ids[0]), b: cap(ids[1]) };
}
