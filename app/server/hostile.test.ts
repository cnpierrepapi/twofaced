// Starts the REAL web server and throws scanner-style requests at it. Run: npx tsx --test server/hostile.test.ts
// It reads public devnet state while running (read-only).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { HOSTILE } from './hostile-requests.ts'

const PORT = 18000 + Math.floor(Math.random() * 1000)

function raw(line: string): Promise<string> {
  return new Promise((resolve) => {
    const s = net.connect(PORT, '127.0.0.1', () => s.write(`GET ${line} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`))
    let out = ''
    s.on('data', (d) => (out += d))
    s.on('close', () => resolve(out))
    s.on('error', () => resolve(out))
    s.setTimeout(4000, () => s.destroy())
  })
}

test('the web server survives every hostile request and never serves files outside dist', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-hostile-'))
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NETWORK: 'devnet' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout.on('data', (d) => (log += d)); child.stderr.on('data', (d) => (log += d))
  let exited: number | null = null
  child.on('exit', (code) => (exited = code ?? -1))
  try {
    for (let i = 0; i < 50 && !/web on :/.test(log); i++) await new Promise((r) => setTimeout(r, 200))
    assert.match(log, /web on :/, 'server did not start')
    for (const line of HOSTILE) {
      const res = await raw(line)
      assert.equal(exited, null, `server died on ${JSON.stringify(line)}:\n${log.slice(-600)}`)
      const head = res.split('\r\n')[0]
      // never the server's own source, package files, env or git config
      assert.doesNotMatch(res, /createServer|"dependencies"|\[core\]|root:x:0/, `leaked a file on ${JSON.stringify(line)}`)
      if (res) assert.match(head, /^HTTP\/1\.1 (200|400|404|431|500)/, `odd reply to ${JSON.stringify(line)}: ${head}`)
    }
    assert.match(await raw('/healthz'), /^HTTP\/1\.1 200/)
    assert.equal(exited, null)
  } finally {
    child.kill()
  }
})
