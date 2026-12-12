// The crowd's rules (PLAN 15, his yes 7 Dec evening). Five mainnet players run by us; on the site they look like anyone
// else (no tag, his call). Pure functions, tests in rules.test.ts; main.ts wires them to the chain.
//   - Joining: each open table is a 50% coin per member, never more than 8 bets riding at once (his yes 12 Dec; 3, then 6 since 8 Dec),
//     and at least 2 members in every round (his yes 8 Dec), topped up from members with room.
//   - Bets: real side a coin flip, except when all the crowd's money in that round is on one side: then the other side
//     (his yes 8 Dec), so a round the crowd plays always has money on both sides. Bluff 40%. Stakes, rebalance and
//     refill minimums per currency (MONEY): SOL since 7 Dec, SKR since 10 Dec (his SKR tables).
//   - Call-outs: reads.ts picks who and when (60% of members read in a round, last call in the final 75 s, unread
//     players twice as likely); LIAR or HONEST is HIS rule: history long-term, a coin flip on a cold start.
//   - Loss cap: a member stops once it's down 70% of its funding (wallet SOL + game money + bets riding).
//   - Rebalance (his ask 9 Dec): members above the START (their game money right after set-up) hand the extra to members
//     below it, as a free token transfer on the rollup. Measured on game money + bets riding; wallet SOL is left out.
//   - Bank refill (his ask 9 Dec): the 3% fee lands in the crowd bank; members below the refill level are topped up to
//     it from the bank (never past it, never above the start). A short bank is split equally between them.

export const CROWD = {
  joinChance: 0.5,
  /** bets riding at once, across every currency */
  maxRiding: 8,
  /** fewest crowd members in a round */
  minPerRound: 2,
  bluffChance: 0.4,
  /** share of the funding a member may lose before it stops (per currency) */
  lossCap: 0.7,
  /** his rule's prior: a cold start counts as this many calls, half of them bluffs */
  priorCalls: 10,
} as const;

/** The currencies the crowd plays (mainnet sets 0 and 2). */
export type CrowdCurrency = "SOL" | "SKR";
/** Amounts per currency, in base units (lamports; micro-SKR, 6 decimals). */
export const MONEY: Record<CrowdCurrency, { stakeMin: bigint; stakeMax: bigint; rebalanceMin: bigint; refillMin: bigint }> = {
  // stakes 0.00035-0.0035 SOL; top-ups from 0.005 (his ask 9 Dec, was 0.02); refills from 0.002
  SOL: { stakeMin: 350_000n, stakeMax: 3_500_000n, rebalanceMin: 5_000_000n, refillMin: 2_000_000n },
  // stakes 2-20 SKR (each member starts with ~176 SKR, 10 Dec); top-ups from 10 SKR; refills from 5 SKR
  SKR: { stakeMin: 2_000_000n, stakeMax: 20_000_000n, rebalanceMin: 10_000_000n, refillMin: 5_000_000n },
};

/** HIS calling rule: chance of calling this player a LIAR. No history = 0.5; history weighs in as calls pile up. */
export function liarChance(record: { bluffs: number; trueCalls: number } | null): number {
  const bluffs = record?.bluffs ?? 0;
  const calls = bluffs + (record?.trueCalls ?? 0);
  return (bluffs + CROWD.priorCalls / 2) / (calls + CROWD.priorCalls);
}

/** A stake in the currency's range (MONEY), uniform. `r` in [0, 1). */
export function pickStake(code: CrowdCurrency, r: number): bigint {
  const { stakeMin, stakeMax } = MONEY[code];
  const pick = stakeMin + BigInt(Math.floor(r * Number(stakeMax - stakeMin + 1n)));
  return pick > stakeMax ? stakeMax : pick;
}

/** Which of these open tables a member joins this time, given how many bets it already has riding. */
export function tablesToJoin(open: number[], riding: number, rand: () => number): number[] {
  const out: number[] = [];
  for (const slotId of open) {
    if (riding + out.length >= CROWD.maxRiding) break;
    if (rand() < CROWD.joinChance) out.push(slotId);
  }
  return out;
}

/** One member's money in one currency, in base units. */
export interface Holding {
  id: string;
  /** in the member's own wallet on Solana (SOL, or its SKR token account) */
  wallet: bigint;
  /** game money on the rollup, free to bet or move */
  game: bigint;
  /** stakes in bets that haven't paid out yet */
  riding: bigint;
}

const total = (x: Omit<Holding, "id">) => x.wallet + x.game + x.riding;

