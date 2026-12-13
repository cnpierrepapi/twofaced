// Your card (web ShareSheet.tsx): the picture the server draws, then Post on X and Android's own share menu with the
// picture attached. Opened only by the card's owner.
import { useState } from 'react'
import { Image, Linking, Modal, Pressable, StyleSheet, View } from 'react-native'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { postText, profileCardImage, profileShareUrl, roundCardImage, roundShareUrl, xIntent, type ShareCard } from '../../../app/src/lib/sharecard.ts'
import { C } from '../theme'
import { SERVER } from '../config'
import { Anton, Btn, Dim, T } from './bits'

export function ShareSheet({ card, onClose }: { card: ShareCard; onClose: () => void }) {
  const src = SERVER + (card.type === 'profile' ? profileCardImage(card) : roundCardImage(card))
  const link = card.type === 'profile' ? profileShareUrl(card.wallet) : roundShareUrl(card.slot, card.round, card.wallet)
  const text = postText(card)
  const name = card.type === 'profile' ? `twofaced-${card.name.replace(/\W+/g, '')}.png` : `twofaced-${card.slot}-${card.round}.png`
  const [img, setImg] = useState<'loading' | 'ok' | 'failed'>('loading')
  const [note, setNote] = useState('')
  const flash = (s: string) => { setNote(s); setTimeout(() => setNote(''), 2500) }
  const share = async () => {
    try {
      const f = await File.downloadFileAsync(src, new File(Paths.cache, name), { idempotent: true })
      await Sharing.shareAsync(f.uri, { mimeType: 'image/png', dialogTitle: text })
    } catch { flash("Couldn't open the share menu. Try again in a moment.") }
  }
  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <Pressable style={s.scrim} onPress={onClose} accessibilityLabel="Dismiss">
        <Pressable style={s.sheet} onPress={() => {}} accessibilityViewIsModal accessibilityLabel="Your card">
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Anton style={{ fontSize: 26, marginBottom: 10 }}>Your card</Anton>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}><Dim style={{ fontSize: 30 }}>×</Dim></Pressable>
          </View>
          <View style={s.img}>
            <Image source={{ uri: src }} style={{ width: '100%', aspectRatio: 1200 / 630 }} onLoad={() => setImg('ok')} onError={() => setImg('failed')} accessibilityLabel={text} />
            {img === 'failed' && <Dim style={s.failed}>The card didn't load. Try again in a minute.</Dim>}
          </View>
          <Dim style={{ fontSize: 14, marginBottom: 10 }}>{text}</Dim>
          <Btn title="Post on X" onPress={() => void Linking.openURL(xIntent(text, link))} style={{ marginBottom: 10 }} />
          <Btn title="Share image" kind="ghost" onPress={() => void share()} />
          {!!note && <T style={{ marginTop: 8, color: C.up, fontSize: 13.5 }}>{note}</T>}
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const s = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(4,4,6,0.72)', justifyContent: 'center', padding: 10 },
  sheet: { backgroundColor: '#121218', borderWidth: 1, borderColor: C.line, borderTopWidth: 4, borderTopColor: C.down, borderRadius: 4, padding: 18 },
  img: { backgroundColor: C.panel2, borderWidth: 1, borderColor: C.line, marginBottom: 12, justifyContent: 'center' },
  failed: { position: 'absolute', alignSelf: 'center', textAlign: 'center', paddingHorizontal: 20 },
})
