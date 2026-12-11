// TWO FACED keeper + watcher (7 Dec: five CoinGecko markets, PLAN 14).
//   - one chain read per second (all 40 tables), shared by ten lane loops (market x table set, lanes.ts)
//   - one keeper loop per lane (every ~2 s): decide (decide.ts) on a fresh read, fetch the CoinGecko report the step
//     needs (reports.ts: one read per market round, shared by its SOL and USDC tables), send, log every step
//   - CoinGecko: every number is sealed in a snapshot (DATA_DIR/snapshots); every 10 minutes one Solana memo carries
//     the hash of the list of new snapshots; GET /proof/<market>/<sha256>.json.gz serves them, GET /markets the
//     live view (births so far, the trending top 3, the race) for the app; both public
//   - one watcher loop (every 60 s): reads the chain on its own and logs anomalies (watch.ts)
//   - HTTP: GET /health (live) and GET /report?hours=N (summary of the event log), behind REPORT_TOKEN
//   - optional test traffic on devnet (TRAFFIC=on)
//
//   - Telegram alerts on real trouble (alerts.ts), and a watch on the web app's health
//
// Env: CG_API_KEY (CoinGecko; else line 70 of the local env.txt), TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID (alerts; off without both), WEB_HEALTH_URL, NETWORK (devnet|mainnet), KEEPER_KEY (JSON byte array; else the local secrets file), DATA_DIR, PORT,
// REPORT_TOKEN, TRAFFIC=on + TRAFFIC_KEYS (JSON array of byte arrays; else local files). Each table's stake token
// (wrapped SOL or USDC) is read from the table itself.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { permissionPdaFromAccount } from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  LANES, MARKETS, NETWORK, PROGRAM_ID, TxError, ata, base, betPda, computeLimit, configPda, currencyOf, er, i64, ix,
  keyFromEnvOr, laneName, loadKey, poolPda, poolPermission, profilePda, readConfig, send, sleep, slotPda, u8, units,
} from "../chain.js";
import { ACTIVE_SETS, DRAIN_LANES, marketOfLane, setCurrency } from "./lanes.js";
import { Action, LOCK_WINDOW, Memory, SETTLE_WINDOW, classifyError, clockFor, decideMarket, noteDone } from "./decide.js";
import { CgClient, cgKeyFromEnv } from "../cg/client.js";
import { BIRTHS_QUERY, PAGE_CONCURRENCY, censusWindow } from "../cg/census.js";
import { megafilterPages, readBirths, readClub, readCrown, readRace, setSnapshotClock } from "../cg/fetch.js";
import { readPrices, type PricedToken, type TokenPrice } from "../cg/prices.js";
import { HistoryStore } from "../cg/history.js";
import { lineLabel } from "../cg/line.js";
import { CG_MARKETS } from "../cg/markets.js";
import { ProofBatcher, Reports, ZERO_HASH, type Readers, type Report } from "./reports.js";
import { RollingBirths, proofFile } from "./live.js";
import { DATA_DIR, addClockSample, clockOffsetSeconds, emit, lastEvent, nowSec, onEmit, readEvents, rpcKind } from "./events.js";
import { alertFor, notifierFromEnv, watchSite } from "./alerts.js";
import { FullSlot, Snapshot, readReveal, readSnapshot, slotView } from "./onchain.js";
import { findAnomalies, moneyOk, seatDetail, stalledLanes, summarize, voidReason } from "./watch.js";
import { startTraffic } from "./traffic.js";
import { guard, safeUrl } from "./httpsafe.js";
import { tokenOk } from "./token.js";

const VERSION = "keeper-cg-1";
const TICK_MS = 2000;
const SNAPSHOT_MS = 1000;
const WATCH_MS = 60_000;
const KEEPER_CU = 400_000; // rollup transactions are free; settle of a full round needs ~185k
const MAX_ATTEMPTS = 8;

const SECRETS = `C:/Users/user/secrets/twofaced/${NETWORK}`;
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const keeper = keyFromEnvOr("KEEPER_KEY", path.join(SECRETS, "keeper.json"));
void HERE;
/** What alerts and the log call a table: "SOL/USDC slot 2" style names come from the lane. */
const tableOf = (s: { lane: number; mint: PublicKey }) => ({ lane: s.lane, table: laneName(s.lane), currency: currencyOf(s.mint).code });

// ------------------------------------------------------------------ CoinGecko: reads, history, sealed snapshots

