# TWO FACED

A prediction market where you're allowed to lie.

Every market is a short price question, like "SOL above $75 at 8pm?". It settles itself off a live price feed. When you bet, you post a public call, YES or NO. The call can be a bluff. Your real side and how much you put on it stay hidden.

So the YES/NO split everyone sees is made of calls, weighted by the real money behind them. It's real money. Some of it is pointing the wrong way on purpose.

When the market settles, the real bets come out. Winners split the pot. And every call gets checked against the bet behind it, which feeds your Face Value: how often you actually meant what you said.

Think poker, except the table is a price chart and everyone can see you talking.

## How the hiding works

Bets live on a MagicBlock Private Ephemeral Rollup. That's a fast side-chain running inside secure hardware (Intel TDX), where each account decides who's allowed to read it. Your bet is readable by nobody until the reveal, us included. The program can still settle it. Prices come from MagicBlock's Pyth Lazer feeds, which update inside the same rollup.

What stays public: that your wallet bet in a market. What doesn't: which side, and how much.

## Status

Early. Being built for the Solana Foundation Perps and Prediction Markets hackathon, closing 8 Dec 2026. Expect things to move around.

## Layout

```
program/   Anchor program (markets, hidden bets, reveal, payouts)
app/       web app
keeper/    opens rounds and settles them when the price lands
```
