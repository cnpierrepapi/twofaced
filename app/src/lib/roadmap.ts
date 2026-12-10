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
    title: 'Call-outs take the whole profit',
    when: 'next',
    body: "Live on devnet since 10 Dec. Your own bet no longer caps a call-out: everyone who reads a player right splits that player's whole profit by bet size, even if their own bet lost. Same the other way: misread people and they split your whole profit. Mainnet gets it when it reopens.",
  },
  {
    title: 'Upgrades off the deploy key',
    when: 'next',
    body: 'Right now the key that deployed the program can also upgrade it. In Q1 2027 that power moves off the build machine to its own authority, set up for the post-quantum era.',
  },
  {
    title: 'Play from any chain',
    when: 'next',
    body: "Right now you need SOL on Solana to get in. That's going. Send whatever you already hold, on Ethereum, Base, Arbitrum, Bitcoin, Tron and more, to your own deposit address and it turns up as SOL in your game money. Aurora Intents does the swap on the way in. Taking out runs the same road backwards, so winnings can go home to the chain they came from.",
  },
  {
    title: 'Perps',
    when: 'later',
    body: "Rounds stop ending and roll into one running position. The number everyone watches is your rolling profit, and the market's bluff index: how far the table's calls drift from where the money really sits.",
  },
  {
    title: 'Opinion markets',
    when: 'later',
    body: "Markets where the crowd's money decides the answer. Most of the time people just copy a KOL, because everyone can watch the KOL's side fill up. Here you can't. The real money stays hidden, anyone can fake a crowd by calling one side and betting the other, and a KOL who really moves the room gets called HONEST by everyone, who then take a cut of every win. Following stops paying. Reading starts to.",
  },
  {
    title: 'The crowd gets faces',
    when: 'later',
    body: "The ten players we run today are just numbers. When opinion markets open, each one gets a persona: a name, a face, a take on things. We fund them, so their money is real. They call sides in public like everyone else. Your job is to work out which side each of them is really on.",
  },
  {
    title: 'More markets, more data',
    when: 'later',
    body: "Every market today settles on a number CoinGecko publishes. More of those are coming. So are other data sources, for markets CoinGecko can't answer.",
  },
]

/** Which landing page a path shows. */
export const landingPage = (pathname: string): 'roadmap' | 'litepaper' | 'town' =>
  /^\/roadmap\/?$/.test(pathname) ? 'roadmap' : /^\/litepaper\/?$/.test(pathname) ? 'litepaper' : 'town'
