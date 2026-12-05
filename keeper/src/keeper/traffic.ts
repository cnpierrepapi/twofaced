// Test traffic v3 (DEVNET ONLY, TRAFFIC=on): N test wallets (33) bet and call each other out in most rounds of all
// 24 tables: the USDC tables (test-USDC) and the SOL tables (wrapped devnet SOL), so pay-outs, call-outs and
// reveals run every round in both currencies.
// - Refill chain per currency (every 2 min): each wallet reads its OWN rollup balance (nobody else can) and the
//   richest wallet tops up anyone low with a plain token transfer on the rollup (free). Only the 3% fee leaves.
// - Exit cycle (his ask 5 Dec, every TRAFFIC_EXIT_EVERY_MIN, default 60): one wallet with no live seat in that
//   currency hands its balance back to Solana, withdraws a slice to its own wallet (a normal, fully visible Solana
//   transaction), waits a minute or two, and puts it back. The wallet sits out that currency's tables meanwhile.
// Not a product feature: refuses to start on mainnet. Bet sides and sizes are never logged.
import { Keypair, PublicKey } from "@solana/web3.js";
import { createTransferInstruction } from "@solana/spl-token";
import {
  DELEGATION_PROGRAM_ID, EPHEMERAL_SPL_TOKEN_PROGRAM_ID, delegateEphemeralAtaIx, deriveEphemeralAta,
  deriveVault, deriveVaultAta, permissionPdaFromAccount, transferToVaultIx, undelegateIx, withdrawSplIx,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  NETWORK, SIDE_DOWN, SIDE_UP, TEE_VALIDATOR, TxError, ata, base, betPda, bool, configPda, er, ix, ownerOf, poolPda, send,
  sleep, slotPda, u64, u8,
} from "../chain.js";
import { emit, nowSec } from "./events.js";
import { ACTIVE_SETS, canExit, currencyOf, pickStake, refillRule, setOf, type CurrencyCode } from "./lanes.js";
import type { Snapshot } from "./onchain.js";
import type { Timing } from "./decide.js";

const JOIN_CHANCE = Number(process.env.TRAFFIC_JOIN || 0.8); // per wallet per round
const BLUFF_CHANCE = 0.4;
const CHALLENGE_CHANCE = 0.3; // per wallet per round, then up to 3
const REFILL_EVERY_MS = 120_000;
const EXIT_EVERY_MS = Number(process.env.TRAFFIC_EXIT_EVERY_MIN || 60) * 60_000;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];
const short = (w: Keypair) => w.publicKey.toBase58().slice(0, 6);

