// The keeper's decisions on recorded table states (no network), for the five CoinGecko markets (PLAN 14):
//   47 every step is retry-safe   48 a restarted keeper resumes from chain state
//   late keeper: lock within 60 s of lock_ts, settle within 300 s of close_ts, else the round is settled as void
// plus the bar rule (his OK 4 Dec): money goes on the bar only with >= 2 waiting bets, and at lock.
// The CoinGecko reads themselves are the executor's job (reports.ts); decide only says which step is due.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Action, LOCK_WINDOW, Memory, SETTLE_WINDOW, SlotView, classifyError, clockFor, decideMarket, noteDone, type RoundClock,
} from "./decide.js";

const T = 1_765_000_800; // an hour boundary, so a boundary for every market's clock
assert.equal(T % 3600, 0);
const BIRTHS_1H = 0, CLUB = 1, CROWN = 2, BIRTHS_15M = 3, RACE = 4;

function slot(id: number, over: Partial<SlotView> = {}): SlotView {
  return {
    slotId: id, market: Math.floor(id / 4) % 5, lane: Math.floor(id / 4), status: "free", roundNumber: 0, openTs: 0, lockTs: 0, closeTs: 0,
    playerCount: 0, paid: [], ...over,
  };
}
/** A lane's 4 tables (set 0: lane = market), all free, with optional overrides by index. */
function lane(m: number, over: Record<number, Partial<SlotView>> = {}): SlotView[] {
  return [0, 1, 2, 3].map((i) => slot(m * 4 + i, over[i] ?? {}));
}
const roundIn = (m: number, lockTs: number, extra: Partial<SlotView> = {}): Partial<SlotView> => {
  const c = clockFor(m);
  return { status: "open", roundNumber: 7, openTs: lockTs - c.betting, lockTs, closeTs: lockTs + c.run + c.delay, ...extra };
};
const kinds = (a: Action[]) => a.map((x) => x.kind + ("slotId" in x ? `:${x.slotId}` : "") + ("index" in x ? `:${x.index}` : ""));

// ------------------------------------------------------------------ each market's clock

test("each market's clock: betting = spacing, close = lock + run + delay, and a little betting time left to open", () => {
  const want: Record<number, RoundClock> = {
    [BIRTHS_1H]: { spacing: 3600, betting: 3600, run: 3600, delay: 300, minBettingLeft: 120 },
    [CLUB]: { spacing: 3600, betting: 3600, run: 3600, delay: 60, minBettingLeft: 120 },
    [CROWN]: { spacing: 300, betting: 300, run: 300, delay: 0, minBettingLeft: 100 },
    [BIRTHS_15M]: { spacing: 900, betting: 900, run: 900, delay: 300, minBettingLeft: 120 },
    [RACE]: { spacing: 1800, betting: 1800, run: 1800, delay: 0, minBettingLeft: 120 },
  };
  for (const m of [0, 1, 2, 3, 4]) assert.deepEqual(clockFor(m), want[m], `market ${m}`);
  assert.equal(LOCK_WINDOW, 60);
  assert.equal(SETTLE_WINDOW, 300);
});

test("opens at the boundary in the first free table: Births 15m locks +15 min, settles from +35 min", () => {
  const a = decideMarket(BIRTHS_15M, lane(BIRTHS_15M), T + 3, new Memory());
  assert.deepEqual(a, [{ kind: "open", slotId: 12, lockTs: T + 900, closeTs: T + 900 + 900 + 300 }]);
});

test("Crown opens every 5 minutes and settles at lock + 5 min; the hourly markets settle 5 min / 1 min after the hour", () => {
  assert.deepEqual(decideMarket(CROWN, lane(CROWN), T + 300 + 1, new Memory()), [{ kind: "open", slotId: 8, lockTs: T + 600, closeTs: T + 900 }]);
  assert.deepEqual(decideMarket(BIRTHS_1H, lane(BIRTHS_1H), T + 1, new Memory()), [{ kind: "open", slotId: 0, lockTs: T + 3600, closeTs: T + 7200 + 300 }]);
  assert.deepEqual(decideMarket(CLUB, lane(CLUB), T + 1, new Memory()), [{ kind: "open", slotId: 4, lockTs: T + 3600, closeTs: T + 7200 + 60 }]);
  assert.deepEqual(decideMarket(RACE, lane(RACE), T + 1, new Memory()), [{ kind: "open", slotId: 16, lockTs: T + 1800, closeTs: T + 3600 }]);
});

