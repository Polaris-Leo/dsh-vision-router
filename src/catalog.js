// DSH 0.4: listModels, resolveModelInfo and connect can trigger remote discovery.
// Read local snapshots of known adapters. Resolve credentials after approval.
import { createHash } from 'node:crypto'

export const bridgeProvider = 'vision-router-text'

function address(base, protocol, id) {
  const url = URL.parse(base)
  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)))
  )
    return
  const root = url.href.replace(/\/+$/, '')
  switch (protocol) {
    case 'openai-completions':
      return root + '/chat/completions'
    case 'openai-responses':
      return root + '/responses'
    case 'anthropic-messages':
      return root + (root.endsWith('/v1') ? '' : '/v1') + '/messages'
    case 'google-generative-ai':
      if (/^[\w.-]+$/.test(id) && id !== '.' && id !== '..')
        return root + '/models/' + id + ':generateContent'
  }
}

// Ark 0.8.6 registers a live adapter plus a migration alias. Its generic
// listModels() can fetch /models. Only the two plan variants read a local file.
function isArk(provider, adapter) {
  return (
    provider === 'volcengine' &&
    ['getTransport', 'getCatalog', 'getSelectedModels', 'getEndpointBindings'].every(
      (k) => typeof adapter[k] === 'function',
    )
  )
}
function localPlan(source) {
  return ['agent-plan', 'coding-plan'].includes(source?.mode) && source.constructor?.name === 'PlanCatalog'
}
function arkModels(adapter, offer) {
  const source = adapter.getCatalog()
  const { protocol, baseURL } = adapter.getTransport(source.baseURL)
  const plan = localPlan(source)
  const snapshot = plan ? source.snapshot : source.cache?.value
  const entries = new Map(snapshot?.models?.map(({ model }) => [model.id, model]))
  const bindings = adapter.getEndpointBindings()
  for (const id of new Set(adapter.getSelectedModels())) {
    if (typeof id !== 'string' || !id) continue
    const entry = entries.get(id)
    if (plan && !entry) continue
    const wireModel = Object.hasOwn(bindings, id) ? bindings[id] : undefined
    if (wireModel && !/^ep-[A-Za-z0-9][A-Za-z0-9-]{0,124}$/.test(wireModel))
      throw new Error('Invalid endpoint binding')
    offer(
      entry ?? { id },
      baseURL,
      protocol,
      async () => {
        const key = await source.resolveKey()
        if (!key) throw new Error('missing credential')
        return {
          headers:
            protocol === 'anthropic-messages' ? { 'x-api-key': key } : { Authorization: 'Bearer ' + key },
        }
      },
      [source.mode ?? 'paygo', wireModel || id],
    )
  }
}

