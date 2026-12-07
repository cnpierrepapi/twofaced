// The live feed sends a full state once, then only what changed each second. diffState runs on the server,
// applyPatch in the browser; applyPatch(prev, diffState(prevReal, nextReal)) must equal nextReal exactly.
import type { LiveState, RevealView, RoundView } from './game.ts'

export interface Patch {
  /** true = this is the whole state; drop whatever you had (first message, reconnects). */
  full?: true
  network?: LiveState['network']
  now: number
  /** Rounds that changed or appeared, whole. */
  rounds?: RoundView[]
  /** Slot ids no longer in the state. */
  gone?: number[]
  /** the keeper's live CoinGecko numbers, whole, when they change (null = can't reach the keeper) */
  markets?: LiveState['markets']
  /** New reveals, plus the full order of reveal keys ("slot:round"). */
  reveals?: { add: RevealView[]; order: string[] }
  profiles?: { set: LiveState['profiles']; drop: string[] }
  handles?: { set: LiveState['handles']; drop: string[] }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const revealKey = (r: RevealView) => `${r.slotId}:${r.round}`

function mapDiff<T>(a: Record<string, T>, b: Record<string, T>) {
  const set: Record<string, T> = {}
  for (const [k, v] of Object.entries(b)) if (!(k in a) || !same(a[k], v)) set[k] = v
  const drop = Object.keys(a).filter((k) => !(k in b))
  return Object.keys(set).length || drop.length ? { set, drop } : undefined
}

export function diffState(prev: LiveState | null, next: LiveState): Patch {
  if (!prev) {
    return {
      full: true, network: next.network, now: next.now, rounds: next.rounds, markets: next.markets,
      reveals: { add: next.reveals, order: next.reveals.map(revealKey) },
      profiles: { set: next.profiles, drop: [] }, handles: { set: next.handles, drop: [] },
    }
  }
  const p: Patch = { now: next.now }
  if (prev.network !== next.network) p.network = next.network
  const before = new Map(prev.rounds.map((r) => [r.slotId, r]))
  const changed = next.rounds.filter((r) => !before.has(r.slotId) || !same(before.get(r.slotId), r))
  if (changed.length) p.rounds = changed
  const ids = new Set(next.rounds.map((r) => r.slotId))
  const gone = prev.rounds.filter((r) => !ids.has(r.slotId)).map((r) => r.slotId)
  if (gone.length) p.gone = gone
  if (!same(prev.markets, next.markets)) p.markets = next.markets
  const oldKeys = prev.reveals.map(revealKey)
  const order = next.reveals.map(revealKey)
  if (!same(oldKeys, order)) {
    const had = new Set(oldKeys)
    p.reveals = { add: next.reveals.filter((r) => !had.has(revealKey(r))), order }
  }
  const prof = mapDiff(prev.profiles, next.profiles)
  if (prof) p.profiles = prof
  const hand = mapDiff(prev.handles, next.handles)
  if (hand) p.handles = hand
  return p
}

export function applyPatch(prev: LiveState | null, patch: Patch): LiveState {
  const p: Patch = structuredClone(patch)
  const base: LiveState = p.full || !prev
    ? { network: p.network ?? 'devnet', now: p.now, rounds: [], markets: null, reveals: [], profiles: {}, handles: {} }
    : prev
  const byId = new Map(base.rounds.map((r) => [r.slotId, r]))
  for (const r of p.rounds ?? []) byId.set(r.slotId, r)
  for (const id of p.gone ?? []) byId.delete(id)
  let reveals = base.reveals
  if (p.reveals) {
    const pool = new Map([...base.reveals, ...p.reveals.add].map((r) => [revealKey(r), r]))
    reveals = p.reveals.order.map((k) => pool.get(k)).filter((r): r is RevealView => !!r)
  }
  const merge = <T>(m: Record<string, T>, d?: { set: Record<string, T>; drop: string[] }) => {
    if (!d) return m
    const out = { ...m, ...d.set }
    for (const k of d.drop) delete out[k]
    return out
  }
  return {
    network: p.network ?? base.network,
    now: p.now,
    rounds: [...byId.values()].sort((a, b) => a.slotId - b.slotId),
    markets: p.markets !== undefined ? p.markets : base.markets,
    reveals,
    profiles: merge(base.profiles, p.profiles),
    handles: merge(base.handles, p.handles),
  }
}
