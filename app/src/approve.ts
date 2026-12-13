// The phone's side of an admin move: shows what changes, asks the new admin's wallet to sign, sends it, and checks the
// result on chain. The rules live in lib/adminmove.ts; the plan (public data only) is /approve.json.
import { Connection, NonceAccount, PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js'
import { afterWallet, readPlan, type ConfigView, type MovePlan } from './lib/adminmove.ts'
import { coder, configPda } from './lib/game.ts'
import './approve.css'

interface Wallet { isPhantom?: boolean; publicKey: PublicKey | null; connect(): Promise<{ publicKey: PublicKey }>; disconnect(): Promise<void>; signTransaction(t: Transaction): Promise<Transaction> }
const wallet = (): Wallet | null => { const w = window as any; return w.phantom?.solana ?? (w.solana?.isPhantom ? w.solana : null) }
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const go = $<HTMLButtonElement>('go'), open = $<HTMLAnchorElement>('open')
const conn = new Connection(new URL('/rpc', location.href).href, { commitment: 'confirmed', disableRetryOnRateLimit: false })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let plan: MovePlan

const head = (title: string, lead: string) => { $('title').textContent = title; $('lead').textContent = lead }
const status = (text: string, kind: '' | 'good' | 'bad' = '') => { const s = $('status'); s.textContent = text; s.className = kind }
const button = (label: string | null, act?: () => void, busy = false) => { go.hidden = label === null; go.textContent = label ?? ''; go.disabled = busy; go.onclick = act ?? null }
function el(tag: string, cls = '', text = ''): HTMLElement { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e }
const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-6)}`

async function liveConfig(): Promise<ConfigView | null> {
  const i = await conn.getAccountInfo(configPda, 'confirmed')
  return i ? coder.decode('Config', i.data) as ConfigView : null
}

function facts(r: { from: string; to: string; keeper: string; treasury: string; feePercent: number }) {
  const box = $('facts'), move = el('div', 'move')
  for (const [label, who, cls] of [['Admin now', r.from, 'who'], ['Admin after you approve', r.to, 'who to']]) {
    const d = el('div', cls); d.append(el('span', '', label), el('code', '', who)); move.append(d)
  }
  const ul = el('ul', 'lines')
  for (const [k, v] of [['Leaves your wallet', 'about 0.0006 SOL, a deposit plus the network fee'], ['Stays the same', `fee wallet, round keeper, ${r.feePercent}% fee`]]) {
    const li = el('li'); li.append(el('span', '', k), el('span', '', v)); ul.append(li)
  }
  const d = document.createElement('details'); d.append(el('summary', '', 'What the admin can do'))
  d.append(el('p', '', 'Open and close tables, change the fee, and choose the fee wallet and the keeper. When a table closes, its deposit goes to the admin. After this, only your wallet can do those things.'))
  for (const [k, v] of [['Fee wallet: ', r.treasury], ['Keeper: ', r.keeper]]) { const p = el('p', '', k); p.append(el('code', '', v)); d.append(p) }
  box.replaceChildren(move, ul, d); box.hidden = false
}

function done() {
  $('handoff').hidden = true; open.hidden = true; $('facts').hidden = true; $('approve').className = 'done'; button(null)
  head('You are the admin', `The game's admin is now ${short(plan.newAdmin)}. The old key can no longer change the game.`)
  status('Read back from the chain just now. You can close this page.', 'good')
}

async function check(): Promise<void> {
  button('Checking', undefined, true); status('')
  try {
    const res = await fetch(`/approve.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok || !res.headers.get('content-type')?.includes('json')) { head('Nothing to approve', 'There is no admin change waiting.'); return button(null) }
    plan = await res.json()
    $('net').textContent = plan.network === 'mainnet' ? 'MAINNET' : 'DEVNET TEST'
    const r = readPlan(plan, await liveConfig())
    if (r.state === 'done') return done()
    if (r.state === 'bad') { head('Do not approve this', `The approval file is damaged: ${r.why}.`); return button(null) }
    const n = r.state === 'ready' ? await conn.getAccountInfo(new PublicKey(plan.nonceAccount), 'confirmed') : null
    if (r.state === 'stale' || !n || NonceAccount.fromAccountData(n.data).nonce !== plan.nonce) { head('This approval is out of date', 'The game changed after it was made. Ask for a new one.'); return button(null) }
    facts(r)
    head('Make your wallet the game admin', 'One approval in Phantom moves control of the game to you.')
    const w = wallet()
    if (!w) {
      const here = encodeURIComponent(location.href), ref = encodeURIComponent(location.origin)
      open.href = `https://phantom.app/ul/browse/${here}?ref=${ref}`; open.textContent = 'Open in Phantom'; open.hidden = false
      button(null); return status('Do this on the phone that has your new wallet.')
    }
    if (w.publicKey && w.publicKey.toBase58() === plan.newAdmin) return button('Approve in Phantom', () => void approve(w))
    button('Connect Phantom', () => void connect(w))
  } catch {
    if ($('facts').hidden) head('Could not read the game', 'Nothing was changed.')
    status('The network did not answer.', 'bad'); button('Try again', () => void check())
  }
}

