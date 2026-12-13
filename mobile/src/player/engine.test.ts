// The phone's player engine against a fake chain: who signs what, where it is sent, what the player is told.
// Same rules as the web app (lib/usePlayer.ts, PLAN 16): the wallet signs ONE message at sign-in and only plain
// transfers into the play key; the play key signs everything else with no popup. Run: npx tsx --test src
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js'
import nacl from 'tweetnacl'
import { DELEGATION_PROGRAM_ID, deriveEphemeralAta } from '@magicblock-labs/ephemeral-rollups-sdk'
import { NATIVE_MINT, TOKEN_PROGRAM_ID } from '@solana/spl-token'
import { derivePlayKey, fundPlan, playKeyMessage } from '../../../app/src/lib/playkey.ts'
import { profilePda } from '../../../app/src/lib/game.ts'
import { tokenAccount } from '../../../app/src/lib/tx.ts'
import { ADDS_PAUSED_NOTE } from '../../../app/src/lib/addpause.ts'
import { NO_WALLET_APP, PlayerEngine, noWalletApp, plain, type ConnLike, type EngineDeps } from './engine.ts'

type Acct = { lamports: number; owner: PublicKey; data: Buffer }
const token = (amount: bigint) => { const d = Buffer.alloc(165); d.writeBigUInt64LE(amount, 64); return d }

class FakeConn implements ConnLike {
  accounts = new Map<string, Acct>()
  sent: Transaction[] = []
  failWith: string | null = null
  constructor(public name: string) {}
  set(k: PublicKey, a: Partial<Acct>) { this.accounts.set(k.toBase58(), { lamports: 0, owner: SystemProgram.programId, data: Buffer.alloc(0), ...a }) }
  async getMultipleAccountsInfo(keys: PublicKey[]) { return keys.map((k) => this.accounts.get(k.toBase58()) ?? null) as any }
  async getAccountInfo(k: PublicKey) { return (this.accounts.get(k.toBase58()) ?? null) as any }
  async getBalance(k: PublicKey) { return this.accounts.get(k.toBase58())?.lamports ?? 0 }
  async getLatestBlockhash() { return { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 100 } }
  async getMinimumBalanceForRentExemption() { return 2_039_280 }
  async getProgramAccounts() { return [] as any }
  async sendRawTransaction(raw: Buffer | Uint8Array) {
    const tx = Transaction.from(Buffer.from(raw))
    if (!tx.verifySignatures()) throw new Error('bad signatures')
    this.sent.push(tx)
    return `sig${this.sent.length}`
  }
  async getSignatureStatuses() {
    const err = this.failWith ? { InstructionError: [0, { Custom: Number(this.failWith) }] } : null
    return { value: [{ confirmationStatus: 'confirmed', err }] } as any
  }
}

function setup(o: { network?: 'devnet' | 'mainnet'; decline?: boolean } = {}) {
  const walletKp = Keypair.generate()
  const base = new FakeConn('base'), tee = new FakeConn('tee')
  const store = new Map<string, string>()
  const walletCalls: string[] = []
  const signed: Uint8Array[] = []
  const deps: EngineDeps = {
    network: o.network ?? 'devnet',
    base, tee: () => tee,
    authToken: async () => ({ token: 't', expiresAt: Date.now() + 86_400_000 }),
    wallet: {
      connect: async () => { walletCalls.push('connect'); return walletKp.publicKey },
      disconnect: async () => { walletCalls.push('disconnect') },
      signMessage: async (m) => { walletCalls.push('signMessage'); if (o.decline) throw new Error('User rejected the request'); signed.push(m); return nacl.sign.detached(m, walletKp.secretKey) },
      signTransaction: async (tx) => { walletCalls.push('signTransaction'); if (o.decline) throw new Error('User rejected the request'); tx.partialSign(walletKp); return tx },
    },
    store: { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v) }, del: async (k) => { store.delete(k) } },
    sleep: async () => {},
    onChange: () => {},
  }
  return { e: new PlayerEngine(deps), walletKp, base, tee, store, walletCalls, signed, deps }
}

async function signedIn(o: Parameters<typeof setup>[0] = {}) {
  const t = setup(o)
  t.base.set(t.walletKp.publicKey, { lamports: 1_000_000_000 })
  await t.e.connect()
  await t.e.signIn()
  return t
}

