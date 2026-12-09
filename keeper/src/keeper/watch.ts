// The watcher's checks and the report math: pure functions (tests in watch.test.ts).
// The watcher reads the chain on its own every minute and does not trust the keeper loop's view of itself.
import { LOCK_WINDOW, SETTLE_WINDOW, clockFor, type SlotView } from "./decide.js";

export interface Anomaly { code: string; market?: number; lane?: number; slotId?: number; round?: number; detail: string }
export interface WatchInput {
  now: number;
  /** `lamports` here = the slot's spare lamports above its rent (the sponsor reserve for bets). */
  slots: (SlotView & { lamports: number })[];
  /** CoinGecko health: seconds since the last good answer (null = none yet) and attempts sent today (UTC). */
  cg: { lastOkAgo: number | null; callsToday: number };
  keeperLamports: number | null;
  /** lanes expected to open rounds; default: every lane present */
  activeLanes?: number[];
}

/** Extra seconds past the program's own window before the watcher calls it stuck (the keeper gets a chance). */
const GRACE = 30;
const UNPAID_AFTER = 300;
const LOW_RESERVE = 1_000_000;
const KEEPER_LOW = 5_000_000;
/** No good CoinGecko answer for 10 minutes = down (a Crown round needs one every 5 minutes). */
export const CG_DOWN_AFTER = 600;
/** Calls a day before the watcher says so: ~13-14K a day measured 6 Dec; the plan allows ~16.6K a day (500K/month). */
export const CG_DAILY_BUDGET = 16_000;

export function findAnomalies(w: WatchInput): Anomaly[] {
  const out: Anomaly[] = [];
  const { now } = w;
  for (const s of w.slots) {
    const at = { market: s.market, lane: s.lane, slotId: s.slotId, round: s.roundNumber };
    if (s.status === "open" && now > s.lockTs + LOCK_WINDOW + GRACE) {
      out.push({ code: "stuck_open", ...at, detail: `still open ${now - s.lockTs}s after lock time` });
    }
    if (s.status === "locked" && now > s.closeTs + SETTLE_WINDOW + GRACE) {
      out.push({ code: "stuck_locked", ...at, detail: `still locked ${now - s.closeTs}s after settling opened` });
    }
    if (s.status === "settled" && now > s.closeTs + UNPAID_AFTER) {
      const unpaid = Array.from({ length: s.playerCount }, (_, i) => i).filter((i) => !s.paid[i]);
      out.push(unpaid.length
        ? { code: "unpaid", ...at, detail: `${unpaid.length} player(s) unpaid ${now - s.closeTs}s after close` }
        : { code: "not_closed", ...at, detail: `settled and paid but not closed ${now - s.closeTs}s after close` });
    }
    if (s.lamports < LOW_RESERVE) out.push({ code: "low_reserve", ...at, detail: `${s.lamports} lamports left for bet storage` });
  }
  // one round per lane for its market's current boundary, judged after the boundary's first minute
  const lanes = (w.activeLanes ?? [...new Set(w.slots.map((s) => s.lane ?? s.market))]).slice().sort((a, b) => a - b);
  for (const l of lanes) {
    const market = l % 5;
    const c = clockFor(market);
    const boundary = Math.floor(now / c.spacing) * c.spacing;
    if (now - boundary <= 60) continue;
    if (!w.slots.some((s) => (s.lane ?? s.market) === l && s.lockTs === boundary + c.betting)) {
      out.push({ code: "no_round", market, lane: l, detail: `no round opened for the ${new Date(boundary * 1000).toISOString()} boundary` });
    }
  }
  if (w.cg.lastOkAgo === null || w.cg.lastOkAgo > CG_DOWN_AFTER) {
    out.push({ code: "cg_down", detail: w.cg.lastOkAgo === null ? "no good CoinGecko answer yet" : `no good CoinGecko answer for ${w.cg.lastOkAgo}s` });
  }
  if (w.cg.callsToday > CG_DAILY_BUDGET) out.push({ code: "cg_budget", detail: `${w.cg.callsToday} CoinGecko calls today (budget ${CG_DAILY_BUDGET})` });
  if (w.keeperLamports !== null && w.keeperLamports < KEEPER_LOW) {
    out.push({ code: "keeper_low_sol", detail: `keeper wallet has ${w.keeperLamports} lamports` });
  }
  return out;
}

