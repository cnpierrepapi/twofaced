<p align="center">
  <img src="docs/banner.png" alt="TWO FACED. Say one thing. Bet another." width="100%">
</p>

<p align="center">
  <a href="#back-on-mainnet"><img src="https://img.shields.io/badge/mainnet-back_live-c6ff3d?style=flat-square&labelColor=08080b" alt="Back live on mainnet"></a>
  <a href="https://app.twofaced.fun"><img src="https://img.shields.io/badge/play_now-Solana_mainnet-c6ff3d?style=flat-square&labelColor=08080b" alt="Play now on Solana mainnet"></a>
  <a href="#on-your-phone"><img src="https://img.shields.io/badge/Android-get_the_app-ffcc4d?style=flat-square&labelColor=08080b&logo=android&logoColor=ffcc4d" alt="Get the Android app"></a>
  <a href="https://twofaced.fun/litepaper"><img src="https://img.shields.io/badge/read-the_litepaper-ff3d8b?style=flat-square&labelColor=08080b" alt="Litepaper"></a>
  <a href="https://x.com/twofaced_fun"><img src="https://img.shields.io/badge/X-@twofaced__fun-f2f0ea?style=flat-square&labelColor=08080b&logo=x&logoColor=f2f0ea" alt="@twofaced_fun on X"></a>
</p>

<a id="back-on-mainnet"></a>
<a id="mainnet-is-paused"></a>

> [!NOTE]
> **We're back on mainnet** and adding money works.
>
> On 9 Dec Solana cut account rent, and MagicBlock's rollup kept checking the old amount, so new accounts got turned away. We caught it with our own test wallets, paused adds and ran on devnet for a day. No real player got caught. MagicBlock [closed the bug](https://github.com/magicblock-labs/magicblock-validator/issues/2035) on 11 Dec. Solana has two more rent cuts coming, so if adds stall again we'll pause and say so here.

# TWO FACED

Say one thing. Bet another.

TWO FACED is a prediction market where lying is allowed. Your call is what you tell the table. Your real bet, the side and the amount, stays sealed until the round is over. So you read the market, and you read the people.

