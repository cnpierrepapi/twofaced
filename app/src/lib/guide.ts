// The how-to-play guide opens by itself once per browser; the help button opens it any time.

export const GUIDE_KEY = 'twofaced.guide.seen'

interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }

export function shouldShowGuide(store: Store | undefined): boolean {
  try { return store?.getItem(GUIDE_KEY) !== '1' } catch { return true }
}

export function markGuideSeen(store: Store | undefined): void {
  try { store?.setItem(GUIDE_KEY, '1') } catch { /* private browsing: it just shows again next time */ }
}