// ------------------------------------------------------------------ lane loops: stalled vs busy
/** An idle lane loop ticks every few seconds; this long without a tick means it stopped. */
export const IDLE_STALL_AFTER = 30;
/** A lane in the middle of a step (an hourly Births settle reads 100-150 CoinGecko pages, 30 s+) is busy, not stalled.
 * Only a step still running this long is trouble: it leaves time to act inside the 300 s settle window. */
export const BUSY_STALL_AFTER = 240;

export function stalledLanes(o: {
  now: number; lanes: number[]; startedAt: number; marketOf: (lane: number) => number
  lastTick: Record<number, number | undefined>; busySince: Record<number, number | undefined>
}): Anomaly[] {
  const out: Anomaly[] = [];
  for (const l of o.lanes) {
    const busy = o.busySince[l];
    if (busy !== undefined) {
      if (o.now - busy > BUSY_STALL_AFTER) out.push({ code: "keeper_loop_stalled", market: o.marketOf(l), lane: l, detail: `one step running for ${o.now - busy}s` });
      continue;
    }
    const idle = o.now - (o.lastTick[l] ?? o.startedAt);
    if (idle > IDLE_STALL_AFTER) out.push({ code: "keeper_loop_stalled", market: o.marketOf(l), lane: l, detail: `no keeper tick for ${idle}s` });
  }
  return out;
}

// ------------------------------------------------------------------ the reveal

export interface RevealInput {
  playerCount: number; result: number; /** the round's void_reason (program state.rs VOID_*) */ voidReason: number;
  realUp: bigint; realDown: bigint; fee: bigint; dust: bigint; finalPayout: bigint[];
}
const RESULT_VOID = 3;
export type VoidReason = "no_bets" | "one_sided" | "late_lock" | "late_settle" | "tie" | "bad_data";

export function voidReason(r: RevealInput): VoidReason | null {
  if (r.result !== RESULT_VOID) return null;
  switch (r.voidReason) {
    case 2: return "late_lock";
    case 3: return "late_settle";
    case 4: return "tie";
    case 5: return "bad_data";
    default: return r.playerCount === 0 ? "no_bets" : "one_sided";
  }
}

/** PLAN test 40 on live rounds: payouts + fee + dust = pot, to the last unit. */
export function moneyOk(r: RevealInput): boolean {
  const paid = r.finalPayout.slice(0, r.playerCount).reduce((a, b) => a + b, 0n);
  return paid + r.fee + r.dust === r.realUp + r.realDown;
}

// ------------------------------------------------------------------ the report

export type Ev = { ts: number; type: string; [k: string]: any };

function stats(xs: number[]) {
  if (!xs.length) return { count: 0, max: null as number | null, p95: null as number | null };
  const s = [...xs].sort((a, b) => a - b);
  return { count: s.length, max: s[s.length - 1], p95: s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)] };
}
const bump = (o: Record<string, number>, k: string, by = 1) => { o[k] = (o[k] ?? 0) + by; };

