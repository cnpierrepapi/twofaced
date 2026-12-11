// What the keeper reports to the program at open / lock / settle, for each CoinGecko market (PLAN 14c).
// HIS MODEL (8 Dec): one window per round, measured while betting is open, result at close (cg/markets.ts). Here
// `lockTs` is the round's close: betting and the measurement both end there; open = lockTs - betting.
//   open    OVER/UNDER markets: the line = median of the market's last 6 results (history), sealed
//           Crown: the #1 trending pool NOW is the champion; race: both categories' caps NOW (sealed, and saved to
//           DATA_DIR/open-reports.json so a keeper restart can still lock the round)
//   lock    hands in what open read (no new read); a round opened under the old timing reads now, as before
//   settle  births: pools created in [open - LAG, close - LAG); $100 club: the class born in [open - 1h, open), $100+
//           h1 volume read now; Crown: the top 3; race: both caps again. Old-timing rounds keep their old windows.
// One read per market round, shared by its SOL and USDC tables (same number, same snapshot, same hash), cached by
// (market, step, lock time); a failed read isn't cached. Every snapshot is sealed, saved under DATA_DIR/snapshots and
// queued for the 10-minute Solana memo (ProofBatcher).
import { PublicKey } from "@solana/web3.js";
import type { Pool } from "../cg/census.js";
import { HistoryStore, windowsFrom } from "../cg/history.js";
import { lineFromHistory, LINE_HISTORY } from "../cg/line.js";
import { BIRTHS_LAG, CG_MARKETS, marketDef, type MarketDef } from "../cg/markets.js";
import fs from "node:fs";
import path from "node:path";
import { saveSnapshot, type Snapshot } from "../cg/snapshot.js";
import { SETTLE_WINDOW } from "./decide.js";

type Snap = Omit<Snapshot, "market" | "step" | "table">;

/** The CoinGecko reads the keeper needs (cg/fetch.ts in production, fakes in tests). */
export interface Readers {
  /** `retryUntil` (ms since epoch): keep asking for a failed page until then, keeping the pages already read */
  births(start: number, end: number, retryUntil?: number): Promise<{ count: number; snap: Snap }>;
  club(classStart: number, classEnd: number, retryUntil?: number): Promise<{ count: number; snap: Snap }>;
  crown(): Promise<{ top: string[]; addresses: string[]; names?: string[]; snap: Snap }>;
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
/** Seconds kept back from the program's settle window for sealing the snapshot and sending the settle. */
export const SETTLE_SEND_MARGIN = 40;
const m0 = (market: number) => marketDef(market);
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

/** What Crown and the race read when a round opened, by "market:close", kept on disk for the lock. */
interface OpenRead { subject: string; a: number; b: number; hash: number[]; name?: string }
/** A round whose close comes this long after its lock was opened under the old timing (counting after betting). */
const OLD_TIMING = 60;

export class Reports {
  private cache = new Map<string, Promise<any>>();
  private opens: Record<string, OpenRead> = {};
  private openFile: string;

  constructor(private readers: Readers, private history: HistoryStore, private snapDir: string, private batch: ProofBatcher) {
    this.openFile = path.join(path.dirname(snapDir), "open-reports.json");
    if (fs.existsSync(this.openFile)) this.opens = JSON.parse(fs.readFileSync(this.openFile, "utf8"));
  }

  private saveOpen(key: string, r: OpenRead) {
    this.opens[key] = r;
    const keys = Object.keys(this.opens);
    if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete this.opens[k];
    fs.mkdirSync(path.dirname(this.openFile), { recursive: true });
    fs.writeFileSync(this.openFile, JSON.stringify(this.opens));
  }