function routes(llm, add, only) {
  const stats = { providers: 0, text: 0, unsupported: 0, errors: 0 }
  for (const { id: provider, name } of llm?.listProviders?.() ?? []) {
    if (provider === bridgeProvider || (only && provider !== only)) continue
    stats.providers++
    try {
      const { adapter } = llm.registration(provider)
      function offer(entry, base, protocol, authorize, dispatch = []) {
        const model = entry.id
        const image = (entry.inputModalities ?? entry.input)?.includes('image') === true
        const endpoint = address(base, protocol, model)
        if (!endpoint || !model || /[\s\p{C}]/u.test(model) || model.length > 256) {
          stats.unsupported++
          return
        }
        const binding = createHash('sha256')
          .update(JSON.stringify([provider, model, protocol, endpoint, ...dispatch]))
          .digest('hex')
        add(
          {
            provider,
            providerName: name || provider,
            model,
            name: entry.name || model,
            endpoint,
            protocol,
            binding,
            image,
            ...(dispatch.length ? { wireModel: dispatch[1] } : {}),
          },
          authorize,
        )
      }
      if (isArk(provider, adapter)) {
        arkModels(adapter, offer)
      } else if (provider === 'volcengine-live' && llm.listProviders().some((p) => p.id === 'volcengine')) {
        continue
      } else if (
        typeof adapter.config?.resolveApiKey === 'function' &&
        typeof adapter.current === 'function'
      ) {
        const { profiles, models } = adapter.current()
        const profile = profiles.get(provider)
        if (!profile || profile.catalogError) stats.errors++
        if (!profile) continue
        for (const entry of models.getModels(provider)) {
          offer(entry, entry.baseUrl, entry.api, async () => {
            let key = await adapter.config.resolveApiKey(provider, profile)
            if (!key && !profile.apiKeyEnv) {
              const stored = await adapter.config.auth?.credentials?.read(provider)
              if (stored && (stored.type !== 'api_key' || !stored.key))
                throw new Error('unsupported credential')
              key = stored?.key
            }
            const headers = { ...profile.headers, ...entry.headers }
            if (key) {
              if (entry.api === 'anthropic-messages') headers['x-api-key'] = key
              else if (entry.api === 'google-generative-ai') headers['x-goog-api-key'] = key
              else headers.Authorization = 'Bearer ' + key
            }
            return { headers }
          })
        }
      } else if (
        typeof adapter.dependencies?.options === 'function' &&
        typeof adapter.dependencies.resolveAuth === 'function'
      ) {
        const deps = adapter.dependencies
        const options = deps.options()
        for (const entry of options.catalog?.offered ?? options.offered ?? options.models) {
          if (options.catalog?.refusals?.has(entry.id) || options.refusals?.has(entry.id)) continue
          offer(entry, options.baseURL, 'anthropic-messages', async (endpoint) => {
            deps.admit?.(options, entry.id)
            const auth = await deps.resolveAuth(options, endpoint)
            if (!auth) throw new Error('missing credential')
            return auth
          })
        }
      } else stats.unsupported++
    } catch {
      stats.errors++
    }
  }
  return stats
}

export function catalog(llm) {
  const models = []
  const stats = routes(llm, (route) => models.push(route))
  return { ...stats, models, text: models.filter((m) => !m.image).length }
}

export function resolveRoute(llm, config) {
  let found
  routes(
    llm,
    (route, authorize) => {
      if (config.provider === route.provider && config.model === route.model) found = { ...route, authorize }
    },
    config.provider,
  )
  if (!found || (config.binding && config.binding !== found.binding))
    throw new Error('DSH 模型不可用或地址已更改，请重新选择模型并保存。')
  return found
}

// A saved model may be used before the settings page has ever opened.
export async function readLocalPlan(llm, provider) {
  if (provider !== 'volcengine') return
  const { adapter } = llm.registration(provider)
  if (isArk(provider, adapter)) {
    const source = adapter.getCatalog()
    if (localPlan(source)) await source.get()
  }
}

// DSH installs both built-in routes even on a signed-out profile. Check local
// presence, not login, wallet, platform details or active model discovery.
export async function configuredCatalog(llm, ctx) {
  let planError = false
  try {
    if (llm?.listProviders?.().some((p) => p.id === 'volcengine')) await readLocalPlan(llm, 'volcengine')
  } catch {
    planError = true
  }
  const result = catalog(llm)
  if (planError) result.errors++
  if (!ctx) return result
  const allowed = new Set()
  for (const provider of new Set(result.models.map((m) => m.provider))) {
    try {
      const { adapter } = llm.registration(provider)
      if (isArk(provider, adapter)) {
        if (planError) continue
      } else if (adapter.dependencies?.resolveAuth) {
        const ref = adapter.dependencies.options().apiKeyEnv
        if (ref) {
          if (!(await ctx.get('credentials')?.describe(ref))?.configured) continue
        } else if ((await ctx.get('deepseekAccount')?.getState())?.status !== 'credential-stored') continue
      } else {
        const ref = adapter.current().profiles.get(provider)?.apiKeyEnv
        if (ref && !(await ctx.get('credentials')?.describe(ref))?.configured) continue
      }
      allowed.add(provider)
    } catch {
      result.errors++
    }
  }
  const models = result.models.filter((m) => allowed.has(m.provider))
  return { ...result, providers: allowed.size, models, text: models.filter((m) => !m.image).length }
}
