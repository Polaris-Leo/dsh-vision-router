import { randomUUID } from 'node:crypto'
import http from 'node:http'
import https from 'node:https'

const imageLimit = 16 * 1024 * 1024
const responseLimit = 1024 * 1024
const supported = (type) => /^image\/(png|jpeg|webp|gif)$/.test(type)
const invalidImage = '图片格式不支持或总大小超过 16 MiB。'

// A single direct POST. No global fetch interceptors, proxy agent, retries or redirects.
function post({ endpoint, apiKey, headers }, body, signal) {
  const url = new URL(endpoint)
  const transport = url.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    const request = transport.request(
      url,
      {
        method: 'POST',
        signal,
        agent: false,
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}),
        },
      },
      (response) => {
        response.on('error', reject)
        if (response.statusCode !== 200) {
          response.destroy()
          reject(new Error('HTTP ' + response.statusCode))
          return
        }
        const chunks = []
        let size = 0
        response.on('data', (chunk) => {
          size += chunk.length
          if (size > responseLimit) {
            reject(new Error('oversize'))
            response.destroy()
          } else chunks.push(chunk)
        })
        response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
      },
    )
    request.on('error', reject)
    request.end(body)
  })
}

function wire(config, text, images, json) {
  const { protocol } = config
  const model = config.wireModel ?? config.model
  const prompt =
    json && protocol && protocol !== 'openai-completions' ? text + '\nReturn only a valid JSON object.' : text
  if (protocol === 'anthropic-messages') {
    const content = [
      { type: 'text', text: prompt },
      ...images.map(({ mime, data }) => ({
        type: 'image',
        source: { type: 'base64', media_type: mime, data },
      })),
    ]
    return {
      model,
      messages: [{ role: 'user', content }],
      max_tokens: images.length ? 4096 : 256,
      stream: false,
    }
  }
  if (protocol === 'openai-responses') {
    const content = [
      { type: 'input_text', text: prompt },
      ...images.map((i) => ({ type: 'input_image', image_url: dataUrl(i) })),
    ]
    return { model, input: [{ role: 'user', content }], store: false, stream: false }
  }
  if (protocol === 'google-generative-ai') {
    return {
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            ...images.map(({ mime, data }) => ({ inlineData: { mimeType: mime, data } })),
          ],
        },
      ],
    }
  }
  const content = images.length
    ? [{ type: 'text', text }, ...images.map((i) => ({ type: 'image_url', image_url: { url: dataUrl(i) } }))]
    : text
  return {
    model,
    messages: [{ role: 'user', content }],
    stream: false,
    ...(json ? { response_format: { type: 'json_object' } } : {}),
  }
}
function dataUrl({ mime, data }) {
  return 'data:' + mime + ';base64,' + data
}

async function request(config, text, images, json, signal) {
  signal.throwIfAborted()
  const auth = await config.authorize?.()
  if (auth?.revoked) signal = AbortSignal.any([auth.revoked, signal])
  signal.throwIfAborted()
  const headers = { ...auth?.headers }
  if (config.protocol === 'anthropic-messages') headers['anthropic-version'] = '2023-06-01'
  for (const key of Object.keys(headers)) {
    if (
      /^(host|connection|transfer-encoding|content-length|content-type|proxy-authorization|upgrade|expect|accept-encoding)$/i.test(
        key,
      )
    )
      delete headers[key]
  }
  const result = JSON.parse(
    await post({ ...config, headers }, JSON.stringify(wire(config, text, images, json)), signal),
  )
  let value
  switch (config.protocol) {
    case 'anthropic-messages':
      value = result.content
        ?.filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      break
    case 'openai-responses':
      value = result.output
        ?.flatMap((o) => o.content ?? [])
        .filter((c) => c.type === 'output_text')
        .map((c) => c.text)
        .join('')
      break
    case 'google-generative-ai':
      value = result.candidates?.[0]?.content?.parts
        ?.filter((c) => !c.thought)
        .map((c) => c.text)
        .join('')
      break
    default:
      value = result.choices?.[0]?.message?.content
  }
  if (typeof value !== 'string' || !value.trim()) throw new Error()
  return value
}

export function isLoopback(endpoint) {
  return ['127.0.0.1', '[::1]'].includes(new URL(endpoint).hostname)
}

export const testPrompt = 'Reply with OK.'

// Called only after the owner consumes the one-time confirmation in settings.
export async function testConnection(config, cancellation) {
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(Math.min(15000, config.timeoutMs))])
  const start = Date.now()
  try {
    await request(config, testPrompt, [], false, signal)
    return { ok: true, value: { elapsedMs: Date.now() - start } }
  } catch (err) {
    const code = /^HTTP \d{3}$/.test(err.message) ? '（' + err.message + '）' : ''
    return {
      ok: false,
      error: signal.aborted
        ? '测试已取消或超时。'
        : '连接测试失败' + code + '，请检查接口路径、模型、密钥及文本响应格式。',
    }
  }
}

function selectImages(refs, ids) {
  if (ids === undefined) return refs
  if (!Array.isArray(ids) || ids.length > 4) return []
  return ids.map((id) => {
    if (typeof id !== 'string' || !/^sha256:[a-f0-9]{8,64}$/.test(id)) return
    const matches = refs.filter((ref) => ref.attachmentId.startsWith(id))
    if (matches.length === 1) return matches[0]
  })
}

