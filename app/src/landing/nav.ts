// Where people can walk in the block city, kept free of three.js so it can be tested.
// Everything walkable is flat (one level, no holes). Walkers move on two lanes per street, turn at street
// corners, and reach the card tables in the plaza only through the plaza's street corners, so a path can never
// cut through a block.

export const PITCH = 12
export const BLOCK = 8
const HALF_STREET = (PITCH - BLOCK) / 2 // 2
const LANE = 1 // lane offset from a street's centre line
const SPAN = 2 // blocks from the centre (city = 5 x 5 blocks)
/** Street centre lines the walkers use (x and z). */
export const LINES = [-18, -6, 6, 18]
const INNER = [1, 2] // indices of LINES next to the plaza

export interface Box { x0: number; x1: number; z0: number; z1: number; h: number; kind: number }
export interface Layout { buildings: Box[]; parks: { x: number; z: number }[]; streets: number[]; blocks: { x: number; z: number }[] }

function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9 >>> 0), (s >>> 0) / 4294967296)
}

function buildLayout(): Layout {
  const r = rng(424242)
  const buildings: Box[] = []
  const parks: { x: number; z: number }[] = []
  const blocks: { x: number; z: number }[] = []
  for (let i = -SPAN; i <= SPAN; i++) for (let j = -SPAN; j <= SPAN; j++) {
    const cx = i * PITCH, cz = j * PITCH
    blocks.push({ x: cx, z: cz })
    if (i === 0 && j === 0) continue // the plaza
    for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const x = cx + ox * 2, z = cz + oz * 2
      if (r() < 0.18) { parks.push({ x, z }); continue }
      const hw = 1.3 + r() * 0.4, hd = 1.3 + r() * 0.4 // half sizes, so the footprint stays inside the block
      const far = Math.max(Math.abs(i), Math.abs(j))
      const h = 2.2 + Math.floor(r() * (2 + far * 2)) * 1.1
      buildings.push({ x0: x - hw, x1: x + hw, z0: z - hd, z1: z + hd, h, kind: Math.floor(r() * 5) })
    }
  }
  return { buildings, parks, blocks, streets: LINES }
}

export const LAYOUT = buildLayout()

export function insideBuilding(x: number, z: number, margin = 0) {
  for (const b of LAYOUT.buildings) if (x > b.x0 - margin && x < b.x1 + margin && z > b.z0 - margin && z < b.z1 + margin) return true
  return false
}

/** Streets (both directions, within the walk area) and the plaza block. */
export function onWalkable(x: number, z: number) {
  const lim = LINES[LINES.length - 1] + HALF_STREET
  if (Math.abs(x) > lim || Math.abs(z) > lim) return false
  if (Math.abs(x) <= BLOCK / 2 && Math.abs(z) <= BLOCK / 2) return true
  for (const s of LINES) if (Math.abs(x - s) <= HALF_STREET || Math.abs(z - s) <= HALF_STREET) return true
  return false
}

// ------------------------------------------------------------------ card tables in the plaza

/** One card table per market (5 since the CoinGecko markets, 7 Dec), in a ring around the plaza's centre. */
export const TABLES = 5
export const TABLE_R = 3.5
/** A table top's radius. Seats sit at its edge; between two tables' seats there's an aisle one person wide. */
export const TABLE_TOP_R = 0.72
export const SEAT_R = 1.17
export const SEATS = 7
export const tablePoint = (t: number) => { const a = (t / TABLES) * Math.PI * 2 + Math.PI / 10; return { x: Math.cos(a) * TABLE_R, z: Math.sin(a) * TABLE_R } }
export function seatPoint(t: number, s: number) {
  const c = tablePoint(t)
  const a = (s / SEATS) * Math.PI * 2 + t
  return { x: c.x + Math.cos(a) * SEAT_R, z: c.z + Math.sin(a) * SEAT_R }
}

// ------------------------------------------------------------------ the lane graph

/** A node = one corner of a street crossing: crossing (ix, iz), corner side (sx, sz) in {-1, +1}. */
interface Node { ix: number; iz: number; sx: number; sz: number }
const key = (n: Node) => `${n.ix},${n.iz},${n.sx},${n.sz}`
const pointOf = (n: Node) => ({ x: LINES[n.ix] + n.sx * LANE, z: LINES[n.iz] + n.sz * LANE })

