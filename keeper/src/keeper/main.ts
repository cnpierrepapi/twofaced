// TWO FACED keeper + watcher.
//   - one chain read per second (all 24 tables + 3 feeds), shared by six lane loops (market x table set, lanes.ts)
//   - one keeper loop per lane (every ~2 s): decide (decide.ts) on a fresh read, send, log every step
//   - one watcher loop (every 60 s): reads the chain on its own and logs anomalies (watch.ts)
//   - HTTP: GET /health (live) and GET /report?hours=N (summary of the event log), behind REPORT_TOKEN
//   - optional test traffic on devnet (TRAFFIC=on)
//
//   - Telegram alerts on real trouble (alerts.ts), and a watch on the web app's health
//
// Env: TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID (alerts; off without both), WEB_HEALTH_URL, NETWORK (devnet|mainnet), KEEPER_KEY (JSON byte array; else the local secrets file), DATA_DIR, PORT,
// REPORT_TOKEN, TRAFFIC=on + TRAFFIC_KEYS (JSON array of byte arrays; else local files). Each table's stake token
// (wrapped SOL or USDC) is read from the table itself.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { permissionPdaFromAccount } from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  LANES, MARKETS, NETWORK, PROGRAM_ID, TxError, ata, base, betPda, computeLimit, configPda, currencyOf, er, i64, ix,
  keyFromEnvOr, laneName, loadKey, poolPda, poolPermission, profilePda, readConfig, send, sleep, slotPda, u8, units,
} from "../chain.js";
import { DRAIN_LANES, marketOfLane } from "./lanes.js";
import { Action, Memory, PriceView, classifyError, decideMarket, noteDone, timingFor } from "./decide.js";
import { DATA_DIR, addClockSample, clockOffsetSeconds, emit, lastEvent, nowSec, onEmit, readEvents, rpcKind } from "./events.js";
import { alertFor, notifierFromEnv, watchSite } from "./alerts.js";
import { FullSlot, Snapshot, readReveal, readSnapshot, slotView } from "./onchain.js";
import { findAnomalies, moneyOk, seatDetail, summarize, voidReason } from "./watch.js";
import { startTraffic } from "./traffic.js";
import { guard, safeUrl } from "./httpsafe.js";
import { tokenOk } from "./token.js";

const VERSION = "keeper-3";
const TICK_MS = 2000;
const SNAPSHOT_MS = 1000;
const WATCH_MS = 60_000;
const KEEPER_CU = 400_000; // rollup transactions are free; settle of a full round needs ~185k
const MAX_ATTEMPTS = 8;

/** ROUND_MODE=fast is a devnet-only test mode (3 min betting, 5 min run); timingFor refuses it on mainnet. */
const TIMING = timingFor(process.env.ROUND_MODE, NETWORK);
const SECRETS = `C:/Users/user/secrets/twofaced/${NETWORK}`;
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const keeper = keyFromEnvOr("KEEPER_KEY", path.join(SECRETS, "keeper.json"));
void HERE;
/** What alerts and the log call a table: "SOL/USDC slot 2" style names come from the lane. */
const tableOf = (s: { lane: number; mint: PublicKey }) => ({ lane: s.lane, table: laneName(s.lane), currency: currencyOf(s.mint).code });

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

