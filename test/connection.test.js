import '../scripts/isolated-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { settings } from '../src/settings.js'

const owner = { principal: { kind: 'owner' } }
const signal = new AbortController().signal
async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vr-connection-'))
  const store = settings(dir)
  let writable = true
  const rpc = store.handler(() => writable)
  const hits = []
  const server = createServer(async (req, res) => {
    const body = JSON.parse(Buffer.concat(await Array.fromAsync(req)))
    hits.push({ url: req.url, method: req.method, auth: req.headers.authorization, body })
    if (req.url === '/redirect') return res.writeHead(307, { Location: '/other' }).end()
    if (req.url === '/error') return res.writeHead(401).end('private response')
    if (req.url === '/invalid') return res.end('{}')
    res.end(JSON.stringify({ choices: [{ message: { content: 'private response' } }] }))
  })
  t.after(() => {
    store.dispose()
    server.close()
    rmSync(dir, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const data = {
    revision: '',
    enabled: false,
    model: 'fixture',
    endpoint: origin + '/exact',
    apiKey: 'sample',
    localOnlyVision: true,
  }
  const call = (action, input, peer = owner) => rpc(action, input, signal, peer)
  return {
    store,
    dir,
    call,
    hits,
    origin,
    data,
    lock: () => {
      writable = false
    },
  }
}

test('prepare and cancel do not send, confirm uses the frozen draft exactly once without saving', async (t) => {
  const { dir, call, hits, data } = await fixture(t)
  assert.equal((await call('confirmTest', { confirmed: true, ...data })).ok, false)
  const first = await call('prepareTest', data)
  assert.equal(first.ok, true)
  assert(!JSON.stringify(first).includes('sample'))
  const confirm = { token: first.value.token, confirmed: true }
  assert.equal((await call('cancelTest', confirm)).ok, true)
  assert.equal((await call('confirmTest', confirm)).ok, false)
  const { value } = await call('prepareTest', data)
  const ticket = { token: value.token, confirmed: true }
  assert.equal((await call('confirmTest', { token: value.token })).ok, false)
  assert.equal((await call('confirmTest', ticket, {})).ok, false)
  assert.equal(hits.length, 0)
  const [result, replay] = await Promise.all([
    call('confirmTest', { ...ticket, endpoint: 'ignored', model: 'ignored' }),
    call('confirmTest', ticket),
  ])
  assert(result.ok && !replay.ok)
  assert(!JSON.stringify(result).includes('private response'))
  assert.deepEqual(hits, [
    {
      method: 'POST',
      url: '/exact',
      auth: 'Bearer sample',
      body: { model: 'fixture', stream: false, messages: [{ role: 'user', content: 'Reply with OK.' }] },
    },
  ])
  assert(!existsSync(join(dir, 'settings.json')))
})

test('tests enforce both privacy policies, owner, revision, key binding and writability', async (t) => {
  const { call, data, hits, lock } = await fixture(t)
  const pending = await call('prepareTest', data)
  const { value } = await call('save', data)
  const current = { ...value, keepKey: true, apiKey: '' }
  const remote = { ...current, keepKey: false, endpoint: 'https://remote.invalid/test' }
  assert.equal((await call('confirmTest', { token: pending.value.token, confirmed: true })).ok, false)
  for (const invalid of [
    data,
    remote,
    { ...remote, localOnlyVision: false },
    { ...current, endpoint: data.endpoint + '/other' },
  ]) {
    assert.equal((await call('prepareTest', invalid)).ok, false)
  }
  assert.equal((await call('prepareTest', current, {})).ok, false)
  const prepared = await call('prepareTest', current)
  assert.equal(prepared.value.hasKey, true)
  lock()
  assert.equal((await call('confirmTest', { token: prepared.value.token, confirmed: true })).ok, false)
  assert.equal((await call('prepareTest', current)).ok, false)
  assert.equal(hits.length, 0)
})

test('test failure never follows redirects, retries or exposes response bodies', async (t) => {
  const { call, data, hits, origin } = await fixture(t)
  for (const path of ['/redirect', '/invalid', '/error']) {
    const { value } = await call('prepareTest', { ...data, endpoint: origin + path })
    const result = await call('confirmTest', { token: value.token, confirmed: true })
    assert(!result.ok)
    assert.doesNotMatch(result.error, /sample|private response/)
    if (path === '/error') assert.match(result.error, /401/)
  }
  assert.deepEqual(
    hits.map((hit) => hit.url),
    ['/redirect', '/invalid', '/error'],
  )
})
