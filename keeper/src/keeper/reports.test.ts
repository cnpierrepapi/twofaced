// What the keeper reports at open / lock / settle for each CoinGecko market (PLAN 14c), with fake CoinGecko readers.
// HIS MODEL (8 Dec): one window per round, measured while betting is open, result at close. Below, the `lockTs` passed
// to open/lock/settle is the round's close (betting and the measurement both end there). Checked here:
// the right window for each market, one read per market round shared by its SOL and USDC tables, the line from
// history, history updated once per settled window, every snapshot sealed and queued for the 10-minute memo.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PublicKey } from "@solana/web3.js";
import { HistoryStore } from "../cg/history.js";
import { loadSnapshot } from "../cg/snapshot.js";
import { ProofBatcher, Reports, SETTLE_SEND_MARGIN, ZERO_HASH, memoText, type Readers } from "./reports.js";
import { SETTLE_WINDOW } from "./decide.js";

const H = 1_765_000_800; // an hour boundary
const A1 = "6e3jZLtf4tQbWZm3f7A66jF8tfZn6MRQVrbDFgcNWarA";
const A2 = "GakDvwPnKfscqmvxShtqMUnNfxXRkHk7U88BEjsqz2w6";
const A3 = "HktfL7iwGKT5QHjywQkcDnZXScoh811k7akrMZJkCcEF";
const snap = (result: Record<string, unknown>) => ({ takenAt: "2026-12-07T00:00:00.000Z", query: { path: "/fake", params: {} }, responses: [{ fake: true }], result });

function setup(over: Partial<Readers> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reports-"));
  const calls: string[] = [];
  const readers: Readers = {
    births: async (s, e) => { calls.push(`births ${s - H} ${e - H}`); return { count: 1_234, snap: snap({ count: 1_234 }) }; },
    club: async (s, e) => { calls.push(`club ${s - H} ${e - H}`); return { count: 77, snap: snap({ count: 77 }) }; },
    crown: async () => { calls.push("crown"); return { top: [`solana_${A1}`, `solana_${A2}`, `solana_${A3}`], addresses: [A1, A2, A3], snap: snap({}) }; },
    race: async () => { calls.push("race"); return { a: 1_600_000_000, b: 2_400_000_000, snap: snap({}) }; },
    birthsPools: async () => { calls.push("backfill census"); return []; },
    ...over,
  };
  const history = new HistoryStore(path.join(dir, "cg-history.json"));
  const batch = new ProofBatcher(path.join(dir, "snapshots"));
  const reports = new Reports(readers, history, path.join(dir, "snapshots"), batch);
  const again = () => new Reports(readers, history, path.join(dir, "snapshots"), batch); // a keeper restart
  return { dir, calls, readers, history, batch, reports, again };
}

test("open: an OVER/UNDER market's line is the median of its history, sealed; Crown and the race have no line", async () => {
  const { reports, history, batch, dir } = setup();
  for (const [i, v] of [1700, 1900, 1800, 2100, 1600, 2000].entries()) history.add("births_1h", { end: H - (6 - i) * 3600, value: v });
  const o = await reports.open(0, H + 3600);
  assert.equal(o.line, 1850n); // [1600,1700,1800,1900,2000,2100] -> (1800+1900)/2
  assert.equal(o.hash.length, 32);
  const sealed = loadSnapshot(path.join(dir, "snapshots", "births_1h", `${Buffer.from(o.hash).toString("hex")}.json.gz`));
  assert.ok(sealed.ok);
  assert.deepEqual(sealed.snapshot.result, { line: 1850, from: [1700, 1900, 1800, 2100, 1600, 2000] });
  assert.equal(batch.pending().length, 1);
});

test("open: Crown names its champion and the race reads both caps WHEN THE ROUND OPENS, sealed; no line", async () => {
  const { reports, calls, batch } = setup();
  const c = await reports.open(2, H + 300);
  assert.equal(c.line, 0n);
  assert.notDeepEqual(c.hash, ZERO_HASH);
  const r = await reports.open(4, H + 1800);
  assert.equal(r.line, 0n);
  assert.notDeepEqual(r.hash, ZERO_HASH);
  assert.deepEqual(calls, ["crown", "race"]);
  assert.equal(batch.pending().length, 2);
  assert.equal(reports.champion(H + 300), A1, "the app shows the champion while the round is open");
});

