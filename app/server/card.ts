// Share card images (his ask 9 Dec), drawn on the server so link previews on X, Telegram, WhatsApp and Discord show them:
//   GET /card/r/<slot>/<round>/<wallet>.png   a player's card for one revealed round (bluff, caught or honest)
//   GET /card/p/<wallet>.png                  a player's profile card
//   ... and the same paths ending .json give the card's data (the app writes the post text from it)
// Built from the round history only, so a card can't exist before the reveal. satori lays the card out and turns the
// text into shapes; resvg (WebAssembly, no native build on Railway) turns that into a PNG. Cards are kept in memory;
// fresh draws are limited per visitor. Tests in card.test.ts.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import satori from 'satori'
import { initWasm, Resvg } from '@resvg/resvg-wasm'
import { profileCard, roundCard, cardLine, type ProfileCard, type RoundCard, type ShareCard } from '../src/lib/sharecard.ts'
import { maskSvg } from '../src/lib/maskshape.ts'
import { amount } from '../src/lib/currency.ts'
import { RateLimiter } from './limits.ts'
import type { HistoryStore } from './history.ts'

export const W = 1200, H = 630
const C = { bg: '#08080b', panel: '#111117', line: '#23232e', ink: '#f2f0ea', dim: '#9a98a6', up: '#c6ff3d', down: '#ff3d8b', gold: '#ffcc4d', lie: '#ff2d55', honest: '#9fd8ff' }

// ------------------------------------------------------------------ setup (once)

const font = (f: string) => fs.readFileSync(new URL(`./fonts/${f}.woff`, import.meta.url))
let ready: Promise<{ fonts: any[] }> | null = null
function setup() {
  ready ??= (async () => {
    const wasm = fs.readFileSync(createRequire(import.meta.url).resolve('@resvg/resvg-wasm/index_bg.wasm'))
    await initWasm(wasm)
    return {
      fonts: [
        { name: 'Anton', data: font('anton-latin-400-normal'), weight: 400, style: 'normal' },
        { name: 'Inter Tight', data: font('inter-tight-latin-600-normal'), weight: 600, style: 'normal' },
        { name: 'Inter Tight', data: font('inter-tight-latin-800-normal'), weight: 800, style: 'normal' },
        { name: 'JetBrains Mono', data: font('jetbrains-mono-latin-700-normal'), weight: 700, style: 'normal' },
      ],
    }
  })()
  return ready
}

// ------------------------------------------------------------------ layout helpers

type Node = { type: string; props: Record<string, any> }
/** A box (satori needs flex on anything with more than one child). */
const box = (style: Record<string, any>, ...children: (Node | string | null | false)[]): Node =>
  ({ type: 'div', props: { style: { display: 'flex', ...style }, children: children.filter((c) => c !== null && c !== false) } })
