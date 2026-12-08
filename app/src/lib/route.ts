// The app's pages, as plain paths so they can be shared: / (tables), /board, /p/<wallet>, /r/<slot>/<round>.
// The app also answers under /app and /app.html (the main domain and local dev), so that prefix is dropped first.
export type Route =
  | { page: 'tables' }
  | { page: 'board' }
  | { page: 'player'; wallet: string }
  | { page: 'round'; slot: number; round: number }
  /** one market on its own page (his ask 8 Dec): /m/crown, /m/births-1h, /m/club-100, /m/births-15m, /m/race */
  | { page: 'market'; key: MarketKey }

type MarketKey = 'births_1h' | 'club_100' | 'crown' | 'births_15m' | 'race'
const MARKET_KEYS: readonly MarketKey[] = ['births_1h', 'club_100', 'crown', 'births_15m', 'race']
const slugOf = (k: MarketKey) => k.replace('_', '-')

const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const TABLES: Route = { page: 'tables' }

export function parseRoute(pathname: string): Route {
  const parts = pathname.replace(/^\/app(\.html)?(?=\/|$)/, '').split('/').filter(Boolean)
  if (parts.length === 0) return TABLES
  if (parts[0] === 'board' && parts.length === 1) return { page: 'board' }
  if (parts[0] === 'p' && parts.length === 2 && WALLET.test(parts[1])) return { page: 'player', wallet: parts[1] }
  if (parts[0] === 'm' && parts.length === 2) {
    const key = MARKET_KEYS.find((k) => slugOf(k) === parts[1])
    if (key) return { page: 'market', key }
  }
  if (parts[0] === 'r' && parts.length === 3 && /^\d+$/.test(parts[1]) && /^\d+$/.test(parts[2])) return { page: 'round', slot: Number(parts[1]), round: Number(parts[2]) }
  return TABLES
}

export function hrefFor(r: Route): string {
  switch (r.page) {
    case 'tables': return '/'
    case 'board': return '/board'
    case 'player': return `/p/${r.wallet}`
    case 'round': return `/r/${r.slot}/${r.round}`
    case 'market': return `/m/${slugOf(r.key)}`
  }
}
