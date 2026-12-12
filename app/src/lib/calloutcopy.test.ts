// Call-outs take the whole profit, split by bet size (settlement.rs, live since 10 Dec). Every place that explains them
// has to say so: none may still say "a cut" (his call 12 Dec: match the wording everywhere).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const FILES = ['../Help.tsx', '../Market.tsx', '../landing/Landing.tsx', './landed.ts', './litepaper.ts', './roadmap.ts', './addpause.ts', '../../../README.md']
const read = (f: string) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')

test('no page says a call-out takes "a cut" of the winnings', () => {
  // the README is one folder above app/: Railway builds app/ on its own, so skip it when it isn't there
  for (const f of FILES.filter((x) => fs.existsSync(new URL(x, import.meta.url))))
    assert.doesNotMatch(read(f), /(takes?|take) a cut|a cut of (their|yours|the)/i, f)
})

test('how to play and the call-out popup say you take their winnings, and that it is split', () => {
  assert.match(read('../Help.tsx'), /Read someone right and you take their winnings/)
  assert.match(read('../Help.tsx'), /split (it|them) by bet size/)
  assert.match(read('./landed.ts'), /Read them right and you take their winnings/)
  assert.match(read('../landing/Landing.tsx'), /you take the liars' winnings/)
})
