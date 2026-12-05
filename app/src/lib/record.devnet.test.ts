// Network test: decodes REAL player profiles from the devnet rollup (read-only, public accounts).
// Run: npx tsx --test src/lib/record.devnet.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Connection, PublicKey } from '@solana/web3.js'
import { ENDPOINTS, SLOT_IDS, decodeProfile, decodeRound, profilePda, slotPda } from './game.ts'
import { recordOf } from './record.ts'

test('real devnet profiles decode and add up', async () => {
  const tee = new Connection(ENDPOINTS.devnet.tee, 'confirmed')
  const slots = await tee.getMultipleAccountsInfo(SLOT_IDS.map(slotPda))
  const wallets = new Set<string>()
  slots.forEach((info, s) => { if (info?.data.length) decodeRound(s, info.data).players.forEach((p) => wallets.add(p.wallet)) })
  const ws = [...wallets].slice(0, 10)
  assert.ok(ws.length > 0, 'no players at the tables right now')
  const infos = await tee.getMultipleAccountsInfo(ws.map((w) => profilePda(new PublicKey(w))))
  let checked = 0
  infos.forEach((info, i) => {
    if (!info) return
    const p = decodeProfile(info.data)
    assert.equal(p.player, ws[i])
    assert.equal(p.rounds, p.trueCalls + p.bluffs, 'every round is either a true call or a bluff')
    assert.ok(p.bluffsWon <= p.bluffs)
    assert.ok(p.rightReads <= p.reads)
    const r = recordOf(p)
    if (p.rounds > 0) assert.equal(r.honest, `honest ${p.trueCalls} of ${p.rounds}`)
    checked++
  })
  assert.ok(checked > 0)
})
