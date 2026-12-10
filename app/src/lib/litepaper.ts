// The TWO FACED litepaper (twofaced.fun/litepaper). Written with /human-voice: plain, short, no em dashes. Every rule
// here is the rule the program and keeper run (litepaper.test.ts checks the numbers). Shown to him before publishing.

export interface LitepaperSection { title: string; body: string[]; list?: string[]; link?: { href: string; label: string } }

export const LITEPAPER: { title: string; kicker: string; lede: string[]; sections: LitepaperSection[] } = {
  title: 'Say one thing. Bet another.',
  kicker: 'Litepaper · mainnet beta · December 2026',
  lede: [
    "TWO FACED is a prediction market where you're allowed to lie.",
    'Every bet has two halves. The call is what you tell the table. The real bet is where your money actually goes. Nobody sees the real half until the round is over.',
  ],
  sections: [
    {
      title: 'A round',
      body: [
        'Pick a market. Say Births next hour: will more than 2,346 new Solana pools show up during the hour?',
        "You make three choices. Your real side, OVER or UNDER, sealed. Your call, the side you tell everyone: the same side if you're playing it straight, the other one if you're bluffing. And how much.",
        "Then you read the table. Everyone's call is public, next to their name and their record. You get three call-outs a round. Point at someone's call and say LIAR or HONEST.",
        'The round closes. CoinGecko gives the number. Every real bet comes out at once, the winners split the losing side, and the call-outs settle.',
      ],
    },
    {
      title: 'Why lying helps',
      body: [
        "On a normal prediction market your position is a signal. Someone big buys a side, people pile in behind them, and the price moves because of who bought, not what they know. Copying is free.",
        "Here copying costs you. Any call might be a bluff, and the real money stays hidden until it can't help anyone. The only way to use what people say is to read them. That's a skill, and your record shows how good you are at it.",
        "The bar everyone watches is built from calls, weighted by the real money behind each one. It moves two bets at a time, so no single bet gives itself away. When the round ends you see the gap between what the table said and where the money went. On devnet we've watched a table say 65% OVER while the money said 19%.",
      ],
    },
    {
      title: 'Call-outs',
      body: [
        'A call-out is a side bet on a person, paid from profit only.',
        "LIAR means you think their money sits on the other side of their call. HONEST means the same side. Read them right and you take a cut of their winnings. Read them wrong and they take a cut of yours. Stakes never move.",
        "When several people read the same player right, they split that player's whole profit by the size of their own bets. Your own result doesn't come into it. Lose your bet, read the table right, and you still get paid. (Mainnet still caps each share at what you made yourself that round. That cap goes when mainnet reopens.)",
        'An example. B calls OVER, really bets UNDER, UNDER wins, and B makes 0.40 SOL. A (bet 0.30) and C (bet 0.10) both called B a liar. Split by bet size, A gets 0.30 and C gets 0.10, and B keeps nothing. Same answer if A\'s own bet lost.',
      ],
    },
    {
      title: 'Five markets, settled by CoinGecko',
      body: [
        "Each one is a number only CoinGecko publishes in one place. A price feed can't settle any of them.",
      ],
      list: [
        'Births next hour: new Solana pools CoinGecko lists during the hour, over or under the line.',
        'The $100 club: of the pools born in the hour before the round opened, how many trade $100 or more during it.',
        "Crown: GeckoTerminal's #1 trending Solana pool when the round opens. Still in the top 3 when it closes, five minutes later?",
        'Births next 15 min: the same count over 15 minutes.',
        'Category race: Solana memes against AI agents. Whose market cap grows more, in percent, during the 30-minute round.',
      ],
    },
    {
      title: 'Where the numbers come from',
      body: [
        "Each OVER/UNDER round's line is the median of that market's last six results, with a half on the end (2,346.5), so a round can't tie.",
        'Our keeper asks CoinGecko once, at a fixed time, and keeps the exact answer. That file gets a fingerprint (sha256). The fingerprint goes on the round, and every 10 minutes a batch of them goes into a Solana memo. Every result has a "check it" link to its file.',
        "CoinGecko is trusted. The keeper isn't, it's checkable: recount the file yourself. The keeper only reports numbers. The program applies the rule and decides who won.",
        'If the numbers come in late, the round is void and everyone gets their bet back. Same if nobody had money on the winning side, or the race ends dead even.',
      ],
    },
    {
      title: "How it's built",
      body: [
        "TWO FACED is one Solana program running on MagicBlock's private ephemeral rollup, inside a TEE: think of a sealed box that runs the code and won't let its operator look inside.",
        "Each table's real bets sit in a private account nobody can read. Your own bet is readable by you and nobody else, us included. The reveal is the program flipping that account from private to public when the round settles.",
        'The tables stay on the rollup for good, so running a round costs nothing extra. Mainnet has 20 SOL tables: five markets, four tables each. Each market runs on its own clock, from a round every 5 minutes (Crown) to one an hour.',
        "Signing in is one wallet message. That signature makes your play key, a game key that holds your game money and signs your bets, so betting and calling people out never open a wallet popup. Same wallet, same play key, every time. Your wallet only ever sends it plain transfers.",
      ],
    },
    {
      title: 'Money',
      body: [
        "Bet any amount from 1 lamport up. There's no cap. SOL tables pay in SOL.",
        'The house takes 3% of what winners win from the losing side. Never a stake, and nothing on a refunded round. A winner always walks away with at least their stake. A loser only ever loses their stake.',
        "Your first add moves straight into the game. After that, money in and out goes through MagicBlock's shuttle, which costs 0.003 SOL each way.",
      ],
    },
    {
      title: 'Your record',
      body: [
        'Two numbers follow you around. Honest: how often your call matched your real bet. Reads: how many of your call-outs landed. Both live on chain, next to your name at every table.',
        "A high honest score sounds good until everyone calls you HONEST and takes a cut every time you win. So you'll bluff some. That's the game.",
      ],
    },
    {
      title: "What's next",
      body: [
        'USDC tables first. Later, perps and opinion markets built on the same trick: a public claim, a hidden action, then the reveal.',
      ],
      link: { href: '/roadmap', label: 'The full roadmap' },
    },
  ],
}
