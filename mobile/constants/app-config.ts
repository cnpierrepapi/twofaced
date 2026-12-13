import { SolanaCluster } from '@wallet-ui/react-native-web3js'

// Mainnet (back since 10 Dec 2026 evening, his call): the site and the app run on Solana mainnet. Solana calls go
// through our server's /rpc (the server follows its NETWORK setting; the Helius key stays on the server and the app
// holds no API keys).
export class AppConfig {
  static name = 'TWO FACED'
  static uri = 'https://app.twofaced.fun'
  static networks: SolanaCluster[] = [
    {
      id: 'solana:mainnet',
      label: 'Mainnet',
      url: 'https://app.twofaced.fun/rpc',
    },
  ]
}
