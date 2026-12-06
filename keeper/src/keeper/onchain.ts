// Reading the game from the private rollup: all 40 tables in ONE request, turned into the plain views decide.ts and
// watch.ts work on. (7 Dec: no price feeds; every market settles on the keeper's CoinGecko reports.)
import { Connection, PublicKey } from "@solana/web3.js";
import { SLOT_IDS, coder, laneOf, poolPda, slotPda, statusName } from "../chain.js";
import { DRAIN_SLOT_IDS } from "./lanes.js";
import type { SlotView, Status } from "./decide.js";
import type { RevealInput } from "./watch.js";

const n = (x: any) => Number(x.toString());
const b = (x: any) => BigInt(x.toString());

export interface FullSlot extends SlotView {
  lane: number;
  /** the table's stake token (wrapped SOL or USDC), read from the slot itself */
  mint: PublicKey;
  lamports: number;
  players: PublicKey[];
  raw: any;
}

export interface Snapshot {
  slots: FullSlot[];
}

export function slotView(slotId: number, raw: any, lamports: number): FullSlot {
  const count = raw.player_count as number;
  const roster = raw.roster as any[];
  return {
    slotId,
    market: raw.market,
    lane: laneOf(slotId),
    mint: new PublicKey(raw.mint),
    status: statusName(raw.status) as Status,
    roundNumber: n(raw.round_number),
    openTs: n(raw.open_ts),
    lockTs: n(raw.lock_ts),
    closeTs: n(raw.close_ts),
    playerCount: count,
    paid: roster.slice(0, count).map((e) => !!e.paid),
    players: roster.slice(0, count).map((e) => e.player as PublicKey),
    lamports,
    raw,
  };
}

/** The live tables must all be readable; retired ones (lanes.ts) are read while they still exist and skipped after. */
export async function readSnapshot(conn: Connection): Promise<Snapshot> {
  const ids = [...SLOT_IDS, ...DRAIN_SLOT_IDS];
  const addrs = ids.map((s) => slotPda(s));
  const infos = await conn.getMultipleAccountsInfo(addrs, "confirmed");
  const slots: FullSlot[] = [];
  ids.forEach((s, i) => {
    const info = infos[i];
    if (!info || !info.data.length) {
      if (DRAIN_SLOT_IDS.includes(s)) return;
      throw new Error(`slot ${s} not readable on the rollup`);
    }
    slots.push(slotView(s, coder.decode("RoundSlot", info.data), info.lamports));
  });
  return { slots };
}

/** The revealed round: slot results + the pool, which settle made public. */
export async function readReveal(conn: Connection, slotId: number): Promise<{ reveal: RevealInput; slot: FullSlot; pool: any } | null> {
  const [si, pi] = await conn.getMultipleAccountsInfo([slotPda(slotId), poolPda(slotId)], "confirmed");
  if (!si || !pi || !pi.data.length) return null;
  const raw = coder.decode("RoundSlot", si.data);
  const pool = coder.decode("Pool", pi.data);
  const slot = slotView(slotId, raw, si.lamports);
  const reveal: RevealInput = {
    playerCount: slot.playerCount,
    result: raw.result,
    voidReason: raw.void_reason,
    realUp: b(raw.real_up),
    realDown: b(raw.real_down),
    fee: b(raw.fee),
    dust: b(raw.dust),
    finalPayout: (pool.final_payout as any[]).map(b),
  };
  return { reveal, slot, pool };
}
