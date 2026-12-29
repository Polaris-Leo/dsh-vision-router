import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../src/index.js'
import { settings, validate } from '../src/settings.js'

const owner = { principal: { kind: 'owner' } }
const endpoint = ['http:', '', '127.0.0.1:12345', 'v1/chat/completions'].join('/')
const config = { endpoint, enabled: true, model: 'fixture', apiKey: 'sample', revision: '' }
const signal = new AbortController().signal
function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), 'router-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('empty, malformed, ambiguous or insecure destinations fail closed', () => {
  for (const value of ['', 'invalid', 'file:/etc', 'data:,', endpoint + '?q=1', endpoint + '#a',
    endpoint.replace('127.0.0.1', 'remote.invalid'), endpoint.replace('127', 'u:p@127'),
    endpoint.replace('127.0.0.1', '127.1'), endpoint.replace('/v1/', '/../'),
    endpoint.replace('127.0.0.1', 'localhost'), endpoint + '\nX:test']) {
    assert.throws(() => validate({ ...config, endpoint: value }))
  }
  assert.throws(() => validate({ ...config, apiKey: 'a\rb' }))
  assert.throws(() => validate({ ...config, model: '' }))
  const secure = endpoint.replace('http:', 'https:').replace('127.0.0.1', 'remote.invalid')
  assert.equal(validate({ ...config, endpoint: secure }).endpoint, secure)
})

test('only owners can change settings, a changed destination cannot reuse a saved key', async t => {
  const dir = directory(t)
  const store = settings(dir)
  const rpc = store.handler(() => true)
  assert.equal(store.snapshot().enabled, false)
  assert.equal((await rpc('get', {}, signal, {})).ok, false)
  assert.equal((await rpc('save', config, signal, {})).ok, false)
  assert.equal((await store.handler(() => false)('save', config, signal, owner)).ok, false)
  const first = await rpc('save', config, signal, owner)
  assert.equal(first.value.hasKey, true)
  assert(!JSON.stringify(first).includes(config.apiKey))
  assert.equal((await rpc('save', config, signal, owner)).ok, false)
  if (process.platform !== 'win32') assert.equal(statSync(join(dir, 'settings.json')).mode & 0o777, 0o600)
  assert.equal(settings(dir).snapshot().apiKey, config.apiKey)
  const next = { ...first.value, apiKey: '', keepKey: true, endpoint: endpoint + '/b' }
  assert.equal((await rpc('save', next, signal, owner)).ok, false)
  const old = store.snapshot()
  assert.equal((await rpc('save', { ...next, keepKey: false }, signal, owner)).value.hasKey, false)
  assert(old.signal.aborted)
  assert.equal(settings(dir).snapshot().apiKey, '')
  writeFileSync(join(dir, 'settings.json'), '{')
  assert.equal(settings(dir).snapshot().enabled, false)
})

test('agent, turn, selected image, approval and cancellation boundaries', async t => {
  let tool, rpc, dispose, reads = 0, asks = 0, allow = false
  const events = {}
  const ctx = {
    profileContext: { dir: directory(t) },
    tools: { register(def) { tool = def } },
    approval: { async request() { asks++; return allow ? 'allowed-once' : 'rejected' } },
    attachments: { async readImage() { reads++; throw new Error('read sentinel') } },
    effect(f) { dispose = f() }, on(name, f) { events[name] = f },
    inject(_, fn) { fn(this) }, extend() { return this }, get(k) { return this[k] },
    settings: { writable: true }, connection: { rpc: { handle(_, fn) { rpc = fn } } },
  }
  apply(ctx)
  const agent = {}
  const ref = { attachmentId: 'sha256:' + 'a'.repeat(64) }
  const user = { role: 'user', source: { kind: 'user' }, content: [{ type: 'image', attachment: ref }] }
  const step = (turn, messages) => events['agent/pre-step']({ agent, turn, messages }, async () => ({ kind: 'enter', messages }))
  const call = (args = {}, who = agent) => tool.execute({ question: 'describe', ...args }, { signal, agent: who })
  await step(1, [user])
  await assert.rejects(call(), /启用/)
  const state = (await rpc('save', config, signal, owner)).value
  await assert.rejects(call({}, {}), /本轮/)
  await assert.rejects(call({ paths: ['image.png'] }), /问题/)
  await assert.rejects(call({ endpoint }), /问题/)
  await assert.rejects(call({ attachmentIds: ['sha256:bbbbbbbb'] }), /本轮/)
  assert.equal(asks, 0)
  await step(1, [])
  await assert.rejects(call({ attachmentIds: ['sha256:aaaaaaaa'] }), /许可/)
  assert.equal(asks, 1)
  assert.equal(reads, 0)
  allow = true
  await assert.rejects(call(), /read sentinel/)
  assert.equal(reads, 1)
  await step(2, [])
  await assert.rejects(call(), /本轮/)
  await step(3, [{ ...user, source: { kind: 'relay' } }])
  await assert.rejects(call(), /本轮/)
  await step(4, [user])
  ctx.approval.request = async () => {
    await rpc('save', { ...config, revision: state.revision, enabled: false }, signal, owner)
    return 'allowed-once'
  }
  await assert.rejects(call(), { name: 'AbortError' })
  assert.equal(reads, 1)
  events['agent/turn-stopping']({ agent })
  dispose()
  assert.equal((await rpc('get', {}, signal, owner)).ok, false)
})

test('distribution has no embedded addresses, install hooks or third-party dependencies', () => {
  const pkg = JSON.parse(readFileSync('package.json'))
  assert.deepEqual(Object.keys(pkg.scripts), ['test'])
  assert(!pkg.dependencies && !pkg.optionalDependencies && !pkg.peerDependencies)
  for (const file of [...pkg.files, 'README.md', 'package.json', 'LICENSE']) {
    const source = readFileSync(file, 'utf8')
    assert.doesNotMatch(source, /(?:https?|wss?|ftp):\/\/|\bfetch\s*\(|child_process|setInterval\s*\(/i, file)
  }
})
