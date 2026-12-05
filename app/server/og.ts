// Link previews for shared pages: /p/<wallet> and /r/<slot>/<round> get a real title and description in the HTML
// (X, Telegram and Discord read these tags; they don't run the app's JavaScript). Tests in og.test.ts.
import { parseRoute } from '../src/lib/route.ts'
import { aliasFor } from '../src/lib/names.ts'
import { roundHeadline } from '../src/lib/statstext.ts'
import { playerStats } from '../src/lib/stats.ts'
import type { HistoryStore } from './history.ts'

export interface Meta { title: string; description: string; url?: string }

export function metaFor(pathname: string, store: HistoryStore, handles: Record<string, string>): Meta | null {
  const r = parseRoute(pathname)
  if (r.page === 'round') {
    const v = store.round(r.slot, r.round)
    if (!v) return null
    const bluffs = v.players.filter((p) => p.call !== p.realSide).length
    const calls = v.players.reduce((a, p) => a + p.challenges.length, 0)
    return { title: `${roundHeadline(v)} | TWO FACED`, description: `${v.players.length} players, ${bluffs} bluffing, ${calls} call-outs. See who lied and who caught them.` }
  }
  if (r.page === 'player') {
    const name = handles[r.wallet] ? `@${handles[r.wallet]}` : aliasFor(r.wallet)
    const s = playerStats(store.dataset()).players[r.wallet]
    if (!s) return { title: `${name} on TWO FACED`, description: 'No rounds yet. Say one thing, bet another.' }
    const reads = s.reads ? ` Reads right ${s.reads.k} of ${s.reads.n}.` : ''
    return { title: `${name} on TWO FACED`, description: `Honest ${s.honest.k} of ${s.rounds}. ${s.bluffsWon} bluffs won.${reads}` }
  }
  if (r.page === 'board') return { title: 'Who can read the table? | TWO FACED', description: 'Leaderboards for readers, poker faces, bluffers and bettors.' }
  return null
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function injectMeta(html: string, m: Meta): string {
  const tags = [
    `<title>${esc(m.title)}</title>`,
    `<meta name="description" content="${esc(m.description)}" />`,
    `<meta property="og:title" content="${esc(m.title)}" />`,
    `<meta property="og:description" content="${esc(m.description)}" />`,
    `<meta property="og:site_name" content="TWO FACED" />`,
    `<meta name="twitter:card" content="summary" />`,
    ...(m.url ? [`<meta property="og:url" content="${esc(m.url)}" />`] : []),
  ].join('\n    ')
  return html.replace(/<title>[\s\S]*?<\/title>/, tags)
}
