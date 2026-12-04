// Read-only: is every slot on the rollup, Free, delegated on Solana, and is its pool hidden from the keeper?
import { DELEGATION_PROGRAM_ID } from "@magicblock-labs/ephemeral-rollups-sdk";
import { base, er, keyIn, readConfig, readSlot, ownerOf, exists, statusName, SLOT_IDS, slotPda, poolPda, marketOfSlot, NETWORK } from "./chain.js";

const keeper = keyIn("C:/Users/user/secrets/twofaced/" + NETWORK, "keeper");
const cfg = await readConfig(base);
console.log(`config: fee ${cfg.fee_bps} bps, bets ${Number(cfg.min_bet) / 1e6}-${Number(cfg.max_bet) / 1e6}, keeper matches: ${cfg.keeper.equals(keeper.publicKey)}`);
const conn = await er(keeper);
for (const s of SLOT_IDS) {
  const slot = await readSlot(conn, s);
  const delegated = (await ownerOf(base, slotPda(s)))?.equals(DELEGATION_PROGRAM_ID);
  const keeperSeesPool = await exists(conn, poolPda(s));
  console.log(`${marketOfSlot(s).name} ${s}: rollup=${!!slot} status=${slot ? statusName(slot.status) : "-"} market=${slot?.market} delegated=${delegated} keeperCanReadPool=${keeperSeesPool}`);
}
