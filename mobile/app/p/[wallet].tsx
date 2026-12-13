import { useLocalSearchParams } from 'expo-router'
import { Screen, useCur } from '@/src/ui/Screen'
import { PlayerScreen } from '@/src/ui/Stats'
import { useLive } from '@/src/live/useLive'
import { usePlayer } from '@/src/player/usePhonePlayer'

export default function PlayerPage() {
  const { wallet } = useLocalSearchParams<{ wallet: string }>()
  const { state, now } = useLive()
  const p = usePlayer()
  const { cur, setCur } = useCur()
  return <Screen back purse={false} title="Player" testID="screen-player"><PlayerScreen key={String(wallet)} wallet={String(wallet)} state={state} now={now} player={p} cur={cur} setCur={setCur} /></Screen>
}
