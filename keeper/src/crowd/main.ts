// The crowd (PLAN 15, his yes 7 Dec evening; ten since 7 Dec night): players we run on mainnet so the tables are never empty. Its own
// Railway service ("crowd"), its own keys; the keeper never imports this and holds none of its keys, so a crowd crash
// or pause never touches a round. On the site they look like any other player (no tag, his call).
// Rules: rules.ts (joining, stakes, his calling rule, loss cap, rebalance) + reads.ts (who and when to call out).
// Bet sides and sizes are never logged.
//
// Currencies: every set the network runs that the crowd plays (mainnet: SOL tables, and SKR tables since 10 Dec). A
// member plays a currency once its game account for that token is on the rollup (SKR: crowd/skr-setup.ts, which he
// runs). Loss cap, rebalance and bank refill run per currency, each with its own numbers.
//
// Env: NETWORK, CROWD (off = do nothing), CROWD_KEYS (JSON array of byte arrays; else the local files bot1..10.json),
//      BASE_RPC_URL, PORT, CROWD_BANK_KEY (JSON byte array; else the local file bots/bank.json; no bank = no refills).
//      Per currency (SOL names unchanged; SKR adds _SKR), in base units:
//      CROWD_FUNDING (default 100,000,000), CROWD_START (each member's game money right after set-up; 117,789,320,
//      measured on mainnet 7 Dec), CROWD_REFILL_LEVEL (bank refills top members up to this; 100,000,000, his ask 9 Dec);
//      CROWD_START_SKR (default 175,000,000 = ~175 SKR, the 10 Dec split), CROWD_FUNDING_SKR (default = the start),
//      CROWD_REFILL_LEVEL_SKR (default 150,000,000).
import http from "node:http";
import { Keypair, PublicKey } from "@solana/web3.js";
import { createTransferInstruction } from "@solana/spl-token";
import { DELEGATION_PROGRAM_ID, deriveEphemeralAta, permissionPdaFromAccount } from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  NATIVE_MINT, NETWORK, SIDE_DOWN, SIDE_UP, TxError, ata, base, betPda, coder, configPda, er, ix, loadKey, ownerOf,
  poolPda, profilePda, send, slotPda, u64, u8, bool,
} from "../chain.js";
import { readSnapshot, type FullSlot, type Snapshot } from "../keeper/onchain.js";
import { clockFor } from "../keeper/decide.js";
import { currencyOf, marketOfSlot, mintOfSet, setCurrency, setsFor } from "../keeper/lanes.js";
import { READS, calloutTimes, pickTarget } from "../keeper/reads.js";
import { CROWD, crowdRealSide, liarChance, pickStake, rebalancePlan, refillPlan, roundJoiners, stopped, type CrowdCurrency, type Holding } from "./rules.js";
import fs from "node:fs";

const PLAYS: CrowdCurrency[] = setsFor(NETWORK).map(setCurrency).filter((c): c is CrowdCurrency => c === "SOL" || c === "SKR");
const MINT = Object.fromEntries(setsFor(NETWORK).filter((set) => PLAYS.includes(setCurrency(set) as CrowdCurrency))
  .map((set) => [setCurrency(set), new PublicKey(mintOfSet(NETWORK, set))])) as Record<CrowdCurrency, PublicKey>;
const env = (name: string, fallback: bigint) => (process.env[name] ? BigInt(process.env[name]!) : fallback);
const START: Record<CrowdCurrency, bigint> = { SOL: env("CROWD_START", 117_789_320n), SKR: env("CROWD_START_SKR", 175_000_000n) };
const FUNDING: Record<CrowdCurrency, bigint> = { SOL: env("CROWD_FUNDING", 100_000_000n), SKR: env("CROWD_FUNDING_SKR", START.SKR) };
const REFILL_LEVEL: Record<CrowdCurrency, bigint> = { SOL: env("CROWD_REFILL_LEVEL", 100_000_000n), SKR: env("CROWD_REFILL_LEVEL_SKR", 150_000_000n) };
const MONEY_EVERY_MS = 60 * 60_000;
const log = (type: string, data: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), type, ...data }));
const short = (w: Keypair) => w.publicKey.toBase58().slice(0, 6);
const rand = (a: number, b: number) => a + Math.random() * (b - a);

