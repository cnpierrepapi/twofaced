// This side of an admin move (src/lib/adminmove.ts has the rules, approve.html is the phone's side).
//   NETWORK=devnet npx tsx scripts/adminmove.ts status
//   NETWORK=devnet NEW_ADMIN=<address> OUT=<file> npx tsx scripts/adminmove.ts prepare    writes the plan (public facts)
//   PLAN=<file> SITE=https://app.twofaced.fun npx tsx scripts/adminmove.ts listen         waits for the phone, checks, signs, sends
//   NETWORK=devnet TO=<address> [NONCE=<account>] npx tsx scripts/adminmove.ts cleanup    what is left on the old key -> TO
// ADMIN_KEY = the current admin's key file (default: the deployer in WSL). No key material is ever printed.
import fs from 'node:fs'
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, VersionedTransaction } from '@solana/web3.js'
import { cosign, makePlan, moveBytes, readPlan, type ConfigView, type MovePlan } from '../src/lib/adminmove.ts'
import { ENDPOINTS, coder, configPda, type Network } from '../src/lib/game.ts'

const cmd = process.argv[2]
const plan = (): MovePlan => JSON.parse(fs.readFileSync(process.env.PLAN ?? '', 'utf8'))
const network = (cmd === 'listen' ? plan().network : process.env.NETWORK) as Network
if (network !== 'devnet' && network !== 'mainnet') throw new Error('NETWORK must be devnet or mainnet')
const conn = new Connection(process.env.BASE_RPC_URL || ENDPOINTS[network].base, 'confirmed')
const adminKey = () => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(process.env.ADMIN_KEY || '//wsl.localhost/Ubuntu-24.04/root/.config/solana/id.json', 'utf8'))))
const show = (c: ConfigView | null) => (c ? `admin ${c.admin.toBase58()} | keeper ${c.keeper.toBase58()} | fee wallet ${c.treasury.toBase58()} | fee ${c.fee_bps / 100}%` : 'NO CONFIG')

async function liveConfig(): Promise<ConfigView | null> {
  const i = await conn.getAccountInfo(configPda, 'confirmed')
  return i ? coder.decode('Config', i.data) as ConfigView : null
}
async function confirm(sig: string): Promise<void> {
  for (let i = 0; i < 90; i++) {
    const s = (await conn.getSignatureStatuses([sig])).value[0]
    if (s?.err) throw new Error(`failed on chain: ${JSON.stringify(s.err)}`)
    if (s && s.confirmationStatus !== 'processed') return console.log('  confirmed', sig)
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`not confirmed in 90 s: ${sig}`)
}
async function sendOwn(tx: Transaction, key: Keypair): Promise<void> {
  tx.feePayer = key.publicKey; tx.recentBlockhash = (await conn.getLatestBlockhash('confirmed')).blockhash
  tx.sign(key)
  await confirm(await conn.sendRawTransaction(tx.serialize()))
}

async function prepare() {
  const newAdmin = new PublicKey(process.env.NEW_ADMIN ?? ''), out = process.env.OUT, cfg = await liveConfig()
  if (!out) throw new Error('OUT is needed')
  console.log(network, 'now:', show(cfg))
  if (!cfg?.admin.equals(adminKey().publicKey)) throw new Error('NOT_ADMIN: this key is not the admin')
  if (!PublicKey.isOnCurve(newAdmin.toBytes())) throw new Error('NEW_ADMIN is not a wallet')
  const p = makePlan(network, cfg, newAdmin)
  const sim = await conn.simulateTransaction(VersionedTransaction.deserialize(moveBytes(p, (await conn.getLatestBlockhash('confirmed')).blockhash)), { sigVerify: false })
  console.log('new admin wallet has', await conn.getBalance(newAdmin, 'confirmed') / 1e9, 'SOL; simulation:', sim.value.err ? `FAILED ${JSON.stringify(sim.value.err)}` : `ok, ${sim.value.unitsConsumed} units`)
  fs.writeFileSync(out, JSON.stringify(p, null, 1) + '\n')
  console.log('plan written to', out)
}

async function listen() {
  const p = plan(), key = adminKey(), site = process.env.SITE, until = Date.now() + Number(process.env.MINUTES ?? 60) * 60_000
  if (!site) throw new Error('SITE is needed')
  const ready = async () => { const c = await liveConfig(); return { c, state: readPlan(p, c).state } }
  const first = await ready()
  if (first.state !== 'ready' || key.publicKey.toBase58() !== p.oldAdmin) throw new Error(`can't start: plan is ${first.state}`)
  console.log(`listening on ${site}: ${p.oldAdmin} -> ${p.newAdmin} (${network})`)
  let seen = ''
  while (Date.now() < until) {
    let tx: string | null = null
    try { tx = (await (await fetch(`${site}/api/approve/next`, { signal: AbortSignal.timeout(10_000) })).json()).tx } catch { /* the site did not answer: ask again */ }
    if (tx && tx !== seen) {
      seen = tx
      try {
        const raw = cosign(p, new Uint8Array(Buffer.from(tx, 'base64')), key)
        const now = await ready()
        if (now.state !== 'ready') throw new Error(`the plan is ${now.state}`)
        const sim = await conn.simulateTransaction(VersionedTransaction.deserialize(raw), { sigVerify: true })
        if (sim.value.err) throw new Error(`the trial run failed: ${JSON.stringify(sim.value.err)}`)
        console.log('checked and signed, sending')
        await confirm(await conn.sendRawTransaction(raw, { maxRetries: 10 }))
      } catch (e: any) { console.log('NOT SENT or not confirmed:', `${e?.message ?? e}`.split('\n')[0]) }
      const end = await ready()
      if (end.state === 'done') return console.log('DONE.', network, 'now:', show(end.c))
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  console.log('stopped: nobody approved in time, nothing was changed')
}

async function main() {
  if (cmd === 'status') return console.log(network, show(await liveConfig()))
  if (cmd === 'prepare') return prepare()
  if (cmd === 'listen') return listen()
  if (cmd === 'cleanup') {
    const key = adminKey(), to = new PublicKey(process.env.TO ?? '')
    if (process.env.NONCE) {
      const nonceKey = new PublicKey(process.env.NONCE), n = await conn.getAccountInfo(nonceKey, 'confirmed')
      if (n) await sendOwn(new Transaction().add(SystemProgram.nonceWithdraw({ noncePubkey: nonceKey, authorizedPubkey: key.publicKey, toPubkey: key.publicKey, lamports: n.lamports })), key)
    }
    const left = await conn.getBalance(key.publicKey, 'confirmed')
    if (left > 5000) await sendOwn(new Transaction().add(SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: to, lamports: left - 5000 })), key)
    return console.log('cleaned up,', (left - 5000) / 1e9, 'SOL sent')
  }
  throw new Error('status | prepare | listen | cleanup')
}
main().catch((e) => { console.error('STOPPED:', e?.message ?? e); process.exit(1) })
