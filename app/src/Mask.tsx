import { hash } from './lib/format'

/**
 * A two-faced mask drawn from the wallet address: the left half is one face, the right half another, split by a
 * slanted seam. Same wallet, same mask, everywhere. `exposed` paints the bluffer's half red at the reveal.
 */
export function Mask({ wallet, size = 28, exposed = false }: { wallet: string; size?: number; exposed?: boolean }) {
  const h = hash(wallet)
  const hueA = h % 360
  const hueB = (hueA + 140 + ((h >> 9) % 80)) % 360
  const tilt = ((h >> 4) % 24) - 12 // seam tilt in degrees
  const eyeL = 3 + ((h >> 12) % 3)
  const eyeR = 3 + ((h >> 15) % 3)
  const mouth = (h >> 18) % 3
  const id = `m${h.toString(36)}`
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
      {mouth === 0 && <path d="M10 22 Q16 26 22 22" stroke="#0a0a0d" strokeWidth="1.6" fill="none" strokeLinecap="round" />}
      {mouth === 1 && <path d="M10 23 Q13 20 16 23 Q19 26 22 23" stroke="#0a0a0d" strokeWidth="1.6" fill="none" strokeLinecap="round" />}
      {mouth === 2 && <path d="M11 23 L21 22" stroke="#0a0a0d" strokeWidth="1.6" strokeLinecap="round" />}
    </svg>
  )
}
