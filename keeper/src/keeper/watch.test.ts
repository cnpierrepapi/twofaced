// Watcher + report tests: what counts as trouble, the money check at every reveal, why a round was voided,
// and the report a check-in reads. 7 Dec: five CoinGecko markets, each lane on its own clock; CoinGecko health
// replaces the price-feed age.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CG_DAILY_BUDGET, CG_DOWN_AFTER, Ev, findAnomalies, moneyOk, summarize, voidReason, WatchInput } from "./watch.js";
import { LOCK_WINDOW, SETTLE_WINDOW, clockFor, SlotView } from "./decide.js";

const T = 1_765_000_800 + 60 * 7; // 7 minutes past an hour boundary
const RESULT_UP = 1, RESULT_DOWN = 2, RESULT_VOID = 3;

/** The 20 SOL tables (lanes 0-4, one per market); each lane's first table holds the round for its current boundary. */
function slots(now: number, over: Record<number, Partial<SlotView & { lamports: number }>> = {}): WatchInput["slots"] {
  return Array.from({ length: 20 }, (_, id) => {
    const m = Math.floor(id / 4);
    const c = clockFor(m);
    const lockTs = Math.floor(now / c.spacing) * c.spacing + c.betting;
    const first = id % 4 === 0;
    return {
      slotId: id, lane: m, market: m, status: first ? "open" : "free", roundNumber: 1,
      openTs: now, lockTs: first ? lockTs : 0, closeTs: first ? lockTs + c.run + c.delay : 0,
      playerCount: 0, paid: [], lamports: 4_000_000, ...(over[id] ?? {}),
    };
  }) as WatchInput["slots"];
}
const healthy = (now: number, s = slots(now)): WatchInput => ({ now, slots: s, cg: { lastOkAgo: 5, callsToday: 1_000 }, keeperLamports: 20_000_000 });
const codes = (w: WatchInput) => findAnomalies(w).map((a) => `${a.code}${a.slotId !== undefined ? ":" + a.slotId : a.lane !== undefined ? ":l" + a.lane : ""}`);

test("a healthy game raises nothing", () => {
  assert.deepEqual(codes(healthy(T)), []);
});

test("a round still open well past its lock window is stuck", () => {
  const lock = T - 300;
  const s = slots(T, { 1: { status: "open", lockTs: lock, closeTs: lock + 3900 } });
  assert.ok(codes(healthy(lock + LOCK_WINDOW + 31, s)).includes("stuck_open:1"));
  assert.ok(!codes(healthy(lock + LOCK_WINDOW + 10, s)).includes("stuck_open:1")); // keeper still has time to void it
});

test("a locked round well past its settle window is stuck (5 minutes to settle, then the grace)", () => {
  const close = T - 400;
  const s = slots(T, { 1: { status: "locked", lockTs: close - 900, closeTs: close } });
  assert.ok(!codes(healthy(close + 200, s)).includes("stuck_locked:1"), "still inside the settle window");
  assert.ok(codes(healthy(close + SETTLE_WINDOW + 31, s)).includes("stuck_locked:1"));
});

test("players still unpaid 5 minutes after close are flagged", () => {
  const close = T - 400;
  const s = slots(T, { 2: { status: "settled", lockTs: close - 900, closeTs: close, playerCount: 2, paid: [true, false] } });
  assert.ok(codes(healthy(T, s)).includes("unpaid:2"));
});

test("a lane with no round for its own current boundary (after the first minute) is flagged", () => {
  // Crown (lane 2) runs 5-minute rounds: T is 2 minutes into a Crown boundary
  const s = slots(T, { 8: { status: "free", lockTs: 0, closeTs: 0 } });
  assert.ok(codes(healthy(T, s)).includes("no_round:l2"));
  // 30 s into a boundary is too early to call it
  const t2 = 1_765_000_800 + 30;
  assert.ok(!codes(healthy(t2, slots(t2, { 8: { status: "free", lockTs: 0, closeTs: 0 } }))).includes("no_round:l2"));
});

test("CoinGecko not answering, or the day's calls past the budget, low table reserve and low keeper SOL", () => {
  const w = healthy(T, slots(T, { 5: { lamports: 400_000 } }));
  w.keeperLamports = 1_000_000;
  w.cg = { lastOkAgo: CG_DOWN_AFTER + 1, callsToday: CG_DAILY_BUDGET + 1 };
  const c = codes(w);
  for (const want of ["low_reserve:5", "cg_down", "cg_budget", "keeper_low_sol"]) assert.ok(c.includes(want), `missing ${want} in ${c}`);
  assert.ok(!codes({ ...w, cg: { lastOkAgo: CG_DOWN_AFTER - 1, callsToday: 10 } }).includes("cg_down"));
  // never answered since the start: down once the keeper has been up long enough
  assert.ok(codes({ ...w, cg: { lastOkAgo: null, callsToday: 0 } }).includes("cg_down"));
});

