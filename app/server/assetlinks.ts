// /.well-known/assetlinks.json: tells Android wallets that the TWO FACED Android app (package fun.twofaced.app, signed
// with the TWO FACED release key) belongs to this domain, so Mobile Wallet Adapter shows it as verified instead of
// "Verification failed". Served straight from code (exact path, JSON, no redirect), like robots.txt.
export const ASSETLINKS_PATH = '/.well-known/assetlinks.json'
export const ANDROID_PACKAGE = 'fun.twofaced.app'
/** SHA-256 of the TWO FACED release signing certificate (made 10 Dec 2026; not the public React Native debug key). */
export const RELEASE_CERT_SHA256 = '6D:4A:C4:63:B6:69:08:08:0F:D0:6B:40:98:DC:25:43:6B:D0:10:51:A5:95:FE:20:11:36:48:5D:87:32:80:50'

export const assetLinksJson = () =>
  JSON.stringify([
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: [RELEASE_CERT_SHA256] },
    },
  ])