// DSH's full-access preset rejects approval.request without prompting.
// Choose exactly one consent channel before asking. Never retry a refusal.
async function consent(ctx, request, captureOnly = false) {
  const { agent, signal, reason } = request
  const fullAccess = () =>
    agent?.session &&
    ctx.approval.effectivePolicy?.(agent.session) === 'never' &&
    ctx.get?.('permissionPresets')?.current(agent.session) === 'danger-full-access'
  if (!fullAccess()) return (await ctx.approval.request(request)) === 'allowed-once'
  const id = randomUUID()
  const approve = '仅允许本次'
  const reject = '拒绝'
  try {
    const result = await ctx.get('userQuestions')?.ask({
      agent,
      signal,
      questions: [
        {
          id,
          question: captureOnly ? '允许本次选区截图？' : '允许本次识图发送？',
          detail: reason,
          options: [{ label: reject }, { label: approve }],
          intent: { kind: 'approval', approve, reject, subject: { name: 'Vision Router' } },
        },
      ],
    })
    const answers = result?.answers
    const answer = answers?.[0]
    return (
      fullAccess() &&
      Array.isArray(answers) &&
      answers.length === 1 &&
      answer?.id === id &&
      answer.custom === undefined &&
      Array.isArray(answer.selected) &&
      answer.selected.length === 1 &&
      answer.selected[0] === approve
    )
  } catch {
    signal.throwIfAborted()
    return false
  }
}

export async function describe(ctx, config, refs, args, exec, capture) {
  if (config.resolve && config.enabled) config = await config.resolve()
  if (!config.enabled || config.signal.aborted) throw new Error('请先在视觉路由设置中配置并启用接口。')
  if (config.tool === false) throw new Error('请先在 Vision Router 设置中启用识图。')
  if (config.localOnlyVision && !isLoopback(config.endpoint)) {
    throw new Error('仅本地视觉已生效，请配置本机回环 IP 的视觉接口。')
  }
  if (
    !args ||
    Object.keys(args).some((k) => !['question', 'attachmentIds', 'json'].includes(k)) ||
    typeof args.question !== 'string' ||
    !args.question.trim() ||
    args.question.length > 4000 ||
    (args.json !== undefined && typeof args.json !== 'boolean')
  )
    throw new Error('请提供有效的识图问题。')
  if (capture && (!config.desktopScreenshot || args.attachmentIds))
    throw new Error('桌面截图未开启或参数错误。')
  let images = capture ? [] : selectImages(refs, args.attachmentIds)
  if (
    (!capture && !images.length) ||
    images.length > 4 ||
    images.some((ref) => !ref) ||
    new Set(images).size !== images.length
  ) {
    throw new Error('请选择本轮用户上传的 1 至 4 张不同图片。')
  }
  const pending = AbortSignal.any([config.signal, exec.signal])
  pending.throwIfAborted()
  const toolName = capture ? 'vision_screenshot' : 'vision_describe'
  if (capture) {
    const grant = await consent(
      ctx,
      {
        agent: exec.agent,
        callId: exec.callId,
        toolName,
        signal: pending,
        reason: '允许打开系统选区截图？请拖动选择区域，按 Esc 取消。发送选区前会再次询问。',
      },
      true,
    )
    if (!grant) throw new Error('未获截图许可，不要重试。')
    pending.throwIfAborted()
    images = [{ mediaType: 'image/png', data: await capture(pending) }]
    pending.throwIfAborted()
  }
  const approval = await consent(ctx, {
    agent: exec.agent,
    callId: exec.callId,
    toolName,
    signal: pending,
    reason:
      (capture ? '将刚才选取的桌面截图' : '将本轮 ' + images.length + ' 张图片') +
      '和工具问题' +
      (config.guidance ? '及自定义引导' : '') +
      '发送至 ' +
      new URL(config.endpoint).origin +
      '，使用模型 ' +
      config.model +
      (config.wireModel && config.wireModel !== config.model ? ' → ' + config.wireModel : '') +
      '。仅允许本次发送？',
  })
  if (!approval) throw new Error('未获本次发送许可，不要重试。')
  const signal = AbortSignal.any([pending, AbortSignal.timeout(config.timeoutMs ?? 60000)])
  signal.throwIfAborted()
  // Let the attachment service report missing metadata, as before.
  if (images.some((ref) => ref.mediaType != null && !supported(ref.mediaType))) throw new Error(invalidImage)
  const content = []
  const question = [
    config.mode === 'deep' && '先概述整张图的结构和关键内容，再围绕问题逐项查证，区分观察与推断。',
    config.depth === 'quick' && '优先整体判断，简洁回答。',
    config.depth === 'careful' && '仔细检查局部细节并交叉验证，列出依据和不确定之处。',
    config.guidance,
    args.question,
  ]
    .filter(Boolean)
    .join('\n')
  let bytes = 0
  for (const ref of images) {
    signal.throwIfAborted()
    const { data } = capture ? ref : await ctx.attachments.readImage(ref, signal)
    bytes += data.length
    if (!supported(ref.mediaType) || !data.length || bytes > imageLimit) throw new Error(invalidImage)
    // Encode only the returned view, even when it shares a larger backing buffer.
    const buffer =
      data instanceof Uint8Array
        ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
        : Buffer.from(data)
    content.push({ mime: ref.mediaType, data: buffer.toString('base64') })
  }
  signal.throwIfAborted()
  try {
    const text = await request(config, question, content, args.json, signal)
    if (args.json) {
      const parsed = JSON.parse(text)
      if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error()
    }
    return text
  } catch (e) {
    const status = /^HTTP \d{3}$/.test(e.message) ? '（' + e.message + '）' : ''
    throw new Error(
      signal.aborted ? '识图已取消或超时。' : '视觉接口请求失败或响应无效' + status + '，请勿自动重试。',
    )
  }
}
