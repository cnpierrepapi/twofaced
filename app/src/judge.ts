// The judges' page (/judge/<code>): what to do, one address box, one button. Rules and limits: server/judge.ts.
import { ANDROID } from './lib/android.ts'
import './approve.css'
import './judge.css'

type View = { state: 'open' | 'used_up' | 'over' | 'dry'; left: number }
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const code = location.pathname.split('/')[2] ?? ''
const go = $<HTMLButtonElement>('go'), box = $<HTMLInputElement>('wallet')
const lead = (t: string) => { $('lead').textContent = t }
const status = (t: string, kind: '' | 'good' | 'bad' = '') => { const s = $('status'); s.textContent = t; s.className = kind }
const busy = (b: boolean, label = 'Send me 0.02 SOL') => { go.disabled = b; go.textContent = label }

const WHY: Record<string, string> = {
  bad_link: "This link doesn't work. Copy it again from our entry.",
  bad_wallet: "That isn't a Solana wallet address. Copy it from your wallet app and paste it here.",
  used_up: 'All five have been used.',
  over: 'This closed on 22 December.',
  dry: "The pot isn't filled yet. Try again in a bit.",
  slow: 'Solana is being slow. It may still arrive. Check your wallet, and try again in three minutes if nothing came.',
  too_many: 'Too many tries. Wait a minute.',
}

async function load() {
  $<HTMLAnchorElement>('apk').href = ANDROID.apk
  let v: View | null = null
  try {
    const r = await fetch(`/api/judge?code=${encodeURIComponent(code)}`, { cache: 'no-store' })
    if (r.status === 404) return lead(WHY.bad_link)
    if (!r.ok) throw new Error()
    v = await r.json() as View
  } catch { return lead('We could not reach the server. Reload the page to try again.') }
  $('steps').hidden = false
  if (v.state === 'used_up' || v.state === 'over') return lead(`${WHY[v.state]} You can still play with your own SOL. About 0.02 is enough.`)
  lead(`You're judging, so the first round is on us. Takes about ten minutes. ${v.left} of 5 left.`)
  $('form').hidden = false
  if (v.state === 'dry') status(WHY.dry)
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const wallet = box.value.trim()
  if (!wallet) { status('Paste your wallet address first.', 'bad'); return box.focus() }
  busy(true, 'Sending'); status('Takes a few seconds.')
  try {
    const r = await fetch('/api/judge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, wallet }) })
    const d = await r.json() as { ok: boolean; sig?: string; reason?: string }
    if (d.ok) {
      status('', 'good')
      const a = document.createElement('a'); a.href = `https://solscan.io/tx/${d.sig}`; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'See it on chain'
      $('status').append('Sent. 0.02 SOL is in that wallet. Now step 5. ', a)
      return busy(true, 'Sent')
    }
    status(WHY[d.reason ?? ''] ?? 'That did not go through. Try again.', 'bad'); busy(false)
  } catch { status('We could not reach the server. Try again.', 'bad'); busy(false) }
})

void load()