export function startTraffic(wallets: Keypair[], timing: Timing, latest: () => Snapshot | null) {
  if (NETWORK !== "devnet") throw new Error("test traffic is devnet only");
  if (wallets.length < 2) throw new Error("test traffic needs at least 2 wallets");
  const planned = new Set<string>();
  const pickedTargets = new Map<string, Set<number>>();
  /** wallet:token pairs sitting out while their money is on Solana */
  const away = new Set<string>();
  const awayKey = (w: Keypair, mint: PublicKey) => `${w.publicKey.toBase58()}:${mint.toBase58()}`;
  setInterval(() => { if (pickedTargets.size > 5000) pickedTargets.clear(); }, 600_000);
  emit("traffic_start", { wallets: wallets.length, join: JOIN_CHANCE, mode: timing.name, exitEveryMin: EXIT_EVERY_MS / 60_000 });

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
    const margin = Math.max(10, Math.min(60, Math.round(timing.betting * 0.15)));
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
          if (away.has(awayKey(w, mint))) return null; // money is out on Solana right now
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
        if (away.has(awayKey(w, mint))) continue;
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

  // ---- the exit cycle: rollup -> Solana -> withdraw -> wait -> redeposit
  const waitOwner = async (account: PublicKey, owner: PublicKey, seconds: number) => {
    for (let i = 0; i < seconds / 2; i++) {
      if ((await ownerOf(base, account))?.equals(owner)) return true;
      await sleep(2000);
    }
    return false;
  };
  /** Puts a wallet's token account back on the rollup if an earlier cycle left it on Solana. */
  const comeBack = async (w: Keypair, mint: PublicKey, amount: bigint, code: string) => {
    const [eata] = deriveEphemeralAta(w.publicKey, mint);
    const [vault] = deriveVault(mint);
    const ixs = [];
    if (amount > 0n) ixs.push(transferToVaultIx(eata, vault, mint, ata(w.publicKey, mint), deriveVaultAta(mint, vault), w.publicKey, amount));
    ixs.push(delegateEphemeralAtaIx(w.publicKey, eata, TEE_VALIDATOR));
    const sig = await send(base, ixs, [w], "traffic redeposit", { quiet: true });
    emit("traffic_exit", { step: "redeposit", ok: true, currency: code, wallet: short(w), amount: amount.toString(), sig });
  };
  let exiting = false;
  const exitOnce = async () => {
    const snap = latest();
    if (exiting || !snap) return;
    const choices = mints();
    if (!choices.length) return;
    const { mint, code } = pick(choices);
    const free = wallets.filter((w) => !away.has(awayKey(w, mint)) && canExit(w.publicKey.toBase58(), mint.toBase58(), snap.slots));
    if (!free.length) return;
    const w = pick(free);
    const key = awayKey(w, mint);
    exiting = true;
    away.add(key);
    try {
      await sleep(5000); // let any bet already on its way land, then look again
      const again = latest();
      if (!again || !canExit(w.publicKey.toBase58(), mint.toBase58(), again.slots)) { emit("traffic_exit", { step: "skip", currency: code, wallet: short(w), reason: "seat appeared" }); return; }
      const [eata] = deriveEphemeralAta(w.publicKey, mint);
      const info = await (await er(w)).getAccountInfo(ata(w.publicKey, mint), "confirmed");
      const bal = info && info.data.length >= 72 ? info.data.readBigUInt64LE(64) : 0n;
      const slice = bal / 10n;
      if (slice <= 0n) { emit("traffic_exit", { step: "skip", currency: code, wallet: short(w), reason: "nothing to take" }); return; }
      if ((await ownerOf(base, eata))?.equals(DELEGATION_PROGRAM_ID)) {
        await send(await er(w), [undelegateIx(w.publicKey, mint)], [w], "traffic hand back", { quiet: true });
      }
      if (!(await waitOwner(eata, EPHEMERAL_SPL_TOKEN_PROGRAM_ID, 120))) throw new Error("balance not back on Solana after 2 min");
      const out = await send(base, [withdrawSplIx(w.publicKey, mint, slice)], [w], "traffic withdraw", { quiet: true });
      emit("traffic_exit", { step: "withdraw", ok: true, currency: code, wallet: short(w), amount: slice.toString(), sig: out });
      await sleep(rand(60_000, 120_000));
      await comeBack(w, mint, slice, code);
      if (!(await waitOwner(eata, DELEGATION_PROGRAM_ID, 60))) throw new Error("not back on the rollup after 1 min");
    } catch (e: any) {
      const msg = e instanceof TxError ? `${e.message} ${e.logs.slice(-3).join(" ")}` : `${e?.message ?? e}`;
      emit("traffic_exit", { step: "error", ok: false, currency: code, wallet: short(w), error: msg.slice(0, 200) });
      // never leave a wallet stranded on Solana: try to put the account back (without moving tokens)
      try {
        const [eata] = deriveEphemeralAta(w.publicKey, mint);
        if ((await ownerOf(base, eata))?.equals(EPHEMERAL_SPL_TOKEN_PROGRAM_ID)) await comeBack(w, mint, 0n, code);
      } catch (e2: any) {
        emit("traffic_exit", { step: "stranded", ok: false, currency: code, wallet: short(w), error: `${e2?.message ?? e2}`.slice(0, 200) });
      }
    } finally {
      away.delete(key);
      exiting = false;
    }
  };
  setTimeout(() => void exitOnce(), Math.min(EXIT_EVERY_MS, 5 * 60_000));
  setInterval(() => void exitOnce(), EXIT_EVERY_MS);
}
