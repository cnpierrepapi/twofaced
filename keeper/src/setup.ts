// TWO FACED game setup: config + all 40 round tables, each created, handed to the private rollup and given its
// private pool permission. Tables 0-19 = SOL tables (wrapped SOL), 20-39 = USDC tables (test-USDC on devnet); the five
// CoinGecko markets x 4 in each set (7 Dec). Bet limits per table: 1 base unit minimum, no maximum (his call 5 Dec).
// Re-runnable: every step skips what already exists.
//
//   NETWORK=devnet npx tsx src/setup.ts            (default: devnet)
//   ONLY_SLOTS=40 NETWORK=devnet npx tsx src/setup.ts   just these tables (e.g. 40: a test-only table outside the
//                                                    keeper's 0-39, for the privacy checks; set 2 = USDC)
//
// Keys: admin = the deployer (WSL solana config, the program's upgrade authority). The game's keeper and
// treasury keys live in C:\Users\user\secrets\twofaced\<network>\ (created on first run, never printed).
// Writes keeper/<network>.json with PUBLIC addresses only (for the keeper and the web app), and a SOL ledger of
// the deployer wallet to keeper/setup-ledger.txt.
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { NATIVE_MINT, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, createSyncNativeInstruction } from "@solana/spl-token";
import {
  DELEGATION_PROGRAM_ID,
  EPHEMERAL_SPL_TOKEN_PROGRAM_ID,
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram,
  delegateEphemeralAtaIx,
  delegationMetadataPdaFromDelegatedAccount,
  delegationRecordPdaFromDelegatedAccount,
  deriveEphemeralAta,
  deriveVault,
  deriveVaultAta,
  initEphemeralAtaIx,
  initVaultAtaIx,
  initVaultIx,
  transferToVaultIx,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import fs from "node:fs";
import path from "node:path";
import {
  NETWORK, PROGRAM_ID, TEE_VALIDATOR, SLOT_IDS, INIT_SLOT_COMPUTE_UNITS, MARKETS,
  base, er, send, ix, computeLimit, loadKey, keyIn, sleep, exists, ownerOf, readConfig, laneName, laneOf, setOf,
  u16, u64, configPda, slotPda, poolPda, poolPermission, ata, slotEata, marketOfSlot,
} from "./chain.js";

// Mainnet (7 Dec, his calls): the 20 SOL tables only (USDC tables are on the roadmap); the treasury is his Phantom
// account FbUm.. (no key on this machine), so its rollup account is made by his own signature, not here; keeper key is
// new for mainnet (secrets/twofaced/mainnet/keeper.json). Admin stays the deployer (upgrade authority too, for now).
const MAINNET_TREASURY = new PublicKey("FbUmSPv142PNNiQMR1MfN2PokDs1JcC92e17WwjFnLEL");
const FEE_BPS = 300;
const MIN_BET = 1n; // the lowest possible bet, both currencies (his call 5 Dec)
const MAX_BET = 18_446_744_073_709_551_615n; // no maximum

const DEPLOYER_KEY = "\\\\wsl.localhost\\Ubuntu-24.04\\root\\.config\\solana\\id.json";
const SECRETS = `C:\\Users\\user\\secrets\\twofaced\\${NETWORK}`;
const MINT_FILE = "C:\\Users\\user\\secrets\\twofaced\\rehearsal\\usdc-mint.pubkey"; // test-USDC kept from the rehearsal
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const LEDGER = path.join(HERE, "..", "setup-ledger.txt");
const OUT = path.join(HERE, "..", `${NETWORK}.json`);

const admin = loadKey(DEPLOYER_KEY);
const keeper = keyIn(SECRETS, "keeper");
const treasuryKey = NETWORK === "mainnet" ? null : keyIn(SECRETS, "treasury");
const treasury = { publicKey: treasuryKey?.publicKey ?? MAINNET_TREASURY };

// ------------------------------------------------------------------ ledger

let last = 0;
async function ledger(step: string) {
  const now = await base.getBalance(admin.publicKey, "confirmed");
  const delta = last === 0 ? 0 : now - last;
  const line = `${new Date().toISOString()} ${step.padEnd(40)} deployer=${now} delta=${delta}`;
  console.log(line);
  fs.appendFileSync(LEDGER, line + "\n");
  last = now;
}

// ------------------------------------------------------------------ steps

async function fund() {
  // mainnet: the keeper pays the proof memo every 10 min (~0.0007 SOL a day); the treasury needs ~0.006 for its rollup account
  const targets: [string, PublicKey, number][] = NETWORK === "mainnet"
    ? [["keeper", keeper.publicKey, 0.05], ["treasury", treasury.publicKey, 0.01]]
    : [["keeper", keeper.publicKey, 0.02], ["treasury", treasury.publicKey, 0.03]];
  const ixs: TransactionInstruction[] = [];
  for (const [, k, sol] of targets) {
    const have = await base.getBalance(k);
    const want = Math.round(sol * LAMPORTS_PER_SOL);
    if (have < want) ixs.push(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: k, lamports: want - have }));
  }
  if (ixs.length) await send(base, ixs, [admin], "fund keeper + treasury");
}