test("open: no history and nothing to backfill = no line, so no round (retried next tick)", async () => {
  const { reports } = setup();
  await assert.rejects(reports.open(3, H + 900), /no history/);
});

test("lock: count markets report nothing; Crown and the race hand in what they read at open, with no new read", async () => {
  const { reports, calls } = setup();
  const ou = await reports.lock(0, H + 3600);
  assert.deepEqual([ou.a, ou.b, ou.subject, ou.hash], [0n, 0n, PublicKey.default.toBase58(), ZERO_HASH]);
  const co = await reports.open(2, H + 300);
  const ro = await reports.open(4, H + 1800);
  calls.length = 0;
  const cr = await reports.lock(2, H + 300);
  assert.deepEqual([cr.a, cr.b, cr.subject, cr.hash], [0n, 0n, A1, co.hash]);
  const r = await reports.lock(4, H + 1800);
  assert.deepEqual([r.a, r.b, r.subject, r.hash], [1_600_000_000n, 2_400_000_000n, PublicKey.default.toBase58(), ro.hash]);
  assert.deepEqual(calls, [], "lock reads nothing new");
});

test("the open read survives a keeper restart (saved next to the snapshots)", async () => {
  const { reports, again, calls } = setup();
  await reports.open(2, H + 300);
  calls.length = 0;
  const cr = await again().lock(2, H + 300);
  assert.equal(cr.subject, A1);
  assert.deepEqual(calls, []);
  assert.equal(again().champion(H + 300), A1);
});

test("a round opened under the old timing (no open read) still locks: it reads at lock, as it used to", async () => {
  const { reports, calls } = setup();
  const cr = await reports.lock(2, H + 300);
  assert.equal(cr.subject, A1);
  assert.deepEqual(calls, ["crown"]);
});

test("settle reads the round's own window: births = [open - 2 min, close - 2 min); $100 club = the class born the hour before open", async () => {
  const { reports, calls } = setup();
  const b1 = await reports.settle(0, H + 3600);
  assert.deepEqual([b1.a, b1.b, b1.top], [1_234n, 0n, []]);
  const b15 = await reports.settle(3, H + 900);
  assert.equal(b15.a, 1_234n);
  const club = await reports.settle(1, H + 3600);
  assert.equal(club.a, 77n);
  const cr = await reports.settle(2, H + 300);
  assert.deepEqual([cr.a, cr.top], [0n, [A1, A2, A3]]);
  const r = await reports.settle(4, H + 1800);
  assert.deepEqual([r.a, r.b], [1_600_000_000n, 2_400_000_000n]);
  assert.deepEqual(calls, ["births -120 3480", "births -120 780", "club -3600 0", "crown", "race"]);
});

test("a round opened under the old timing (close well after lock) settles on its old window", async () => {
  const { reports, calls } = setup();
  await reports.settle(0, H, H + 3600 + 300); // old births 1h: lock H, close H + 1h + 5 min, counted [H, H + 1h)
  await reports.settle(3, H, H + 900 + 300);
  await reports.settle(1, H, H + 3600 + 60); // old club: the class born in the hour before lock
  assert.deepEqual(calls, ["births 0 3600", "births 0 900", "club -3600 0"]);
});

test("the SOL and USDC tables of a market round share ONE read (same number, same hash), even asked at once", async () => {
  const { reports, calls } = setup();
  const [x, y] = await Promise.all([reports.settle(3, H + 900), reports.settle(3, H + 900)]);
  assert.deepEqual(x, y);
  assert.equal(calls.length, 1);
  await reports.settle(3, H + 1800); // the next round is a new read
  assert.equal(calls.length, 2);
});

test("a failed read is not cached: the next try reads again", async () => {
  let n = 0;
  const { reports } = setup({ race: async () => { n++; if (n === 1) throw new Error("CoinGecko 503"); return { a: 5, b: 6, snap: snap({}) }; } });
  await assert.rejects(reports.open(4, H + 1800), /503/);
  const r = await reports.open(4, H + 1800);
  assert.equal(r.line, 0n);
  const l = await reports.lock(4, H + 1800);
  assert.deepEqual([l.a, l.b], [5n, 6n]);
});

