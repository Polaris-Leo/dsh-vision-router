import '../scripts/isolated-env.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
function mount(orders = [], navigation = false) {
  let loader
  runInNewContext(source, {
    window: {
      __ModuleLoader__: {
        load: (def) => {
          loader = def
        },
      },
    },
  })
  const mod = loader.factory(() => ({ memo: (fn) => fn }))
  const slots = []
  mod.apply({
    inject: navigation ? function (_, fn) { fn(this) } : undefined,
    effect: (fn) => fn(),
    slots: {
      entries: () => orders.map((order) => ({ options: { order } })),
      inject: (_, fn) => {
        const result = fn()
        if (result?.next) result.next()
      },
      register: (options) => slots.push(options),
    },
  })
  return slots
}

test('settings placement and icon work without the optional navigation service', () => {
  const slots = mount()
  assert.deepEqual(
    slots.map((slot) => slot.name),
    ['settings.section', 'settings.section.icon'],
  )
  assert(slots.every((slot) => slot.id === 'vision-router'))
  assert.equal(slots[0].label(), 'Vision Router')
  const order = slots[0].order
  assert(order >= 1000000)
  assert.equal(mount([order])[0].order, order + 1)
  assert.doesNotMatch(source, /plugins\.tab|plugins\.row\.config/)
  const shortcut = mount([], true).filter((entry) => entry.name === 'plugins.bundle.config')
  assert.equal(shortcut.length, 1)
  assert.equal(shortcut[0].key, '@nakiripolaris/dsh-vision-router')
})

async function renderSettings(overrides = {}) {
  const saved = {
    writable: true,
    enabled: false,
    endpoint: '',
    model: '',
    tool: true,
    localOnlyVision: false,
    timeoutMs: 60000,
    catalog: {
      models: [
        {
          model: 'sample',
          name: 'sample',
          image: true,
          providerName: 'local',
          provider: 'p',
          binding: 'abc',
          endpoint: local,
        },
      ],
      text: 0,
      errors: 0,
      providers: 1,
      unsupported: 0,
    },
    mode: 'demand',
    depth: 'standard',
    guidance: '',
    limit: 0,
    screenshotSupported: true,
    desktopScreenshot: false,
    ...overrides,
  }
  const calls = []
  const connection = {
    rpc: {
      async call(path, action, input) {
        calls.push({ path, action, input })
        return { ok: true, value: action === 'prepareTest' ? { token: 'ticket', ...input } : saved }
      },
    },
  }
  const effects = []
  let registration, component, cursor
  const state = []
  const react = {
    Fragment: 'fragment',
    createElement: (tag, props, ...children) => ({ tag, props: props ?? {}, children: children.flat() }),
    useRef: () => (state[cursor++] ??= { current: null }),
    useEffect: (fn) => effects.push(fn),
    useState: (initial) => {
      const i = cursor++
      if (!(i in state)) state[i] = initial
      return [
        state[i],
        (value) => {
          state[i] = typeof value === 'function' ? value(state[i]) : value
        },
      ]
    },
  }
  runInNewContext(source, {
    window: {
      __ModuleLoader__: {
        load: (def) => {
          registration = def
        },
      },
    },
    document: { documentElement: { lang: 'zh-CN' } },
    requestAnimationFrame: (cb) => cb(),
    URL,
  })
  registration
    .factory((name) => (name === 'react' ? react : new Proxy({}, { get: (_, key) => key })))
    .apply({
      effect: (fn) => fn(),
      slots: {
        entries: () => [],
        inject: (_, fn) => fn().next(),
        register: (options, render) => {
          if (options.name === 'settings.section') component = render
        },
      },
    })
  function tree() {
    cursor = 0
    effects.length = 0
    const nodes = []
    function visit(node) {
      if (!node || typeof node !== 'object') return
      nodes.push(node)
      node.children.forEach(visit)
      visit(node.props.footer)
      visit(node.props.anchor)
      if (node.tag === 'SettingsForm') {
        const { state, labels, onSave } = node.props
        nodes.push({
          tag: 'Button',
          children: [labels.save],
          props: { disabled: !state.dirty || state.invalid || state.saving, onClick: onSave },
        })
      }
    }
    visit(component({ connection }))
    return nodes
  }
  const find = (key, value) => tree().find((n) => n.props[key] === value)
  const button = (text) => tree().find((n) => n.tag === 'Button' && n.children.includes(text))
  const input = (key, value) => find('id', 'vr-' + key).props.onEdit(value)
  const click = async (text, trusted = true) => {
    const target = button(text)
    assert(target && !target.props.disabled, text)
    target.props.onClick({ isTrusted: trusted })
    await new Promise((resolve) => setImmediate(resolve))
  }
  tree()
  const cleanup = effects[0]()
  await new Promise((resolve) => setImmediate(resolve))
  return { tree, find, button, input, click, calls, cleanup }
}

