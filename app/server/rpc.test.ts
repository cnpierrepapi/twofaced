// The /rpc pass-through: the key stays on the server, only the app's own calls get through.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RPC_MAX_BATCH, RPC_MAX_BODY, checkRpcBody, rpcUpstream } from './rpc.ts'

test('upstream: Helius for the right network when a key is set, the old public RPC when not', () => {
  assert.equal(rpcUpstream('devnet', 'k-1'), 'https://devnet.helius-rpc.com/?api-key=k-1')
  assert.equal(rpcUpstream('mainnet', 'k-1'), 'https://mainnet.helius-rpc.com/?api-key=k-1')
  assert.equal(rpcUpstream('devnet', undefined), 'https://rpc.magicblock.app/devnet')
  assert.equal(rpcUpstream('mainnet', ''), 'https://api.mainnet-beta.solana.com')
})

test('the app\'s calls pass: balances, the parked-shuttle scan, sending and confirming', () => {
  for (const method of ['getMultipleAccounts', 'getAccountInfo', 'getProgramAccounts', 'getLatestBlockhash', 'sendTransaction', 'getSignatureStatuses']) {
    assert.deepEqual(checkRpcBody(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] })), { ok: true }, method)
  }
  assert.deepEqual(checkRpcBody(JSON.stringify([{ method: 'getBalance' }, { method: 'getSlot' }])), { ok: true })
})

test('everything else is refused: other methods, junk, big bodies, big batches', () => {
  for (const method of ['getSignaturesForAddress', 'getBlock', 'requestAirdrop', 'getTransaction', 'getLargestAccounts', undefined, 7]) {
    assert.equal(checkRpcBody(JSON.stringify({ method })).ok, false, String(method))
  }
  assert.equal(checkRpcBody('{not json').ok, false)
  assert.equal(checkRpcBody('[]').ok, false)
  assert.equal(checkRpcBody(JSON.stringify(Array.from({ length: RPC_MAX_BATCH + 1 }, () => ({ method: 'getSlot' })))).ok, false)
  assert.equal(checkRpcBody(JSON.stringify({ method: 'getSlot', pad: 'x'.repeat(RPC_MAX_BODY) })).ok, false)
  assert.equal(checkRpcBody(JSON.stringify([{ method: 'getSlot' }, { method: 'getBlock' }])).ok, false, 'one bad call spoils the batch')
})
