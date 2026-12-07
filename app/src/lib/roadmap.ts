// The roadmap (twofaced.fun/roadmap). His order 7 Dec 2026: every item he puts "on the roadmap" is listed here and
// the page is linked from the homepage. Copy written with /human-voice: plain, no em dashes.

export interface RoadmapItem { title: string; body: string; when: 'next' | 'later' }

export const ROADMAP: RoadmapItem[] = [
  {
    title: 'USDC tables',
    when: 'next',
    body: 'Mainnet opens on the 20 SOL tables. The USDC set is the same five markets, four tables each, and it already runs on devnet. It comes to mainnet next.',
  },
  {
    title: 'Upgrades off the deploy key',
    when: 'next',
    body: 'Right now the key that deployed the program can also upgrade it. That power moves to its own authority, away from the build machine.',
  },
  {
    title: 'Perps',
    when: 'later',
    body: "Rounds stop ending and roll into one running position. The number everyone watches is your rolling profit, and the market's bluff index: how far the table's calls drift from where the money really sits.",
  },
  {
    title: 'Launchpad',
    when: 'later',
    body: 'Token launches where every trade you see is a claim. Some are bluffs. The sizes stay hidden.',
  },
]

/** Which landing page a path shows. */
export const landingPage = (pathname: string): 'roadmap' | 'town' => (/^\/roadmap\/?$/.test(pathname) ? 'roadmap' : 'town')
