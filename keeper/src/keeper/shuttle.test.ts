// The bots' shuttle builders: same shapes as the app (app/src/lib/tx.ts) and the devnet-proven test script.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, NATIVE_MINT, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { EPHEMERAL_SPL_TOKEN_PROGRAM_ID, deriveShuttleAta, deriveShuttleEphemeralAta, deriveShuttleWalletAta, deriveVault, deriveVaultAta } from "@magicblock-labs/ephemeral-rollups-sdk";
import { recoverIxs, shuttleInIxs, shuttleOutIxs } from "./shuttle.js";

const me = Keypair.generate().publicKey;
const V = new PublicKey("MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo");
const USDC = new PublicKey("HtpQsMBC48XspTJkHMMwrhieCmXVK7Q1sEm1oG5Rz2rk");
const signersOk = (ixs: { keys: { pubkey: PublicKey; isSigner: boolean }[] }[]) => ixs.every((ix) => ix.keys.every((k) => !k.isSigner || k.pubkey.equals(me)));

test("bot take-out: shuttle only, the bot signs alone, a USDC take-out makes sure the USDC account exists", async () => {
  const sol = await shuttleOutIxs(me, NATIVE_MINT, 5n, V, 9);
  assert.ok(sol.some((ix) => ix.programId.equals(EPHEMERAL_SPL_TOKEN_PROGRAM_ID)) && signersOk(sol));
  assert.equal(sol.filter((ix) => ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).length, 0);
  assert.equal((await shuttleOutIxs(me, USDC, 5n, V, 9)).filter((ix) => ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)).length, 1);
});

test("bot top-up: SOL is wrapped first, then the shuttle for this id", async () => {
  const ixs = await shuttleInIxs(me, NATIVE_MINT, 7n, V, 42);
  assert.ok(ixs[1].programId.equals(SystemProgram.programId));
  const [meta] = deriveShuttleEphemeralAta(me, NATIVE_MINT, 42);
  assert.ok(ixs.some((ix) => ix.keys.some((k) => k.pubkey.equals(meta))) && signersOk(ixs));
  assert.ok(!(await shuttleInIxs(me, USDC, 7n, V, 42)).some((ix) => ix.programId.equals(SystemProgram.programId)), "no wrap for USDC");
});

test("recover (#32): 9 accounts in the program's order, data [32], SOL unwrapped after", () => {
  const meta = Keypair.generate().publicKey;
  const ixs = recoverIxs(me, NATIVE_MINT, meta, me);
  assert.equal(ixs.length, 3);
  const [vault] = deriveVault(NATIVE_MINT);
  assert.deepEqual([...ixs[1].data], [32]);
  assert.deepEqual(ixs[1].keys.map((k) => [k.pubkey.toBase58(), k.isWritable]), [
    [me, true], [meta, true], [deriveShuttleAta(meta, NATIVE_MINT)[0], true], [deriveShuttleWalletAta(NATIVE_MINT, meta), true],
    [getAssociatedTokenAddressSync(NATIVE_MINT, me, true), true], [NATIVE_MINT, false], [vault, false], [deriveVaultAta(NATIVE_MINT, vault), true],
    [TOKEN_PROGRAM_ID, false],
  ].map(([p, w]) => [(p as PublicKey).toBase58(), w]));
  assert.equal(recoverIxs(me, USDC, meta, me).length, 2);
});
