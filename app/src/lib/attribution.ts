// The CoinGecko credit shown next to market data (web and phone). One of CoinGecko's approved lines, linked, right by
// the data it covers (brand.coingecko.com/resources/attribution-guide). "Powered by CoinGecko API" because our markets
// use both CoinGecko and on-chain pool data, all of it fetched through the CoinGecko API.
export const CG_ATTRIBUTION = {
  lead: 'Powered by ',
  link: 'CoinGecko API',
  url: 'https://www.coingecko.com/en/api/?utm_source=twofaced&utm_medium=referral',
} as const
