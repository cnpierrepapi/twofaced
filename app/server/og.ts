// Link previews for shared pages: /p/<wallet> and /r/<slot>/<round> get a real title and description in the HTML
// (X, Telegram, WhatsApp and Discord read these tags; they don't run the app's JavaScript). Also robots.txt and
// sitemap.xml per host. Tests in og.test.ts.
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
    return { title: `${roundHeadline(v, 'UTC').replace(/(\d\d:\d\d) round/, '$1 UTC round')} | TWO FACED`, description: `${v.players.length} players, ${bluffs} bluffing, ${calls} call-outs. See who lied and who caught them.` }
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
const NL = '\n    '

/** Swap the default block between <!-- meta:start --> and <!-- meta:end --> (title, description, canonical,
 * og/twitter title + description + url). The image tags outside the block stay as they are. */
export function injectMeta(html: string, m: Meta): string {
  const url = m.url ?? 'https://app.twofaced.fun/'
  const tags = [
    `<title>${esc(m.title)}</title>`,
    `<meta name="description" content="${esc(m.description)}" />`,
    `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:title" content="${esc(m.title)}" />`,
    `<meta property="og:description" content="${esc(m.description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta name="twitter:title" content="${esc(m.title)}" />`,
    `<meta name="twitter:description" content="${esc(m.description)}" />`,
  ].join(NL)
  const block = /<!-- meta:start -->[\s\S]*?<!-- meta:end -->/
  if (block.test(html)) return html.replace(block, () => `<!-- meta:start -->${NL}${tags}${NL}<!-- meta:end -->`)
  return html.replace(/<title>[\s\S]*?<\/title>/, () => tags)
}

// ------------------------------------------------------------------ robots.txt + sitemap.xml (per host)

/** Only our two hosts get their own URLs; anything else (a proxy, a raw Railway URL) points at the main site. */
const siteFor = (host: string) => (/^app\.twofaced\.fun(:\d+)?$/.test(host) ? 'https://app.twofaced.fun' : 'https://twofaced.fun')

export function robotsTxt(host: string): string {
  return `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${siteFor(host)}/sitemap.xml\n`
}

export function sitemapXml(host: string, store: HistoryStore): string {
  const site = siteFor(host)
  const urls: { loc: string; freq: string; pri: string }[] = [{ loc: `${site}/`, freq: 'hourly', pri: '1.0' }]
  if (site === 'https://app.twofaced.fun') {
    urls.push({ loc: `${site}/board`, freq: 'hourly', pri: '0.8' })
    for (const r of store.recentRounds(200)) urls.push({ loc: `${site}/r/${r.slotId}/${r.round}`, freq: 'never', pri: '0.4' })
  }
  const body = urls.map((u) => `  <url><loc>${u.loc}</loc><changefreq>${u.freq}</changefreq><priority>${u.pri}</priority></url>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`
}
