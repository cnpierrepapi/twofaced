// How bots read the table (7 Dec). Shared by the devnet traffic bots (traffic.ts) and the mainnet bot service
// (PLAN 15, its own service, not the keeper). Pure rules; tests in reads.test.ts.
//   1. 60% of bots make call-outs in a round (was 30%: a real player could sit through rounds unread).
//   2. A bot's last call-out lands in the final 75 seconds of betting, so people who sit down late get read too.
//   3. Players nobody has read yet are twice as likely to be picked.
//   4. A call against the money on the bar reads as a lie 70% of the time; with the bar 35%; even or empty bar 50%.
// Side 1 = UP / OVER / HOLDS / the first race category (the bar's left half).

export const READS = { chance: 0.6, lateWindow: 75, minAfterBet: 3, beforeLock: 8, unreadWeight: 2 } as const;

/** How likely a bot is to call this player a LIAR (vs HONEST), from their call and the bar. */
export function lieChance(call: number, visibleUp: bigint, visibleDown: bigint): number {
  if (visibleUp === visibleDown) return 0.5;
  const barSide = visibleUp > visibleDown ? 1 : 2;
  return call === barSide ? 0.35 : 0.7;
}

/** A seat to call out (weighted toward people nobody has read yet), or null. `r` in [0, 1). */
export function pickTarget(seats: { incoming: number }[], me: number, already: Set<number>, r: number): number | null {
  const options = seats.map((s, i) => ({ i, w: s.incoming === 0 ? READS.unreadWeight : 1 })).filter((x) => x.i !== me && !already.has(x.i));
  const total = options.reduce((a, x) => a + x.w, 0);
  if (!total) return null;
  let at = r * total;
  for (const x of options) { if (at < x.w) return x.i; at -= x.w; }
  return options[options.length - 1].i;
}

/** When a bot makes its `count` call-outs (unix seconds, in order): after its own bet, before betting closes, the last
 * one inside the final 75 seconds. Empty if there's no time left. */
export function calloutTimes(count: number, betAt: number, lockTs: number, rand: () => number): number[] {
  const earliest = betAt + READS.minAfterBet, latest = lockTs - READS.beforeLock;
  if (count <= 0 || latest < earliest) return [];
  const between = (a: number, b: number) => a + rand() * (b - a);
  const out = Array.from({ length: count - 1 }, () => between(earliest, latest));
  out.push(between(Math.max(earliest, lockTs - READS.lateWindow), latest));
  return out.sort((a, b) => a - b);
}
