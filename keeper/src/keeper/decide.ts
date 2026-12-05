// The keeper's brain: a pure function from what's on chain (+ the time + the price feed) to the next steps.
// Nothing here talks to the network, so PLAN tests 47-49 run on recorded slot states (decide.test.ts).
//
// The only thing kept in memory is how many bets each round had when the keeper last published the bar, and it
// errs on the safe side: after a restart it assumes everything it sees was already published, so it can never
// publish a lone bet (lock publishes whatever is left anyway).

export type Status = "free" | "open" | "locked" | "settled";

export interface SlotView {
  slotId: number;
  /** the price market (0 SOL, 1 BTC, 2 WIF) */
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

export interface PriceView {
  price: bigint;
  publishTs: number;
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

/** Round timing. NORMAL is the game (decided 3 Dec); FAST is a devnet-only test mode (his yes, 4 Dec). */
export interface Timing {
  name: "normal" | "fast";
  /** a new round every `spacing` seconds per market */
  spacing: number;
  /** betting window: lock = open boundary + betting */
  betting: number;
  /** lock to close */
  run: number;
  /** don't open a round with less betting time than this left */
  minBettingLeft: number;
}
export const NORMAL: Timing = { name: "normal", spacing: 900, betting: 900, run: 1800, minBettingLeft: 120 };
/** 3 min betting, 5 min run (not 6: a round then holds its slot 8 min + pay-out, so 4 slots never run short). */
export const FAST: Timing = { name: "fast", spacing: 180, betting: 180, run: 300, minBettingLeft: 60 };

export function timingFor(mode: string | undefined, network: string): Timing {
  if (!mode || mode === "normal") return NORMAL;
  if (mode === "fast") {
    if (network !== "devnet") throw new Error("fast rounds are devnet only");
    return FAST;
  }
  throw new Error(`unknown ROUND_MODE ${mode}`);
}

/** A new round every 15 minutes per market: 15 minutes of betting, then 30 minutes to close. */
export const ROUND_SPACING = NORMAL.spacing;
export const BETTING_SECONDS = NORMAL.betting;
export const RUN_SECONDS = NORMAL.run;
/** The program voids a round if lock/settle lands more than 60 s late (round.rs KEEPER_WINDOW_SECONDS). */
export const KEEPER_WINDOW = 60;
/** Don't open a round with less than 2 minutes of betting left (a restart near the end of a window). */
export const MIN_BETTING_LEFT = NORMAL.minBettingLeft;
/** Money goes on the bar only with at least this many bets waiting (a 1-bet batch would show that bet's size). */
export const PUBLISH_MIN_BETS = 2;
/** The program takes prices up to 60 s old; the keeper wants <= 50 s so chain clock drift can't tip it over. */
export const PRICE_MAX_AGE = 50;
/** Seconds past a deadline before the keeper asks the program to void (the program checks "strictly after"). */
const LATE_MARGIN = 1;

export function priceFresh(p: PriceView | null, now: number): boolean {
  if (!p || p.price <= 0n) return false;
  return Math.abs(now - p.publishTs) <= PRICE_MAX_AGE;
}

function decideSlot(s: SlotView, now: number, price: PriceView | null, mem: Memory): Action[] {
  switch (s.status) {
    case "free":
      return [];
    case "open": {
      const key = roundKey(s.slotId, s.roundNumber);
      if (!mem.published.has(key)) mem.published.set(key, s.playerCount); // first sight: assume published (safe side)
      if (now >= s.lockTs) {
        if (now <= s.lockTs + KEEPER_WINDOW) {
          return priceFresh(price, now) ? [{ kind: "lock", slotId: s.slotId }] : [{ kind: "wait", slotId: s.slotId, reason: "stale price at lock" }];
        }
        if (now > s.lockTs + KEEPER_WINDOW + LATE_MARGIN) return [{ kind: "settle", slotId: s.slotId, late: true }];
        return [{ kind: "wait", slotId: s.slotId, reason: "lock window just passed" }];
      }
      const waiting = s.playerCount - (mem.published.get(key) ?? s.playerCount);
      return waiting >= PUBLISH_MIN_BETS ? [{ kind: "publish", slotId: s.slotId }] : [];
    }
    case "locked": {
      if (now < s.closeTs) return [];
      if (now <= s.closeTs + KEEPER_WINDOW) {
        return priceFresh(price, now) ? [{ kind: "settle", slotId: s.slotId, late: false }] : [{ kind: "wait", slotId: s.slotId, reason: "stale price at close" }];
      }
      if (now > s.closeTs + KEEPER_WINDOW + LATE_MARGIN) return [{ kind: "settle", slotId: s.slotId, late: true }];
      return [{ kind: "wait", slotId: s.slotId, reason: "close window just passed" }];
    }
    case "settled": {
      const unpaid: Action[] = [];
      for (let i = 0; i < s.playerCount; i++) if (!s.paid[i]) unpaid.push({ kind: "pay", slotId: s.slotId, index: i });
      return unpaid.length ? unpaid : [{ kind: "close", slotId: s.slotId }];
    }
  }
}

/** Every step one lane needs right now, slot by slot, plus opening the current round if it isn't open yet. */
export function decideMarket(
  lane: number, slots: SlotView[], now: number, price: PriceView | null, mem: Memory, timing: Timing = NORMAL,
): Action[] {
  const mine = slots.filter((s) => (s.lane ?? s.market) === lane).sort((a, b) => a.slotId - b.slotId);
  const actions: Action[] = mine.flatMap((s) => decideSlot(s, now, price, mem));

  const boundary = Math.floor(now / timing.spacing) * timing.spacing;
  const lockTs = boundary + timing.betting;
  const alreadyOpened = mine.some((s) => s.lockTs === lockTs);
  if (!alreadyOpened && lockTs - now >= timing.minBettingLeft) {
    const free = mine.find((s) => s.status === "free");
    actions.push(free ? { kind: "open", slotId: free.slotId, lockTs, closeTs: lockTs + timing.run } : { kind: "no_free_slot", lane, lockTs });
  }
  return actions;
}

export type Outcome = "done" | "already_done" | "retry" | "fail";

/** Program error numbers (keeper/idl/twofaced.json). */
const E = {
  SlotBusy: 6005, BadTimes: 6004, StalePrice: 6018, TooEarly: 6020, WrongState: 6021, AlreadyPaid: 6022,
  UnpaidPlayers: 6023, TooLate: 6027,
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
 * - retry: a moment of bad luck (too early by the chain's clock, stale price, network trouble).
 * - fail: a real fault (wrong key, wrong feed, broken account): logged loudly as an anomaly.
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
      case E.StalePrice:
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