const cg = new CgClient(cgKeyFromEnv());
setSnapshotClock(() => Date.now() + clockOffsetSeconds() * 1000); // stamp snapshots on the chain's clock
const SNAP_DIR = path.join(DATA_DIR, "snapshots");
const history = new HistoryStore(path.join(DATA_DIR, "cg-history.json"));
const batch = new ProofBatcher(SNAP_DIR);
/** One log line per page asked for again (the census keeps every page it already has). */
const pageRetry = (read: string) => (page: number, error: string) => emit("cg_error", { where: `settle ${read} page ${page} (asking again)`, message: error });
const readers: Readers = {
  births: (s, e, until) => readBirths(cg, s, e, undefined, { retryUntil: until, onRetry: pageRetry("births") }),
  club: (s, e, until) => readClub(cg, s, e, { retryUntil: until, onRetry: pageRetry("club") }),
  crown: () => readCrown(cg),
  race: () => readRace(cg),
  birthsPools: async (s, e) => (await censusWindow(megafilterPages(cg, BIRTHS_QUERY), s, e, { concurrency: PAGE_CONCURRENCY, maxPages: 1_500 })).pools,
};
const reports = new Reports(readers, history, SNAP_DIR, batch);
/** A late settle reports nothing: the program voids the round without looking at the numbers. */
const NOTHING: Report = { a: 0n, b: 0n, subject: PublicKey.default.toBase58(), top: [], hash: ZERO_HASH };
const keys = (list: string[]) => {
  const n = Buffer.alloc(4);
  n.writeUInt32LE(list.length);
  return Buffer.concat([n, ...list.map((k) => new PublicKey(k).toBuffer())]);
};

// ------------------------------------------------------------------ alerts

const notifier = notifierFromEnv();
if (notifier) onEmit((ev) => { const a = alertFor(ev, MARKETS.map((m) => m.name), `TWO FACED ${NETWORK}`); if (a) notifier.notify(a); });
/** Log the crash, give the alert a few seconds to go out, then exit (Railway restarts the service). */
async function die(message: string): Promise<never> {
  emit("crash", { message: message.slice(0, 300) });
  await notifier?.flush();
  process.exit(1);
}

// ------------------------------------------------------------------ shared state

const mem = new Memory();
let latest: Snapshot | null = null;
let latestAt = 0;
const actedAt: Record<number, number> = {};
const lastTick: Record<number, number> = {};
/** When each lane's current step began (unset while idle): busy, not stalled (watch.ts stalledLanes). */
const busySince: Record<number, number | undefined> = {};
const lastAction: Record<number, any> = {};
let treasury: PublicKey;
let slotRent = 0;
let keeperLamports: number | null = null;
let recentAnomalies: any[] = [];
const startedAt = nowSec();
const once = new Set<string>(); // de-duplicates repeated waits/anomalies
const emitOnce = (key: string, type: string, fields: Record<string, unknown>) => {
  if (once.has(key)) return;
  once.add(key);
  if (once.size > 20_000) once.clear();
  const ev = emit(type, fields);
  if (type === "anomaly") recentAnomalies = [ev, ...recentAnomalies].slice(0, 50);
};

// ------------------------------------------------------------------ connection to the rollup

let conn: Connection | null = null;
async function keeperConn(fresh = false): Promise<Connection> {
  const c = await er(keeper, { fresh });
  if (conn && c !== conn) emit("relogin", { fresh });
  conn = c;
  return c;
}

// ------------------------------------------------------------------ the chain's clock

/** One sample of (rollup block time - local time). Block times are whole seconds, so +0.5 centres the guess. */
async function syncClock() {
  const c = await keeperConn();
  const before = Date.now() / 1000;
  const slot = await c.getSlot("confirmed");
  const t = await c.getBlockTime(slot);
  const after = Date.now() / 1000;
  if (typeof t !== "number") return;
  const old = clockOffsetSeconds();
  addClockSample(t + 0.5 - (before + after) / 2);
  if (Math.abs(clockOffsetSeconds() - old) >= 1) emit("clock", { offsetSeconds: Number(clockOffsetSeconds().toFixed(2)), previous: Number(old.toFixed(2)) });
}

// ------------------------------------------------------------------ executing one step

/** The instruction for a step, with the CoinGecko report it needs (fetched here; shared per market round). */
async function buildIx(a: Action, s: FullSlot) {
  const slot = slotPda(s.slotId);
  const pool = poolPda(s.slotId);
  const base_ = { keeper: keeper.publicKey, config: configPda, slot, pool };
  switch (a.kind) {
    case "open": {
      const o = await reports.open(s.market, a.lockTs);
      return ix("open_round", Buffer.concat([i64(BigInt(a.lockTs)), i64(BigInt(a.closeTs)), i64(o.line), Buffer.from(o.hash)]), { ...base_, pool_permission: poolPermission(s.slotId) });
    }
    case "publish": return ix("publish_split", Buffer.alloc(0), base_);
    case "lock": {
      const r = await reports.lock(s.market, s.lockTs);
      return ix("lock_round", Buffer.concat([i64(r.a), i64(r.b), new PublicKey(r.subject).toBuffer(), Buffer.from(r.hash)]), base_);
    }
    case "settle": {
      const r = a.late ? NOTHING : await reports.settle(s.market, s.lockTs, s.closeTs);
      return ix("settle_round", Buffer.concat([i64(r.a), i64(r.b), keys(r.top), Buffer.from(r.hash)]), { ...base_, pool_permission: poolPermission(s.slotId) });
    }
    case "pay": {
      const player = s.players[a.index];
      const bet = betPda(s.slotId, player);
      return ix("pay_out", u8(a.index), {
        crank: keeper.publicKey, config: configPda, slot, pool, player, bet, bet_permission: permissionPdaFromAccount(bet),
        player_tokens: ata(player, s.mint), slot_tokens: ata(slot, s.mint), profile: profilePda(player),
      });
    }
    case "close": return ix("close_round", Buffer.alloc(0), { ...base_, slot_tokens: ata(slot, s.mint), treasury_tokens: ata(treasury, s.mint) });
    default: throw new Error(`not a chain action: ${a.kind}`);
  }
}

