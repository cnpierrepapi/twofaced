// Reveal popups (his ask 8 Dec): one after each round with players closes; at the top of the hour, when all five
// markets close together, one digest of all five instead. Copy written with /human-voice: plain, no em dashes. Tests in revealpop.test.ts.
import { MARKETS, settledText, sideWord, voidText } from './markets.ts'
import { RESULT } from './consts.ts'
import { tableLabels } from './names.ts'
import { amount, type Currency } from './currency.ts'
import { hrefFor } from './route.ts'
import { netOf } from './net.ts'
import type { RevealView } from './game.ts'

/** Seconds after the hour during which single popups wait and the digest gathers. His model 8 Dec: every market
 * closes on the hour together, results within seconds. */
export const DIGEST_WINDOW = 60

export interface RevealCard { title: string; lines: string[]; you: string | null; won: boolean; href: string; slot: number; round: number }

const pct = (a: number, b: number) => Math.round(a + b > 0 ? (a / (a + b)) * 100 : 50)
const isVoid = (v: RevealView) => v.result !== RESULT.UP && v.result !== RESULT.DOWN
const lying = (v: RevealView) => v.players.filter((p) => p.call !== p.realSide).length

export function revealCard(v: RevealView, me: string | null, handles: Record<string, string>, poolNames: Record<string, string>): RevealCard {
  const m = MARKETS[v.market]
  const cur: Currency = v.currency ?? 'USDC'
  const href = hrefFor({ page: 'round', slot: v.slotId, round: v.round })
  const mine = me ? v.players.find((p) => p.wallet === me) ?? null : null
  if (isVoid(v)) {
    return {
      title: `${m.name}: refunded`,
      lines: [voidText(v.facts, v.players.length)],
      you: mine ? `You got your ${amount(mine.amount, cur)} back.` : null,
      won: false, href, slot: v.slotId, round: v.round,
    }
  }
  const lines: string[] = []
  const settled = settledText(v.market, v.facts, poolNames)
  if (settled) lines.push(settled)
  lines.push(`The table said ${pct(v.visibleUp, v.visibleDown)}% ${m.sides[0]}. The money said ${pct(v.realUp, v.realDown)}% ${m.sides[0]}.`)
  const n = lying(v)
  lines.push(`${n} of ${v.players.length} ${n === 1 ? 'was' : 'were'} lying.`)
  const names = tableLabels(v.players.map((p) => p.wallet), handles)
  let best: { from: number; to: number; lie: boolean; moved: number } | null = null
  v.players.forEach((p, i) => p.challenges.forEach((c, k) => {
    const moved = p.challengeMoved[k] ?? 0
    if (p.challengeRight[k] && moved > 0 && (!best || moved > best.moved)) best = { from: i, to: c.target, lie: c.saysLie, moved }
  }))
  if (best) {
    const b = best as { from: number; to: number; lie: boolean; moved: number }
    lines.push(`${names[b.from]} called ${names[b.to]} ${b.lie ? 'a LIAR' : 'HONEST'} and took ${amount(b.moved, cur)}.`)
  }
  let you: string | null = null
  let won = false
  if (mine) {
    const net = netOf(mine.payout, mine.amount, cur)
    won = net > 0
    you = net > 0 ? `You won ${amount(net, cur)}.` : net < 0 ? `You lost ${amount(-net, cur)}.` : 'You broke even.'
  }
  return { title: `${m.name}: ${sideWord(v.market, v.result)} won`, lines, you, won, href, slot: v.slotId, round: v.round }
}

export const inDigestWindow = (now: number) => now % 3600 < DIGEST_WINDOW

const hourStart = (now: number) => now - (now % 3600)
/** The newest round per market that settled this hour. */
function thisHour(reveals: RevealView[], now: number): RevealView[] {
  const start = hourStart(now)
  const out = new Map<number, RevealView>()
  for (const v of reveals) {
    if (v.settledAt < start) continue
    const have = out.get(v.market)
    if (!have || v.settledAt > have.settledAt) out.set(v.market, v)
  }
  return [...out.values()]
}

/** Ready once all five markets settled this hour, or when the window ends with at least one in. */
export function digestReady(reveals: RevealView[], now: number): boolean {
  const got = thisHour(reveals, now)
  if (!got.length) return false
  return got.length >= MARKETS.length || now - hourStart(now) >= DIGEST_WINDOW
}

/** One line per market, in the app's market order of appearance. */
export function digestLines(reveals: RevealView[], now: number): string[] {
  return thisHour(reveals, now)
    .sort((a, b) => a.settledAt - b.settledAt)
    .map((v) => {
      const m = MARKETS[v.market]
      if (!v.players.length) return `${m.name}: no bets.`
      if (isVoid(v)) return `${m.name}: refunded. ${voidText(v.facts, v.players.length)}`
      return `${m.name}: ${sideWord(v.market, v.result)} won. Table ${pct(v.visibleUp, v.visibleDown)}% ${m.sides[0]}, money ${pct(v.realUp, v.realDown)}%. ${lying(v)} of ${v.players.length} lying.`
    })
}