function neighbours(n: Node): Node[] {
  const out: Node[] = [{ ...n, sx: -n.sx }, { ...n, sz: -n.sz }] // across one lane, same crossing
  const ix = n.ix + n.sx, iz = n.iz + n.sz // along the street toward the side we're on
  if (ix >= 0 && ix < LINES.length) out.push({ ix, iz: n.iz, sx: -n.sx, sz: n.sz })
  if (iz >= 0 && iz < LINES.length) out.push({ ix: n.ix, iz, sx: n.sx, sz: -n.sz })
  return out
}

/** The four corners that touch the plaza block. */
const PLAZA_DOORS: Node[] = INNER.flatMap((ix) => INNER.flatMap((iz) => [{ ix, iz, sx: ix === 1 ? 1 : -1, sz: iz === 1 ? 1 : -1 }]))

function route(from: Node, isGoal: (n: Node) => boolean): Node[] {
  const prev = new Map<string, Node | null>([[key(from), null]])
  const q: Node[] = [from]
  while (q.length) {
    const n = q.shift()!
    if (isGoal(n)) {
      const path: Node[] = []
      for (let c: Node | null = n; c; c = prev.get(key(c)) ?? null) path.unshift(c)
      return path.slice(1)
    }
    for (const m of neighbours(n)) if (!prev.has(key(m))) { prev.set(key(m), n); q.push(m) }
  }
  return []
}

// ------------------------------------------------------------------ paths in the plaza (around the tables, never through)

/** The size of one person (half their width), for keeping bodies apart. */
export const BODY_R = 0.42
/** People cross the plaza on a ring outside every table and its seats, and go round their own table to their seat. */
const RING_R = TABLE_R + SEAT_R + 0.95
const AROUND_R = SEAT_R + 2 * BODY_R + 0.02
const polar = (p: { x: number; z: number }) => Math.atan2(p.z, p.x)
const tableAngle = (t: number) => polar(tablePoint(t))
/** Points along an arc from angle a to b (the short way), not including a, including b. */
function arc(cx: number, cz: number, r: number, a: number, b: number, stepRad: number) {
  let d = b - a
  while (d > Math.PI) d -= 2 * Math.PI
  while (d < -Math.PI) d += 2 * Math.PI
  const n = Math.max(1, Math.ceil(Math.abs(d) / stepRad))
  return Array.from({ length: n }, (_, i) => { const t = a + (d * (i + 1)) / n; return { x: cx + Math.cos(t) * r, z: cz + Math.sin(t) * r } })
}

type Target = { x: number; z: number; node?: Node; table?: number }

/**
 * From where someone is in the plaza (on their table's round or on the ring) to a seat or out through a door.
 * Each point carries the table it goes round, so a later change of plan knows where it stands.
 */
function plazaRoute(from: { x: number; z: number }, fromTable: number | null, to: { table: number; seat: number } | 'door'): Target[] {
  const out: Target[] = []
  let ringAngle: number
  if (fromTable !== null) {
    // out from the table: step back to its round, go round to the side facing out, then out to the ring
    const c = tablePoint(fromTable)
    const a = Math.atan2(from.z - c.z, from.x - c.x)
    const start = { x: c.x + Math.cos(a) * AROUND_R, z: c.z + Math.sin(a) * AROUND_R }
    if (Math.hypot(from.x - start.x, from.z - start.z) > 0.05) out.push({ ...start, table: fromTable })
    out.push(...arc(c.x, c.z, AROUND_R, a, tableAngle(fromTable), Math.PI / 6).map((p) => ({ ...p, table: fromTable })))
    ringAngle = tableAngle(fromTable)
  } else ringAngle = polar(from)
  out.push({ x: Math.cos(ringAngle) * RING_R, z: Math.sin(ringAngle) * RING_R })
  if (to === 'door') {
    let best = PLAZA_DOORS[0], bd = Infinity
    for (const d of PLAZA_DOORS) { const q = pointOf(d); const dd = Math.abs(Math.atan2(Math.sin(polar(q) - ringAngle), Math.cos(polar(q) - ringAngle))); if (dd < bd) { bd = dd; best = d } }
    out.push(...arc(0, 0, RING_R, ringAngle, polar(pointOf(best)), Math.PI / 9))
    out.push({ ...pointOf(best), node: best })
    return out
  }
  const ta = tableAngle(to.table), c = tablePoint(to.table), seat = seatPoint(to.table, to.seat)
  out.push(...arc(0, 0, RING_R, ringAngle, ta, Math.PI / 9))
  out.push({ x: c.x + Math.cos(ta) * AROUND_R, z: c.z + Math.sin(ta) * AROUND_R, table: to.table })
  out.push(...arc(c.x, c.z, AROUND_R, ta, Math.atan2(seat.z - c.z, seat.x - c.x), Math.PI / 6).map((p) => ({ ...p, table: to.table })))
  out.push({ ...seat, table: to.table })
  return out
}

