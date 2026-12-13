// CoinGecko client retries (9 Dec 20:00 UTC: one megafilter page came back HTTP 408 and the whole Births 1h settle
// census was thrown away 8 times; it settled on the next tick, 103 s after close). 408 = CoinGecko's own timeout: try again.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CgClient, cgKeyFromEnv } from "./client.js";

function fakeFetch(statuses: number[]) {
  const calls: number[] = [];
  const impl = async () => {
    const status = statuses[Math.min(calls.length, statuses.length - 1)];
    calls.push(status);
    return { ok: status >= 200 && status < 300, status, json: async () => ({ data: [{ id: "pool" }] }), text: async () => "" };
  };
  return { impl, calls };
}
const noSleep = async () => {};

test("HTTP 408 (CoinGecko timed out) is retried, then the answer comes back", async () => {
  const f = fakeFetch([408, 200]);
  const cg = new CgClient("CG-test", { fetchImpl: f.impl as any, sleep: noSleep });
  const body = await cg.get("/onchain/pools/megafilter", { page: 3 });
  assert.deepEqual(body, { data: [{ id: "pool" }] });
  assert.deepEqual(f.calls, [408, 200]);
});

test("408 on every try fails after the retries, naming the status", async () => {
  const f = fakeFetch([408]);
  const cg = new CgClient("CG-test", { fetchImpl: f.impl as any, sleep: noSleep, maxRetries: 2 });
  await assert.rejects(cg.get("/onchain/pools/megafilter"), /HTTP 408 after 3 tries/);
  assert.equal(f.calls.length, 3);
});

test("429 and 5xx still retried; a bad request (400) or a refused key (401) still fails at once", async () => {
  for (const s of [429, 500, 503]) {
    const f = fakeFetch([s, 200]);
    await new CgClient("CG-test", { fetchImpl: f.impl as any, sleep: noSleep }).get("/x");
    assert.equal(f.calls.length, 2, `status ${s}`);
  }
  for (const s of [400, 401, 404]) {
    const f = fakeFetch([s, 200]);
    await assert.rejects(new CgClient("CG-test", { fetchImpl: f.impl as any, sleep: noSleep }).get("/x"), new RegExp(`HTTP ${s}$`));
    assert.equal(f.calls.length, 1, `status ${s}`);
  }
});

test("HTTP 400 on the pool query is retried (11 Dec 00:00-00:03 UTC: CoinGecko answered 400 to megafilter queries that work)", async () => {
  const f = fakeFetch([400, 400, 200]);
  const body = await new CgClient("CG-test", { fetchImpl: f.impl as any, sleep: noSleep }).get("/onchain/pools/megafilter", { page: 7 });
  assert.deepEqual(body, { data: [{ id: "pool" }] });
  assert.deepEqual(f.calls, [400, 400, 200]);
  // still a bounded number of tries, then it fails naming the status
  const g = fakeFetch([400]);
  await assert.rejects(new CgClient("CG-test", { fetchImpl: g.impl as any, sleep: noSleep, maxRetries: 2 }).get("/onchain/pools/megafilter"), /HTTP 400 after 3 tries/);
  assert.equal(g.calls.length, 3);
});

test("the local key is found on whichever line of env.txt holds it (11 Dec: it moved from line 70 to 72)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cgkey-"));
  const file = path.join(dir, "env.txt");
  const saved = process.env.CG_API_KEY;
  delete process.env.CG_API_KEY;
  try {
    fs.writeFileSync(file, [...Array.from({ length: 71 }, (_, i) => `LINE_${i}=x`), "coingecko CG-abcdefghij123456"].join("\n"));
    assert.equal(cgKeyFromEnv(file), "CG-abcdefghij123456");
    fs.writeFileSync(file, "nothing here\n");
    assert.throws(() => cgKeyFromEnv(file), /no CoinGecko key/);
  } finally {
    if (saved !== undefined) process.env.CG_API_KEY = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 11 Dec 19:45 UTC: CoinGecko hung every call (HTTP 0 after 5 x 30 s) and a try already waiting ran the settle past its window.
test("a try that hangs is cut off at the deadline, and no try starts after it", async () => {
  let calls = 0;
  const hang = (_url: string, init: { signal?: AbortSignal }) => new Promise<any>((_, reject) => {
    calls++;
    const socket = setInterval(() => {}, 1000); // a real hung request keeps Node running; without it Node 22 quits the test early
    init.signal?.addEventListener("abort", () => { clearInterval(socket); reject(new Error("aborted")); });
  });
  const cg = new CgClient("CG-test", { fetchImpl: hang as any, sleep: noSleep, timeoutMs: 30_000 });
  const t0 = Date.now();
  await assert.rejects(cg.get("/onchain/pools/megafilter", { page: 1 }, { deadline: t0 + 400 }), /out of time|HTTP 0/);
  const took = Date.now() - t0;
  assert.ok(took < 1_500, `stopped at the deadline, not after 30 s tries (took ${took} ms)`);
  assert.ok(calls >= 1);
});

test("a deadline already passed sends nothing", async () => {
  const f = fakeFetch([200]);
  const cg = new CgClient("CG-test", { fetchImpl: f.impl as any, sleep: noSleep });
  await assert.rejects(cg.get("/x", {}, { deadline: Date.now() - 1 }), /out of time/);
  assert.equal(f.calls.length, 0);
});

test("no retry is started when its backoff would end past the deadline", async () => {
  const f = fakeFetch([408]);
  const slept: number[] = [];
  const cg = new CgClient("CG-test", { fetchImpl: f.impl as any, sleep: async (ms) => { slept.push(ms); } });
  // 1.5 s left: the 1 s backoff fits, the 2 s one doesn't
  await assert.rejects(cg.get("/onchain/pools/megafilter", {}, { deadline: Date.now() + 1_500 }), /HTTP 408/);
  assert.deepEqual(slept, [1000]);
  assert.equal(f.calls.length, 2);
});
