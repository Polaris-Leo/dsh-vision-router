import '../scripts/isolated-env.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { registerBridge } from '../src/bridge.js'
import { bridgeProvider, catalog } from '../src/catalog.js'
import { describe } from '../src/vision.js'

function fixture(get) {
  const controller = new AbortController()
  const config = { enabled: true, tool: true, signal: controller.signal }
  const model = { id: 'text/v1', input: ['text'], api: 'openai-completions', baseUrl: 'http://127.0.0.1/v1' }
  const source = {
    config: { resolveApiKey: assert.fail },
    current: () => ({
      profiles: new Map([['local', {}]]),
      models: { getModels: () => [model, { ...model, id: 'native', input: ['text', 'image'] }] },
    }),
    listModels: assert.fail,
    resolveModel: (provider, id) => ({ provider, id, context: { contextWindow: 8192 } }),
    prepareCall: (provider, id) => ({
      model: source.resolveModel(provider, id),
      stream: (options) => options,
    }),
  }
  let bridge
  const llm = {
    listProviders: () => [{ id: 'local' }, { id: bridgeProvider }],
    registration: (id) => ({ adapter: id === bridgeProvider ? bridge : source }),
    registerAdapter(ids, adapter) {
      assert.deepEqual(ids, [bridgeProvider])
      bridge = adapter
      return { replace: (next) => assert.deepEqual(next, ids) }
    },
  }
  const refresh = registerBridge({ llm, get }, { snapshot: () => config })
  return { config, bridge, source, llm, refresh, controller }
}

test('opt-in bridge is offline, excludes image models and itself, and respects pause and stale calls', async () => {
  const { config, bridge, llm, refresh, controller } = fixture()
  const [entry, ...extra] = await bridge.listModels()
  assert.deepEqual(extra, [])
  assert.equal(entry.id, 'local/text/v1')
  assert.deepEqual(entry.inputModalities, ['text', 'image'])
  assert.deepEqual(
    catalog(llm).models.map((m) => m.model),
    ['text/v1', 'native'],
  )
  assert.equal((await bridge.resolveModel(bridgeProvider, entry.id)).context.contextWindow, 8192)
  await assert.rejects(bridge.prepareCall(bridgeProvider, 'local/native'))
  await assert.rejects(bridge.prepareCall('other', entry.id))
  const call = await bridge.prepareCall(bridgeProvider, entry.id)
  config.enabled = false
  controller.abort()
  refresh()
  assert.deepEqual(await bridge.listModels(), [])
  await assert.rejects(bridge.resolveModel(bridgeProvider, entry.id))
  assert.throws(() => call.stream({ messages: [] }), { name: 'AbortError' })
})

test('strip current, history and tool images without mutating DSH, isolate cross-model replay', async () => {
  const { bridge } = fixture()
  const id = 'local/text/v1'
  const call = await bridge.prepareCall(bridgeProvider, id)
  const block = { type: 'image', data: 'raw-bytes', attachment: { attachmentId: 'private-ref' } }
  const text = { type: 'text', text: 'question' }
  const source = { kind: 'model', provider: bridgeProvider, model: id, replayState: { id: 'own' } }
  const messages = [
    { role: 'user', content: [block, text] },
    { role: 'tool', content: [block] },
    { role: 'assistant', source, content: [text] },
    {
      role: 'assistant',
      source: { ...source, model: 'other/text', replayState: { id: 'foreign' } },
      content: [text],
    },
    { role: 'user', content: [{ ...block, offloaded: true }] },
  ]
  const tools = [{ name: 'vision_describe' }]
  const out = call.stream({ messages, tools, reasoningEffort: 'high' })
  assert.equal(out.provider, 'local')
  assert.equal(out.model, 'text/v1')
  assert.equal(out.reasoningEffort, 'high')
  assert.equal(out.tools, tools)
  assert.doesNotMatch(JSON.stringify(out), /private-ref|raw-bytes|foreign/)
  assert.match(out.messages[0].content[0].text, /vision_describe/)
  assert.deepEqual(out.messages[2].source, { ...source, provider: 'local', model: 'text/v1' })
  assert.equal(messages[0].content[0], block)
  assert.equal(messages[2].source.provider, bridgeProvider)
})