test('sign in: the wallet signs exactly the shared play-key message (same key as the web app), once', async () => {
  const { e, walletKp, signed, walletCalls } = await signedIn()
  assert.deepEqual(walletCalls, ['connect', 'signMessage'])
  assert.equal(new TextDecoder().decode(signed[0]), playKeyMessage(walletKp.publicKey.toBase58(), 'devnet'))
  const want = await derivePlayKey(nacl.sign.detached(signed[0], walletKp.secretKey))
  assert.equal(e.state.address, want.publicKey.toBase58())
  assert.equal(e.state.signedIn, true)
})

test('the play key is remembered: reconnecting the same wallet signs in with no popup', async () => {
  const t = await signedIn()
  const key = t.e.state.address
  const again = new PlayerEngine({ ...t.deps })
  t.walletCalls.length = 0
  await again.connect()
  assert.deepEqual(t.walletCalls, ['connect'], 'no signMessage the second time')
  assert.equal(again.state.address, key)
  assert.equal(again.state.signedIn, true)
})

test('disconnect forgets the play key on this phone', async () => {
  const t = await signedIn()
  await t.e.disconnect()
  assert.equal(t.store.size, 0)
  assert.equal(t.e.state.signedIn, false)
  assert.equal(t.e.state.wallet, null)
})

test('declining in the wallet: plain words, nothing sent', async () => {
  const t = setup({ decline: true })
  await t.e.connect()
  await t.e.signIn()
  assert.deepEqual(t.e.state.busy, { kind: 'error', what: 'sign in', message: 'You closed the wallet window. Nothing was sent.' })
  assert.equal(t.base.sent.length, 0)
})

test('first add: the wallet signs one plain transfer of exactly fundPlan; the play key signs the seat and the add', async () => {
  const t = await signedIn()
  t.walletCalls.length = 0
  await t.e.deposit('SOL', '0.004')
  assert.equal(t.e.state.busy.kind, 'done', JSON.stringify(t.e.state.busy))
  assert.deepEqual(t.walletCalls, ['signTransaction'])
  const k = new PublicKey(t.e.state.address!)
  const plan = fundPlan({ wallet: t.walletKp.publicKey, playKey: k, currency: 'SOL', mint: NATIVE_MINT, units: 4_000_000n, first: true, playKeyLamports: 0n, network: 'devnet' })
  const [w, seat, add] = t.base.sent
  assert.equal(t.base.sent.length, 3)
  assert.ok(w.feePayer!.equals(t.walletKp.publicKey))
  assert.equal(w.instructions.length, 1)
  assert.ok(w.instructions[0].programId.equals(SystemProgram.programId))
  assert.equal(w.instructions[0].data.readBigUInt64LE(4), plan.lamports)
  for (const tx of [seat, add]) { assert.ok(tx.feePayer!.equals(k)); assert.equal(tx.signatures.length, 1) }
  assert.equal(t.tee.sent.length, 0)
})

test('mainnet adds are open again (10 Dec evening, the rollup reads the new rent): an add is not refused by the pause', async () => {
  const t = await signedIn({ network: 'mainnet' })
  await t.e.deposit('SOL', '0.01')
  assert.notDeepEqual(t.e.state.busy, { kind: 'error', what: 'add SOL', message: ADDS_PAUSED_NOTE })
})

test('a bet goes to the rollup signed by the play key alone, then "Your bet is in"', async () => {
  const t = await signedIn()
  t.walletCalls.length = 0
  await t.e.bet({ slotId: 8, currency: 'SOL', call: 1, real: 2, text: '0.002', sides: ['HOLDS', 'FALLS'] })
  assert.deepEqual(t.walletCalls, [])
  assert.equal(t.tee.sent.length, 1)
  assert.equal(t.base.sent.length, 0)
  assert.equal(t.tee.sent[0].feePayer!.toBase58(), t.e.state.address)
  assert.equal(t.e.state.justLanded?.title.length! > 0, true)
})

test('a call-out goes to the rollup signed by the play key, and lands a dialog', async () => {
  const t = await signedIn()
  await t.e.challenge({ slotId: 8, target: 2, saysLie: true, targetName: 'Lofty Hawk' })
  assert.equal(t.tee.sent.length, 1)
  assert.match(JSON.stringify(t.e.state.justLanded), /Lofty Hawk/)
})

