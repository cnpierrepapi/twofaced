// CoinGecko client retries (9 Dec 20:00 UTC: one megafilter page came back HTTP 408 and the whole Births 1h settle
// census was thrown away 8 times; it settled on the next tick, 103 s after close). 408 = CoinGecko's own timeout: try again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CgClient } from "./client.js";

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