export class Walker {
  /** Where the body is: the point on the walker's path plus a small step aside (to pass or make room). */
  pos: { x: number; z: number }
  heading = 0
  moving = false
  /** Distance walked along the path so far. */
  progressed = 0
  /** The point on the path (pos = rail + off). */
  rail: { x: number; z: number }
  off = { x: 0, z: 0 }
  /** Seconds left standing still after bumping into someone. */
  bumpT = 0
  bumpCool = 0
  private r: () => number
  private node: Node
  private last: Node | null = null
  private queue: Target[] = []
  private idle = 0
  private speed: number
  /** null = wandering; otherwise the seat being walked to or sat at. */
  private seatAt: { t: number; s: number } | null = null
  /** In the plaza: the table whose round the walker last reached (null = on the ring or in the streets). */
  private plazaTable: number | null = null
  private onPlaza = false

  constructor(seed: number) {
    this.r = rng(seed)
    this.node = { ix: Math.floor(this.r() * 4), iz: Math.floor(this.r() * 4), sx: this.r() < 0.5 ? -1 : 1, sz: this.r() < 0.5 ? -1 : 1 }
    this.rail = pointOf(this.node)
    this.pos = { ...this.rail }
    this.speed = 1.3 + this.r() * 0.5
  }

  get seated() { return this.seatAt !== null }
  /** Sitting at its seat (not walking there): the crowd treats it as fixed. */
  get sitting() { return this.seatAt !== null && this.queue.length === 0 }

  private sync() { this.pos = { x: this.rail.x + this.off.x, z: this.rail.z + this.off.z } }
  private inPlaza() { return this.onPlaza || (!!this.queue[0] && !this.queue[0].node) }

  /** Walk to a seat at a card table (through the streets, in through a plaza corner, round the tables). */
  seat(table: number, seat: number) {
    if (this.seatAt && this.seatAt.t === table && this.seatAt.s === seat) return
    this.seatAt = { t: table, s: seat }
    if (this.inPlaza()) { this.queue = plazaRoute(this.rail, this.queue[0]?.table ?? this.plazaTable, { table, seat }); return }
    // finish the segment in progress (it ends on a node), then route to the nearest plaza door
    const head = this.queue[0]
    const from = head?.node ?? this.node
    const path = route(from, (n) => PLAZA_DOORS.some((d) => key(d) === key(n)))
    const door = path.length ? path[path.length - 1] : from
    this.queue = [...(head ? [head] : []), ...path.map((n) => ({ ...pointOf(n), node: n })), ...plazaRoute(pointOf(door), null, { table, seat })]
  }

  /** Start already sitting at a seat (people who were at a table when the page opened). */
  placeAt(table: number, seat: number) {
    this.seatAt = { t: table, s: seat }
    this.rail = seatPoint(table, seat)
    this.off = { x: 0, z: 0 }
    this.sync()
    this.queue = []
    this.onPlaza = true
    this.plazaTable = table
    this.moving = false
    const c = tablePoint(table)
    this.heading = Math.atan2(c.x - this.pos.x, c.z - this.pos.z)
  }

  /** Tests only: stand on the lane point `from`, about to walk to the neighbouring lane point `to`. */
  debugPlace(from: { x: number; z: number }, to: { x: number; z: number }) {
    const all: Node[] = []
    for (let ix = 0; ix < LINES.length; ix++) for (let iz = 0; iz < LINES.length; iz++) for (const sx of [-1, 1]) for (const sz of [-1, 1]) all.push({ ix, iz, sx, sz })
    const at = (p: { x: number; z: number }) => all.find((n) => { const q = pointOf(n); return Math.abs(q.x - p.x) < 1e-6 && Math.abs(q.z - p.z) < 1e-6 })!
    this.node = at(from); this.last = null
    this.rail = pointOf(this.node); this.off = { x: 0, z: 0 }; this.sync()
    this.seatAt = null; this.onPlaza = false; this.idle = 0
    const n = at(to)
    this.queue = [{ ...pointOf(n), node: n }]
  }

