// Plain game constants with no Solana imports, so light pages (the landing) can use them without the SDKs.
export { MARKET_NAMES } from './markets.ts'
/** On-chain side 1 / side 2 (each market names them: OVER/UNDER, HOLDS/FALLS, the two race categories). */
export const SIDE_UP = 1
export const SIDE_DOWN = 2
export const RESULT = { NONE: 0, UP: 1, DOWN: 2, VOID: 3 } as const
