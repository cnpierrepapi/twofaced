// The crowd's rules (PLAN 15, his yes 7 Dec evening). Pure functions; the service in main.ts only wires them to the chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CROWD, liarChance, pickStake, tablesToJoin, stopped, rebalancePlan, type Holding } from "./rules.js";

test("his calling rule: a player with no history is a coin flip", () => {
  assert.equal(liarChance(null), 0.5);
  assert.equal(liarChance({ bluffs: 0, trueCalls: 0 }), 0.5);
});

test("his calling rule: history takes over as they play, (bluffs + 5) / (calls + 10)", () => {
  assert.equal(liarChance({ bluffs: 30, trueCalls: 20 }), 35 / 60);
  assert.equal(liarChance({ bluffs: 0, trueCalls: 90 }), 5 / 100);
  assert.equal(liarChance({ bluffs: 90, trueCalls: 0 }), 95 / 100);
  // after 10 calls the history counts for half: a pure bluffer sits halfway between 0.5 and 1
  assert.equal(liarChance({ bluffs: 10, trueCalls: 0 }), 0.75);
});

test("stakes: 350,000 to 3,500,000 lamports, both ends reachable, never outside", () => {
  assert.equal(pickStake(0), 350_000n);
  assert.equal(pickStake(0.999_999_999_9), 3_500_000n);
  for (let i = 0; i < 2000; i++) {
    const s = pickStake(Math.random());
    assert.ok(s >= CROWD.stakeMin && s <= CROWD.stakeMax, `${s}`);
  }
});

test("joining: each open table is a 50% coin, and a member never has more than 3 bets riding", () => {
  const open = [1, 2, 3, 4, 5];
  // rand always under 0.5 = would join everything, but the limit holds
  assert.deepEqual(tablesToJoin(open, 0, () => 0.1), [1, 2, 3]);
  assert.deepEqual(tablesToJoin(open, 2, () => 0.1), [1]);
  assert.deepEqual(tablesToJoin(open, 3, () => 0.1), []);
  // rand always 0.5 or over = sits this one out
  assert.deepEqual(tablesToJoin(open, 0, () => 0.7), []);
  // over many rounds a member skips about half the tables it could have joined
  let joined = 0;
  for (let i = 0; i < 4000; i++) joined += tablesToJoin([7], 0, Math.random).length;
  assert.ok(joined > 1800 && joined < 2200, `${joined}`);
});

test("loss cap: a member stops once it's down 70% of its funding (wallet SOL + game money + bets riding)", () => {
  const funding = 100_000_000n;
  assert.equal(stopped(funding, { wallet: 10_000_000n, game: 70_000_000n, riding: 0n }), false);
  assert.equal(stopped(funding, { wallet: 5_000_000n, game: 25_000_001n, riding: 0n }), false); // down 69,999,999
  assert.equal(stopped(funding, { wallet: 5_000_000n, game: 25_000_000n, riding: 0n }), true); // down exactly 70%
  assert.equal(stopped(funding, { wallet: 5_000_000n, game: 20_000_000n, riding: 5_000_001n }), false); // a bet riding still counts
  assert.equal(stopped(funding, { wallet: 5_000_000n, game: 20_000_001n, riding: 0n }), true); // same money without the bet: stopped
});

const h = (id: string, game: bigint, wallet = 5_000_000n): Holding => ({ id, wallet, game, riding: 0n });

test("rebalance: winners hand their extra to members below their funding, richest first", () => {
  const funding = 100_000_000n;
  const moves = rebalancePlan(funding, [h("a", 135_000_000n), h("b", 40_000_000n), h("c", 95_000_000n)]);
  // b is short 55M; a's extra is 40M (holds 140M with its wallet SOL): it all goes to b
  assert.deepEqual(moves, [{ from: "a", to: "b", amount: 40_000_000n }]);
});

test("rebalance: gaps under 0.02 SOL are left alone, and no donor drops below its own funding", () => {
  const funding = 100_000_000n;
  assert.deepEqual(rebalancePlan(funding, [h("a", 110_000_000n), h("b", 85_000_000n)]), []); // b short 10M < 20M
  assert.deepEqual(rebalancePlan(funding, [h("a", 105_000_000n), h("b", 50_000_000n)]), []); // a's extra 10M < 20M
  const moves = rebalancePlan(funding, [h("a", 160_000_000n), h("b", 30_000_000n), h("c", 30_000_000n)]);
  const given = moves.filter((m) => m.from === "a").reduce((s, m) => s + m.amount, 0n);
  assert.ok(given <= 65_000_000n, "a keeps its 100M funding");
  assert.ok(moves.every((m) => m.amount >= CROWD.rebalanceMin));
});

test("rebalance: only game money moves (a donor can't give more than it holds on the rollup)", () => {
  const funding = 100_000_000n;
  // a's total is 150M but 60M of it is wallet SOL; only its 90M game money can move, and it keeps nothing below funding
  const moves = rebalancePlan(funding, [{ id: "a", wallet: 60_000_000n, game: 90_000_000n, riding: 0n }, h("b", 20_000_000n)]);
  assert.deepEqual(moves, [{ from: "a", to: "b", amount: 50_000_000n }]);
});