function buildIx(a: Action, s: FullSlot) {
  const slot = slotPda(s.slotId);
  const pool = poolPda(s.slotId);
  const base_ = { keeper: keeper.publicKey, config: configPda, slot, pool };
  const feed = MARKETS[s.market].feed;
  switch (a.kind) {
    case "open": return ix("open_round", Buffer.concat([i64(BigInt(a.lockTs)), i64(BigInt(a.closeTs))]), { ...base_, pool_permission: poolPermission(s.slotId) });
    case "publish": return ix("publish_split", Buffer.alloc(0), base_);
    case "lock": return ix("lock_round", Buffer.alloc(0), { ...base_, price_feed: feed });
    case "settle": return ix("settle_round", Buffer.alloc(0), { ...base_, price_feed: feed, pool_permission: poolPermission(s.slotId) });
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

function lateBy(a: Action, s: FullSlot, at: number): number | undefined {
  if (a.kind === "lock") return at - s.lockTs;
  if (a.kind === "settle") return s.status === "open" ? at - s.lockTs : at - s.closeTs;
  if (a.kind === "open") return at - (a.lockTs - TIMING.betting);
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
    try {
      const c = await keeperConn();
      sig = await send(c, [computeLimit(KEEPER_CU), buildIx(a, s)], [keeper], label, {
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
      if (a.kind === "lock" && nowSec() > s.lockTs + 60) { outcome = "gave_up"; break; }
      if (a.kind === "settle" && s.status === "locked" && nowSec() > s.closeTs + 60) { outcome = "gave_up"; break; }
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
    const ixs = indices.map((index) => buildIx({ kind: "pay", slotId: s.slotId, index }, s));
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
          lockPrice: r.reveal.lockPrice, closePrice: r.reveal.closePrice,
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
      const actions = decideMarket(lane, snap.slots, now, snap.prices[market], mem, TIMING)
        // retired lanes only finish what's left: never open a round there
        .filter((a) => !drainOnly || (a.kind !== "open" && a.kind !== "no_free_slot"))
        .sort((x, y) => PRIORITY[x.kind] - PRIORITY[y.kind]);
      if (actions.some((a) => a.kind !== "wait" && a.kind !== "no_free_slot")) actedAt[lane] = Number.MAX_SAFE_INTEGER;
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
          emitOnce(`wait:${a.slotId}:${s.roundNumber}:${a.reason}`, "wait", { market, ...tableOf(s), slotId: a.slotId, round: s.roundNumber, reason: a.reason, priceAge: snap.prices[market] ? now - snap.prices[market]!.publishTs : null });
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
      const feedAge: Record<number, number | null> = {};
      for (const m of MARKETS) feedAge[m.id] = snap.prices[m.id] ? now - snap.prices[m.id]!.publishTs : null;
      const anomalies = findAnomalies({ now, slots: snap.slots.map((s) => ({ ...s, lamports: s.lamports - slotRent })), feedAge, keeperLamports, timing: TIMING, activeLanes: LANES });
      for (const l of LANES) {
        if (now - (lastTick[l] ?? startedAt) > 30) anomalies.push({ code: "keeper_loop_stalled", market: marketOfLane(l), lane: l, detail: `no keeper tick for ${now - (lastTick[l] ?? startedAt)}s` });
      }
      const bucket = Math.floor(now / 300);
      for (const an of anomalies) {
        const key = `${an.code}:${an.slotId ?? (an.lane !== undefined ? "l" + an.lane : "m" + an.market)}:${an.round ?? ""}:${an.code === "stale_feed" || an.code === "no_round" || an.code === "keeper_loop_stalled" ? bucket : ""}`;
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
            feedAge: feedAge[marketOfLane(l)],
          })),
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
    if (token && !tokenOk(token, req.headers["x-report-token"]) && !tokenOk(token, url.searchParams.get("token"))) return send_(401, { error: "token" });
    const now = nowSec();
    if (url.pathname === "/health") {
      return send_(200, {
        now: new Date(now * 1000).toISOString(), clockOffsetSeconds: clockOffsetSeconds(), version: VERSION, network: NETWORK, roundMode: TIMING.name, program: PROGRAM_ID.toBase58(), uptimeSeconds: now - startedAt,
        snapshotAgeMs: latestAt ? Date.now() - latestAt : null,
        lanes: LANES.map((l) => {
          const m = marketOfLane(l);
          return {
            lane: laneName(l),
            secondsSinceTick: lastTick[l] ? now - lastTick[l] : null,
            price: latest?.prices[m] ? { raw: latest.prices[m]!.price.toString(), ageSeconds: now - latest.prices[m]!.publishTs } : null,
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
    version: VERSION, network: NETWORK, roundMode: TIMING.name, program: PROGRAM_ID.toBase58(), keeper: keeper.publicKey.toBase58(), dataDir: DATA_DIR,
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
  if (process.env.TRAFFIC === "on") startTraffic(trafficWallets(), TIMING, () => latest);
}

void main();
