// Pointing the program's fee address (config.treasury) somewhere else (his ask 9 Dec: the crowd bank, so the 3% funds
// the crowd directly). The program has no "set treasury" instruction, but the admin may close the config and make it
// again: both go in ONE transaction, so there is no moment without a config, and everything else (admin, keeper, fee)
// is copied over. Refused when the new address has no game account on the rollup for a currency the tables use:
// close_round pays the fee into that account, so without it rounds could not close. Tests: feeswap.test.ts.
import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import { configPda, ix, u16 } from "../chain.js";

export interface ConfigView { admin: PublicKey; keeper: PublicKey; treasury: PublicKey; fee_bps: number }
export type SwapPlan =
  | { ok: true; ixs: TransactionInstruction[] }
  | { ok: false; why: "NO_CONFIG" | "NOT_ADMIN" | "SAME" }
  | { ok: false; why: "NOT_READY"; missing: string[] };

export function swapPlan(o: { cfg: ConfigView | null; admin: PublicKey; newTreasury: PublicKey; mints: PublicKey[]; rollupReady: Set<string> }): SwapPlan {
  if (!o.cfg) return { ok: false, why: "NO_CONFIG" };
  if (!o.cfg.admin.equals(o.admin)) return { ok: false, why: "NOT_ADMIN" };
  if (o.cfg.treasury.equals(o.newTreasury)) return { ok: false, why: "SAME" };
  const missing = o.mints.map((m) => m.toBase58()).filter((m) => !o.rollupReady.has(m));
  if (missing.length) return { ok: false, why: "NOT_READY", missing };
  return {
    ok: true,
    ixs: [
      ix("close_config", Buffer.alloc(0), { admin: o.admin, config: configPda }),
      ix("init_config", u16(o.cfg.fee_bps), { admin: o.admin, config: configPda, keeper: o.cfg.keeper, treasury: o.newTreasury }),
    ],
  };
}
