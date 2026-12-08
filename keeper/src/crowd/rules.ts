// The crowd's rules (PLAN 15, his yes 7 Dec evening). Five mainnet players run by us; on the site they look like anyone
// else (no tag, his call). Pure functions, tests in rules.test.ts; main.ts wires them to the chain.
//   - Joining: each open table is a 50% coin per member, never more than 6 bets riding at once (his yes 8 Dec, was 3),
//     and at least 2 members in every round (his yes 8 Dec), topped up from members with room.
//   - Bets: real side a coin flip, except when all the crowd's money in that round is on one side: then the other side
//     (his yes 8 Dec), so a round the crowd plays always has money on both sides. Bluff 40%, stake 350,000-3,500,000.
//   - Call-outs: reads.ts picks who and when (60% of members read in a round, last call in the final 75 s, unread
//     players twice as likely); LIAR or HONEST is HIS rule: history long-term, a coin flip on a cold start.
//   - Loss cap: a member stops once it's down 70% of its funding (wallet SOL + game money + bets riding).
//   - Rebalance: members above their funding hand the extra to members below theirs, as a token transfer on the rollup.

export const CROWD = {
  joinChance: 0.5,
  maxRiding: 6,
  /** fewest crowd members in a round */
  minPerRound: 2,
  bluffChance: 0.4,
  stakeMin: 350_000n,
  stakeMax: 3_500_000n,
  /** share of the funding a member may lose before it stops */
  lossCap: 0.7,
  /** smallest top-up worth making (0.02 SOL) */
  rebalanceMin: 20_000_000n,
  /** his rule's prior: a cold start counts as this many calls, half of them bluffs */
  priorCalls: 10,
} as const;

/** HIS calling rule: chance of calling this player a LIAR. No history = 0.5; history weighs in as calls pile up. */
export function liarChance(record: { bluffs: number; trueCalls: number } | null): number {
  const bluffs = record?.bluffs ?? 0;
  const calls = bluffs + (record?.trueCalls ?? 0);
  return (bluffs + CROWD.priorCalls / 2) / (calls + CROWD.priorCalls);
}

/** A stake from 350,000 to 3,500,000 lamports, uniform. `r` in [0, 1). */
export function pickStake(r: number): bigint {
  const span = CROWD.stakeMax - CROWD.stakeMin + 1n;
  const pick = CROWD.stakeMin + BigInt(Math.floor(r * Number(span)));
  return pick > CROWD.stakeMax ? CROWD.stakeMax : pick;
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

export interface Holding {
  id: string;
  /** SOL in the member's own wallet on Solana */
  wallet: bigint;
  /** game money on the rollup (wrapped SOL), free to bet or move */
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

/** Top-ups from members above their funding to members below it: richest donor first, neediest first. Only game
 * money moves, no donor drops below its funding, and nothing under 0.02 SOL. */
export function rebalancePlan(funding: bigint, members: Holding[]): { from: string; to: string; amount: bigint }[] {
  const spare = new Map<string, bigint>();
  for (const m of members) {
    const extra = total(m) - funding;
    spare.set(m.id, extra > 0n ? (extra < m.game ? extra : m.game) : 0n);
  }
  const needy = members
    .map((m) => ({ id: m.id, short: funding - total(m) }))
    .filter((n) => n.short >= CROWD.rebalanceMin)
    .sort((a, b) => (b.short > a.short ? 1 : b.short < a.short ? -1 : 0));
  const moves: { from: string; to: string; amount: bigint }[] = [];
  for (const n of needy) {
    let short = n.short;
    const donors = [...spare.entries()].filter(([id, s]) => id !== n.id && s >= CROWD.rebalanceMin).sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));
    for (const [id, s] of donors) {
      if (short < CROWD.rebalanceMin) break;
      const amount = s < short ? s : short;
      if (amount < CROWD.rebalanceMin) continue;
      moves.push({ from: id, to: n.id, amount });
      spare.set(id, s - amount);
      short -= amount;
    }
  }
  return moves;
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
