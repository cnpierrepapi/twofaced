// Reading the game from the private rollup: all 24 slots + the 3 price feeds in ONE request, turned into the
// plain views decide.ts and watch.ts work on.
import { Connection, PublicKey } from "@solana/web3.js";
import { MARKETS, SLOT_IDS, coder, laneOf, poolPda, slotPda, statusName } from "../chain.js";
import { DRAIN_SLOT_IDS } from "./lanes.js";
import type { PriceView, SlotView, Status } from "./decide.js";
import type { RevealInput } from "./watch.js";

const ORACLE_PROGRAM = new PublicKey("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");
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
  prices: Record<number, PriceView | null>;
}

/** Oracle feed by offset, same checks as the program's oracle.rs (owner, layout, own address, positive). */
export function decodeFeed(address: PublicKey, owner: PublicKey | undefined, data: Buffer | undefined): PriceView | null {
  if (!owner || !data || !owner.equals(ORACLE_PROGRAM) || data.length < 101 || data[40] !== 1) return null;
  if (!data.subarray(41, 73).equals(address.toBuffer())) return null;
  return { price: data.readBigInt64LE(73), publishTs: Number(data.readBigInt64LE(93)) };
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
  const addrs = [...ids.map((s) => slotPda(s)), ...MARKETS.map((m) => m.feed)];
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
  const prices: Record<number, PriceView | null> = {};
  MARKETS.forEach((m, k) => {
    const info = infos[ids.length + k];
    prices[m.id] = decodeFeed(m.feed, info?.owner, info?.data as Buffer | undefined);
  });
  return { slots, prices };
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
    lockPrice: b(raw.lock_price),
    closePrice: b(raw.close_price),
    realUp: b(raw.real_up),
    realDown: b(raw.real_down),
    fee: b(raw.fee),
    dust: b(raw.dust),
    finalPayout: (pool.final_payout as any[]).map(b),
  };
  return { reveal, slot, pool };
}
