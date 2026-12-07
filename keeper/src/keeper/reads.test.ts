// How bots read the table (7 Dec, his ask: "no one has read me yet"). Shared by the devnet traffic bots and the
// mainnet bot service (PLAN 15). Pure rules, no chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { READS, calloutTimes, lieChance, pickTarget } from "./reads.js";

test("more bots read: 60% of bots make call-outs in a round", () => {
  assert.equal(READS.chance, 0.6);
});

test("a call against the money on the bar is read as a lie more often", () => {
  // UP = 1. The bar leans UP (more money behind UP calls).
  assert.equal(lieChance(2, 30n, 10n), 0.7); // says DOWN against an UP bar
  assert.equal(lieChance(1, 30n, 10n), 0.35); // says UP with the bar
  assert.equal(lieChance(1, 10n, 30n), 0.7);
  assert.equal(lieChance(1, 0n, 0n), 0.5); // nothing on the bar yet
  assert.equal(lieChance(2, 20n, 20n), 0.5); // even bar
});

test("players nobody has read yet are twice as likely to be picked; never yourself or someone you already read", () => {
  const seats = [{ incoming: 0 }, { incoming: 3 }, { incoming: 0 }, { incoming: 1 }];
  // me = 0; already read 3. Weights: seat 1 = 1, seat 2 = 2 -> total 3; r in [0, 1/3) -> 1, [1/3, 1) -> 2
  assert.equal(pickTarget(seats, 0, new Set([3]), 0.2), 1);
  assert.equal(pickTarget(seats, 0, new Set([3]), 0.5), 2);
  assert.equal(pickTarget(seats, 0, new Set([3]), 0.999), 2);
  assert.equal(pickTarget([{ incoming: 0 }], 0, new Set(), 0.5), null, "alone at the table");
  assert.equal(pickTarget(seats, 0, new Set([1, 2, 3]), 0.5), null, "everyone already read");
  let twos = 0;
  for (let i = 0; i < 3000; i++) if (pickTarget(seats, 0, new Set([3]), i / 3000) === 2) twos++;
  assert.ok(Math.abs(twos / 3000 - 2 / 3) < 0.01);
});

test("a bot's last call-out lands in the final 75 seconds of betting, so late joiners get read too", () => {
  let k = 0;
  const rand = () => [0.1, 0.9, 0.5, 0.3][k++ % 4];
  const t = calloutTimes(3, 1_000, 1_300, rand);
  assert.equal(t.length, 3);
  assert.ok(t.every((x) => x >= 1_003 && x <= 1_292), `inside betting: ${t}`);
  assert.ok(Math.max(...t) >= 1_300 - 75, `last one late: ${t}`);
  for (let i = 1; i < t.length; i++) assert.ok(t[i - 1] <= t[i], "in order");
  // a bot that bet in the last minute still gets its call-out in before betting closes
  const late = calloutTimes(2, 1_270, 1_300, () => 0.5);
  assert.ok(late.every((x) => x >= 1_273 && x <= 1_292), `${late}`);
  // no time left: no call-outs
  assert.deepEqual(calloutTimes(2, 1_295, 1_300, () => 0.5), []);
});