/** Past this point a step can't land in time (decide re-plans: a late settle voids the round). */
function pastWindow(a: Action, s: FullSlot): boolean {
  if (a.kind === "lock") return nowSec() > s.lockTs + LOCK_WINDOW;
  if (a.kind === "settle" && !a.late && s.status === "locked") return nowSec() > s.closeTs + SETTLE_WINDOW;
  return false;
}

function lateBy(a: Action, s: FullSlot, at: number): number | undefined {
  if (a.kind === "lock") return at - s.lockTs;
  if (a.kind === "settle") return s.status === "open" ? at - s.lockTs : at - s.closeTs;
  if (a.kind === "open") return at - (a.lockTs - clockFor(s.market).betting);
  return undefined;
}

async function execute(a: Action, s: FullSlot) {
  const label = `${a.kind} ${laneName(s.lane)} slot ${s.slotId}${a.kind === "pay" ? ` #${a.index}` : ""}`;
  let attempts = 0;
  let outcome: string = "fail";
  let sig: string | undefined;
  let error: string | undefined;
  while (attempts < MAX_ATTEMPTS) {
    attempts++;
    let instruction: TransactionInstruction;
    try {
      instruction = await buildIx(a, s);
    } catch (e: any) {
      // CoinGecko didn't answer (its client already retried), or no history for a line yet: try again shortly
      error = `${e?.message ?? e}`.slice(0, 200);
      emitOnce(`cgerr:${s.slotId}:${s.roundNumber}:${a.kind}:${error.slice(0, 40)}`, "cg_error", { action: a.kind, market: s.market, ...tableOf(s), slotId: s.slotId, round: s.roundNumber, message: error });
      if (a.kind === "open") return; // no line yet (history backfilling) or CoinGecko down: the next tick tries again
      if (pastWindow(a, s)) { outcome = "gave_up"; break; }
      await sleep(3000);
      continue;
    }
    try {
      const c = await keeperConn();
      sig = await send(c, [computeLimit(KEEPER_CU), instruction], [keeper], label, {
        quiet: true,
        onRetry: (m) => emit("rpc_error", { where: "send", kind: rpcKind(m), action: a.kind, message: m.slice(0, 160) }),
      });
      outcome = "done";
      break;
    } catch (e: any) {
      const message = `${e?.message ?? e}`;
      const logs = e instanceof TxError ? e.logs : [];
      const c = e instanceof TxError ? classifyError(a, message, logs) : "retry";
      error = `${message.slice(0, 160)}${logs.length ? " | " + logs.filter((l) => /Error/.test(l)).slice(-2).join(" | ").slice(0, 200) : ""}`;
      if (!(e instanceof TxError)) emit("rpc_error", { where: "send", kind: rpcKind(message), action: a.kind, message: message.slice(0, 160) });
      if (rpcKind(message) === "auth") await keeperConn(true).catch(() => {});
      if (c === "already_done" || c === "fail") { outcome = c; break; }
      // retry, but never past the point where the step stops making sense (decide re-plans next tick)
      if (pastWindow(a, s)) { outcome = "gave_up"; break; }
      await sleep(1500);
    }
  }
  const at = nowSec();
  const ev = emit("action", {
    kind: a.kind, market: s.market, ...tableOf(s), slotId: s.slotId, round: a.kind === "open" ? s.roundNumber + 1 : s.roundNumber,
    index: a.kind === "pay" ? a.index : undefined, outcome, attempts, sig, lateBy: lateBy(a, s, at),
    error: outcome === "done" ? undefined : error,
  });
  lastAction[s.lane] = ev;
  if (outcome === "fail") emitOnce(`fail:${s.slotId}:${s.roundNumber}:${a.kind}`, "anomaly", { code: "action_failed", market: s.market, ...tableOf(s), slotId: s.slotId, round: s.roundNumber, detail: `${a.kind}: ${error}` });
  if (outcome !== "done") return;

  if (a.kind === "open" || a.kind === "close") noteDone(a, [s], mem);
  if (a.kind === "publish") {
    // note what the chain shows AFTER the publish: a bet that slipped in counts as published (safe side)
    const info = await (await keeperConn()).getAccountInfo(slotPda(s.slotId), "confirmed").catch(() => null);
    if (info) {
      const { coder } = await import("../chain.js");
      noteDone(a, [slotView(s.slotId, coder.decode("RoundSlot", info.data), info.lamports)], mem);
    } else {
      noteDone(a, [{ ...s, playerCount: 1_000 }], mem); // couldn't read: treat everything as published
    }
  }
  if (a.kind === "settle") await recordReveal(s);
}

