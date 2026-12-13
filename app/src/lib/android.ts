// The Android app people download: one place for its version, size and links. The app itself reads
// public/app-version.json to know when there's a newer one. Tests in android.test.ts keep this file, that file and
// mobile/app.json saying the same thing.
const REPO = 'https://github.com/cnpierrepapi/twofaced'
export const ANDROID = {
  version: '1.0.0',
  versionCode: 1,
  size: '41 MB',
  /** always the newest release's file */
  apk: `${REPO}/releases/latest/download/twofaced.apk`,
  notes: `${REPO}/releases/latest`,
}

export type Device = 'android' | 'ios' | 'computer'
export function deviceOf(ua: string, touchPoints = 0): Device {
  if (/android/i.test(ua)) return 'android'
  // iPads say they're a Mac, but a Mac has no touch screen
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && touchPoints > 1)) return 'ios'
  return 'computer'
}
