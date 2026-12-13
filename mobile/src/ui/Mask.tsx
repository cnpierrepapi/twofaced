// The two-faced mask for a wallet (same shape code as the web app and the share cards: lib/maskshape.ts), so a player
// has the same face everywhere. `exposed` paints the bluffer's half red at the reveal.
import Svg, { ClipPath, Defs, Ellipse, Path, Polygon } from 'react-native-svg'
import { maskShape, MOUTHS } from '../../../app/src/lib/maskshape.ts'

export function Mask({ wallet, size = 28, exposed = false }: { wallet: string; size?: number; exposed?: boolean }) {
  const { id, hueA, hueB, tilt, eyeL, eyeR, mouth } = maskShape(wallet)
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      <Defs>
        <ClipPath id={`${id}l`}><Polygon points={`0,0 ${16 + tilt / 2},0 ${16 - tilt / 2},32 0,32`} /></ClipPath>
        <ClipPath id={`${id}r`}><Polygon points={`${16 + tilt / 2},0 32,0 32,32 ${16 - tilt / 2},32`} /></ClipPath>
      </Defs>
      <Ellipse cx="16" cy="16" rx="14" ry="15" fill={`hsl(${hueA}, 70%, 58%)`} clipPath={`url(#${id}l)`} />
      <Ellipse cx="16" cy="16" rx="14" ry="15" fill={exposed ? '#ff2d55' : `hsl(${hueB}, 65%, 42%)`} clipPath={`url(#${id}r)`} />
      <Ellipse cx="10.5" cy="13" rx={eyeL / 2 + 0.6} ry="1.6" fill="#0a0a0d" />
      <Ellipse cx="21.5" cy="13" rx={eyeR / 2 + 0.6} ry="1.6" fill="#0a0a0d" />
      <Path d={MOUTHS[mouth]} stroke="#0a0a0d" strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </Svg>
  )
}
