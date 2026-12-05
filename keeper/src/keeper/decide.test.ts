// PLAN tests 47-49 for the keeper's decisions, on recorded slot states (no network).
//   47 every step is retry-safe   48 a restarted keeper resumes from chain state   49 stale oracle: retry, never settle on it
// plus the bar rule (his OK 4 Dec): money goes on the bar only with >= 2 waiting bets, and at lock.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Action, Memory, PriceView, SlotView, classifyError, decideMarket, noteDone, priceFresh, timingFor,
  BETTING_SECONDS, FAST, KEEPER_WINDOW, MIN_BETTING_LEFT, NORMAL, ROUND_SPACING, RUN_SECONDS, type Timing,
} from "./decide.js";

const T = 1_765_000_800; // a 15-minute boundary (divisible by 900)
assert.equal(T % ROUND_SPACING, 0);
const fresh = (now: number): PriceView => ({ price: 6_685_283_046n, publishTs: now - 1 });
const stale = (now: number): PriceView => ({ price: 6_685_283_046n, publishTs: now - 120 });

function slot(id: number, over: Partial<SlotView> = {}): SlotView {
  return {
    slotId: id, market: Math.floor(id / 4), status: "free", roundNumber: 0, openTs: 0, lockTs: 0, closeTs: 0,
    playerCount: 0, paid: [], ...over,
  };
}
/** A market's 4 slots, all free, with optional overrides by index. */
function market(m: number, over: Record<number, Partial<SlotView>> = {}): SlotView[] {
  return [0, 1, 2, 3].map((i) => slot(m * 4 + i, over[i] ?? {}));
}
const openRound = (lockTs: number, extra: Partial<SlotView> = {}): Partial<SlotView> => ({
  status: "open", roundNumber: 7, openTs: lockTs - BETTING_SECONDS, lockTs, closeTs: lockTs + RUN_SECONDS, ...extra,
});
const kinds = (a: Action[]) => a.map((x) => x.kind + ("slotId" in x ? `:${x.slotId}` : "") + ("index" in x ? `:${x.index}` : ""));

// ------------------------------------------------------------------ opening

test("opens a round at the boundary in the first free slot: lock +15 min, close +30 min after", () => {
  const a = decideMarket(0, market(0), T + 3, fresh(T + 3), new Memory());
  assert.deepEqual(a, [{ kind: "open", slotId: 0, lockTs: T + BETTING_SECONDS, closeTs: T + BETTING_SECONDS + RUN_SECONDS }]);
});

test("does not open a second round for the same boundary (48: restart right after opening)", () => {
  const s = market(1, { 0: openRound(T + BETTING_SECONDS) });
  const a = decideMarket(1, s, T + 30, fresh(T + 30), new Memory());
  assert.ok(!a.some((x) => x.kind === "open"), `got ${kinds(a)}`);
});

test("does not reopen a boundary whose round already finished and freed its slot", () => {
  const s = market(0, { 2: { status: "free", roundNumber: 9, lockTs: T + BETTING_SECONDS, closeTs: T + BETTING_SECONDS + RUN_SECONDS } });
  const a = decideMarket(0, s, T + 600, fresh(T + 600), new Memory());
  assert.ok(!a.some((x) => x.kind === "open"), `got ${kinds(a)}`);
});

test("48: restarted mid-window opens the current boundary if >= 2 min of betting is left", () => {
  const now = T + BETTING_SECONDS - MIN_BETTING_LEFT - 5;
  const a = decideMarket(2, market(2), now, fresh(now), new Memory());
  assert.deepEqual(kinds(a), ["open:8"]);
});

test("48: restarted with < 2 min of betting left waits for the next boundary", () => {
  const now = T + BETTING_SECONDS - MIN_BETTING_LEFT + 5;
  const a = decideMarket(2, market(2), now, fresh(now), new Memory());
  assert.ok(!a.some((x) => x.kind === "open"), `got ${kinds(a)}`);
});

test("no free slot at a boundary is reported, not silently skipped", () => {
  const busy = { status: "locked" as const, roundNumber: 3, lockTs: T - 100, closeTs: T + 5000 };
  const s = market(0, { 0: busy, 1: busy, 2: busy, 3: busy });
  const a = decideMarket(0, s, T + 3, fresh(T + 3), new Memory());
  assert.ok(a.some((x) => x.kind === "no_free_slot"), `got ${kinds(a)}`);
});

// ------------------------------------------------------------------ the bar (publish rule)