/** True once the member is down 70% (or more) of its funding. */
export function stopped(funding: bigint, x: Omit<Holding, "id">): boolean {
  const down = funding - total(x);
  return down * 10n >= funding * BigInt(Math.round(CROWD.lossCap * 10));
}

const inGame = (x: Omit<Holding, "id">) => x.game + x.riding;

/** Top-ups from members above the START to members below it: richest donor first, neediest first. Measured on game
 * money + bets riding (wallet money left out). Only free game money moves, no donor drops below the start, nothing
 * under the currency's rebalance minimum (0.005 SOL, 10 SKR). */
export function rebalancePlan(code: CrowdCurrency, start: bigint, members: Holding[]): { from: string; to: string; amount: bigint }[] {
  const min = MONEY[code].rebalanceMin;
  const spare = new Map<string, bigint>();
  for (const m of members) {
    const extra = inGame(m) - start;
    spare.set(m.id, extra > 0n ? (extra < m.game ? extra : m.game) : 0n);
  }
  const needy = members
    .map((m) => ({ id: m.id, short: start - inGame(m) }))
    .filter((n) => n.short >= min)
    .sort((a, b) => (b.short > a.short ? 1 : b.short < a.short ? -1 : 0));
  const moves: { from: string; to: string; amount: bigint }[] = [];
  for (const n of needy) {
    let short = n.short;
    const donors = [...spare.entries()].filter(([id, s]) => id !== n.id && s >= min).sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));
    for (const [id, s] of donors) {
      if (short < min) break;
      const amount = s < short ? s : short;
      if (amount < min) continue;
      moves.push({ from: id, to: n.id, amount });
      spare.set(id, s - amount);
      short -= amount;
    }
  }
  return moves;
}

/** Bank refill (his ask 9 Dec): members below `level` (game money + bets riding) are topped up to it from the bank. The
 * level never goes above `start`. If the bank can't cover everyone, it's split equally between the members who are
 * down, and nobody gets more than it needs (the spare goes to the others). Gaps and shares under the currency's refill
 * minimum (0.002 SOL, 5 SKR) are left. */
export function refillPlan(o: { code: CrowdCurrency; bank: bigint; level: bigint; start: bigint; members: Holding[] }): { to: string; amount: bigint }[] {
  if (o.bank <= 0n) return [];
  const min = MONEY[o.code].refillMin;
  const level = o.level < o.start ? o.level : o.start;
  const needs = o.members
    .map((m) => ({ to: m.id, need: level - inGame(m) }))
    .filter((n) => n.need >= min)
    .sort((a, b) => (a.need > b.need ? 1 : a.need < b.need ? -1 : 0)); // smallest first for the equal split
  const give = new Map<string, bigint>();
  let left = o.bank;
  let pending = needs;
  while (pending.length) {
    const share = left / BigInt(pending.length);
    if (pending[0].need <= share) {
      give.set(pending[0].to, pending[0].need);
      left -= pending[0].need;
      pending = pending.slice(1);
      continue;
    }
    for (const p of pending) give.set(p.to, share);
    break;
  }
  return needs
    .map((n) => ({ to: n.to, amount: give.get(n.to) ?? 0n }))
    .filter((x) => x.amount >= min)
    .sort((a, b) => {
      const na = needs.find((n) => n.to === a.to)!.need, nb = needs.find((n) => n.to === b.to)!.need;
      return nb > na ? 1 : nb < na ? -1 : 0; // neediest first
    });
}

/** Fix 1 (his yes 8 Dec): the real side of the next crowd bet in a round, given the crowd's money already there.
 * All on one side = the other side; otherwise a coin flip. 1 = side 1 (UP/OVER/HOLDS/memes), 2 = side 2. */
export function crowdRealSide(crowd: { up: bigint; down: bigint }, rand: () => number): 1 | 2 {
  if (crowd.up > 0n && crowd.down === 0n) return 2;
  if (crowd.down > 0n && crowd.up === 0n) return 1;
  return rand() < 0.5 ? 1 : 2;
}

/** Fix 2 (his yes 8 Dec): who joins a round. Each member with room flips the 50% coin; if fewer than 2 joined, members
 * with room are added (in a random order) until there are 2. */
export function roundJoiners<T>(withRoom: T[], rand: () => number): T[] {
  const joined = withRoom.filter(() => rand() < CROWD.joinChance);
  const rest = withRoom.filter((m) => !joined.includes(m)).map((m) => ({ m, k: rand() })).sort((a, b) => a.k - b.k).map((x) => x.m);
  while (joined.length < CROWD.minPerRound && rest.length) joined.push(rest.shift()!);
  return joined;
}
