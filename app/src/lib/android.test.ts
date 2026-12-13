import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { ANDROID, deviceOf } from './android.ts'

const json = (p: string) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'))

test('the version file the app reads matches the download button', () => {
  assert.deepEqual(json('../../public/app-version.json'), { version: ANDROID.version, versionCode: ANDROID.versionCode, url: ANDROID.apk })
})
test('and it matches the app we build', { skip: !fs.existsSync(new URL('../../../mobile/app.json', import.meta.url)) }, () => {
  const { expo } = json('../../../mobile/app.json')
  assert.equal(expo.version, ANDROID.version)
  assert.equal(expo.android.versionCode, ANDROID.versionCode)
})
test('who sees the button: Android and computers, never iPhones or iPads', () => {
  assert.equal(deviceOf('Mozilla/5.0 (Linux; Android 15; Seeker) AppleWebKit/537.36 Chrome/140 Mobile'), 'android')
  assert.equal(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)'), 'ios')
  assert.equal(deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), 'ios')
  assert.equal(deviceOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), 'computer')
  assert.equal(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'computer')
})