const text = (style: Record<string, any>, s: string): Node => ({ type: 'div', props: { style: { display: 'flex', ...style }, children: s } })
const img = (src: string, size: number): Node => ({ type: 'img', props: { src, width: size, height: size, style: { width: size, height: size } } })
const svgUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`

const ANTON = 'Anton', INTER = 'Inter Tight', MONO = 'JetBrains Mono'
/** The biggest Anton size that fits `s` on one line in `width` px (Anton capitals average about 0.5 em wide). */
const fit = (s: string, width: number, max: number, per = 0.5) => Math.max(28, Math.min(max, Math.floor(width / (Math.max(1, s.length) * per))))

const kicker = (s: string, bg: string, fg = '#0b0b0f') =>
  text({ fontFamily: MONO, fontWeight: 700, fontSize: 20, letterSpacing: 3, background: bg, color: fg, padding: '8px 14px', alignSelf: 'flex-start' }, s)

/** Width of the mono label column ("CALLED" is the longest label). */
const LABEL = 120
/** A "SAID / HOLDS" row: a small mono label, then the word big. */
const pair = (label: string, word: string, color: string, width: number, max: number) =>
  box({ alignItems: 'baseline', gap: 22 },
    text({ fontFamily: MONO, fontWeight: 700, fontSize: 24, letterSpacing: 3, color: C.dim, width: LABEL }, label),
    text({ fontFamily: ANTON, fontSize: fit(word, width, max), lineHeight: 1.02, color }, word))

function frame(c: ShareCard, topRight: string, left: Node, right: Node): Node {
  return box({ width: W, height: H, flexDirection: 'column', background: C.bg, color: C.ink, fontFamily: INTER, position: 'relative' },
    // the brand glows: lime top left, pink bottom right (the two faces)
    box({ position: 'absolute', left: -260, top: -300, width: 760, height: 620, backgroundImage: 'radial-gradient(closest-side, rgba(198,255,61,0.16), rgba(198,255,61,0))' }),
    box({ position: 'absolute', right: -240, bottom: -320, width: 820, height: 680, backgroundImage: 'radial-gradient(closest-side, rgba(255,61,139,0.2), rgba(255,61,139,0))' }),
    // a hard split down the card, slanted like the mask's seam
    box({ position: 'absolute', left: 700, top: 0, width: 3, height: H, background: C.line, transform: 'rotate(4deg)' }),
    box({ justifyContent: 'space-between', alignItems: 'center', padding: '40px 60px 0 60px' },
      box({ gap: 10, alignItems: 'baseline' },
        text({ fontFamily: ANTON, fontSize: 38, color: C.up }, 'TWO'),
        text({ fontFamily: ANTON, fontSize: 38, color: C.down }, 'FACED')),
      text({ fontFamily: MONO, fontWeight: 700, fontSize: 20, letterSpacing: 2, color: C.gold }, topRight.toUpperCase())),
    box({ flexGrow: 1, padding: '0 60px', alignItems: 'center', justifyContent: 'space-between' }, left, right),
    box({ justifyContent: 'space-between', alignItems: 'center', padding: '0 60px 38px 60px' },
      text({ fontWeight: 800, fontSize: 26, color: C.ink }, 'Say one thing. Bet another.'),
      text({ fontFamily: MONO, fontWeight: 700, fontSize: 22, color: C.gold }, 'app.twofaced.fun')))
}

/** The right side: the player's mask and name over the big number. */
function who(c: ShareCard, big: string, bigColor: string, under: string, extra?: Node | null): Node {
  return box({ flexDirection: 'column', alignItems: 'flex-end', width: 400 },
    box({ alignItems: 'center', gap: 16 },
      text({ fontWeight: 800, fontSize: fit(c.name, 260, 34, 0.55), color: C.ink }, c.name),
      img(svgUri(maskSvg(c.wallet)), 92)),
    text({ fontFamily: ANTON, fontSize: fit(big, 400, 104, 0.47), lineHeight: 1.05, color: bigColor, marginTop: 18 }, big),
    text({ fontWeight: 600, fontSize: 22, color: C.dim }, under),
    extra ?? null)
}

function roundLayout(c: RoundCard): Node {
  const net = amount(c.net, c.currency, { signed: true })
  const top = `${c.marketName} · ${c.when}`
  const LEFT = 560
  if (c.kind === 'caught') {
    const took = amount(c.moved, c.currency, { signed: true })
    const left = box({ flexDirection: 'column', gap: 6, width: LEFT },
      kicker(c.saysLie ? 'CAUGHT A LIAR' : 'CALLED IT RIGHT', c.saysLie ? C.lie : C.honest),
      box({ height: 14 }),
      pair('CALLED', (c.target ?? '?').toUpperCase(), C.ink, LEFT - LABEL - 22, 96),
      pair('', c.saysLie ? 'A LIAR' : 'HONEST', c.saysLie ? C.lie : C.honest, LEFT - LABEL - 22, 124))
    return frame(c, top, left, who(c, took, C.up, 'taken off them', text({ fontWeight: 600, fontSize: 22, color: C.dim, marginTop: 4 }, `${net} on the round`)))
  }
  const bluff = c.kind === 'bluff'
  const left = box({ flexDirection: 'column', gap: 6, width: LEFT },
    kicker(bluff ? 'BLUFFED AND WON' : 'NO BLUFF NEEDED', bluff ? C.down : C.honest),
    box({ height: 14 }),
    pair('SAID', c.said, bluff ? C.up : C.honest, LEFT - LABEL - 22, 124),
    pair('BET', c.bet, bluff ? C.down : C.honest, LEFT - LABEL - 22, 124))
  return frame(c, top, left, who(c, net, C.up, `on a ${amount(c.stake, c.currency)} bet`))
}

function profileLayout(c: ProfileCard): Node {
  // three fixed columns; the big figure shrinks to fit its column (real players have hundreds of rounds), and rates show
  // as a percentage with the exact count under it
  const COL = 176
  const pct = (k: number, n: number) => `${Math.round((k / Math.max(1, n)) * 100)}%`
  const figures = [pct(c.honest, c.rounds), String(c.bluffsWon), c.reads ? pct(c.reads.k, c.reads.n) : '']
  // Anton widths in em: digits about 0.5, the % sign about 0.85; one size for all three so they read as a row
  const ems = (s: string) => [...s].reduce((a, ch) => a + (ch === '%' ? 0.85 : 0.5), 0)
  const size = Math.max(28, Math.min(84, ...figures.filter(Boolean).map((s) => Math.floor((COL - 12) / ems(s)))))
  const stat = (n: string, label: string, count: string | null, color: string) => box({ flexDirection: 'column', width: COL },
    text({ fontFamily: ANTON, fontSize: size, lineHeight: 1.05, color }, n),
    text({ fontFamily: MONO, fontWeight: 700, fontSize: 18, letterSpacing: 2, color: C.dim }, label),
    count ? text({ fontFamily: MONO, fontWeight: 700, fontSize: 16, letterSpacing: 1, color: C.dim, marginTop: 4, opacity: 0.8 }, count) : null)
  const left = box({ flexDirection: 'column', gap: 6, width: 600 },
    kicker('TRACK RECORD', C.gold),
    box({ height: 22 }),
    box({ gap: 24, alignItems: 'flex-start' },
      stat(pct(c.honest, c.rounds), 'HONEST', `${c.honest} OF ${c.rounds}`, C.honest),
      stat(String(c.bluffsWon), c.bluffsWon === 1 ? 'BLUFF WON' : 'BLUFFS WON', null, c.bluffsWon > 0 ? C.down : C.dim),
      c.reads ? stat(pct(c.reads.k, c.reads.n), 'READS RIGHT', `${c.reads.k} OF ${c.reads.n}`, C.up) : null))
  const rank = c.rank ? text({ fontFamily: MONO, fontWeight: 700, fontSize: 22, letterSpacing: 2, color: '#0b0b0f', background: C.gold, padding: '6px 12px', marginTop: 14 }, `#${c.rank.place} ${c.rank.board.toUpperCase()}`) : null
  const pnl = amount(c.pnl, c.currency, { signed: true })
  return frame(c, `${c.rounds} round${c.rounds === 1 ? '' : 's'}`, left, who(c, pnl, c.pnl >= 0 ? C.up : C.down, 'all time', rank))
}

