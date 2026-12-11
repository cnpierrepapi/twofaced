// CoinGecko Pro API client for the keeper. The key comes from the CG_API_KEY variable (Railway) or, locally, the line of
// Documents/env.txt that holds it; it only ever goes in the request header, never in a URL, a log line or an error.
// Rate limits (429), CoinGecko's own timeouts (408) and server errors (5xx) are retried with backoff, and so is a 400 on
// the pool query (megafilter): our query there is fixed and valid, and on 11 Dec 00:00-00:03 UTC CoinGecko answered it
// 400 for three minutes, which voided two Births 1h rounds. Anything else (a refused key, a bad request elsewhere) fails
// at once. Every attempt is counted per UTC day so the watcher can see the plan's budget.
import fs from "node:fs";

export const CG_BASE = "https://pro-api.coingecko.com/api/v3";

type FetchLike = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean; status: number; json(): Promise<any>; text(): Promise<string>;
}>;

export interface CgClientOptions {
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  /** retries after the first try (rate limits, timeouts, server errors only) */
  maxRetries?: number;
  timeoutMs?: number;
}

export class CgClient {
  private fetchImpl: FetchLike;
  private sleep: (ms: number) => Promise<void>;
  private maxRetries: number;
  private timeoutMs: number;
  private day = "";
  private count = 0;
  private okAt: number | null = null;

  constructor(private key: string, opts: CgClientOptions = {}) {
    if (!key) throw new Error("no CoinGecko key");
    this.fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 4;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
  }

  /** When CoinGecko last answered with a 2xx (ms since epoch), or null. */
  lastOkAt(): number | null {
    return this.okAt;
  }

  /** Attempts sent today (UTC), retries included. */
  callsToday(): number {
    return this.day === new Date().toISOString().slice(0, 10) ? this.count : 0;
  }

  private tick() {
    const d = new Date().toISOString().slice(0, 10);
    if (d !== this.day) { this.day = d; this.count = 0; }
    this.count++;
  }

  /** `deadline` (ms since epoch): no try runs past it and none starts after it (a settle has to land in its window;
   * 11 Dec 19:45 UTC CoinGecko hung every call for ~3 min and a try already waiting ran the settle 4 s past it).
   * `timeoutMs` overrides the client's wait for one try. */
  async get(pathname: string, params: Record<string, string | number> = {}, opts: { deadline?: number; timeoutMs?: number } = {}): Promise<any> {
    const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    const url = `${CG_BASE}${pathname}${q ? `?${q}` : ""}`;
    let last = 0;
    const left = () => (opts.deadline === undefined ? Infinity : opts.deadline - Date.now());
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (left() <= 0) throw new Error(`CoinGecko ${pathname}: out of time${last ? ` (last HTTP ${last})` : ""}`);
      this.tick();
      let status = 0;
      try {
        const wait = Math.max(1, Math.min(opts.timeoutMs ?? this.timeoutMs, left()));
        const signal = typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(wait) : undefined;
        const res = await this.fetchImpl(url, { headers: { "x-cg-pro-api-key": this.key, accept: "application/json" }, signal });
        status = res.status;
        if (res.ok) {
          const body = await res.json();
          this.okAt = Date.now();
          return body;
        }
      } catch {
        status = 0; // network trouble or timeout: retried like a server error
      }
      last = status;
      // 408 = CoinGecko timed out on its side (9 Dec 20:00 UTC: one megafilter page threw away a whole Births settle census)
      const retryable = status === 0 || status === 408 || status === 429 || status >= 500 || (status === 400 && pathname === "/onchain/pools/megafilter");
      if (!retryable) throw new Error(`CoinGecko ${pathname}: HTTP ${status}`);
      if (attempt < this.maxRetries) {
        const pause = Math.min(30_000, 1000 * 2 ** attempt);
        if (pause >= left()) break; // the next try couldn't start before the deadline
        await this.sleep(pause);
      }
    }
    throw new Error(`CoinGecko ${pathname}: HTTP ${last} after ${this.maxRetries + 1} tries`);
  }
}

/** The key from CG_API_KEY, else from whichever line of the local env.txt holds it (never printed). */
export function cgKeyFromEnv(envFile = "C:/Users/user/Documents/env.txt"): string {
  const k = process.env.CG_API_KEY;
  if (k) return k.trim();
  const m = fs.readFileSync(envFile, "utf8").match(/CG-[A-Za-z0-9]{10,}/);
  if (!m) throw new Error("no CoinGecko key (set CG_API_KEY)");
  return m[0];
}
