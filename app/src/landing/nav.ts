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

export const TABLE_R = 2.6
export const SEAT_R = 1.4
export const SEATS = 7
export const tablePoint = (t: number) => { const a = (t / 3) * Math.PI * 2 + Math.PI / 6; return { x: Math.cos(a) * TABLE_R, z: Math.sin(a) * TABLE_R } }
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

type Target = { x: number; z: number; node?: Node }

export class Walker {
  pos: { x: number; z: number }
  heading = 0
  moving = false
  private r: () => number
  private node: Node
  private last: Node | null = null
  private queue: Target[] = []
  private idle = 0
  private speed: number
  /** null = wandering; otherwise the seat being walked to or sat at. */
  private seatAt: { t: number; s: number } | null = null
  private inPlaza = false

  constructor(seed: number) {
    this.r = rng(seed)
    this.node = { ix: Math.floor(this.r() * 4), iz: Math.floor(this.r() * 4), sx: this.r() < 0.5 ? -1 : 1, sz: this.r() < 0.5 ? -1 : 1 }
    this.pos = pointOf(this.node)
    this.speed = 1.3 + this.r() * 0.5
  }

  get seated() { return this.seatAt !== null }

  /** Walk to a seat at a card table (through the streets, then in through a plaza corner). */
  seat(table: number, seat: number) {
    if (this.seatAt && this.seatAt.t === table && this.seatAt.s === seat) return
    this.seatAt = { t: table, s: seat }
    const p = seatPoint(table, seat)
    if (this.inPlaza) { this.queue = [p]; return }
    // finish the segment in progress (it ends on a node), then route to the nearest plaza door
    const head = this.queue[0]
    const from = head?.node ?? this.node
    const path = route(from, (n) => PLAZA_DOORS.some((d) => key(d) === key(n)))
    this.queue = [...(head ? [head] : []), ...path.map((n) => ({ ...pointOf(n), node: n })), p]
  }

  /** Start already sitting at a seat (people who were at a table when the page opened). */
  placeAt(table: number, seat: number) {
    this.seatAt = { t: table, s: seat }
    this.pos = seatPoint(table, seat)
    this.queue = []
    this.inPlaza = true
    this.moving = false
    const c = tablePoint(table)
    this.heading = Math.atan2(c.x - this.pos.x, c.z - this.pos.z)
  }

  /** Leave the table and go back to wandering (out through the nearest plaza door). */
  release() {
    if (!this.seatAt) return
    this.seatAt = null
    if (!this.inPlaza) { this.queue = this.queue.filter((q) => q.node); return } // still on the way: drop the seat, keep walking
    let best = PLAZA_DOORS[0], bd = Infinity
    for (const d of PLAZA_DOORS) { const q = pointOf(d); const dd = Math.hypot(q.x - this.pos.x, q.z - this.pos.z); if (dd < bd) { bd = dd; best = d } }
    this.queue = [{ ...pointOf(best), node: best }]
  }

  step(dt: number) {
    if (!this.queue.length) {
      if (this.seatAt) { this.moving = false; return } // sitting at the table
      if (this.idle > 0) { this.idle -= dt; this.moving = false; return }
      const options = neighbours(this.node).filter((n) => !this.last || key(n) !== key(this.last))
      const next = options[Math.floor(this.r() * options.length)]
      this.queue.push({ ...pointOf(next), node: next })
    }
    const t = this.queue[0]
    const dx = t.x - this.pos.x, dz = t.z - this.pos.z
    const d = Math.hypot(dx, dz)
    const stepLen = this.speed * dt
    this.moving = true
    if (d > 1e-9) this.heading = Math.atan2(dx, dz)
    if (d <= stepLen) {
      this.pos = { x: t.x, z: t.z }
      this.queue.shift()
      if (t.node) {
        this.last = this.node
        this.node = t.node
        this.inPlaza = false
        if (!this.seatAt && !this.queue.length && this.r() < 0.18) this.idle = 1 + this.r() * 3
      } else {
        this.inPlaza = true // reached a seat
      }
      if (!this.queue.length && this.seatAt) this.moving = false
    } else {
      this.pos = { x: this.pos.x + (dx / d) * stepLen, z: this.pos.z + (dz / d) * stepLen }
      if (!t.node && this.seatAt) this.inPlaza = true // heading in from a door
    }
  }
}
