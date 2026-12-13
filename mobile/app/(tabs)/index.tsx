import { Screen, Wordmark } from '@/src/ui/Screen'
import { TablesScreen } from '@/src/ui/Tables'

export default function Tables() {
  return <Screen testID="screen-tables" title={<Wordmark />}><TablesScreen /></Screen>
}
