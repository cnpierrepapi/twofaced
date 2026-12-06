// The OVER/UNDER line: the median of the market's last 6 results, as a whole number. The app shows it as "1,800.5":
// OVER = more than the line, UNDER = the line or fewer, so a round can never tie.

export const LINE_HISTORY = 6;

/** Median of the last `take` values (even count: floor of the middle two's mean). null with no history. */
export function lineFromHistory(values: number[], take = LINE_HISTORY): number | null {
  const last = values.slice(-take).filter((v) => Number.isFinite(v));
  if (!last.length) return null;
  const s = [...last].sort((x, y) => x - y);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.floor((s[mid - 1] + s[mid]) / 2);
}

export function lineLabel(line: number): string {
  return `${line.toLocaleString("en-US")}.5`;
}