const local = ['http:', '', '127.0.0.1:5555', 'exact'].join('/')
test('choose from local DSH catalog without entering secrets, diagnostics preserve drafts', async () => {
  const { tree, find, button, click, calls } = await renderSettings()
  assert.equal(tree().filter((n) => n.tag === 'Input').length, 0)
  assert(tree().some((n) => n.tag === 'SettingsForm'))
  assert(!find('label', '仅允许本机识图'))
  assert(button('测试连接').props.disabled)
  const picker = find('portal', true)
  assert.equal(picker.tag, 'Menu')
  picker.props.anchor.props.onClick()
  assert.equal(find('portal', true).props.open, true)
  find('portal', true).props.onSelect('abc')
  find('label', '查证方式').props.onChange('deep')
  find('label', '看图深度').props.onChange('careful')
  await click('高级设置')
  assert.equal(find('label', '桌面截图').props.checked, false)
  assert.equal(find('label', '仅允许本机识图').props.checked, false)
  await click('诊断')
  await click('重新检测模型')
  await click('仅保存')
  assert.deepEqual(
    calls.map((c) => c.action),
    ['get', 'get', 'save'],
  )
  const data = calls.at(-1).input
  assert.equal(data.enabled, false)
  assert.equal(data.mode, 'deep')
  assert.equal(data.depth, 'careful')
  assert.equal(data.provider, 'p')
  assert(!('apiKey' in data || 'endpoint' in data))
  assert.doesNotMatch(
    source,
    /\bfetch\(|window\.confirm|XMLHttpRequest|WebSocket|@import|document\.createElement|h\(['"](?:input|button|dialog)['"]|Ollama|LM Studio|本地 OCR|免费兜底|检查更新/,
  )
  assert(
    JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).dsh.client.inject.includes(
      '@deepseek-ai/dsh-client-ui-primitives',
    ),
  )
})

test('test requires two trusted clicks, cancellation cannot dispatch', async () => {
  const { find, click, input, calls, cleanup } = await renderSettings()
  const picker = find('portal', true)
  assert.equal(picker.tag, 'Menu')
  picker.props.anchor.props.onClick()
  assert.equal(find('portal', true).props.open, true)
  find('portal', true).props.onSelect('abc')
  await click('测试连接', false)
  assert.equal(calls.length, 1)
  await click('测试连接')
  assert.equal(find('open', true).tag, 'Modal')
  await click('取消')
  await click('测试连接')
  await click('确认并发送一次', false)
  assert.deepEqual(
    calls.map((c) => c.action),
    ['get', 'prepareTest', 'cancelTest', 'prepareTest'],
  )
  await click('确认并发送一次')
  assert.equal(calls.at(-1).action, 'confirmTest')
  assert.equal(calls.at(-1).input.confirmed, true)
  assert.equal(calls.at(-1).input.token, 'ticket')
  await click('测试连接')
  cleanup()
  assert.equal(calls.at(-1).action, 'cancelTest')
})

test('master switch, timeout and local restriction honor stored policy and draft', async () => {
  const { find, button, click, input, calls } = await renderSettings({
    endpoint: 'https://remote.invalid/v1/test',
    model: 'test',
    enabled: true,
    tool: false,
    localOnlyVision: true,
    hasKey: true,
  })
  assert.equal(find('label', '启用识图').props.checked, false)
  await click('高级设置')
  find('label', '仅允许本机识图').props.onChange(false)
  assert(button('测试连接').props.disabled)
  input('seconds', '0')
  assert(button('保存修改').props.disabled)
  input('seconds', '2.5')
  await click('保存修改')
  assert.equal(calls[1].input.timeoutMs, 2500)
  assert.equal(calls[1].input.enabled, false)
  assert.equal(calls[1].input.keepKey, true)
})

test('host menu groups searchable IDs by provider, prioritizes declared image support, no auto select', async () => {
  const model = {
    provider: 'host',
    providerName: 'Host',
    model: 'other',
    image: false,
    endpoint: local,
    binding: 'first',
  }
  const { find, button, calls } = await renderSettings({
    catalog: { models: [model, { ...model, model: 'visual', binding: 'second', image: true }], text: 1 },
  })
  const menu = () => find('portal', true).props
  menu().anchor.props.onClick()
  assert.deepEqual(
    Array.from(menu().items, (m) => m.id),
    ['group-host', 'second', 'first'],
  )
  menu().search.onChange('other')
  assert.deepEqual(
    Array.from(menu().items, (m) => m.id),
    ['group-host', 'first'],
  )
  menu().onSelect('first')
  assert.equal(menu().selectedId, 'first')
  assert.equal(button('测试连接').props.disabled, false)
  assert.equal(calls.length, 1)
})
