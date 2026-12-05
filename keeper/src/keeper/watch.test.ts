// Watcher + report tests: what counts as trouble, the money check at every reveal, why a round was voided,
// and the report a check-in reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Ev, findAnomalies, moneyOk, summarize, voidReason, WatchInput } from "./watch.js";
import { BETTING_SECONDS, FAST, RUN_SECONDS, SlotView } from "./decide.js";

const T = 1_765_000_800;
const RESULT_UP = 1, RESULT_DOWN = 2, RESULT_VOID = 3;

function slots(over: Record<number, Partial<SlotView & { lamports: number }>> = {}): WatchInput["slots"] {
  // every market has a round for the current boundary unless overridden
  return Array.from({ length: 12 }, (_, id) => ({
    slotId: id, market: Math.floor(id / 4), status: id % 4 === 0 ? "open" : "free", roundNumber: 1,
    openTs: T, lockTs: id % 4 === 0 ? T + BETTING_SECONDS : 0, closeTs: id % 4 === 0 ? T + BETTING_SECONDS + RUN_SECONDS : 0,
    playerCount: 0, paid: [], lamports: 4_000_000, ...(over[id] ?? {}),
  })) as WatchInput["slots"];
}
const healthy = (now: number, s = slots()): WatchInput => ({ now, slots: s, feedAge: { 0: 1, 1: 1, 2: 1 }, keeperLamports: 20_000_000 });
const codes = (w: WatchInput) => findAnomalies(w).map((a) => `${a.code}${a.slotId !== undefined ? ":" + a.slotId : a.market !== undefined ? ":m" + a.market : ""}`);

test("a healthy game raises nothing", () => {
  assert.deepEqual(codes(healthy(T + 100)), []);
});

test("a round still open well past its lock window is stuck", () => {
  const lock = T - 300;
  const s = slots({ 0: { status: "open", lockTs: lock, closeTs: lock + RUN_SECONDS }, 1: { status: "open", lockTs: T + BETTING_SECONDS } });
  assert.ok(codes(healthy(lock + 60 + 31, s)).includes("stuck_open:0"));
  assert.ok(!codes(healthy(lock + 60 + 10, s)).includes("stuck_open:0")); // keeper still has time to void it
});

test("a locked round well past its close window is stuck", () => {
  const close = T - 200;
  const s = slots({ 1: { status: "locked", lockTs: close - RUN_SECONDS, closeTs: close } });
  assert.ok(codes(healthy(close + 60 + 31, s)).includes("stuck_locked:1"));
});

test("players still unpaid 5 minutes after close are flagged", () => {
  const close = T - 400;
  const s = slots({ 2: { status: "settled", lockTs: close - RUN_SECONDS, closeTs: close, playerCount: 2, paid: [true, false] } });
  assert.ok(codes(healthy(T, s)).includes("unpaid:2"));
});

test("a market with no round for the current boundary (after the first minute) is flagged", () => {
  const s = slots({ 4: { status: "free", lockTs: 0, closeTs: 0 } }); // BTC has nothing open
  assert.ok(codes(healthy(T + 90, s)).includes("no_round:m1"));
  assert.ok(!codes(healthy(T + 30, s)).includes("no_round:m1"));
});

test("fast mode: 'no round' is judged against the 3-minute boundary", () => {
  const fastSlots = slots({ 0: { lockTs: T + FAST.betting }, 4: { lockTs: T + FAST.betting }, 8: { status: "free", lockTs: 0, closeTs: 0 } });
  const w = { ...healthy(T + 90, fastSlots), timing: FAST };
  const c = findAnomalies(w).map((a) => `${a.code}:m${a.market}`);
  assert.deepEqual(c.filter((x) => x.startsWith("no_round")), ["no_round:m2"]);
});

test("low slot reserve, stale or unreadable feed, low keeper SOL", () => {
  const w = healthy(T + 100, slots({ 5: { lamports: 400_000 } }));
  w.feedAge = { 0: 1, 1: 95, 2: null };
  w.keeperLamports = 1_000_000;
  const c = codes(w);
  for (const want of ["low_reserve:5", "stale_feed:m1", "stale_feed:m2", "keeper_low_sol"]) assert.ok(c.includes(want), `missing ${want} in ${c}`);
});

