// One-time (re-runnable) setup of the devnet TEST-TRAFFIC wallets for both table sets:
//   - devnet SOL for fees and the exit cycle (topped up to 0.03 + the wrapped stake),
//   - 2,000 test-USDC on the rollup (kept from before if already there),
//   - 0.05 wrapped SOL on the rollup (5 Dec: SOL tables),
//   - a delegated player record at the "player" seed (5 Dec layout).
// Needs the deployer (it is the test-USDC mint authority and pays the SOL), so it runs locally, never on Railway.
// Keys: C:\Users\user\secrets\twofaced\devnet\traffic\ (never printed).
//
//   NETWORK=devnet TRAFFIC_WALLETS=33 npx tsx src/traffic-setup.ts
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import {
  NATIVE_MINT, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, createSyncNativeInstruction,
} from "@solana/spl-token";
import {
  DELEGATION_PROGRAM_ID, delegateBufferPdaFromDelegatedAccountAndOwnerProgram, delegateEphemeralAtaIx,
  delegationMetadataPdaFromDelegatedAccount, delegationRecordPdaFromDelegatedAccount, deriveEphemeralAta, deriveVault,
  deriveVaultAta, initEphemeralAtaIx, transferToVaultIx,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import fs from "node:fs";
import path from "node:path";
import { NETWORK, PROGRAM_ID, TEE_VALIDATOR, USD, ata, base, er, exists, ix, keyIn, loadKey, ownerOf, profilePda, send } from "./chain.js";

if (NETWORK !== "devnet") throw new Error("traffic wallets are devnet only");
const DEPLOYER_KEY = "\\\\wsl.localhost\\Ubuntu-24.04\\root\\.config\\solana\\id.json";
const DIR = "C:\\Users\\user\\secrets\\twofaced\\devnet\\traffic";
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const usdc = new PublicKey(JSON.parse(fs.readFileSync(path.join(HERE, "..", "devnet.json"), "utf8")).usdcMint);
const admin = loadKey(DEPLOYER_KEY);
const N = Number(process.env.TRAFFIC_WALLETS || 3);
const wallets = Array.from({ length: N }, (_, i) => keyIn(DIR, `t${i + 1}`));
const USDC_STAKE = 2000n * USD;
const SOL_STAKE = 50_000_000n; // 0.05 SOL wrapped, per wallet
const FEE_SOL = 0.03; // devnet SOL left for fees, the player record and the exit cycle's re-delegations

/** Moves `amount` of `mint` onto the rollup for `w` (USDC minted by the deployer; SOL wrapped from w's lamports). */
async function onto(w: Keypair, mint: PublicKey, amount: bigint, label: string) {
  const [eata] = deriveEphemeralAta(w.publicKey, mint);
  if ((await ownerOf(base, eata))?.equals(DELEGATION_PROGRAM_ID)) return; // already on the rollup
  const [vault] = deriveVault(mint);
  const vaultAta = deriveVaultAta(mint, vault);
  const wAta = ata(w.publicKey, mint);
  const wrapped = mint.equals(NATIVE_MINT);
  const ixs: TransactionInstruction[] = [createAssociatedTokenAccountIdempotentInstruction(w.publicKey, wAta, w.publicKey, mint)];
  if (wrapped) ixs.push(SystemProgram.transfer({ fromPubkey: w.publicKey, toPubkey: wAta, lamports: amount }), createSyncNativeInstruction(wAta));
  else ixs.push(createMintToInstruction(mint, wAta, admin.publicKey, amount));
  if (!(await exists(base, eata))) ixs.push(initEphemeralAtaIx(eata, w.publicKey, mint, w.publicKey));
  ixs.push(transferToVaultIx(eata, vault, mint, wAta, vaultAta, w.publicKey, amount));
  ixs.push(delegateEphemeralAtaIx(w.publicKey, eata, TEE_VALIDATOR));
  await send(base, ixs, wrapped ? [w] : [w, admin], label);
}

async function main() {
  const before = await base.getBalance(admin.publicKey);
  const fund: TransactionInstruction[] = [];
  for (const w of wallets) {
    const [se] = deriveEphemeralAta(w.publicKey, NATIVE_MINT);
    const needsStake = !(await ownerOf(base, se))?.equals(DELEGATION_PROGRAM_ID);
    const want = Math.round(FEE_SOL * LAMPORTS_PER_SOL) + (needsStake ? Number(SOL_STAKE) : 0);
    const have = await base.getBalance(w.publicKey);
    if (have < want) fund.push(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: w.publicKey, lamports: want - have }));
  }
  for (let i = 0; i < fund.length; i += 10) await send(base, fund.slice(i, i + 10), [admin], `fund traffic wallets (${i + 1}-${Math.min(i + 10, fund.length)} of ${fund.length})`);

  for (const [k, w] of wallets.entries()) {
    const name = `t${k + 1}`;
    await onto(w, usdc, USDC_STAKE, `${name}: 2,000 test-USDC onto the rollup`);
    await onto(w, NATIVE_MINT, SOL_STAKE, `${name}: wrap 0.05 SOL onto the rollup`);
    const prof = profilePda(w.publicKey);
    if (!(await exists(base, prof))) await send(base, [ix("create_profile", Buffer.alloc(0), { player: w.publicKey, profile: prof })], [w], `${name}: create player record`);
    if (!(await ownerOf(base, prof))?.equals(DELEGATION_PROGRAM_ID)) {
      await send(base, [ix("delegate_profile", Buffer.alloc(0), {
        player: w.publicKey, profile: prof,
        buffer_profile: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(prof, PROGRAM_ID),
        delegation_record_profile: delegationRecordPdaFromDelegatedAccount(prof),
        delegation_metadata_profile: delegationMetadataPdaFromDelegatedAccount(prof),
      })], [w], `${name}: delegate player record`);
    }
  }
  // check each wallet sees its own balances on the rollup
  await new Promise((r) => setTimeout(r, 4000));
  for (const [k, w] of wallets.entries()) {
    const conn = await er(w);
    const [u, s] = await Promise.all([conn.getAccountInfo(ata(w.publicKey, usdc), "confirmed"), conn.getAccountInfo(ata(w.publicKey, NATIVE_MINT), "confirmed")]);
    const read = (i: any, d: number) => (i ? Number(i.data.readBigUInt64LE(64)) / 10 ** d : "not visible yet");
    console.log(`t${k + 1} ${w.publicKey.toBase58()} rollup: ${read(u, 6)} test-USDC, ${read(s, 9)} SOL`);
  }
  const after = await base.getBalance(admin.publicKey);
  console.log(`deployer devnet SOL ${before} -> ${after} (delta ${after - before})`);
}

main().catch((e) => { console.error("TRAFFIC SETUP STOPPED:", e?.message ?? e); process.exit(1); });
