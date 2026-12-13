import { useLocalSearchParams } from 'expo-router'
import { MARKETS } from '../../../app/src/lib/markets.ts'
import { Dim } from '@/src/ui/bits'
import { MarketFooter, MarketScreen } from '@/src/ui/Market'
import { Screen } from '@/src/ui/Screen'

export default function OneMarket() {
  const { key } = useLocalSearchParams<{ key: string }>()
  const m = MARKETS.find((x) => x.key === String(key))
  if (!m) return <Screen back title="Market"><Dim style={{ padding: 40, fontSize: 15 }}>That market doesn't exist.</Dim></Screen>
  return <Screen back testID="screen-market" title={m.short} footer={<MarketFooter market={m.id} />}><MarketScreen market={m.id} /></Screen>
}
