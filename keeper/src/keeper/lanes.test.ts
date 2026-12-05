// Table sets (5 Dec, PLAN 13): slots 0-11 = USDC tables (test-USDC on devnet), 12-23 = SOL tables (wrapped SOL).
// A "lane" is one market in one table set: 6 lanes, each opening its own round every 15 minutes.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LANES, SLOT_IDS, canExit, currencyOf, laneName, laneOf, marketOfLane, marketOfSlot, pickStake, refillRule, setOf, units,
} from "./lanes.js";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const USDC_MINT = "HtpQsMBC48XspTJkHMMwrhieCmXVK7Q1sEm1oG5Rz2rk";

test("24 slots in 6 lanes: set 0 = USDC tables, set 1 = SOL tables, same three markets", () => {
  assert.equal(SLOT_IDS.length, 24);
  assert.deepEqual(LANES, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual([0, 3, 4, 11, 12, 16, 23].map(laneOf), [0, 0, 1, 2, 3, 4, 5]);
  assert.deepEqual([0, 4, 8, 12, 16, 20].map(marketOfSlot), [0, 1, 2, 0, 1, 2]);
  assert.deepEqual(LANES.map(marketOfLane), [0, 1, 2, 0, 1, 2]);
  assert.deepEqual([0, 11, 12, 23].map(setOf), [0, 0, 1, 1]);
  assert.deepEqual(LANES.map(laneName), ["SOL/USDC", "BTC/USDC", "WIF/USDC", "SOL/SOL", "BTC/SOL", "WIF/SOL"]);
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

test("a bot may only take money out when none of that currency's tables hold a seat of theirs", () => {
  const me = "Me111111111111111111111111111111111111111111";
  const other = "Ot111111111111111111111111111111111111111111";
  const slots = [
    { slotId: 2, status: "open", players: [other] },
    { slotId: 13, status: "settled", players: [me] }, // a SOL table still paying out
    { slotId: 5, status: "free", players: [me] }, // last round's roster on a free slot doesn't count
  ];
  assert.equal(canExit(me, 0, slots), true, "no live USDC seat");
  assert.equal(canExit(me, 1, slots), false, "a SOL table still owes them a payout");
  assert.equal(canExit(other, 0, slots), false, "open USDC seat");
  assert.equal(canExit(other, 1, slots), true);
});
