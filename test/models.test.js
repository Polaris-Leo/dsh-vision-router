import '../scripts/isolated-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { settings } from '../src/settings.js'
import { catalog } from '../src/catalog.js'
import { describe } from '../src/vision.js'

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'vision-catalog-'))
  const model = {
    id: 'local/id',
    input: ['text', 'image'],
    api: 'openai-completions',
    baseUrl: 'http://127.0.0.1:52911/v1',
  }
  let keys = 0,
    queries = 0
  const adapter = {
    config: {
      resolveApiKey() {
        keys++
        return 'private-key'
      },
    },
    current: () => ({
      profiles: new Map([['p', { apiKeyEnv: 'PRIVATE_REF' }]]),
      models: { getModels: () => [model, { ...model, id: 'text-only', input: ['text'] }] },
    }),
  }
  const llm = {
    listProviders: () => [{ id: 'p' }],
    registration: () => ({ adapter }),
    listModels() {
      queries++
    },
    resolveModelInfo() {
      queries++
    },
  }
  const store = settings(dir, llm)
  t.after(() => {
    store.dispose()
    rmSync(dir, { recursive: true, force: true })
  })
  const rpc = store.handler(() => true)
  const call = (a, v) => rpc(a, v, undefined, { principal: { kind: 'owner' } })
  const input = {
    provider: 'p',
    model: model.id,
    enabled: true,
    revision: '',
    depth: 'careful',
    limit: 1,
    guidance: 'find label',
  }
  return { dir, call, store, input, model, llm, stats: () => [keys, queries] }
}
test('local DSH catalog, save and diagnostics never run discovery or read credentials', async (t) => {
  const { call, dir, stats, input, llm } = setup(t)
  assert.deepEqual(
    catalog(llm).models.map((m) => m.image),
    [true, false],
  )
  const info = (await call('get')).value
  assert.equal(info.localOnlyVision, false)
  assert.equal(info.desktopScreenshot, false)
  assert.equal(info.catalog.text, 1)
  for (const patch of [
    { model: 'other' },
    { provider: 'missing' },
    { endpoint: 'https://remote.invalid/a' },
    { limit: -1 },
    { depth: 'bad' },
    { desktopScreenshot: 1 },
  ]) {
    assert.equal((await call('save', { ...input, ...patch })).ok, false)
  }
  const saved = await call('save', input)
  assert(saved.ok)
  assert.doesNotMatch(
    JSON.stringify(saved) + readFileSync(join(dir, 'settings.json')),
    /private-key|PRIVATE_REF/,
  )
  assert.doesNotMatch(readFileSync(join(dir, 'settings.json'), 'utf8'), /apiKey|endpoint|127\.0/)
  assert.deepEqual(stats(), [0, 0])
})
test('changing a DSH route invalidates confirmations and the active destination', async (t) => {
  const { call, input, model, store, stats } = setup(t)
  const saved = await call('save', input)
  const test = await call('prepareTest', { ...input, revision: saved.value.revision })
  model.baseUrl = 'http://127.0.0.1:52912/v1'
  assert.equal((await call('confirmTest', { token: test.value.token, confirmed: true })).ok, false)
  await assert.rejects(
    async () =>
      describe({}, store.snapshot(), [{}], { question: 'x' }, { signal: new AbortController().signal }),
    /更改|失效|变化/,
  )
  assert.deepEqual(stats(), [0, 0])
})

test('screen selection requires opt-in, approval to capture and separate approval to send', async () => {
  const signal = new AbortController().signal
  let captures = 0,
    asks = 0,
    answers = ['rejected', 'allowed-once', 'rejected']
  const ctx = {
    approval: {
      request() {
        asks++
        return answers.shift()
      },
    },
  }
  const capture = async () => {
    captures++
    return Buffer.from('mock selection')
  }
  const run = (desktopScreenshot) =>
    describe(
      ctx,
      { endpoint: 'http://127.0.0.1:1/v1', enabled: true, signal, desktopScreenshot },
      [],
      { question: 'x' },
      { signal },
      capture,
    )
  await assert.rejects(run(false), /未开启/)
  assert.equal(asks, 0)
  await assert.rejects(run(true), /截图许可/)
  assert.equal(captures, 0)
  await assert.rejects(run(true), /发送许可/)
  assert.equal(asks, 3)
  assert.equal(captures, 1)
})

test('a resolved host route retains its cancellation signal through approval', async (t) => {
  const { call, store, input, stats } = setup(t)
  assert((await call('save', input)).ok)
  let approvals = 0
  const ctx = {
    approval: {
      request() {
        approvals++
        return 'rejected'
      },
    },
  }
  await assert.rejects(
    describe(ctx, store.snapshot(), [{}], { question: 'test' }, { signal: new AbortController().signal }),
    /发送许可/,
  )
  assert.equal(approvals, 1)
  assert.deepEqual(stats(), [0, 0])
})

