import test from 'node:test'
import assert from 'node:assert/strict'
import { callCounts, cardAsk, nextStep, openRound, shortSides, tableOrder } from './cards.ts'
import { MARKETS } from '../../../app/src/lib/markets.ts'

const round = (o: any): any => ({ slotId: 1, market: 2, currency: 'SOL', status: 'open', lockTs: 1000, players: [], facts: { line: 0 }, ...o })
const live: any = { crown: { top: [], champions: [{ lockTs: 1000, address: 'x', name: 'GAS / SOL' }] }, names: {} }

test('each card asks its own question with this round\'s numbers', () => {
  assert.equal(cardAsk(round({}), 2, live), 'GAS / SOL is #1. Still top 3 at the close?')
  assert.equal(cardAsk(round({ lockTs: 5 }), 2, live), 'Is the #1 pool still top 3 at the close?')
  assert.equal(cardAsk(round({ facts: { line: 729 } }), 3, live), 'Over or under 729.5 new pools?')
  assert.equal(cardAsk(round({ facts: { line: 2861 } }), 0, live), 'Over or under 2,861.5 new pools?')
  assert.equal(cardAsk(round({ facts: { line: 40 } }), 1, live), 'Over or under 40.5 new pools trading $100+?')
})
test('no round or no numbers yet still reads as a question', () => {
  for (const m of MARKETS) assert.match(cardAsk(null, m.id, null), /\?$/)
})
test('sides fit on a card', () => { for (const m of MARKETS) for (const s of shortSides(m.id)) assert.ok(s.length <= 5, s) })
test('a card bets on the open round that closes first, in its own currency', () => {
  const state: any = { rounds: [round({ slotId: 8, lockTs: 1300 }), round({ slotId: 9, lockTs: 1000 }), round({ slotId: 48, currency: 'SKR', lockTs: 900 }), round({ slotId: 10, status: 'locked', lockTs: 950 }), round({ slotId: 1, market: 0, lockTs: 910 })] }
  assert.equal(openRound(state, 2, 'SOL', 900)!.slotId, 9)
  assert.equal(openRound(state, 2, 'SOL', 1000)!.slotId, 8)
  assert.equal(openRound(state, 2, 'SOL', 1300), null)
  assert.equal(openRound(state, 2, 'SKR', 800)!.slotId, 48)
  assert.equal(openRound(null, 2, 'SOL', 1), null)
})
test('calls are counted by what people said', () => assert.deepEqual(callCounts({ players: [{ call: 1 }, { call: 2 }, { call: 1 }] } as any), [2, 1]))
test('a table never reorders: whoever is listed keeps their place when others join', () => {
  assert.deepEqual(tableOrder(4, 2), [2, 0, 1, 3])
  assert.deepEqual(tableOrder(3, -1), [0, 1, 2])
  for (let n = 1; n < 12; n++) assert.deepEqual(tableOrder(n + 1, 0).slice(0, n), tableOrder(n, 0))
})
test('the bet button always has a next step', () => {
  assert.equal(nextStep({ wallet: null, signedIn: false, inPlay: null }, 1), 'connect')
  assert.equal(nextStep({ wallet: 'w', signedIn: false, inPlay: null }, 1), 'signin')
  assert.equal(nextStep({ wallet: 'w', signedIn: true, inPlay: 0 }, null), 'add')
  assert.equal(nextStep({ wallet: 'w', signedIn: true, inPlay: 0.004 }, 0.01), 'add')
  assert.equal(nextStep({ wallet: 'w', signedIn: true, inPlay: 0.004 }, 0.004), 'place')
  assert.equal(nextStep({ wallet: 'w', signedIn: true, inPlay: null }, 0.004), 'place')
})
