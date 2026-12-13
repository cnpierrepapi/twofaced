import { Screen, useCur } from '@/src/ui/Screen'
import { BoardScreen } from '@/src/ui/Stats'

export default function Board() {
  const { cur, setCur } = useCur()
  return <Screen testID="screen-board" title="Leaderboard" purse={false}><BoardScreen cur={cur} setCur={setCur} /></Screen>
}