test('program errors come back in plain words', async () => {
  const cases: [string, string][] = [
    ['6006', 'Betting just closed for this round.'],
    ['6009', 'You already have a bet in this round.'],
    ['6010', 'This round is full (32 players). Catch the next one.'],
    ['6012', 'Place a bet in this round first, then call people out.'],
    ['6016', 'You have used all 3 call-outs this round.'],
  ]
  for (const [code, words] of cases) {
    const t = await signedIn()
    t.tee.failWith = code
    await t.e.bet({ slotId: 8, currency: 'SOL', call: 1, real: 1, text: '0.001', sides: ['A', 'B'] })
    assert.equal(t.e.state.busy.kind === 'error' && t.e.state.busy.message, words, code)
  }
})

test('betting before sign-in says sign in first', async () => {
  const t = setup()
  await t.e.connect()
  await t.e.bet({ slotId: 8, currency: 'SOL', call: 1, real: 1, text: '0.001', sides: ['A', 'B'] })
  assert.equal(t.e.state.busy.kind === 'error' && t.e.state.busy.message, 'Sign in first (top right).')
})

test('balances: wallet SOL from Solana, in play from the rollup copy of the game account', async () => {
  const t = await signedIn()
  const k = new PublicKey(t.e.state.address!)
  t.base.set(t.walletKp.publicKey, { lamports: 250_000_000 })
  t.base.set(k, { lamports: 1_000_000 })
  t.base.set(profilePda(k), { owner: DELEGATION_PROGRAM_ID, lamports: 1 })
  t.base.set(deriveEphemeralAta(k, NATIVE_MINT)[0], { owner: DELEGATION_PROGRAM_ID, lamports: 1 })
  t.tee.set(tokenAccount(k, NATIVE_MINT), { owner: TOKEN_PROGRAM_ID, data: token(4_000_000n), lamports: 1 })
  await t.e.refresh()
  assert.equal(t.e.state.money.SOL.wallet, 0.25)
  assert.equal(t.e.state.money.SOL.inPlay, 0.004)
  assert.equal(t.e.state.money.SOL.live, true)
  assert.equal(t.e.state.keyLamports, 1_000_000n)
  assert.equal(t.e.state.joined, true)
})

test('taking out more than is in play is refused before anything is signed', async () => {
  const t = await signedIn()
  t.walletCalls.length = 0
  await t.e.withdraw('SOL', '5', false)
  assert.equal(t.e.state.busy.kind === 'error' && t.e.state.busy.message, 'That is more than you have in play.')
  assert.deepEqual(t.walletCalls, [])
})

test('reopening the app with a wallet the phone already knows: no popup at all, the play key is back', async () => {
  const t = await signedIn()
  const key = t.e.state.address
  const again = new PlayerEngine({ ...t.deps })
  t.walletCalls.length = 0
  await again.adopt(t.walletKp.publicKey)
  assert.deepEqual(t.walletCalls, [])
  assert.equal(again.state.wallet, t.walletKp.publicKey.toBase58())
  assert.equal(again.state.address, key)
  assert.equal(again.state.signedIn, true)
})

test('a remembered play key from ANOTHER wallet is not used', async () => {
  const t = await signedIn()
  const other = Keypair.generate()
  const again = new PlayerEngine({ ...t.deps })
  await again.adopt(other.publicKey)
  assert.equal(again.state.address, null)
  assert.equal(again.state.signedIn, false)
})

test('free test SOL: a wallet that connects with under 0.05 SOL asks the drip once and is told', async () => {
  const t = setup()
  const asked: string[] = []
  const e = new PlayerEngine({ ...t.deps, drip: async (w) => { asked.push(w); return { sent: true, message: 'We sent you 0.1 test SOL to play with.' } } })
  t.base.set(t.walletKp.publicKey, { lamports: 1_000_000 })
  await e.connect()
  assert.deepEqual(asked, [t.walletKp.publicKey.toBase58()])
  assert.deepEqual(e.state.busy, { kind: 'done', what: 'we sent you 0.1 test SOL to play with', link: '' })
  await e.refresh()
  await e.adopt(t.walletKp.publicKey)
  assert.equal(asked.length, 1, 'asked once per wallet')
})

test('free test SOL: a wallet with enough SOL never asks; a refusal shows the server words', async () => {
  const t = setup()
  const asked: string[] = []
  const rich = new PlayerEngine({ ...t.deps, drip: async (w) => { asked.push(w); return { sent: false, message: '' } } })
  t.base.set(t.walletKp.publicKey, { lamports: 200_000_000 })
  await rich.connect()
  assert.equal(asked.length, 0)
  const u = setup()
  const poor = new PlayerEngine({ ...u.deps, drip: async () => ({ sent: false, message: 'The free test SOL ran out. Get some at faucet.solana.com.' }) })
  await poor.connect()
  assert.deepEqual(poor.state.busy, { kind: 'error', what: 'free test SOL', message: 'The free test SOL ran out. Get some at faucet.solana.com.' })
})