test("48: no second round for the same boundary, and no reopening a boundary whose round already finished", () => {
  const s = lane(RACE, { 0: roundIn(RACE, T + 1800) });
  assert.ok(!decideMarket(RACE, s, T + 30, new Memory()).some((x) => x.kind === "open"));
  const done = lane(RACE, { 2: { status: "free", roundNumber: 9, lockTs: T + 1800, closeTs: T + 3600 } });
  assert.ok(!decideMarket(RACE, done, T + 600, new Memory()).some((x) => x.kind === "open"));
});

test("48: a restart mid-window opens the round only with enough betting time left", () => {
  const c = clockFor(BIRTHS_15M);
  assert.deepEqual(kinds(decideMarket(BIRTHS_15M, lane(BIRTHS_15M), T + c.betting - c.minBettingLeft - 5, new Memory())), ["open:12"]);
  assert.deepEqual(kinds(decideMarket(BIRTHS_15M, lane(BIRTHS_15M), T + c.betting - c.minBettingLeft + 5, new Memory())), []);
  const cr = clockFor(CROWN); // Crown: 100 s
  assert.deepEqual(kinds(decideMarket(CROWN, lane(CROWN), T + cr.betting - 101, new Memory())), ["open:8"]);
  assert.deepEqual(kinds(decideMarket(CROWN, lane(CROWN), T + cr.betting - 99, new Memory())), []);
});

test("no free table at a boundary is reported, not silently skipped", () => {
  const busy = { status: "locked" as const, roundNumber: 3, lockTs: T - 100, closeTs: T + 5000 };
  const s = lane(CROWN, { 0: busy, 1: busy, 2: busy, 3: busy });
  assert.ok(decideMarket(CROWN, s, T + 3, new Memory()).some((x) => x.kind === "no_free_slot"));
});

// ------------------------------------------------------------------ the bar (publish rule)

test("bar: one waiting bet is NOT published, two are, and not again until two more", () => {
  const mem = new Memory();
  const s = lane(BIRTHS_15M, { 0: roundIn(BIRTHS_15M, T + 900, { playerCount: 0 }) });
  decideMarket(BIRTHS_15M, s, T + 10, mem);
  s[0].playerCount = 1;
  assert.ok(!decideMarket(BIRTHS_15M, s, T + 20, mem).some((x) => x.kind === "publish"));
  s[0].playerCount = 2;
  const a = decideMarket(BIRTHS_15M, s, T + 30, mem);
  assert.deepEqual(kinds(a), ["publish:12"]);
  noteDone(a[0], s, mem);
  s[0].playerCount = 3;
  assert.ok(!decideMarket(BIRTHS_15M, s, T + 40, mem).some((x) => x.kind === "publish"));
  s[0].playerCount = 4;
  assert.deepEqual(kinds(decideMarket(BIRTHS_15M, s, T + 50, mem)), ["publish:12"]);
});

test("48: after a restart the keeper never publishes bets it can't prove are >= 2 (lock publishes them anyway)", () => {
  const mem = new Memory();
  const s = lane(BIRTHS_15M, { 0: roundIn(BIRTHS_15M, T + 900, { playerCount: 5 }) });
  assert.ok(!decideMarket(BIRTHS_15M, s, T + 100, mem).some((x) => x.kind === "publish"));
  s[0].playerCount = 7;
  assert.deepEqual(kinds(decideMarket(BIRTHS_15M, s, T + 120, mem)), ["publish:12"]);
});

// ------------------------------------------------------------------ lock / settle / late keeper

test("locks at lock time (the next round opens in another table the same tick), never early", () => {
  const s = lane(BIRTHS_15M, { 0: roundIn(BIRTHS_15M, T + 900) });
  assert.ok(!decideMarket(BIRTHS_15M, s, T + 899, new Memory()).some((x) => x.kind === "lock"));
  assert.deepEqual(kinds(decideMarket(BIRTHS_15M, s, T + 901, new Memory())), ["lock:12", "open:13"]);
});

