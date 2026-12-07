// Phones: a phone's browser can't see the wallet app (no extension), so "Connect wallet" there offers to reopen this
// page inside the wallet's own browser, where the wallet connects like the desktop extension and the play key flow
// works unchanged. Links: Phantom and Solflare "browse" deep links (page URL encoded, ref = our origin).

export function isMobileBrowser(userAgent: string, maxTouchPoints = 0): boolean {
  if (/Android|iPhone|iPad|iPod/i.test(userAgent)) return true
  // iPadOS asks for the desktop site and reports itself as a Mac with a touch screen
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1
}

export function walletBrowseLinks(pageUrl: string): { name: string; href: string }[] {
  const url = encodeURIComponent(pageUrl)
  const ref = encodeURIComponent(new URL(pageUrl).origin)
  return [
    { name: 'Phantom', href: `https://phantom.app/ul/browse/${url}?ref=${ref}` },
    { name: 'Solflare', href: `https://solflare.com/ul/v1/browse/${url}?ref=${ref}` },
  ]
}
