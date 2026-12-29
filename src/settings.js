import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isLoopback, testConnection, testPrompt } from './vision.js'

import { configuredCatalog, readLocalPlan, resolveRoute } from './catalog.js'
import pkg from '../package.json' with { type: 'json' }

const defaults = {
  mode: 'demand',
  depth: 'standard',
  guidance: '',
  limit: 0,
  desktopScreenshot: false,
  tool: true,
  localOnlyVision: false,
  timeoutMs: 60000,
}
const empty = { ...defaults, enabled: false, endpoint: '', model: '', apiKey: '', revision: '' }
class InputError extends Error {}

export function validate(input) {
  const { mode, depth, guidance, limit, desktopScreenshot } = { ...defaults, ...input }
  if (
    !['demand', 'deep'].includes(mode) ||
    !['quick', 'standard', 'careful'].includes(depth) ||
    typeof guidance !== 'string' ||
    guidance.length > 500 ||
    !Number.isInteger(limit) ||
    limit < 0 ||
    limit > 100 ||
    typeof desktopScreenshot !== 'boolean'
  )
    throw new InputError('识图策略或截图设置无效。')
  const strategy = { mode, depth, guidance: guidance.trim(), limit, desktopScreenshot }
  const host = input?.provider
  if (host) {
    if (
      typeof host !== 'string' ||
      !input.model ||
      input.endpoint ||
      input.apiKey ||
      !/^[a-f0-9]{64}$/.test(input.binding)
    )
      throw new InputError('请重新选择 DSH 模型。')
    input = { ...input, endpoint: '', apiKey: '' }
  }
  if (
    typeof input?.enabled !== 'boolean' ||
    !['endpoint', 'model', 'apiKey'].every((k) => typeof input[k] === 'string')
  ) {
    throw new InputError('配置格式错误。')
  }
  const { tool, localOnlyVision, timeoutMs } = { ...defaults, ...input }
  if (
    typeof tool !== 'boolean' ||
    typeof localOnlyVision !== 'boolean' ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1000 ||
    timeoutMs > 600000
  ) {
    throw new InputError('识图选项无效，单次请求超时应为 1000 至 600000 毫秒。')
  }
  const endpoint = input.endpoint.trim()
  const model = input.model.trim()
  const apiKey = input.apiKey.trim()
  if (endpoint) {
    const url = URL.parse(endpoint)
    if (
      !url ||
      endpoint.length > 2048 ||
      !/^https?:\/\/[^/]/i.test(endpoint) ||
      /[\s\\?#@]/.test(endpoint) ||
      url.username ||
      url.password ||
      url.pathname === '/'
    ) {
      throw new InputError('请填写完整的接口地址和路径，不含账号、查询参数或锚点。')
    }
    if (url.protocol !== 'https:' && !['127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new InputError('远程接口必须使用 HTTPS。HTTP 仅支持本机回环 IP。')
    }
    if (url.href !== endpoint) throw new InputError('请使用标准地址格式，去除默认端口、空格和相对路径。')
  }
  if (model.length > 256 || /[\p{C}\s]/u.test(model)) throw new InputError('模型 ID 不可包含空白或控制字符。')
  if (!/^[!-~]{0,4096}$/.test(apiKey)) throw new InputError('请检查密钥格式。')
  if ((input.enabled && !host && (!endpoint || !model)) || (apiKey && !endpoint)) {
    throw new InputError('启用前请填写完整接口地址和模型 ID，密钥需要绑定接口。')
  }
  return {
    ...strategy,
    tool,
    localOnlyVision,
    timeoutMs,
    enabled: input.enabled,
    model,
    ...(host ? { provider: host, binding: input.binding } : { endpoint, apiKey }),
  }
}

export function settings(dir, llm, onSaved = () => {}, ctx) {
  let lastTest
  async function publicState() {
    const catalog = await configuredCatalog(llm, ctx)
    const { apiKey, ...data } = current
    return {
      ...data,
      hasKey: !!apiKey,
      catalog,
      version: pkg.version,
      screenshotSupported: process.platform === 'darwin',
      lastTest,
    }
  }

  const file = join(dir, 'settings.json')
  let current = empty
  let invalid = false
  let lifetime = new AbortController()
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    if (!saved?.revision || typeof saved.revision !== 'string') throw new Error()
    current = { ...validate(saved), revision: saved.revision }
  } catch (e) {
    invalid = e.code !== 'ENOENT'
  }

  function draft(input) {
    if (input?.revision !== current.revision) throw new InputError('配置已更改，请重新加载。')
    if (input.provider) {
      if (input.endpoint || input.keepKey || input.apiKey)
        throw new InputError('DSH 模型不能覆盖接口或密钥。')
      let route
      try {
        route = resolveRoute(llm, input)
      } catch (e) {
        throw new InputError(e.message)
      }
      return validate({ ...input, binding: route.binding })
    }
    if (
      llm &&
      (input.endpoint || input.model || input.apiKey) &&
      (!current.endpoint ||
        current.endpoint !== input.endpoint ||
        current.model !== input.model ||
        input.apiKey)
    )
      throw new InputError('请从 DSH 已配置的模型中选择。')
    const keep = input.keepKey === true
    if (keep && (input.endpoint !== current.endpoint || input.apiKey)) {
      throw new InputError('变更接口后请重新输入密钥。')
    }
    return validate({
      // Older clients may omit these fields.
      tool: current.tool,
      localOnlyVision: current.localOnlyVision,
      timeoutMs: current.timeoutMs,
      ...input,
      apiKey: keep ? current.apiKey : input.apiKey,
    })
  }

  // A single pending confirmation per profile. Never return the credential to the client.
  let pending
  let testing = false
  function cancelTest() {
    clearTimeout(pending?.timer)
    pending = undefined
  }
  function active(config) {
    if (!config.provider) return config
    const route = resolveRoute(llm, config)
    return {
      ...config,
      ...route,
      authorize: async () => {
        const fresh = resolveRoute(llm, config)
        const auth = await fresh.authorize(fresh.endpoint)
        resolveRoute(llm, config)
        return auth
      },
    }
  }
  function prepareTest(input) {
    cancelTest()
    const config = active(draft({ ...input, enabled: true }))
    if ((current.localOnlyVision || config.localOnlyVision) && !isLoopback(config.endpoint)) {
      throw new InputError('仅允许本机识图时不能测试远程地址。关闭限制后需先保存。')
    }
    const token = randomUUID()
    pending = { config, token, expires: Date.now() + 60000, timer: setTimeout(cancelTest, 60000).unref() }
    return {
      ok: true,
      value: {
        token,
        provider: config.provider,
        wireModel: config.wireModel,
        endpoint: config.endpoint,
        model: config.model,
        hasKey: Boolean(config.apiKey || config.provider),
        prompt: testPrompt,
      },
    }
  }

  function save(input) {
    const next = { ...draft(input), revision: randomUUID() }
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const temp = file + '.' + next.revision
    writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
    try {
      renameSync(temp, file)
    } catch (e) {
      unlinkSync(temp)
      throw e
    }
    if (
      lastTest?.binding !== next.binding ||
      lastTest?.model !== next.model ||
      (!next.provider && current.endpoint !== next.endpoint)
    )
      lastTest = undefined
    current = next
    cancelTest()
    invalid = false
    lifetime.abort()
    lifetime = new AbortController()
    onSaved(current)
  }

  return {
    snapshot() {
      const snapshot = { ...current, signal: lifetime.signal }
      return snapshot.provider
        ? {
            ...snapshot,
            resolve: async () => {
              try {
                await readLocalPlan(llm, snapshot.provider)
              } catch {
                throw new Error('本机模型目录不可用，请检查 DSH 模型设置。')
              }
              return active(snapshot)
            },
          }
        : snapshot
    },
    screenshotEnabled: () => current.enabled && current.tool && current.desktopScreenshot,
    dispose: () => {
      cancelTest()
      lifetime.abort()
    },
    handler: (writable) => async (action, input, signal, peer) => {
      try {
        if (peer?.principal?.kind !== 'owner' || lifetime.signal.aborted || signal?.aborted) {
          throw new InputError('仅当前 DSH 所有者可管理视觉接口。')
        }
        if (action === 'cancelTest') {
          if (pending && pending.token === input?.token) cancelTest()
          return { ok: true }
        }
        if (action !== 'get' && !writable()) throw new InputError('当前配置只读。')
        if (action === 'prepareTest') {
          if (testing) throw new InputError('已有测试正在进行。')
          return prepareTest(input)
        }
        if (action === 'confirmTest') {
          if (
            !pending ||
            input?.confirmed !== true ||
            input.token !== pending.token ||
            Date.now() >= pending.expires ||
            testing
          ) {
            throw new InputError('本次确认已失效，请重新点击测试连接。')
          }
          const { config } = pending
          cancelTest()
          testing = true
          try {
            const stop = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
            const result = await testConnection(config, stop)
            if (!stop.aborted)
              lastTest = {
                binding: config.binding,
                model: config.model,
                ok: result.ok,
                elapsedMs: result.value?.elapsedMs,
                time: Date.now(),
              }
            return result
          } finally {
            testing = false
          }
        }
        if (action === 'save') save(input)
        else if (action !== 'get') throw new InputError('不支持此操作。')
        return { ok: true, value: { ...(await publicState()), invalid, writable: writable() } }
      } catch (e) {
        return { ok: false, error: e instanceof InputError ? e.message : '读写失败，请检查配置目录权限。' }
      }
    },
  }
}
