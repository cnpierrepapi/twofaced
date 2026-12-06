// Check a TWO FACED round's CoinGecko number yourself (PLAN 14a). Every number the keeper reports comes from one
// sealed snapshot: the CoinGecko responses (trimmed to the fields the count reads), the window, and the result. Its
// sha256 is on the round (open/lock/close_hash) and in a 10-minute Solana memo.
//
//   npx tsx src/cg/verify.ts <snapshot .json.gz file or https://.../proof/<market>/<sha256>.json.gz>
//
// It checks the file's sha256 against its name, then recounts the result from the responses with the same rules the
// keeper uses (census.ts, crown.ts, race.ts) and says whether they agree.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { CLUB_MIN_H1_USD, parsePool, type Pool } from "./census.js";
import { trendingTop } from "./crown.js";
import { CROWN_TOP_N } from "./markets.js";
import { raceCaps } from "./race.js";
import type { Snapshot } from "./snapshot.js";

const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

function windowPools(s: Snapshot): Pool[] {
  const w = s.query.window;
  if (!w) throw new Error("snapshot has no window");
  const start = sec(w.start), end = sec(w.end);
  const seen = new Map<string, Pool>();
  for (const page of s.responses) for (const r of page?.data ?? []) { const p = parsePool(r); if (!seen.has(p.id)) seen.set(p.id, p); }
  return [...seen.values()].filter((p) => p.createdAt >= start && p.createdAt < end);
}

/** Recounts a snapshot's result from its own responses. */
export function recount(s: Snapshot): { ok: boolean; reported: unknown; recounted: unknown } {
  switch (s.market) {
    case "births_1h":
    case "births_15m": {
      const n = windowPools(s).length;
      return { ok: n === s.result.count, reported: s.result.count, recounted: n };
    }
    case "club_100": {
      const n = windowPools(s).filter((p) => p.h1 >= CLUB_MIN_H1_USD).length;
      return { ok: n === s.result.count, reported: s.result.count, recounted: n };
    }
    case "crown": {
      const top = trendingTop(s.responses[0], CROWN_TOP_N);
      return { ok: JSON.stringify(top) === JSON.stringify(s.result.top), reported: s.result.top, recounted: top };
    }
    case "race": {
      const { a, b } = raceCaps(s.responses[0]);
      return { ok: a === s.result.a && b === s.result.b, reported: [s.result.a, s.result.b], recounted: [a, b] };
    }
    default:
      throw new Error(`nothing to recount for ${s.market}`);
  }
}

async function main(arg: string) {
  const gz = /^https?:/.test(arg) ? Buffer.from(await (await fetch(arg)).arrayBuffer()) : fs.readFileSync(arg);
  const bytes = zlib.gunzipSync(gz);
  const sha = crypto.createHash("sha256").update(bytes).digest("hex");
  const named = path.basename(arg).replace(/\.json\.gz$/, "");
  console.log(`sha256 ${sha} ${named === sha ? "matches the file name" : `does NOT match the file name (${named})`}`);
  const s: Snapshot = JSON.parse(bytes.toString("utf8"));
  console.log(`${s.market} ${s.step} (${s.table}), taken ${s.takenAt}${s.query.window ? `, window ${s.query.window.start} to ${s.query.window.end}` : ""}`);
  if (s.market === "batch") { console.log(`a proof batch of ${s.result.count} snapshots:`, s.responses[0]); return; }
  if (s.step === "open") { console.log("an open: the line", s.result.line, "from the last results", s.result.from); return; }
  const r = recount(s);
  console.log(`reported ${JSON.stringify(r.reported)}, recounted ${JSON.stringify(r.recounted)}: ${r.ok ? "AGREE" : "DISAGREE"}`);
}

if (process.argv[1] && /verify\.ts$/.test(process.argv[1])) {
  const arg = process.argv[2];
  if (!arg) { console.log("usage: npx tsx src/cg/verify.ts <snapshot.json.gz | proof URL>"); process.exit(1); }
  main(arg).catch((e) => { console.error(`${e?.message ?? e}`); process.exit(1); });
}
