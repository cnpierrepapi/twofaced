<p align="center">
  <img src="docs/banner.png" alt="TWO FACED. Say one thing. Bet another." width="100%">
</p>

<p align="center">
  <a href="#mainnet-is-paused"><img src="https://img.shields.io/badge/mainnet_deposits-paused-ffcc4d?style=flat-square&labelColor=08080b" alt="Mainnet deposits paused"></a>
  <a href="https://app.twofaced.fun"><img src="https://img.shields.io/badge/play_now-Solana_devnet-c6ff3d?style=flat-square&labelColor=08080b" alt="Play now on Solana devnet"></a>
  <a href="https://twofaced.fun/litepaper"><img src="https://img.shields.io/badge/read-the_litepaper-ff3d8b?style=flat-square&labelColor=08080b" alt="Litepaper"></a>
  <a href="https://x.com/twofaced_fun"><img src="https://img.shields.io/badge/X-@twofaced__fun-f2f0ea?style=flat-square&labelColor=08080b&logo=x&logoColor=f2f0ea" alt="@twofaced_fun on X"></a>
</p>

<a id="mainnet-is-paused"></a>

> [!WARNING]
> **Judges, read this first: mainnet deposits are paused, and [app.twofaced.fun](https://app.twofaced.fun) is running on devnet so you can play for free.**
>
> On 9 Dec Solana cut the rent every new account has to hold, roughly in half. MagicBlock's mainnet TEE, the private rollup our tables run on, still checks the old amount. So every account made since the 9th gets turned away at the door. A new player's first deposit lands on Solana and never shows up in the game. Their engine says it straight out: `InsufficientFundsForRent`. Accounts made before the 9th still play fine, which is why the mainnet crowd keeps betting.
>
> We've reported it with the full evidence ([magicblock-validator#2035](https://github.com/magicblock-labs/magicblock-validator/issues/2035)) and we're in contact with MagicBlock to get it fixed. No real player got caught. We found it with our own test wallets and paused adding on mainnet the same morning.
>
> The exact same flow works on devnet today. Same markets, same CoinGecko settlement, same program plus one rule we shipped there on 10 Dec: call-outs now take the whole profit (mainnet gets it when it reopens). So until MagicBlock ships the fix, the tables live there.
>
> To play: switch your wallet to devnet (Phantom: Settings, Developer Settings, Testnet Mode), grab free SOL at [faucet.solana.com](https://faucet.solana.com), then open [app.twofaced.fun](https://app.twofaced.fun) and press Add.

# TWO FACED

Say one thing. Bet another.

TWO FACED is a prediction market where lying is allowed. Every bet has two halves. Your call is what you tell the table. Your real bet, the side and the amount, is where your money actually goes, and it stays sealed until the round is over.

So you get to do two things. Call the market. And read the people around you.

Live beta: [twofaced.fun](https://twofaced.fun) (the town) and [app.twofaced.fun](https://app.twofaced.fun) (the tables), on devnet while mainnet deposits are paused ([why](#mainnet-is-paused)). Also: [litepaper](https://twofaced.fun/litepaper), [roadmap](https://twofaced.fun/roadmap), [@twofaced_fun](https://x.com/twofaced_fun).

![The tables on app.twofaced.fun: Crown, Births next 15 min and the Category race, each with its countdown, the calls so far and the last result](docs/tables.png)

The town is the front door. Everyone walking around it is a real player at the tables right now, and you can tap one to see how honest they've been.

![The town on twofaced.fun: a little 3D city with a signpost for each market and the players walking between them](docs/town.png)

## A round

There are five markets, and CoinGecko settles every one of them. None of them is a price, so a price feed can't settle them and you can't just copy a chart.

- Births next hour: how many new Solana pools CoinGecko lists during the hour, over or under the line
- Births next 15 min: the same count over 15 minutes
- The $100 club: of the pools born in the hour before the round opened, how many trade $100 or more during it
- Crown: GeckoTerminal's #1 trending Solana pool when the round opens. Still in the top 3 when it closes, five minutes later?
- Category race: Solana memes against AI agents. Whose market cap grows more, in percent, during the 30-minute round

Each market runs on its own clock, from a round every 5 minutes (Crown) to one an hour. Betting is open the whole round, and the result comes the moment it closes. The next round opens right then. The line on an over/under round is the median of that market's last six results plus a half, so a round can't tie.

When you join you pick three times. The side you're really backing, sealed. The side you say out loud. And how much. Call and real side can match or not. That's the whole trick.

The bar on each table is built from the calls, weighted by the real money behind each one. It moves two bets at a time so no single bet gives itself away. So it's real money, some of it pointing the wrong way on purpose. Think of a poker table where everyone is talking and some of them are lying about their hand.

When the round closes the result comes in, and every real bet comes out at once. Winners split the losing side. The house takes 3% of what the winners win, never a stake, so a winner always walks away with at least their stake. If nobody had money on the winning side, the race ends dead even, or the numbers come in late, the round is void and everyone gets their bet back.

## Calling people out

Once you have a bet in, you can point at up to three other players and say LIAR or HONEST.

Read someone right and you take a cut of their winnings. Read them wrong and they take a cut of yours. Only winnings move, never anyone's stake. Calling someone honest pays the same way as calling them a liar, which is what makes it worth doing. A player everyone reads as HONEST gets taxed every time they win, so even the honest ones bluff sometimes.

A few details that matter:

- if several people read the same player right, they split that player's profit by the size of their own bets
- your own bet doesn't cap what you take. Lose your bet, read someone right, and you still split their whole profit by bet size. That's live on devnet since 10 Dec; mainnet still caps each share at what you made yourself until it reopens
- call-outs are public the second you make them, and they close when the round closes

## Reading is a skill, so we measure it

Being right 60% of the time sounds good. It isn't, if 60% of calls are honest anyway. Someone who says "honest" to every single person gets that for free.

So the stats pages don't show raw accuracy as the headline. They show read edge: how often your call-outs were right, minus what a no-skill player would score by always giving the most common answer. Every number comes with a range of where your real skill probably sits (95% Wilson intervals), and below 10 call-outs you get a count instead of a number. The leaderboard ranks by the bottom of the range, so ten lucky calls can't beat a long good record.

There's a mirror stat too. Poker face is how often the people reading you got it wrong, against how often readers miss in general. And every call-out counts as a duel for two ratings, one for reading and one for your poker face, Elo style, starting at 1200.

Money gets split three ways: what the rounds paid you, what your call-outs won or lost, and what other people's call-outs on you won or lost. A good bettor and a good reader aren't always the same person, and the numbers show which one you are.

Pages: [/board](https://app.twofaced.fun/board), `/p/<wallet>` for a player, `/r/<slot>/<round>` for a round. Every revealed round, bet and call-out is free to download as CSV or JSON from `/api/export/`.

![The leaderboard: readers ranked by read edge, each with their record, a range bar and an Elo rating](docs/board.png)

The headline only names a reader once even the low end of their range beats the bar. Until then it says nobody has proven it. Yet.

## How the hiding works

Bets live on MagicBlock's Private Ephemeral Rollup. It's a fast side chain running inside Intel TDX hardware, a sealed box that runs the code and won't let its operator look inside. Each account decides who's allowed to read it. While a round is open your bet is readable by you and the program, and that's it. We can't see it either. At the reveal the program flips the round's accounts from private to public, so anyone can check the payouts.

Worth saying plainly: the privacy rests on the TDX hardware doing its job. If that's broken, the bets aren't secret.

Signing in is one wallet message. That signature makes your play key, a game key that holds your game money and signs your bets, so betting and calling people out never open a wallet popup. Same wallet, same play key, every time. Your wallet only ever sends it plain transfers, and "Send it all to my wallet" empties it back out.

Money in and out: your first add goes straight into the game, with a one-time set-up of about 0.01 SOL (mostly Solana rent for your seat and game account; anything not used stays in your play key). After that, adds and take-outs ride MagicBlock's shuttle at 0.003 SOL each way.

## Where the numbers come from

The keeper asks CoinGecko once, at a fixed time, and keeps the exact answer it got. That file gets a sha256 fingerprint. The fingerprint goes on the round, and every 10 minutes a batch of them goes into a Solana memo. Every result on the site has a "check it" link to its file.

CoinGecko is trusted. The keeper isn't, it's checkable. Recount any result yourself:

```
cd keeper
npx tsx src/cg/verify.ts https://app.twofaced.fun/proof/<market>/<sha256>.json.gz
```

It checks the file against its fingerprint and recounts the number with the same rules the keeper uses. The keeper only reports numbers. The program applies the rule and decides who won.

## Under the hood

```mermaid
flowchart TB
  CG[("CoinGecko API + GeckoTerminal")]

  subgraph players["Players"]
    direction LR
    W["Your wallet"] -- "signs once,<br/>sends SOL" --> PK["Your play key"]
    C["The crowd<br/>ten players we run"]
  end

  subgraph railway["Railway"]
    direction LR
    K["Keeper<br/>runs every round"]
    WEB["Web server<br/>site, live feed, stats, proof files"]
  end

  subgraph per["MagicBlock Private Ephemeral Rollup, inside Intel TDX"]
    direction LR
    T["20 tables<br/>calls are public"]
    B["Sealed bets<br/>only you read yours"]
    G["Game money<br/>+ player records"]
  end

  subgraph sol["Solana mainnet"]
    direction LR
    P["TWO FACED program<br/>delegated to the rollup"]
    SH["Shuttle<br/>money in and out"]
    M["Proof memo<br/>every 10 min"]
  end

  PK -- "bets + call-outs,<br/>no popups" --> T
  C -- "bets + call-outs" --> T
  T --- B
  CG -- "the numbers" --> K
  K -- "open, lock, settle, pay" --> T
  K -- "fingerprints" --> M
  PK -- "adds, take-outs" --> SH
  SH <--> G
  T -- "tables + reveals" --> WEB
```

One round, start to end:

1. The keeper opens a table on the rollup. For over/under markets it sets the line from that market's last six CoinGecko results. For Crown it names the champion (the #1 pool right then); for the race it reads both market caps.
2. You bet from your play key. The call goes on the public table. The real side and amount go into a bet account that only you and the program can read.
3. Call-outs land on the table the second you make them.
4. The round closes. The keeper asks CoinGecko, saves the exact answer, and puts the file's sha256 on the round. Every 10 minutes the new fingerprints go into one Solana memo.
5. The program settles: winners split the losing side, call-outs move profit, 3% of the winnings goes to the treasury. Then it makes that round's bets public. That's the reveal.
6. The keeper pays everyone out on the rollup. Your winnings sit in your game money until you take them out through the shuttle.

The rollup is why this works at all. Solana accounts are public, so a sealed bet can't live there. The rollup runs the same program inside TDX hardware with per-account read rules, and it's fast enough that a table can run a round every five minutes. Open your bet in an explorer and you get "success" and nothing else. No instructions, no logs, no accounts. That's the privacy doing its job. Call-outs are a different story: they're meant to be public, so a call-out shows its accounts and logs like any normal transaction.

## What's in here

```
program/   Anchor program: rounds, sealed bets, call-outs, settlement, payouts, profiles
           settlement maths unit tests (23) + tests-magicsvm-rs/ (74), written before the code
keeper/    Node service on Railway: opens, locks, settles and pays out every round, reads
           CoinGecko and seals the snapshots, posts the proof memos, sends Telegram alerts
           when something is actually wrong
           src/crowd/ is the crowd: ten players we fund and run as their own service, so a
           table always has someone on it to read
app/       Vite + React. src/ is the tables, src/landing/ is the three.js town,
           server/ is the Node server (live feed, history in SQLite, stats API, proof files,
           link previews)
```

Program id (mainnet and devnet): `4x7HRa1MZNWkzS7dK1TW9DcJUntCyTHVrXFfWUNvXL2p`

## Running it

You need Node 22 or newer.

```
cd app
npm install
npm run build
npm test          # 180 tests: play key money maths, stats, history store, API, routing, hostile requests
npm start         # serves the built app and the live feed on :8080
```

```
cd keeper
npm install
npm test          # 99 tests: round decisions, CoinGecko counts and proofs, the watcher, alerts, the crowd's rules
```

The keeper needs a keeper key, a CoinGecko key and the network config to actually run rounds, so locally you'll mostly run its tests. The program tests run with `cargo test` inside `program/tests-magicsvm-rs` and need the Solana toolchain.

## Status

Built for the Solana Foundation Perps and Prediction Markets hackathon (December 2026). The mainnet live beta opened on 7 December with 20 SOL tables: the five markets, four tables each. USDC tables already run on devnet and come to mainnet next. Perps and opinion markets come later, on the same trick: a public claim, a hidden action, then the reveal.
