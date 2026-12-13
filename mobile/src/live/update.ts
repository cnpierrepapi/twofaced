// "There's a newer version" (12 Dec): the app is installed from our site, not a store, so it has to ask. It reads one
// small file on our server and compares build numbers. Anything odd (offline, not JSON, a strange link) means no notice.
// Pure; tests in update.test.ts.
export interface Release { version: string; versionCode: number; url: string }

/** Only our own pages may be opened from that file. */
const OURS = [/^https:\/\/(app\.)?twofaced\.fun\//, /^https:\/\/github\.com\/cnpierrepapi\/twofaced\//]
export const CHECK_EVERY_MS = 6 * 3600 * 1000

export function parseRelease(body: string): Release | null {
  try {
    const r = JSON.parse(body)
    if (typeof r?.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(r.version)) return null
    if (!Number.isInteger(r.versionCode) || r.versionCode < 1) return null
    if (typeof r.url !== 'string' || !OURS.some((x) => x.test(r.url))) return null
    return { version: r.version, versionCode: r.versionCode, url: r.url }
  } catch { return null }
}
/** Show it when the file is ahead of this build and this very version wasn't closed already. */
export const worthShowing = (r: Release | null, installed: number, dismissed: number): r is Release => !!r && r.versionCode > installed && r.versionCode > dismissed
export const dueForCheck = (last: number, now: number) => now - last >= CHECK_EVERY_MS
