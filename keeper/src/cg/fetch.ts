// The keeper's CoinGecko reads, each returning the number it reports AND the snapshot that proves it
// (snapshot.ts seals and saves it; the sha256 goes on chain). Pure counting lives in census/crown/race.ts.
import type { CgClient } from "./client.js";
import { BIRTHS_QUERY, CLUB_QUERY, PAGE_CONCURRENCY, censusWindow, clubAgeBand, clubCount, trimPage, type CensusOpts, type PageFetcher } from "./census.js";
import { TRENDING_PATH, TRENDING_QUERY, poolAddress, trendingTop } from "./crown.js";
import { CATEGORIES_PATH, raceCaps } from "./race.js";
import { CROWN_TOP_N, RACE_CATEGORIES } from "./markets.js";
import type { Snapshot } from "./snapshot.js";

export const MEGAFILTER_PATH = "/onchain/pools/megafilter";

/** The time snapshots are stamped with (ms). The keeper sets it to its chain-corrected clock (a dev PC can be
 * seconds off, which once stamped a lock read 3 s "before" lock time). */
let clockMs: () => number = () => Date.now();
export function setSnapshotClock(f: () => number) { clockMs = f; }
const iso = (unix: number) => new Date(unix * 1000).toISOString();

/** A normal megafilter page takes ~1.4 s; a try waits at most this long (it was the client's 30 s: on 11 Dec 19:45 UTC
 * CoinGecko hung and each page burnt 5 x 30 s of a 300 s settle window). */
export const PAGE_TIMEOUT_MS = 15_000;

/** `deadline` (ms since epoch): no page request runs past it. */
export function megafilterPages(client: CgClient, query: Record<string, string | number>, deadline?: number): PageFetcher {
  return (page) => client.get(MEGAFILTER_PATH, { ...query, page }, { deadline, timeoutMs: PAGE_TIMEOUT_MS });
}

type Partial_ = Omit<Snapshot, "market" | "step" | "table">;

/** New Solana pools created in [start, end). */
/** `retry`: keep asking for a failed page until then (census.ts CensusOpts.retryUntil), keeping the pages read. */
export type Retry = Pick<CensusOpts, "retryUntil" | "onRetry">;

export async function readBirths(client: CgClient, start: number, end: number, maxPages?: number, retry: Retry = {}): Promise<{ count: number; snap: Partial_ }> {
  const takenAt = new Date(clockMs()).toISOString();
  const r = await censusWindow(megafilterPages(client, BIRTHS_QUERY, retry.retryUntil), start, end, { maxPages, concurrency: PAGE_CONCURRENCY, ...retry });
  return {
    count: r.count,
    snap: {
      takenAt, query: { path: MEGAFILTER_PATH, params: { ...BIRTHS_QUERY }, window: { start: iso(start), end: iso(end) } },
      responses: r.raw.map(trimPage), result: { count: r.count, pagesRead: r.pagesRead, trimmed: "pages keep the fields the count reads" },
    },
  };
}

/** $100 club: pools created in [classStart, classEnd) with $100+ volume in the last hour, read now. */
export async function readClub(client: CgClient, classStart: number, classEnd: number, retry: Retry = {}): Promise<{ count: number; snap: Partial_ }> {
  const takenAt = new Date(clockMs()).toISOString();
  const query = { ...CLUB_QUERY, ...clubAgeBand(classStart, classEnd, Math.floor(Date.now() / 1000)) };
  const r = await clubCount(megafilterPages(client, query, retry.retryUntil), classStart, classEnd, { concurrency: PAGE_CONCURRENCY, ...retry });
  return {
    count: r.count,
    snap: {
      takenAt, query: { path: MEGAFILTER_PATH, params: query, window: { start: iso(classStart), end: iso(classEnd) } },
      responses: r.raw.map(trimPage),
      result: { count: r.count, pools: r.pools.map((p) => p.id), pagesRead: r.pagesRead, trimmed: "pages keep the fields the count reads" },
    },
  };
}

/** The trending top 3 (Solana, 5 minutes): ids, and their addresses for the program. */
export async function readCrown(client: CgClient): Promise<{ top: string[]; addresses: string[]; names: string[]; snap: Partial_ }> {
  const takenAt = new Date(clockMs()).toISOString();
  const body = await client.get(TRENDING_PATH, { ...TRENDING_QUERY });
  const top = trendingTop(body, CROWN_TOP_N);
  const addresses = top.map(poolAddress);
  const names = top.map((id) => String(body.data.find((r: any) => r.id === id)?.attributes?.name ?? ""));
  return { top, addresses, names, snap: { takenAt, query: { path: TRENDING_PATH, params: { ...TRENDING_QUERY } }, responses: [body], result: { top } } };
}

/** Both race categories' market caps (whole USD). */
export async function readRace(client: CgClient): Promise<{ a: number; b: number; snap: Partial_ }> {
  const takenAt = new Date(clockMs()).toISOString();
  const body = await client.get(CATEGORIES_PATH);
  const { a, b } = raceCaps(body);
  // only the two race categories go in the snapshot (the full list is ~400 KB); the rest can't change the result
  const kept = (body as any[]).filter((c) => (RACE_CATEGORIES as readonly string[]).includes(c?.id));
  return { a, b, snap: { takenAt, query: { path: CATEGORIES_PATH, params: {} }, responses: [kept], result: { a, b, categories: [...RACE_CATEGORIES] } } };
}
