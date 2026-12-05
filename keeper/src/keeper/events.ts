// The keeper's event log: one JSON line per event to stdout (Railway logs) and to DATA_DIR/events.jsonl (a Railway
// volume, so the history survives restarts and redeploys). Nothing secret is ever logged.
import fs from "node:fs";
import path from "node:path";
import type { Ev } from "./watch.js";

export const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), "data");
const FILE = path.join(DATA_DIR, "events.jsonl");
fs.mkdirSync(DATA_DIR, { recursive: true });

/**
 * Seconds to add to this machine's clock to get the chain's clock. The program judges every deadline by the
 * chain's clock, so the keeper must too (found 4 Dec: the dev PC ran ~6 s slow). Kept as the median of recent
 * samples of (rollup block time - local time).
 */
let clockOffset = 0;
const offsetSamples: number[] = [];
export function addClockSample(offsetSeconds: number) {
  offsetSamples.push(offsetSeconds);
  if (offsetSamples.length > 7) offsetSamples.shift();
  const s = [...offsetSamples].sort((a, b) => a - b);
  clockOffset = s[Math.floor(s.length / 2)];
}
export const clockOffsetSeconds = () => clockOffset;
export const nowSec = () => Math.floor(Date.now() / 1000 + clockOffset);

const listeners: ((ev: Ev) => void)[] = [];
/** Called with every event after it is logged (the Telegram alerts hang off this). A listener can't break logging. */
export function onEmit(f: (ev: Ev) => void) { listeners.push(f); }

export function emit(type: string, fields: Record<string, unknown> = {}): Ev {
  const ev: Ev = { ts: nowSec(), iso: new Date(Date.now() + clockOffset * 1000).toISOString(), type, ...fields };
  const line = JSON.stringify(ev, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  console.log(line);
  try {
    fs.appendFileSync(FILE, line + "\n");
  } catch (e: any) {
    console.error(`events file write failed: ${e?.message ?? e}`);
  }
  for (const f of listeners) try { f(ev); } catch { /* never let an alert break the log */ }
  return ev;
}

export function readEvents(since = 0): Ev[] {
  if (!fs.existsSync(FILE)) return [];
  const out: Ev[] = [];
  for (const line of fs.readFileSync(FILE, "utf8").split("\n")) {
    if (!line) continue;
    try {
      const e = JSON.parse(line);
      if (e.ts >= since) out.push(e);
    } catch { /* a torn last line after a crash: skip it */ }
  }
  return out;
}

/** The last event written by an earlier run (to measure the outage before this start). */
export function lastEvent(): Ev | null {
  if (!fs.existsSync(FILE)) return null;
  const size = fs.statSync(FILE).size;
  const fd = fs.openSync(FILE, "r");
  const len = Math.min(size, 64 * 1024);
  const buf = Buffer.alloc(len);
  fs.readSync(fd, buf, 0, len, size - len);
  fs.closeSync(fd);
  const lines = buf.toString("utf8").split("\n").filter(Boolean).reverse();
  for (const l of lines) {
    try { return JSON.parse(l); } catch { /* skip torn line */ }
  }
  return null;
}

/** What kind of network trouble an error message is, for the report's error counts. */
export function rpcKind(message: string): string {
  if (/429|too many requests/i.test(message)) return "429";
  if (/401|403|unauthori[sz]ed|forbidden|authenticate|token/i.test(message)) return "auth";
  if (/timed? ?out|timeout|not confirmed/i.test(message)) return "timeout";
  if (/blockhash/i.test(message)) return "blockhash";
  if (/fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|socket|network|50[0-9]/i.test(message)) return "network";
  return "other";
}
