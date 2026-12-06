// What the keeper reports to the program at open / lock / settle, for each CoinGecko market (PLAN 14c).
//   open    OVER/UNDER markets: the line = median of the market's last 6 results (history), sealed
//   lock    Crown: the #1 trending pool is the champion; race: both categories' market caps
//   settle  births: pools created in [lock, lock + run); $100 club: the class born in [lock - 1h, lock), $100+ h1
//           volume read now; Crown: the top 3; race: both caps again
// One read per market round, shared by its SOL and USDC tables (same number, same snapshot, same hash), cached by
// (market, step, lock time); a failed read isn't cached. Every snapshot is sealed, saved under DATA_DIR/snapshots and
// queued for the 10-minute Solana memo (ProofBatcher).
import { PublicKey } from "@solana/web3.js";
import type { Pool } from "../cg/census.js";
import { HistoryStore, windowsFrom } from "../cg/history.js";
import { lineFromHistory, LINE_HISTORY } from "../cg/line.js";
import { CG_MARKETS, marketDef, type MarketDef } from "../cg/markets.js";
import { saveSnapshot, type Snapshot } from "../cg/snapshot.js";

type Snap = Omit<Snapshot, "market" | "step" | "table">;

/** The CoinGecko reads the keeper needs (cg/fetch.ts in production, fakes in tests). */
export interface Readers {
  births(start: number, end: number): Promise<{ count: number; snap: Snap }>;
  club(classStart: number, classEnd: number): Promise<{ count: number; snap: Snap }>;
  crown(): Promise<{ top: string[]; addresses: string[]; snap: Snap }>;
  race(): Promise<{ a: number; b: number; snap: Snap }>;
  /** every pool created in [start, end) (backfill only; no snapshot) */
  birthsPools(start: number, end: number): Promise<Pool[]>;
}

export interface Report {
  a: bigint;
  b: bigint;
  /** Crown's champion at lock (base58); the default key otherwise */
  subject: string;
  /** Crown's top pools at close (base58) */
  top: string[];
  /** sha256 of the sealed snapshot behind the report (zeros when the step reports nothing) */
  hash: number[];
}

export const ZERO_HASH: number[] = Array(32).fill(0);
const DEFAULT_KEY = PublicKey.default.toBase58();
const iso = (unix: number) => new Date(unix * 1000).toISOString();

export interface ProofEntry { market: string; step: string; lockTs: number; sha256: string }

/** Collects the fingerprint of every sealed snapshot; every 10 minutes the keeper seals the list itself and writes
 * its hash to Solana in one memo, so the proof outlives the rollup's copy of the round. */
export class ProofBatcher {
  private queue: ProofEntry[] = [];
  constructor(private dir: string) {}
  add(e: ProofEntry) { this.queue.push(e); }
  pending(): ProofEntry[] { return [...this.queue]; }
  flush(now: number): { sha256: string; entries: ProofEntry[]; memo: string; file: string } | null {
    if (!this.queue.length) return null;
    const entries = this.queue;
    this.queue = [];
    const s = saveSnapshot(this.dir, {
      market: "batch", step: "close", table: "proof batch", takenAt: iso(now),
      query: { path: "keeper/proof-batch", params: { count: entries.length } }, responses: [entries], result: { count: entries.length },
    });
    return { sha256: s.sha256, entries, memo: memoText(s.sha256), file: s.file };
  }
  /** A memo that didn't land: its entries go back to the front of the queue. */
  requeue(f: { entries: ProofEntry[] }) { this.queue = [...f.entries, ...this.queue]; }
}

export const memoText = (batchSha256: string) => `twofaced proof ${batchSha256}`;

export class Reports {
  private cache = new Map<string, Promise<any>>();

  constructor(private readers: Readers, private history: HistoryStore, private snapDir: string, private batch: ProofBatcher) {}

