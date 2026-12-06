// /rpc: the browser's Solana RPC goes through our server, so the Helius key (env HELIUS_API_KEY) never reaches the page.
// Only the calls the app makes are passed on; anything else is refused. Without a key it uses the public RPC that the
// app used before (rpc.magicblock.app/devnet on devnet, the public mainnet node on mainnet).
import { BROWSER_RPC, type Network } from '../src/lib/game.ts'

export const RPC_MAX_BODY = 64 * 1024
export const RPC_MAX_BATCH = 10
/** Exactly what the app's code and the wallet adapter call (usePlayer.ts: balances, parked-shuttle scan, send + confirm). */
export const RPC_METHODS = new Set([
  'getAccountInfo', 'getMultipleAccounts', 'getBalance', 'getProgramAccounts', 'getLatestBlockhash', 'sendTransaction',
  'getSignatureStatuses', 'simulateTransaction', 'getMinimumBalanceForRentExemption', 'getBlockHeight', 'getSlot',
  'getEpochInfo', 'getFeeForMessage', 'isBlockhashValid', 'getTokenAccountBalance', 'getGenesisHash', 'getVersion',
])

export function rpcUpstream(network: Network, key: string | undefined): string {
  return key ? `https://${network === 'mainnet' ? 'mainnet' : 'devnet'}.helius-rpc.com/?api-key=${encodeURIComponent(key)}` : BROWSER_RPC[network]
}

/** Checks a JSON-RPC body from the browser: a single call or a small batch, allowed methods only. */
export function checkRpcBody(raw: string): { ok: true } | { ok: false; error: string } {
  if (raw.length > RPC_MAX_BODY) return { ok: false, error: 'too large' }
  let body: unknown
  try { body = JSON.parse(raw) } catch { return { ok: false, error: 'not JSON' } }
  const calls = Array.isArray(body) ? body : [body]
  if (calls.length === 0 || calls.length > RPC_MAX_BATCH) return { ok: false, error: 'batch size' }
  for (const c of calls) {
    const m = (c as { method?: unknown })?.method
    if (typeof m !== 'string' || !RPC_METHODS.has(m)) return { ok: false, error: `method not allowed: ${String(m).slice(0, 40)}` }
  }
  return { ok: true }
}