/** Draw a card as a 1200x630 PNG. */
export async function renderCard(c: ShareCard): Promise<Buffer> {
  const { fonts } = await setup()
  const svg = await satori(c.type === 'profile' ? profileLayout(c) : roundLayout(c) as any, { width: W, height: H, fonts })
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: W }, font: { loadSystemFonts: false } }).render().asPng()
  return Buffer.from(png)
}

// ------------------------------------------------------------------ the route

const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
export interface CardResponse { status: number; type: string; body: Buffer | string; cache: string }
const notFound = (): CardResponse => ({ status: 404, type: 'text/plain', body: 'no card', cache: 'public, max-age=60' })

export class CardService {
  renders = 0
  private cache = new Map<string, Buffer>()
  private limiter: RateLimiter
  constructor(private store: HistoryStore, private handles: () => Record<string, string>, opts: { perMinute?: number; keep?: number } = {}) {
    this.limiter = new RateLimiter(opts.perMinute ?? 30, 60_000)
    this.keep = opts.keep ?? 300
  }
  private keep: number

  /** The card for this path (null = not a card path). */
  find(pathname: string): { card: ShareCard } | null | 'none' {
    const r = /^\/card\/r\/(\d{1,4})\/(\d{1,9})\/([^/]+)\.(?:png|json)$/.exec(pathname)
    const p = /^\/card\/p\/([^/]+)\.(?:png|json)$/.exec(pathname)
    if (!pathname.startsWith('/card/')) return null
    if (r && WALLET.test(r[3])) {
      const v = this.store.round(Number(r[1]), Number(r[2]))
      const card = v ? roundCard(v, r[3], this.handles()) : null
      return card ? { card } : 'none'
    }
    if (p && WALLET.test(p[1])) {
      const card = profileCard(this.store.dataset(), p[1], this.handles())
      return card ? { card } : 'none'
    }
    return 'none'
  }

  async handle(pathname: string, ip: string): Promise<CardResponse | null> {
    const found = this.find(pathname)
    if (found === null) return null
    if (found === 'none') return notFound()
    const c = found.card
    // the card itself, for the app's post text (no drawing, so no draw limit)
    if (pathname.endsWith('.json')) return { status: 200, type: 'application/json', body: JSON.stringify(c), cache: 'no-cache' }
    // what's drawn on it: a handle claimed or (profiles) a new round means a new picture
    const key = `${pathname}|${cardLine(c)}|${c.type === 'profile' ? `${c.pnl}:${c.rank?.board}:${c.rank?.place}` : ''}`
    let png = this.cache.get(key)
    if (!png) {
      if (!this.limiter.allow(ip)) return { status: 429, type: 'text/plain', body: 'too many cards, wait a minute', cache: 'no-store' }
      png = await renderCard(c)
      this.renders++
      this.cache.set(key, png)
      if (this.cache.size > this.keep) this.cache.delete(this.cache.keys().next().value!)
    }
    return { status: 200, type: 'image/png', body: png, cache: c.type === 'profile' ? 'public, max-age=300' : 'public, max-age=3600' }
  }
}