  /** Leave the table and go back to wandering (out round the tables and through the nearest plaza door). */
  release() {
    if (!this.seatAt) return
    this.seatAt = null
    if (!this.inPlaza()) { this.queue = this.queue.filter((q) => q.node); return } // still on the way: drop the seat, keep walking
    this.queue = plazaRoute(this.rail, this.queue[0]?.table ?? this.plazaTable, 'door')
  }

  /** The point this walker is heading for next, if any. */
  get target() { return this.queue[0] ?? null }

  /** Move along the path. `pace` 0..1 slows the walk (the crowd holds people back behind others). */
  step(dt: number, pace = 1) {
    if (!this.queue.length) {
      if (this.seatAt) { this.moving = false; return } // sitting at the table
      if (this.idle > 0) { this.idle -= dt; this.moving = false; return }
      const options = neighbours(this.node).filter((n) => !this.last || key(n) !== key(this.last))
      const next = options[Math.floor(this.r() * options.length)]
      this.queue.push({ ...pointOf(next), node: next })
    }
    const t = this.queue[0]
    const dx = t.x - this.rail.x, dz = t.z - this.rail.z
    const d = Math.hypot(dx, dz)
    const stepLen = this.speed * dt * pace
    if (d > 1e-9) this.heading = Math.atan2(dx, dz)
    this.moving = stepLen > 0
    if (d <= stepLen) {
      this.progressed += d
      this.rail = { x: t.x, z: t.z }
      this.queue.shift()
      if (t.node) {
        this.last = this.node
        this.node = t.node
        this.onPlaza = false
        this.plazaTable = null
        if (!this.seatAt && !this.queue.length && this.r() < 0.18) this.idle = 1 + this.r() * 3
      } else {
        this.onPlaza = true
        this.plazaTable = t.table ?? null
      }
      if (!this.queue.length && this.seatAt) {
        this.moving = false
        const c = tablePoint(this.seatAt.t)
        this.heading = Math.atan2(c.x - this.rail.x, c.z - this.rail.z) // face the table
      }
    } else {
      this.progressed += stepLen
      this.rail = { x: this.rail.x + (dx / d) * stepLen, z: this.rail.z + (dz / d) * stepLen }
    }
    this.sync()
  }
}

// ------------------------------------------------------------------ the crowd: people see each other

const LOOK = 1.7 // how far ahead people look (world units; a body is 2 * BODY_R wide)
const ASIDE = 0.75 // how far they step aside to pass
const MAX_OFF = 0.9 // never further than this from their path (stays inside the street)

/** Is a body at p somewhere a body can be? (on the ground, outside buildings and every table top) */
function clear(p: { x: number; z: number }) {
  if (!onWalkable(p.x, p.z) || insideBuilding(p.x, p.z, 0.35)) return false
  for (let t = 0; t < TABLES; t++) { const c = tablePoint(t); if (Math.hypot(p.x - c.x, p.z - c.z) < TABLE_TOP_R + BODY_R * 0.8) return false }
  return true
}

/**
 * Everyone steps together, the way people do on a street: look ahead, slow down behind someone going your way, keep
 * right when someone comes at you, walk round someone standing still. If two bodies still touch, they push apart and
 * both stop for a moment (a bump). People sitting at a table don't move for anyone.
 */
export class Crowd {
  walkers: Walker[]
  constructor(walkers: Walker[]) { this.walkers = walkers }

