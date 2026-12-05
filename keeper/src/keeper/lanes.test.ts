// Table sets (5 Dec, PLAN 13): slots 12-23 = SOL tables (wrapped SOL), 24-35 = USDC tables (test-USDC on devnet).
// Set 0 (slots 0-11) is retired: on devnet the rollup kept stale copies of the old game's escrows at those addresses,
// so the keeper only finishes what's left there and never opens a round. A "lane" is one market in one table set.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DRAIN_LANES, DRAIN_SLOT_IDS, LANES, SLOT_IDS, canExit, currencyOf, laneName, laneOf, marketOfLane, marketOfSlot, pickStake,
  refillRule, setOf, units,
} from "./lanes.js";

const SOL_MINT = "So11111111111111111111111111111111111111112";
const USDC_MINT = "HtpQsMBC48XspTJkHMMwrhieCmXVK7Q1sEm1oG5Rz2rk";

test("24 live slots in 6 lanes: set 1 = SOL tables (12-23), set 2 = USDC tables (24-35); set 0 only drains", () => {
  assert.equal(SLOT_IDS.length, 24);
  assert.deepEqual([SLOT_IDS[0], SLOT_IDS[23]], [12, 35]);
  assert.deepEqual(DRAIN_SLOT_IDS, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(LANES, [3, 4, 5, 6, 7, 8]);
  assert.deepEqual(DRAIN_LANES, [0, 1, 2]);
  assert.deepEqual([12, 16, 23, 24, 28, 35].map(laneOf), [3, 4, 5, 6, 7, 8]);
  assert.deepEqual([12, 16, 20, 24, 28, 32].map(marketOfSlot), [0, 1, 2, 0, 1, 2]);
  assert.deepEqual(LANES.map(marketOfLane), [0, 1, 2, 0, 1, 2]);
  assert.deepEqual([0, 12, 23, 24, 35].map(setOf), [0, 1, 1, 2, 2]);
  assert.deepEqual(LANES.map(laneName), ["SOL/SOL", "BTC/SOL", "WIF/SOL", "SOL/USDC", "BTC/USDC", "WIF/USDC"]);
  assert.deepEqual(DRAIN_LANES.map(laneName), ["SOL/USDC", "BTC/USDC", "WIF/USDC"]);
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

test("a bot may only take money out when no table in that token holds a seat of theirs (old set 0 included)", () => {
  const me = "Me111111111111111111111111111111111111111111";
  const other = "Ot111111111111111111111111111111111111111111";
  const USDC = "HtpQsMBC48XspTJkHMMwrhieCmXVK7Q1sEm1oG5Rz2rk", SOL = "So11111111111111111111111111111111111111112";
  const slots = [
    { slotId: 2, mint: USDC, status: "open", players: [other] }, // an old set-0 USDC table still finishing
    { slotId: 13, mint: SOL, status: "settled", players: [me] }, // a SOL table still paying out
    { slotId: 29, mint: USDC, status: "free", players: [me] }, // last round's roster on a free slot doesn't count
  ];
  assert.equal(canExit(me, USDC, slots), true, "no live USDC seat");
  assert.equal(canExit(me, SOL, slots), false, "a SOL table still owes them a payout");
  assert.equal(canExit(other, USDC, slots), false, "open seat at an old USDC table counts too");
  assert.equal(canExit(other, SOL, slots), true);
});
