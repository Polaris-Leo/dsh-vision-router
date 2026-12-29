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