export function summarize(events: Ev[], since: number, until: number) {
  const ev = events.filter((e) => e.ts >= since && e.ts < until);
  const rounds = { total: 0, byResult: {} as Record<string, number>, voidsByReason: {} as Record<string, number>, players: 0, pot: 0, fee: 0 };
  const perMarket: Record<string, { rounds: number; settledWithPlayers: number }> = {};
  const money = { checked: 0, mismatches: 0, bad: [] as Ev[] };
  const late = { lock: [] as number[], settle: [] as number[] };
  const actions: Record<string, number> = {};
  const rpcErrors: Record<string, number> = {};
  const restarts = { count: 0, totalGapSeconds: 0, maxGapSeconds: 0 };
  const anomalies: Ev[] = [];
  const failures: Ev[] = [];
  const traffic: Record<string, number> = {};

  for (const e of ev) {
    switch (e.type) {
      case "round_result": {
        rounds.total++;
        bump(rounds.byResult, e.result);
        if (e.result === "void" && e.voidReason) bump(rounds.voidsByReason, e.voidReason);
        rounds.players += e.players ?? 0;
        rounds.pot += e.pot ?? 0;
        rounds.fee += e.fee ?? 0;
        const m = (perMarket[e.market] ??= { rounds: 0, settledWithPlayers: 0 });
        m.rounds++;
        if ((e.players ?? 0) > 0 && e.result !== "void") m.settledWithPlayers++;
        money.checked++;
        if (e.moneyOk === false) { money.mismatches++; money.bad.push(e); }
        break;
      }
      case "action":
        bump(actions, e.outcome);
        if (e.outcome === "done" && typeof e.lateBy === "number" && (e.kind === "lock" || e.kind === "settle")) late[e.kind as "lock" | "settle"].push(e.lateBy);
        if (e.outcome === "fail") failures.push(e);
        break;
      case "rpc_error":
        bump(rpcErrors, e.kind);
        break;
      case "start":
        restarts.count++;
        restarts.totalGapSeconds += e.gapSeconds ?? 0;
        restarts.maxGapSeconds = Math.max(restarts.maxGapSeconds, e.gapSeconds ?? 0);
        break;
      case "anomaly":
        anomalies.push(e);
        break;
      case "traffic":
        bump(traffic, `${e.action}:${e.expected ? e.expected : e.ok ? "ok" : "failed"}`);
        break;
      case "traffic_refill":
        bump(traffic, `refill:${e.ok ? "ok" : "failed"}`);
        break;
      case "traffic_funds":
        traffic.lastTotalUsd = e.totalUsd;
        traffic.lastPoorWallets = e.poor;
        break;
    }
  }

  const reasons: string[] = [];
  if (money.mismatches) reasons.push(`${money.mismatches} money mismatch(es)`);
  const lateVoids = (rounds.voidsByReason.late_lock ?? 0) + (rounds.voidsByReason.late_settle ?? 0);
  if (lateVoids) reasons.push(`${lateVoids} round(s) voided because the keeper was late`);
  if (anomalies.length) reasons.push(`${anomalies.length} anomaly(ies)`);
  if (failures.length) reasons.push(`${failures.length} failed action(s)`);
  if (restarts.maxGapSeconds > 120) reasons.push(`an outage of ${restarts.maxGapSeconds}s before a restart`);

  return {
    window: { from: new Date(since * 1000).toISOString(), to: new Date(until * 1000).toISOString(), events: ev.length },
    verdict: reasons.length ? "trouble" : "clean",
    reasons,
    rounds,
    perMarket,
    money,
    lateness: { lock: stats(late.lock), settle: stats(late.settle) },
    actions,
    failures,
    rpcErrors,
    restarts,
    anomalies,
    traffic,
  };
}

// ------------------------------------------------------------------ seat detail for round_result

/** Every seat of a settled round, in whole units of the table's currency (USDC: dollars, 6 decimals; SOL: 9), so
 * the event log alone can rebuild the round's history (the web reads the same thing from the public pool, but only
 * while the pool stays public). */
export function seatDetail(raw: any, pool: any, count: number, decimals = 6) {
  const usd6 = (x: any) => Number(String(x ?? 0)) / 10 ** decimals;
  return {
    visibleUp: usd6(raw.visible_up), visibleDown: usd6(raw.visible_down), realUp: usd6(raw.real_up), realDown: usd6(raw.real_down),
    seats: (raw.roster as any[]).slice(0, count).map((e, k) => ({
      wallet: e.player.toBase58(),
      call: e.call,
      realSide: pool.real_side[k],
      amount: usd6(pool.amount[k]),
      payout: usd6(pool.final_payout[k]),
      challenges: (e.challenges as any[]).slice(0, e.challenge_count).map((c, j) => ({
        target: c.target, saysLie: c.says_lie === 1, right: pool.challenge_right[k][j] === 1, moved: usd6(pool.challenge_moved[k][j]),
      })),
    })),
  };
}