async function connect(w: Wallet) {
  button('Waiting for Phantom', undefined, true); status('')
  try {
    const { publicKey } = await w.connect()
    if (publicKey.toBase58() !== plan.newAdmin) {
      await w.disconnect().catch(() => {})
      status(`That is ${short(publicKey.toBase58())}. Switch Phantom to ${short(plan.newAdmin)}, then connect again.`, 'bad')
      return button('Connect Phantom', () => void connect(w))
    }
    status(`Connected: ${short(plan.newAdmin)}`)
    button('Approve in Phantom', () => void approve(w))
  } catch { status('Phantom did not connect. Nothing was changed.', 'bad'); button('Connect Phantom', () => void connect(w)) }
}

async function approve(w: Wallet) {
  const retry = (text: string) => { status(text, 'bad'); button('Approve in Phantom', () => void approve(w)) }
  button('Checking it will work', undefined, true); status('')
  const bytes = Uint8Array.from(atob(plan.tx), (c) => c.charCodeAt(0))
  try {
    const sim = await conn.simulateTransaction(VersionedTransaction.deserialize(bytes), { sigVerify: false })
    if (sim.value.err) {
      const have = await conn.getBalance(new PublicKey(plan.newAdmin), 'confirmed')
      return retry(have < 1_500_000 ? 'Your wallet needs at least 0.0015 SOL for this. Add a little, then try again.' : 'The test run failed, so it was not sent to Phantom. Nothing was changed.')
    }
  } catch { return retry('The network did not answer. Nothing was changed.') }
  let signed: Uint8Array
  try {
    button('Waiting for Phantom', undefined, true); status('Phantom will show one approval.')
    signed = (await w.signTransaction(Transaction.from(bytes))).serialize({ requireAllSignatures: false, verifySignatures: false })
  } catch (e: any) { return retry(e?.code === 4001 ? 'You declined. Nothing was changed.' : 'Phantom did not sign it. Nothing was changed.') }
  const r = afterWallet(plan, signed)
  if (r.kind === 'refused') return retry(`What came back is not this approval (${r.why}), so it was not sent. Nothing was changed.`)
  if (r.kind === 'changed') {
    head('One more step', 'Phantom added its own safety check, so the old key has to sign this version too. Copy the text and send it to be finished.')
    $<HTMLTextAreaElement>('text').value = r.text; $('handoff').hidden = false; $('facts').hidden = true; scrollTo(0, 0)
    status('Signed by you. Not sent yet, nothing has changed. This page updates when it is done.')
    button('Copy the text', () => void copy())
    const copy = async () => {
      try { await navigator.clipboard.writeText(r.text) } catch { const t = $<HTMLTextAreaElement>('text'); t.focus(); t.select(); document.execCommand('copy') }
      go.textContent = 'Copied. Tap to copy again'
    }
    return void watch(3600)
  }
  try {
    button('Sending', undefined, true); status('Sending it to Solana.')
    const sig = await conn.sendRawTransaction(r.raw)
    button('Confirming', undefined, true); status('Sent. Waiting for Solana to confirm.')
    for (let i = 0; i < 60; i++) {
      const s = (await conn.getSignatureStatuses([sig])).value[0]
      if (s?.err) return retry('Solana refused it. Nothing was changed.')
      if (s && s.confirmationStatus !== 'processed') break
      await sleep(1000)
    }
    if (await watch(20)) return
  } catch { if (await watch(5)) return }
  status('No confirmation yet. Check again before approving a second time.', 'bad')
  button('Check again', () => void check())
}

/** Waits for the chain itself to say the new admin is in charge. */
async function watch(tries: number): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    try { if (readPlan(plan, await liveConfig()).state === 'done') { done(); return true } } catch { /* try again */ }
    await sleep(tries > 100 ? 4000 : 1500)
  }
  return false
}

void check()
