import { join } from 'node:path'
import { settings } from './settings.js'
import { describe } from './vision.js'

export const inject = ['profileContext', 'tools', 'approval', 'attachments']

export function apply(ctx) {
  const store = settings(join(ctx.profileContext.dir, 'polaris-vision-router'))
  ctx.effect(() => store.dispose)
  ctx.inject(['connection', 'webServer', 'settings'], child => {
    const web = child.extend({ webServer: child.get('webServer') })
    web.get('connection').rpc.handle('/polaris-vision-router', store.handler(() => web.settings.writable === true))
  })

  // Keep host-issued references only. Never accept a path, URL or raw reference from a model.
  const batches = new WeakMap()
  ctx.on('agent/pre-step', async ({ agent, messages, turn }, next) => {
    const decision = await next()
    if (decision.kind !== 'enter') return decision
    const users = messages.filter(m => m.role === 'user' && m.source?.kind === 'user')
    if (users.length || batches.get(agent)?.turn !== turn) {
      const refs = new Map()
      for (const message of users) {
        for (const block of message.content) {
          if (block.type === 'image' && !block.offloaded && block.attachment) {
            refs.set(block.attachment.attachmentId, block.attachment)
          }
        }
      }
      batches.set(agent, { turn, refs: [...refs.values()] })
    }
    return decision
  })
  ctx.on('agent/turn-stopping', ({ agent }) => { batches.delete(agent) })

  ctx.tools.register({
    name: 'vision_describe',
    host: 'independent',
    description: 'Answer a question or compare 1–4 images uploaded by the user this turn. ' +
      'Use for image questions even if the text model sees only an image omission marker. ' +
      'Requires a configured endpoint and one-time approval. Do not retry a denial or failure.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['question'],
      properties: {
        question: { type: 'string', description: 'A focused question. Send no unrelated conversation context.' },
        attachmentIds: {
          type: 'array', items: { type: 'string' },
          description: 'Optional sha256: IDs from this input. Omit for all current images.',
        },
        json: { type: 'boolean', description: 'Request a single JSON object if the endpoint supports it.' },
      },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args, exec) {
      const refs = batches.get(exec.agent)?.refs ?? []
      return describe(ctx, store.snapshot(), refs, args, exec)
    },
  })
}