function loadMembers(): Keypair[] {
  const raw = process.env.CROWD_KEYS;
  if (raw) return (JSON.parse(raw) as number[][]).map((k) => Keypair.fromSecretKey(Uint8Array.from(k)));
  return Array.from({ length: 10 }, (_, i) => i + 1).map((i) => loadKey(`C:/Users/user/secrets/twofaced/${NETWORK}/bots/bot${i}.json`));
}

/** The crowd bank (his ask 9 Dec): the program's fee address; never plays. Null = no refills. */
function loadBank(): Keypair | null {
  const raw = process.env.CROWD_BANK_KEY;
  if (raw) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
  const file = `C:/Users/user/secrets/twofaced/${NETWORK}/bots/bank.json`;
  return fs.existsSync(file) ? loadKey(file) : null;
}

interface Member {
  w: Keypair;
  /** per currency: its game account for that token is on the rollup */
  ready: Record<CrowdCurrency, boolean>;
  /** per currency: down 70% of that currency's funding */
  stopped: Record<CrowdCurrency, boolean>;
  /** "slotId:round" -> stake, for bets that haven't paid out (every currency; maxRiding counts them all) */
  riding: Map<string, bigint>;
}

async function isReady(w: Keypair, code: CrowdCurrency): Promise<boolean> {
  const [eata] = deriveEphemeralAta(w.publicKey, MINT[code]);
  const [g, p] = await Promise.all([ownerOf(base, eata), ownerOf(base, profilePda(w.publicKey))]);
  return !!g?.equals(DELEGATION_PROGRAM_ID) && !!p?.equals(DELEGATION_PROGRAM_ID);
}

async function gameBalance(w: Keypair, code: CrowdCurrency): Promise<bigint> {
  const info = await (await er(w)).getAccountInfo(ata(w.publicKey, MINT[code]), "confirmed");
  return info && info.data.length >= 72 ? info.data.readBigUInt64LE(64) : 0n;
}

/** Money in the member's own wallet: SOL itself, or its token account for anything else (none = 0). */
async function walletBalance(w: Keypair, code: CrowdCurrency): Promise<bigint> {
  if (code === "SOL") return BigInt(await base.getBalance(w.publicKey, "confirmed"));
  const info = await base.getAccountInfo(ata(w.publicKey, MINT[code]), "confirmed");
  return info && info.data.length >= 72 ? info.data.readBigUInt64LE(64) : 0n;
}

/** The target's public record (bluffs, honest calls), or null if they have none yet. */
async function recordOf(reader: Keypair, player: PublicKey): Promise<{ bluffs: number; trueCalls: number } | null> {
  try {
    const info = await (await er(reader)).getAccountInfo(profilePda(player), "confirmed");
    if (!info || !info.data.length) return null;
    const p = coder.decode("Profile", info.data);
    return { bluffs: Number(p.bluffs), trueCalls: Number(p.true_calls) };
  } catch {
    return null;
  }
}