// ------------------------------------------------------------------ reveal checks

const reveal = (over: Partial<Parameters<typeof moneyOk>[0]> = {}) => ({
  playerCount: 2, result: RESULT_UP, lockPrice: 100n, closePrice: 110n, realUp: 13_000_000n, realDown: 7_000_000n,
  fee: 600_000n, dust: 0n, finalPayout: [0n, 19_400_000n], ...over,
});

test("money check: payouts + fee + dust must equal the pot exactly", () => {
  assert.equal(moneyOk(reveal()), true);
  assert.equal(moneyOk(reveal({ finalPayout: [0n, 19_399_999n] })), false);
  assert.equal(moneyOk(reveal({ dust: 1n, finalPayout: [0n, 19_399_999n] })), true);
  assert.equal(moneyOk(reveal({ playerCount: 0, realUp: 0n, realDown: 0n, fee: 0n, finalPayout: [], result: RESULT_VOID })), true);
});

test("why a round was voided", () => {
  assert.equal(voidReason(reveal()), null);
  assert.equal(voidReason(reveal({ result: RESULT_DOWN })), null);
  assert.equal(voidReason(reveal({ result: RESULT_VOID, playerCount: 0 })), "no_bets");
  assert.equal(voidReason(reveal({ result: RESULT_VOID, lockPrice: 0n, closePrice: 0n })), "late_lock");
  assert.equal(voidReason(reveal({ result: RESULT_VOID, closePrice: 0n })), "late_settle");
  assert.equal(voidReason(reveal({ result: RESULT_VOID, closePrice: 100n })), "flat");
  assert.equal(voidReason(reveal({ result: RESULT_VOID, realDown: 0n })), "one_sided");
});

// ------------------------------------------------------------------ the report

test("report: rounds, voids by reason, lateness, money, errors, restarts and anomalies in the window", () => {
  const ev: Ev[] = [
    { ts: T - 7200, type: "round_result", market: 0, result: "up", moneyOk: true }, // before the window
    { ts: T + 10, type: "start", gapSeconds: 0 },
    { ts: T + 20, type: "action", kind: "open", market: 0, outcome: "done" },
    { ts: T + 30, type: "action", kind: "lock", market: 0, outcome: "done", lateBy: 2 },
    { ts: T + 40, type: "action", kind: "lock", market: 1, outcome: "done", lateBy: 9 },
    { ts: T + 50, type: "action", kind: "settle", market: 0, outcome: "done", lateBy: 3 },
    { ts: T + 55, type: "action", kind: "pay", market: 0, outcome: "already_done" },
    { ts: T + 60, type: "round_result", market: 0, result: "up", moneyOk: true, players: 2, pot: 20, fee: 0.6 },
    { ts: T + 70, type: "round_result", market: 1, result: "void", voidReason: "no_bets", moneyOk: true, players: 0, pot: 0, fee: 0 },
    { ts: T + 80, type: "round_result", market: 2, result: "void", voidReason: "late_lock", moneyOk: false, players: 1, pot: 5, fee: 0 },
    { ts: T + 90, type: "rpc_error", kind: "429" },
    { ts: T + 91, type: "rpc_error", kind: "429" },
    { ts: T + 92, type: "rpc_error", kind: "timeout" },
    { ts: T + 100, type: "start", gapSeconds: 140 },
    { ts: T + 110, type: "anomaly", code: "stuck_open", slotId: 8, detail: "x" },
  ];
  const r = summarize(ev, T, T + 3600);
  assert.equal(r.rounds.total, 3);
  assert.deepEqual(r.rounds.byResult, { up: 1, void: 2 });
  assert.deepEqual(r.rounds.voidsByReason, { no_bets: 1, late_lock: 1 });
  assert.equal(r.money.mismatches, 1);
  assert.equal(r.lateness.lock.max, 9);
  assert.equal(r.lateness.settle.max, 3);
  assert.deepEqual(r.rpcErrors, { "429": 2, timeout: 1 });
  assert.equal(r.restarts.count, 2);
  assert.equal(r.restarts.totalGapSeconds, 140);
  assert.equal(r.anomalies.length, 1);
  assert.equal(r.actions.done, 4);
  assert.equal(r.actions.already_done, 1);
  assert.equal(r.verdict, "trouble"); // a money mismatch, a late-lock void and an anomaly
});