  /** One promise per (step, market, lock time): concurrent and repeated asks share it; a failure is forgotten. */
  private once<T>(key: string, make: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit) return hit;
    const p = make().catch((e) => { this.cache.delete(key); throw e; });
    this.cache.set(key, p);
    if (this.cache.size > 500) for (const k of [...this.cache.keys()].slice(0, 250)) this.cache.delete(k);
    return p;
  }

  private seal(m: MarketDef, step: "open" | "lock" | "close", lockTs: number, snap: Snap): number[] {
    const s = saveSnapshot(this.snapDir, { market: m.key, step, table: `round locking ${iso(lockTs)}`, ...snap });
    this.batch.add({ market: m.key, step, lockTs, sha256: s.sha256 });
    return s.hash;
  }

  open(market: number, lockTs: number): Promise<{ line: bigint; hash: number[] }> {
    const m = marketDef(market);
    if (m.kind !== "over_under") return Promise.resolve({ line: 0n, hash: ZERO_HASH });
    return this.once(`open:${market}:${lockTs}`, async () => {
      const from = this.history.values(m.key).slice(-LINE_HISTORY);
      const line = lineFromHistory(from);
      if (line === null) throw new Error(`${m.key}: no history for a line yet`);
      const hash = this.seal(m, "open", lockTs, {
        takenAt: new Date().toISOString(), query: { path: "keeper/history", params: { market: m.key, take: LINE_HISTORY } },
        responses: [this.history.entries(m.key).slice(-LINE_HISTORY)], result: { line, from },
      });
      return { line: BigInt(line), hash };
    });
  }

  lock(market: number, lockTs: number): Promise<Report> {
    const m = marketDef(market);
    if (m.kind === "over_under") return Promise.resolve({ a: 0n, b: 0n, subject: DEFAULT_KEY, top: [], hash: ZERO_HASH });
    return this.once(`lock:${market}:${lockTs}`, async () => {
      if (m.kind === "crown") {
        const r = await this.readers.crown();
        return { a: 0n, b: 0n, subject: r.addresses[0], top: [], hash: this.seal(m, "lock", lockTs, r.snap) };
      }
      const r = await this.readers.race();
      return { a: BigInt(r.a), b: BigInt(r.b), subject: DEFAULT_KEY, top: [], hash: this.seal(m, "lock", lockTs, r.snap) };
    });
  }

  settle(market: number, lockTs: number): Promise<Report> {
    const m = marketDef(market);
    return this.once(`settle:${market}:${lockTs}`, async () => {
      switch (m.key) {
        case "births_1h":
        case "births_15m": {
          const end = lockTs + m.run;
          const r = await this.readers.births(lockTs, end);
          this.history.add(m.key, { end, value: r.count });
          return { a: BigInt(r.count), b: 0n, subject: DEFAULT_KEY, top: [], hash: this.seal(m, "close", lockTs, r.snap) };
        }
        case "club_100": {
          const r = await this.readers.club(lockTs - 3600, lockTs);
          this.history.add(m.key, { end: lockTs, value: r.count });
          return { a: BigInt(r.count), b: 0n, subject: DEFAULT_KEY, top: [], hash: this.seal(m, "close", lockTs, r.snap) };
        }
        case "crown": {
          const r = await this.readers.crown();
          return { a: 0n, b: 0n, subject: DEFAULT_KEY, top: r.addresses, hash: this.seal(m, "close", lockTs, r.snap) };
        }
        case "race": {
          const r = await this.readers.race();
          return { a: BigInt(r.a), b: BigInt(r.b), subject: DEFAULT_KEY, top: [], hash: this.seal(m, "close", lockTs, r.snap) };
        }
      }
    });
  }

  /** First start (or a market with no history): births windows from ONE census back to the oldest window needed,
   * and one $100 club value for the class whose settle time has just passed. Markets with history are left alone. */
  async backfill(now: number): Promise<void> {
    const b1 = marketDef(0), club = marketDef(1), b15 = marketDef(3);
    const need = (m: MarketDef) => this.history.values(m.key).length === 0;
    const births = [b1, b15].filter(need);
    if (births.length) {
      const plans = births.map((m) => {
        const lastEnd = Math.floor((now - m.delay) / m.run) * m.run; // the last window whose settle delay has passed
        return { m, lastEnd, start: lastEnd - LINE_HISTORY * m.run };
      });
      const start = Math.min(...plans.map((p) => p.start));
      const end = Math.max(...plans.map((p) => p.lastEnd));
      const pools = await this.readers.birthsPools(start, end);
      for (const p of plans) for (const w of windowsFrom(pools, p.lastEnd, p.m.run, LINE_HISTORY)) this.history.add(p.m.key, w);
    }
    if (need(club)) {
      const lock = Math.floor((now - club.run - club.delay) / club.spacing) * club.spacing; // that round's lock time
      const r = await this.readers.club(lock - 3600, lock);
      this.history.add(club.key, { end: lock, value: r.count, backfilled: true });
    }
  }
}

/** Markets the reports cover, for the keeper's start-up log. */
export const REPORTED = CG_MARKETS.map((m) => m.key);
