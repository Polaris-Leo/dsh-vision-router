import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const empty = { enabled: false, endpoint: '', model: '', apiKey: '', revision: '' }
class InputError extends Error {}

export function validate(input) {
  if (typeof input?.enabled !== 'boolean' ||
      !['endpoint', 'model', 'apiKey'].every(k => typeof input[k] === 'string')) {
    throw new InputError('配置格式错误。')
  }
  const endpoint = input.endpoint.trim()
  const model = input.model.trim()
  const apiKey = input.apiKey.trim()
  if (endpoint) {
    const url = URL.parse(endpoint)
    if (!url || endpoint.length > 2048 || !/^https?:\/\/[^/]/i.test(endpoint) ||
        /[\s\\?#@]/.test(endpoint) || url.username || url.password || url.pathname === '/') {
      throw new InputError('请填写完整的接口地址和路径，不含账号、查询参数或锚点。')
    }
    if (url.protocol !== 'https:' && !['127.0.0.1', '[::1]'].includes(url.hostname)) {
      throw new InputError('远程接口必须使用 HTTPS。HTTP 仅支持本机回环 IP。')
    }
    if (url.href !== endpoint) throw new InputError('请使用标准地址格式，去除默认端口、空格和相对路径。')
  }
  if (model.length > 256 || /[\p{C}\s]/u.test(model)) throw new InputError('模型 ID 不可包含空白或控制字符。')
  if (!/^[!-~]{0,4096}$/.test(apiKey)) throw new InputError('请检查密钥格式。')
  if ((input.enabled && (!endpoint || !model)) || (apiKey && !endpoint)) {
    throw new InputError('启用前请填写完整接口地址和模型 ID，密钥需要绑定接口。')
  }
  return { enabled: input.enabled, endpoint, model, apiKey }
}

function publicState({ enabled, endpoint, model, apiKey, revision }) {
  return { enabled, endpoint, model, hasKey: Boolean(apiKey), revision }
}

export function settings(dir) {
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

  function save(input) {
    if (input?.revision !== current.revision) throw new InputError('配置已更改，请重新加载。')
    const keep = input.keepKey === true
    if (keep && (input.endpoint !== current.endpoint || input.apiKey)) {
      throw new InputError('变更接口后请重新输入密钥。')
    }
    const next = {
      ...validate({ ...input, apiKey: keep ? current.apiKey : input.apiKey }),
      revision: randomUUID(),
    }
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const temp = file + '.' + next.revision
    writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
    try { renameSync(temp, file) } catch (e) {
      unlinkSync(temp)
      throw e
    }
    current = next
    invalid = false
    lifetime.abort()
    lifetime = new AbortController()
  }

  return {
    snapshot: () => ({ ...current, signal: lifetime.signal }),
    dispose: () => lifetime.abort(),
    handler: writable => async (action, input, signal, peer) => {
      try {
        if (peer?.principal?.kind !== 'owner' || lifetime.signal.aborted || signal?.aborted) {
          throw new InputError('仅当前 DSH 所有者可管理视觉接口。')
        }
        if (action === 'save') {
          if (!writable()) throw new InputError('当前配置只读。')
          save(input)
        } else if (action !== 'get') throw new InputError('不支持此操作。')
        return { ok: true, value: { ...publicState(current), invalid, writable: writable() } }
      } catch (e) {
        return { ok: false, error: e instanceof InputError ? e.message : '读写失败，请检查配置目录权限。' }
      }
    },
  }
}
