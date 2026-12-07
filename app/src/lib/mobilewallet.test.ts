// Phones: the browser can't see the wallet app, so Connect offers to reopen the page inside the wallet's own browser
// (Phantom / Solflare "browse" links), where the wallet is connected like the desktop extension.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isMobileBrowser, walletBrowseLinks } from './mobilewallet.ts'

test('phones and tablets count as mobile; desktops do not', () => {
  assert.equal(isMobileBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'), true)
  assert.equal(isMobileBrowser('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36'), true)
  assert.equal(isMobileBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 5), true, 'iPad asks for the desktop site')
  assert.equal(isMobileBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 0), false)
  assert.equal(isMobileBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'), false)
})

test('browse links reopen this exact page inside the wallet app', () => {
  const [ph, sf] = walletBrowseLinks('https://app.twofaced.fun/p/abc?c=sol')
  assert.equal(ph.name, 'Phantom')
  assert.equal(ph.href, 'https://phantom.app/ul/browse/https%3A%2F%2Fapp.twofaced.fun%2Fp%2Fabc%3Fc%3Dsol?ref=https%3A%2F%2Fapp.twofaced.fun')
  assert.equal(sf.name, 'Solflare')
  assert.equal(sf.href, 'https://solflare.com/ul/v1/browse/https%3A%2F%2Fapp.twofaced.fun%2Fp%2Fabc%3Fc%3Dsol?ref=https%3A%2F%2Fapp.twofaced.fun')
})