test("bar: one waiting bet is NOT published (its size would be public)", () => {
  const lock = T + BETTING_SECONDS;
  const mem = new Memory();
  const s = market(0, { 0: openRound(lock, { playerCount: 0 }) });
  decideMarket(0, s, T + 10, fresh(T + 10), mem); // keeper sees the round with 0 bets
  s[0].playerCount = 1;
  const a = decideMarket(0, s, T + 20, fresh(T + 20), mem);
  assert.ok(!a.some((x) => x.kind === "publish"), `got ${kinds(a)}`);
});

test("bar: two waiting bets are published, and not again until two more", () => {
  const lock = T + BETTING_SECONDS;
  const mem = new Memory();
  const s = market(0, { 0: openRound(lock, { playerCount: 0 }) });
  decideMarket(0, s, T + 10, fresh(T + 10), mem);
  s[0].playerCount = 2;
  const a = decideMarket(0, s, T + 20, fresh(T + 20), mem);
  assert.deepEqual(kinds(a), ["publish:0"]);
  noteDone(a[0], s, mem);
  s[0].playerCount = 3;
  assert.ok(!decideMarket(0, s, T + 30, fresh(T + 30), mem).some((x) => x.kind === "publish"));
  s[0].playerCount = 4;
  assert.deepEqual(kinds(decideMarket(0, s, T + 40, fresh(T + 40), mem)), ["publish:0"]);
});

test("48: after a restart the keeper never publishes bets it can't prove are >= 2 (lock publishes them anyway)", () => {
  const lock = T + BETTING_SECONDS;
  const mem = new Memory(); // fresh process: doesn't know what was published before
  const s = market(0, { 0: openRound(lock, { playerCount: 5 }) });
  assert.ok(!decideMarket(0, s, T + 100, fresh(T + 100), mem).some((x) => x.kind === "publish"));
  s[0].playerCount = 6;
  assert.ok(!decideMarket(0, s, T + 110, fresh(T + 110), mem).some((x) => x.kind === "publish"));
  s[0].playerCount = 7;
  assert.deepEqual(kinds(decideMarket(0, s, T + 120, fresh(T + 120), mem)), ["publish:0"]);
});

// ------------------------------------------------------------------ lock / settle / stale price (49)

test("locks at lock time with a fresh price", () => {
  const lock = T + BETTING_SECONDS;
  const s = market(0, { 0: openRound(lock) });
  // lock time is also the next boundary, so the next round opens in another slot in the same tick
  assert.deepEqual(kinds(decideMarket(0, s, lock + 1, fresh(lock + 1), new Memory())), ["lock:0", "open:1"]);
});

test("does not lock early", () => {
  const lock = T + BETTING_SECONDS;
  const s = market(0, { 0: openRound(lock) });
  assert.ok(!decideMarket(0, s, lock - 1, fresh(lock - 1), new Memory()).some((x) => x.kind === "lock"));
});

test("49: stale price at lock = wait, never lock on it", () => {
  const lock = T + BETTING_SECONDS;
  const s = market(0, { 0: openRound(lock) });
  for (const dt of [1, 20, 59]) {
    const a = decideMarket(0, s, lock + dt, stale(lock + dt), new Memory());
    assert.ok(!a.some((x) => x.kind === "lock" || x.kind === "settle"), `t+${dt}: got ${kinds(a)}`);
    assert.ok(a.some((x) => x.kind === "wait"), `t+${dt}: should say it is waiting`);
  }
});

test("49: missing feed or non-positive price counts as stale", () => {
  const now = T;
  assert.equal(priceFresh(null, now), false);
  assert.equal(priceFresh({ price: 0n, publishTs: now }, now), false);
  assert.equal(priceFresh({ price: -5n, publishTs: now }, now), false);
  assert.equal(priceFresh({ price: 5n, publishTs: now - 1 }, now), true);
  assert.equal(priceFresh({ price: 5n, publishTs: now + 120 }, now), false); // from the future
});

test("49 + late keeper: past the lock window the round is settled as void (no price used)", () => {
  const lock = T + BETTING_SECONDS;
  const s = market(0, { 0: openRound(lock) });
  const a = decideMarket(0, s, lock + KEEPER_WINDOW + 2, stale(lock + KEEPER_WINDOW + 2), new Memory());
  assert.deepEqual(a.filter((x) => x.kind === "settle"), [{ kind: "settle", slotId: 0, late: true }]);
});

