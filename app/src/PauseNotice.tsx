// Mainnet is paused (MagicBlock's mainnet rollup still uses the pre-9 Dec rent), so the site runs on devnet. This says so
// where nobody can miss it: a strip on top of the tables page, a card at the top of the town's hero.
import { PAUSE_NOTICE, showPauseNotice } from './lib/addpause'

export function PauseNotice({ network, variant }: { network: string | undefined; variant: 'strip' | 'card' }) {
  if (!showPauseNotice(network)) return null
  return (
    <div className={`pause-${variant}`} role="status">
      <b>{PAUSE_NOTICE.lead}</b>{' '}
      {PAUSE_NOTICE.body} <a href={PAUSE_NOTICE.faucet} target="_blank" rel="noreferrer">faucet.solana.com</a>.{' '}
      <a href={PAUSE_NOTICE.why} target="_blank" rel="noreferrer">What happened</a>
    </div>
  )
}
