// The public check (PLAN 14a): from a sealed snapshot alone, recount the number the keeper reported.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { trimPage } from "./census.js";
import { recount } from "./verify.js";
import type { Snapshot } from "./snapshot.js";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const fx = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(HERE, "fixtures", "census-2026-12-06.json.gz"))).toString("utf8"));
const trending = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "trending-2026-12-05.json"), "utf8"));
const cats = JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", "categories-2026-12-05.json"), "utf8"));
const iso = (s: string) => new Date(Math.floor(Date.parse(s) / 1000) * 1000).toISOString();

const births = (count: number): Snapshot => ({
  market: "births_1h", step: "close", table: "t", takenAt: fx.takenAt,
  query: { path: "/onchain/pools/megafilter", params: {}, window: { start: iso(fx.T0), end: iso(fx.T1) } },
  responses: fx.pages.map(trimPage), result: { count },
});

test("births: the recount from the snapshot's own pages matches what was reported (1,812), and catches a wrong report", () => {
  assert.deepEqual(recount(births(1812)), { ok: true, reported: 1812, recounted: 1812 });
  assert.deepEqual(recount(births(1813)), { ok: false, reported: 1812 + 1, recounted: 1812 });
});

test("$100 club, crown and race recount too", () => {
  const club: Snapshot = {
    market: "club_100", step: "close", table: "t", takenAt: fx.takenAt,
    query: { path: "/onchain/pools/megafilter", params: {}, window: { start: iso(new Date((Math.floor(Date.parse(fx.T0) / 1000) - 3600) * 1000).toISOString()), end: iso(fx.T0) } },
    responses: fx.clubPages.map(trimPage), result: { count: 208 },
  };
  assert.equal(recount(club).recounted, 208);
  const crown: Snapshot = { market: "crown", step: "lock", table: "t", takenAt: "x", query: { path: "/p", params: {} }, responses: [trending], result: { top: trending.data.slice(0, 3).map((p: any) => p.id) } };
  assert.equal(recount(crown).ok, true);
  const race: Snapshot = { market: "race", step: "close", table: "t", takenAt: "x", query: { path: "/p", params: {} }, responses: [cats], result: { a: 1_547_995_104, b: 2_360_026_169 } };
  assert.deepEqual(recount(race), { ok: true, reported: [1_547_995_104, 2_360_026_169], recounted: [1_547_995_104, 2_360_026_169] });
});
