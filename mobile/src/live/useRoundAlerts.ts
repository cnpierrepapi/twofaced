// "Your round closed" notifications, set on this phone for rounds you're in. Asked for once, after your first bet lands;
// switched under Me. While the app is open nothing pops up from here (the result pop-up does that job).
import { useCallback, useEffect, useRef, useState } from 'react'
import { Linking } from 'react-native'
import * as Notifications from 'expo-notifications'
import { router } from 'expo-router'
import AsyncStorage from '@react-native-async-storage/async-storage'
import type { LiveState } from '../../../app/src/lib/game.ts'
import { liveSeats } from '../../../app/src/lib/profile.ts'
import { alertPlan, safeUrl } from './roundalert'

const KEY = 'twofaced.alerts'
const CHANNEL = 'rounds'
Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }) })

export interface Alerts { on: boolean; asked: boolean; turn: (on: boolean) => Promise<void> }

export function useRoundAlerts(state: LiveState | null, me: string | null): Alerts {
  const [pref, setPref] = useState<'on' | 'off' | null | 'loading'>('loading')
  const set = useRef<Set<string> | null>(null)
  useEffect(() => { void AsyncStorage.getItem(KEY).then((v) => setPref(v === 'on' || v === 'off' ? v : null)) }, [])
  useEffect(() => { void Notifications.getAllScheduledNotificationsAsync().then((l) => { set.current = new Set(l.map((x) => x.identifier)) }).catch(() => { set.current = new Set() }) }, [])

  const on = pref === 'on'
  useEffect(() => {
    if (!state || !set.current || pref === 'loading') return
    const plan = alertPlan({ seats: me ? liveSeats(state.rounds, me, state.now) : [], revealed: state.reveals, set: set.current, now: state.now, on })
    for (const a of plan.add) {
      set.current.add(a.id)
      void Notifications.scheduleNotificationAsync({
        identifier: a.id, content: { title: a.title, body: a.body, data: { url: a.url } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: a.at * 1000, channelId: CHANNEL },
      }).catch((e) => { set.current?.delete(a.id); console.log('[alerts]', String(e)) })
    }
    for (const id of plan.cancel) { set.current.delete(id); void Notifications.cancelScheduledNotificationAsync(id).catch(() => {}); void Notifications.dismissNotificationAsync(id).catch(() => {}) }
  }, [state, me, on, pref])

  // a tap on one opens its round, also when the tap is what started the app
  const last = Notifications.useLastNotificationResponse()
  const opened = useRef<string | null>(null)
  useEffect(() => {
    const id = last?.notification.request.identifier
    const url = safeUrl(last?.notification.request.content.data?.url)
    if (!id || !url || opened.current === id) return
    opened.current = id
    router.push(url as any)
  }, [last])

  const turn = useCallback(async (want: boolean) => {
    if (want) {
      await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Your rounds', importance: Notifications.AndroidImportance.HIGH, description: 'When a round you bet in closes' })
      const had = await Notifications.getPermissionsAsync()
      const got = had.granted ? had : await Notifications.requestPermissionsAsync()
      if (!got.granted) { if (!got.canAskAgain) void Linking.openSettings(); want = false }
    }
    setPref(want ? 'on' : 'off')
    await AsyncStorage.setItem(KEY, want ? 'on' : 'off')
  }, [])
  return { on, asked: pref !== null, turn }
}
