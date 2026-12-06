// Each OVER/UNDER market's past results (the line = their median, line.ts), kept in DATA_DIR/cg-history.json.
// Every settled round adds its number. On a first start with no history, the keeper backfills it from CoinGecko:
// one census of the last hours gives the past births windows (both births markets), and the $100 club gets one value
// for the class that just finished (h1 volume can only be read for "the last hour", so older classes can't be rebuilt).
// Backfilled births are counted hours after the fact, so late-indexed pools are in (up to ~7.5% more than the live
// 5-minute rule sees): a starting line only; real results replace them within 6 rounds.
import fs from "node:fs";
import path from "node:path";
import type { Pool } from "./census.js";

export interface HistoryEntry { /** window end (unix s) */ end: number; value: number; backfilled?: boolean }
export type History = Record<string, HistoryEntry[]>;

const KEEP = 48;

export class HistoryStore {
  private data: History = {};
  constructor(private file: string) {
    if (fs.existsSync(file)) this.data = JSON.parse(fs.readFileSync(file, "utf8"));
  }
  values(market: string): number[] {
    return (this.data[market] ?? []).map((e) => e.value);
  }
  entries(market: string): HistoryEntry[] {
    return [...(this.data[market] ?? [])];
  }
  /** Adds a result (once per window end), oldest first, keeps the last 48. */
  add(market: string, e: HistoryEntry): void {
    const list = (this.data[market] ??= []);
    if (list.some((x) => x.end === e.end)) return;
    list.push(e);
    list.sort((a, b) => a.end - b.end);
    this.data[market] = list.slice(-KEEP);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 1));
  }
}

/** Counts per window from one census: windows of `size` seconds ending at end, end - size, ... (`count` of them),
 * oldest first. Every pool must come from a census that reaches back past the oldest window. */
export function windowsFrom(pools: Pool[], end: number, size: number, count: number): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  for (let k = count - 1; k >= 0; k--) {
    const e = end - k * size;
    const s = e - size;
    out.push({ end: e, value: pools.filter((p) => p.createdAt >= s && p.createdAt < e).length, backfilled: true });
  }
  return out;
}
