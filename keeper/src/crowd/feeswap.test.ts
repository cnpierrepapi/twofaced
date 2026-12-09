// Tests first: pointing the program's fee address at the crowd bank (his ask 9 Dec). One transaction closes the config
// and makes it again with only the treasury changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
import { swapPlan } from "./feeswap.js";
import { configPda, IDL } from "../chain.js";

const admin = Keypair.generate().publicKey;
const keeper = Keypair.generate().publicKey;
const oldT = Keypair.generate().publicKey;
const bank = Keypair.generate().publicKey;
const SOL = new PublicKey("So11111111111111111111111111111111111111112");
const USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const cfg = { admin, keeper, treasury: oldT, fee_bps: 300 };
const disc = (name: string) => Buffer.from(IDL.instructions.find((i: any) => i.name === name).discriminator);

test("plan = close_config then init_config, same admin, keeper and fee; only the treasury changes", () => {
  const r = swapPlan({ cfg, admin, newTreasury: bank, mints: [SOL], rollupReady: new Set([SOL.toBase58()]) });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.ixs.length, 2);
  const [close, init] = r.ixs;
  assert.deepEqual(close.data, disc("close_config"));
  assert.deepEqual(init.data.subarray(0, 8), disc("init_config"));
  assert.equal(init.data.readUInt16LE(8), 300);
  const keys = init.keys.map((k) => k.pubkey.toBase58());
  assert.ok(keys.includes(keeper.toBase58()), "keeper kept");
  assert.ok(keys.includes(bank.toBase58()), "new treasury in");
  assert.ok(!keys.includes(oldT.toBase58()), "old treasury out");
  assert.ok(close.keys.some((k) => k.pubkey.equals(configPda) && k.isWritable));
  assert.ok(init.keys.some((k) => k.pubkey.equals(admin) && k.isSigner));
});

test("refused: the key signing is not the config's admin", () => {
  const r = swapPlan({ cfg, admin: Keypair.generate().publicKey, newTreasury: bank, mints: [SOL], rollupReady: new Set([SOL.toBase58()]) });
  assert.deepEqual(r, { ok: false, why: "NOT_ADMIN" });
});

test("refused: the treasury is already that address", () => {
  const r = swapPlan({ cfg, admin, newTreasury: oldT, mints: [SOL], rollupReady: new Set([SOL.toBase58()]) });
  assert.deepEqual(r, { ok: false, why: "SAME" });
});

test("refused: the new treasury has no game account on the rollup for a currency the tables use (rounds could not close)", () => {
  assert.deepEqual(swapPlan({ cfg, admin, newTreasury: bank, mints: [SOL], rollupReady: new Set() }), { ok: false, why: "NOT_READY", missing: [SOL.toBase58()] });
  assert.deepEqual(swapPlan({ cfg, admin, newTreasury: bank, mints: [SOL, USDC], rollupReady: new Set([SOL.toBase58()]) }), { ok: false, why: "NOT_READY", missing: [USDC.toBase58()] });
});

test("refused: no config to swap", () => {
  assert.deepEqual(swapPlan({ cfg: null, admin, newTreasury: bank, mints: [SOL], rollupReady: new Set([SOL.toBase58()]) }), { ok: false, why: "NO_CONFIG" });
});