test("late lock: the 60 s window passes -> a moment's wait, then the round is settled as void", () => {
  const lock = T + 900;
  const s = lane(BIRTHS_15M, { 0: roundIn(BIRTHS_15M, lock) });
  assert.deepEqual(kinds(decideMarket(BIRTHS_15M, s, lock + LOCK_WINDOW, new Memory())).filter((k) => !k.startsWith("open")), ["lock:12"]);
  assert.deepEqual(decideMarket(BIRTHS_15M, s, lock + LOCK_WINDOW + 1, new Memory()).filter((x) => x.kind === "lock" || x.kind === "settle"), []);
  assert.deepEqual(decideMarket(BIRTHS_15M, s, lock + LOCK_WINDOW + 2, new Memory()).filter((x) => x.kind === "settle"),
    [{ kind: "settle", slotId: 12, late: true }]);
});

test("settling opens at close_ts and lasts 5 minutes; after that the round is settled as void", () => {
  const lock = T + 900;
  const close = lock + 900 + 300;
  const s = lane(BIRTHS_15M, { 0: { ...roundIn(BIRTHS_15M, lock), status: "locked" } });
  const settles = (now: number) => decideMarket(BIRTHS_15M, s, now, new Memory()).filter((x) => x.kind === "settle");
  assert.deepEqual(settles(close - 1), []);
  assert.deepEqual(settles(close), [{ kind: "settle", slotId: 12, late: false }]);
  assert.deepEqual(settles(close + SETTLE_WINDOW), [{ kind: "settle", slotId: 12, late: false }]);
  assert.deepEqual(settles(close + SETTLE_WINDOW + 1), []);
  assert.deepEqual(settles(close + SETTLE_WINDOW + 2), [{ kind: "settle", slotId: 12, late: true }]);
});

// ------------------------------------------------------------------ pay-out + close (47, 48)

test("48: a settled round with some players already paid pays only the rest, then closes; empty rounds just close", () => {
  const s = lane(BIRTHS_1H, { 1: { status: "settled", roundNumber: 4, lockTs: T - 4000, closeTs: T - 200, playerCount: 3, paid: [true, false, false] } });
  assert.deepEqual(kinds(decideMarket(BIRTHS_1H, s, T + 5, new Memory())).filter((k) => !k.startsWith("open")), ["pay:1:1", "pay:1:2"]);
  s[1].paid = [true, true, true];
  assert.deepEqual(kinds(decideMarket(BIRTHS_1H, s, T + 6, new Memory())).filter((k) => !k.startsWith("open")), ["close:1"]);
  const e = lane(BIRTHS_1H, { 3: { status: "settled", roundNumber: 2, lockTs: T - 4000, closeTs: T - 200, playerCount: 0 } });
  assert.ok(kinds(decideMarket(BIRTHS_1H, e, T + 5, new Memory())).includes("close:3"));
});

// ------------------------------------------------------------------ a day of rounds

/** `hours` simulated hours of one lane, ticking every 2 s; settle lands `settleSeconds` after it is due (the
 * CoinGecko census) and pay-out + close `payoutSeconds` after that. Counts rounds, table shortages and voids. */
function simulate(m: number, hours: number, settleSeconds: number, payoutSeconds: number) {
  const s = lane(m);
  const mem = new Memory();
  const dueAt = new Map<number, number>();
  const settledAt = new Map<number, number>();
  let opens = 0, shortages = 0, voids = 0;
  for (let now = T; now < T + hours * 3600; now += 2) {
    for (const a of decideMarket(m, s, now, mem)) {
      if (a.kind === "no_free_slot") shortages++;
      if (!("slotId" in a)) continue;
      const x = s.find((q) => q.slotId === a.slotId)!;
      if (a.kind === "open") { Object.assign(x, { status: "open", roundNumber: x.roundNumber + 1, openTs: now, lockTs: a.lockTs, closeTs: a.closeTs, playerCount: 0, paid: [] }); opens++; }
      if (a.kind === "lock") x.status = "locked";
      if (a.kind === "settle") {
        if (a.late) { x.status = "settled"; settledAt.set(x.slotId, now); voids++; continue; }
        if (!dueAt.has(x.slotId)) dueAt.set(x.slotId, now);
        if (now - dueAt.get(x.slotId)! >= settleSeconds) { x.status = "settled"; settledAt.set(x.slotId, now); dueAt.delete(x.slotId); }
      }
      if (a.kind === "close" && now - (settledAt.get(x.slotId) ?? now) >= payoutSeconds) x.status = "free";
    }
  }
  return { opens, shortages, voids };
}