async function main() {
  if ((process.env.CROWD ?? "on") === "off") {
    log("crowd_off");
    http.createServer((_, r) => r.end('{"ok":true,"crowd":"off"}')).listen(Number(process.env.PORT || 8080), "0.0.0.0");
    return;
  }
  const members: Member[] = loadMembers().map((w) => ({ w, ready: { SOL: false, SKR: false }, stopped: { SOL: false, SKR: false }, riding: new Map() }));
  for (const m of members) for (const code of PLAYS) m.ready[code] = await isReady(m.w, code).catch(() => false);
  const perCode = (f: (c: CrowdCurrency) => unknown) => Object.fromEntries(PLAYS.map((c) => [c, f(c)]));
  log("crowd_start", { network: NETWORK, plays: PLAYS, members: members.map((m) => ({ id: short(m.w), ready: perCode((c) => m.ready[c]) })), funding: perCode((c) => FUNDING[c].toString()) });
  const reader = members[0].w;
  const bank = loadBank();
  log("crowd_bank", { bank: bank ? short(bank) : "none", start: perCode((c) => START[c].toString()), refillLevel: perCode((c) => REFILL_LEVEL[c].toString()) });

  let snap: Snapshot | null = null;
  const latest = () => snap;
  const slotOf = (slotId: number) => snap?.slots.find((s) => s.slotId === slotId);

  const fire = async (what: string, m: Member, slotId: number, round: number, build: () => Promise<any[] | null>) => {
    try {
      const ixs = await build();
      if (!ixs) return false;
      await send(await er(m.w), ixs, [m.w], `crowd ${what}`, { quiet: true });
      log("crowd", { action: what, ok: true, slotId, round, member: short(m.w) });
      return true;
    } catch (e: any) {
      const msg = e instanceof TxError ? `${e.message} ${e.logs.filter((l) => /Error/.test(l)).join(" ")}` : `${e?.message ?? e}`;
      const full = /RoundFull|6010/.test(msg);
      log("crowd", { action: what, ok: full, expected: full ? "round_full" : undefined, slotId, round, member: short(m.w), error: msg.slice(0, 200) });
      return false;
    }
  };

  const planned = new Set<string>();
  const plan = (s: FullSlot, code: CrowdCurrency) => {
    const now = Math.floor(Date.now() / 1000);
    const margin = Math.max(10, Math.min(60, Math.round(clockFor(marketOfSlot(s.slotId)).betting * 0.15)));
    const lastBet = s.lockTs - margin;
    if (lastBet - now < 5) return;
    const round = s.roundNumber;
    const key = `${s.slotId}:${round}`;
    // fix 2 (his yes 8 Dec): every member with room flips the coin, topped up to at least 2 per round
    const withRoom = members.filter((m) => m.ready[code] && !m.stopped[code] && m.riding.size < CROWD.maxRiding);
    // fix 1 (his yes 8 Dec): real sides decided here in bet order, so the crowd's money is never all on one side
    const crowd = { up: 0n, down: 0n };
    const plans = roundJoiners(withRoom, Math.random)
      .map((m) => ({ m, betAt: rand(now + 2, lastBet), stake: pickStake(code, Math.random()) }))
      .sort((a, b) => a.betAt - b.betAt)
      .map((p) => {
        const real = crowdRealSide(crowd, Math.random) === 1 ? SIDE_UP : SIDE_DOWN;
        if (real === SIDE_UP) crowd.up += p.stake; else crowd.down += p.stake;
        return { ...p, real };
      });
    for (const { m, betAt, stake, real } of plans) {
      m.riding.set(key, stake); // counted from the moment it's planned, so the riding limit holds
      setTimeout(async () => {
        const call = Math.random() < CROWD.bluffChance ? (real === SIDE_UP ? SIDE_DOWN : SIDE_UP) : real;
        const ok = await fire("bet", m, s.slotId, round, async () => {
          const cur = slotOf(s.slotId);
          if (!cur || cur.roundNumber !== round || cur.status !== "open") return null;
          if (cur.players.some((p) => p.equals(m.w.publicKey))) return null; // already in (restart)
          return [
            ix("place_bet", Buffer.concat([u8(call), u8(real), u64(stake)]), {
              player: m.w.publicKey, config: configPda, slot: slotPda(s.slotId), pool: poolPda(s.slotId), bet: betPda(s.slotId, m.w.publicKey),
              player_tokens: ata(m.w.publicKey, s.mint), slot_tokens: ata(slotPda(s.slotId), s.mint),
            }),
            ix("protect_bet", Buffer.alloc(0), { player: m.w.publicKey, slot: slotPda(s.slotId), bet: betPda(s.slotId, m.w.publicKey), bet_permission: permissionPdaFromAccount(betPda(s.slotId, m.w.publicKey)) }),
          ];
        });
        if (!ok) { m.riding.delete(key); return; }
        if (Math.random() >= READS.chance) return;
        const count = 1 + Math.floor(Math.random() * 3);
        const placedAt = Math.floor(Date.now() / 1000);
        const picked = new Set<number>();
        for (const at of calloutTimes(count, placedAt, s.lockTs, Math.random)) {
          setTimeout(() => void fire("challenge", m, s.slotId, round, async () => {
            const cur = slotOf(s.slotId);
            if (!cur || cur.status !== "open" || cur.roundNumber !== round) return null;
            const me = cur.players.findIndex((p) => p.equals(m.w.publicKey));
            if (me < 0) return null;
            const roster = (cur.raw.roster as any[]).slice(0, cur.players.length);
            const mine = roster[me];
            const already = new Set<number>((mine.challenges as any[]).slice(0, mine.challenge_count).map((c: any) => c.target));
            if (mine.challenge_count >= 3 || picked.size >= 3) return null;
            const incoming = roster.map(() => 0);
            for (const e of roster) for (const c of (e.challenges as any[]).slice(0, e.challenge_count)) if (incoming[c.target] !== undefined) incoming[c.target]++;
            const target = pickTarget(incoming.map((n) => ({ incoming: n })), me, new Set([...already, ...picked]), Math.random());
            if (target === null) return null;
            picked.add(target);
            const saysLie = Math.random() < liarChance(await recordOf(m.w, cur.players[target]));
            return [ix("challenge", Buffer.concat([u8(target), bool(saysLie)]), { player: m.w.publicKey, slot: slotPda(s.slotId) })];
          }), Math.max(0, at * 1000 - Date.now()));
        }
      }, (betAt - now) * 1000);
    }
  };

  /** A bet stops riding once its table has moved on to another round or paid it. */
  const sweepRiding = () => {
    for (const m of members) {
      for (const key of m.riding.keys()) {
        const [slotId, round] = key.split(":").map(Number);
        const s = slotOf(slotId);
        if (!s) continue;
        const me = s.players.findIndex((p) => p.equals(m.w.publicKey));
        const paid = me >= 0 && s.paid[me];
        if (s.roundNumber !== round || s.status === "free" || paid) m.riding.delete(key);
      }
    }
  };

  setInterval(async () => {
    try {
      snap = await readSnapshot(await er(reader));
    } catch (e: any) {
      log("crowd_error", { where: "snapshot", message: `${e?.message ?? e}`.slice(0, 160) });
      return;
    }
    sweepRiding();
    for (const s of snap.slots) {
      const code = currencyOf(s.mint).code as CrowdCurrency;
      if (s.status !== "open" || !PLAYS.includes(code)) continue;
      const key = `${s.slotId}:${s.roundNumber}`;
      if (planned.has(key)) continue;
      planned.add(key);
      plan(s, code);
    }
    if (planned.size > 5000) planned.clear();
  }, 3000);

  /** Stakes the member has in bets that have landed and not paid out, read from its own bet accounts on the rollup
   * (9 Dec fix: the in-memory list counts a bet from the moment it's planned, while the stake is still game money, and
   * it starts empty after a restart; the hourly money check needs the exact figure). */
  const ridingOnChain = async (m: Member, code: CrowdCurrency): Promise<bigint> => {
    const mine = (snap?.slots ?? []).filter((s) => {
      const i = s.players.findIndex((p) => p.equals(m.w.publicKey));
      return i >= 0 && !s.paid[i] && s.mint.equals(MINT[code]);
    });
    if (!mine.length) return 0n;
    const infos = await (await er(m.w)).getMultipleAccountsInfo(mine.map((s) => betPda(s.slotId, m.w.publicKey)), "confirmed");
    let sum = 0n;
    infos.forEach((info, i) => {
      if (!info?.data.length) return;
      const b = coder.decode("Bet", info.data);
      if (Number(b.round_number) === mine[i].roundNumber) sum += BigInt(b.amount.toString());
    });
    return sum;
  };

  // ---- money, per currency: the rebalance, the bank refill and the loss cap, hourly (first check a minute after start)
  const moneyIn = async (code: CrowdCurrency) => {
    const mint = MINT[code];
    const holdings: Holding[] = [];
    for (const m of members) {
      if (!m.ready[code]) { m.ready[code] = await isReady(m.w, code).catch(() => false); if (!m.ready[code]) continue; }
      try {
        const [wallet, game] = await Promise.all([walletBalance(m.w, code), gameBalance(m.w, code)]);
        const riding = await ridingOnChain(m, code);
        holdings.push({ id: m.w.publicKey.toBase58(), wallet, game, riding });
      } catch (e: any) {
        log("crowd_error", { where: "balance", currency: code, member: short(m.w), message: `${e?.message ?? e}`.slice(0, 160) });
      }
    }
    // 1) winners share with members below the start (his ask 9 Dec: measured against the start)
    const moves = rebalancePlan(code, START[code], holdings);
    for (const mv of moves) {
      const from = members.find((m) => m.w.publicKey.toBase58() === mv.from)!;
      const to = new PublicKey(mv.to);
      try {
        await send(await er(from.w), [createTransferInstruction(ata(from.w.publicKey, mint), ata(to, mint), from.w.publicKey, mv.amount)], [from.w], "crowd top-up", { quiet: true });
        holdings.find((x) => x.id === mv.from)!.game -= mv.amount;
        holdings.find((x) => x.id === mv.to)!.game += mv.amount;
        log("crowd_topup", { ok: true, currency: code, from: mv.from.slice(0, 6), to: mv.to.slice(0, 6), amount: mv.amount.toString() });
      } catch (e: any) {
        log("crowd_topup", { ok: false, currency: code, from: mv.from.slice(0, 6), to: mv.to.slice(0, 6), error: `${e?.message ?? e}`.slice(0, 160) });
      }
    }
    // 2) the bank tops members below the refill level up to it (split equally if it's short); free transfers on the rollup
    let bankGame: bigint | null = null, refills = 0;
    if (bank) {
      try {
        bankGame = await gameBalance(bank, code);
        for (const r of refillPlan({ code, bank: bankGame, level: REFILL_LEVEL[code], start: START[code], members: holdings })) {
          try {
            await send(await er(bank), [createTransferInstruction(ata(bank.publicKey, mint), ata(new PublicKey(r.to), mint), bank.publicKey, r.amount)], [bank], "crowd refill", { quiet: true });
            holdings.find((x) => x.id === r.to)!.game += r.amount;
            bankGame -= r.amount;
            refills++;
            log("crowd_refill", { ok: true, currency: code, to: r.to.slice(0, 6), amount: r.amount.toString() });
          } catch (e: any) {
            log("crowd_refill", { ok: false, currency: code, to: r.to.slice(0, 6), error: `${e?.message ?? e}`.slice(0, 160) });
          }
        }
      } catch (e: any) {
        log("crowd_error", { where: "bank", currency: code, message: `${e?.message ?? e}`.slice(0, 160) });
      }
    }
    for (const x of holdings) {
      const m = members.find((mm) => mm.w.publicKey.toBase58() === x.id)!;
      const was = m.stopped[code];
      m.stopped[code] = stopped(FUNDING[code], x);
      if (m.stopped[code] !== was) log(m.stopped[code] ? "crowd_member_stopped" : "crowd_member_back", { currency: code, member: short(m.w) });
    }
    const sum = holdings.reduce((a, x) => a + x.wallet + x.game + x.riding, 0n);
    log("crowd_money", { currency: code, members: holdings.length, total: sum.toString(), stopped: members.filter((m) => m.stopped[code]).length, topups: moves.length, refills, bank: bankGame?.toString() ?? "none" });
  };
  const money = async () => { for (const code of PLAYS) await moneyIn(code); };
  setTimeout(() => void money(), 60_000);
  setInterval(() => void money(), MONEY_EVERY_MS);

  http.createServer((_, r) => {
    r.setHeader("content-type", "application/json");
    r.end(JSON.stringify({
      ok: true, members: members.length, plays: PLAYS,
      ready: perCode((c) => members.filter((m) => m.ready[c]).length),
      stopped: perCode((c) => members.filter((m) => m.stopped[c]).length),
    }));
  }).listen(Number(process.env.PORT || 8080), "0.0.0.0");
}

main().catch((e) => { log("crowd_crash", { message: `${e?.stack ?? e}`.slice(0, 300) }); process.exit(1); });
