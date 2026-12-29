// Vision Router 3.8.2 settings surface, reduced to the manual connection.
window.__ModuleLoader__.load({
  id: '@nakiripolaris/dsh-vision-router',
  factory(require) {
    const { createElement: h, Fragment: ReactFragment, useState, useEffect, useRef } = require('react')
    const id = 'vision-router'
    function stableIdHash(value) {
      var text = String(value || '');
      var hash = 2166136261;
      for (var i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619) >>> 0;
      }
      return hash >>> 0;
    }

    function settingsSectionOrder(slots, id) {
      // Keep third-party settings in a dedicated high-order band, after DSH's
      // built-in General / Models / Plugins / Agent Presets rows. The full
      // stable 32-bit plugin-id hash makes an accidental same-order tie between
      // independent plugins extremely unlikely. If an already-registered plugin
      // still occupies that exact value, walk forward deterministically until a
      // free order is found. DSH currently sorts settings rows by numeric order
      // only, so this is the strongest conflict avoidance available to a plugin.
      var order = 1000000 + stableIdHash(id);
      try {
        if (!slots || typeof slots.entries !== 'function') return order;
        var used = new Set();
        var entries = slots.entries('settings.section');
        if (entries && typeof entries[Symbol.iterator] === 'function') {
          Array.from(entries).forEach(function(entry) {
            var options = entry && entry.options;
            if (!options || options.id === id || !Number.isFinite(options.order)) return;
            used.add(options.order);
          });
        }
        while (used.has(order)) order += 1;
      } catch (_) {}
      return order;
    }

    const {
      Button, Input, Checkbox, Switch, Menu, Modal, Tag, IconEyeOutlineRegular, IconPlusOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives')

    const tx = (cn, en) => document.documentElement.lang.toLowerCase().startsWith('zh') ? cn : en
    const div = (className, ...children) => h('div', { className }, ...children)
    const hint = text => h('p', { className: 'vr-hint' }, text)
    const button = (label, onClick, disabled, variant = 'outline') =>
      h(Button, { size: 'sm', variant, disabled, onClick }, label)

    function card(key, label, action, ...content) {
      return h('li', { 'data-vr-settings-card': key, className: 'vr-card' },
        div('vr-row', h('strong', null, label), action), ...content)
    }

    function Settings({ connection }) {
      const [saved, setSaved] = useState(null)
      const [draft, edit] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, fail] = useState('')
      const [menu, setMenu] = useState(false)
      const [removing, setRemoving] = useState(false)
      const [details, setDetails] = useState(false)
      const addButton = useRef(null)
      const adding = !saved?.endpoint && !saved?.model
      const disabled = busy || !saved?.writable

      async function run(input) {
        setBusy(true)
        fail('')
        try {
          const result = await connection.rpc.call('/polaris-vision-router', input ? 'save' : 'get', input || {})
          if (!result.ok) return fail(result.error)
          setSaved(result.value)
          setRemoving(false)
          edit(null)
        } catch {
          fail(tx('无法连接 DSH，请重新加载。', 'Could not reach DSH. Reload settings.'))
        } finally { setBusy(false) }
      }
      useEffect(() => { void run() }, [connection])

      function openEditor() {
        fail('')
        edit({ ...saved, enabled: adding || saved.enabled, apiKey: '', clear: false })
      }
      function closeEditor() {
        if (!busy) { edit(null); fail('') }
      }
      function save(value) {
        const { endpoint, model, enabled, apiKey = '', clear } = value
        const keepKey = saved.hasKey && !clear && !apiKey && saved.endpoint === endpoint
        return run({ revision: saved.revision, enabled, endpoint, model, apiKey, keepKey })
      }
      const alert = error && h('p', { className: 'vr-failed', role: 'alert' }, error)
      const reload = button(tx('重新加载', 'Reload'), () => run(), busy)
      if (!saved) return div('vr-settings-ia-root', error ? div('vr-ia-toggle-row', alert, reload) :
        hint(tx('正在加载 Vision Router 设置…', 'Loading Vision Router settings…')))

      function editor() {
        if (!draft) return null
        const moved = saved.endpoint !== draft.endpoint
        const field = (key, label, help) => h('label', { className: 'vr-field' },
          div('vr-ia-field-head', h('span', { className: 'vr-label' }, label)),
          h(Input, {
            'data-modal-autofocus': key === 'endpoint' || undefined, 'aria-label': label, type: key === 'apiKey' ? 'password' : 'text',
            autoComplete: 'off', spellCheck: false, value: draft[key], disabled,
            placeholder: key === 'apiKey' && saved.hasKey && !moved && !draft.clear
              ? tx('已保存，留空保持不变', 'Saved, leave blank to keep') : '',
            onChange: e => edit({ ...draft, [key]: e.target.value }),
          }), help && hint(help))
        return h(Modal, {
          open: true, onClose: closeEditor, closeLabel: tx('关闭', 'Close'),
          title: adding ? tx('添加视觉模型', 'Add vision model') : tx('编辑视觉模型', 'Edit vision model'),
          footer: h(ReactFragment, null, button(tx('取消', 'Cancel'), closeEditor, busy),
            button(busy ? tx('保存中…', 'Saving…') : adding ? tx('添加并保存', 'Add and save') : tx('保存连接', 'Save connection'),
              () => save(draft), disabled || !draft.endpoint.trim() || !draft.model.trim(), 'primary')),
        }, h('div', { 'data-vr-local-model-editor': '1', className: 'vr-editor' },
          field('endpoint', tx('完整接口地址', 'Endpoint URL'),
            tx('填写包含 /v1/chat/completions 等路径的完整地址。远程接口须使用 HTTPS。',
              'Enter the full Chat Completions URL including its path. Remote endpoints require HTTPS.')),
          field('model', tx('模型 ID', 'Model ID')),
          field('apiKey', tx('API 密钥（可选）', 'API key (optional)'),
            tx('密钥以明文保存在本机 DSH 配置目录。', 'Stored as plain text in the local DSH profile.')),
          saved.hasKey && moved && hint(tx('更换地址后不沿用原密钥。', 'The old key will not be sent to a different address.')),
          saved.hasKey && !moved && !draft.apiKey && h(Checkbox, {
            label: tx('清除已保存的密钥', 'Clear saved API key'), checked: draft.clear, disabled,
            onChange: clear => edit({ ...draft, clear }),
          }), alert))
      }

      const add = h(Menu, {
        open: menu, portal: true, align: 'end', autoFocus: true,
        anchor: h(Button, {
          ref: addButton, variant: 'outline', size: 'sm', disabled,
          'data-vr-home-add-model': '1', 'aria-expanded': menu, 'aria-haspopup': 'menu',
          icon: h(IconPlusOutlineRegular, { size: 14 }), onClick: () => setMenu(!menu),
        }, tx('添加视觉模型', 'Add vision model')),
        items: [{ id: 'manual', label: tx('手动接入', 'Manual setup') }],
        onClose: () => setMenu(false),
        onSelect: () => { setMenu(false); addButton.current?.focus(); openEditor() },
      })
      const remove = h(Modal, {
        open: removing, title: tx('移除模型并清除接口地址和密钥？', 'Remove this model, endpoint and API key?'),
        tone: 'warning', closeLabel: tx('关闭', 'Close'),
        onClose: () => { if (!busy) { setRemoving(false); fail('') } },
        footer: h(ReactFragment, null,
          h(Button, { disabled: busy, 'data-modal-autofocus': true,
            onClick: () => { setRemoving(false); fail('') } }, tx('取消', 'Cancel')),
          button(tx('确认移除', 'Confirm removal'), () => save({ enabled: false, endpoint: '', model: '', clear: true }),
            disabled, 'primary')),
      }, alert)
      const models = adding
        ? h('div', { className: 'vr-ia-status', 'data-vr-model-status': '1' },
          h('strong', null, tx('暂无可用识图模型', 'No vision model configured')))
        : h('div', { 'data-vr-home-model-list': '1', 'data-vr-model-table': '1' },
          h('div', { className: 'vr-ia-table-head', 'aria-hidden': true },
            h('span', null, tx('模型', 'Model')), h('span', null, tx('来源', 'Source')),
            h('span', null, tx('状态', 'Status')), h('span', null, tx('操作', 'Actions'))),
          h('div', { className: 'vr-ia-model-summary', 'data-vr-model-source': 'dsh' },
            div('vr-ia-grow', h('strong', { title: saved.model }, saved.model)),
            h('span', { className: 'vr-ia-model-origin', title: saved.endpoint }, tx('手动接入', 'Manual')),
            h(Tag, { tone: saved.enabled ? 'success' : 'neutral' },
              saved.enabled ? tx('已启用', 'Enabled') : tx('已关闭', 'Disabled')),
            div('vr-actions',
              button(tx('移除', 'Remove'), () => { fail(''); setRemoving(true) }, disabled, 'ghost'),
              button(tx('编辑', 'Edit'), openEditor, disabled))))
      const mode = tx('按需识图', 'On-demand vision')
      const enable = tx('启用视觉识别', 'Enable vision')
      const destination = saved.endpoint && new URL(saved.endpoint)
      const local = !destination || ['127.0.0.1', '[::1]', 'localhost'].includes(destination.hostname)
      const privacy = h('section', { 'data-vr-home-privacy': '1', className: 'vr-ia-privacy' },
        h('h3', { className: 'vr-ia-privacy-heading' }, tx('隐私与数据流向', 'Privacy & data flow')),
        div('vr-ia-privacy-grid',
          h('div', { className: 'vr-ia-egress-flow', 'data-vr-egress-notice': 'visible' },
            div('vr-ia-flow-row',
              h('span', { className: 'vr-ia-flow-node vr-ia-flow-image' }, tx('图片与提示词', 'Images & prompts')),
              h('span', { className: 'vr-ia-flow-arrow', 'aria-hidden': true }, '→'),
              h('span', {
                className: 'vr-ia-flow-node ' + (local ? 'vr-ia-flow-local' : 'vr-ia-flow-cloud'),
                title: destination?.host,
              }, !destination ? tx('未配置', 'Not configured') : local ? tx('本机视觉模型', 'Local vision') : tx('远程视觉模型', 'Remote vision'))),
            hint(tx('每次审批通过后，仅发往手动配置的接口。', 'Only sent to the configured endpoint after each approval.')),
            div('vr-ia-flow-details',
              h(Button, { size: 'sm', 'aria-expanded': details, onClick: () => setDetails(!details) },
                tx('了解数据流向', 'Data flow details')),
              details && hint(tx('识图结果会返回当前聊天模型。DSH 主模型的原生图片输入不受此开关控制。',
                'Results go to the chat model. This switch does not control native image input in DSH.')))),
          div('vr-ia-toggle-row', div('vr-ia-grow', div('vr-ia-field-head', h('span', { className: 'vr-label' }, enable))),
            h(Switch, { label: enable, checked: saved.enabled,
              disabled: disabled || adding, onChange: enabled => save({ ...saved, enabled }) }))))
      return h('div', { className: 'vr-settings-ia-root', 'data-vr-settings-ia': '1' },
        div('vr-ia-page-head', h('div', null, h('h2', { className: 'vr-ia-page-title' },
          h(IconEyeOutlineRegular, { size: 20 }),
          'Vision Router'))),
        !draft && !removing && error && div('vr-ia-toggle-row', alert, reload),
        saved.invalid && hint(tx('原配置读取失败，已停用。保存将替换原文件。', 'Invalid settings. Saving replaces the original file.')),
        !saved.writable && hint(tx('当前设置提供方只读。', 'The current settings provider is read-only.')),
        h('ul', { className: 'vr-ia-card-list' },
          card('strategy', tx('识图方式', 'Vision mode'), null,
            h('div', { 'data-vr-vision-mode-choice': 'on-demand', className: 'vr-actions' },
              h(Tag, { tone: 'info' }, mode),
              hint(tx('按需调用，减少额外请求。', 'Inspect only when needed.')))),
          card('general', tx('识图模型', 'Vision models'), adding && add,
            models, editor(), remove, privacy)))
    }

    return {
      inject: ['slots', 'connection'],
      apply(ctx) {
        ctx.effect(() => ctx.slots.inject('settings.section', function* () {
          yield ctx.slots.register({
            name: 'settings.section', id, order: settingsSectionOrder(ctx.slots, id),
            label: () => 'Vision Router', inject: () => ({ connection: ctx.connection }),
          }, Settings)
        }))
        ctx.effect(() => ctx.slots.inject('settings.section.icon', function* () {
          yield ctx.slots.register({ name: 'settings.section.icon', id }, IconEyeOutlineRegular)
        }))
      },
    }
  },
  meta: () => ({ stylesheets: { 'src/client/settings.css': { text: settingsStyles } } }),
})