const PAY_BATCH = 3;

/** Several pay_outs in one transaction; if the batch fails for any reason, each one goes alone (retry-safe:
 * the program refuses to pay anyone twice, AlreadyPaid). */
async function payBatch(s: FullSlot, indices: number[]) {
  if (indices.length === 1) return execute({ kind: "pay", slotId: s.slotId, index: indices[0] }, s);
  try {
    const c = await keeperConn();
    const ixs = await Promise.all(indices.map((index) => buildIx({ kind: "pay", slotId: s.slotId, index }, s)));
    const sig = await send(c, [computeLimit(1_400_000), ...ixs], [keeper], `pay x${indices.length} slot ${s.slotId}`, {
      quiet: true,
      onRetry: (m) => emit("rpc_error", { where: "send", kind: rpcKind(m), action: "pay", message: m.slice(0, 160) }),
    });
    for (const index of indices) {
      const ev = emit("action", { kind: "pay", market: s.market, ...tableOf(s), slotId: s.slotId, round: s.roundNumber, index, outcome: "done", attempts: 1, sig, batch: indices.length });
      lastAction[s.lane] = ev;
    }
  } catch (e: any) {
    emit("pay_batch_fallback", { slotId: s.slotId, round: s.roundNumber, indices, error: `${e?.message ?? e}`.slice(0, 160) });
    for (const index of indices) await execute({ kind: "pay", slotId: s.slotId, index }, s);
  }
}

async function recordReveal(s: FullSlot) {
  for (let i = 0; i < 6; i++) {
    try {
      const r = await readReveal(await keeperConn(), s.slotId);
      if (r && r.slot.status === "settled") {
        const reason = voidReason(r.reveal);
        const roster = r.slot.raw.roster as any[];
        const realSide = r.pool.real_side as number[];
        let bluffs = 0, challenges = 0;
        for (let k = 0; k < r.slot.playerCount; k++) {
          if (roster[k].call !== realSide[k]) bluffs++;
          challenges += roster[k].challenge_count;
        }
        const cur = currencyOf(s.mint);
        const usd = (x: bigint) => units(x, cur.decimals); // whole units of the table's currency (name kept for the report)
        emit("round_result", {
          market: s.market, ...tableOf(s), decimals: cur.decimals, slotId: s.slotId, round: r.slot.roundNumber,
          result: r.reveal.result === 1 ? "up" : r.reveal.result === 2 ? "down" : "void", voidReason: reason ?? undefined,
          players: r.slot.playerCount, bluffs, challenges,
          pot: usd(r.reveal.realUp + r.reveal.realDown), fee: usd(r.reveal.fee), dust: usd(r.reveal.dust),
          // what CoinGecko said, as recorded on the round (+ the snapshot fingerprints behind it)
          line: Number(r.slot.raw.line), lineLabel: lineLabel(Number(r.slot.raw.line)),
          lockA: String(r.slot.raw.lock_a), lockB: String(r.slot.raw.lock_b), closeA: String(r.slot.raw.close_a), closeB: String(r.slot.raw.close_b),
          subject: (r.slot.raw.subject as PublicKey).toBase58(),
          closeTop: (r.slot.raw.close_top as PublicKey[]).slice(0, r.slot.raw.close_top_count).map((k) => k.toBase58()),
          hashes: { open: Buffer.from(r.slot.raw.open_hash).toString("hex"), lock: Buffer.from(r.slot.raw.lock_hash).toString("hex"), close: Buffer.from(r.slot.raw.close_hash).toString("hex") },
          moneyOk: moneyOk(r.reveal),
          detail: seatDetail(r.slot.raw, r.pool, r.slot.playerCount, cur.decimals),
        });
        if (!moneyOk(r.reveal)) emitOnce(`money:${s.slotId}:${r.slot.roundNumber}`, "anomaly", { code: "money_mismatch", market: s.market, ...tableOf(s), slotId: s.slotId, round: r.slot.roundNumber, detail: "payouts + fee + dust != pot" });
        return;
      }
    } catch (e: any) {
      emit("rpc_error", { where: "reveal", kind: rpcKind(`${e?.message ?? e}`), message: `${e?.message ?? e}`.slice(0, 160) });
    }
    await sleep(1000);
  }
  emitOnce(`reveal:${s.slotId}:${s.roundNumber}`, "anomaly", { code: "reveal_unreadable", market: s.market, ...tableOf(s), slotId: s.slotId, round: s.roundNumber, detail: "settled, but the public pool could not be read" });
}

// ------------------------------------------------------------------ loops

const PRIORITY: Record<string, number> = { lock: 0, settle: 1, open: 2, publish: 3, pay: 4, close: 5, wait: 6, no_free_slot: 7 };

