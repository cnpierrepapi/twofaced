// "See it on chain": the Solana explorer page for a transaction (rollup ones point the explorer at MagicBlock's node).
import { ENDPOINTS, type Network } from '../../../app/src/lib/game.ts'

export function explorerLink(sig: string, network: Network, rollup: boolean): string {
  const cluster = network === 'mainnet' ? '' : '?cluster=devnet'
  if (!rollup) return `https://explorer.solana.com/tx/${sig}${cluster}`
  return `https://explorer.solana.com/tx/${sig}?cluster=custom&customUrl=${encodeURIComponent(ENDPOINTS[network].tee)}`
}
