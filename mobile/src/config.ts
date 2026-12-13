// Where the app's backend lives. The TWO FACED server streams the live tables and relays Solana requests, so no API
// key ever sits in the app. Mainnet since 10 Dec evening (his call: back on mainnet, SOL + SKR tables), same as the site.
export const SERVER = 'https://app.twofaced.fun'
export const NET: 'devnet' | 'mainnet' = 'mainnet'
/** Lab builds (CI) also carry the A/B/C test bench; the app judges and players install never does. */
export const LAB = process.env.EXPO_PUBLIC_LAB === '1'
