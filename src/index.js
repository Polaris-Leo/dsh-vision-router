import { join } from 'node:path'
import { settings } from './settings.js'
import { registerBridge } from './bridge.js'
import { describe } from './vision.js'

import { captureSelection } from './screenshot.js'

export const inject = ['llm', 'profileContext', 'tools', 'approval', 'attachments']

export function apply(ctx) {
  let unregister
  function syncScreenshot() {
    if (process.platform !== 'darwin') return
    if (store.screenshotEnabled() && !unregister)
      unregister = ctx.tools.register({
        name: 'vision_screenshot',
        host: 'independent',
        description:
          'Only on explicit desktop screenshot requests. The user selects a screen region, then separately approves sending it for analysis. Never retry denial.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          required: ['question'],
          properties: { question: { type: 'string' } },
        },
        output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
        execute: (args, exec) => analyze(args, exec, captureSelection),
      })
    else if (!store.screenshotEnabled() && unregister) {
      unregister()
      unregister = undefined
    }
  }
  const store = settings(
    join(ctx.profileContext.dir, 'polaris-vision-router'),
    ctx.llm,
    () => {
      syncScreenshot()
      refreshBridge?.()
    },
    ctx,
  )
  const refreshBridge = registerBridge(ctx, store)
  ctx.effect(() => store.dispose)
  ctx.inject(['connection', 'webServer', 'settings'], (child) => {
    const web = child.extend({ webServer: child.get('webServer') })
    web.get('connection').rpc.handle(
      '/polaris-vision-router',
      store.handler(() => web.settings.writable === true),
    )
  })

  // Keep host-issued references only. Never accept a path, URL or raw reference from a model.
  const batches = new WeakMap()
  ctx.on('agent/pre-step', async ({ agent, messages, turn }, next) => {
    const decision = await next()
    if (decision.kind !== 'enter') return decision
    const users = messages.filter((m) => m.role === 'user' && m.source?.kind === 'user')
    if (users.length || batches.get(agent)?.turn !== turn) {
      const refs = new Map()
      for (const message of users) {
        for (const block of message.content) {
          if (block.type === 'image' && !block.offloaded && block.attachment) {
            refs.set(block.attachment.attachmentId, block.attachment)
          }
        }
      }
      const previous = batches.get(agent)
      batches.set(agent, {
        turn,
        refs: [...refs.values()],
        budget: previous?.turn === turn ? previous.budget : { used: 0, busy: false },
      })
    }
    return decision
  })
  ctx.on('agent/turn-stopping', ({ agent }) => {
    batches.delete(agent)
  })

  async function analyze(args, exec, capture) {
    const batch = batches.get(exec.agent)
    const config = store.snapshot()
    const budget = batch?.budget
    if (budget?.busy) throw new Error('已有识图请求正在进行。')
    if (config.limit && (!budget || budget.used >= config.limit)) throw new Error('已达到本轮查证次数上限。')
    if (budget) budget.busy = true
    try {
      const answer = await describe(ctx, config, batch?.refs ?? [], args, exec, capture)
      if (budget) budget.used++
      return answer
    } finally {
      if (budget) budget.busy = false
    }
  }
  syncScreenshot()
  ctx.tools.register({
    name: 'vision_describe',
    host: 'independent',
    description:
      'Answer a question or compare 1–4 images uploaded by the user this turn. ' +
      'Use for image questions even if the text model sees only an image omission marker. ' +
      'Requires a configured endpoint and one-time approval. Do not retry a denial or failure.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['question'],
      properties: {
        question: {
          type: 'string',
          description: 'A focused question. Send no unrelated conversation context.',
        },
        attachmentIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional sha256: IDs from this input. Omit for all current images.',
        },
        json: { type: 'boolean', description: 'Request a single JSON object if the endpoint supports it.' },
      },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args, exec) {
      return analyze(args, exec)
    },
  })
}