test("6 hours of every market with a 90 s CoinGecko census and 30 s pay-outs: never short of a table, nothing late", () => {
  assert.deepEqual(simulate(BIRTHS_1H, 6, 90, 30), { opens: 6, shortages: 0, voids: 0 });
  assert.deepEqual(simulate(CLUB, 6, 90, 30), { opens: 6, shortages: 0, voids: 0 });
  assert.deepEqual(simulate(CROWN, 6, 10, 30), { opens: 72, shortages: 0, voids: 0 });
  assert.deepEqual(simulate(BIRTHS_15M, 6, 60, 30), { opens: 24, shortages: 0, voids: 0 });
  assert.deepEqual(simulate(RACE, 6, 10, 30), { opens: 12, shortages: 0, voids: 0 });
});

// ------------------------------------------------------------------ errors (47), program codes renumbered 6 Dec

const programErr = (code: number, name: string) => ({
  message: `failed on chain: {"InstructionError":[0,{"Custom":${code}}]}`,
  logs: [`Program log: AnchorError occurred. Error Code: ${name}. Error Number: ${code}.`],
});

test("47: repeating a step that already landed counts as done, not as a failure", () => {
  const cases: [Action, number, string][] = [
    [{ kind: "open", slotId: 0, lockTs: 1, closeTs: 2 }, 6005, "SlotBusy"],
    [{ kind: "lock", slotId: 0 }, 6018, "WrongState"],
    [{ kind: "settle", slotId: 0, late: false }, 6018, "WrongState"],
    [{ kind: "pay", slotId: 0, index: 1 }, 6019, "AlreadyPaid"],
    [{ kind: "close", slotId: 0 }, 6018, "WrongState"],
    [{ kind: "close", slotId: 0 }, 6020, "UnpaidPlayers"],
    [{ kind: "lock", slotId: 0 }, 6023, "TooLate"], // next tick settles it as void
  ];
  for (const [a, code, name] of cases) {
    const e = programErr(code, name);
    assert.equal(classifyError(a, e.message, e.logs), "already_done", `${a.kind} + ${name}`);
  }
});

test("47: too early and network trouble are retried; a report the program refuses and other faults fail loudly", () => {
  const lock: Action = { kind: "lock", slotId: 0 };
  const early = programErr(6017, "TooEarly");
  assert.equal(classifyError(lock, early.message, early.logs), "retry");
  assert.equal(classifyError(lock, "429 Too Many Requests", []), "retry");
  assert.equal(classifyError(lock, "fetch failed", []), "retry");
  const bad = programErr(6025, "BadMarketData");
  assert.equal(classifyError(lock, bad.message, bad.logs), "fail");
  const nk = programErr(6000, "NotKeeper");
  assert.equal(classifyError(lock, nk.message, nk.logs), "fail");
  // hex form: 0x1782 = 6018 WrongState, 0x1781 = 6017 TooEarly
  assert.equal(classifyError({ kind: "close", slotId: 0 }, "Simulation failed: custom program error: 0x1782", []), "already_done");
  assert.equal(classifyError(lock, "Simulation failed: custom program error: 0x1781", []), "retry");
});

// ------------------------------------------------------------------ lanes: SOL set 0, USDC set 1

test("the SOL and USDC lanes of one market open their own rounds in their own tables", () => {
  const usdc = [0, 1, 2, 3].map((i) => slot(20 + 4 * CROWN + i)); // lane 7 = Crown/USDC, tables 28-31
  const all = [...lane(CROWN, { 0: roundIn(CROWN, T + 300) }), ...usdc];
  assert.deepEqual(kinds(decideMarket(CROWN, all, T + 30, new Memory())), []);
  assert.deepEqual(decideMarket(7, all, T + 30, new Memory()), [{ kind: "open", slotId: 28, lockTs: T + 300, closeTs: T + 600 }]);
});
