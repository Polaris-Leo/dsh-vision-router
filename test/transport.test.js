import '../scripts/isolated-env.mjs'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { describe } from '../src/vision.js'

test('exact POST and no retry, fallback or redirect', async t => {
  let mode = 'success'
  const requests = []
  const server = createServer(async (req, res) => {
    const body = JSON.parse(Buffer.concat(await Array.fromAsync(req)))
    requests.push({ path: req.url, method: req.method, auth: req.headers.authorization, body })
    if (mode === 'redirect') return res.writeHead(307, { Location: '/other' }).end()
    if (mode === 'failure') return res.writeHead(500).end('private response body')
    if (mode === 'large') return res.end('x'.repeat(1024 * 1024 + 1))
    if (mode === 'invalid') return res.end('{}')
    res.end(JSON.stringify({ choices: [{ message: { content: '{"result":"ok"}' } }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const endpoint = ['http:', '', '127.0.0.1:' + server.address().port, 'exact'].join('/')
  const signal = new AbortController().signal
  const config = { endpoint, apiKey: 'fake', model: 'fixture', signal, enabled: true }
  const refs = ['a','b'].map(c => ({ mediaType: 'image/webp', attachmentId: 'sha256:' + c.repeat(64) }))
  const ctx = {
    approval: { request: async () => 'allowed-once' },
    attachments: { readImage: async ref => ({ data: ref === refs[0] ? Buffer.from('x1y').subarray(1, 2) : Uint8Array.of(0, 50, 0).subarray(1, 2) }) },
  }
  const send = () => describe(ctx, config, refs, { question: 'compare', json: true }, { signal })
  assert.equal(await send(), '{"result":"ok"}')
  assert.deepEqual(requests, [{
    path: '/exact', method: 'POST', auth: 'Bearer fake',
    body: { model: 'fixture', stream: false, response_format: { type: 'json_object' }, messages: [
      { role: 'user', content: [
        { type: 'text', text: 'compare' },
        { type: 'image_url', image_url: { url: 'data:image/webp;base64,MQ==' } },
        { type: 'image_url', image_url: { url: 'data:image/webp;base64,Mg==' } },
      ] },
    ] },
  }])
  for (mode of ['redirect', 'failure', 'large', 'invalid']) {
    const before = requests.length
    await assert.rejects(send(), e => /请求失败/.test(e.message) && !/private|fake/.test(e.message))
    assert.equal(requests.length, before + 1)
    assert.equal(requests.at(-1).path, '/exact')
  }
})

test('rejects unsupported batches after approval without reading any image', async () => {
  const signal = new AbortController().signal
  const config = { enabled: true, signal, endpoint: 'https://example.invalid/', model: 'fixture' }
  const refs = [{ mediaType: 'image/png' }, { mediaType: 'image/svg+xml' }]
  const events = []
  const ctx = {
    approval: { request: async () => { events.push('approval'); return 'allowed-once' } },
    attachments: { readImage: async () => { events.push('read'); return { data: Buffer.of(1) } } },
  }
  await assert.rejects(describe(ctx, config, refs, { question: 'test' }, { signal }), /图片格式/)
  assert.deepEqual(events, ['approval'])
})
