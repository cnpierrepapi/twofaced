// Table sets (7 Dec, PLAN 14): CoinGecko markets on fresh "table" addresses. slot_id = set * 20 + market * 4 + index;
// set 0 = SOL tables (0-19), set 1 = USDC tables (20-39; test-USDC on devnet). A "lane" is one market in one set.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DRAIN_LANES, DRAIN_SLOT_IDS, LANES, SLOT_IDS, currencyOf, laneName, laneOf, marketOfLane, marketOfSlot, pickStake,
  refillRule, setCurrency, setOf, units,
} from "./lanes.js";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const USDC_MINT = "HtpQsMBC48XspTJkHMMwrhieCmXVK7Q1sEm1oG5Rz2rk";

test("40 tables in 10 lanes: 5 CoinGecko markets x (SOL set 0, USDC set 1), 4 tables each", () => {
  assert.equal(SLOT_IDS.length, 40);
  assert.deepEqual([SLOT_IDS[0], SLOT_IDS[39]], [0, 39]);
  assert.deepEqual(DRAIN_SLOT_IDS, []);
  assert.deepEqual(DRAIN_LANES, []);
  assert.deepEqual(LANES, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual([0, 4, 8, 12, 16, 19].map(marketOfSlot), [0, 1, 2, 3, 4, 4]);
  assert.deepEqual([20, 24, 28, 32, 36, 39].map(marketOfSlot), [0, 1, 2, 3, 4, 4]);
  assert.deepEqual([0, 3, 4, 19, 20, 39].map(laneOf), [0, 0, 1, 4, 5, 9]);
  assert.deepEqual(LANES.map(marketOfLane), [0, 1, 2, 3, 4, 0, 1, 2, 3, 4]);
  assert.deepEqual([0, 19, 20, 39].map(setOf), [0, 0, 1, 1]);
  assert.deepEqual([setCurrency(0), setCurrency(1)], ["SOL", "USDC"]);
  assert.deepEqual(LANES.map(laneName), [
    "Births 1h/SOL", "$100 club/SOL", "Crown/SOL", "Births 15m/SOL", "Race/SOL",
    "Births 1h/USDC", "$100 club/USDC", "Crown/USDC", "Births 15m/USDC", "Race/USDC",
  ]);
});

test("a table's currency comes from its mint: wrapped SOL has 9 decimals, anything else is USDC-like with 6", () => {
  assert.deepEqual(currencyOf(SOL_MINT), { code: "SOL", decimals: 9 });
  assert.deepEqual(currencyOf(USDC_MINT), { code: "USDC", decimals: 6 });
  assert.equal(units(29_100_000n, 9), 0.0291);
  assert.equal(units(29_100_000n, 6), 29.1);
  assert.equal(units(1n, 9), 1e-9);
});

test("bot stakes: USDC $1-$40 (5% $100); SOL 0.0001-0.002 (5% 0.01, 2% the 1-lamport minimum)", () => {
  // r1 picks the bucket, r2 the size inside it
  assert.equal(pickStake("USDC", 0.5, 0), 1_000_000n);
  assert.equal(pickStake("USDC", 0.5, 0.999), 40_000_000n);
  assert.equal(pickStake("USDC", 0.01, 0.5), 100_000_000n);
  assert.equal(pickStake("SOL", 0.01, 0.5), 1n);
  assert.equal(pickStake("SOL", 0.04, 0.5), 10_000_000n);
  assert.equal(pickStake("SOL", 0.5, 0), 100_000n);
  assert.equal(pickStake("SOL", 0.5, 0.999), 2_000_000n);
  for (let i = 0; i < 2000; i++) {
    const s = pickStake("SOL", Math.random(), Math.random());
    assert.ok(s === 1n || (s >= 100_000n && s <= 10_000_000n), `SOL stake ${s}`);
    const u = pickStake("USDC", Math.random(), Math.random());
    assert.ok(u >= 1_000_000n && u <= 100_000_000n, `USDC stake ${u}`);
  }
});

test("refill rules per currency keep the donor above its floor", () => {
  assert.deepEqual(refillRule("USDC"), { below: 100_000_000n, amount: 500_000_000n, donorKeeps: 700_000_000n });
  assert.deepEqual(refillRule("SOL"), { below: 10_000_000n, amount: 20_000_000n, donorKeeps: 40_000_000n });
});

test("mainnet runs the SOL tables only (his call 7 Dec; USDC tables are on the roadmap), devnet runs both sets", async () => {
  const { setsFor, slotIdsFor, lanesFor } = await import("./lanes.js");
  assert.deepEqual(setsFor("mainnet"), [0]);
  assert.deepEqual(setsFor("devnet"), [0, 1]);
  assert.deepEqual(setsFor(undefined), [0, 1], "no NETWORK = devnet");
  const m = slotIdsFor("mainnet");
  assert.equal(m.length, 20);
  assert.deepEqual([m[0], m[19]], [0, 19]);
  assert.deepEqual(lanesFor("mainnet"), [0, 1, 2, 3, 4]);
  assert.deepEqual(slotIdsFor("devnet"), SLOT_IDS, "the default (devnet) list is unchanged");
});