/** Gives the treasury its account for `mint` on the rollup (a 1-unit deposit); creates the mint's vault if missing. */
async function treasuryOnRollup(mint: PublicKey) {
  if (!treasuryKey) throw new Error("no treasury key on this network");
  const treasury = treasuryKey;
  const [eata] = deriveEphemeralAta(treasury.publicKey, mint);
  if ((await ownerOf(base, eata))?.equals(DELEGATION_PROGRAM_ID)) return;
  const [vault] = deriveVault(mint);
  const vaultAta = deriveVaultAta(mint, vault);
  const tAta = ata(treasury.publicKey, mint);
  const wrapped = mint.equals(NATIVE_MINT);
  const ixs: TransactionInstruction[] = [
    createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, tAta, treasury.publicKey, mint),
    ...(wrapped
      ? [SystemProgram.transfer({ fromPubkey: treasury.publicKey, toPubkey: tAta, lamports: 1 }), createSyncNativeInstruction(tAta)]
      : [createMintToInstruction(mint, tAta, admin.publicKey, 1n)]),
  ];
  if (!(await exists(base, eata))) ixs.push(initEphemeralAtaIx(eata, treasury.publicKey, mint, treasury.publicKey));
  if (!(await exists(base, vault))) {
    ixs.push(initVaultIx(vault, mint, treasury.publicKey), initVaultAtaIx(treasury.publicKey, vaultAta, vault, mint));
    ixs.push(delegateEphemeralAtaIx(treasury.publicKey, deriveEphemeralAta(vault, mint)[0], TEE_VALIDATOR));
  }
  ixs.push(transferToVaultIx(eata, vault, mint, tAta, vaultAta, treasury.publicKey, 1n));
  ixs.push(delegateEphemeralAtaIx(treasury.publicKey, eata, TEE_VALIDATOR));
  await send(base, ixs, wrapped ? [treasury] : [treasury, admin], `treasury: ${wrapped ? "wrapped SOL" : "USDC"} account on the rollup`);
}

async function initConfig() {
  const cfg = await readConfig(base);
  if (cfg) {
    // never silently run a game on a config made with other keys
    const same = cfg.keeper.equals(keeper.publicKey) && cfg.treasury.equals(treasury.publicKey) && cfg.admin.equals(admin.publicKey);
    if (!same) throw new Error("a config already exists with different keys: stop and look before going on");
    console.log(`  config exists: fee ${cfg.fee_bps} bps`);
    return;
  }
  await send(base, [ix("init_config", u16(FEE_BPS), {
    admin: admin.publicKey, config: configPda, keeper: keeper.publicKey, treasury: treasury.publicKey,
  })], [admin], "init_config (3% fee)");
}

async function setupSlot(slotId: number, mint: PublicKey) {
  const name = `${laneName(laneOf(slotId))} slot ${slotId}`;
  const slot = slotPda(slotId);
  const pool = poolPda(slotId);
  if (!(await exists(base, slot))) {
    const eata = slotEata(slotId, mint);
    const buffer = PublicKey.findProgramAddressSync([Buffer.from("buffer"), eata.toBuffer()], EPHEMERAL_SPL_TOKEN_PROGRAM_ID)[0];
    await send(base, [computeLimit(INIT_SLOT_COMPUTE_UNITS), ix("init_slot", Buffer.concat([u16(slotId), u64(MIN_BET), u64(MAX_BET)]), {
      admin: admin.publicKey, config: configPda, slot, pool, mint,
      slot_tokens: ata(slot, mint), slot_eata: eata, slot_eata_buffer: buffer,
      slot_eata_record: delegationRecordPdaFromDelegatedAccount(eata),
      slot_eata_metadata: delegationMetadataPdaFromDelegatedAccount(eata),
    })], [admin], `${name}: init_slot (+ escrow to rollup)`);
  }
  if (!(await ownerOf(base, slot))?.equals(DELEGATION_PROGRAM_ID)) {
    await send(base, [ix("delegate_slot", u16(slotId), {
      admin: admin.publicKey, config: configPda, slot, pool,
      buffer_slot: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(slot, PROGRAM_ID),
      delegation_record_slot: delegationRecordPdaFromDelegatedAccount(slot),
      delegation_metadata_slot: delegationMetadataPdaFromDelegatedAccount(slot),
      buffer_pool: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(pool, PROGRAM_ID),
      delegation_record_pool: delegationRecordPdaFromDelegatedAccount(pool),
      delegation_metadata_pool: delegationMetadataPdaFromDelegatedAccount(pool),
    })], [admin], `${name}: delegate_slot (slot + pool to TEE)`);
  }
  // the rollup picks delegated accounts up a few seconds later; the permission instruction is a no-op if it exists
  const conn = await er(keeper);
  for (let i = 0; i < 30 && !(await exists(conn, slot)); i++) await sleep(2000);
  await send(conn, [ix("init_pool_permission", Buffer.alloc(0), {
    keeper: keeper.publicKey, config: configPda, slot, pool, pool_permission: poolPermission(slotId),
  })], [keeper], `${name}: init_pool_permission (rollup)`);
  await ledger(`after ${name}`);
}