test("report verdict is clean when nothing went wrong", () => {
  const ev: Ev[] = [
    { ts: T + 1, type: "start", gapSeconds: 0 },
    { ts: T + 60, type: "round_result", market: 0, result: "void", voidReason: "no_bets", moneyOk: true, players: 0, pot: 0, fee: 0 },
    { ts: T + 90, type: "rpc_error", kind: "429" },
  ];
  assert.equal(summarize(ev, T, T + 3600).verdict, "clean");
});

test("seat detail: every seat's call, real side, stake, payout and call-outs, in dollars, from the decoded accounts", async () => {
  const { seatDetail } = await import("./watch.js");
  const bn = (x: number) => ({ toString: () => String(x) }); // anchor decodes u64 as BN-like
  const roster = [
    { player: { toBase58: () => "A" }, call: 1, challenge_count: 1, challenges: [{ target: 1, says_lie: 1 }, { target: 0, says_lie: 0 }] },
    { player: { toBase58: () => "B" }, call: 1, challenge_count: 0, challenges: [] },
    { player: { toBase58: () => "unused" }, call: 0, challenge_count: 0, challenges: [] },
  ];
  const pool = {
    real_side: [1, 2, 0], amount: [bn(10_000_000), bn(20_500_000), bn(0)], final_payout: [bn(29_100_000), bn(0), bn(0)],
    challenge_right: [[1, 0, 0], [0, 0, 0]], challenge_moved: [[bn(1_250_000), bn(0), bn(0)], [bn(0), bn(0), bn(0)]],
  };
  const raw = { visible_up: bn(30_500_000), visible_down: bn(0), real_up: bn(10_000_000), real_down: bn(20_500_000) };
  assert.deepEqual(seatDetail({ ...raw, roster }, pool, 2), {
    visibleUp: 30.5, visibleDown: 0, realUp: 10, realDown: 20.5,
    seats: [
      { wallet: "A", call: 1, realSide: 1, amount: 10, payout: 29.1, challenges: [{ target: 1, saysLie: true, right: true, moved: 1.25 }] },
      { wallet: "B", call: 1, realSide: 2, amount: 20.5, payout: 0, challenges: [] },
    ],
  });
});

test("no_round is per lane: the SOL-table lane of a market is flagged even when its USDC lane has a round", () => {
  const T2 = T + 120;
  const boundary = Math.floor(T2 / 900) * 900;
  const s = (id: number, lockTs: number) => ({
    slotId: id, lane: Math.floor(id / 4), market: Math.floor(id / 4) % 3, status: lockTs ? "open" as const : "free" as const,
    roundNumber: 1, openTs: 0, lockTs, closeTs: lockTs + 1800, playerCount: 0, paid: [], lamports: 5_000_000,
  });
  const slots = [0, 4, 8, 12, 16, 20].map((id) => s(id, id === 12 ? 0 : boundary + 900));
  const c = findAnomalies({ now: T2, slots, feedAge: { 0: 1, 1: 1, 2: 1 }, keeperLamports: 1e9 }).map((a) => `${a.code}:l${a.lane}:m${a.market}`);
  assert.deepEqual(c, ["no_round:l3:m0"]);
});

test("retired lanes (old set 0) are never flagged for a missing round", () => {
  const T2 = T + 120;
  const boundary = Math.floor(T2 / 900) * 900;
  const s = (id: number, lockTs: number) => ({
    slotId: id, lane: Math.floor(id / 4), market: Math.floor(id / 4) % 3, status: lockTs ? "open" as const : "free" as const,
    roundNumber: 1, openTs: 0, lockTs, closeTs: lockTs + 1800, playerCount: 0, paid: [], lamports: 5_000_000,
  });
  const slots = [0, 12, 16, 20].map((id) => s(id, id === 0 ? 0 : boundary + 900));
  const c = findAnomalies({ now: T2, slots, feedAge: { 0: 1, 1: 1, 2: 1 }, keeperLamports: 1e9, activeLanes: [3, 4, 5] }).map((a) => a.code);
  assert.deepEqual(c, []);
});