test('DeepSeek model picker does not connect or resolve a key', async () => {
  const { source, bridge } = fixture(() => ({ getState: () => ({ status: 'credential-stored' }) }))
  delete source.config
  delete source.current
  source.dependencies = {
    options: () => ({ baseURL: 'https://example.invalid', models: [{ id: 'local' }], apiKeyEnv: 'ref' }),
    resolveAuth: assert.fail,
  }
  source.resolveModel = assert.fail
  // Missing credentials hide the model.
  assert.deepEqual(await bridge.listModels(), [])
  source.dependencies.options = () => ({ baseURL: 'https://example.invalid', models: [{ id: 'local' }] })
  assert.equal((await bridge.resolveModel(bridgeProvider, 'local/local')).id, 'local/local')
})

function permissions(answer) {
  const controller = new AbortController()
  const exec = { agent: { session: {} }, signal: controller.signal, callId: 'test' }
  const config = {
    enabled: true,
    model: 'local',
    endpoint: 'http://127.0.0.1:1',
    signal: controller.signal,
    desktopScreenshot: true,
  }
  const calls = { ordinary: 0, questions: [], reads: 0, preset: 'danger-full-access', policy: 'never' }
  const ctx = {
    approval: {
      effectivePolicy: () => calls.policy,
      request: () => {
        calls.ordinary++
        return 'rejected'
      },
    },
    get(name) {
      if (name === 'permissionPresets') return { current: () => calls.preset }
      if (name === 'userQuestions' && answer)
        return {
          ask: ({ questions: [q] }) => {
            calls.questions.push(q)
            return answer(q, calls, controller)
          },
        }
    },
    attachments: {
      readImage() {
        calls.reads++
        throw Error('reached image read')
      },
    },
  }
  return {
    calls,
    run: (capture) =>
      describe(ctx, config, [{ mediaType: 'image/png' }], { question: 'animal?' }, exec, capture),
  }
}
const allow = (q) => ({ answers: [{ id: q.id, selected: [q.intent.approve] }] })

test('only a fresh, unambiguous one-time decision can reach attachment read under full access', async () => {
  for (const answer of [
    undefined,
    () => {
      throw Error('no answerer')
    },
    () => ({}),
    (q) => ({ answers: [{ id: q.id, selected: [q.intent.reject] }] }),
    (q) => ({ answers: [{ id: 'stale', selected: [q.intent.approve] }] }),
    (q) => ({ answers: [{ ...allow(q).answers[0], custom: 'yes' }] }),
    (q) => ({ answers: [{ id: q.id, selected: [q.intent.approve, q.intent.reject] }] }),
    (q, c) => {
      c.preset = 'custom'
      return allow(q)
    },
  ]) {
    const { run, calls } = permissions(answer)
    await assert.rejects(run(), /未获本次/)
    assert.equal(calls.reads, 0)
    assert.equal(calls.ordinary, 0)
    assert.equal(calls.questions.length, answer ? 1 : 0)
  }
  const { run, calls } = permissions(allow)
  await assert.rejects(run(), /reached image read/)
  assert.equal(calls.reads, 1)
  assert.equal(calls.ordinary, 0)
  assert.match(calls.questions[0].detail, /127\.0\.0\.1:1/)
  assert.equal(calls.questions[0].intent.remember, undefined)
})

test('no question fallback after host refusal or on custom and auto presets', async () => {
  for (const [preset, policy] of [
    ['workspace-write', 'ask'],
    ['custom', 'never'],
    ['auto', 'never'],
  ]) {
    const { run, calls } = permissions(allow)
    Object.assign(calls, { preset, policy })
    await assert.rejects(run(), /未获本次/)
    assert.equal(calls.ordinary, 1)
    assert.equal(calls.questions.length, 0)
    assert.equal(calls.reads, 0)
  }
})

test('cancel while pending and replay of capture consent cannot send an image', async () => {
  const cancelled = permissions((q, c, controller) => {
    controller.abort()
    return allow(q)
  })
  await assert.rejects(cancelled.run(), { name: 'AbortError' })
  assert.equal(cancelled.calls.reads, 0)
  let first
  const { run, calls } = permissions((q) => (first ??= allow(q)))
  await assert.rejects(
    run(() => Buffer.from('screenshot')),
    /未获本次/,
  )
  assert.equal(calls.questions.length, 2)
  assert.notEqual(calls.questions[0].id, calls.questions[1].id)
  assert.match(calls.questions[0].detail, /选区/)
  assert.match(calls.questions[1].detail, /发送至/)
})
