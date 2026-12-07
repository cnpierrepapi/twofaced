// Test traffic v3 (DEVNET ONLY, TRAFFIC=on): N test wallets (33) bet and call each other out in most rounds of all
// 24 tables: the USDC tables (test-USDC) and the SOL tables (wrapped devnet SOL), so pay-outs, call-outs and
// reveals run every round in both currencies.
// - Refill chain per currency (every 2 min): each wallet reads its OWN rollup balance (nobody else can) and the
//   richest wallet tops up anyone low with a plain token transfer on the rollup (free). Only the 3% fee leaves.
// - Exit cycle (his ask 5 Dec, every TRAFFIC_EXIT_EVERY_MIN, default 60): one wallet takes a slice of its game balance
//   out to its own wallet (a normal, fully visible Solana transaction), waits a minute or two, and puts it back. Both
//   ride MagicBlock's shuttle (6 Dec, shuttle.ts): the game account never leaves the rollup, so the bot keeps
//   betting meanwhile and open bets keep riding, exactly like a player in the app. 0.003 SOL fee each way.
// Not a product feature: refuses to start on mainnet. Bet sides and sizes are never logged.
import { READS, calloutTimes, lieChance, pickTarget } from "./reads.js";
import { Keypair, PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, createTransferInstruction } from "@solana/spl-token";
import { DELEGATION_PROGRAM_ID, deriveEphemeralAta, permissionPdaFromAccount } from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  NETWORK, SIDE_DOWN, SIDE_UP, TEE_VALIDATOR, TxError, ata, base, betPda, bool, configPda, er, ix, ownerOf, poolPda, send,
  sleep, slotPda, u64, u8,
} from "../chain.js";
import { SHUTTLE_FEE_LAMPORTS, newShuttleId, recoverIxs, shuttleInIxs, shuttleOutIxs, waitShuttle } from "./shuttle.js";
import { emit, nowSec } from "./events.js";
import { ACTIVE_SETS, currencyOf, pickStake, refillRule, setOf, type CurrencyCode } from "./lanes.js";
import type { Snapshot } from "./onchain.js";
import { clockFor } from "./decide.js";
import { marketOfSlot } from "./lanes.js";

const JOIN_CHANCE = Number(process.env.TRAFFIC_JOIN || 0.8); // per wallet per round
const BLUFF_CHANCE = 0.4;
// how bots read the table: reads.ts (shared with the mainnet bot service)
const REFILL_EVERY_MS = 120_000;
const EXIT_EVERY_MS = Number(process.env.TRAFFIC_EXIT_EVERY_MIN || 60) * 60_000;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
const short = (w: Keypair) => w.publicKey.toBase58().slice(0, 6);

