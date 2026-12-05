import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aliasFor, tableLabels } from './names.ts'

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
// random base58 addresses (making real keypairs made the 10,000-table test take 96 s)
const wallet = () => Array.from({ length: 44 }, () => B58[Math.floor(Math.random() * 58)]).join('')

test('same wallet, same alias, every time', () => {
  const w = wallet()
  assert.equal(aliasFor(w), aliasFor(w))
  assert.match(aliasFor(w), /^[A-Z][a-z]+ [A-Z][a-z]+$/)
})

test('aliases spread out: 10,000 wallets give at least 5,000 different names', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 10_000; i++) seen.add(aliasFor(wallet()))
  assert.ok(seen.size >= 5_000, `only ${seen.size} distinct`)
})

test('labels at one table are always unique (10,000 full tables of 32)', () => {
  for (let t = 0; t < 10_000; t++) {
    const ws = Array.from({ length: 32 }, wallet)
    const labels = tableLabels(ws)
    assert.equal(new Set(labels).size, 32)
  }
})

test('a clash at the table adds the last 4 characters of the wallet, only to the clashing rows', () => {
  // find two wallets with the same alias
  const byAlias = new Map<string, string>()
  let pair: [string, string] | null = null
  while (!pair) {
    const w = wallet()
    const a = aliasFor(w)
    const other = byAlias.get(a)
    if (other) pair = [other, w]
    else byAlias.set(a, w)
  }
  const loner = [...byAlias.values()].find((w) => aliasFor(w) !== aliasFor(pair![0]))!
  const labels = tableLabels([pair[0], loner, pair[1]])
  assert.equal(labels[0], `${aliasFor(pair[0])} ·${pair[0].slice(-4)}`)
  assert.equal(labels[1], aliasFor(loner))
  assert.equal(labels[2], `${aliasFor(pair[1])} ·${pair[1].slice(-4)}`)
})

test('a claimed handle replaces the alias', () => {
  const a = wallet(), b = wallet()
  const labels = tableLabels([a, b], { [a]: 'degen_kate' })
  assert.equal(labels[0], '@degen_kate')
  assert.equal(labels[1], aliasFor(b))
})
