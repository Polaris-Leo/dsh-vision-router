import { bridgeProvider, configuredCatalog } from './catalog.js'

// Only the opt-in route advertises images. DSH keeps its original transcript
// and the tool gets its references independently from agent/pre-step.
function textOnly(message, id, provider, model) {
  // One bridge serves many adapters. Only restore native replay state for
  // the exact original route, never expose it to a different provider.
  if (message.role === 'assistant' && message.source?.provider === bridgeProvider) {
    const source = message.source
    message = {
      ...message,
      source:
        source.model === id
          ? { ...source, provider, model }
          : { kind: 'model', provider: source.provider, model: source.model },
    }
  }
  if (!message.content.some((block) => block.type === 'image')) return message
  return {
    ...message,
    content: message.content.map((block) =>
      block.type === 'image'
        ? {
            type: 'text',
            text:
              message.role === 'user' && !block.offloaded
                ? '[Vision Router: image omitted. For current user uploads only, call vision_describe if needed. Never retry a denial.]'
                : '[Image omitted]',
          }
        : block,
    ),
  }
}

export function registerBridge(ctx, store) {
  if (!ctx.llm?.registerAdapter) return
  const { llm } = ctx
  const unavailable = () => new Error('纯文本识图入口不可用，请检查识图设置或重新选择主模型。')
  async function sources() {
    const config = store.snapshot()
    const entries = new Map()
    if (!config.enabled || !config.tool) return entries
    const { models } = await configuredCatalog(llm, ctx)
    config.signal.throwIfAborted()
    for (const route of models) {
      if (route.image) continue
      const id = encodeURIComponent(route.provider) + '/' + route.model
      const info = {
        id,
        provider: bridgeProvider,
        name: route.name + ' + 识图 · ' + route.providerName,
        inputModalities: ['text', 'image'],
      }
      entries.set(id, { info, route, lifetime: config.signal })
    }
    return entries
  }
  async function lookup(provider, id, signal) {
    signal?.throwIfAborted()
    const entry = (await sources()).get(id)
    signal?.throwIfAborted()
    if (provider !== bridgeProvider || !entry) throw unavailable()
    const { provider: source, model } = entry.route
    const { adapter } = llm.registration(source)
    return { ...entry, source, model, adapter }
  }
  const registration = llm.registerAdapter([bridgeProvider], {
    providerInfo: () => ({ id: bridgeProvider, name: 'Vision Router · 纯文本识图' }),
    providerRetryPolicy: () => undefined,
    async listModels() {
      return Array.from((await sources()).values(), ({ info }) => info)
    },
    async resolveModel(provider, id, signal) {
      const { source, model, adapter, info } = await lookup(provider, id, signal)
      // Pi AI resolves from its in-memory snapshot. Other adapters may
      // connect during resolveModel. Only prepareCall may dispatch to them.
      if (typeof adapter.current !== 'function' || !adapter.config?.resolveApiKey) return info
      return { ...(await adapter.resolveModel(source, model, signal)), ...info }
    },
    async prepareCall(provider, id, signal) {
      const { source, model, adapter, info, lifetime } = await lookup(provider, id, signal)
      const call = await adapter.prepareCall(source, model, signal)
      return {
        model: { ...call.model, ...info },
        stream(options) {
          lifetime.throwIfAborted()
          options.signal?.throwIfAborted()
          if (llm.registration(source).adapter !== adapter) throw unavailable()
          return call.stream({
            ...options,
            provider: source,
            model,
            messages: options.messages.map((message) => textOnly(message, id, source, model)),
          })
        },
      }
    },
    async *stream(options) {
      const call = await this.prepareCall(options.provider, options.model, options.signal)
      yield* call.stream(options)
    },
  })
  return () => registration.replace([bridgeProvider])
}