function settingsStyles() {
  return String.raw`
.vr-settings-ia-root{container-type:inline-size;color:var(--dsw-alias-label-primary);min-width:0;overflow-wrap:anywhere}
.vr-ia-card-list,.vr-card,.vr-editor,.vr-field,.vr-ia-privacy{display:flex;flex-direction:column;gap:12px;min-width:0}
.vr-ia-card-list{list-style:none;padding:0;margin:16px 0}
.vr-card{padding:16px;border:var(--dsh-hairline-width) solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-settings-card-fill)}
.vr-row,.vr-actions,.vr-ia-page-title,.vr-ia-flow-row,.vr-ia-toggle-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.vr-row,.vr-ia-toggle-row{justify-content:space-between}
.vr-ia-page-title,.vr-ia-privacy-heading,.vr-hint,.vr-failed{margin:0}
.vr-ia-page-title{font-size:18px;font-weight:500}
.vr-ia-privacy-heading{font-size:inherit}
.vr-ia-privacy{padding-top:14px;border-top:var(--dsh-hairline-width) solid var(--dsw-alias-border-l2)}
.vr-ia-privacy-grid,.vr-ia-egress-flow{display:grid;gap:10px}
.vr-hint,.vr-ia-table-head,.vr-ia-model-origin,.vr-ia-status{color:var(--dsw-alias-label-secondary)}
.vr-hint,.vr-ia-table-head{font-size:12px;line-height:1.5}
.vr-failed,.vr-ia-flow-cloud{color:var(--dsw-alias-state-error-primary)}
.vr-ia-flow-local{color:var(--dsw-alias-state-success-primary)}
.vr-ia-table-head,.vr-ia-model-summary{display:grid;grid-template-columns:minmax(0,1fr) 70px 70px 128px;align-items:center;gap:8px}
.vr-ia-table-head{margin-bottom:8px}
.vr-ia-table-head>:last-child{text-align:end}
.vr-ia-model-summary .vr-actions{justify-content:flex-end}
.vr-ia-model-summary{justify-items:start}
.vr-ia-model-summary .vr-actions{justify-self:end}
.vr-field{gap:6px}
.vr-editor{overflow-wrap:anywhere}
@container (max-width:480px){
  .vr-ia-table-head{display:none}
  .vr-ia-model-summary{display:flex;flex-wrap:wrap}
  .vr-ia-model-summary .vr-ia-grow{width:100%}
}
`
}
