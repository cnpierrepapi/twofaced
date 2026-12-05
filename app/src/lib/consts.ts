// Plain game constants with no Solana imports, so light pages (the landing) can use them without the SDKs.
export const MARKET_NAMES = ['SOL', 'BTC', 'WIF'] as const
export const SIDE_UP = 1
export const SIDE_DOWN = 2
export const RESULT = { NONE: 0, UP: 1, DOWN: 2, VOID: 3 } as const