test('the wallet app switches to ANOTHER account: the old play key is dropped, never mixed with the new wallet', async () => {
  const t = await signedIn()
  const oldKey = t.e.state.address
  const other = Keypair.generate()
  t.base.set(other.publicKey, { lamports: 100_000_000 })
  await t.e.adopt(other.publicKey)
  assert.equal(t.e.state.wallet, other.publicKey.toBase58())
  assert.notEqual(t.e.state.address, oldKey, 'old play key gone')
  assert.equal(t.e.state.address, null)
  assert.equal(t.e.state.signedIn, false, 'must sign in again with the new wallet')
  // and nothing can be sent from the old key to the new wallet
  t.walletCalls.length = 0
  await t.e.sendHome()
  assert.equal(t.e.state.busy.kind === 'error' && t.e.state.busy.message, 'Sign in first (top right).')
  assert.equal(t.base.sent.filter((x) => x.feePayer?.toBase58() === oldKey).length, 0)
})

// ---------------------------------------------------------------- take out + send home (his ask 10 Dec)
import { homePlan, sweepPlan, takeOutTopUp } from '../../../app/src/lib/playkey.ts'
import { EPHEMERAL_SPL_TOKEN_PROGRAM_ID } from '@magicblock-labs/ephemeral-rollups-sdk'
import type { TransactionInstruction } from '@solana/web3.js'

const ixText = (ix: TransactionInstruction) => [ix.programId.toBase58(), ...ix.keys.map((k) => `${k.pubkey.toBase58()}:${k.isSigner ? 's' : ''}${k.isWritable ? 'w' : ''}`), Buffer.from(ix.data).toString('base64')].join('|')
const same = (a: TransactionInstruction[], b: TransactionInstruction[]) => assert.deepEqual(a.map(ixText), b.map(ixText))

/** A signed-in player with `units` lamports in play on the rollup and `keyLamports` in the play key on Solana. */
async function inGame(o: { units: bigint; keyLamports: bigint; walletLamports?: bigint }) {
  const t = await signedIn()
  const k = new PublicKey(t.e.state.address!)
  t.base.set(t.walletKp.publicKey, { lamports: Number(o.walletLamports ?? 39_495_000n) })
  t.base.set(k, { lamports: Number(o.keyLamports) })
  t.base.set(profilePda(k), { owner: DELEGATION_PROGRAM_ID, lamports: 1 })
  t.base.set(tokenAccount(k, NATIVE_MINT), { owner: TOKEN_PROGRAM_ID, data: token(0n), lamports: 2_039_280 }) // play key's wSOL account exists
  t.base.set(deriveEphemeralAta(k, NATIVE_MINT)[0], { owner: DELEGATION_PROGRAM_ID, lamports: 1 })
  t.tee.set(tokenAccount(k, NATIVE_MINT), { owner: TOKEN_PROGRAM_ID, data: token(o.units), lamports: 1 })
  await t.e.refresh()
  assert.equal(t.e.state.money.SOL.units, o.units)
  t.walletCalls.length = 0
  t.base.sent.length = 0
  return { ...t, k }
}

test('take out ALL: the play key takes it off the rollup and sends exactly that to the wallet; no popup when it covers the fee', async () => {
  const t = await inGame({ units: 4_000_000n, keyLamports: 5_000_000n })
  assert.equal(takeOutTopUp(5_000_000n), 0n, 'the play key covers the 0.003 fee itself')
  await t.e.withdraw('SOL', '', true)
  assert.equal(t.e.state.busy.kind === 'done' && t.e.state.busy.what, 'take out SOL: to your wallet')
  assert.deepEqual(t.walletCalls, [], 'no wallet popup')
  assert.equal(t.base.sent.length, 2, 'shuttle out, then home')
  const [out, home] = t.base.sent
  for (const tx of [out, home]) { assert.ok(tx.feePayer!.equals(t.k)); assert.equal(tx.signatures.length, 1) }
  assert.ok(out.instructions.some((ix) => ix.programId.equals(EPHEMERAL_SPL_TOKEN_PROGRAM_ID)), 'the shuttle out goes through MagicBlock eSPL')
  same(home.instructions, homePlan({ playKey: t.k, wallet: t.walletKp.publicKey, currency: 'SOL', mint: NATIVE_MINT, units: 4_000_000n }))
  assert.equal(home.instructions[0].data.readBigUInt64LE(4), 4_000_000n, 'exactly the 4,000,000 in play lands in the wallet')
  assert.equal(t.tee.sent.length, 0, 'nothing is sent to the rollup directly')
})

