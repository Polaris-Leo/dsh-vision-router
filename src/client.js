window.__ModuleLoader__.load({
  id: '@nakiripolaris/dsh-vision-router',
  factory(require) {
    const { createElement: h, useState, useEffect } = require('react')
    const { Input, Button } = require('@deepseek-ai/dsh-client-ui-primitives')

    function Panel({ connection }) {
      const [saved, setSaved] = useState(null)
      const [draft, edit] = useState({})
      const [busy, setBusy] = useState(false)
      const [error, fail] = useState('')
      const [notice, notify] = useState('')
      const change = patch => {
        edit(old => ({ ...old, ...patch }))
        notify('')
        fail('')
      }
      const moved = saved && saved.endpoint !== draft.endpoint
      const keepKey = Boolean(saved?.hasKey && !moved && !draft.clear && !draft.apiKey)
      async function run(action) {
        setBusy(true)
        fail('')
        notify('')
        try {
          const input = action === 'get' ? {} : {
            revision: saved.revision, endpoint: draft.endpoint, model: draft.model,
            enabled: draft.enabled, apiKey: draft.apiKey, keepKey,
          }
          const result = await connection.rpc.call('/polaris-vision-router', action, input)
          if (!result.ok) return fail(result.error)
          setSaved(result.value)
          edit({ ...result.value, apiKey: '', clear: false })
          if (action === 'save') notify('已保存，未发起模型请求。')
        } catch {
          fail('无法连接 DSH，请重新加载。')
        } finally { setBusy(false) }
      }
      useEffect(() => { void run('get') }, [connection])
      const disabled = busy || !saved?.writable
      const note = text => h('div', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12 } }, text)
      const field = (label, key, hint) => h('label', { style: { display: 'grid', gap: 6 } },
        label, h(Input, {
          type: key === 'apiKey' ? 'password' : 'text', disabled, autoComplete: 'off',
          spellCheck: false, value: draft[key], placeholder: key === 'apiKey' && keepKey ? '已保存，留空保持不变' : '',
          onChange: e => change({ [key]: e.target.value }),
        }), note(hint))
      const check = (key, label) => h('label', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
        h('input', { type: 'checkbox', disabled, checked: draft[key], onChange: e => change({ [key]: e.target.checked }) }), label)
      return h('section', { style: { maxWidth: 640, display: 'grid', gap: 16, fontSize: 14, lineHeight: 1.55 } },
        h('strong', { style: { fontSize: 18 } }, '视觉路由', saved && (saved.enabled ? ' · 已启用' : ' · 已关闭')),
        note('对话中上传图片并提问。每次调用前，DSH 会请求许可，将所选图片和工具问题发送至下方接口。'),
        saved?.invalid && h('div', { role: 'alert' }, '未能读取原配置，已停用。保存将替换原文件。'),
        saved && !saved.writable && note('当前设置只读。'),
        saved && field('完整接口地址', 'endpoint', '填写 OpenAI 兼容的完整地址，包含 /v1/chat/completions 等实际路径。远程仅支持 HTTPS，本机可使用回环 IP。'),
        saved && field('模型 ID', 'model', '请按接口要求填写，插件不会拉取模型列表。'),
        saved && field('API 密钥（可选）', 'apiKey', '仅填写密钥，无需 Bearer 前缀。密钥以明文保存在本机 DSH 配置目录。'),
        saved?.hasKey && moved && note('地址已变更，保存后将清除旧密钥。'),
        saved?.hasKey && !moved && !draft.apiKey && check('clear', '清除已保存的密钥'),
        saved && check('enabled', '启用视觉识别'),
        h('div', { style: { display: 'flex', gap: 10 } },
          saved && h(Button, { disabled, onClick: () => run('save') }, '保存设置'),
          h(Button, { disabled: busy, onClick: () => run('get') }, '重新加载')),
        error && h('div', { role: 'alert' }, error),
        notice && h('div', { role: 'status' }, notice))
    }

    return {
      inject: ['slots', 'connection'],
      apply(ctx) {
        function register(name, options) {
          ctx.effect(() => ctx.slots.inject(name, () => ctx.slots.register({
            name, ...options, inject: () => ({ connection: ctx.connection }),
          }, Panel)))
        }
        register('plugins.tab', { id: 'polaris-vision-router', label: () => '视觉路由', order: 62 })
        register('plugins.bundle.config', { key: '@nakiripolaris/dsh-vision-router' })
      },
    }
  },
  meta: () => ({}),
})
