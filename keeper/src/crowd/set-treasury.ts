// Points the program's fee address at NEW_TREASURY (feeswap.ts: close + re-make the config in one transaction). Signed
// by the admin (the deployer, WSL key). Runs locally. DRY=1 simulates only. After a real run, restart the keeper: it
// reads the treasury once at start.
//
//   NETWORK=devnet  NEW_TREASURY=<address> DRY=1 npx tsx src/crowd/set-treasury.ts
//   NETWORK=mainnet BASE_RPC_URL=... NEW_TREASURY=<address> npx tsx src/crowd/set-treasury.ts
import fs from "node:fs";
import path from "node:path";
import { PublicKey, Transaction } from "@solana/web3.js";
import { DELEGATION_PROGRAM_ID, deriveEphemeralAta } from "@magicblock-labs/ephemeral-rollups-sdk";
import { NETWORK, base, loadKey, ownerOf, readConfig, send } from "../chain.js";
import { swapPlan } from "./feeswap.js";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const admin = loadKey("//wsl.localhost/Ubuntu-24.04/root/.config/solana/id.json");
const newTreasury = new PublicKey(process.env.NEW_TREASURY ?? "");
const setup = JSON.parse(fs.readFileSync(path.join(HERE, "..", "..", `${NETWORK}.json`), "utf8"));
const mints = [...new Set<string>(setup.markets.flatMap((m: any) => m.slots.map((s: any) => s.mint)))].map((m) => new PublicKey(m));
const short = (k: PublicKey) => k.toBase58().slice(0, 6);

async function main() {
  const cfg = await readConfig(base);
  console.log(`${NETWORK}: treasury now ${cfg ? short(cfg.treasury) : "none"}, keeper ${cfg ? short(cfg.keeper) : "-"}, fee ${cfg?.fee_bps}; new ${short(newTreasury)}; table currencies ${mints.map(short).join(", ")}`);
  const ready = new Set<string>();
  for (const m of mints) if ((await ownerOf(base, deriveEphemeralAta(newTreasury, m)[0]))?.equals(DELEGATION_PROGRAM_ID)) ready.add(m.toBase58());
  const plan = swapPlan({ cfg, admin: admin.publicKey, newTreasury, mints, rollupReady: ready });
  if (!plan.ok) throw new Error(`refused: ${JSON.stringify(plan)}`);

  const { blockhash } = await base.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: admin.publicKey, recentBlockhash: blockhash }).add(...plan.ixs);
  tx.sign(admin);
  const sim = await base.simulateTransaction(tx);
  console.log(`simulation: ${sim.value.err ? `FAILED ${JSON.stringify(sim.value.err)}` : "ok"}`);
  if (sim.value.err) { console.log((sim.value.logs ?? []).slice(-8).join("\n")); process.exit(1); }
  if (process.env.DRY === "1") return console.log("DRY=1: nothing sent");

  const before = BigInt(await base.getBalance(admin.publicKey, "confirmed"));
  await send(base, plan.ixs, [admin], `${NETWORK}: fee address -> ${short(newTreasury)}`);
  const after = await readConfig(base);
  const okAll = after && after.treasury.equals(newTreasury) && after.keeper.equals(cfg.keeper) && after.admin.equals(cfg.admin) && after.fee_bps === cfg.fee_bps;
  console.log(`config now: treasury ${short(after.treasury)}, keeper ${short(after.keeper)}, admin ${short(after.admin)}, fee ${after.fee_bps} -> ${okAll ? "AS PLANNED" : "MISMATCH, LOOK NOW"}`);
  console.log(`admin paid ${before - BigInt(await base.getBalance(admin.publicKey, "confirmed"))} lamports`);
}

main().catch((e) => { console.error("SET-TREASURY STOPPED:", e?.message ?? e); process.exit(1); });
