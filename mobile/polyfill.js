import { install } from 'react-native-quick-crypto'
import { Buffer } from 'buffer'

install()

// Hermes ignores Symbol.species on typed arrays, so Buffer#subarray (inherited from Uint8Array) returns a plain
// Uint8Array without Buffer's read methods. Anchor 1.2.2 decodes every account with acc.subarray(8) and then calls
// readUInt8 & co: "undefined is not a function" on the phone (found by the CI lab 9 Dec; Anchor issue #3041).
// Give subarray its Buffer back. One copy of buffer (6.0.3) is installed, so this reaches every library.
globalThis.__labOriginalSubarray = Uint8Array.prototype.subarray
Buffer.prototype.subarray = function subarray(begin, end) {
  const out = Uint8Array.prototype.subarray.call(this, begin, end)
  Object.setPrototypeOf(out, Buffer.prototype)
  return out
}
if (!globalThis.Buffer) globalThis.Buffer = Buffer

// The shared live-feed code copies each patch with structuredClone; give the phone engine one if it lacks it (patches
// are plain JSON from the server, so a JSON round trip is exact).
if (typeof globalThis.structuredClone !== "function") globalThis.structuredClone = (v) => JSON.parse(JSON.stringify(v))
