import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BODY_R as BODY, LAYOUT, TABLES, TABLE_TOP_R as TOP, Walker, insideBuilding, onWalkable, seatPoint, tablePoint } from './nav.ts'

test('the layout has buildings and the plaza block is empty', () => {
  assert.ok(LAYOUT.buildings.length > 20)
  for (const b of LAYOUT.buildings) assert.ok(!(b.x0 < 4 && b.x1 > -4 && b.z0 < 4 && b.z1 > -4), 'building on the plaza')
})

test('no building pokes into a street (characters walk the streets)', () => {
  for (const b of LAYOUT.buildings) {
    for (const s of LAYOUT.streets) {
      assert.ok(b.x1 <= s - 2 || b.x0 >= s + 2, `building x ${b.x0}..${b.x1} crosses street x=${s}`)
      assert.ok(b.z1 <= s - 2 || b.z0 >= s + 2, `building z ${b.z0}..${b.z1} crosses street z=${s}`)
    }
  }
})

test('50 walkers x 20,000 steps never enter a building and never leave walkable ground', () => {
  const ws = Array.from({ length: 50 }, (_, k) => new Walker(k * 7919 + 13))
  for (let step = 0; step < 20_000; step++) {
    for (const [k, w] of ws.entries()) {
      // every so often a walker is sent to a card table, later released
      if (step % 2500 === k % 2500) w.seat(k % TABLES, k % 7)
      if (step % 2500 === (k * 37 + 1200) % 2500) w.release()
      w.step(1 / 30)
      const p = w.pos
      assert.ok(!insideBuilding(p.x, p.z, 0.35), `walker ${k} inside a building at step ${step}: ${p.x.toFixed(2)},${p.z.toFixed(2)}`)
      assert.ok(onWalkable(p.x, p.z), `walker ${k} off the walkable ground at step ${step}: ${p.x.toFixed(2)},${p.z.toFixed(2)}`)
    }
  }
})

test('seated walkers actually reach their seat, and seats sit on the plaza or the street around it', () => {
  for (let t = 0; t < TABLES; t++) for (let s = 0; s < 7; s++) {
    const p = seatPoint(t, s)
    assert.ok(onWalkable(p.x, p.z) && !insideBuilding(p.x, p.z, 0.35))
  }
  const w = new Walker(99)
  w.seat(1, 3)
  for (let i = 0; i < 30 * 60; i++) w.step(1 / 30)
  const goal = seatPoint(1, 3)
  assert.ok(Math.hypot(w.pos.x - goal.x, w.pos.z - goal.z) < 0.1, `did not arrive: ${w.pos.x},${w.pos.z}`)
  assert.equal(w.moving, false)
})

test('walkers face where they are going (heading follows movement)', () => {
  const w = new Walker(5)
  for (let i = 0; i < 300; i++) {
    const a = { ...w.pos }
    w.step(1 / 30)
    const dx = w.pos.x - a.x, dz = w.pos.z - a.z
    if (Math.hypot(dx, dz) > 1e-4) {
      const want = Math.atan2(dx, dz)
      const d = Math.atan2(Math.sin(want - w.heading), Math.cos(want - w.heading))
      assert.ok(Math.abs(d) < 0.01, `heading off by ${d}`)
    }
  }
})

test('a walker placed straight at a seat stays there, then leaves through the streets when released', () => {
  const w = new Walker(321)
  w.placeAt(2, 4)
  const s = seatPoint(2, 4)
  assert.ok(Math.hypot(w.pos.x - s.x, w.pos.z - s.z) < 1e-9)
  for (let i = 0; i < 300; i++) { w.step(1 / 30); assert.ok(Math.hypot(w.pos.x - s.x, w.pos.z - s.z) < 1e-9, 'moved while seated') }
  w.release()
  for (let i = 0; i < 30 * 120; i++) {
    w.step(1 / 30)
    assert.ok(!insideBuilding(w.pos.x, w.pos.z, 0.35) && onWalkable(w.pos.x, w.pos.z), `left badly at ${w.pos.x},${w.pos.z}`)
  }
  assert.ok(Math.hypot(w.pos.x - s.x, w.pos.z - s.z) > 2, 'never left the table')
})

test('five card tables, one per market: no two tables or their seats overlap', () => {
  assert.equal(TABLES, 5)
  for (let a = 0; a < TABLES; a++) for (let b = a + 1; b < TABLES; b++) {
    const p = tablePoint(a), q = tablePoint(b)
    assert.ok(Math.hypot(p.x - q.x, p.z - q.z) > 2 * TOP + 1, `tables ${a} and ${b} too close`)
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) {
      const s = seatPoint(a, i), u = seatPoint(b, j)
      // room for one person to walk between two tables' seats
      assert.ok(Math.hypot(s.x - u.x, s.z - u.z) > 4 * BODY, `no aisle between seat ${a}.${i} and ${b}.${j}`)
    }
  }
})

