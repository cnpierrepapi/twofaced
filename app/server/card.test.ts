// Share card images (his ask 9 Dec): /card/r/<slot>/<round>/<wallet>.png and /card/p/<wallet>.png, drawn on the server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RevealView } from '../src/lib/game.ts'
import { roundCard, profileCard } from '../src/lib/sharecard.ts'
import { HistoryStore } from './history.ts'
import { CardService, renderCard } from './card.ts'

const A = 'Hp4U9fhuq5ib7TqSsRMAS1qH3uzsFCJxY7kFAtwjHZ48'
const B = '8SjYNGpVKhuW8xr9aE1sJqKcU7zH9Hk4tq2GmKkQx3Rz'
const C = 'Dzmxk2qJFjEeFEc7gLvsEC9uWdbjWAiLcRS7GHXLVF9s'
const facts = { line: 0, subject: null, lockA: 0, lockB: 0, closeA: 0, closeB: 0, closeTop: [], hashes: { open: null, lock: null, close: null }, voidReason: 0 }
const p = (wallet: string, call: number, realSide: number, amount: number, payout: number, challenges: { target: number; saysLie: boolean }[] = [], right: boolean[] = [], moved: number[] = []) =>
  ({ wallet, call, realSide, amount, payout, profit: payout - amount, challenges, challengeRight: right, challengeMoved: moved, paid: true })
const LOCK = Date.UTC(2026, 11, 9, 14, 0) / 1000
const crown = (over: Partial<RevealView> = {}): RevealView => ({
  slotId: 9, market: 2, currency: 'SOL', round: 40, result: 2, facts, settledAt: LOCK + 2,
  visibleUp: 0.65, visibleDown: 0.35, realUp: 0.19, realDown: 0.81, fee: 0.0003,
  players: [p(A, 1, 2, 0.01, 0.016), p(B, 1, 1, 0.01, 0), p(C, 2, 2, 0.01, 0.018, [{ target: 0, saysLie: true }], [true], [0.004])],
  ...over,
})
// the race has the longest side words (SOLANA MEME / AI AGENTS): they must still fit
const race = crown({ slotId: 16, market: 4, round: 7, result: 1, players: [p(A, 2, 1, 0.25, 0.41), p(B, 2, 2, 0.25, 0.09)] })
const honest = crown({ round: 41, players: [p(C, 2, 2, 0.01, 0.018), p(B, 1, 1, 0.01, 0.002)] })

const pngSize = (b: Buffer) => ({ sig: b.subarray(0, 8).toString('hex'), w: b.readUInt32BE(16), h: b.readUInt32BE(20) })
const SHOTS = process.env.CARD_SHOTS // set to a folder to save the test cards for a look

const store = new HistoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'twofaced-card-')), 'h.db'))
for (const r of [crown(), race, honest]) store.ingest(r)

test('every card kind draws a 1200x630 PNG small enough for WhatsApp', async () => {
  const cards = {
    bluff: roundCard(crown(), A, {})!, caught: roundCard(crown(), C, {})!, honest: roundCard(honest, C, {})!,
    race: roundCard(race, A, {})!, profile: profileCard(store.dataset(), C, {})!,
    handle: roundCard(crown(), C, { [A]: 'averyveryverylonghandle_x' })!,
    // a long-time player: big counts must fit their columns (the first live card overlapped at 213/362, 9 Dec)
    heavy: { ...profileCard(store.dataset(), C, {})!, name: '@sixteenchars_xy', rounds: 99999, honest: 61234, bluffsWon: 38765, reads: { k: 12345, n: 23456 }, pnl: -1234.5678 },
  }
  assert.equal(cards.race.kind, 'bluff')
  for (const [k, c] of Object.entries(cards)) {
    const png = await renderCard(c)
    const s = pngSize(png)
    assert.equal(s.sig, '89504e470d0a1a0a', `${k} is a PNG`)
    assert.deepEqual([s.w, s.h], [1200, 630], `${k} is 1200x630`)
    assert.ok(png.length < 300_000, `${k} is ${png.length} bytes`)
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, `card-${k}.png`), png)
  }
})

const service = (perMinute = 100) => new CardService(store, () => ({}), { perMinute })

test('serves a winner\'s round card and a profile card as PNG', async () => {
  const s = service()
  const r = (await s.handle(`/card/r/9/40/${A}.png`, '1.1.1.1'))!
  assert.equal(r.status, 200)
  assert.equal(r.type, 'image/png')
  assert.equal(pngSize(r.body as Buffer).w, 1200)
  const pr = (await s.handle(`/card/p/${C}.png`, '1.1.1.1'))!
  assert.equal(pr.status, 200)
})

test('no card for a loser, someone not at the table, an unknown round, a wallet with no rounds, or junk paths', async () => {
  const s = service()
  for (const u of [`/card/r/9/40/${B}.png`, `/card/r/9/40/So11111111111111111111111111111111111111112.png`, `/card/r/9/999/${A}.png`,
    `/card/p/So11111111111111111111111111111111111111112.png`, '/card/r/9/40/notawallet.png', `/card/r/9/40/${A}.jpg`, '/card/../../etc/passwd', '/card/r/-1/40/x.png']) {
    const r = (await s.handle(u, '1.1.1.1'))!
    assert.equal(r.status, 404, u)
  }
  assert.equal(await s.handle('/api/state', '1.1.1.1'), null)
})

test('draws each card once and serves it from memory after that', async () => {
  const s = service()
  await s.handle(`/card/r/9/40/${A}.png`, '1.1.1.1')
  await s.handle(`/card/r/9/40/${A}.png`, '2.2.2.2')
  assert.equal(s.renders, 1)
})

test('a new handle redraws the card (the name on it changed)', async () => {
  let handles: Record<string, string> = {}
  const s = new CardService(store, () => handles, { perMinute: 100 })
  await s.handle(`/card/r/9/40/${A}.png`, '1.1.1.1')
  handles = { [A]: 'alice' }
  await s.handle(`/card/r/9/40/${A}.png`, '1.1.1.1')
  assert.equal(s.renders, 2)
})

test('limits fresh draws per visitor; cached cards still come back', async () => {
  const s = service(2)
  assert.equal((await s.handle(`/card/r/9/40/${A}.png`, '9.9.9.9'))!.status, 200)
  assert.equal((await s.handle(`/card/r/9/40/${C}.png`, '9.9.9.9'))!.status, 200)
  assert.equal((await s.handle(`/card/p/${C}.png`, '9.9.9.9'))!.status, 429)
  assert.equal((await s.handle(`/card/r/9/40/${A}.png`, '9.9.9.9'))!.status, 200)
  assert.equal((await s.handle(`/card/p/${C}.png`, '8.8.8.8'))!.status, 200)
})

test('the same paths with .json give the card itself, so the app writes post text that matches the picture', async () => {
  const s = service()
  const r = (await s.handle(`/card/p/${C}.json`, '1.1.1.1'))!
  assert.equal(r.status, 200)
  assert.equal(r.type, 'application/json')
  const card = JSON.parse(String(r.body))
  assert.equal(card.type, 'profile')
  assert.equal(card.wallet, C)
  assert.equal((await s.handle(`/card/r/9/40/${A}.json`, '1.1.1.1'))!.status, 200)
  assert.equal((await s.handle(`/card/r/9/40/${B}.json`, '1.1.1.1'))!.status, 404)
  assert.equal(s.renders, 0) // no picture drawn for JSON
})