test('blank profile does not offer unconfigured routes or contact provider discovery', async () => {
  const { configuredCatalog } = await import('../src/catalog.js')
  const routes = ['api', 'account']
  let available = false
  const ctx = {
    get: () => ({
      describe: async () => ({ configured: available }),
      getState: async () => ({ status: available ? 'credential-stored' : 'signed-out' }),
    }),
  }
  const llm = {
    listProviders: () => routes.map((id) => ({ id })),
    registration: (id) => ({
      adapter: {
        dependencies: {
          options: () => ({
            baseURL: 'https://example.invalid/v1',
            apiKeyEnv: id === 'api' ? 'REF' : undefined,
            models: [{ id: 'fixture', inputModalities: ['image'] }],
          }),
          resolveAuth() {
            throw new Error('must not authenticate')
          },
        },
      },
    }),
  }
  assert.equal((await configuredCatalog(llm, ctx)).models.length, 0)
  available = true
  assert.equal((await configuredCatalog(llm, ctx)).models.length, 2)
})

test('Ark plan uses only selected IDs and local metadata, and never dispatches through discovery', async () => {
  const { configuredCatalog, resolveRoute } = await import('../src/catalog.js')
  const calls = []
  class PlanCatalog {
    mode = 'agent-plan'
    snapshot = null
    async get() {
      calls.push('file')
      return (this.snapshot = {
        models: ['chosen', 'hidden', 'uncertain'].map((id) => ({
          model: { id, input: id === 'uncertain' ? ['text'] : ['image'] },
        })),
      })
    }
    async resolveKey() {
      calls.push('key')
      return 'fake'
    }
  }
  const plan = new PlanCatalog()
  const selected = ['uncertain', 'chosen', 'chosen']
  const adapter = {
    getCatalog: () => plan,
    getTransport: () => ({ protocol: 'anthropic-messages', baseURL: 'https://example.invalid/api' }),
    getSelectedModels: () => selected,
    getEndpointBindings: () => ({}),
    listModels() {
      calls.push('network')
    },
  }
  const llm = { listProviders: () => [{ id: 'volcengine' }], registration: () => ({ adapter }) }
  const view = await configuredCatalog(llm, {})
  assert.deepEqual(
    view.models.map((m) => [m.model, m.image]),
    [
      ['uncertain', false],
      ['chosen', true],
    ],
  )
  assert.equal(view.providers, 1)
  assert.equal(view.text, 1)
  assert.equal(view.models[0].endpoint, 'https://example.invalid/api/v1/messages')
  assert.deepEqual(calls, ['file'])
  const selectedRoute = resolveRoute(llm, view.models[1])
  assert.deepEqual(await selectedRoute.authorize(), { headers: { 'x-api-key': 'fake' } })
  selected.length = 0
  assert.throws(() => resolveRoute(llm, view.models[1]))
})

test('Ark paygo never fetches its catalog and binds the approved endpoint ID', async () => {
  const { configuredCatalog, resolveRoute } = await import('../src/catalog.js')
  let hits = 0,
    binding = 'ep-1'
  const source = {
    get() {
      hits++
    },
    resolveKey() {
      hits++
    },
    cache: { value: { models: [{ model: { id: 'a', input: ['image'] } }] } },
  }
  const adapter = {
    getCatalog: () => source,
    getSelectedModels: () => ['a', 'b'],
    getTransport: () => ({ protocol: 'openai-responses', baseURL: 'https://example.invalid/api' }),
    getEndpointBindings: () => ({ a: binding }),
  }
  const llm = { listProviders: () => [{ id: 'volcengine' }], registration: () => ({ adapter }) }
  const view = await configuredCatalog(llm, {})
  assert.deepEqual(
    view.models.map((m) => m.image),
    [true, false],
  )
  assert.equal(resolveRoute(llm, view.models[0]).wireModel, binding)
  binding = 'ep-2'
  assert.throws(() => resolveRoute(llm, view.models[0]))
  assert.equal(hits, 0)
})

test('a previously saved plan can reach approval after restart without opening settings', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vision-restart-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  class PlanCatalog {
    mode = 'coding-plan'
    async get() {
      this.snapshot = { models: [{ model: { id: 'saved', input: ['image'] } }] }
    }
  }
  const source = new PlanCatalog()
  const adapter = {
    getCatalog: () => source,
    getSelectedModels: () => ['saved'],
    getEndpointBindings: () => ({}),
    getTransport: () => ({ protocol: 'openai-completions', baseURL: 'https://example.invalid/v1' }),
  }
  const llm = { listProviders: () => [{ id: 'volcengine' }], registration: () => ({ adapter }) }
  const store = settings(dir, llm)
  const rpc = store.handler(() => true)
  const call = (a, v) => rpc(a, v, undefined, { principal: { kind: 'owner' } })
  const { provider, model, binding } = (await call('get')).value.catalog.models[0]
  assert((await call('save', { provider, model, binding, revision: '', enabled: true })).ok)
  store.dispose()
  source.snapshot = null
  const restarted = settings(dir, llm)
  const ctx = { approval: { request: () => 'rejected' } }
  await assert.rejects(
    describe(ctx, restarted.snapshot(), [{}], { question: 'test' }, { signal: new AbortController().signal }),
    /发送许可/,
  )
  restarted.dispose()
})