/** One read of the whole game per second, shared by every lane loop (and the bots and /health). */
async function snapshotLoop() {
  for (;;) {
    const t0 = Date.now();
    try {
      latest = await readSnapshot(await keeperConn());
      latestAt = Date.now();
    } catch (e: any) {
      const m = `${e?.message ?? e}`;
      emit("rpc_error", { where: "read", kind: rpcKind(m), message: m.slice(0, 160) });
      if (rpcKind(m) === "auth") await keeperConn(true).catch(() => {});
    }
    await sleep(Math.max(200, SNAPSHOT_MS - (Date.now() - t0)));
  }
}

async function laneLoop(lane: number, drainOnly = false) {
  const market = marketOfLane(lane);
  for (;;) {
    const tickStart = Date.now();
    const snap = latest;
    // decide only on a read taken after this lane's last step landed (no double sends on an old view)
    if (snap && latestAt > (actedAt[lane] ?? 0)) try {
      const now = nowSec();
      const actions = decideMarket(lane, snap.slots, now, mem)
        // retired lanes only finish what's left: never open a round there
        .filter((a) => !drainOnly || (a.kind !== "open" && a.kind !== "no_free_slot"))
        .sort((x, y) => PRIORITY[x.kind] - PRIORITY[y.kind]);
      if (actions.some((a) => a.kind !== "wait" && a.kind !== "no_free_slot")) { actedAt[lane] = Number.MAX_SAFE_INTEGER; busySince[lane] = nowSec(); }
      // pay-outs go 3 per transaction (a full 32-player round: ~10 s instead of ~30 s)
      const paysBySlot = new Map<number, number[]>();
      for (const a of actions) if (a.kind === "pay") paysBySlot.set(a.slotId, [...(paysBySlot.get(a.slotId) ?? []), a.index]);
      for (const a of actions) {
        if (a.kind === "pay") {
          const list = paysBySlot.get(a.slotId);
          if (!list) continue; // this slot's pays were already sent as batches
          paysBySlot.delete(a.slotId);
          const s = snap.slots.find((x) => x.slotId === a.slotId)!;
          for (let i = 0; i < list.length; i += PAY_BATCH) await payBatch(s, list.slice(i, i + PAY_BATCH));
          continue;
        }
        if (a.kind === "wait") {
          const s = snap.slots.find((x) => x.slotId === a.slotId)!;
          emitOnce(`wait:${a.slotId}:${s.roundNumber}:${a.reason}`, "wait", { market, ...tableOf(s), slotId: a.slotId, round: s.roundNumber, reason: a.reason });
          continue;
        }
        if (a.kind === "no_free_slot") {
          emitOnce(`nofree:${lane}:${a.lockTs}`, "anomaly", { code: "no_free_slot", market, lane, table: laneName(lane), detail: `no free slot for the round locking at ${new Date(a.lockTs * 1000).toISOString()}` });
          continue;
        }
        const s = snap.slots.find((x) => x.slotId === a.slotId)!;
        await execute(a, s);
      }
    } catch (e: any) {
      const m = `${e?.message ?? e}`;
      emit("rpc_error", { where: "lane", lane, kind: rpcKind(m), message: m.slice(0, 160) });
    } finally {
      if (actedAt[lane] === Number.MAX_SAFE_INTEGER) actedAt[lane] = Date.now();
      lastTick[lane] = nowSec();
      busySince[lane] = undefined;
    }
    await sleep(Math.max(200, TICK_MS - (Date.now() - tickStart)));
  }
}

