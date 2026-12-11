// Births and the $100 club, counted from REAL CoinGecko megafilter pages (the 6 Dec 00:11 UTC census, trimmed to the
// fields we read; fixtures/ built by RESEARCH/longtail_tools/make_cg_fixtures.py, which also computed the expected
// answers in Python). Window rule everywhere: start <= pool_created_at < end.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import path from "node:path";
import { censusWindow, clubCount, clubAgeBand, parsePool, trimPage, type PageFetcher } from "./census.js";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const fx = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(HERE, "fixtures", "census-2026-12-06.json.gz"))).toString("utf8"));
const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const T0 = sec(fx.T0);
const T1 = sec(fx.T1);

/** Serves fixture pages like the API: page n (1-based), an empty page past the end; counts what was asked. */
function server(pages: any[]) {
  const asked: number[] = [];
  const fetchPage: PageFetcher = async (page) => {
    asked.push(page);
    return pages[page - 1] ?? { data: [] };
  };
  return { fetchPage, asked };
}

const pool = (id: string, createdIso: string, h1 = "0", h24 = "0") => ({
  id, type: "pool",
  attributes: { name: id, pool_created_at: createdIso, volume_usd: { h1, h24 } },
  relationships: { dex: { data: { id: "pump-fun" } } },
});

test("parsePool reads id, creation time (unix seconds), name, dex and volumes", () => {
  const p = parsePool(pool("solana_A", "2026-12-06T00:11:41Z", "12.5", "100"));
  assert.deepEqual(p, { id: "solana_A", createdAt: sec("2026-12-06T00:11:41Z"), name: "solana_A", dex: "pump-fun", h1: 12.5, h24: 100 });
  // CoinGecko sends null volumes for brand-new pools: they count as 0
  assert.equal(parsePool({ ...pool("solana_B", "2026-12-06T00:00:00Z"), attributes: { name: "B", pool_created_at: "2026-12-06T00:00:00Z", volume_usd: { h1: null, h24: null } } }).h1, 0);
  assert.throws(() => parsePool({ id: "solana_C", attributes: { volume_usd: {} } }), /pool_created_at/);
});

test("births on real data: 1,812 new Solana pools between T0 and T1 (the 6 Dec research run's own number)", async () => {
  assert.equal(fx.expected.births_T0_T1, 1812);
  const { fetchPage, asked } = server(fx.pages);
  const r = await censusWindow(fetchPage, T0, T1);
  assert.equal(r.count, 1812);
  assert.equal(r.pools.length, 1812);
  assert.ok(r.pools.every((p) => p.createdAt >= T0 && p.createdAt < T1));
  // it stops at the first page wholly older than the window, not at the end of the data
  assert.ok(asked.length < fx.pages.length, `read ${asked.length} of ${fx.pages.length} pages`);
  assert.equal(r.pagesRead, asked.length);
  assert.equal(r.raw.length, asked.length, "every page read is kept for the snapshot");
});

test("births in a 15-minute window of the same real data", async () => {
  const w = fx.expected.births_15m;
  const r = await censusWindow(server(fx.pages).fetchPage, sec(w.start), sec(w.end));
  assert.equal(r.count, w.count);
  assert.equal(r.count, 410); // whole-second window 23:37:45-23:52:45 UTC, 5 Dec
});

test("window edges: a pool created exactly at the start counts, exactly at the end does not", async () => {
  const pages = [
    { data: [pool("solana_end", "2026-12-06T01:00:00Z"), pool("solana_in", "2026-12-06T00:30:00Z"), pool("solana_start", "2026-12-06T00:00:00Z")] },
    { data: [pool("solana_old", "2026-12-05T23:59:59Z")] },
  ];
  const r = await censusWindow(server(pages).fetchPage, sec("2026-12-06T00:00:00Z"), sec("2026-12-06T01:00:00Z"));
  assert.deepEqual(r.pools.map((p) => p.id).sort(), ["solana_in", "solana_start"]);
});

test("a pool seen on two pages (new pools push the list down while we page) is counted once", async () => {
  const pages = [
    { data: [pool("solana_a", "2026-12-06T00:50:00Z"), pool("solana_b", "2026-12-06T00:40:00Z")] },
    { data: [pool("solana_b", "2026-12-06T00:40:00Z"), pool("solana_c", "2026-12-06T00:30:00Z")] },
    { data: [pool("solana_x", "2026-12-05T23:00:00Z")] },
  ];
  const r = await censusWindow(server(pages).fetchPage, sec("2026-12-06T00:00:00Z"), sec("2026-12-06T01:00:00Z"));
  assert.equal(r.count, 3);
});

test("paging stops on an empty page, and refuses to settle on a census it couldn't finish", async () => {
  const pages = [{ data: [pool("solana_a", "2026-12-06T00:50:00Z")] }];
  const r = await censusWindow(server(pages).fetchPage, sec("2026-12-06T00:00:00Z"), sec("2026-12-06T01:00:00Z"));
  assert.equal(r.count, 1);
  // the page cap is hit while every page is still inside the window: no number rather than a short one
  const endless: PageFetcher = async (page) => ({ data: [pool(`solana_${page}`, "2026-12-06T00:50:00Z")] });
  await assert.rejects(censusWindow(endless, sec("2026-12-06T00:00:00Z"), sec("2026-12-06T01:00:00Z"), { maxPages: 5 }), /5 pages/);
  // an error body from CoinGecko is not an empty page
  const broken: PageFetcher = async () => ({ status: { error_code: 429, error_message: "rate limited" } });
  await assert.rejects(censusWindow(broken, 0, 1), /no data/);
});

