// The "it's in" dialog after a bet or a call-out lands (his pick 7 Dec night: tell after it lands, with confetti).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { betLanded, calloutLanded, wantsConfetti } from './landed.ts'

const noDash = (s: { title: string; body: string[] }) => assert.doesNotMatch(`${s.title} ${s.body.join(' ')}`, /—/)

test('a bluff: says both sides, the amount, and that the real side stays sealed', () => {
  const d = betLanded({ call: 'OVER', real: 'UNDER', amountText: '0.010', currency: 'SOL' })
  assert.equal(d.title, 'Your bet is in')
  const text = d.body.join(' ')
  assert.match(text, /told the table OVER/)
  assert.match(text, /money's on UNDER/)
  assert.match(text, /0\.010 SOL/)
  assert.match(text, /sealed until the reveal/)
  assert.match(text, /bluff/i)
  noDash(d)
})

test('playing it straight reads differently from a bluff', () => {
  const d = betLanded({ call: 'HOLDS', real: 'HOLDS', amountText: '0.5', currency: 'SOL' })
  const text = d.body.join(' ')
  assert.match(text, /HOLDS too/)
  assert.match(text, /straight/i)
  assert.doesNotMatch(text, /bluff/i)
  noDash(d)
})

test('a call-out names the person and says what a right and a wrong read pay', () => {
  const lie = calloutLanded({ target: 'Dusk Otter', saysLie: true })
  assert.equal(lie.title, 'You called Dusk Otter a LIAR')
  const honest = calloutLanded({ target: 'Velvet Fox', saysLie: false })
  assert.equal(honest.title, 'You called Velvet Fox HONEST')
  for (const d of [lie, honest]) {
    const text = d.body.join(' ')
    assert.match(text, /right/i)
    assert.match(text, /wrong/i)
    assert.match(text, /reveal/)
    noDash(d)
  }
})

test('confetti only for people who have not asked their system for less motion', () => {
  assert.equal(wantsConfetti(false), true)
  assert.equal(wantsConfetti(true), false)
})
