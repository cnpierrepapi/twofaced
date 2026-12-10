// Network labels (his order 7 Dec evening): mainnet is a "live beta", shown wherever the network tag is visible:
// the app's top bar, the landing's live strip and the landing hero tag. Mainnet has SOL and SKR tables (USDC = roadmap).

export const netTag = (network: string | undefined) => (network === 'mainnet' ? 'LIVE BETA' : 'DEVNET')

/** The hero tag in two parts, so the "live beta" part can stay on one line on phones. */
export const heroTagParts = (network: string | undefined): [string, string | null] =>
  ['The first bluffing prediction market', network === 'mainnet' ? 'live beta' : null]

export const X_URL = 'https://x.com/twofaced_fun'

export const heroTag = (network: string | undefined) =>
  network === 'mainnet' ? 'The first bluffing prediction market · live beta' : 'The first bluffing prediction market'

export const stakeLine = (network: string | undefined) =>
  network === 'mainnet' ? 'Any amount, no cap. SOL tables pay in SOL, SKR tables in SKR.' : 'Any amount, no cap. SOL tables pay in SOL, USDC tables in USDC.'
