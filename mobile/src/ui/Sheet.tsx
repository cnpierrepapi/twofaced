// A panel that slides up from the bottom for one short job (place a bet, move money). As tall as what's in it, never over
// the whole screen. Closes with the x, Android's back, a tap outside, or a drag down on its top. Never two at once.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Animated, Easing, Keyboard, KeyboardAvoidingView, Modal, PanResponder, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { C } from '../theme'
import { Anton, Dim } from './bits'

export function Sheet({ title, aside, edge = C.gold, onClose, children, footer, typeLast = false }: { title: string; aside?: ReactNode; edge?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; /** the typing box is the last thing in it, so it stays in sight above the keyboard */ typeLast?: boolean }) {
  const insets = useSafeAreaInsets()
  const y = useRef(new Animated.Value(420)).current
  const [keys, setKeys] = useState(false)
  const body = useRef<any>(null)
  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => setKeys(true)), b = Keyboard.addListener('keyboardDidHide', () => setKeys(false))
    return () => { a.remove(); b.remove() }
  }, [])
  const follow = () => { if (keys && typeLast) setTimeout(() => body.current?.scrollToEnd({ animated: false }), 40) }
  const gap = keys ? 0 : insets.bottom
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => { Animated.timing(y, { toValue: 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start() }, [y])
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => g.dy > 6 && g.dy > Math.abs(g.dx),
    onPanResponderMove: (_e, g) => y.setValue(Math.max(0, g.dy)),
    onPanResponderRelease: (_e, g) => {
      if (g.dy > 90 || g.vy > 1) closeRef.current()
      else Animated.spring(y, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start()
    },
    onPanResponderTerminate: () => { Animated.spring(y, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start() },
  })).current
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={[s.fill, { paddingTop: insets.top + 24 }]}>
          <Pressable style={[StyleSheet.absoluteFill, s.scrim]} onPress={onClose} accessibilityLabel="Close" />
          <Animated.View style={[s.sheet, { borderTopColor: edge, transform: [{ translateY: y }] }]} accessibilityViewIsModal accessibilityLabel={title}>
            <View {...pan.panHandlers}>
              <View style={s.handle} />
              <View style={s.head}>
                <Anton numberOfLines={1} style={s.title}>{title}</Anton>
                <View style={{ marginLeft: 'auto' }}>{aside}</View>
                <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={s.x}><Dim style={{ fontSize: 24, lineHeight: 28 }}>×</Dim></Pressable>
              </View>
            </View>
            <ScrollView ref={body} onLayout={follow} onContentSizeChange={follow} style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>{children}</ScrollView>
            {footer && <View style={[s.foot, { paddingBottom: gap + 12 }]}>{footer}</View>}
            {!footer && <View style={{ height: gap + 8 }} />}
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const s = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  scrim: { backgroundColor: 'rgba(4,4,6,0.72)' },
  sheet: { flexShrink: 1, backgroundColor: C.panel, borderTopWidth: 3, borderTopLeftRadius: 14, borderTopRightRadius: 14 },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: '#3a3a48', marginTop: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 18, paddingRight: 6, minHeight: 56 },
  title: { fontSize: 24, lineHeight: 30, flexShrink: 1 },
  x: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 18, paddingBottom: 12 },
  foot: { paddingHorizontal: 18, paddingTop: 12, borderTopWidth: 1, borderTopColor: C.line, gap: 10 },
})
