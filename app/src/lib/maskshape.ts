// The two-faced mask drawn from a wallet address: same wallet, same mask, everywhere (the app's <Mask> and the share
// card images both draw from this). Pure, no DOM.
import { hash } from './format.ts'

export interface MaskShape { id: string; hueA: number; hueB: number; tilt: number; eyeL: number; eyeR: number; mouth: 0 | 1 | 2 }

export function maskShape(wallet: string): MaskShape {
  const h = hash(wallet)
  const hueA = h % 360
  return {
    id: `m${h.toString(36)}`,
    hueA,
    hueB: (hueA + 140 + ((h >> 9) % 80)) % 360,
    tilt: ((h >> 4) % 24) - 12, // seam tilt in degrees
    eyeL: 3 + ((h >> 12) % 3),
    eyeR: 3 + ((h >> 15) % 3),
    mouth: ((h >> 18) % 3) as 0 | 1 | 2,
  }
}

export const MOUTHS = ['M10 22 Q16 26 22 22', 'M10 23 Q13 20 16 23 Q19 26 22 23', 'M11 23 L21 22'] as const

/** The mask as a standalone SVG file (32x32 view box), for the server's card images. */
export function maskSvg(wallet: string): string {
  const m = maskShape(wallet)
  const l = `0,0 ${16 + m.tilt / 2},0 ${16 - m.tilt / 2},32 0,32`
  const r = `${16 + m.tilt / 2},0 32,0 32,32 ${16 - m.tilt / 2},32`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">`
    + `<defs><clipPath id="l"><polygon points="${l}"/></clipPath><clipPath id="r"><polygon points="${r}"/></clipPath></defs>`
    + `<ellipse cx="16" cy="16" rx="14" ry="15" fill="hsl(${m.hueA},70%,58%)" clip-path="url(#l)"/>`
    + `<ellipse cx="16" cy="16" rx="14" ry="15" fill="hsl(${m.hueB},65%,42%)" clip-path="url(#r)"/>`
    + `<ellipse cx="10.5" cy="13" rx="${m.eyeL / 2 + 0.6}" ry="1.6" fill="#0a0a0d"/>`
    + `<ellipse cx="21.5" cy="13" rx="${m.eyeR / 2 + 0.6}" ry="1.6" fill="#0a0a0d"/>`
    + `<path d="${MOUTHS[m.mouth]}" stroke="#0a0a0d" stroke-width="1.6" fill="none" stroke-linecap="round"/>`
    + `</svg>`
}
