// Small pieces every screen uses, styled like the web app: text in the three fonts, the caret expander, tags, buttons.
import { useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View, type StyleProp, type TextProps, type TextStyle, type ViewStyle } from 'react-native'
import { C, F } from '../theme'

type TP = Omit<TextProps, 'style'> & { children?: ReactNode; style?: StyleProp<TextStyle> }
export const T = ({ style, ...p }: TP) => <Text {...p} style={[s.t, style]} />
export const Mono = ({ style, ...p }: TP) => <Text {...p} style={[s.mono, style]} />
export const Anton = ({ style, ...p }: TP) => <Text {...p} style={[s.anton, style]} />
export const Dim = ({ style, ...p }: TP) => <Text {...p} style={[s.t, { color: C.dim }, style]} />
/** Small caps label (web .k) */
export const K = ({ style, ...p }: TP) => <Text {...p} style={[s.k, style]} />

/** A header that opens and closes the section under it: caret, title, a summary on the right (web Expander). */
export function Expander({ title, summary, children, defaultOpen = false, style, headStyle, label }: {
  title: ReactNode; summary?: ReactNode; children: ReactNode; defaultOpen?: boolean; style?: StyleProp<ViewStyle>; headStyle?: StyleProp<ViewStyle>; label?: string
}) {
  const [open, setOpen] = useState(defaultOpen)
  // opens by itself when its reason appears later (the table, right after you bet), never closes on its own
  const [wasDefault, setWasDefault] = useState(defaultOpen)
  if (defaultOpen !== wasDefault) { setWasDefault(defaultOpen); if (defaultOpen) setOpen(true) }
  return (
    <View style={style}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={[s.expHead, headStyle]}>
        <Text style={s.caret}>{open ? '▾' : '▸'}</Text>
        <View style={s.expTitle}>{typeof title === 'string' ? <T style={s.expTitleText}>{title}</T> : title}</View>
        {summary != null && <View style={s.expSum}>{typeof summary === 'string' ? <Dim style={{ fontSize: 12 }}>{summary}</Dim> : summary}</View>}
      </Pressable>
      {open && <View style={s.expBody}>{children}</View>}
    </View>
  )
}

/** Buttons: gold (primary), ink (white), ghost (outline). Disabled ones dim, like the web. */
export function Btn({ title, onPress, kind = 'gold', disabled, style, textStyle, label }: {
  title: string; onPress: () => void; kind?: 'gold' | 'ink' | 'ghost' | 'up'; disabled?: boolean; style?: StyleProp<ViewStyle>; textStyle?: StyleProp<TextStyle>; label?: string
}) {
  const bg = kind === 'gold' ? C.gold : kind === 'ink' ? C.ink : kind === 'up' ? C.up : 'transparent'
  const fg = kind === 'ghost' ? C.ink : kind === 'gold' ? C.goldInk : C.dark
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label ?? title} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [s.btn, { backgroundColor: bg, borderColor: kind === 'ghost' ? C.line : bg, opacity: disabled ? 0.45 : pressed ? 0.85 : 1 }, style]}>
      <Text style={[s.btnText, { color: fg }, textStyle]}>{title}</Text>
    </Pressable>
  )
}

export const Sep = () => <View style={{ height: 1, backgroundColor: C.line }} />

const s = StyleSheet.create({
  t: { color: C.ink, fontFamily: F.sans, fontSize: 14 },
  mono: { color: C.ink, fontFamily: F.mono, fontVariant: ['tabular-nums'] },
  anton: { color: C.ink, fontFamily: F.anton },
  k: { color: C.dim, fontFamily: F.sansSemi, fontSize: 10, letterSpacing: 1, textTransform: 'uppercase' },
  expHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingVertical: 8 },
  caret: { color: C.dim, fontSize: 12, width: 12 },
  expTitle: { flexDirection: 'row', alignItems: 'baseline', gap: 10, flexShrink: 1 },
  expTitleText: { fontFamily: F.sansBold, fontSize: 14 },
  expSum: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  expBody: { paddingTop: 4, paddingBottom: 6 },
  btn: { minHeight: 48, paddingHorizontal: 16, borderRadius: 2, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontFamily: F.sansBold, fontSize: 15 },
})
