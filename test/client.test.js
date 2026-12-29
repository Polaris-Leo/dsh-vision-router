import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync('src/client.js', 'utf8')
function mount(orders = []) {
  let loader
  runInNewContext(source, { window: { __ModuleLoader__: { load: def => { loader = def } } } })
  const mod = loader.factory(() => ({ memo: fn => fn }))
  const slots = []
  mod.apply({
    effect: fn => fn(),
    slots: {
      entries: () => orders.map(order => ({ options: { order } })),
      inject: (_, fn) => {
        const result = fn()
        if (result?.next) result.next()
      },
      register: options => slots.push(options),
    },
  })
  return slots
}

test('upstream settings placement and icon only, no plugin-manager tab or detail page', () => {
  const slots = mount()
  assert.deepEqual(slots.map(slot => slot.name), ['settings.section', 'settings.section.icon'])
  assert(slots.every(slot => slot.id === 'vision-router'))
  assert.equal(slots[0].label(), 'Vision Router')
  const order = slots[0].order
  assert(order >= 1000000)
  assert.equal(mount([order])[0].order, order + 1)
  assert.doesNotMatch(source, /plugins\.tab|plugins\.bundle\.config|plugins\.row\.config/)
})

test('settings use host controls and register scoped styles through the module loader', () => {
  const { dsh } = JSON.parse(readFileSync('package.json', 'utf8'))
  const ui = '@deepseek-ai/dsh-client-ui-primitives'
  assert(dsh.client.inject.includes(ui))
  let registration
  runInNewContext(source, { window: { __ModuleLoader__: { load: def => { registration = def } } } })
  const used = new Set()
  registration.factory(name => name === ui ? new Proxy({}, {
    get: (_, key) => { used.add(key) },
  }) : {})
  for (const control of ['Input', 'Button', 'Switch', 'Checkbox', 'Menu', 'Modal', 'Tag']) {
    assert(used.has(control), control)
  }
  const css = registration.meta().stylesheets['src/client/settings.css'].text({})
  assert.match(css, /\.vr-card\s*\{[^}]*var\(--dsw-alias-settings-card-fill\)/)
  assert.doesNotMatch(css, /#[a-f\d]{3,8}\b|rgba?\(/i)
  assert.doesNotMatch(source, /window\.confirm|document\.createElement|h\(['"](?:input|button|dialog)['"]/)
})
