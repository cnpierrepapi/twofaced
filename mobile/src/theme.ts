// The web app's look, as numbers (app/src/index.css :root and its type). One place, so every screen matches the site.
export const C = {
  bg: '#08080b',
  panel: '#111117',
  panel2: '#16161e',
  line: '#23232e',
  ink: '#f2f0ea',
  dim: '#9a98a6',
  up: '#c6ff3d',
  down: '#ff3d8b',
  gold: '#ffcc4d',
  lie: '#ff2d55',
  honest: '#9fd8ff',
  dark: '#0b0b0f',
  goldInk: '#120d00',
  field: '#0f0f14',
  question: '#d9d7e0',
  body: '#d6d4dd',
}

/** Each market's accent (index.css .m0 to .m4). */
export const ACCENT: Record<number, string> = { 0: '#9b7bff', 1: '#ffcc4d', 2: '#5ad1ff', 3: '#c6ff3d', 4: '#ff8a3d' }

export const F = {
  anton: 'Anton_400Regular',
  sans: 'InterTight_400Regular',
  sansSemi: 'InterTight_600SemiBold',
  sansBold: 'InterTight_800ExtraBold',
  mono: 'JetBrainsMono_500Medium',
  monoBold: 'JetBrainsMono_700Bold',
}

/** rgba from a #rrggbb colour (the web's color-mix and rgba accents). */
export function alpha(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`
}
