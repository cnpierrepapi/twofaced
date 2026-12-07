// Crown, the category race, the line, the snapshot seal and the CoinGecko client, on REAL responses where there are
// any (fixtures/trending-2026-12-05.json, fixtures/categories-2026-12-05.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { poolAddress, trendingTop } from "./crown.js";
import { raceCaps } from "./race.js";
import { lineFromHistory, lineLabel } from "./line.js";
import { sealSnapshot, type Snapshot } from "./snapshot.js";
import { CgClient } from "./client.js";
import { CG_MARKETS, CROWN_TOP_N, RACE_CATEGORIES, marketDef } from "./markets.js";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(HERE, "fixtures", f), "utf8"));

// ------------------------------------------------------------------ markets (must match the program's constants.rs)

test("five markets with the program's ids, sides and a clock that fits 4 tables per lane", () => {
  assert.deepEqual(CG_MARKETS.map((m) => [m.id, m.key, m.kind]), [
    [0, "births_1h", "over_under"], [1, "club_100", "over_under"], [2, "crown", "crown"], [3, "births_15m", "over_under"], [4, "race", "race"],
  ]);
  assert.deepEqual(marketDef(2).sides, ["HOLDS", "FALLS"]);
  assert.deepEqual(marketDef(4).sides, ["SOLANA MEME", "AI AGENTS"]);
  assert.deepEqual(RACE_CATEGORIES, ["solana-meme-coins", "ai-agents"]);
  assert.equal(CROWN_TOP_N, 3);
  for (const m of CG_MARKETS) {
    // a round holds its table from open to close (+ settle window + pay-outs); 4 tables per lane must cover that
    const held = m.betting + m.run + m.delay + 300 + 120;
    assert.ok(held <= 4 * m.spacing, `${m.key} holds a table ${held}s, 4 tables cover ${4 * m.spacing}s`);
    assert.equal(m.betting, m.spacing, `${m.key}: one round is always taking bets`);
  }
  assert.throws(() => marketDef(5), /market 5/);
});

// ------------------------------------------------------------------ Crown

test("crown: the top 3 trending Solana pools, in order, from a real response", () => {
  const tr = read("trending-2026-12-05.json");
  const top = trendingTop(tr, 3);
  assert.deepEqual(top, tr.data.slice(0, 3).map((p: any) => p.id));
  assert.equal(top[0], "solana_6e3jZLtf4tQbWZm3f7A66jF8tfZn6MRQVrbDFgcNWarA");
  // the on-chain subject is the pool's address
  const addr = poolAddress(top[0]);
  assert.equal(addr, "6e3jZLtf4tQbWZm3f7A66jF8tfZn6MRQVrbDFgcNWarA");
  assert.doesNotThrow(() => new PublicKey(addr));
});

test("crown: refuses a short list, another network, or a broken response", () => {
  assert.throws(() => trendingTop({ data: [] }, 3), /trending/);
  assert.throws(() => trendingTop({ status: { error_code: 500 } }, 3), /trending/);
  assert.throws(() => poolAddress("base_0xabc"), /solana/);
  assert.throws(() => poolAddress("solana_notbase58!!"), /address/);
  // fewer than 3 trending pools is still a valid list (the program takes 1 to 3)
  assert.equal(trendingTop({ data: [{ id: "solana_6e3jZLtf4tQbWZm3f7A66jF8tfZn6MRQVrbDFgcNWarA" }] }, 3).length, 1);
});

// ------------------------------------------------------------------ Category race

test("race: both categories' market caps, whole dollars, from a real response", () => {
  const cats = read("categories-2026-12-05.json");
  const caps = raceCaps(cats);
  const want = (id: string) => Math.round(cats.find((c: any) => c.id === id).market_cap);
  assert.deepEqual(caps, { a: want("solana-meme-coins"), b: want("ai-agents") });
  assert.equal(caps.a, 1_547_995_104);
  assert.ok(Number.isSafeInteger(caps.a) && Number.isSafeInteger(caps.b));
});

test("race: a missing category or an empty market cap is an error, never a 0", () => {
  const cats = read("categories-2026-12-05.json");
  assert.throws(() => raceCaps(cats.filter((c: any) => c.id !== "ai-agents")), /ai-agents/);
  assert.throws(() => raceCaps(cats.map((c: any) => (c.id === "solana-meme-coins" ? { ...c, market_cap: null } : c))), /solana-meme-coins/);
  assert.throws(() => raceCaps(cats.map((c: any) => (c.id === "ai-agents" ? { ...c, market_cap: 0 } : c))), /ai-agents/);
  assert.throws(() => raceCaps({ status: { error_code: 429 } } as any), /categories/);
});

// ------------------------------------------------------------------ the line

test("line = median of the last 6 results, whole number, shown with .5", () => {
  assert.equal(lineFromHistory([1800]), 1800);
  assert.equal(lineFromHistory([5, 1, 3]), 3);
  assert.equal(lineFromHistory([1, 2, 3, 4]), 2); // even count: floor of the middle two's mean (2.5 -> 2)
  assert.equal(lineFromHistory([10, 99, 2000, 1, 7, 8, 1700, 1750]), 854); // only the last 6: [2000,1,7,8,1700,1750] -> (8+1700)/2 = 854
  assert.equal(lineFromHistory([]), null);
  assert.equal(lineLabel(1800), "1,800.5");
  assert.equal(lineLabel(0), "0.5");
});

// ------------------------------------------------------------------ the snapshot seal

