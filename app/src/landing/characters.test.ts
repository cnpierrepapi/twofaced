import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KINDS, coloursFor, hashOf, kindFor, makeActor } from './characters.ts'

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const wallet = () => Array.from({ length: 44 }, () => B58[Math.floor(Math.random() * 58)]).join('')

test('every wallet gets a real skin and mask colour (10,000 wallets, incl. hashes >= 2^31)', () => {
  let big = 0
  for (let i = 0; i < 10_000; i++) {
    const w = wallet()
    if (hashOf(w) >= 2 ** 31) big++
    const c = coloursFor(w)
    assert.equal(typeof c.skin, 'number', w)
    assert.equal(typeof c.mask, 'number', w)
  }
  assert.ok(big > 1000, 'the sample must include large hashes')
})

test('same wallet, same character; all four kinds show up', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 400; i++) { const w = wallet(); assert.equal(kindFor(w), kindFor(w)); seen.add(kindFor(w)) }
  assert.deepEqual([...seen].sort(), [...KINDS].sort())
})

test('every kind builds, animates and flashes without throwing', () => {
  for (const k of KINDS) {
    const a = makeActor(wallet(), k)
    assert.doesNotThrow(() => { a.update(1.3, 1); a.update(2.1, 0); a.setExposed(1); a.setExposed(0) })
    assert.ok(a.root.children.length > 0)
  }
})
