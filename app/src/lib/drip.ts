// Free devnet SOL for players who connect with almost none (server/drip.ts sends it; his ask 10 Dec). Shared by the
// web app and the phone app: when to ask, how to ask, what to tell the player.
export const DRIP_BELOW_SOL = 0.05
export const DRIP_SENT = 'We sent you 0.1 test SOL to play with.'

export const wantsDrip = (network: string | undefined, walletSol: number | null) => network === 'devnet' && walletSol != null && walletSol < DRIP_BELOW_SOL

/** `base` = '' on the web (same site), the server's address in the phone app. */
export async function askDrip(base: string, wallet: string, fetchFn: typeof fetch = fetch): Promise<{ sent: boolean; message: string }> {
  try {
    const r = await fetchFn(`${base}/api/drip`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet }) })
    const b = await r.json()
    if (b?.ok) return { sent: true, message: DRIP_SENT }
    return { sent: false, message: typeof b?.message === 'string' ? b.message : '' }
  } catch {
    return { sent: false, message: "Couldn't reach the free test SOL. Try again in a minute." }
  }
}