/** Lamports now sitting in the game's own accounts on Solana (all of it comes back at teardown). */
async function heldOnBase(mintOf: (slotId: number) => PublicKey): Promise<number> {
  const addrs = [configPda, ...SLOT_IDS.flatMap((s) => [slotPda(s), poolPda(s), ata(slotPda(s), mintOf(s)), slotEata(s, mintOf(s))])];
  let sum = 0;
  for (let i = 0; i < addrs.length; i += 100) {
    const infos = await base.getMultipleAccountsInfo(addrs.slice(i, i + 100), "confirmed");
    for (const a of infos) sum += a?.lamports ?? 0;
  }
  return sum;
}

// ------------------------------------------------------------------ main

async function main() {
  console.log(`network ${NETWORK}  program ${PROGRAM_ID.toBase58()}  admin ${admin.publicKey.toBase58()}`);
  console.log(`keeper ${keeper.publicKey.toBase58()}  treasury ${treasury.publicKey.toBase58()}`);
  if (!(await exists(base, PROGRAM_ID))) throw new Error("program not deployed on this network");
  const usdc = NETWORK === "mainnet" ? new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v") : new PublicKey(fs.readFileSync(MINT_FILE, "utf8").trim());
  // 7 Dec: set 0 = SOL tables (0-19), set 1 = USDC tables (20-39; test-USDC on devnet)
  const mintOf = (slotId: number) => (setOf(slotId) === 0 ? NATIVE_MINT : usdc);
  console.log(NETWORK === "mainnet" ? `wrapped SOL tables ${SLOT_IDS[0]}-${SLOT_IDS[SLOT_IDS.length - 1]} (${SLOT_IDS.length})` : `wrapped SOL (tables 0-19), test-USDC mint ${usdc.toBase58()} (tables 20-39)`);
  fs.appendFileSync(LEDGER, `--- setup ${new Date().toISOString()} network=${NETWORK} program=${PROGRAM_ID.toBase58()}\n`);

  await ledger("start");
  await fund();
  await ledger("after funding keeper + treasury");
  if (NETWORK === "mainnet") {
    // made by his Phantom signature (treasury page); the tables don't need it, the first round close does
    const [eata] = deriveEphemeralAta(treasury.publicKey, NATIVE_MINT);
    const ready = (await ownerOf(base, eata))?.equals(DELEGATION_PROGRAM_ID);
    console.log(`  treasury SOL account on the rollup: ${ready ? "ready" : "NOT YET (his signature needed before the keeper starts)"}`);
  } else {
    await treasuryOnRollup(usdc);
    await treasuryOnRollup(NATIVE_MINT);
    await ledger("after treasury on rollup");
  }
  await initConfig();
  await ledger("after init_config");
  const only = process.env.ONLY_SLOTS ? process.env.ONLY_SLOTS.split(",").map(Number) : null;
  for (const s of only ?? SLOT_IDS) await setupSlot(s, mintOf(s));
  if (only) { console.log(`set up only tables ${only.join(", ")}`); return; }

  const held = await heldOnBase(mintOf);
  const line = `game accounts on Solana now hold ${held} lamports (${(held / LAMPORTS_PER_SOL).toFixed(6)} SOL), all returned by teardown`;
  console.log(line);
  fs.appendFileSync(LEDGER, line + "\n");

  const out = {
    network: NETWORK,
    program: PROGRAM_ID.toBase58(),
    config: configPda.toBase58(),
    usdcMint: usdc.toBase58(),
    solMint: NATIVE_MINT.toBase58(),
    keeper: keeper.publicKey.toBase58(),
    treasury: treasury.publicKey.toBase58(),
    teeValidator: TEE_VALIDATOR.toBase58(),
    markets: MARKETS.map((m) => ({
      id: m.id, name: m.name, key: m.key,
      slots: SLOT_IDS.filter((s) => marketOfSlot(s).id === m.id).map((s) => ({
        slotId: s, table: laneName(laneOf(s)), mint: mintOf(s).toBase58(), slot: slotPda(s).toBase58(), pool: poolPda(s).toBase58(),
        escrow: ata(slotPda(s), mintOf(s)).toBase58(),
      })),
    })),
  };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
  console.log(`wrote ${path.basename(OUT)} (public addresses only)`);
  console.log("done");
}

main().catch((e) => {
  console.error("SETUP STOPPED:", e?.message ?? e);
  process.exit(1);
});