  /** Crown's champion for the round closing at `lockTs` (named when it opened), for the app's card. */
  champion(lockTs: number): string | null {
    return this.opens[`2:${lockTs}`]?.subject ?? null;
  }
  championName(lockTs: number): string | null {
    return this.opens[`2:${lockTs}`]?.name ?? null;
  }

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
    if (m.kind === "crown" || m.kind === "race") {
      return this.once(`open:${market}:${lockTs}`, async () => {
        const have = this.opens[`${market}:${lockTs}`];
        if (have) return { line: 0n, hash: have.hash };
        if (m.kind === "crown") {
          const r = await this.readers.crown();
          const hash = this.seal(m, "open", lockTs, r.snap);
          this.saveOpen(`${market}:${lockTs}`, { subject: r.addresses[0], a: 0, b: 0, hash, name: r.names?.[0] });
          return { line: 0n, hash };
        }
        const r = await this.readers.race();
        const hash = this.seal(m, "open", lockTs, r.snap);
        this.saveOpen(`${market}:${lockTs}`, { subject: DEFAULT_KEY, a: r.a, b: r.b, hash });
        return { line: 0n, hash };
      });
    }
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
      const o = this.opens[`${market}:${lockTs}`];
      if (o) return { a: BigInt(o.a), b: BigInt(o.b), subject: o.subject, top: [], hash: o.hash };
      // opened under the old timing (or before this keeper saved open reads): read now, as it used to
      if (m.kind === "crown") {
        const r = await this.readers.crown();
        return { a: 0n, b: 0n, subject: r.addresses[0], top: [], hash: this.seal(m, "lock", lockTs, r.snap) };
      }
      const r = await this.readers.race();
      return { a: BigInt(r.a), b: BigInt(r.b), subject: DEFAULT_KEY, top: [], hash: this.seal(m, "lock", lockTs, r.snap) };
    });
  }

  /** `closeTs` tells a round opened under the old timing (close well after lock) from a new one. */
  settle(market: number, lockTs: number, closeTs: number = lockTs + m0(market).delay): Promise<Report> {
    const m = marketDef(market);
    const old = closeTs - lockTs > OLD_TIMING;
    // a failed CoinGecko page is asked for again until this, so the settle can still land inside the program's window
    const retryUntil = (closeTs + SETTLE_WINDOW - SETTLE_SEND_MARGIN) * 1000;
    return this.once(`settle:${market}:${lockTs}`, async () => {
      switch (m.key) {
        case "births_1h":
        case "births_15m": {
          // new: the round's own window shifted by CoinGecko's listing delay; old: counted after lock, 5 min delay
          const [from, to] = old ? [lockTs, closeTs - 300] : [lockTs - m.betting - BIRTHS_LAG, lockTs - BIRTHS_LAG];
          const r = await this.readers.births(from, to, retryUntil);
          this.history.add(m.key, { end: lockTs, value: r.count });
          return { a: BigInt(r.count), b: 0n, subject: DEFAULT_KEY, top: [], hash: this.seal(m, "close", lockTs, r.snap) };
        }
        case "club_100": {
          // new: the class born in the hour before the round opened; old: the hour before lock
          const open = old ? lockTs : lockTs - m.betting;
          const r = await this.readers.club(open - 3600, open, retryUntil);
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
        const lastClose = Math.floor(now / m.betting) * m.betting; // the last round that has closed
        const end = lastClose - BIRTHS_LAG; // its window, shifted by the listing delay
        return { m, lastClose, end, start: end - LINE_HISTORY * m.betting };
      });
      const start = Math.min(...plans.map((p) => p.start));
      const end = Math.max(...plans.map((p) => p.end));
      const pools = await this.readers.birthsPools(start, end);
      for (const p of plans) {
        for (const w of windowsFrom(pools, p.end, p.m.betting, LINE_HISTORY)) this.history.add(p.m.key, { ...w, end: w.end + BIRTHS_LAG });
      }
    }
    if (need(club)) {
      const close = Math.floor(now / club.betting) * club.betting; // the last club round that has closed
      const open = close - club.betting;
      const r = await this.readers.club(open - 3600, open);
      this.history.add(club.key, { end: close, value: r.count, backfilled: true });
    }
  }
}

/** Markets the reports cover, for the keeper's start-up log. */
export const REPORTED = CG_MARKETS.map((m) => m.key);
