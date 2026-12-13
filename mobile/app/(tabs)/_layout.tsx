// The menu at the bottom: three places, always the same three, each with its icon and name.
import { Tabs } from 'expo-router'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import Svg, { Circle, Path, Rect } from 'react-native-svg'
import { C, F, alpha } from '@/src/theme'

const Icon = ({ name, on }: { name: 'tables' | 'board' | 'me'; on: boolean }) => {
  const c = on ? C.up : C.dim
  const fill = on ? c : 'none'
  return (
    <View style={{ width: 60, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? alpha(C.up, 0.14) : 'transparent' }}>
      <Svg width={22} height={22} viewBox="0 0 24 24">
        {name === 'tables' && <><Rect x="3" y="5" width="11" height="15" rx="2" stroke={c} strokeWidth="2" fill={fill} /><Path d="M17 6.5l2.6.7a1.5 1.5 0 0 1 1 1.9L18 18.500" stroke={c} strokeWidth="2" fill="none" strokeLinecap="round" /></>}
        {name === 'board' && <><Rect x="3" y="12" width="4.6" height="8" rx="1" stroke={c} strokeWidth="2" fill={fill} /><Rect x="9.7" y="4" width="4.6" height="16" rx="1" stroke={c} strokeWidth="2" fill={fill} /><Rect x="16.4" y="9" width="4.6" height="11" rx="1" stroke={c} strokeWidth="2" fill={fill} /></>}
        {name === 'me' && <><Circle cx="12" cy="8" r="4" stroke={c} strokeWidth="2" fill={fill} /><Path d="M4 20.5c0.8-4 4-6 8-6s7.2 2 8 6" stroke={c} strokeWidth="2" fill={fill} strokeLinecap="round" /></>}
      </Svg>
    </View>
  )
}

export default function TabsLayout() {
  const { bottom } = useSafeAreaInsets()
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: C.ink, tabBarInactiveTintColor: C.dim, tabBarHideOnKeyboard: true,
      tabBarStyle: { height: 66 + bottom, paddingTop: 7, paddingBottom: bottom + 6, backgroundColor: C.panel, borderTopColor: C.line, borderTopWidth: 1, elevation: 0 },
      tabBarLabelStyle: { fontFamily: F.sansSemi, fontSize: 12, marginTop: 3 }, sceneStyle: { backgroundColor: C.bg },
    }}>
      <Tabs.Screen name="index" options={{ title: 'Tables', tabBarIcon: ({ focused }) => <Icon name="tables" on={focused} /> }} />
      <Tabs.Screen name="board" options={{ title: 'Leaderboard', tabBarIcon: ({ focused }) => <Icon name="board" on={focused} /> }} />
      <Tabs.Screen name="me" options={{ title: 'Me', tabBarIcon: ({ focused }) => <Icon name="me" on={focused} /> }} />
    </Tabs>
  )
}
