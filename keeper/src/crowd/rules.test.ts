// The crowd's rules (PLAN 15, his yes 7 Dec evening). Pure functions; the service in main.ts only wires them to the chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CROWD, MONEY, liarChance, pickStake, tablesToJoin, stopped, rebalancePlan, refillPlan, crowdRealSide, roundJoiners, type Holding } from "./rules.js";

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

test("stakes: SOL 350,000 to 3,500,000 lamports, both ends reachable, never outside", () => {
  assert.equal(pickStake("SOL", 0), 350_000n);
  assert.equal(pickStake("SOL", 0.999_999_999_9), 3_500_000n);
  for (let i = 0; i < 2000; i++) {
    const s = pickStake("SOL", Math.random());
    assert.ok(s >= MONEY.SOL.stakeMin && s <= MONEY.SOL.stakeMax, `${s}`);
  }
});

test("stakes: SKR 2 to 20 SKR (6 decimals; his SKR tables 10 Dec), so eight bets riding fit a member's ~176 SKR", () => {
  assert.equal(pickStake("SKR", 0), 2_000_000n);
  assert.equal(pickStake("SKR", 0.999_999_999_9), 20_000_000n);
  for (let i = 0; i < 2000; i++) {
    const s = pickStake("SKR", Math.random());
    assert.ok(s >= MONEY.SKR.stakeMin && s <= MONEY.SKR.stakeMax, `${s}`);
  }
  assert.ok(MONEY.SKR.stakeMax * BigInt(CROWD.maxRiding) < 176_000_000n);
});

