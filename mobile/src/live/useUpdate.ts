// Asks our server for the newest app version at launch and when you come back to the app (at most every 6 hours).
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import Constants from 'expo-constants'
import { SERVER } from '../config'
import { dueForCheck, parseRelease, worthShowing, type Release } from './update'

const KEY = 'twofaced.update.closed'
const INSTALLED = Constants.expoConfig?.android?.versionCode ?? 1

export function useUpdate(): { release: Release | null; close: () => void } {
  const [release, setRelease] = useState<Release | null>(null)
  const last = useRef(0)
  const check = useCallback(async () => {
    if (!dueForCheck(last.current, Date.now())) return
    last.current = Date.now()
    try {
      const r = await fetch(`${SERVER}/app-version.json`, { headers: { accept: 'application/json' } })
      const found = r.ok ? parseRelease(await r.text()) : null
      const closed = Number(await AsyncStorage.getItem(KEY)) || 0
      setRelease(worthShowing(found, INSTALLED, closed) ? found : null)
    } catch { /* offline: ask again next time */ last.current = 0 }
  }, [])
  useEffect(() => {
    void check()
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void check() })
    return () => sub.remove()
  }, [check])
  const close = useCallback(() => { setRelease((r) => { if (r) void AsyncStorage.setItem(KEY, String(r.versionCode)); return null }) }, [])
  return { release, close }
}
