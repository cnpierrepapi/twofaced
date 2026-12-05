import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import { guard, safeUrl } from './httpsafe.ts'
import { HOSTILE } from './hostile-requests.ts'


test('safeUrl never throws, and refuses what new URL() chokes on', () => {
  for (const raw of [...HOSTILE, undefined, '', '/ok?x=1']) {
    assert.doesNotThrow(() => safeUrl(raw))
  }
  assert.equal(safeUrl('//%2e%2e%2f%2eenv'), null)
  assert.equal(safeUrl('/api/state?x=1')?.pathname, '/api/state')
  assert.equal(safeUrl(undefined)?.pathname, '/')
})

function raw(port: number, line: string): Promise<string> {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(`GET ${line} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`))
    let out = ''
    s.on('data', (d) => (out += d))
    s.on('close', () => resolve(out))
    s.on('error', () => resolve(out))
    s.setTimeout(3000, () => s.destroy())
  })
}

test('guard turns a thrown error into a 500 and the server keeps going', async () => {
  const srv = http.createServer(guard((req, res) => {
    if (req.url === '/boom') throw new Error('boom')
    res.writeHead(200); res.end('ok')
  }))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()))
  const port = (srv.address() as net.AddressInfo).port
  assert.match(await raw(port, '/boom'), /^HTTP\/1\.1 500/)
  assert.match(await raw(port, '/fine'), /^HTTP\/1\.1 200/)
  srv.close()
})
