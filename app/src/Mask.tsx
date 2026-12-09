import { maskShape, MOUTHS } from './lib/maskshape'

/**
 * A two-faced mask drawn from the wallet address: the left half is one face, the right half another, split by a
 * slanted seam. Same wallet, same mask, everywhere (the share card images draw it from the same shape, maskshape.ts).
 * `exposed` paints the bluffer's half red at the reveal.
 */
export function Mask({ wallet, size = 28, exposed = false }: { wallet: string; size?: number; exposed?: boolean }) {
  const { id, hueA, hueB, tilt, eyeL, eyeR, mouth } = maskShape(wallet)
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="mask">
      <defs>
        <clipPath id={`${id}l`}><polygon points={`0,0 ${16 + tilt / 2},0 ${16 - tilt / 2},32 0,32`} /></clipPath>
        <clipPath id={`${id}r`}><polygon points={`${16 + tilt / 2},0 32,0 32,32 ${16 - tilt / 2},32`} /></clipPath>
      </defs>
      <ellipse cx="16" cy="16" rx="14" ry="15" fill={`hsl(${hueA} 70% 58%)`} clipPath={`url(#${id}l)`} />
      <ellipse cx="16" cy="16" rx="14" ry="15" fill={exposed ? '#ff2d55' : `hsl(${hueB} 65% 42%)`} clipPath={`url(#${id}r)`} />
      <ellipse cx="10.5" cy="13" rx={eyeL / 2 + 0.6} ry="1.6" fill="#0a0a0d" />
      <ellipse cx="21.5" cy="13" rx={eyeR / 2 + 0.6} ry="1.6" fill="#0a0a0d" />
      <path d={MOUTHS[mouth]} stroke="#0a0a0d" strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </svg>
  )
}