let lastBalanceCheck = 0;
let lastHealthEvent = 0;
async function watchLoop() {
  await sleep(30_000); // let the keeper loops take their first steps before judging them
  for (;;) {
    try {
      await syncClock().catch((e) => emit("rpc_error", { where: "clock", kind: rpcKind(`${e?.message ?? e}`), message: `${e?.message ?? e}`.slice(0, 160) }));
      const snap = await readSnapshot(await keeperConn());
      const now = nowSec();
      if (now - lastBalanceCheck >= 600) {
        keeperLamports = await base.getBalance(keeper.publicKey, "confirmed").catch(() => keeperLamports);
        lastBalanceCheck = now;
      }
      const okAt = cg.lastOkAt();
      const cgHealth = { lastOkAgo: okAt === null ? (now - startedAt > 600 ? null : 0) : Math.round((Date.now() - okAt) / 1000), callsToday: cg.callsToday() };
      // an OVER/UNDER lane can't open before its market has a line (history backfill on first start): not "no round"
      const ready = LANES.filter((l) => { const m = CG_MARKETS[marketOfLane(l)]; return m.kind !== "over_under" || history.values(m.key).length > 0; });
      const anomalies = findAnomalies({ now, slots: snap.slots.map((s) => ({ ...s, lamports: s.lamports - slotRent })), cg: cgHealth, keeperLamports, activeLanes: ready });
      anomalies.push(...stalledLanes({ now, lanes: [...LANES], lastTick, busySince, startedAt, marketOf: marketOfLane }));
      const bucket = Math.floor(now / 300);
      for (const an of anomalies) {
        const key = `${an.code}:${an.slotId ?? (an.lane !== undefined ? "l" + an.lane : "m" + an.market)}:${an.round ?? ""}:${an.code === "cg_down" || an.code === "cg_budget" || an.code === "no_round" || an.code === "keeper_loop_stalled" ? bucket : ""}`;
        emitOnce(key, "anomaly", { ...an, ...(an.lane !== undefined ? { table: laneName(an.lane) } : {}) });
      }
      if (Math.abs(clockOffsetSeconds()) > 30) anomalies.push({ code: "clock_off", detail: `this machine's clock is ${clockOffsetSeconds().toFixed(1)}s off the chain's` });
      if (now - lastHealthEvent >= 300) {
        lastHealthEvent = now;
        emit("health", {
          clockOffsetSeconds: Number(clockOffsetSeconds().toFixed(2)),
          lanes: LANES.map((l) => ({
            lane: laneName(l),
            slots: snap.slots.filter((s) => s.lane === l).map((s) => `${s.status}${s.status !== "free" ? `#${s.roundNumber}/${s.playerCount}p` : ""}`),
          })),
          cg: cgHealth,
          keeperLamports,
        });
      }
    } catch (e: any) {
      const m = `${e?.message ?? e}`;
      emit("rpc_error", { where: "watch", kind: rpcKind(m), message: m.slice(0, 160) });
    }
    await sleep(WATCH_MS);
  }
}

// ------------------------------------------------------------------ CoinGecko loops: live view, proof memo, backfill

/** The live view for the app: new pools so far (and the pace), the trending top 3, the two categories. Every 2
 * minutes (CoinGecko budget: ~13K calls/day all in). Display only: rounds settle on their own sealed reads. */
const LIVE_EVERY_MS = 120_000;
const RACE_LIVE_EVERY_S = 300;
/** SKR's price next to the SKR tables (display only): read on the live pass (every ~2 min) while SKR tables run. */
const PRICE_EVERY_S = 60;
const PRICED: PricedToken[] = ACTIVE_SETS.map(setCurrency).filter((c): c is PricedToken => c === "SKR");
const rolling = new RollingBirths(megafilterPages(cg, BIRTHS_QUERY));
const live: { birthsAt: number | null; crown: any; race: any; prices: Partial<Record<PricedToken, TokenPrice>> } = { birthsAt: null, crown: null, race: null, prices: {} };

async function liveLoop() {
  let raceAt = 0, priceAt = 0;
  for (;;) {
    const now = nowSec();
    try { await rolling.poll(now); live.birthsAt = now; } catch (e: any) { emitOnce(`live:births:${Math.floor(now / 600)}`, "cg_error", { where: "live births", message: `${e?.message ?? e}`.slice(0, 160) }); }
    try {
      const c = await readCrown(cg);
      live.crown = { at: now, top: c.top.map((id, i) => ({ id, address: c.addresses[i], name: c.names[i] })) };
    } catch (e: any) { emitOnce(`live:crown:${Math.floor(now / 600)}`, "cg_error", { where: "live crown", message: `${e?.message ?? e}`.slice(0, 160) }); }
    if (now - raceAt >= RACE_LIVE_EVERY_S) {
      try { const r = await readRace(cg); live.race = { at: now, a: r.a, b: r.b }; raceAt = now; }
      catch (e: any) { emitOnce(`live:race:${Math.floor(now / 600)}`, "cg_error", { where: "live race", message: `${e?.message ?? e}`.slice(0, 160) }); }
    }
    if (PRICED.length && now - priceAt >= PRICE_EVERY_S) {
      // a failed read keeps nothing stale for long: a price older than 10 minutes is dropped from /markets
      try { live.prices = { ...live.prices, ...(await readPrices(cg, PRICED, now)) }; priceAt = now; }
      catch (e: any) { emitOnce(`live:prices:${Math.floor(now / 600)}`, "cg_error", { where: "live prices", message: `${e?.message ?? e}`.slice(0, 160) }); }
    }
    await sleep(LIVE_EVERY_MS);
  }
}

function liveView() {
  const now = nowSec();
  const seen = new Set<string>();
  const rounds = (latest?.slots ?? [])
    .filter((s) => (s.market === 0 || s.market === 3) && s.status === "locked")
    .flatMap((s) => {
      const key = `${s.market}:${s.lockTs}`;
      if (seen.has(key)) return [];
      seen.add(key);
      const end = s.lockTs + CG_MARKETS[s.market].run;
      return [{ market: s.market, lockTs: s.lockTs, end, soFar: rolling.count(s.lockTs, Math.min(now, end)) }];
    });
  return {
    at: now, network: NETWORK,
    births: { at: live.birthsAt, last15m: rolling.count(now - 900, now), last1h: rolling.count(now - 3600, now), rounds },
    // Crown's champion for each open round, named when the round opened (his model 8 Dec: shown on the card)
    crown: live.crown && {
      ...live.crown,
      champions: (latest?.slots ?? []).filter((s) => s.market === 2 && s.status === "open").flatMap((s) => {
        const address = reports.champion(s.lockTs);
        return address ? [{ lockTs: s.lockTs, address, name: reports.championName(s.lockTs) ?? "" }] : [];
      }),
    },
    race: live.race,
    // stake-token prices for display (SKR on mainnet), from CoinGecko /simple/price; none older than 10 minutes
    prices: Object.fromEntries(Object.entries(live.prices).filter(([, p]) => p && now - p.at <= 600)),
    proof: { snapshots: "/proof/<market>/<sha256>.json.gz (sha256 of the gunzipped bytes)", memo: "a Solana memo every 10 min: twofaced proof <sha256 of the batch file /proof/batch/...>" },
  };
}

/** Every 10 minutes: seal the list of new snapshot hashes and put that list's hash in one Solana memo. */
const MEMO_EVERY_MS = Number(process.env.PROOF_MEMO_MIN || 10) * 60_000;
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
async function memoLoop() {
  for (;;) {
    await sleep(MEMO_EVERY_MS);
    const f = batch.flush(nowSec());
    if (!f) continue;
    try {
      const memo = new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: keeper.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(f.memo, "utf8") });
      const sig = await send(base, [memo], [keeper], "proof memo", { quiet: true });
      emit("proof_memo", { sha256: f.sha256, entries: f.entries.length, sig });
    } catch (e: any) {
      batch.requeue(f);
      emit("proof_memo_failed", { entries: f.entries.length, message: `${e?.message ?? e}`.slice(0, 160) });
    }
  }
}