test('take out PART: only the typed amount goes home', async () => {
  const t = await inGame({ units: 4_000_000n, keyLamports: 5_000_000n })
  await t.e.withdraw('SOL', '0.001', false)
  assert.equal(t.e.state.busy.kind, 'done')
  same(t.base.sent[1].instructions, homePlan({ playKey: t.k, wallet: t.walletKp.publicKey, currency: 'SOL', mint: NATIVE_MINT, units: 1_000_000n }))
})

test('take out when the play key is short of the fee: the wallet tops up EXACTLY the shortfall (one popup), then the same take-out', async () => {
  const t = await inGame({ units: 4_000_000n, keyLamports: 2_202_870n }) // what a play key holds right after a first add
  const top = takeOutTopUp(2_202_870n)
  assert.equal(top, 3_000_000n + 2n * 5_000n + 1_000_000n - 2_202_870n)
  await t.e.withdraw('SOL', '', true)
  assert.equal(t.e.state.busy.kind, 'done', JSON.stringify(t.e.state.busy))
  assert.deepEqual(t.walletCalls, ['signTransaction'], 'one popup, for the fee only')
  const [fee, out, home] = t.base.sent
  assert.equal(t.base.sent.length, 3)
  assert.ok(fee.feePayer!.equals(t.walletKp.publicKey))
  same(fee.instructions, [SystemProgram.transfer({ fromPubkey: t.walletKp.publicKey, toPubkey: t.k, lamports: top })])
  assert.ok(out.feePayer!.equals(t.k) && home.feePayer!.equals(t.k))
  same(home.instructions, homePlan({ playKey: t.k, wallet: t.walletKp.publicKey, currency: 'SOL', mint: NATIVE_MINT, units: 4_000_000n }))
})

test('send it all home: everything in the play key goes to the wallet, the key ends at exactly 0, signed by the key (no popup)', async () => {
  const t = await inGame({ units: 0n, keyLamports: 3_000_000n })
  await t.e.sendHome()
  assert.equal(t.e.state.busy.kind, 'done', JSON.stringify(t.e.state.busy))
  assert.deepEqual(t.walletCalls, [])
  assert.equal(t.base.sent.length, 1)
  const [tx] = t.base.sent
  assert.ok(tx.feePayer!.equals(t.k))
  same(tx.instructions, sweepPlan({ playKey: t.k, wallet: t.walletKp.publicKey, lamports: 3_000_000n, tokens: [{ mint: NATIVE_MINT, units: 0n }] }))
  assert.equal(tx.instructions.at(-1)!.data.readBigUInt64LE(4), 3_000_000n - 5_000n, 'all of it less the one network fee: the key ends at 0')
})

test('send it all home with nothing worth sending: says so, sends nothing', async () => {
  const t = await inGame({ units: 0n, keyLamports: 4_000n }) // less than one network fee
  await t.e.sendHome()
  assert.deepEqual(t.e.state.busy, { kind: 'done', what: 'nothing to send', link: '' })
  assert.equal(t.base.sent.length, 0)
})

test('no wallet app on the phone: says so and what to do, never "try again in a moment"', async () => {
  // what Mobile Wallet Adapter throws on Android: its own error, or the bare code from the native side
  for (const e of [new Error('Found no installed wallet that supports the mobile wallet protocol.'), Object.assign(new Error('No Activity found to handle Intent'), { code: 'ERROR_WALLET_NOT_FOUND' })]) {
    const t = setup()
    t.deps.wallet.connect = async () => { throw e }
    await t.e.connect()
    const b = t.e.state.busy
    assert.equal(b.kind, 'error')
    if (b.kind === 'error') { assert.equal(b.message, NO_WALLET_APP); assert.ok(noWalletApp(b)) }
    assert.equal(t.e.state.connecting, false, 'the button works again once they have one')
  }
})

test('other trouble never claims the wallet app is missing', () => {
  assert.equal(noWalletApp({ kind: 'error', what: 'connect', message: plain(new Error('User rejected the request')) }), false)
  assert.equal(noWalletApp({ kind: 'idle' }), false)
})