test("a settled count goes into the market's history once (keyed by the round's close); Crown and the race keep none", async () => {
  const { reports, history } = setup();
  await reports.settle(3, H + 900);
  await reports.settle(3, H + 900);
  assert.deepEqual(history.entries("births_15m"), [{ end: H + 900, value: 1234 }]);
  await reports.settle(1, H + 3600);
  assert.deepEqual(history.entries("club_100"), [{ end: H + 3600, value: 77 }]);
  await reports.settle(2, H + 300);
  assert.deepEqual(history.entries("crown"), []);
});

test("backfill: one census fills both births markets' history; the club gets the class that just finished", async () => {
  const pools = (start: number, every: number, until: number) => {
    const out = [];
    for (let t = start; t < until; t += every) out.push({ id: `solana_${t}`, createdAt: t, name: "", dex: "", h1: 0, h24: 0 });
    return out;
  };
  const now = H + 7 * 3600 + 400; // 6 min 40 s past an hour
  const census = pools(H - 3600, 2, now); // a pool every 2 s
  const { reports, history, calls } = setup({ birthsPools: async (s: number, e: number) => { calls.push(`backfill ${s - H} ${e - H}`); return census.filter((p) => p.createdAt >= s && p.createdAt < e); } });
  await reports.backfill(now);
  // births 1h: the 6 rounds that closed by H + 7h, each counted on [open - 2 min, close - 2 min), keyed by close
  assert.deepEqual(history.entries("births_1h").map((e) => [e.end - H, e.value]), [1, 2, 3, 4, 5, 6].map((k) => [(k + 1) * 3600, 1800]));
  // births 15m: the six 15-minute rounds that closed by H + 7h (the one closing H + 7h 15m is still open)
  assert.deepEqual(history.entries("births_15m").map((e) => [e.end - H, e.value]), [5, 4, 3, 2, 1, 0].map((k) => [7 * 3600 - k * 900, 450]));
  assert.ok(history.entries("births_1h").every((e) => e.backfilled));
  // the club: the round that closed at H + 7h followed the class born in [H+5h, H+6h); its h1 volume read now
  assert.deepEqual(history.entries("club_100").map((e) => [e.end - H, e.value, e.backfilled]), [[7 * 3600, 77, true]]);
  assert.ok(calls.includes("club 18000 21600"));
  assert.equal(calls.filter((c) => c.startsWith("backfill")).length, 1, "one census for both births markets");
  // a second backfill with history in place reads nothing
  const before = calls.length;
  await reports.backfill(now + 60);
  assert.equal(calls.length, before);
});

// ------------------------------------------------------------------ the 10-minute proof memo

test("proof batch: every sealed snapshot queued; a flush seals the list itself; the memo names it; empty = nothing", async () => {
  const { reports, batch, dir } = setup();
  assert.equal(batch.flush(H), null);
  await reports.lock(2, H + 300);
  await reports.settle(4, H + 1800);
  assert.equal(batch.pending().length, 2);
  const f = batch.flush(H + 600)!;
  assert.equal(f.entries.length, 2);
  assert.ok(f.entries.every((e) => /^[0-9a-f]{64}$/.test(e.sha256)));
  assert.equal(f.memo, `twofaced proof ${f.sha256}`);
  assert.ok(memoText(f.sha256).length < 100);
  assert.ok(loadSnapshot(path.join(dir, "snapshots", "batch", `${f.sha256}.json.gz`)).ok);
  assert.equal(batch.pending().length, 0);
  // a memo that failed to send puts its entries back for the next one
  batch.requeue(f);
  assert.equal(batch.pending().length, 2);
});

test("births and $100 club settles keep asking for a failed page until 40 s before the program's settle window ends", async () => {
  const until: Record<string, number | undefined> = {};
  const { reports } = setup({
    births: async (_s, _e, u) => { until.births = u; return { count: 1, snap: snap({ count: 1 }) }; },
    club: async (_s, _e, u) => { until.club = u; return { count: 1, snap: snap({ count: 1 }) }; },
  });
  const close = H + 3600;
  await reports.settle(0, close, close);
  await reports.settle(1, close, close);
  assert.equal(until.births, (close + SETTLE_WINDOW - SETTLE_SEND_MARGIN) * 1000);
  assert.equal(until.club, (close + 300 - 40) * 1000);
});
