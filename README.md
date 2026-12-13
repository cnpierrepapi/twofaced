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
> **We're back on mainnet.** [app.twofaced.fun](https://app.twofaced.fun) runs on Solana mainnet again and adding money works.
>
> What happened: on 9 Dec Solana cut the rent every new account has to hold, roughly in half. MagicBlock's mainnet TEE, the private rollup our tables run on, reads the rent once when it starts and kept checking the old amount. So every account made after the 9th got turned away at the door with `InsufficientFundsForRent`. A new player's first deposit would land on Solana and never show up in the game. We caught it with our own test wallets, paused adds that morning and ran the tables on devnet for the day. No real player got caught.
>
> The TEE reads the new rent now. Before reopening we checked the accounts that were stuck. They load. And the 0.005 SOL one of our crowd wallets had stuck halfway landed in its seat.
>
> MagicBlock closed the bug on 11 Dec ([magicblock-validator#2035](https://github.com/magicblock-labs/magicblock-validator/issues/2035)). They synced their nodes with Solana the day before. Solana has two more rent cuts coming though, so if adds stall again we pause the same way and say so here.
>
> One rule changed while we were away: call-outs take the whole profit now, on mainnet too.

# TWO FACED

Say one thing. Bet another.

TWO FACED is a prediction market where lying is allowed. Every bet has two halves. Your call is what you tell the table. Your real bet, the side and the amount, is where your money actually goes, and it stays sealed until the round is over.

So you get to do two things. Call the market. And read the people around you.

Live beta: [twofaced.fun](https://twofaced.fun) (the town), [app.twofaced.fun](https://app.twofaced.fun) (the tables) and an [Android app](#on-your-phone), all on Solana mainnet. We spent 10 Dec on devnet while mainnet adds were stuck ([what happened](#back-on-mainnet)). Also: [litepaper](https://twofaced.fun/litepaper), [roadmap](https://twofaced.fun/roadmap), [@twofaced_fun](https://x.com/twofaced_fun).

![The tables on app.twofaced.fun: Crown, Births next 15 min and the Category race, each with its countdown, the calls so far and the last result](docs/tables.png)

The town is the front door. Everyone walking around it is a real player at the tables right now, and you can tap one to see how honest they've been.

![The town on twofaced.fun: a little 3D city with a signpost for each market and the players walking between them](docs/town.png)

<a id="on-your-phone"></a>

## On your phone

There's an Android app now. Same tables, same money, same players. It opens straight on the live rounds, and placing a bluff is one panel that slides up from the bottom.

![The Android app: the live tables, placing a bluff, and a market with the LIAR and HONEST buttons](docs/phone.png)

**[Download the APK](https://github.com/cnpierrepapi/twofaced/releases/latest/download/twofaced.apk)** (41 MB, Android 7 and up), or see the [release notes](https://github.com/cnpierrepapi/twofaced/releases/latest).

1. Chrome will say the file might be harmful. It says that about any app file from outside the Play Store. Tap Download anyway.
2. Open the file. Android asks if your browser can install apps. Allow it and tap Install.
3. Have a Solana wallet app on the same phone. The app talks to it through Solana Mobile's Mobile Wallet Adapter.
4. Connect, sign one message, and you're at the tables.

It can also tell you when a round you bet in closes. Your phone sets that one by itself, so there's no push server and we never see it.

Straight up: it's a beta. We've played real mainnet rounds with it on an Android 15 emulator, and not on a physical phone yet. The money is real, so start small. If something breaks on yours, [tell us](https://x.com/twofaced_fun).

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

Read someone right and you take their winnings. Read them wrong and they take yours. Only winnings move, never anyone's stake. Calling someone honest pays the same way as calling them a liar, which is what makes it worth doing. A player everyone reads as HONEST gets taxed every time they win, so even the honest ones bluff sometimes.

A few details that matter:

- if several people read the same player right, they split that player's profit by the size of their own bets
- your own bet doesn't cap what you take. Lose your bet, read someone right, and you still split their whole profit by bet size. Live since 10 Dec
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

## How CoinGecko API is used

It runs the game. CoinGecko's API asks every question and settles every round. Take it out and there's nothing to bet on, because no price feed knows how many Solana pools were born in the last hour.

| What we ask CoinGecko | What it decides |
|---|---|
| `/onchain/pools/megafilter`, Solana pools newest first, page by page until the window is covered | Births next hour, Births next 15 min. We count them all, around 3,000 pools in an hour |
| the same endpoint with a $100 volume filter and an age band | The $100 club |
| `/onchain/networks/solana/trending_pools` with `duration=5m`, at the open and again at the close | Crown. The #1 pool is the champion, then we look for it in the top 3 |
| `/coins/categories`, market caps of `solana-meme-coins` and `ai-agents`, at both ends of the round | Category race |
| `/simple/price` for `seeker` | The dollar price next to the SKR tables. Display only, it settles nothing |

The over/under lines come from CoinGecko too. Each one is the median of that market's last six counts, plus a half.

Counting a whole hour of launches is about 150 pages. If one page fails we ask for that page again and keep the rest, and every read has a deadline. If CoinGecko can't answer in time the round is void and everyone gets their bet back. That has happened, on 11 Dec, and the refunds went out on their own.

Every answer that settles a round gets saved, fingerprinted and linked ([above](#where-the-numbers-come-from)). So you're not taking our word for what CoinGecko said.

The key lives on the keeper and nowhere else. The site and the phone app get the finished numbers from our server, so there's no CoinGecko key in the APK to dig out. Wherever the data shows up, on the site, in the app and on round pages, it says Powered by CoinGecko API and links back.

In the code: [`keeper/src/cg/`](keeper/src/cg) does all the reading ([`census.ts`](keeper/src/cg/census.ts) counts, [`crown.ts`](keeper/src/cg/crown.ts), [`race.ts`](keeper/src/cg/race.ts), [`prices.ts`](keeper/src/cg/prices.ts)), [`snapshot.ts`](keeper/src/cg/snapshot.ts) seals it, [`verify.ts`](keeper/src/cg/verify.ts) lets you check us.

## How Solana Mobile is used

The app is native Android, Expo and React Native. It started from Solana Mobile's `expo-web3js-minimal` template (`npx solana-mobile create`) and everything past the wallet wiring is ours.

Your wallet app does three jobs, all through Mobile Wallet Adapter:

- connect, so we know your address
- sign one message. That signature makes your play key, the same one you'd get on the site
- sign a plain transfer when you add money

That's it. Bets and call-outs are signed by the play key, so you're never bounced out to the wallet in the middle of a five minute round. The play key sits in Android's encrypted storage. Reopen the app and you're still at the table.

The wallet can tell it's really us. The site publishes a [link file](https://app.twofaced.fun/.well-known/assetlinks.json) with the app's signing certificate, so Mobile Wallet Adapter shows TWO FACED as verified.

There are 20 tables played in SKR, Solana Mobile's own token, on mainnet. Same five markets. Bet SKR, win SKR.

And the part a browser tab is bad at: your phone tells you when a round you bet in closes. Tap it and you land on that round, with who was lying.

In the code: [`usePhonePlayer.ts`](mobile/src/player/usePhonePlayer.ts) is the wallet part, [`engine.ts`](mobile/src/player/engine.ts) the play key and the money, [`useRoundAlerts.ts`](mobile/src/live/useRoundAlerts.ts) the notifications, [`assetlinks.ts`](app/server/assetlinks.ts) the link file.

No Seeker? An Android emulator with Solana Mobile's [Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter) runs the whole thing.

## What was built since 1 December

All of it. The first commit is from 3 December.

- 3 to 5 Dec: the program, its settlement maths and tests, the keeper, the site, the town
- 6 to 7 Dec: the markets move to CoinGecko data, with the proof trail. Mainnet opens that night
- 7 to 10 Dec: the crowd, market pages, share cards, the SKR tables
- 9 to 13 Dec: the Android app, from an empty template to the release you can download

The code this stands on isn't ours: Anchor, MagicBlock's rollup and SDK, three.js, Expo and Solana Mobile's template.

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
mobile/    The Android app. Expo + React Native, Mobile Wallet Adapter for the wallet, and the play
           key kept in Android's encrypted storage. It runs the same game code as the site
           (app/src/lib), so the rules and the money maths are written once
```

Program id (mainnet and devnet): `4x7HRa1MZNWkzS7dK1TW9DcJUntCyTHVrXFfWUNvXL2p`

## Running it

You need Node 22 or newer.

```
cd app
npm install
npm run build
npm test          # 266 tests: play key money maths, stats, history store, API, routing, hostile requests
npm start         # serves the built app and the live feed on :8080
```

Want it showing the real tables? Copy [`.env.example`](.env.example) to `.env` in the main folder and start it like this instead. It works with no keys filled in:

```
node --env-file=../.env --import tsx server/index.ts
```

```
cd keeper
npm install
npm test          # 140 tests: round decisions, CoinGecko counts and proofs, the watcher, alerts, the crowd's rules
```

```
cd mobile
npm install
npm test                      # 57 tests: the player engine on a fake chain, the live feed, the bet box, notifications
npx expo run:android          # needs the Android SDK and JDK 17, builds it onto your phone or emulator
```

No keys needed for the app. It reaches Solana through our server, so there's nothing secret inside the APK. To try it on an emulator you'll want a wallet that speaks Mobile Wallet Adapter. Solana Mobile's [fake wallet](https://github.com/solana-mobile/mobile-wallet-adapter) does the job.

The keeper needs a keeper key and a CoinGecko key to actually run rounds (both are in `.env.example`), so locally you'll mostly run its tests. The program tests run with `cargo test` inside `program/tests-magicsvm-rs` and need the Solana toolchain.

## Status

Built for the Solana Foundation Perps and Prediction Markets hackathon (December 2026). The mainnet live beta opened on 7 December with 20 SOL tables: the five markets, four tables each. 20 SKR tables joined on the 10th and the Android app on the 13th. USDC tables already run on devnet and come to mainnet next. Perps and opinion markets come later, on the same trick: a public claim, a hidden action, then the reveal.
