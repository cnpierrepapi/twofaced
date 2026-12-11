// Counting Solana pools from CoinGecko's megafilter (networks=solana, sort=pool_created_at_desc), page by page.
// Window rule everywhere: start <= pool_created_at < end.
//
// Paging newest first while new pools keep arriving pushes the list down, so a pool can show up on two pages: pools
// are kept by id, so each counts once. Paging stops at the first page whose oldest pool is older than the window
// start (everything after it is older still), or at an empty page. If the page cap comes first, there is no number:
// a round is never settled on a census that didn't finish.

export type PageFetcher = (page: number) => Promise<any>;

export interface Pool {
  id: string;
  /** unix seconds */
  createdAt: number;
  name: string;
  dex: string;
  /** USD volume in the last hour / 24 hours, as CoinGecko showed it when the page was read (null = 0) */
  h1: number;
  h24: number;
}

export interface CensusResult {
  /** pools in the window (each once) */
  pools: Pool[];
  count: number;
  pagesRead: number;
  /** every page exactly as received, in order: this is what the snapshot seals */
  raw: any[];
}

/** Query parameters (besides `page`) for the two censuses. */
export const BIRTHS_QUERY = { networks: "solana", sort: "pool_created_at_desc" } as const;
export const CLUB_QUERY = { networks: "solana", sort: "pool_created_at_desc", h24_volume_usd_min: 100 } as const;
/** $100 or more in the last hour (exactly $100 counts). */
export const CLUB_MIN_H1_USD = 100;
/** ~3,000 pools an hour at 20 a page is ~150 pages; 600 leaves room for a busy hour plus the stop page. */
export const MAX_PAGES = 600;

export function parsePool(raw: any): Pool {
  const a = raw?.attributes ?? {};
  if (typeof a.pool_created_at !== "string") throw new Error(`pool ${raw?.id ?? "?"} has no pool_created_at`);
  const createdAt = Math.floor(Date.parse(a.pool_created_at) / 1000);
  if (!Number.isFinite(createdAt)) throw new Error(`pool ${raw?.id} has a bad pool_created_at: ${a.pool_created_at}`);
  const usd = (x: unknown) => (x == null ? 0 : Number(x));
  return {
    id: String(raw.id),
    createdAt,
    name: String(a.name ?? ""),
    dex: String(raw?.relationships?.dex?.data?.id ?? ""),
    h1: usd(a.volume_usd?.h1),
    h24: usd(a.volume_usd?.h24),
  };
}

/** Pages read at a time: CoinGecko takes ~1.4 s a megafilter page (7 Dec), so an hour of births (100-150 pages) one
 * by one is 140-210 s against a 300 s settle window. Six at a time is ~6 calls/s, under the plan's 500/min. */
export const PAGE_CONCURRENCY = 6;

/** Every pool created in [start, end), reading pages (several at a time) until they are older than `start`. */
export interface CensusOpts {
  maxPages?: number;
  concurrency?: number;
  /** ms since epoch: a page that fails (the client already retried it) is asked for again until then, and every page
   * read so far is kept. Without it the first failed page ends the census. 11 Dec 16:00 UTC: one page timed out (408)
   * 5 times, the whole hour was thrown away and read again from page 1, and Births 1h settled 324 s late (void). */
  retryUntil?: number;
  /** told about each page asked for again (the keeper logs it) */
  onRetry?: (page: number, error: string) => void;
  /** waits between asks of a failed page (tests pass a fake) */
  sleep?: (ms: number) => Promise<void>;
}

/** Pause between asks of a page that failed. */
export const PAGE_RETRY_PAUSE_MS = 3_000;

export async function censusWindow(
  fetchPage: PageFetcher, start: number, end: number, opts: CensusOpts = {},
): Promise<CensusResult> {
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const concurrency = Math.max(1, opts.concurrency ?? 1);
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const page = async (n: number) => {
    for (;;) {
      try {
        return await fetchPage(n);
      } catch (e: any) {
        if (opts.retryUntil === undefined || Date.now() + PAGE_RETRY_PAUSE_MS >= opts.retryUntil) throw e;
        opts.onRetry?.(n, String(e?.message ?? e).slice(0, 160));
        await sleep(PAGE_RETRY_PAUSE_MS);
      }
    }
  };
  const seen = new Map<string, Pool>();
  const raw: any[] = [];
  for (let first = 1; first <= maxPages; first += concurrency) {
    const batch = Array.from({ length: Math.min(concurrency, maxPages - first + 1) }, (_, k) => first + k);
    const bodies = await Promise.all(batch.map((n) => page(n)));
    // pages are processed in order; anything fetched past the stop page is dropped (older still, can't count)
    for (let k = 0; k < bodies.length; k++) {
      const body = bodies[k];
      if (!body || !Array.isArray(body.data)) throw new Error(`megafilter page ${batch[k]} has no data: ${JSON.stringify(body).slice(0, 160)}`);
      raw.push(body);
      if (body.data.length === 0) return finish(seen, raw, start, end);
      let oldest = Infinity;
      for (const r of body.data) {
        const p = parsePool(r);
        if (!seen.has(p.id)) seen.set(p.id, p);
        oldest = Math.min(oldest, p.createdAt);
      }
      if (oldest < start) return finish(seen, raw, start, end);
    }
  }
  throw new Error(`census not finished after ${maxPages} pages: no number rather than a short one`);
}

/** A megafilter page cut down to what the count reads (id, name, creation time, volumes, dex): this is what a
 * snapshot keeps, ~150 bytes a pool instead of ~1.5 KB. Trimmed pages count exactly like the originals. */
export function trimPage(body: any): { data: any[] } {
  return {
    data: (body?.data ?? []).map((p: any) => ({
      id: p.id,
      attributes: {
        name: p?.attributes?.name ?? null,
        pool_created_at: p?.attributes?.pool_created_at,
        volume_usd: { h1: p?.attributes?.volume_usd?.h1 ?? null, h24: p?.attributes?.volume_usd?.h24 ?? null },
      },
      relationships: { dex: { data: { id: p?.relationships?.dex?.data?.id ?? null } } },
    })),
  };
}

/** The $100 club's class as a megafilter age band in whole hours (CoinGecko's pool_created_hour_min/max), wide
 * enough never to cut the class: paging then starts at the class instead of at the newest pool (7 Dec: 156 pages
 * without it). The exact class edges are still applied locally. */
export function clubAgeBand(classStart: number, classEnd: number, now: number) {
  return {
    pool_created_hour_min: Math.max(0, Math.floor((now - classEnd) / 3600)),
    pool_created_hour_max: Math.max(1, Math.ceil((now - classStart) / 3600)),
  };
}

function finish(seen: Map<string, Pool>, raw: any[], start: number, end: number): CensusResult {
  const pools = [...seen.values()].filter((p) => p.createdAt >= start && p.createdAt < end);
  return { pools, count: pools.length, pagesRead: raw.length, raw };
}

/** $100 club: of the pools created in [classStart, classEnd), those with $100+ volume in the last hour. The pages
 * come from CLUB_QUERY + clubAgeBand (CoinGecko pre-filters to $100+ in 24 h, a superset for pools under a day old). */
export async function clubCount(
  fetchPage: PageFetcher, classStart: number, classEnd: number, opts: CensusOpts = {},
): Promise<CensusResult> {
  const c = await censusWindow(fetchPage, classStart, classEnd, opts);
  const pools = c.pools.filter((p) => p.h1 >= CLUB_MIN_H1_USD);
  return { ...c, pools, count: pools.length };
}
