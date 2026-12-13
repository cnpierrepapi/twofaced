const { getDefaultConfig } = require('expo/metro-config')
const path = require('path')

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname)

// Cache transforms per project; the machine-wide Metro cache can serve stale transforms from other projects.
config.cacheStores = ({ FileStore }) => [
  new FileStore({ root: path.join(__dirname, 'node_modules', '.cache', 'metro') }),
]

// The web app's game code (app/src/lib + its IDL) is shared, not copied. Packages it imports resolve from THIS
// project's node_modules, so the phone bundles one copy of web3.js / spl-token / MagicBlock SDK / Anchor.
const shared = path.resolve(__dirname, '..', 'app', 'src')
config.watchFolders = [shared]
const here = path.join(__dirname, 'index.js')
// Node-only modules some libraries reference without ever using them on a phone. @anchor-lang/core 1.2.2's browser
// build has a lazy require("fs") inside NodeWallet.local() (reads a keypair file; Node only). Web bundlers tolerate it;
// Metro resolves every require up front and fails the bundle. We never call NodeWallet, so fs resolves to nothing.
const NODE_ONLY = new Set(['fs'])
config.resolver.resolveRequest = (context, name, platform) => {
  if (NODE_ONLY.has(name)) return { type: 'empty' }
  const bare = !name.startsWith('.') && !path.isAbsolute(name)
  if (bare && context.originModulePath.startsWith(shared)) {
    return context.resolveRequest({ ...context, originModulePath: here }, name, platform)
  }
  return context.resolveRequest(context, name, platform)
}

module.exports = config
