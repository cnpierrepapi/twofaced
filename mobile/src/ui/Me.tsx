// Me: your open bets, record and history once you're signed in, and the app's few settings.
import { Pressable, StyleSheet, Switch, View } from 'react-native'
import Constants from 'expo-constants'
import { C, F } from '../theme'
import { useLive } from '../live/useLive'
import { usePlayer } from '../player/usePhonePlayer'
import { Btn, Dim, T } from './bits'
import { Mask } from './Mask'
import { useChrome, useCur } from './Screen'
import { PlayerScreen } from './Stats'

export function MeScreen() {
  const { state, now } = useLive()
  const p = usePlayer()
  const { cur, setCur } = useCur()
  const { openMoney, guide, alerts } = useChrome()
  return (
    <View>
      {p.address
        ? <PlayerScreen key={p.address} wallet={p.address} state={state} now={now} player={p} cur={cur} setCur={setCur} />
        : (
          <View style={s.out}>
            <Mask wallet="nobody" size={84} />
            <T style={{ fontFamily: F.sansBold, fontSize: 20 }}>{p.wallet ? 'Sign in to get your face' : 'No face yet'}</T>
            <Dim style={{ fontSize: 15, lineHeight: 22, textAlign: 'center' }}>Your bets, your record and how often you get caught all live here.</Dim>
            <Btn title={p.wallet ? 'Sign in to play' : 'Connect wallet'} onPress={() => openMoney()} style={{ minHeight: 54, alignSelf: 'stretch', borderRadius: 6 }} textStyle={{ fontSize: 17 }} />
          </View>
        )}
      <View style={s.list}>
        <View style={s.item}>
          <View style={{ flex: 1 }}><T style={s.name}>Tell me when my round closes</T><Dim style={{ fontSize: 13 }}>A notification for rounds you bet in</Dim></View>
          <Switch accessibilityLabel="Tell me when my round closes" value={alerts.on} onValueChange={(v) => void alerts.turn(v)} trackColor={{ false: '#33333f', true: '#7aa02c' }} thumbColor={alerts.on ? C.up : C.dim} />
        </View>
        <Pressable accessibilityRole="button" onPress={guide.show} style={s.item}><T style={s.name}>How to play</T></Pressable>
        {p.wallet && <Pressable accessibilityRole="button" onPress={() => void p.disconnect()} style={s.item}><View style={{ flex: 1 }}><T style={s.name}>Disconnect wallet</T><Dim style={{ fontSize: 13 }}>Your play key comes back when you sign in again</Dim></View></Pressable>}
        <Dim style={{ fontSize: 12.5, paddingVertical: 16 }}>TWO FACED {Constants.expoConfig?.version} beta</Dim>
      </View>
    </View>
  )
}

const s = StyleSheet.create({
  out: { alignItems: 'center', gap: 12, paddingHorizontal: 24, paddingTop: 36, paddingBottom: 12 },
  list: { paddingHorizontal: 16, marginTop: 24 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 10, borderTopWidth: 1, borderTopColor: C.line },
  name: { fontFamily: F.sansSemi, fontSize: 15.5 },
})
