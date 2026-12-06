// Crown: GeckoTerminal's trending Solana pools (onchain/networks/solana/trending_pools, duration=5m).
// The champion is the #1 pool when betting closes; HOLDS if it is in the top CROWN_TOP_N at close.
import { PublicKey } from "@solana/web3.js";

export const TRENDING_PATH = "/onchain/networks/solana/trending_pools";
export const TRENDING_QUERY = { duration: "5m" } as const;

/** The first `n` pool ids ("solana_<address>"), in rank order. At least one, or it's an error. */
export function trendingTop(body: any, n: number): string[] {
  const rows = body?.data;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`trending pools: no data (${JSON.stringify(body).slice(0, 120)})`);
  return rows.slice(0, n).map((r: any) => {
    if (typeof r?.id !== "string") throw new Error("trending pools: a row has no id");
    return r.id;
  });
}

/** "solana_<address>" -> the pool address the program stores (checked to be a real Solana address). */
export function poolAddress(id: string): string {
  if (!id.startsWith("solana_")) throw new Error(`not a solana pool id: ${id}`);
  const addr = id.slice("solana_".length);
  try {
    new PublicKey(addr);
  } catch {
    throw new Error(`pool ${id}: not a Solana address`);
  }
  return addr;
}
