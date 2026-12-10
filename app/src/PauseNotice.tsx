// The network notice, where nobody can miss it: a strip on top of the tables page, a card at the top of the town's hero.
// While mainnet was paused (10 Dec) it said the site runs on devnet; now it says we're back on mainnet.
import { BACK_NOTICE, PAUSE_NOTICE, showBackNotice, showPauseNotice } from './lib/addpause'

export function PauseNotice({ network, variant }: { network: string | undefined; variant: 'strip' | 'card' }) {
  if (showBackNotice(network)) {
    return (
      <div className={`pause-${variant}`} role="status">
        <b>{BACK_NOTICE.lead}</b> {BACK_NOTICE.body}{' '}
        <a href={BACK_NOTICE.why} target="_blank" rel="noreferrer">What happened</a>
      </div>
    )
  }
  if (!showPauseNotice(network)) return null
  return (
    <div className={`pause-${variant}`} role="status">
      <b>{PAUSE_NOTICE.lead}</b>{' '}
      {PAUSE_NOTICE.body} <a href={PAUSE_NOTICE.faucet} target="_blank" rel="noreferrer">faucet.solana.com</a>.{' '}
      <a href={PAUSE_NOTICE.why} target="_blank" rel="noreferrer">What happened</a>
    </div>
  )
}
