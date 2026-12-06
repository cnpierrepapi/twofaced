// The keeper's brain: a pure function from what's on chain (+ the time) to the next steps, per market clock
// (cg/markets.ts). Nothing here talks to the network, so PLAN tests 47-48 run on recorded table states
// (decide.test.ts). Fetching the CoinGecko numbers a step needs is the executor's job (reports.ts).
//
// The only thing kept in memory is how many bets each round had when the keeper last published the bar, and it
// errs on the safe side: after a restart it assumes everything it sees was already published, so it can never
// publish a lone bet (lock publishes whatever is left anyway).

import { marketDef } from "../cg/markets.js";

export type Status = "free" | "open" | "locked" | "settled";

export interface SlotView {
  slotId: number;
  /** the CoinGecko market (cg/markets.ts: 0 Births 1h, 1 $100 club, 2 Crown, 3 Births 15m, 4 Race) */
  market: number;
  /** market x table set (lanes.ts); a lane opens its own rounds. Missing = the market (one table set). */
  lane?: number;
  status: Status;
  roundNumber: number;
  openTs: number;
  lockTs: number;
  closeTs: number;
  playerCount: number;
  paid: boolean[];
}

export type Action =
  | { kind: "open"; slotId: number; lockTs: number; closeTs: number }
  | { kind: "publish"; slotId: number }
  | { kind: "lock"; slotId: number }
  | { kind: "settle"; slotId: number; late: boolean }
  | { kind: "pay"; slotId: number; index: number }
  | { kind: "close"; slotId: number }
  | { kind: "wait"; slotId: number; reason: string }
  | { kind: "no_free_slot"; lane: number; lockTs: number };

/** What the keeper remembers between ticks: only how many bets each round had at its last publish. */
export class Memory {
  published = new Map<string, number>();
}
const roundKey = (slotId: number, roundNumber: number) => `${slotId}:${roundNumber}`;

/** A market's round clock (cg/markets.ts): a round every `spacing` s, `betting` s of bets, settling opens
 * `run + delay` s after lock. A restart doesn't open a round with less than `minBettingLeft` s of betting left. */
export interface RoundClock {
  spacing: number;
  betting: number;
  run: number;
  delay: number;
  minBettingLeft: number;
}

export function clockFor(market: number): RoundClock {
  const m = marketDef(market);
  return { spacing: m.spacing, betting: m.betting, run: m.run, delay: m.delay, minBettingLeft: Math.min(120, Math.floor(m.betting / 3)) };
}

/** The program refuses a lock more than 60 s after lock_ts (TooLate) and voids a settle more than 300 s after
 * close_ts (constants.rs LOCK_WINDOW_SECONDS / SETTLE_WINDOW_SECONDS). */
export const LOCK_WINDOW = 60;
export const SETTLE_WINDOW = 300;
/** Money goes on the bar only with at least this many bets waiting (a 1-bet batch would show that bet's size). */
export const PUBLISH_MIN_BETS = 2;
/** Seconds past a deadline before the keeper asks the program to void (the program checks "strictly after"). */
const LATE_MARGIN = 1;

function decideSlot(s: SlotView, now: number, mem: Memory): Action[] {
  switch (s.status) {
    case "free":
      return [];
    case "open": {
      const key = roundKey(s.slotId, s.roundNumber);
      if (!mem.published.has(key)) mem.published.set(key, s.playerCount); // first sight: assume published (safe side)
      if (now >= s.lockTs) {
        if (now <= s.lockTs + LOCK_WINDOW) return [{ kind: "lock", slotId: s.slotId }];
        if (now > s.lockTs + LOCK_WINDOW + LATE_MARGIN) return [{ kind: "settle", slotId: s.slotId, late: true }];
        return [{ kind: "wait", slotId: s.slotId, reason: "lock window just passed" }];
      }
      const waiting = s.playerCount - (mem.published.get(key) ?? s.playerCount);
      return waiting >= PUBLISH_MIN_BETS ? [{ kind: "publish", slotId: s.slotId }] : [];
    }
    case "locked": {
      if (now < s.closeTs) return [];
      if (now <= s.closeTs + SETTLE_WINDOW) return [{ kind: "settle", slotId: s.slotId, late: false }];
      if (now > s.closeTs + SETTLE_WINDOW + LATE_MARGIN) return [{ kind: "settle", slotId: s.slotId, late: true }];
      return [{ kind: "wait", slotId: s.slotId, reason: "settle window just passed" }];
    }
    case "settled": {
      const unpaid: Action[] = [];
      for (let i = 0; i < s.playerCount; i++) if (!s.paid[i]) unpaid.push({ kind: "pay", slotId: s.slotId, index: i });
      return unpaid.length ? unpaid : [{ kind: "close", slotId: s.slotId }];
    }
  }
}