// ------------------------------------------------------------------ reveal checks

const reveal = (over: Partial<Parameters<typeof moneyOk>[0]> = {}) => ({
  playerCount: 2, result: RESULT_UP, voidReason: 0, realUp: 13_000_000n, realDown: 7_000_000n,
  fee: 600_000n, dust: 0n, finalPayout: [0n, 19_400_000n], ...over,
});

test("money check: payouts + fee + dust must equal the pot exactly", () => {
  assert.equal(moneyOk(reveal()), true);
  assert.equal(moneyOk(reveal({ finalPayout: [0n, 19_399_999n] })), false);
  assert.equal(moneyOk(reveal({ dust: 1n, finalPayout: [0n, 19_399_999n] })), true);
  assert.equal(moneyOk(reveal({ playerCount: 0, realUp: 0n, realDown: 0n, fee: 0n, finalPayout: [], result: RESULT_VOID })), true);
});

test("why a round was voided: read from the round itself (void_reason, program 6 Dec)", () => {
  assert.equal(voidReason(reveal()), null);
  assert.equal(voidReason(reveal({ result: RESULT_DOWN })), null);
  assert.equal(voidReason(reveal({ result: RESULT_VOID, voidReason: 1, playerCount: 0 })), "no_bets");
  assert.equal(voidReason(reveal({ result: RESULT_VOID, voidReason: 1 })), "one_sided");
  assert.equal(voidReason(reveal({ result: RESULT_VOID, voidReason: 2 })), "late_lock");
  assert.equal(voidReason(reveal({ result: RESULT_VOID, voidReason: 3 })), "late_settle");
  assert.equal(voidReason(reveal({ result: RESULT_VOID, voidReason: 4 })), "tie");
  assert.equal(voidReason(reveal({ result: RESULT_VOID, voidReason: 5 })), "bad_data");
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

// 9 Dec 20:00 UTC: both Births lanes were mid-settle (an hourly census is 100-150 CoinGecko pages, 30 s+) and the
// watcher called them "stalled" at 31 s. A lane in the middle of a step is busy, not stalled; only a step running far
// past normal (BUSY_STALL_AFTER, inside the 300 s settle window) or an idle lane that stops ticking is trouble.
import { BUSY_STALL_AFTER, IDLE_STALL_AFTER, stalledLanes } from "./watch.js";

test("stall check: a lane busy on a settle for 60 s is not stalled", () => {
  const out = stalledLanes({ now: 1000, lanes: [0, 3], lastTick: { 0: 940, 3: 940 }, busySince: { 0: 940, 3: 940 }, startedAt: 0, marketOf: (l) => l });
  assert.deepEqual(out, []);
});

test("stall check: a step still running past BUSY_STALL_AFTER is reported, with how long", () => {
  const out = stalledLanes({ now: 1000, lanes: [0], lastTick: { 0: 1000 - BUSY_STALL_AFTER - 5 }, busySince: { 0: 1000 - BUSY_STALL_AFTER - 1 }, startedAt: 0, marketOf: (l) => l });
  assert.equal(out.length, 1);
  assert.equal(out[0].code, "keeper_loop_stalled");
  assert.equal(out[0].lane, 0);
  assert.match(out[0].detail, new RegExp(`one step running for ${BUSY_STALL_AFTER + 1}s`));
});

test("stall check: an idle lane that stops ticking is still reported after IDLE_STALL_AFTER", () => {
  const out = stalledLanes({ now: 1000, lanes: [0, 1], lastTick: { 0: 1000 - IDLE_STALL_AFTER - 1, 1: 995 }, busySince: {}, startedAt: 0, marketOf: (l) => l + 10 });
  assert.deepEqual(out.map((a) => [a.lane, a.market, a.detail]), [[0, 10, `no keeper tick for ${IDLE_STALL_AFTER + 1}s`]]);
});

test("stall check: a lane that never ticked counts from the keeper's start", () => {
  assert.equal(stalledLanes({ now: 1000, lanes: [2], lastTick: {}, busySince: {}, startedAt: 990, marketOf: (l) => l }).length, 0);
  assert.equal(stalledLanes({ now: 1000, lanes: [2], lastTick: {}, busySince: {}, startedAt: 900, marketOf: (l) => l }).length, 1);
});