test("settles at close time with a fresh price; waits on a stale one; voids past the window", () => {
  const lock = T + BETTING_SECONDS;
  const close = lock + RUN_SECONDS;
  const s = market(0, { 0: { ...openRound(lock), status: "locked" } });
  assert.ok(!decideMarket(0, s, close - 1, fresh(close - 1), new Memory()).some((x) => x.kind === "settle"));
  assert.deepEqual(decideMarket(0, s, close + 1, fresh(close + 1), new Memory()).filter((x) => x.kind === "settle"),
    [{ kind: "settle", slotId: 0, late: false }]);
  const st = decideMarket(0, s, close + 30, stale(close + 30), new Memory());
  assert.ok(!st.some((x) => x.kind === "settle") && st.some((x) => x.kind === "wait"), `stale: got ${kinds(st)}`);
  assert.deepEqual(decideMarket(0, s, close + KEEPER_WINDOW + 2, stale(close + KEEPER_WINDOW + 2), new Memory()).filter((x) => x.kind === "settle"),
    [{ kind: "settle", slotId: 0, late: true }]);
});

// ------------------------------------------------------------------ pay-out + close (47, 48)

test("48: a settled round with some players already paid pays only the rest, then closes", () => {
  const s = market(0, { 1: { status: "settled", roundNumber: 4, lockTs: T - 2000, closeTs: T - 200, playerCount: 3, paid: [true, false, false] } });
  assert.deepEqual(kinds(decideMarket(0, s, T + 5, fresh(T + 5), new Memory())).filter((k) => !k.startsWith("open")), ["pay:1:1", "pay:1:2"]);
  s[1].paid = [true, true, true];
  assert.deepEqual(kinds(decideMarket(0, s, T + 6, fresh(T + 6), new Memory())).filter((k) => !k.startsWith("open")), ["close:1"]);
});

test("an empty settled round goes straight to close", () => {
  const s = market(0, { 3: { status: "settled", roundNumber: 2, lockTs: T - 2000, closeTs: T - 200, playerCount: 0 } });
  assert.ok(kinds(decideMarket(0, s, T + 5, fresh(T + 5), new Memory())).includes("close:3"));
});

test("several slots of one market each get their own step in one tick", () => {
  const lock = T + BETTING_SECONDS;
  const s = market(0, {
    0: { status: "settled", roundNumber: 1, lockTs: T - 1800, closeTs: T, playerCount: 0 },
    1: { ...openRound(T), status: "locked", lockTs: T - 900 + 0, closeTs: T + 900 },
    2: openRound(lock),
  });
  const a = kinds(decideMarket(0, s, T + 5, fresh(T + 5), new Memory()));
  assert.ok(a.includes("close:0"), `got ${a}`);
  assert.ok(!a.some((k) => k.startsWith("open")), `boundary T already has a round: got ${a}`);
});

// ------------------------------------------------------------------ fast devnet mode (his yes, 4 Dec)

test("fast mode opens at its 3-minute boundary: lock +3 min, close +5 min after", () => {
  const t = T; // T is also a 3-minute boundary
  const a = decideMarket(0, market(0), t + 2, fresh(t + 2), new Memory(), FAST);
  assert.deepEqual(a, [{ kind: "open", slotId: 0, lockTs: t + FAST.betting, closeTs: t + FAST.betting + FAST.run }]);
});

test("fast mode does not open with under a minute of betting left", () => {
  const now = T + FAST.betting - FAST.minBettingLeft + 3;
  assert.ok(!decideMarket(0, market(0), now, fresh(now), new Memory(), FAST).some((x) => x.kind === "open"));
});

test("fast mode is refused on mainnet; normal is the default everywhere", () => {
  assert.equal(timingFor(undefined, "devnet"), NORMAL);
  assert.equal(timingFor("normal", "mainnet"), NORMAL);
  assert.equal(timingFor("fast", "devnet"), FAST);
  assert.throws(() => timingFor("fast", "mainnet"));
  assert.throws(() => timingFor("warp", "devnet"));
});

/**
 * Two simulated hours of one market, ticking every 2 s, every step landing at once except pay-out+close, which
 * take `payoutSeconds` after settle (a full 32-player round pays in ~16 s). Counts rounds and slot shortages.
 */
function simulate(timing: Timing, payoutSeconds: number) {
  const s = market(0);
  const mem = new Memory();
  const settledAt = new Map<number, number>();
  let opens = 0, shortages = 0, voids = 0;
  for (let now = T; now < T + 7200; now += 2) {
    for (const a of decideMarket(0, s, now, fresh(now), mem, timing)) {
      if (a.kind === "no_free_slot") shortages++;
      if (!("slotId" in a)) continue;
      const x = s.find((q) => q.slotId === a.slotId)!;
      if (a.kind === "open") { Object.assign(x, { status: "open", roundNumber: x.roundNumber + 1, openTs: now, lockTs: a.lockTs, closeTs: a.closeTs, playerCount: 0, paid: [] }); opens++; }
      if (a.kind === "lock") x.status = "locked";
      if (a.kind === "settle") { x.status = "settled"; settledAt.set(x.slotId, now); if (a.late) voids++; }
      if (a.kind === "close" && now - (settledAt.get(x.slotId) ?? now) >= payoutSeconds) x.status = "free";
    }
  }
  return { opens, shortages, voids };
}