/** First start: fill each OVER/UNDER market's history so it has a line (retried until it works). */
async function backfillLoop() {
  for (let i = 0; ; i++) {
    try {
      await reports.backfill(nowSec());
      emit("cg_backfill", { history: Object.fromEntries(CG_MARKETS.filter((m) => m.kind === "over_under").map((m) => [m.key, history.values(m.key).length])), calls: cg.callsToday() });
      return;
    } catch (e: any) {
      emit("cg_error", { where: "backfill", message: `${e?.message ?? e}`.slice(0, 160) });
      await sleep(Math.min(300_000, 30_000 * (i + 1)));
    }
  }
}

/** Public routes: 120 requests a minute per visitor. */
const publicHits = new Map<string, { at: number; n: number }>();
function publicRate(ip: string): boolean {
  const now = Date.now();
  const h = publicHits.get(ip);
  if (!h || now - h.at > 60_000) { publicHits.set(ip, { at: now, n: 1 }); if (publicHits.size > 5_000) publicHits.clear(); return true; }
  return ++h.n <= 120;
}

// ------------------------------------------------------------------ HTTP: /health and /report

function serve() {
  const token = process.env.REPORT_TOKEN;
  const port = Number(process.env.PORT || 8080);
  const host = token ? "0.0.0.0" : "127.0.0.1"; // no token = local only
  http.createServer(guard((req, res) => {
    const url = safeUrl(req.url)!;
    const send_ = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
    };
    if (url.pathname === "/") return send_(200, { ok: true });
    // public, read-only: the sealed CoinGecko snapshots and the live view (anyone can check a round)
    if (url.pathname.startsWith("/proof/") || url.pathname === "/markets") {
      if (!publicRate(String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress ?? "?").split(",")[0].trim())) {
        res.writeHead(429, { "content-type": "application/json", "retry-after": "60" });
        res.end('{"error":"too many requests"}');
        return;
      }
      const cors = { "access-control-allow-origin": "*" };
      if (url.pathname === "/markets") {
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", ...cors });
        res.end(JSON.stringify(liveView()));
        return;
      }
      const file = proofFile(SNAP_DIR, url.pathname);
      if (!file) { res.writeHead(404, { "content-type": "application/json", ...cors }); res.end('{"error":"no such snapshot"}'); return; }
      // the file is gzipped JSON; its sha256 (after gunzip) is the name, and it is on the round and in a memo
      res.writeHead(200, { "content-type": "application/gzip", "content-disposition": `attachment; filename="${path.basename(file)}"`, "cache-control": "public, max-age=31536000, immutable", ...cors });
      res.end(fs.readFileSync(file));
      return;
    }
    if (token && !tokenOk(token, req.headers["x-report-token"]) && !tokenOk(token, url.searchParams.get("token"))) return send_(401, { error: "token" });
    const now = nowSec();
    if (url.pathname === "/health") {
      return send_(200, {
        now: new Date(now * 1000).toISOString(), clockOffsetSeconds: clockOffsetSeconds(), version: VERSION, network: NETWORK, program: PROGRAM_ID.toBase58(), uptimeSeconds: now - startedAt,
        coingecko: { callsToday: cg.callsToday(), lastOkSecondsAgo: cg.lastOkAt() === null ? null : Math.round((Date.now() - cg.lastOkAt()!) / 1000), history: Object.fromEntries(CG_MARKETS.filter((m) => m.kind === "over_under").map((m) => [m.key, history.values(m.key).slice(-6)])), proofQueue: batch.pending().length },
        snapshotAgeMs: latestAt ? Date.now() - latestAt : null,
        lanes: LANES.map((l) => {
          return {
            lane: laneName(l),
            secondsSinceTick: lastTick[l] ? now - lastTick[l] : null,
            slots: latest?.slots.filter((s) => s.lane === l).map((s) => ({ slot: s.slotId, status: s.status, round: s.roundNumber, players: s.playerCount, lock: s.lockTs, close: s.closeTs, currency: currencyOf(s.mint).code })),
            lastAction: lastAction[l] ?? null,
          };
        }),
        keeperLamports,
        recentAnomalies: recentAnomalies.slice(0, 10),
        lastHour: summarize(readEvents(now - 3600), now - 3600, now + 1).verdict,
      });
    }
    if (url.pathname === "/report") {
      const hours = Math.min(48, Math.max(0.1, Number(url.searchParams.get("hours") || 4)));
      const since = now - Math.round(hours * 3600);
      return send_(200, summarize(readEvents(since), since, now + 1));
    }
    if (url.pathname === "/events") {
      const minutes = Math.min(720, Math.max(1, Number(url.searchParams.get("minutes") || 30)));
      const type = url.searchParams.get("type");
      return send_(200, readEvents(now - minutes * 60).filter((e) => !type || e.type === type));
    }
    send_(404, { error: "not found" });
  })).listen(port, host, () => emit("http", { port, host, tokenRequired: !!token }));
}

