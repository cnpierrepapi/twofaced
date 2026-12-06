// Public, read-only pieces of the keeper for the app and for anyone checking a round (PLAN 14c):
//  - proofFile: maps /proof/<market or batch>/<sha256>.json.gz to a sealed snapshot on disk, and nothing else
//  - RollingBirths: new Solana pools as they appear, for the app's "so far" count while a births round runs. It is a
//    live view only: rounds settle on their own one-shot census (reports.ts), never on this.
import fs from "node:fs";
import path from "node:path";
import { CG_MARKETS } from "../cg/markets.js";
import { PAGE_CONCURRENCY, censusWindow, type PageFetcher, type Pool } from "../cg/census.js";

const PROOF_DIRS = new Set([...CG_MARKETS.map((m) => m.key), "batch"]);

/** The file behind a /proof URL, or null (bad shape, unknown market, not a sealed file that exists). */
export function proofFile(snapDir: string, pathname: string): string | null {
  const m = /^\/proof\/([a-z0-9_]+)\/([0-9a-f]{64})\.json\.gz$/.exec(pathname);
  if (!m || !PROOF_DIRS.has(m[1])) return null;
  const file = path.join(snapDir, m[1], `${m[2]}.json.gz`);
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
}

/** Pools by id, kept for `keepSeconds`. A poll reads newest-first back to two minutes before the newest pool it
 * already has (the first poll reads back `keepSeconds`), so a minute's poll is one batch of pages. */
export class RollingBirths {
  private pools = new Map<string, Pool>();
  private newest = 0;
  constructor(private fetchPage: PageFetcher, private keepSeconds = 2 * 3600 + 600) {}

  async poll(now: number): Promise<void> {
    const first = this.pools.size === 0;
    const start = first ? now - this.keepSeconds : this.newest - 120;
    // the first read is long (6 pages at a time); later ones need a few pages (3 at a time keeps the budget down)
    const r = await censusWindow(this.fetchPage, start, now + 86_400, { concurrency: first ? PAGE_CONCURRENCY : 3, maxPages: 1_000 });
    for (const p of r.pools) {
      if (!this.pools.has(p.id)) this.pools.set(p.id, p);
      this.newest = Math.max(this.newest, p.createdAt);
    }
    this.prune(now);
  }

  prune(now: number) {
    for (const [id, p] of this.pools) if (p.createdAt < now - this.keepSeconds) this.pools.delete(id);
  }

  /** Pools created in [start, end) seen so far. */
  count(start: number, end: number): number {
    let n = 0;
    for (const p of this.pools.values()) if (p.createdAt >= start && p.createdAt < end) n++;
    return n;
  }

  size() { return this.pools.size; }
}
