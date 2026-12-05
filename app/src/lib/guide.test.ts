import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GUIDE_KEY, markGuideSeen, shouldShowGuide } from './guide.ts'

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m } }

test('first visit shows the guide, later visits do not', () => {
  const s = mem()
  assert.equal(shouldShowGuide(s), true)
  markGuideSeen(s)
  assert.equal(s.m.get(GUIDE_KEY), '1')
  assert.equal(shouldShowGuide(s), false)
})

test('storage that throws (private browsing) still shows the guide and never crashes', () => {
  const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
  assert.equal(shouldShowGuide(broken), true)
  assert.doesNotThrow(() => markGuideSeen(broken))
})

test('no storage at all (server render) shows the guide', () => {
  assert.equal(shouldShowGuide(undefined), true)
})