// ------------------------------------------------------------------ start

function trafficWallets(): Keypair[] {
  const raw = process.env.TRAFFIC_KEYS;
  const cap = process.env.TRAFFIC_COUNT ? Number(process.env.TRAFFIC_COUNT) : Infinity;
  if (raw) return (JSON.parse(raw) as number[][]).slice(0, cap).map((k) => Keypair.fromSecretKey(Uint8Array.from(k)));
  // local: every tN.json in the traffic folder, capped by TRAFFIC_COUNT
  const dir = path.join(SECRETS, "traffic");
  const files = fs.readdirSync(dir).filter((f) => /^t\d+\.json$/.test(f)).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1)));
  const count = Number(process.env.TRAFFIC_COUNT || files.length);
  return files.slice(0, count).map((f) => loadKey(path.join(dir, f)));
}

async function main() {
  const prev = lastEvent();
  emit("start", {
    version: VERSION, network: NETWORK, markets: CG_MARKETS.map((m) => m.key), program: PROGRAM_ID.toBase58(), keeper: keeper.publicKey.toBase58(), dataDir: DATA_DIR,
    previousEvent: prev?.type ?? null, gapSeconds: prev ? nowSec() - prev.ts : 0,
  });
  process.on("SIGTERM", () => { emit("stop", { signal: "SIGTERM" }); process.exit(0); });
  process.on("SIGINT", () => { emit("stop", { signal: "SIGINT" }); process.exit(0); });
  process.on("unhandledRejection", (e: any) => void die(`${e?.message ?? e}`));
  process.on("uncaughtException", (e: any) => void die(`${e?.message ?? e}`));

  for (let i = 0; ; i++) {
    try {
      const cfg = await readConfig(base);
      if (!cfg) throw new Error("config not found on chain");
      if (!cfg.keeper.equals(keeper.publicKey)) throw new Error("this key is not the config's keeper");
      treasury = cfg.treasury;
      const slotInfo = await base.getAccountInfo(slotPda(0), "confirmed");
      slotRent = await base.getMinimumBalanceForRentExemption(slotInfo?.data.length ?? 1425);
      break;
    } catch (e: any) {
      const m = `${e?.message ?? e}`;
      if (/not the config|not found/.test(m)) await die(m);
      emit("rpc_error", { where: "startup", kind: rpcKind(m), message: m.slice(0, 160) });
      await sleep(Math.min(30_000, 2000 * (i + 1)));
    }
  }
  // run on the chain's clock from the first step: 3 samples before any decision
  for (let i = 0; i < 3; i++) await syncClock().catch(() => {});
  emit("clock", { offsetSeconds: Number(clockOffsetSeconds().toFixed(2)), previous: null });
  serve();
  if (notifier) watchSite(process.env.WEB_HEALTH_URL || "https://app.twofaced.fun/healthz", (r) => emit("site", { name: "web app", ...r }));
  void snapshotLoop();
  for (const l of LANES) void laneLoop(l);
  for (const l of DRAIN_LANES) void laneLoop(l, true);
  void watchLoop();
  void backfillLoop();
  void liveLoop();
  void memoLoop();
  if (process.env.TRAFFIC === "on") startTraffic(trafficWallets(), () => latest);
}

void main();
