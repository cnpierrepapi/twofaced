import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LAYOUT, Walker, insideBuilding, onWalkable, seatPoint } from './nav.ts'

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
      if (step % 2500 === k % 2500) w.seat(k % 3, k % 7)
      if (step % 2500 === (k * 37 + 1200) % 2500) w.release()
      w.step(1 / 30)
      const p = w.pos
      assert.ok(!insideBuilding(p.x, p.z, 0.35), `walker ${k} inside a building at step ${step}: ${p.x.toFixed(2)},${p.z.toFixed(2)}`)
      assert.ok(onWalkable(p.x, p.z), `walker ${k} off the walkable ground at step ${step}: ${p.x.toFixed(2)},${p.z.toFixed(2)}`)
    }
  }
})

test('seated walkers actually reach their seat, and seats sit on the plaza or the street around it', () => {
  for (let t = 0; t < 3; t++) for (let s = 0; s < 7; s++) {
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