const snap = (): Snapshot => ({
  market: "births_1h", step: "close", table: "slot 0 round 7", takenAt: "2026-12-07T10:05:00.000Z",
  query: { path: "/onchain/pools/megafilter", params: { networks: "solana", sort: "pool_created_at_desc" } },
  responses: [{ data: [{ id: "solana_a" }] }], result: { count: 1 },
});

test("seal: the hash is sha256 of the exact bytes we publish, the same every time", () => {
  const a = sealSnapshot(snap());
  const b = sealSnapshot(snap());
  assert.equal(a.sha256, b.sha256);
  assert.equal(a.sha256, crypto.createHash("sha256").update(a.bytes).digest("hex"));
  assert.equal(a.hash.length, 32);
  assert.deepEqual(Buffer.from(a.hash).toString("hex"), a.sha256);
  // the published file decodes back to the same snapshot
  assert.deepEqual(JSON.parse(a.bytes.toString("utf8")), snap());
});

test("seal: any change to the data or the result changes the hash", () => {
  const base = sealSnapshot(snap()).sha256;
  const s1 = snap(); s1.responses = [{ data: [{ id: "solana_b" }] }];
  const s2 = snap(); s2.result = { count: 2 };
  const s3 = snap(); s3.takenAt = "2026-12-07T10:05:00.001Z";
  for (const s of [s1, s2, s3]) assert.notEqual(sealSnapshot(s).sha256, base);
});

// ------------------------------------------------------------------ the client

type Call = { url: string; headers: Record<string, string> };
function fakeFetch(replies: { status: number; body: any }[], calls: Call[]) {
  return async (url: string, init: any) => {
    calls.push({ url, headers: init.headers });
    const r = replies.shift() ?? { status: 200, body: { data: [] } };
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body, text: async () => JSON.stringify(r.body) } as any;
  };
}
const KEY = "CG-test-key-not-real-000000";

test("client: the key goes in the header only, and calls are counted per UTC day", async () => {
  const calls: Call[] = [];
  const c = new CgClient(KEY, { fetchImpl: fakeFetch([{ status: 200, body: { data: [1] } }], calls), sleep: async () => {} });
  const body = await c.get("/onchain/pools/megafilter", { networks: "solana", page: 2 });
  assert.deepEqual(body, { data: [1] });
  assert.equal(calls[0].url, "https://pro-api.coingecko.com/api/v3/onchain/pools/megafilter?networks=solana&page=2");
  assert.ok(!calls[0].url.includes(KEY));
  assert.equal(calls[0].headers["x-cg-pro-api-key"], KEY);
  assert.equal(c.callsToday(), 1);
  // the watcher asks when CoinGecko last answered well
  assert.ok(c.lastOkAt()! > 0 && Date.now() - c.lastOkAt()! < 5_000);
  const never = new CgClient(KEY, { fetchImpl: fakeFetch([{ status: 401, body: {} }], []), sleep: async () => {} });
  await assert.rejects(never.get("/ping"));
  assert.equal(never.lastOkAt(), null);
});

test("client: rate limits and server errors are retried; a refused key is not; errors never carry the key", async () => {
  const calls: Call[] = [];
  const c = new CgClient(KEY, {
    fetchImpl: fakeFetch([{ status: 429, body: {} }, { status: 502, body: {} }, { status: 200, body: { ok: 1 } }], calls),
    sleep: async () => {}, maxRetries: 4,
  });
  assert.deepEqual(await c.get("/search/trending"), { ok: 1 });
  assert.equal(calls.length, 3);
  assert.equal(c.callsToday(), 3, "every attempt counts against the plan");

  const refused = new CgClient(KEY, { fetchImpl: fakeFetch([{ status: 401, body: { error: "bad key " + KEY } }], []), sleep: async () => {} });
  await assert.rejects(refused.get("/ping"), (e: Error) => /401/.test(e.message) && !e.message.includes(KEY));

  const down = new CgClient(KEY, { fetchImpl: fakeFetch(Array(9).fill({ status: 503, body: {} }), []), sleep: async () => {}, maxRetries: 3 });
  await assert.rejects(down.get("/ping"), /503 after 4 tries/);
});

test("saved snapshots are gzipped, named by their hash, and read back intact", async () => {
  const { saveSnapshot, loadSnapshot } = await import("./snapshot.js");
  const os = await import("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cg-snap-"));
  const saved = saveSnapshot(dir, snap());
  assert.ok(saved.file.endsWith(`${saved.sha256}.json.gz`));
  const back = loadSnapshot(saved.file);
  assert.equal(back.ok, true);
  assert.equal(back.sha256, saved.sha256);
  assert.deepEqual(back.snapshot, snap());
  // a tampered file no longer matches its name
  const zlib = await import("node:zlib");
  const evil = { ...snap(), result: { count: 999 } };
  fs.writeFileSync(saved.file, zlib.gzipSync(Buffer.from(JSON.stringify(evil))));
  assert.equal(loadSnapshot(saved.file).ok, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("snapshots are stamped with the keeper's chain-corrected clock, not the machine's", async () => {
  const { readRace, setSnapshotClock } = await import("./fetch.js");
  const cats = read("categories-2026-12-05.json");
  const c = new CgClient(KEY, { fetchImpl: fakeFetch([{ status: 200, body: cats }], []), sleep: async () => {} });
  setSnapshotClock(() => Date.parse("2026-12-07T00:20:00.000Z"));
  try {
    const r = await readRace(c);
    assert.equal(r.snap.takenAt, "2026-12-07T00:20:00.000Z");
  } finally {
    setSnapshotClock(() => Date.now());
  }
});