// ------------------------------------------------------------------ the crowd (7 Dec: people walked through each other and the tables)

import { BODY_R, Crowd, TABLE_TOP_R } from './nav.ts'

/** 33 walkers (the live bot count plus extras), some sent to seats and released now and then, like the landing. */
function crowdRun(seconds: number, onFrame: (c: Crowd, step: number) => void, n = 33) {
  const ws = Array.from({ length: n }, (_, k) => new Walker(k * 7919 + 13))
  const c = new Crowd(ws)
  const dt = 1 / 30
  for (let step = 0; step < seconds * 30; step++) {
    for (const [k, w] of ws.entries()) {
      if (step % 2500 === (k * 61) % 2500 && k % 3 === 0) w.seat(k % TABLES, Math.floor(k / TABLES) % 7)
      if (step % 2500 === (k * 37 + 1200) % 2500) w.release()
    }
    c.step(dt)
    onFrame(c, step)
  }
  return c
}

test('nobody walks through anybody: 33 people, 10 minutes, bodies never overlap', () => {
  let worst = Infinity, at = -1
  crowdRun(600, (c, step) => {
    const ws = c.walkers
    for (let i = 0; i < ws.length; i++) for (let j = i + 1; j < ws.length; j++) {
      const d = Math.hypot(ws[i].pos.x - ws[j].pos.x, ws[i].pos.z - ws[j].pos.z)
      if (d < worst) { worst = d; at = step }
    }
  })
  // a bump may squeeze a little, never through: centres stay at least 80% of a body width apart
  assert.ok(worst >= 2 * BODY_R * 0.8, `two people ${worst.toFixed(2)} apart at step ${at} (bodies are ${(2 * BODY_R).toFixed(2)} wide)`)
})

test('nobody walks through a card table (people sit at its edge, nobody stands in it)', () => {
  crowdRun(600, (c, step) => {
    for (const [k, w] of c.walkers.entries()) for (let t = 0; t < TABLES; t++) {
      const p = tablePoint(t)
      const d = Math.hypot(w.pos.x - p.x, w.pos.z - p.z)
      assert.ok(d >= TABLE_TOP_R + BODY_R * 0.8, `walker ${k} inside table ${t} at step ${step} (${d.toFixed(2)} from its centre)`)
    }
  })
})

test('the crowd still keeps to the streets and the plaza, never inside a building', () => {
  crowdRun(600, (c, step) => {
    for (const [k, w] of c.walkers.entries()) {
      assert.ok(!insideBuilding(w.pos.x, w.pos.z, 0.35), `walker ${k} inside a building at step ${step}`)
      assert.ok(onWalkable(w.pos.x, w.pos.z), `walker ${k} off the walkable ground at step ${step}`)
    }
  })
})

test('two people walking straight at each other in one lane both get past (nobody stuck)', () => {
  // find two walkers on the same lane heading toward each other by starting them at the two ends of one street
  const a = new Walker(1), b = new Walker(2)
  a.debugPlace({ x: -17, z: -5 }, { x: -7, z: -5 })
  b.debugPlace({ x: -7, z: -5 }, { x: -17, z: -5 })
  const c = new Crowd([a, b])
  let minD = Infinity
  for (let i = 0; i < 30 * 15; i++) { c.step(1 / 30); minD = Math.min(minD, Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z)) }
  assert.ok(minD >= 2 * BODY_R * 0.8, `they overlapped (${minD.toFixed(2)})`)
  assert.ok(a.pos.x > -9 || a.progressed > 9, `a stuck at ${a.pos.x.toFixed(2)}`)
  assert.ok(b.pos.x < -15 || b.progressed > 9, `b stuck at ${b.pos.x.toFixed(2)}`)
})

test('in a crowd, everyone sent to a seat still gets there', () => {
  const ws = Array.from({ length: 33 }, (_, k) => new Walker(k * 104729 + 7))
  const c = new Crowd(ws)
  ws.slice(0, 15).forEach((w, k) => w.seat(k % TABLES, Math.floor(k / TABLES)))
  for (let i = 0; i < 30 * 120; i++) c.step(1 / 30)
  ws.slice(0, 15).forEach((w, k) => {
    const s = seatPoint(k % TABLES, Math.floor(k / TABLES))
    assert.ok(Math.hypot(w.pos.x - s.x, w.pos.z - s.z) < 0.1, `walker ${k} never reached its seat (${w.pos.x.toFixed(2)}, ${w.pos.z.toFixed(2)})`)
  })
})
