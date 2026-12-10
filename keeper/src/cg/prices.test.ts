// SKR's live price from CoinGecko (his SKR tables, 10 Dec): display only, never used by settlement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRICE_IDS, SIMPLE_PRICE_PATH, parsePrice, readPrices } from "./prices.js";

test("SKR is CoinGecko's 'seeker' coin", () => {
  assert.equal(PRICE_IDS.SKR, "seeker");
});

test("a /simple/price answer gives the USD price and the 24 h change", () => {
  // the shape CoinGecko returns for ids=seeker&vs_currencies=usd&include_24hr_change=true (read 10 Dec)
  const body = { seeker: { usd: 0.00829412, usd_24h_change: -3.218 } };
  assert.deepEqual(parsePrice(body, "seeker", 100), { usd: 0.00829412, change24h: -3.218, at: 100 });
  assert.deepEqual(parsePrice({ seeker: { usd: 0.0083 } }, "seeker", 5), { usd: 0.0083, change24h: null, at: 5 });
});

test("a missing, zero or broken price is no price, never a made-up one", () => {
  for (const body of [null, {}, { seeker: {} }, { seeker: { usd: 0 } }, { seeker: { usd: -1 } }, { seeker: { usd: "0.008" } }, { seeker: { usd: NaN } }]) {
    assert.equal(parsePrice(body, "seeker", 1), null, JSON.stringify(body));
  }
});

test("readPrices asks once for every token and leaves out what it can't read", async () => {
  const calls: { path: string; params: Record<string, string | number> }[] = [];
  const client = { get: async (path: string, params: Record<string, string | number>) => { calls.push({ path, params }); return { seeker: { usd: 0.0081, usd_24h_change: 1.5 } }; } };
  assert.deepEqual(await readPrices(client as any, ["SKR"], 42), { SKR: { usd: 0.0081, change24h: 1.5, at: 42 } });
  assert.deepEqual(calls, [{ path: SIMPLE_PRICE_PATH, params: { ids: "seeker", vs_currencies: "usd", include_24hr_change: "true" } }]);
  assert.deepEqual(await readPrices({ get: async () => ({}) } as any, ["SKR"], 1), {});
  assert.deepEqual(await readPrices({ get: async () => { throw new Error("no call expected"); } } as any, [], 1), {});
});
