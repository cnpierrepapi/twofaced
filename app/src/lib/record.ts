// A player's public track record (from their on-chain Profile) in the words shown on their row.

export interface ProfileView {
  rounds: number
  trueCalls: number
  bluffs: number
  bluffsWon: number
  reads: number
  rightReads: number
  /** Net result at USDC tables, in dollars. */
  netPnl: number
  /** Net result at SOL tables, in SOL. */
  netPnlSol?: number
}

export interface TrackRecord {
  newFace: boolean
  /** "honest 7 of 9", or "new face". */
  honest: string
  /** "reads 3/5", or null before their first call-out. */
  reads: string | null
  /** 0-1 for the little meter, null for a new face. */
  honestShare: number | null
}

export function recordOf(p: ProfileView | null | undefined): TrackRecord {
  if (!p || p.rounds === 0) return { newFace: true, honest: 'new face', reads: null, honestShare: null }
  return {
    newFace: false,
    honest: `honest ${p.trueCalls} of ${p.rounds}`,
    reads: p.reads > 0 ? `reads ${p.rightReads}/${p.reads}` : null,
    honestShare: p.trueCalls / p.rounds,
  }
}
