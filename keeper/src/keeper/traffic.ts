// Test traffic v2 (DEVNET ONLY, TRAFFIC=on; his idea 4 Dec): N test wallets (10, scaling to 33) bet and challenge in
// most rounds of all 3 markets, so pay-outs, challenges and reveals run every round, and 33 wallets can fill a
// round to its 32-player cap. A refill chain keeps them playing: every 2 minutes each wallet reads its OWN rollup
// balance (nobody else can), and the richest wallet tops up any wallet under $100 with a plain USDC transfer on
// the rollup (free). Only the 3% fee leaves the loop.
// Not a product feature: refuses to start on mainnet. Bet sides and sizes are never logged.
import { Keypair, PublicKey } from "@solana/web3.js";
import { createTransferInstruction } from "@solana/spl-token";
import { permissionPdaFromAccount } from "@magicblock-labs/ephemeral-rollups-sdk";
import { NETWORK, SIDE_DOWN, SIDE_UP, USD, ata, betPda, bool, configPda, er, ix, poolPda, send, slotPda, TxError, u64, u8 } from "../chain.js";
import { emit, nowSec } from "./events.js";
import type { Snapshot } from "./onchain.js";
import type { Timing } from "./decide.js";

const JOIN_CHANCE = Number(process.env.TRAFFIC_JOIN || 0.8); // per wallet per round
const BLUFF_CHANCE = 0.4;
const CHALLENGE_CHANCE = 0.3; // per wallet per round, then up to 3
const MAX_BET_USD = 40;
const REFILL_EVERY_MS = 120_000;
/** TRAFFIC_REFILL_BELOW_USD can be raised to force refills in a test run */
const REFILL_BELOW = BigInt(Number(process.env.TRAFFIC_REFILL_BELOW_USD || 100)) * USD;
const REFILL_AMOUNT = 500n * USD;
const DONOR_KEEPS = 700n * USD;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
const short = (w: Keypair) => w.publicKey.toBase58().slice(0, 6);