Play on the [web](https://app.twofaced.fun) or [your phone](#on-your-phone). It's a live beta on Solana mainnet. There's also a [litepaper](https://twofaced.fun/litepaper), a [roadmap](https://twofaced.fun/roadmap) and [@twofaced_fun](https://x.com/twofaced_fun).

![The tables on app.twofaced.fun: Crown, Births next 15 min and the Category race, each with its countdown, the calls so far and the last result](docs/tables.png)

[twofaced.fun](https://twofaced.fun) is the front door, a little town where the people at the tables walk around. Tap one to see how honest they've been.

![The town on twofaced.fun: a little 3D city with a signpost for each market and the players walking between them](docs/town.png)

<a id="on-your-phone"></a>

## On your phone

Some rounds are five minutes long. Nobody sits at a desk for that. So bet, lock your phone, and it can buzz you when your round closes. Same tables and same money as the site.

![The Android app: the live tables, placing a bluff, and a market with the LIAR and HONEST buttons](docs/phone.png)

**[Download the APK](https://github.com/cnpierrepapi/twofaced/releases/latest/download/twofaced.apk)** (41 MB, Android 7 and up). What changed is in the [release notes](https://github.com/cnpierrepapi/twofaced/releases/latest).

1. Chrome says the file might be harmful. It says that about any app from outside the Play Store. Tap Download anyway.
2. Open it, let your browser install apps when Android asks, tap Install.
3. Connect your Solana wallet app and sign one message. Don't have one? [Solflare](https://play.google.com/store/apps/details?id=com.solflare.mobile) is one, and Solana Mobile keeps [a list](https://wallets.solanamobile.com) of the others.

It's a beta and the money is real, so start small. We've played mainnet rounds with it on an Android 15 emulator, not on a physical phone yet. If yours does something weird, [tell us](https://x.com/twofaced_fun).

## A round

There are five markets, and CoinGecko settles all of them:

- Births next hour, and Births next 15 min: how many new Solana pools get listed, over or under the line
- The $100 club: how many of the last hour's new pools trade $100 or more during the round
- Crown: the #1 trending Solana pool. Still top 3 five minutes later?
- Category race: Solana memes against AI agents. Whose market cap grows more in 30 minutes?

You pick the side you're really backing, which is sealed. You pick the side you say out loud. And you pick how much.

The bar on each table is the calls, weighted by the real money behind them. Some of that money is pointing the wrong way on purpose. The bar moves two bets at a time so no single bet gives itself away.

When the round closes every real bet comes out at once. Winners split the losing side. The house takes 3% of the winnings, never a stake. If nobody backed the winner, the race ties, or the numbers come in late, everyone gets their bet back.

## Calling people out

Once you're in you get three call-outs. Point at someone and say LIAR or HONEST. Read them right and you take their winnings. Read them wrong and they take yours. Stakes never move.

If a few people read the same player right, they split that profit by the size of their own bets. You can lose your bet and still win a call-out.

HONEST pays the same as LIAR. So a player everyone trusts gets taxed every time they win, and even the honest ones bluff sometimes.

## Reading is a skill, so we measure it

About 60% of calls are honest. Say "honest" every time and you're right 60% of the time, which proves nothing. So the [leaderboard](https://app.twofaced.fun/board) shows read edge: how much better you do than that. Every number comes with a range, and you're ranked by the bottom of it. Ten lucky calls can't beat a long record.

Poker face is the mirror: how often people read you wrong. Every round, bet and call-out is free to download from `/api/export/`.

![The leaderboard: readers ranked by read edge, each with their record, a range bar and an Elo rating](docs/board.png)

## How the hiding works

Bets live on MagicBlock's Private Ephemeral Rollup, a fast side chain inside Intel TDX hardware. While a round is open, only you and the program can read your bet. We can't. At the reveal the program makes the round public, so anyone can check the payouts. The secrecy is only as good as that hardware.

Signing in is one wallet message. It makes your play key, which holds your game money and signs your bets, so there are no wallet popups while you play. Your first add costs about 0.01 SOL to set up your seat. After that each add or take-out costs 0.003 SOL.

<a id="where-the-numbers-come-from"></a>

## How CoinGecko API is used

It runs the game. CoinGecko asks every question and settles every round.

| What we ask CoinGecko | What it decides |
|---|---|
| `/onchain/pools/megafilter`, Solana pools newest first | Both Births markets. We count every new pool, 2,000 to 3,000 an hour |
| the same endpoint with a $100 volume filter | The $100 club |
| `/onchain/networks/solana/trending_pools`, at the open and the close | Crown |
| `/coins/categories`, at the open and the close | Category race |
| `/simple/price` for `seeker` | The dollar price shown next to the SKR tables. It settles nothing |

The over/under line is the median of a market's last six counts plus a half, so a round can't tie.

An hour of launches is more than 100 pages. If one fails we ask for that page again until a deadline. Miss the deadline and the round is refunded.

You don't have to take our word for a result. The exact answer is saved, its sha256 goes on the round and into a Solana memo, and every result has a "check it" link. Recount any of them:

```
cd keeper
npx tsx src/cg/verify.ts https://app.twofaced.fun/proof/<market>/<sha256>.json.gz
```

The API key stays on our server. The site and the app only get the finished numbers, so there's no key in the APK. CoinGecko is credited wherever its data shows up.

The code is in [`keeper/src/cg/`](keeper/src/cg): [`census.ts`](keeper/src/cg/census.ts) counts pools, [`crown.ts`](keeper/src/cg/crown.ts) and [`race.ts`](keeper/src/cg/race.ts) read theirs, [`snapshot.ts`](keeper/src/cg/snapshot.ts) seals the answer.

## How Solana Mobile is used

The app is native Android (Expo and React Native), started from Solana Mobile's `expo-web3js-minimal` template.

Your wallet app does three things through Mobile Wallet Adapter: connects, signs the message that makes your play key, and signs a plain transfer when you add money. Bets and call-outs use the play key, kept in Android's encrypted storage, so you never leave a five minute round to approve something.

Wallets show TWO FACED as verified, because the site vouches for the app's signing certificate. And 20 of the tables are played in SKR, Solana Mobile's own token.

The code: [`usePhonePlayer.ts`](mobile/src/player/usePhonePlayer.ts) is the wallet, [`engine.ts`](mobile/src/player/engine.ts) the play key and the money, [`useRoundAlerts.ts`](mobile/src/live/useRoundAlerts.ts) the notifications, [`assetlinks.ts`](app/server/assetlinks.ts) the verified link.

## What was built since 1 December

All of it. The first commit is from 3 December.

- 3 to 5 Dec: the program and its tests, the keeper, the site, the town
- 6 to 7 Dec: every market moves to CoinGecko data, with the proof trail. Mainnet opens
- 7 to 10 Dec: the crowd, market pages, share cards, SKR tables
- 9 to 13 Dec: the Android app

## Under the hood

```mermaid
flowchart TB
  CG[("CoinGecko API + GeckoTerminal")]

  subgraph players["Players"]
    direction LR
    W["Your wallet<br/>browser or phone app"] -- "signs once,<br/>sends SOL" --> PK["Your play key"]
    C["The crowd<br/>ten players we run"]
  end

  subgraph railway["Railway"]
    direction LR
    K["Keeper<br/>runs every round"]
    WEB["Web server<br/>site, live feed, stats, proof files"]
  end

  subgraph per["MagicBlock Private Ephemeral Rollup, inside Intel TDX"]
    direction LR
    T["40 tables, SOL and SKR<br/>calls are public"]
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

The keeper runs each round: it opens a table, reads CoinGecko at fixed times, reports the number and pays everyone out. The program applies the rule and decides who won.

```
program/   the Anchor program: rounds, sealed bets, call-outs, payouts
keeper/    the service that runs the rounds and reads CoinGecko. src/crowd/ is ten players
           we fund and run, so there's always someone at the table to read
app/       the site (Vite + React), the town (three.js) and the web server
mobile/    the Android app. It shares the site's game code in app/src/lib
```

Program id, mainnet and devnet: `4x7HRa1MZNWkzS7dK1TW9DcJUntCyTHVrXFfWUNvXL2p`

## Running it

You need Node 22 or newer. Each part stands alone and starts from the main folder.

The site, showing the real tables. No keys needed:

```
cp .env.example .env
cd app
npm install
npm run build
npm test                 # 294 tests
node --env-file=../.env --import tsx server/index.ts      # http://localhost:8080
```

The keeper. Its tests run without keys. Running real rounds takes the two keys in `.env.example`:

```
cd keeper
npm install
npm test                 # 140 tests
```

The phone app, with the Android SDK, JDK 17 and an emulator or a phone plugged in:

```
cd mobile
npm install
npm test                 # 60 tests
npx expo run:android
```

On an emulator, install Solana Mobile's [Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter) to sign with.

The program, with Rust, Solana CLI 3.1 and Anchor 1.0.2 on Linux, macOS or WSL:

```
cd program
anchor build --ignore-keys       # the next tests run against this build
cargo test                       # 25 tests: the settlement maths
cd tests-magicsvm-rs
cargo test                       # 74 tests: whole rounds on a simulated rollup
```

## Status

Mainnet opened on 7 December with 20 SOL tables. 20 SKR tables came on the 10th and the Android app on the 13th. USDC tables run on devnet and come to mainnet next. Built for the Solana Foundation Perps and Prediction Markets hackathon. The Android app is our entry for [Long Tail](https://superteam.fun/earn/hackathon/long-tail), the CoinGecko API one.
