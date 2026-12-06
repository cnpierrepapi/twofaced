// Line history: backfill windows from one census (real 6 Dec data) and the store that keeps each market's results.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { censusWindow, type PageFetcher } from "./census.js";
import { HistoryStore, windowsFrom } from "./history.js";
import { lineFromHistory } from "./line.js";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const fx = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(HERE, "fixtures", "census-2026-12-06.json.gz"))).toString("utf8"));
const pagesOf = (pages: any[]): PageFetcher => async (n) => pages[n - 1] ?? { data: [] };

test("backfill: windows cut from one census match a census of each window, on real data", async () => {
  const end = Math.floor(Date.parse(fx.T1) / 1000);
  // one census back 75 minutes covers five 15-minute windows
  const all = await censusWindow(pagesOf(fx.pages), end - 75 * 60, end);
  const windows = windowsFrom(all.pools, end, 900, 5);
  assert.equal(windows.length, 5);
  assert.deepEqual(windows.map((w) => w.end), [end - 3600, end - 2700, end - 1800, end - 900, end]);
  for (const w of windows) {
    const direct = await censusWindow(pagesOf(fx.pages), w.end - 900, w.end);
    assert.equal(w.value, direct.count, `window ending ${new Date(w.end * 1000).toISOString()}`);
    assert.ok(w.backfilled);
  }
  assert.ok(windows.every((w) => w.value > 300), "a 15-minute window held 300+ new pools on 5-6 Dec");
});

test("store: one entry per window end, oldest first, last 48 kept, survives a restart", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cg-history-"));
  const file = path.join(dir, "cg-history.json");
  const h = new HistoryStore(file);
  h.add("births_15m", { end: 2000, value: 20 });
  h.add("births_15m", { end: 1000, value: 10 });
  h.add("births_15m", { end: 2000, value: 999 }); // same window again: ignored
  assert.deepEqual(h.values("births_15m"), [10, 20]);
  for (let i = 0; i < 60; i++) h.add("births_1h", { end: 10_000 + i, value: i });
  assert.equal(h.values("births_1h").length, 48);
  assert.equal(h.values("births_1h")[0], 12);
  const again = new HistoryStore(file);
  assert.deepEqual(again.values("births_15m"), [10, 20]);
  assert.equal(lineFromHistory(again.values("births_1h")), 56); // last 6: 54..59 -> floor((56+57)/2)
  assert.deepEqual(again.values("club_100"), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