test("$100 club on real data: 208 of the pools born in the hour before T0 traded $100+ in the hour to T1", async () => {
  assert.equal(fx.expected.club_100, 208);
  const r = await clubCount(server(fx.clubPages).fetchPage, T0 - 3600, T0);
  assert.equal(r.count, 208);
  assert.ok(r.pools.every((p) => p.h1 >= 100 && p.createdAt >= T0 - 3600 && p.createdAt < T0));
});

test("$100 club: exactly $100 counts, $99.99 does not", async () => {
  const pages = [
    { data: [pool("solana_a", "2026-12-06T00:50:00Z", "100", "100"), pool("solana_b", "2026-12-06T00:40:00Z", "99.99", "500"),
      pool("solana_c", "2026-12-06T00:30:00Z", "4000.1", "4000.1")] },
    { data: [] },
  ];
  const r = await clubCount(server(pages).fetchPage, sec("2026-12-06T00:00:00Z"), sec("2026-12-06T01:00:00Z"));
  assert.deepEqual(r.pools.map((p) => p.id).sort(), ["solana_a", "solana_c"]);
});

test("pages are read several at a time (CoinGecko takes ~1.4 s a page) with the same count, and not much past the stop", async () => {
  const one = await censusWindow(server(fx.pages).fetchPage, T0, T1);
  for (const concurrency of [2, 6, 10]) {
    const s = server(fx.pages);
    const r = await censusWindow(s.fetchPage, T0, T1, { concurrency });
    assert.equal(r.count, 1812, `concurrency ${concurrency}`);
    assert.equal(r.pagesRead, one.pagesRead, "the snapshot keeps pages up to the stop page only");
    assert.ok(s.asked.length < one.pagesRead + concurrency, `asked ${s.asked.length} pages`);
  }
});

test("snapshots keep only the fields the count reads", () => {
  const raw = fx.pages[0];
  const full = { data: raw.data.map((p: any) => ({ ...p, attributes: { ...p.attributes, fdv_usd: "123", price_change_percentage: { h1: "5" } } })) };
  const t = trimPage(full);
  assert.equal(t.data.length, raw.data.length);
  assert.deepEqual(Object.keys(t.data[0].attributes).sort(), ["name", "pool_created_at", "volume_usd"]);
  // trimmed pages count exactly like the originals
  assert.deepEqual(t.data.map(parsePool), raw.data.map(parsePool));
});

test("$100 club asks CoinGecko for the class's age band (whole hours, never cutting the class)", () => {
  // settle 61 s after the hour that follows the class: the class is 1h01m-2h01m old
  const classEnd = 1_800_000_000, classStart = classEnd - 3600, now = classEnd + 3600 + 61;
  assert.deepEqual(clubAgeBand(classStart, classEnd, now), { pool_created_hour_min: 1, pool_created_hour_max: 3 });
  // read right at the end of the class: from age 0
  assert.deepEqual(clubAgeBand(classStart, classEnd, classEnd), { pool_created_hour_min: 0, pool_created_hour_max: 1 });
});

// 11 Dec 16:00 UTC: one page timed out (408) five times and the whole hour was read again from page 1 (Births 1h void).
test("a failed page is asked for again until the deadline; pages already read are kept, not read again", async () => {
  const { fetchPage, asked } = server(fx.pages);
  let fails = 2;
  const flaky: PageFetcher = async (page) => {
    if (page === 3 && fails > 0) { fails--; asked.push(-page); throw new Error("CoinGecko /onchain/pools/megafilter: HTTP 408 after 5 tries"); }
    return fetchPage(page);
  };
  const retried: number[] = [];
  const r = await censusWindow(flaky, T0, T1, { retryUntil: Date.now() + 60_000, onRetry: (p) => retried.push(p), sleep: async () => {} });
  const plain = await censusWindow(server(fx.pages).fetchPage, T0, T1);
  assert.equal(r.count, plain.count);
  assert.deepEqual(retried, [3, 3]);
  // page 3 failed twice then came back; no other page was asked for twice
  const good = asked.filter((p) => p > 0);
  assert.equal(new Set(good).size, good.length);
});

test("a page still failing at the deadline ends the census with no number (never a short count)", async () => {
  const failing: PageFetcher = async (page) => { if (page === 2) throw new Error("HTTP 408"); return fx.pages[page - 1]; };
  let retries = 0;
  // the census stops asking once the next ask would land past the deadline (PAGE_RETRY_PAUSE_MS ahead)
  const until = Date.now() + 3_600;
  await assert.rejects(censusWindow(failing, T0, T1, { retryUntil: until, onRetry: () => retries++, sleep: (ms) => new Promise((r) => setTimeout(r, 200)) }), /408/);
  assert.ok(retries >= 1 && retries <= 5, `retries ${retries}`);
  assert.ok(Date.now() < until, "gave up before the deadline, not after");
});

test("without a deadline the first failed page still ends the census (as before)", async () => {
  let calls = 0;
  const failing: PageFetcher = async (page) => { calls++; if (page === 1) throw new Error("HTTP 408"); return { data: [] }; };
  await assert.rejects(censusWindow(failing, T0, T1), /408/);
  assert.equal(calls, 1);
});
