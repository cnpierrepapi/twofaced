import { useLocalSearchParams } from 'expo-router'
import { Screen } from '@/src/ui/Screen'
import { RoundScreen } from '@/src/ui/Stats'
import { useLive } from '@/src/live/useLive'
import { usePlayer } from '@/src/player/usePhonePlayer'

export default function RoundPage() {
  const { slot, round } = useLocalSearchParams<{ slot: string; round: string }>()
  const p = usePlayer()
  const { state } = useLive()
  return <Screen back purse={false} title="Result" testID="screen-round"><RoundScreen key={`${slot}:${round}`} slot={Number(slot)} round={Number(round)} me={p.address} pools={state?.markets?.names ?? {}} /></Screen>
}
