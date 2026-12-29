import http from 'node:http'
import https from 'node:https'

const imageLimit = 16 * 1024 * 1024
const responseLimit = 1024 * 1024
const supported = type => /^image\/(png|jpeg|webp|gif)$/.test(type)
const invalidImage = '图片格式不支持或总大小超过 16 MiB。'

// A single direct POST. No global fetch interceptors, proxy agent, retries or redirects.
function post({ endpoint, apiKey }, body, signal) {
  const url = new URL(endpoint)
  const transport = url.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    const request = transport.request(url, {
      method: 'POST', signal, agent: false,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}),
      },
    }, response => {
      response.on('error', reject)
      if (response.statusCode !== 200) {
        response.destroy()
        reject(new Error('HTTP ' + response.statusCode))
        return
      }
      const chunks = []
      let size = 0
      response.on('data', chunk => {
        size += chunk.length
        if (size > responseLimit) {
          reject(new Error('oversize'))
          response.destroy()
        } else chunks.push(chunk)
      })
      response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    })
    request.on('error', reject)
    request.end(body)
  })
}

function selectImages(refs, ids) {
  if (ids === undefined) return refs
  if (!Array.isArray(ids) || ids.length > 4) return []
  return ids.map(id => {
    if (typeof id !== 'string' || !/^sha256:[a-f0-9]{8,64}$/.test(id)) return
    const matches = refs.filter(ref => ref.attachmentId.startsWith(id))
    if (matches.length === 1) return matches[0]
  })
}

export async function describe(ctx, config, refs, args, exec) {
  if (!config.enabled || config.signal.aborted) throw new Error('请先在视觉路由设置中配置并启用接口。')
  if (!args || Object.keys(args).some(k => !['question', 'attachmentIds', 'json'].includes(k)) ||
      typeof args.question !== 'string' || !args.question.trim() || args.question.length > 4000 ||
      (args.json !== undefined && typeof args.json !== 'boolean')) throw new Error('请提供有效的识图问题。')
  const images = selectImages(refs, args.attachmentIds)
  if (!images.length || images.length > 4 || images.some(ref => !ref) || new Set(images).size !== images.length) {
    throw new Error('请选择本轮用户上传的 1 至 4 张不同图片。')
  }
  const pending = AbortSignal.any([config.signal, exec.signal])
  pending.throwIfAborted()
  const approval = await ctx.approval.request({
    agent: exec.agent, callId: exec.callId, toolName: 'vision_describe', signal: pending,
    reason: '将本轮 ' + images.length + ' 张图片和工具问题发送至 ' +
      new URL(config.endpoint).origin + '，使用模型 ' + config.model + '。仅允许本次发送？',
  })
  if (approval !== 'allowed-once') throw new Error('未获本次发送许可，不要重试。')
  const signal = AbortSignal.any([pending, AbortSignal.timeout(60000)])
  signal.throwIfAborted()
  // Let the attachment service report missing metadata, as before.
  if (images.some(ref => ref.mediaType != null && !supported(ref.mediaType))) throw new Error(invalidImage)
  const content = [{ type: 'text', text: args.question }]
  let bytes = 0
  for (const ref of images) {
    signal.throwIfAborted()
    const { data } = await ctx.attachments.readImage(ref, signal)
    bytes += data.length
    if (!supported(ref.mediaType) || !data.length || bytes > imageLimit) throw new Error(invalidImage)
    // Encode only the returned view, even when it shares a larger backing buffer.
    const buffer = data instanceof Uint8Array
      ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : Buffer.from(data)
    const url = 'data:' + ref.mediaType + ';base64,' + buffer.toString('base64')
    content.push({ type: 'image_url', image_url: { url } })
  }
  signal.throwIfAborted()
  const body = JSON.stringify({
    model: config.model, messages: [{ role: 'user', content }], stream: false,
    ...(args.json ? { response_format: { type: 'json_object' } } : {}),
  })
  try {
    const result = JSON.parse(await post(config, body, signal))
    const text = result.choices?.[0]?.message?.content
    if (typeof text !== 'string' || !text.trim()) throw new Error()
    if (args.json) {
      const parsed = JSON.parse(text)
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error()
    }
    return text
  } catch (e) {
    const status = /^HTTP \d{3}$/.test(e.message) ? '（' + e.message + '）' : ''
    throw new Error(signal.aborted ? '识图已取消或超时。' : '视觉接口请求失败或响应无效' + status + '，请勿自动重试。')
  }
}