export function startTraffic(wallets: Keypair[], latest: () => Snapshot | null) {
  if (NETWORK !== "devnet") throw new Error("test traffic is devnet only");
  if (wallets.length < 2) throw new Error("test traffic needs at least 2 wallets");
  const planned = new Set<string>();
  const pickedTargets = new Map<string, Set<number>>();
  setInterval(() => { if (pickedTargets.size > 5000) pickedTargets.clear(); }, 600_000);
  emit("traffic_start", { wallets: wallets.length, join: JOIN_CHANCE, exitEveryMin: EXIT_EVERY_MS / 60_000 });

  const fire = async (what: string, w: Keypair, slotId: number, round: number, build: () => Promise<any[] | null>) => {
    let ixs: any[] | null = null;
    try {
      ixs = await build();
      if (!ixs) return;
      await send(await er(w), ixs, [w], `traffic ${what}`, { quiet: true });
      emit("traffic", { action: what, ok: true, slotId, round, wallet: short(w) });
    } catch (e: any) {
      const msg = e instanceof TxError ? `${e.message} ${e.logs.filter((l) => /Error/.test(l)).join(" ")}` : `${e?.message ?? e}`;
      // a full round turning away player 33 is the cap working, not a failure
      const expected = /RoundFull|6010/.test(msg);
      emit("traffic", { action: what, ok: expected, expected: expected ? "round_full" : undefined, slotId, round, wallet: short(w), error: msg.slice(0, 200) });
    }
  };

  const plan = (slotId: number, round: number, lockTs: number, mint: PublicKey) => {
    const now = nowSec();
    // each market has its own betting window (Crown 5 min ... Births 1h 60 min): bets land before its last 15%
    const margin = Math.max(10, Math.min(60, Math.round(clockFor(marketOfSlot(slotId)).betting * 0.15)));
    const lastBet = lockTs - margin;
    if (lastBet - now < 5) return;
    const code = currencyOf(mint).code;
    let n = 0;
    for (const w of wallets) {
      if (Math.random() > JOIN_CHANCE) continue;
      n++;
      const betAt = rand(now + 2, lastBet);
      setTimeout(() => {
        const real = Math.random() < 0.5 ? SIDE_UP : SIDE_DOWN;
        const call = Math.random() < BLUFF_CHANCE ? (real === SIDE_UP ? SIDE_DOWN : SIDE_UP) : real;
        const amount = pickStake(code, Math.random(), Math.random());
        const slot = slotPda(slotId);
        const bet = betPda(slotId, w.publicKey);
        void fire("bet", w, slotId, round, async () => {
          const s = latest()?.slots.find((x) => x.slotId === slotId);
          if (s && s.roundNumber === round && s.players.some((p) => p.equals(w.publicKey))) return null; // already in (restart)
          return [
            ix("place_bet", Buffer.concat([u8(call), u8(real), u64(amount)]), {
              player: w.publicKey, config: configPda, slot, pool: poolPda(slotId), bet,
              player_tokens: ata(w.publicKey, mint), slot_tokens: ata(slot, mint),
            }),
            ix("protect_bet", Buffer.alloc(0), { player: w.publicKey, slot, bet, bet_permission: permissionPdaFromAccount(bet) }),
          ];
        });
      }, (betAt - now) * 1000);
      if (Math.random() < READS.chance) {
        const count = 1 + Math.floor(Math.random() * 3);
        for (const at of calloutTimes(count, betAt, lockTs, Math.random)) {
          setTimeout(() => {
            void fire("challenge", w, slotId, round, async () => {
              const s = latest()?.slots.find((x) => x.slotId === slotId);
              if (!s || s.status !== "open" || s.roundNumber !== round) return null;
              const me = s.players.findIndex((p) => p.equals(w.publicKey));
              if (me < 0) return null;
              const mine = s.raw.roster[me];
              // targets already on chain + targets this wallet picked moments ago that haven't landed yet
              const key = `${short(w)}:${slotId}:${round}`;
              const picked = pickedTargets.get(key) ?? new Set<number>();
              const already = new Set((mine.challenges as any[]).slice(0, mine.challenge_count).map((c: any) => c.target));
              if (mine.challenge_count >= 3 || picked.size >= 3) return null;
              const roster = (s.raw.roster as any[]).slice(0, s.players.length);
              const incoming = roster.map(() => 0);
              for (const e of roster) for (const c of (e.challenges as any[]).slice(0, e.challenge_count)) if (incoming[c.target] !== undefined) incoming[c.target]++;
              const target = pickTarget(incoming.map((n) => ({ incoming: n })), me, new Set([...already, ...picked]), Math.random());
              if (target === null) return null;
              picked.add(target);
              pickedTargets.set(key, picked);
              const saysLie = Math.random() < lieChance(roster[target].call, BigInt(s.raw.visible_up.toString()), BigInt(s.raw.visible_down.toString()));
              return [ix("challenge", Buffer.concat([u8(target), bool(saysLie)]), { player: w.publicKey, slot: slotPda(slotId) })];
            });
          }, (at - now) * 1000);
        }
      }
    }
    emit("traffic_plan", { slotId, round, wallets: n, currency: code });
  };

  setInterval(() => {
    const snap = latest();
    if (!snap) return;
    for (const s of snap.slots) {
      if (s.status !== "open") continue;
      const key = `${s.slotId}:${s.roundNumber}`;
      if (planned.has(key)) continue;
      planned.add(key);
      plan(s.slotId, s.roundNumber, s.lockTs, s.mint);
    }
    if (planned.size > 5000) planned.clear();
  }, 3000);

  /** The stake tokens the live tables use (SOL and USDC), as the tables say. */
  const mints = (): { mint: PublicKey; code: CurrencyCode }[] => {
    const seen = new Map<string, { mint: PublicKey; code: CurrencyCode }>();
    for (const s of latest()?.slots ?? []) {
      if (ACTIVE_SETS.includes(setOf(s.slotId)) && !seen.has(s.mint.toBase58())) seen.set(s.mint.toBase58(), { mint: s.mint, code: currencyOf(s.mint).code });
    }
    return [...seen.values()];
  };

  // ---- the refill chain, per currency
  const refill = async () => {
    for (const { mint, code } of mints()) {
      const rule = refillRule(code);
      const balances: { w: Keypair; bal: bigint }[] = [];
      for (const w of wallets) {
        try {
          const info = await (await er(w)).getAccountInfo(ata(w.publicKey, mint), "confirmed");
          balances.push({ w, bal: info && info.data.length >= 72 ? info.data.readBigUInt64LE(64) : 0n });
        } catch (e: any) {
          emit("traffic_refill", { ok: false, currency: code, wallet: short(w), error: `read: ${`${e?.message ?? e}`.slice(0, 120)}` });
        }
      }
      if (!balances.length) continue;
      const total = balances.reduce((a, b) => a + b.bal, 0n);
      const poor = balances.filter((b) => b.bal < rule.below);
      emit("traffic_funds", { currency: code, wallets: balances.length, total: total.toString(), poor: poor.length });
      for (const p of poor) {
        balances.sort((a, b) => (b.bal > a.bal ? 1 : b.bal < a.bal ? -1 : 0));
        const donor = balances[0];
        if (donor.w === p.w || donor.bal < rule.donorKeeps) {
          emit("traffic_refill", { ok: false, currency: code, wallet: short(p.w), error: donor.w === p.w ? "the richest wallet is the one needing a refill" : "richest wallet is under its floor" });
          break;
        }
        try {
          await send(await er(donor.w), [createTransferInstruction(ata(donor.w.publicKey, mint), ata(p.w.publicKey, mint), donor.w.publicKey, rule.amount)],
            [donor.w], "traffic refill", { quiet: true });
          donor.bal -= rule.amount;
          p.bal += rule.amount;
          emit("traffic_refill", { ok: true, currency: code, from: short(donor.w), to: short(p.w), amount: rule.amount.toString() });
        } catch (e: any) {
          const msg = e instanceof TxError ? `${e.message} ${e.logs.slice(-3).join(" ")}` : `${e?.message ?? e}`;
          emit("traffic_refill", { ok: false, currency: code, from: short(donor.w), to: short(p.w), error: msg.slice(0, 200) });
        }
      }
    }
  };
  setTimeout(() => void refill(), 15_000);
  setInterval(() => void refill(), REFILL_EVERY_MS);

  // ---- the exit cycle: take a slice out through the shuttle -> wait -> put it back through the shuttle
  /** One shuttle trip; a parked shuttle is recovered to the wallet (eSPL #32) and reported. */
  const trip = async (w: Keypair, mint: PublicKey, code: string, dir: "out" | "in", amount: bigint) => {
    const id = newShuttleId();
    const ixs = dir === "out" ? await shuttleOutIxs(w.publicKey, mint, amount, TEE_VALIDATOR, id) : await shuttleInIxs(w.publicKey, mint, amount, TEE_VALIDATOR, id);
    const sig = await send(base, ixs, [w], `traffic shuttle ${dir}`, { quiet: true });
    const end = await waitShuttle(base, w.publicKey, mint, id);
    if (end.done) { emit("traffic_exit", { step: dir === "out" ? "take_out" : "put_back", ok: true, currency: code, wallet: short(w), amount: amount.toString(), sig }); return true; }
    if (end.parked) {
      const r = await send(base, recoverIxs(w.publicKey, mint, end.parked.meta, end.parked.payer), [w], "traffic recover", { quiet: true });
      emit("traffic_exit", { step: "recovered", ok: false, currency: code, wallet: short(w), amount: end.parked.amount.toString(), sig: r, error: `shuttle ${dir} parked; recovered to the wallet` });
      return false;
    }
    throw new Error(`shuttle ${dir} not finished after 90 s (sig ${sig})`);
  };
  let exiting = false;
  const exitOnce = async () => {
    if (exiting || !latest()) return;
    const choices = mints();
    if (!choices.length) return;
    const { mint, code } = pick(choices);
    const w = pick(wallets);
    exiting = true;
    try {
      // the game account must be on the rollup (always true for these bots; never hand it back)
      const [eata] = deriveEphemeralAta(w.publicKey, mint);
      if (!(await ownerOf(base, eata))?.equals(DELEGATION_PROGRAM_ID)) { emit("traffic_exit", { step: "skip", currency: code, wallet: short(w), reason: "game account not on the rollup" }); return; }
      if ((await base.getBalance(w.publicKey, "confirmed")) < 3 * SHUTTLE_FEE_LAMPORTS) { emit("traffic_exit", { step: "skip", currency: code, wallet: short(w), reason: "not enough SOL for the shuttle fees" }); return; }
      const info = await (await er(w)).getAccountInfo(ata(w.publicKey, mint), "confirmed");
      // a stale rollup copy (owner not the token program; bot 8SjYNG's USDC since 5 Dec) can't feed a shuttle: the
      // fee would be spent and nothing would move (tested 6 Dec)
      if (info && !info.owner.equals(TOKEN_PROGRAM_ID)) { emit("traffic_exit", { step: "skip", currency: code, wallet: short(w), reason: "stale rollup copy" }); return; }
      const slice = (info && info.data.length >= 72 ? info.data.readBigUInt64LE(64) : 0n) / 10n;
      // under 0.01 SOL the 0.003 SOL fee eats most of it
      if (slice <= 0n || (code === "SOL" && slice < 10_000_000n)) { emit("traffic_exit", { step: "skip", currency: code, wallet: short(w), reason: "too little to take" }); return; }
      if (!(await trip(w, mint, code, "out", slice))) return;
      await sleep(rand(60_000, 120_000));
      await trip(w, mint, code, "in", slice);
    } catch (e: any) {
      const msg = e instanceof TxError ? `${e.message} ${e.logs.slice(-3).join(" ")}` : `${e?.message ?? e}`;
      emit("traffic_exit", { step: "error", ok: false, currency: code, wallet: short(w), error: msg.slice(0, 200) });
    } finally {
      exiting = false;
    }
  };
  setTimeout(() => void exitOnce(), Math.min(EXIT_EVERY_MS, 5 * 60_000));
  setInterval(() => void exitOnce(), EXIT_EVERY_MS);
}