test("normal timing: 8 rounds in 2 hours, never short of a slot, nothing late", () => {
  assert.deepEqual(simulate(NORMAL, 20), { opens: 8, shortages: 0, voids: 0 });
});

test("fast timing: 40 rounds in 2 hours, never short of a slot even with 20 s pay-outs, nothing late", () => {
  assert.deepEqual(simulate(FAST, 20), { opens: 40, shortages: 0, voids: 0 });
});

// ------------------------------------------------------------------ errors (47)

const programErr = (code: number, name: string) => ({
  message: `failed on chain: {"InstructionError":[0,{"Custom":${code}}]}`,
  logs: [`Program log: AnchorError occurred. Error Code: ${name}. Error Number: ${code}.`],
});

test("47: repeating a step that already landed counts as done, not as a failure", () => {
  const cases: [Action, number, string][] = [
    [{ kind: "open", slotId: 0, lockTs: 1, closeTs: 2 }, 6005, "SlotBusy"],
    [{ kind: "lock", slotId: 0 }, 6021, "WrongState"],
    [{ kind: "settle", slotId: 0, late: false }, 6021, "WrongState"],
    [{ kind: "pay", slotId: 0, index: 1 }, 6022, "AlreadyPaid"],
    [{ kind: "close", slotId: 0 }, 6021, "WrongState"],
    [{ kind: "publish", slotId: 0 }, 6021, "WrongState"],
  ];
  for (const [a, code, name] of cases) {
    const e = programErr(code, name);
    assert.equal(classifyError(a, e.message, e.logs), "already_done", `${a.kind} + ${name}`);
  }
});

test("47/49: too early, stale price and network trouble are retried; real faults fail loudly", () => {
  const lock: Action = { kind: "lock", slotId: 0 };
  const early = programErr(6020, "TooEarly");
  const st = programErr(6018, "StalePrice");
  assert.equal(classifyError(lock, early.message, early.logs), "retry");
  assert.equal(classifyError(lock, st.message, st.logs), "retry");
  assert.equal(classifyError(lock, "429 Too Many Requests", []), "retry");
  assert.equal(classifyError(lock, "fetch failed", []), "retry");
  assert.equal(classifyError(lock, "lock: not confirmed in 60 s", []), "retry");
  const late = programErr(6027, "TooLate");
  assert.equal(classifyError(lock, late.message, late.logs), "already_done"); // next tick settles it as void
  const nk = programErr(6000, "NotKeeper");
  assert.equal(classifyError(lock, nk.message, nk.logs), "fail");
  const wf = programErr(6017, "WrongFeed");
  assert.equal(classifyError(lock, wf.message, wf.logs), "fail");
});

test("47: an error code is read from the hex form too (custom program error: 0x1785)", () => {
  assert.equal(classifyError({ kind: "close", slotId: 0 }, "Simulation failed: custom program error: 0x1785", []), "already_done");
  assert.equal(classifyError({ kind: "lock", slotId: 0 }, "Simulation failed: custom program error: 0x1784", []), "retry");
});

// ------------------------------------------------------------------ lanes (5 Dec: USDC tables + SOL tables)

test("two lanes on the same market open their own rounds: the SOL-table lane uses slots 12-15, not 0-3", () => {
  // slots carry lane = floor(id / 4); market = lane % 3. Lane 0 (SOL/USDC) already has this boundary's round.
  const withLane = (s: SlotView) => ({ ...s, lane: Math.floor(s.slotId / 4), market: Math.floor(s.slotId / 4) % 3 });
  const all = [...market(0, { 0: openRound(T + BETTING_SECONDS) }), ...market(3)].map(withLane);
  assert.deepEqual(kinds(decideMarket(0, all, T + 30, fresh(T + 30), new Memory())), []);
  assert.deepEqual(decideMarket(3, all, T + 30, fresh(T + 30), new Memory()),
    [{ kind: "open", slotId: 12, lockTs: T + BETTING_SECONDS, closeTs: T + BETTING_SECONDS + RUN_SECONDS }]);
});
