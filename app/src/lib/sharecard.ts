// Share cards (his ask 9 Dec): the "PnL card" for TWO FACED. Pure (no DOM, no Solana), so the server renders the
// image from it and the app writes the post text from it. Tests in sharecard.test.ts. Copy via /human-voice, no em dashes.
//
// Which round card a player gets (only after the reveal, only for a round that settled, only for a win):
//   caught  a right call-out that took money (the biggest one), checked first
//   bluff   said one side, bet the other, that side won, and the round left them up
//   honest  said and bet the same side, it won, and the round left them up
// Anything else (a loss, a refund, not at the table) has no round card. The profile card is anyone with a round.
import type { RevealView } from './game.ts'
import { MARKETS, sideWord } from './markets.ts'
import { RESULT } from './consts.ts'
import { amount, type Currency } from './currency.ts'
import { tableLabels, aliasFor } from './names.ts'
import { netOf } from './net.ts'
import { lockOf } from './roundname.ts'
import { hash } from './format.ts'
import { forCurrency, leaderboards, playerStats, ratings, type Dataset } from './stats.ts'

export const APP_URL = 'https://app.twofaced.fun'

export type RoundCardKind = 'bluff' | 'caught' | 'honest'
export interface RoundCard {
  type: 'round'
  kind: RoundCardKind
  slot: number
  round: number
  wallet: string
  name: string
  market: number
  marketName: string
  /** when betting closed, "9 Dec, 14:00 UTC" */
  when: string
  said: string
  bet: string
  /** what the round left them with, payout minus stake */
  net: number
  stake: number
  currency: Currency
  /** caught card: who they called, what they said, what it took */
  target: string | null
  saysLie: boolean
  moved: number
}

export type Board = 'reader' | 'poker face' | 'bluffer' | 'bettor'
export interface ProfileCard {
  type: 'profile'
  wallet: string
  name: string
  rounds: number
  honest: number
  bluffsWon: number
  reads: { k: number; n: number } | null
  pnl: number
  currency: Currency
  rank: { board: Board; place: number } | null
}
export type ShareCard = RoundCard | ProfileCard