/** Every step one lane needs right now, table by table, plus opening the current round if it isn't open yet.
 * `clock` defaults to the lane's market clock (lane % 5). */
export function decideMarket(lane: number, slots: SlotView[], now: number, mem: Memory, clock: RoundClock = clockFor(lane % 5)): Action[] {
  const mine = slots.filter((s) => (s.lane ?? s.market) === lane).sort((a, b) => a.slotId - b.slotId);
  const actions: Action[] = mine.flatMap((s) => decideSlot(s, now, mem));

  const boundary = Math.floor(now / clock.spacing) * clock.spacing;
  const lockTs = boundary + clock.betting;
  const alreadyOpened = mine.some((s) => s.lockTs === lockTs);
  if (!alreadyOpened && lockTs - now >= clock.minBettingLeft) {
    const free = mine.find((s) => s.status === "free");
    actions.push(free ? { kind: "open", slotId: free.slotId, lockTs, closeTs: lockTs + clock.run + clock.delay } : { kind: "no_free_slot", lane, lockTs });
  }
  return actions;
}

export type Outcome = "done" | "already_done" | "retry" | "fail";

/** Program error numbers (program/error.rs, renumbered 6 Dec when the Pyth errors went). */
const E = {
  SlotBusy: 6005, BadTimes: 6004, TooEarly: 6017, WrongState: 6018, AlreadyPaid: 6019, UnpaidPlayers: 6020,
  TooLate: 6023, BadMarketData: 6025,
} as const;

export function programErrorCode(message: string, logs: string[]): number | null {
  const text = `${message}\n${logs.join("\n")}`;
  const m = text.match(/Error Number: (\d+)/) ?? text.match(/"Custom":(\d+)/);
  if (m) return Number(m[1]);
  const h = text.match(/custom program error: 0x([0-9a-f]+)/i);
  return h ? parseInt(h[1], 16) : null;
}

/**
 * How the executor treats an error from sending an action.
 * - already_done: the chain has moved past this step (we or a previous run already did it, or it can't happen
 *   any more); stop and let the next tick re-decide from fresh state.
 * - retry: a moment of bad luck (too early by the chain's clock, network trouble).
 * - fail: a real fault (wrong key, a report the program refuses (BadMarketData), a broken account): logged loudly.
 */
export function classifyError(_action: Action, message: string, logs: string[]): Outcome {
  const code = programErrorCode(message, logs);
  if (code !== null) {
    switch (code) {
      case E.WrongState:
      case E.AlreadyPaid:
      case E.SlotBusy:
      case E.TooLate:
      case E.BadTimes:
      case E.UnpaidPlayers:
        return "already_done";
      case E.TooEarly:
        return "retry";
      default:
        return "fail";
    }
  }
  return "retry"; // no program error: network, rate limit, timeout, blockhash, TEE login
}

/**
 * Call after an action landed. For publish, pass the slot as read AFTER the publish confirmed: a bet that
 * slips in meanwhile then counts as published, which errs on the safe side (never a lone bet on the bar).
 */
export function noteDone(action: Action, slots: SlotView[], mem: Memory): void {
  const s = "slotId" in action ? slots.find((x) => x.slotId === action.slotId) : undefined;
  if (!s) return;
  if (action.kind === "open") mem.published.set(roundKey(s.slotId, s.roundNumber + 1), 0);
  if (action.kind === "publish") mem.published.set(roundKey(s.slotId, s.roundNumber), s.playerCount);
  if (action.kind === "close") {
    for (const k of mem.published.keys()) if (k.startsWith(`${s.slotId}:`)) mem.published.delete(k);
  }
}
