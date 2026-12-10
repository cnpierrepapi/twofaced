// Adding money is paused on mainnet (10 Dec 2026). Solana mainnet's rent dropped on 9 Dec and MagicBlock's rollup still
// checks the old rent, so a game account, player record or shuttle made since then never loads on the rollup and the
// money strands. Money already in the game is unaffected. Flip mainnet back to false once MagicBlock ships a fix.
import type { Network } from './game'

export const ADDS_PAUSED: Record<Network, boolean> = { mainnet: true, devnet: false }

export const addsPaused = (network: Network) => ADDS_PAUSED[network]

export const ADDS_PAUSED_NOTE =
  'Adding is paused for now. Solana cut the cost of opening an account on 9 Dec, and the private rollup still expects the old amount, so new money can\'t get into the game. Adds come back once MagicBlock, who run the rollup, ship a fix. Money already in the game isn\'t affected.'

// While mainnet is paused the site runs on devnet (his call, 10 Dec), with a notice on the tables page and the town.
export const MAINNET_PAUSED = true
export const showPauseNotice = (network: string | undefined) => MAINNET_PAUSED && network === 'devnet'
export const PAUSE_NOTICE = {
  lead: "You're on devnet, playing with free test SOL.",
  body: 'Mainnet deposits are paused while MagicBlock fixes a rent bug on their side. Switch your wallet to devnet and grab test SOL at',
  faucet: 'https://faucet.solana.com',
  why: 'https://github.com/cnpierrepapi/twofaced#mainnet-is-paused',
}
