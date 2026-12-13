// This side of an admin move (src/lib/adminmove.ts has the rules, approve.html is the phone's side).
//   NETWORK=devnet npx tsx scripts/adminmove.ts status
//   NETWORK=devnet NEW_ADMIN=<address> OUT=<file> npx tsx scripts/adminmove.ts prepare   makes the nonce, writes the plan
//   PLAN=<file> TEXT=<file> npx tsx scripts/adminmove.ts cosign [--send]                  only if the wallet changed it
//   PLAN=<file> TO=<address> npx tsx scripts/adminmove.ts cleanup                         nonce rent + what is left -> TO
// ADMIN_KEY = the current admin's key file (default: the deployer in WSL). No key material is ever printed.
import fs from 'node:fs'
import { Connection, Keypair, NONCE_ACCOUNT_LENGTH, NonceAccount, PublicKey, SystemProgram, Transaction, VersionedTransaction } from '@solana/web3.js'
import { cosign, makePlan, readPlan, type ConfigView, type MovePlan } from '../src/lib/adminmove.ts'
import { ENDPOINTS, coder, configPda, type Network } from '../src/lib/game.ts'

const cmd = process.argv[2], SEND = process.argv.includes('--send')
const plan = (): MovePlan => JSON.parse(fs.readFileSync(process.env.PLAN ?? '', 'utf8'))
const network = (cmd === 'cosign' || cmd === 'cleanup' ? plan().network : process.env.NETWORK) as Network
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
  const key = adminKey(), newAdmin = new PublicKey(process.env.NEW_ADMIN ?? ''), out = process.env.OUT
  if (!out) throw new Error('OUT is needed')
  const cfg = await liveConfig()
  console.log(network, 'now:', show(cfg))
  if (!cfg?.admin.equals(key.publicKey)) throw new Error('NOT_ADMIN: this key is not the admin')
  if (!PublicKey.isOnCurve(newAdmin.toBytes())) throw new Error('NEW_ADMIN is not a wallet')
  const seed = `tfmove${Math.floor(Date.now() / 1000)}`
  const nonceAccount = await PublicKey.createWithSeed(key.publicKey, seed, SystemProgram.programId)
  const rent = await conn.getMinimumBalanceForRentExemption(NONCE_ACCOUNT_LENGTH)
  await sendOwn(SystemProgram.createNonceAccount({ fromPubkey: key.publicKey, basePubkey: key.publicKey, seed, noncePubkey: nonceAccount, authorizedPubkey: key.publicKey, lamports: rent }) as Transaction, key)
  const info = await conn.getAccountInfo(nonceAccount, 'confirmed')
  const nonce = NonceAccount.fromAccountData(info!.data).nonce
  const p = makePlan({ network, cfg, newAdmin, nonceAccount, nonce }, key)
  if (readPlan(p, await liveConfig()).state !== 'ready') throw new Error('the plan does not read back as ready')
  const have = await conn.getBalance(newAdmin, 'confirmed')
  const sim = await conn.simulateTransaction(VersionedTransaction.deserialize(Buffer.from(p.tx, 'base64')), { sigVerify: false })
  console.log('new admin wallet has', have / 1e9, 'SOL; simulation:', sim.value.err ? `FAILED ${JSON.stringify(sim.value.err)}\n${(sim.value.logs ?? []).slice(-6).join('\n')}` : `ok, ${sim.value.unitsConsumed} units`)
  fs.writeFileSync(out, JSON.stringify(p, null, 1))
  console.log('plan written to', out)
}

async function main() {
  if (cmd === 'status') return console.log(network, show(await liveConfig()))
  if (cmd === 'prepare') return prepare()
  if (cmd === 'cosign') {
    const p = plan(), live = readPlan(p, await liveConfig())
    if (live.state !== 'ready') throw new Error(`plan is ${live.state}`)
    const raw = cosign(p, fs.readFileSync(process.env.TEXT ?? '', 'utf8'), adminKey())
    const sim = await conn.simulateTransaction(VersionedTransaction.deserialize(raw), { sigVerify: true })
    console.log('checked and signed; simulation:', sim.value.err ? `FAILED ${JSON.stringify(sim.value.err)}` : 'ok')
    if (sim.value.err || !SEND) return
    await confirm(await conn.sendRawTransaction(raw))
    return console.log(network, 'now:', show(await liveConfig()))
  }
  if (cmd === 'cleanup') {
    const p = plan(), key = adminKey(), to = new PublicKey(process.env.TO ?? ''), nonceKey = new PublicKey(p.nonceAccount)
    const n = await conn.getAccountInfo(nonceKey, 'confirmed')
    if (n) await sendOwn(new Transaction().add(SystemProgram.nonceWithdraw({ noncePubkey: nonceKey, authorizedPubkey: key.publicKey, toPubkey: key.publicKey, lamports: n.lamports })), key)
    if (process.env.KEEP_REST !== '1') {
      const left = await conn.getBalance(key.publicKey, 'confirmed')
      if (left > 5000) await sendOwn(new Transaction().add(SystemProgram.transfer({ fromPubkey: key.publicKey, toPubkey: to, lamports: left - 5000 })), key)
    }
    return console.log('cleaned up')
  }
  throw new Error('status | prepare | cosign | cleanup')
}
main().catch((e) => { console.error('STOPPED:', e?.message ?? e); process.exit(1) })