  step(dt: number) {
    const ws = this.walkers
    const n = ws.length
    const pace = new Array<number>(n).fill(1)
    const aside = new Array<number>(n).fill(0)
    for (let i = 0; i < n; i++) {
      const a = ws[i]
      if (a.sitting) continue
      a.bumpCool = Math.max(0, a.bumpCool - dt)
      if (a.bumpT > 0) { a.bumpT -= dt; pace[i] = 0; continue }
      const hx = Math.sin(a.heading), hz = Math.cos(a.heading)
      for (let j = 0; j < n; j++) {
        if (i === j) continue
        const b = ws[j]
        const rx = b.pos.x - a.pos.x, rz = b.pos.z - a.pos.z
        const ahead = rx * hx + rz * hz
        if (ahead <= 0 || ahead > LOOK) continue
        const lat = rx * hz - rz * hx // > 0: they're on my right
        if (Math.abs(lat) > 2 * BODY_R + 0.15) continue
        const still = b.sitting || !b.moving
        const same = Math.sin(b.heading) * hx + Math.cos(b.heading) * hz
        if (!still && same > 0.3) {
          // going my way: follow at a body's length
          pace[i] = Math.min(pace[i], Math.max(0, Math.min(1, (ahead - 2 * BODY_R * 1.1) / (LOOK - 2 * BODY_R))))
        } else if (!still && same < -0.3) {
          // coming at me: keep right
          aside[i] = ASIDE
          pace[i] = Math.min(pace[i], 0.7)
        } else {
          // standing, sitting or crossing: go round on the far side from them
          aside[i] = lat > 0 ? -ASIDE : ASIDE
          pace[i] = Math.min(pace[i], 0.6)
        }
      }
    }
    // step aside smoothly (toward the right of the heading), back to the path when nothing's in the way
    for (let i = 0; i < n; i++) {
      const a = ws[i]
      if (a.sitting) { a.off = { x: 0, z: 0 }; a.pos = { ...a.rail }; continue } // sat down: exactly on the seat
      const rx = Math.cos(a.heading), rz = -Math.sin(a.heading) // the walker's right
      // a step aside is sideways only: what's left of it along the path (after a turn) fades fast
      const side = a.off.x * rx + a.off.z * rz
      const along = a.off.x * Math.sin(a.heading) + a.off.z * Math.cos(a.heading)
      const newSide = side + (aside[i] - side) * Math.min(1, dt * 4)
      const newAlong = along * Math.max(0, 1 - dt * 8)
      a.off = { x: rx * newSide + Math.sin(a.heading) * newAlong, z: rz * newSide + Math.cos(a.heading) * newAlong }
      a.step(dt, pace[i])
      settle(a)
    }
    // anyone still touching: push apart (people sitting don't move), and both stop for a beat
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const a = ws[i], b = ws[j]
        let dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z
        let d = Math.hypot(dx, dz)
        if (d >= 2 * BODY_R) continue
        if (d < 1e-6) { dx = Math.cos(i + j); dz = Math.sin(i + j); d = 1 }
        const need = 2 * BODY_R - d
        const ux = dx / d, uz = dz / d
        const aFree = !a.sitting, bFree = !b.sitting
        if (!aFree && !bFree) continue
        const shareA = aFree && bFree ? 0.5 : aFree ? 1 : 0
        const movedA = aFree && nudge(a, -ux * need * shareA, -uz * need * shareA)
        const movedB = bFree && nudge(b, ux * need * (1 - shareA), uz * need * (1 - shareA))
        // a push that can't land (a wall, a table, too far off the path): give the other one the whole push
        if (aFree && !movedA && bFree && !movedB) { nudge(b, ux * need, uz * need) || nudge(a, -ux * need, -uz * need) }
        else if (aFree && !movedA && bFree) nudge(b, ux * need * shareA, uz * need * shareA)
        else if (bFree && !movedB && aFree) nudge(a, -ux * need * (1 - shareA), -uz * need * (1 - shareA))
        if (pass === 0 && need > 0.04) for (const w of [a, b]) if (!w.sitting && w.bumpCool <= 0) { w.bumpT = 0.35; w.bumpCool = 1.5 }
      }
    }
  }
}

/** Keep the step aside small and on clear ground (shrink it until it is). */
function settle(w: Walker) {
  const m = Math.hypot(w.off.x, w.off.z)
  if (m > MAX_OFF) w.off = { x: (w.off.x / m) * MAX_OFF, z: (w.off.z / m) * MAX_OFF }
  for (let i = 0; i < 6; i++) {
    w.pos = { x: w.rail.x + w.off.x, z: w.rail.z + w.off.z }
    if (clear(w.pos)) return
    w.off = { x: w.off.x * 0.5, z: w.off.z * 0.5 }
  }
  w.off = { x: 0, z: 0 }
  w.pos = { ...w.rail }
}

/** Move a body by (dx, dz) if it lands somewhere clear and not too far from its path. false = it can't. */
function nudge(w: Walker, dx: number, dz: number): boolean {
  const off = { x: w.off.x + dx, z: w.off.z + dz }
  if (Math.hypot(off.x, off.z) > MAX_OFF + 0.6) return false
  const p = { x: w.rail.x + off.x, z: w.rail.z + off.z }
  if (!clear(p)) return false
  w.off = off
  w.pos = p
  return true
}