test("joining: each open table is a 50% coin, and a member never has more than 8 bets riding (his yes: 3 -> 6 on 8 Dec, 6 -> 8 on 12 Dec)", () => {
  assert.equal(CROWD.maxRiding, 8);
  const open = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  // rand always under 0.5 = would join everything, but the limit holds
  assert.deepEqual(tablesToJoin(open, 0, () => 0.1), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(tablesToJoin(open, 7, () => 0.1), [1]);
  assert.deepEqual(tablesToJoin(open, 8, () => 0.1), []);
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

const h = (id: string, game: bigint, wallet = 5_000_000n, riding = 0n): Holding => ({ id, wallet, game, riding });
const START = 117_789_320n; // each member's game money right after set-up (mainnet, 7 Dec)

test("rebalance (his ask 9 Dec): measured on game money + bets riding against the START, wallet SOL left out", () => {
  // a is 40M over the start, b 55M under: a's 40M goes to b. a's big wallet changes nothing
  const moves = rebalancePlan("SOL", START, [h("a", START + 40_000_000n, 90_000_000n), h("b", START - 55_000_000n), h("c", START - 1_000_000n)]);
  assert.deepEqual(moves, [{ from: "a", to: "b", amount: 40_000_000n }]);
});

test("rebalance: gaps under 0.005 SOL are left alone, and no donor drops below the start", () => {
  assert.equal(MONEY.SOL.rebalanceMin, 5_000_000n);
  assert.deepEqual(rebalancePlan("SOL", START, [h("a", START + 20_000_000n), h("b", START - 4_999_999n)]), []); // b short < 5M
  assert.deepEqual(rebalancePlan("SOL", START, [h("a", START + 4_999_999n), h("b", START - 50_000_000n)]), []); // a's extra < 5M
  const moves = rebalancePlan("SOL", START, [h("a", START + 60_000_000n), h("b", START - 40_000_000n), h("c", START - 40_000_000n)]);
  assert.equal(moves.filter((m) => m.from === "a").reduce((s, m) => s + m.amount, 0n), 60_000_000n, "a gives exactly its extra");
  assert.ok(moves.every((m) => m.amount >= MONEY.SOL.rebalanceMin));
});

test("rebalance in SKR: same rule, 10 SKR minimum", () => {
  const S = 175_000_000n;
  assert.equal(MONEY.SKR.rebalanceMin, 10_000_000n);
  assert.deepEqual(rebalancePlan("SKR", S, [h("a", S + 30_000_000n, 0n), h("b", S - 9_999_999n, 0n)]), []); // b short < 10 SKR
  assert.deepEqual(rebalancePlan("SKR", S, [h("a", S + 30_000_000n, 0n), h("b", S - 20_000_000n, 0n)]), [{ from: "a", to: "b", amount: 20_000_000n }]);
});

test("rebalance: a bet riding counts as the member's, but only free game money can move", () => {
  // a is 30M over the start counting its 50M riding: it gives 30M of its free game money and ends exactly at the start
  assert.deepEqual(rebalancePlan("SOL", START, [h("a", START - 20_000_000n, 5_000_000n, 50_000_000n), h("b", START - 40_000_000n)]), [{ from: "a", to: "b", amount: 30_000_000n }]);
  // d is 30M over, but only 10M of it is free game money (the rest is riding): it gives 10M at most
  assert.deepEqual(rebalancePlan("SOL", START, [h("d", 10_000_000n, 5_000_000n, START + 20_000_000n), h("b", START - 40_000_000n)]), [{ from: "d", to: "b", amount: 10_000_000n }]);
  // c has 10M riding and is 10M short in game money: not short at all
  assert.deepEqual(rebalancePlan("SOL", START, [h("a", START + 30_000_000n), h("c", START - 10_000_000n, 5_000_000n, 10_000_000n)]), []);
});

const LEVEL = 100_000_000n;
const total = (m: { amount: bigint }[]) => m.reduce((s, x) => s + x.amount, 0n);

test("bank refill (his ask 9 Dec): members below the level are topped up to it, never past it", () => {
  const members = [h("a", 77_700_000n), h("b", 81_200_000n), h("c", 87_100_000n), h("d", 103_300_000n)];
  assert.deepEqual(refillPlan({ code: "SOL", bank: 62_500_000n, level: LEVEL, start: START, members }), [
    { to: "a", amount: 22_300_000n }, { to: "b", amount: 18_800_000n }, { to: "c", amount: 12_900_000n },
  ]);
});

test("bank refill: a short bank is split equally between the members who are down, none gets more than it needs", () => {
  const members = [h("a", 77_700_000n), h("b", 81_200_000n), h("c", 87_100_000n)];
  assert.deepEqual(refillPlan({ code: "SOL", bank: 30_000_000n, level: LEVEL, start: START, members }), [
    { to: "a", amount: 10_000_000n }, { to: "b", amount: 10_000_000n }, { to: "c", amount: 10_000_000n },
  ]);
  // c only needs 2.5M: it gets that, the rest is shared equally by a and b
  const m2 = refillPlan({ code: "SOL", bank: 40_000_000n, level: LEVEL, start: START, members: [h("a", 77_700_000n), h("b", 81_200_000n), h("c", 97_500_000n)] });
  assert.deepEqual(m2, [{ to: "a", amount: 18_750_000n }, { to: "b", amount: 18_750_000n }, { to: "c", amount: 2_500_000n }]);
  assert.equal(total(m2), 40_000_000n);
});

test("bank refill: never above the start, even if the level is set higher", () => {
  assert.deepEqual(refillPlan({ code: "SOL", bank: 500_000_000n, level: 150_000_000n, start: START, members: [h("a", 100_000_000n)] }), [{ to: "a", amount: START - 100_000_000n }]);
});

test("bank refill: bets riding count as the member's money", () => {
  assert.deepEqual(refillPlan({ code: "SOL", bank: 50_000_000n, level: LEVEL, start: START, members: [h("a", 80_000_000n, 5_000_000n, 15_000_000n)] }), [{ to: "a", amount: 5_000_000n }]);
});

test("bank refill: tiny gaps (under 0.002 SOL) and an empty bank do nothing", () => {
  assert.equal(MONEY.SOL.refillMin, 2_000_000n);
  assert.deepEqual(refillPlan({ code: "SOL", bank: 50_000_000n, level: LEVEL, start: START, members: [h("a", 98_000_001n)] }), []);
  assert.deepEqual(refillPlan({ code: "SOL", bank: 0n, level: LEVEL, start: START, members: [h("a", 50_000_000n)] }), []);
  assert.deepEqual(refillPlan({ code: "SOL", bank: -5n, level: LEVEL, start: START, members: [h("a", 50_000_000n)] }), []);
  // a bank too small to give anyone 0.002: nothing moves
  assert.deepEqual(refillPlan({ code: "SOL", bank: 3_000_000n, level: LEVEL, start: START, members: [h("a", 50_000_000n), h("b", 50_000_000n)] }), []);
});

test("bank refill in SKR: same rule, 5 SKR minimum", () => {
  assert.equal(MONEY.SKR.refillMin, 5_000_000n);
  const S = 175_000_000n;
  assert.deepEqual(refillPlan({ code: "SKR", bank: 50_000_000n, level: 150_000_000n, start: S, members: [h("a", 145_000_001n, 0n)] }), []); // gap < 5 SKR
  assert.deepEqual(refillPlan({ code: "SKR", bank: 50_000_000n, level: 150_000_000n, start: S, members: [h("a", 120_000_000n, 0n)] }), [{ to: "a", amount: 30_000_000n }]);
});

test("bank refill: never gives away more than the bank holds, and nobody ends above the level", () => {
  for (let k = 0; k < 500; k++) {
    const members = Array.from({ length: 10 }, (_, i) => h(`m${i}`, BigInt(Math.floor(Math.random() * 140_000_000))));
    const bank = BigInt(Math.floor(Math.random() * 120_000_000));
    const moves = refillPlan({ code: "SOL", bank, level: LEVEL, start: START, members });
    assert.ok(total(moves) <= bank);
    for (const mv of moves) {
      const m = members.find((x) => x.id === mv.to)!;
      assert.ok(m.game + m.riding + mv.amount <= LEVEL, "not past the level");
      assert.ok(mv.amount >= MONEY.SOL.refillMin);
    }
  }
});

test("fix 1 (his yes 8 Dec): when all the crowd's money in a round is on one side, the next member backs the other", () => {
  const UP = 1, DOWN = 2;
  assert.equal(crowdRealSide({ up: 2_000_000n, down: 0n }, () => 0.1), DOWN);
  assert.equal(crowdRealSide({ up: 0n, down: 900_000n }, () => 0.9), UP);
  // nothing in yet, or both sides already covered: a coin flip
  assert.equal(crowdRealSide({ up: 0n, down: 0n }, () => 0.1), UP);
  assert.equal(crowdRealSide({ up: 0n, down: 0n }, () => 0.9), DOWN);
  assert.equal(crowdRealSide({ up: 1n, down: 1n }, () => 0.9), DOWN);
});

test("fix 2 (his yes 8 Dec): at least 2 members in every round, topped up from members with room", () => {
  const ids = ["a", "b", "c", "d"];
  // every coin says no: two members are added anyway
  assert.equal(roundJoiners(ids, () => 0.9).length, 2);
  // the coins already bring 3: nobody extra
  let i = 0;
  const three = () => [0.1, 0.1, 0.1, 0.9][i++ % 4];
  assert.deepEqual(roundJoiners(ids, three), ["a", "b", "c"]);
  // only one member has room: that one
  assert.deepEqual(roundJoiners(["a"], () => 0.9), ["a"]);
  assert.deepEqual(roundJoiners([], () => 0.1), []);
  // never the same member twice
  for (let k = 0; k < 200; k++) { const j = roundJoiners(ids, Math.random); assert.equal(new Set(j).size, j.length); assert.ok(j.length >= 2); }
});
