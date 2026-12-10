// SKR for the crowd (his SKR tables, 10 Dec). HE RUNS THIS (it moves SKR). Every fee and every new account is paid by
// the deployer (his call: "use the SOL in the deployer wallet"); the bank and the members only sign for their own SKR.
//   1. the treasury (= the crowd bank, 76FqL1) gets its SKR account on the rollup (1 micro-SKR deposit, needed before
//      the first SKR round can pay its 3% fee)
//   2. the bank's SKR (what he sent, minus that 1 unit) is split equally between the 10 members
//   3. each member puts all its SKR into the game (its SKR account handed to the rollup)
// Re-runnable: each step skips what's done. Prints each member's SKR in the game at the end (that's CROWD_START_SKR).
//
//   cd ~/Documents/TWOFACED/keeper && NETWORK=mainnet npx tsx src/crowd/skr-setup.ts           (DRY=1: read only)
import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, createTransferInstruction } from "@solana/spl-token";
import {
  DELEGATION_PROGRAM_ID, delegateEphemeralAtaIx, deriveEphemeralAta, deriveVault, deriveVaultAta, initEphemeralAtaIx, transferToVaultIx,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import { NETWORK, TEE_VALIDATOR, ata, base, er, exists, loadKey, ownerOf, readConfig, send, sleep } from "../chain.js";
import { mintOfSet } from "../keeper/lanes.js";

if (NETWORK !== "mainnet") throw new Error("run with NETWORK=mainnet (SKR is mainnet only)");
const DRY = process.env.DRY === "1";
const SKR = new PublicKey(mintOfSet("mainnet", 2));
const admin = loadKey("//wsl.localhost/Ubuntu-24.04/root/.config/solana/id.json"); // the deployer: pays everything
const bank = loadKey("C:/Users/user/secrets/twofaced/mainnet/bots/bank.json");
const members = Array.from({ length: 10 }, (_, i) => loadKey(`C:/Users/user/secrets/twofaced/mainnet/bots/bot${i + 1}.json`));
const tag = (k: PublicKey) => k.toBase58().slice(0, 6);
const skr = (units: bigint) => `${(Number(units) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 })} SKR`;
const tokenUnits = async (a: PublicKey) => { const i = await base.getAccountInfo(a, "confirmed"); return i && i.data.length >= 72 ? i.data.readBigUInt64LE(64) : 0n; };
const onRollup = async (owner: PublicKey) => !!(await ownerOf(base, deriveEphemeralAta(owner, SKR)[0]))?.equals(DELEGATION_PROGRAM_ID);
const [vault] = deriveVault(SKR);
const vaultAta = deriveVaultAta(SKR, vault);

/** The owner's SKR account handed to the rollup with `amount` in it (the deployer pays the new accounts). */
function intoGame(owner: PublicKey, amount: bigint, fresh: boolean): TransactionInstruction[] {
  const [eata] = deriveEphemeralAta(owner, SKR);
  return [
    ...(fresh ? [initEphemeralAtaIx(eata, owner, SKR, admin.publicKey)] : []),
    transferToVaultIx(eata, vault, SKR, ata(owner, SKR), vaultAta, owner, amount),
    delegateEphemeralAtaIx(admin.publicKey, eata, TEE_VALIDATOR),
  ];
}

const cfg = await readConfig(base);
if (!cfg?.treasury.equals(bank.publicKey)) throw new Error(`the program's fee address is ${cfg?.treasury.toBase58()}, not the bank: stop and look`);
if (!(await exists(base, vault))) throw new Error("no SKR vault on the rollup yet: stop and look");
console.log(`deployer ${tag(admin.publicKey)} ${await base.getBalance(admin.publicKey)} lamports; bank ${tag(bank.publicKey)} holds ${skr(await tokenUnits(ata(bank.publicKey, SKR)))}${DRY ? "  (DRY: sends nothing)" : ""}`);

// 1. the treasury's SKR account on the rollup (1 micro-SKR)
if (await onRollup(bank.publicKey)) console.log("1 treasury SKR account on the rollup: already there");
else if (DRY) console.log("1 would open the treasury's SKR account on the rollup (1 micro-SKR)");
else await send(base, intoGame(bank.publicKey, 1n, !(await exists(base, deriveEphemeralAta(bank.publicKey, SKR)[0]))), [admin, bank], "1 treasury SKR account on the rollup");

// 2. split the bank's SKR equally (only members that don't have SKR in the game yet, so a rerun never pays twice)
const todo = [];
for (const m of members) if (!(await onRollup(m.publicKey))) todo.push(m);
const left = await tokenUnits(ata(bank.publicKey, SKR));
const share = todo.length ? left / BigInt(todo.length) : 0n;
console.log(`2 ${todo.length} members still need SKR; ${skr(left)} in the bank -> ${skr(share)} each`);
if (todo.length && share <= 0n) throw new Error("the bank has no SKR to split");
for (let i = 0; i < todo.length; i += 4) {
  const group = todo.slice(i, i + 4);
  const ixs: TransactionInstruction[] = [];
  for (const m of group) {
    if ((await tokenUnits(ata(m.publicKey, SKR))) >= share) continue; // already got its share on an earlier run
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, ata(m.publicKey, SKR), m.publicKey, SKR));
    ixs.push(createTransferInstruction(ata(bank.publicKey, SKR), ata(m.publicKey, SKR), bank.publicKey, share));
  }
  if (!ixs.length) continue;
  if (DRY) console.log(`2 would send ${skr(share)} to ${group.map((m) => tag(m.publicKey)).join(", ")}`);
  else await send(base, ixs, [admin, bank], `2 ${skr(share)} each to ${group.map((m) => tag(m.publicKey)).join(", ")}`);
}

// 3. each member puts all its SKR into the game
for (const m of todo) {
  const units = await tokenUnits(ata(m.publicKey, SKR));
  if (units <= 0n) { if (!DRY) console.log(`3 ${tag(m.publicKey)}: no SKR in its wallet, skipped`); continue; }
  if (DRY) { console.log(`3 would put ${skr(units)} of ${tag(m.publicKey)} into the game`); continue; }
  await send(base, intoGame(m.publicKey, units, !(await exists(base, deriveEphemeralAta(m.publicKey, SKR)[0]))), [admin, m], `3 ${tag(m.publicKey)}: ${skr(units)} into the game`);
}

// check on the rollup
if (!DRY) {
  await sleep(4000);
  const amounts: bigint[] = [];
  for (const m of members) {
    let g = -1n;
    for (let i = 0; i < 10 && g < 0n; i++) {
      const info = await (await er(m)).getAccountInfo(ata(m.publicKey, SKR), "confirmed");
      if (info && info.data.length >= 72) g = info.data.readBigUInt64LE(64); else await sleep(2000);
    }
    amounts.push(g);
    console.log(`member ${tag(m.publicKey)}: ${g >= 0n ? skr(g) : "NOT VISIBLE on the rollup"} in the game`);
  }
  const ok = amounts.every((a) => a > 0n);
  console.log(ok ? `ALL PASS. CROWD_START_SKR=${amounts.reduce((a, b) => (b < a ? b : a))} (the smallest member)` : "NOT ALL MEMBERS HAVE SKR IN THE GAME: stop and look");
  console.log(`deployer now ${await base.getBalance(admin.publicKey)} lamports`);
}
