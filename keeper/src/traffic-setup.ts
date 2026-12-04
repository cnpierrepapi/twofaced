// One-time (re-runnable) setup of the devnet TEST-TRAFFIC wallets: 0.015 devnet SOL each (sweepable), 2,000
// test-USDC each on the rollup, and a delegated profile. Needs the deployer (it is the test-USDC mint authority),
// so it runs locally, never on Railway. Keys: C:\Users\user\secrets\twofaced\devnet\traffic\ (never printed).
//
//   NETWORK=devnet npx tsx src/traffic-setup.ts
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction } from "@solana/spl-token";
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
const mint = new PublicKey(JSON.parse(fs.readFileSync(path.join(HERE, "..", "devnet.json"), "utf8")).usdcMint);
const admin = loadKey(DEPLOYER_KEY);
// TRAFFIC_WALLETS=N creates/tops up t1..tN (10 to start, 33 to fill a round past its 32-player cap)
const N = Number(process.env.TRAFFIC_WALLETS || 3);
const wallets = Array.from({ length: N }, (_, i) => keyIn(DIR, `t${i + 1}`));

async function main() {
  const before = await base.getBalance(admin.publicKey);
  const fund: TransactionInstruction[] = [];
  for (const w of wallets) {
    const have = await base.getBalance(w.publicKey);
    // measured 4 Dec: one wallet's setup (ATA, eATA, profile, two delegations, fees) costs 0.0083 devnet SOL
    const want = Math.round(0.015 * LAMPORTS_PER_SOL);
    if (have < want) fund.push(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: w.publicKey, lamports: want - have }));
  }
  for (let i = 0; i < fund.length; i += 10) await send(base, fund.slice(i, i + 10), [admin], `fund traffic wallets ${i + 1}-${Math.min(i + 10, fund.length)}`);

  const [vault] = deriveVault(mint);
  const vaultAta = deriveVaultAta(mint, vault);
  for (const [k, w] of wallets.entries()) {
    const name = `t${k + 1}`;
    const [eata] = deriveEphemeralAta(w.publicKey, mint);
    if (!(await ownerOf(base, eata))?.equals(DELEGATION_PROGRAM_ID)) {
      const wAta = ata(w.publicKey, mint);
      const ixs: TransactionInstruction[] = [
        createAssociatedTokenAccountIdempotentInstruction(w.publicKey, wAta, w.publicKey, mint),
        createMintToInstruction(mint, wAta, admin.publicKey, 2000n * USD),
      ];
      if (!(await exists(base, eata))) ixs.push(initEphemeralAtaIx(eata, w.publicKey, mint, w.publicKey));
      ixs.push(transferToVaultIx(eata, vault, mint, wAta, vaultAta, w.publicKey, 2000n * USD));
      ixs.push(delegateEphemeralAtaIx(w.publicKey, eata, TEE_VALIDATOR));
      await send(base, ixs, [w, admin], `${name}: 2,000 test-USDC onto the rollup`);
    }
    const prof = profilePda(w.publicKey);
    if (!(await exists(base, prof))) await send(base, [ix("create_profile", Buffer.alloc(0), { player: w.publicKey, profile: prof })], [w], `${name}: create_profile`);
    if (!(await ownerOf(base, prof))?.equals(DELEGATION_PROGRAM_ID)) {
      await send(base, [ix("delegate_profile", Buffer.alloc(0), {
        player: w.publicKey, profile: prof,
        buffer_profile: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(prof, PROGRAM_ID),
        delegation_record_profile: delegationRecordPdaFromDelegatedAccount(prof),
        delegation_metadata_profile: delegationMetadataPdaFromDelegatedAccount(prof),
      })], [w], `${name}: delegate_profile`);
    }
  }
  // check each wallet sees its own balance on the rollup
  await new Promise((r) => setTimeout(r, 4000));
  for (const [k, w] of wallets.entries()) {
    const info = await (await er(w)).getAccountInfo(ata(w.publicKey, mint), "confirmed");
    console.log(`t${k + 1} ${w.publicKey.toBase58()} rollup USDC: ${info ? Number(info.data.readBigUInt64LE(64)) / 1e6 : "not visible yet"}`);
  }
  const after = await base.getBalance(admin.publicKey);
  console.log(`deployer devnet SOL ${before} -> ${after} (delta ${after - before})`);
  void Keypair;
}

main().catch((e) => { console.error("TRAFFIC SETUP STOPPED:", e?.message ?? e); process.exit(1); });
