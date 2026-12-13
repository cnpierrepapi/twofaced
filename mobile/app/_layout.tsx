// The app: fonts (the web app's three), wallet + live feed + player + SOL/USDC providers, the app-wide pop-ups, and the
// screens. Dark like the web app; no header bars (each screen has the TWO FACED top bar).
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { View } from 'react-native'
import 'react-native-reanimated'
import { useFonts, Anton_400Regular } from '@expo-google-fonts/anton'
import { InterTight_400Regular, InterTight_600SemiBold, InterTight_800ExtraBold } from '@expo-google-fonts/inter-tight'
import { JetBrainsMono_500Medium, JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono'
import { AppProviders } from '@/components/app-providers'
import { LiveProvider } from '@/src/live/useLive'
import { PlayerProvider } from '@/src/player/usePhonePlayer'
import { AppChrome, CurProvider } from '@/src/ui/Screen'
import { C } from '@/src/theme'

export default function RootLayout() {
  const [loaded] = useFonts({ Anton_400Regular, InterTight_400Regular, InterTight_600SemiBold, InterTight_800ExtraBold, JetBrainsMono_500Medium, JetBrainsMono_700Bold })
  if (!loaded) return <View style={{ flex: 1, backgroundColor: C.bg }} />
  return (
    <AppProviders>
      <LiveProvider>
        <PlayerProvider>
          <CurProvider>
            <AppChrome>
              <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: 'fade' }} />
            </AppChrome>
          </CurProvider>
        </PlayerProvider>
      </LiveProvider>
      <StatusBar style="light" />
    </AppProviders>
  )
}