export function startTraffic(wallets: Keypair[], mint: PublicKey, timing: Timing, latest: () => Snapshot | null) {
  if (NETWORK !== "devnet") throw new Error("test traffic is devnet only");
  if (wallets.length < 2) throw new Error("test traffic needs at least 2 wallets");
  const planned = new Set<string>();
  const pickedTargets = new Map<string, Set<number>>();
  setInterval(() => { if (pickedTargets.size > 5000) pickedTargets.clear(); }, 600_000);
  emit("traffic_start", { wallets: wallets.length, join: JOIN_CHANCE, mode: timing.name });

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

  const plan = (slotId: number, round: number, lockTs: number) => {
    const now = nowSec();
    const margin = Math.max(10, Math.min(60, Math.round(timing.betting * 0.15)));
    const lastBet = lockTs - margin;
    if (lastBet - now < 5) return;
    let n = 0;
    for (const w of wallets) {
      if (Math.random() > JOIN_CHANCE) continue;
      n++;
      const betAt = rand(now + 2, lastBet);
      setTimeout(() => {
        const real = Math.random() < 0.5 ? SIDE_UP : SIDE_DOWN;
        const call = Math.random() < BLUFF_CHANCE ? (real === SIDE_UP ? SIDE_DOWN : SIDE_UP) : real;
        const amount = (Math.random() < 0.05 ? 100n : BigInt(Math.floor(rand(1, MAX_BET_USD + 1)))) * USD;
        const slot = slotPda(slotId);
        const bet = betPda(slotId, w.publicKey);
        void fire("bet", w, slotId, round, async () => {
          const s = latest()?.slots.find((x) => x.slotId === slotId);
          if (s && s.roundNumber === round && s.players.some((p) => p.equals(w.publicKey))) return null; // already in (restart)
          return [
            ix("place_bet", Buffer.concat([u8(call), u8(real), u64(amount)]), {
              player: w.publicKey, config: configPda, slot, pool: poolPda(slotId), bet,
              player_usdc: ata(w.publicKey, mint), slot_usdc: ata(slot, mint),
            }),
            ix("protect_bet", Buffer.alloc(0), { player: w.publicKey, slot, bet, bet_permission: permissionPdaFromAccount(bet) }),
          ];
        });
      }, (betAt - now) * 1000);
      if (Math.random() < CHALLENGE_CHANCE) {
        const count = 1 + Math.floor(Math.random() * 3);
        for (let k = 0; k < count; k++) {
          const at = rand(Math.min(betAt + 3, lockTs - 6), lockTs - 5);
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
              const others = s.players.map((_, i) => i).filter((i) => i !== me && !already.has(i) && !picked.has(i));
              if (!others.length) return null;
              const target = pick(others);
              picked.add(target);
              pickedTargets.set(key, picked);
              return [ix("challenge", Buffer.concat([u8(target), bool(Math.random() < 0.5)]), { player: w.publicKey, slot: slotPda(slotId) })];
            });
          }, (at - now) * 1000);
        }
      }
    }
    emit("traffic_plan", { slotId, round, wallets: n });
  };

  setInterval(() => {
    const snap = latest();
    if (!snap) return;
    const now = nowSec();
    for (const s of snap.slots) {
      if (s.status !== "open") continue;
      const key = `${s.slotId}:${s.roundNumber}`;
      if (planned.has(key)) continue;
      planned.add(key);
      plan(s.slotId, s.roundNumber, s.lockTs);
    }
    if (planned.size > 5000) planned.clear();
  }, 3000);

  // the refill chain
  const refill = async () => {
    const balances: { w: Keypair; usdc: bigint }[] = [];
    for (const w of wallets) {
      try {
        const info = await (await er(w)).getAccountInfo(ata(w.publicKey, mint), "confirmed");
        balances.push({ w, usdc: info && info.data.length >= 72 ? info.data.readBigUInt64LE(64) : 0n });
      } catch (e: any) {
        emit("traffic_refill", { ok: false, wallet: short(w), error: `read: ${`${e?.message ?? e}`.slice(0, 120)}` });
      }
    }
    if (!balances.length) return;
    const total = balances.reduce((a, b) => a + b.usdc, 0n);
    const poor = balances.filter((b) => b.usdc < REFILL_BELOW);
    emit("traffic_funds", { wallets: balances.length, totalUsd: Number(total / USD), poor: poor.length });
    for (const p of poor) {
      balances.sort((a, b) => (b.usdc > a.usdc ? 1 : b.usdc < a.usdc ? -1 : 0));
      const donor = balances[0];
      if (donor.w === p.w || donor.usdc < DONOR_KEEPS) {
        const why = donor.w === p.w ? "the richest wallet is the one needing a refill" : `richest wallet has under $${Number(DONOR_KEEPS / USD)}`;
        emit("traffic_refill", { ok: false, wallet: short(p.w), error: why });
        break;
      }
      try {
        await send(await er(donor.w), [createTransferInstruction(ata(donor.w.publicKey, mint), ata(p.w.publicKey, mint), donor.w.publicKey, REFILL_AMOUNT)],
          [donor.w], "traffic refill", { quiet: true });
        donor.usdc -= REFILL_AMOUNT;
        p.usdc += REFILL_AMOUNT;
        emit("traffic_refill", { ok: true, from: short(donor.w), to: short(p.w), usd: Number(REFILL_AMOUNT / USD) });
      } catch (e: any) {
        const msg = e instanceof TxError ? `${e.message} ${e.logs.slice(-3).join(" ")}` : `${e?.message ?? e}`;
        emit("traffic_refill", { ok: false, from: short(donor.w), to: short(p.w), error: msg.slice(0, 200) });
      }
    }
  };
  setTimeout(() => void refill(), 15_000);
  setInterval(() => void refill(), REFILL_EVERY_MS);
}