const tidy = (x: number) => Math.round(x * 1e9) / 1e9
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function whenUtc(ts: number) {
  const d = new Date(ts * 1000)
  const hh = String(d.getUTCHours()).padStart(2, '0'), mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${hh}:${mm} UTC`
}

export function roundCard(v: RevealView, wallet: string, handles: Record<string, string>): RoundCard | null {
  if (v.result !== RESULT.UP && v.result !== RESULT.DOWN) return null
  const seat = v.players.findIndex((p) => p.wallet === wallet)
  if (seat < 0) return null
  const me = v.players[seat]
  const names = tableLabels(v.players.map((p) => p.wallet), handles)
  const currency: Currency = v.currency ?? 'USDC'
  const net = netOf(me.payout, me.amount, currency)
  const base = {
    type: 'round' as const, slot: v.slotId, round: v.round, wallet, name: names[seat], market: v.market,
    marketName: MARKETS[v.market]?.name ?? 'Market', when: whenUtc(lockOf(v.market, v.settledAt)),
    said: sideWord(v.market, me.call), bet: sideWord(v.market, me.realSide), net, stake: me.amount, currency,
    target: null, saysLie: false, moved: 0,
  }
  // his rule 10 Dec: a card only when you came out AHEAD on the round altogether (the payout already counts your side,
  // your call-outs and other people's call-outs on you); a right read in a round you lost overall gets no card
  if (net <= 0) return null
  let best = -1
  me.challenges.forEach((_, k) => {
    if (me.challengeRight[k] && (me.challengeMoved[k] ?? 0) > 0 && (best < 0 || me.challengeMoved[k] > me.challengeMoved[best])) best = k
  })
  if (best >= 0) {
    const c = me.challenges[best]
    return { ...base, kind: 'caught', target: names[c.target] ?? '?', saysLie: c.saysLie, moved: me.challengeMoved[best] }
  }
  if (me.realSide !== v.result) return null
  return { ...base, kind: me.call === me.realSide ? 'honest' : 'bluff' }
}

export function profileCard(d: Dataset, wallet: string, handles: Record<string, string>): ProfileCard | null {
  const skill = playerStats(d).players[wallet]
  if (!skill || skill.rounds === 0) return null
  // the card's money line is in the currency the player bets in most (SOL wins a tie: the main currency)
  const mine = d.bets.filter((b) => b.wallet === wallet)
  const count = (c: Currency) => mine.filter((b) => (b.currency ?? 'USDC') === c).length
  const currency: Currency = (['SOL', 'SKR', 'USDC'] as const).reduce((best, c) => (count(c) > count(best) ? c : best), 'SOL' as Currency)
  const money = forCurrency(d, currency)
  const pnl = playerStats(money).players[wallet]?.pnl ?? { total: 0, betting: 0 }
  // skill boards from every round, money boards from this currency (same split as the stats API)
  const rt = ratings(d.challenges)
  const skillBoards = leaderboards(d, 10, undefined, rt), moneyBoards = leaderboards(money, 10, undefined, rt)
  const places: { board: Board; place: number }[] = []
  const at = (board: Board, list: { wallet: string }[]) => { const i = list.findIndex((p) => p.wallet === wallet); if (i >= 0) places.push({ board, place: i + 1 }) }
  at('reader', skillBoards.readers)
  at('poker face', skillBoards.pokerFaces)
  at('bluffer', moneyBoards.bluffers)
  if (pnl.betting > 0) at('bettor', moneyBoards.bettors)
  const rank = places.sort((a, b) => a.place - b.place)[0] ?? null
  return {
    type: 'profile', wallet, name: handles[wallet] ? `@${handles[wallet]}` : aliasFor(wallet),
    rounds: skill.rounds, honest: skill.honest.k, bluffsWon: skill.bluffsWon,
    reads: skill.reads ? { k: skill.reads.k, n: skill.reads.n } : null,
    pnl: tidy(pnl.total), currency, rank,
  }
}

const signed = (v: number, c: Currency) => amount(v, c, { signed: true })
const bluffWord = (n: number) => `${n} bluff${n === 1 ? '' : 's'} won`

/** The ready-made post for X: the player's own words, first person. Only the owner ever gets this. */
export function postText(c: ShareCard): string {
  if (c.type === 'profile') {
    const bits = [`honest ${c.honest} of ${c.rounds}`]
    if (c.bluffsWon > 0) bits.push(bluffWord(c.bluffsWon))
    if (c.reads) bits.push(`reads right ${c.reads.k} of ${c.reads.n}`)
    return `My TWO FACED record: ${bits.join(', ')}. Can you read me?`
  }
  if (c.kind === 'caught') {
    return c.saysLie
      ? `Caught ${c.target} lying on ${c.marketName}. Took ${amount(c.moved, c.currency)} off them.`
      : `Called ${c.target} honest on ${c.marketName}. Right. Took ${amount(c.moved, c.currency)}.`
  }
  if (c.kind === 'bluff') return `Told the table ${c.said}. Bet ${c.bet}. ${signed(c.net, c.currency)} on ${c.marketName}.`
  return `Told the truth on ${c.marketName} and still won. ${signed(c.net, c.currency)}.`
}

/** The same card in third person: link previews and the image's alt text (anyone can open a shared link). */
export function cardLine(c: ShareCard): string {
  if (c.type === 'profile') {
    const reads = c.reads ? ` Reads right ${c.reads.k} of ${c.reads.n}.` : ''
    return `${c.name}: honest ${c.honest} of ${c.rounds}. ${bluffWord(c.bluffsWon)[0].toUpperCase()}${bluffWord(c.bluffsWon).slice(1)}.${reads}`
  }
  if (c.kind === 'caught') {
    return c.saysLie
      ? `${c.name} caught ${c.target} lying on ${c.marketName}. Took ${amount(c.moved, c.currency)}.`
      : `${c.name} called ${c.target} honest on ${c.marketName} and was right. Took ${amount(c.moved, c.currency)}.`
  }
  if (c.kind === 'bluff') return `${c.name} told the table ${c.said} and bet ${c.bet}. ${signed(c.net, c.currency)}.`
  return `${c.name} told the truth and still won. ${signed(c.net, c.currency)}.`
}

export const roundShareUrl = (slot: number, round: number, wallet: string) => `${APP_URL}/r/${slot}/${round}?by=${wallet}`
export const profileShareUrl = (wallet: string) => `${APP_URL}/p/${wallet}`
export const xIntent = (text: string, url: string) => `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`

/** Card images change when the name on them does (a handle claimed) or, for profiles, with every new round; the
 * version in the link makes X and Telegram fetch the new one instead of their cached copy. */
export const roundCardImage = (c: RoundCard) => `/card/r/${c.slot}/${c.round}/${c.wallet}.png?v=${hash(c.name).toString(36)}`
export const profileCardImage = (c: ProfileCard) => `/card/p/${c.wallet}.png?v=${hash(`${c.name}:${c.rounds}`).toString(36)}`

/** In the app: the card's data from the server (the profile card's numbers are all-time, whatever window the page shows). */
export async function fetchCard(path: string): Promise<ShareCard | null> {
  const r = await fetch(path).catch(() => null)
  return r?.ok ? ((await r.json()) as ShareCard) : null
}
