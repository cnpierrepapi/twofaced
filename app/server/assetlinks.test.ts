// The Android app's ID check: wallets (Mobile Wallet Adapter) fetch https://<app domain>/.well-known/assetlinks.json and
// trust the app only if it lists the app's package and the SHA-256 of its signing certificate, with the
// handle_all_urls relation (solana-mobile/digital-asset-links-android, AndroidAppPackageVerifier). No redirects allowed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ASSETLINKS_PATH, ANDROID_PACKAGE, RELEASE_CERT_SHA256, assetLinksJson } from './assetlinks.ts'

test('path is the well-known one', () => {
  assert.equal(ASSETLINKS_PATH, '/.well-known/assetlinks.json')
})

test('lists the TWO FACED app with handle_all_urls and the release key', () => {
  const body = JSON.parse(assetLinksJson())
  assert.ok(Array.isArray(body) && body.length === 1)
  const [s] = body
  assert.deepEqual(s.relation, ['delegate_permission/common.handle_all_urls'])
  assert.equal(s.target.namespace, 'android_app')
  assert.equal(s.target.package_name, 'fun.twofaced.app')
  assert.equal(ANDROID_PACKAGE, 'fun.twofaced.app')
  assert.deepEqual(s.target.sha256_cert_fingerprints, [RELEASE_CERT_SHA256])
})

test('the fingerprint is 32 upper-case hex pairs and is not the public React Native debug key', () => {
  assert.match(RELEASE_CERT_SHA256, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)
  // the debug key every React Native project ships with (anyone can sign with it)
  assert.notEqual(RELEASE_CERT_SHA256, 'FA:C6:17:45:DC:09:03:78:6F:B9:ED:E6:2A:96:2B:39:9F:73:48:F0:BB:6F:89:9B:83:32:66:75:91:03:3B:9C')
  assert.equal(RELEASE_CERT_SHA256, '6D:4A:C4:63:B6:69:08:08:0F:D0:6B:40:98:DC:25:43:6B:D0:10:51:A5:95:FE:20:11:36:48:5D:87:32:80:50')
})
