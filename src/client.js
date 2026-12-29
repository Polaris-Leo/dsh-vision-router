// Vision Router 3.8.2 settings surface, reduced to the manual connection.
window.__ModuleLoader__.load({
  id: '@nakiripolaris/dsh-vision-router',
  factory(require) {
    const { createElement: h, useState, useEffect, useRef } = require('react')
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

    function VisionRouterSettingsIcon({ size }) {
      return h('svg', { viewBox: '0 0 64 64', width: size, height: size, 'aria-hidden': true },
        h('defs', null, h('linearGradient', { id: 'vr-brand', x1: 0, y1: 0, x2: 1, y2: 1 },
          h('stop', { offset: 0, stopColor: '#6E58F7' }), h('stop', { offset: 1, stopColor: '#179ED6' }))),
        h('rect', { width: 64, height: 64, rx: 15, fill: 'url(#vr-brand)' }),
        h('path', { d: 'M10 32C17 22 24 17 32 17S47 22 54 32C47 42 40 47 32 47S17 42 10 32Z',
          fill: 'none', stroke: '#FFFFFF', strokeWidth: 4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('circle', { cx: 32, cy: 32, r: 10, fill: '#FFFFFF' }),
        h('circle', { cx: 32, cy: 32, r: 5.5, fill: '#283C89' }),
        h('circle', { cx: 35, cy: 29, r: 2.2, fill: '#A8F2FF' }))
    }

    const tx = (cn, en) => document.documentElement.lang.toLowerCase().startsWith('zh') ? cn : en
    const div = (className, ...children) => h('div', { className }, ...children)
    const hint = text => h('p', { className: 'vr-hint' }, text)
    const button = (label, onClick, disabled, className = 'vr-btn') =>
      h('button', { type: 'button', className, disabled, onClick }, label)
    const icon = (d, size = 16, className) => h('svg', {
      className, width: size, height: size, viewBox: '0 0 ' + size + ' ' + size,
      fill: 'none', stroke: 'currentColor', strokeWidth: size === 24 ? 1.7 : 1.5,
      strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
    }, h('path', { d }))

    function card(key, label, action, ...content) {
      return h('li', {
        'data-vr-settings-card': key,
        className: 'vr-ia-plugin-card' + (key === 'strategy' ? ' vr-ia-plugin-card-open' : ''),
      }, div('vr-ia-section-toolbar',
        div('vr-ia-plugin-card-header vr-ia-fixed-header',
          h('span', { className: 'vr-ia-plugin-card-headtext' },
            h('span', { className: 'vr-ia-plugin-card-name' }, label))), action),
      div('vr-ia-plugin-card-body', ...content))
    }

    function Settings({ connection }) {
      const [saved, setSaved] = useState(null)
      const [draft, edit] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, fail] = useState('')
      const dialog = useRef(null)
      const adding = !saved?.endpoint && !saved?.model
      const disabled = busy || !saved?.writable

      async function run(input) {
        setBusy(true)
        fail('')
        try {
          const result = await connection.rpc.call('/polaris-vision-router', input ? 'save' : 'get', input || {})
          if (!result.ok) return fail(result.error)
          setSaved(result.value)
          edit(null)
        } catch {
          fail(tx('无法连接 DSH，请重新加载。', 'Could not reach DSH. Reload settings.'))
        } finally { setBusy(false) }
      }
      useEffect(() => { void run() }, [connection])
      useEffect(() => {
        if (draft && dialog.current && !dialog.current.open) dialog.current.showModal()
      }, [!!draft])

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
          h('input', {
            className: 'vr-input', 'aria-label': label, type: key === 'apiKey' ? 'password' : 'text',
            autoComplete: 'off', spellCheck: false, value: draft[key], disabled,
            placeholder: key === 'apiKey' && saved.hasKey && !moved && !draft.clear
              ? tx('已保存，留空保持不变', 'Saved, leave blank to keep') : '',
            onChange: e => edit({ ...draft, [key]: e.target.value }),
          }), help && hint(help))
        return h('dialog', {
          ref: dialog, 'data-vr-local-model-editor': '1', className: 'vr-ia-model-picker vr-owned-local-editor',
          'aria-labelledby': 'vr-local-editor-title',
          onCancel: e => { e.preventDefault(); e.stopPropagation(); closeEditor() },
        },
        div('vr-ia-picker-head', h('div', null, h('h3', { id: 'vr-local-editor-title' },
          adding ? tx('添加视觉模型', 'Add vision model') : tx('编辑视觉模型', 'Edit vision model'))),
        h('button', { type: 'button', className: 'vr-owned-dialog-close', 'aria-label': tx('关闭', 'Close'),
          disabled: busy, onClick: closeEditor }, icon('m4 4 8 8m0-8-8 8'))),
        div('vr-ia-subcard',
          field('endpoint', tx('完整接口地址', 'Endpoint URL'),
            tx('填写包含 /v1/chat/completions 等路径的完整地址。远程接口须使用 HTTPS。',
              'Enter the full Chat Completions URL including its path. Remote endpoints require HTTPS.')),
          field('model', tx('模型 ID', 'Model ID')),
          field('apiKey', tx('API 密钥（可选）', 'API key (optional)'),
            tx('密钥以明文保存在本机 DSH 配置目录。', 'Stored as plain text in the local DSH profile.')),
          saved.hasKey && moved && hint(tx('更换地址后不沿用原密钥。', 'The old key will not be sent to a different address.')),
          saved.hasKey && !moved && !draft.apiKey && h('label', { className: 'vr-label' },
            h('input', { type: 'checkbox', checked: draft.clear, disabled,
              onChange: e => edit({ ...draft, clear: e.target.checked }) }),
            tx('清除已保存的密钥', 'Clear saved API key'))),
        alert,
        div('vr-ia-picker-footer', button(tx('取消', 'Cancel'), closeEditor, busy),
          button(busy ? tx('保存中…', 'Saving…') : adding ? tx('添加并保存', 'Add and save') : tx('保存连接', 'Save connection'),
            () => save(draft), disabled || !draft.endpoint.trim() || !draft.model.trim(), 'vr-btn vr-btn-save')))
      }

      const add = h('details', { className: 'vr-ia-add-model' },
        h('summary', { 'data-vr-home-add-model': '1' }, icon('M8 3v10M3 8h10', 16, 'vr-ia-add-icon'),
          h('span', { className: 'vr-ia-add-label' }, tx('添加视觉模型', 'Add vision model'))),
        div('vr-ia-actions', button(tx('手动接入', 'Manual setup'), e => {
          const menu = e.currentTarget.closest('details')
          menu.open = false
          menu.querySelector('summary').focus()
          openEditor()
        }, disabled)))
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
            h('span', { className: 'vr-ia-capability-placeholder' },
              saved.enabled ? tx('已启用', 'Enabled') : tx('已关闭', 'Disabled')),
            button(tx('移除', 'Remove'), () => {
              if (window.confirm(tx('移除模型并清除接口地址和密钥？', 'Remove this model, endpoint and API key?')))
                void save({ enabled: false, endpoint: '', model: '', clear: true })
            }, disabled, 'vr-btn vr-ia-model-test'),
            button(tx('编辑', 'Edit'), openEditor, disabled, 'vr-btn vr-ia-model-edit')))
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
            h('details', { className: 'vr-ia-flow-details' },
              h('summary', { className: 'vr-settings-disclosure' }, tx('了解数据流向', 'Data flow details')),
              hint(tx('识图结果会返回当前聊天模型。DSH 主模型的原生图片输入不受此开关控制。',
                'Results go to the chat model. This switch does not control native image input in DSH.')))),
          div('vr-ia-toggle-row', div('vr-ia-grow', div('vr-ia-field-head', h('span', { className: 'vr-label' }, enable))),
            h('input', { type: 'checkbox', role: 'switch', 'aria-label': enable, checked: saved.enabled,
              disabled: disabled || adding, onChange: e => save({ ...saved, enabled: e.target.checked }) }))))
      return h('div', { className: 'vr-settings-ia-root', 'data-vr-settings-ia': '1' },
        div('vr-ia-page-head', h('div', null, h('h2', { className: 'vr-ia-page-title' },
          icon('M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z', 24, 'vr-ia-section-icon'),
          'Vision Router'))),
        !draft && error && div('vr-ia-toggle-row', alert, reload),
        saved.invalid && hint(tx('原配置读取失败，已停用。保存将替换原文件。', 'Invalid settings. Saving replaces the original file.')),
        !saved.writable && hint(tx('当前设置提供方只读。', 'The current settings provider is read-only.')),
        h('ul', { className: 'vr-ia-card-list' },
          card('strategy', tx('识图方式', 'Vision mode'), null,
            div('vr-ia-subcard', div('vr-ia-mode-options',
              div('vr-ia-mode-option vr-ia-mode-selected', h('label', { className: 'vr-ia-mode-select' },
                h('input', { type: 'radio', name: 'vr-vision-mode', checked: true, readOnly: true, 'data-vr-vision-mode-choice': 'on-demand' }),
                h('span', { className: 'vr-ia-mode-copy' }, h('strong', null, mode),
                  h('span', { className: 'vr-hint' }, tx('按需调用，减少额外请求。', 'Inspect only when needed.')))))))),
          card('general', tx('识图模型', 'Vision models'), adding && add,
            div('vr-ia-subcard', models, editor()), privacy)))
    }

    return {
      inject: ['slots', 'connection'],
      apply(ctx) {
        ctx.effect(installSettingsStyles)
        ctx.effect(() => ctx.slots.inject('settings.section', function* () {
          yield ctx.slots.register({
            name: 'settings.section', id, order: settingsSectionOrder(ctx.slots, id),
            label: () => 'Vision Router', inject: () => ({ connection: ctx.connection }),
          }, Settings)
        }))
        ctx.effect(() => ctx.slots.inject('settings.section.icon', function* () {
          yield ctx.slots.register({ name: 'settings.section.icon', id }, VisionRouterSettingsIcon)
        }))
      },
    }
  },
  meta: () => ({}),
})

// Retained presentation rules from upstream client.js and client.settings.styles.js (3.8.2).
function installSettingsStyles() {
  if (typeof document === 'undefined') return () => {}
  const style = document.createElement('style')
  style.setAttribute('data-vision-router-settings-direct-style', '')
  style.textContent = String.raw`
.vr-field{content-visibility:auto;contain-intrinsic-size:auto 96px;flex-direction:column;gap:6px;padding:12px 0;display:flex}
.vr-field + .vr-field{border-top:1px solid var(--dsw-alias-border-l2)}
.vr-field-head{align-items:center;gap:8px;display:flex}
.vr-label{min-width:0;color:var(--dsw-alias-label-primary);flex:1;font-size:13px;font-weight:500;line-height:1.5}
.vr-reset{font:inherit;color:var(--dsw-alias-label-secondary);cursor:pointer;background:0 0;border:none;padding:0;font-size:12px;line-height:1.5}
.vr-reset:hover:not(:disabled){color:var(--dsw-alias-label-primary)}
.vr-reset:disabled{cursor:default}
.vr-input{border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);min-height:34px;font:inherit;color:var(--dsw-alias-label-primary);border-radius:8px;padding:6px 12px;font-size:13px;line-height:1.5;width:100%;box-sizing:border-box}
.vr-input:focus-visible{border-color:var(--dsw-alias-brand-primary);outline:none}
.vr-input:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}
.vr-input-invalid{border-color:var(--dsw-alias-label-error)}
.vr-hint{color:var(--dsw-alias-label-tertiary);margin:0;font-size:12px;line-height:1.5}
.vr-failed{min-width:0;color:var(--dsw-alias-label-error);flex:1;margin:0;font-size:12px;line-height:1.5}
.vr-btn{appearance:none;font:inherit;cursor:pointer;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:5px 14px;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-secondary);background:0 0}
.vr-btn:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-dimmed)}
.vr-btn-save{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3);border-color:#0000}
.vr-btn:disabled{opacity:.4;cursor:default}
.vr-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.vr-settings-ia-root{width:100%;min-width:0}
.vr-ia-title{margin:0 0 4px;font-size:18px}
.vr-ia-card{margin-bottom:12px}
.vr-ia-toggle-row,.vr-ia-backend-head,.vr-ia-diag-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:10px 0}
.vr-ia-diag-row+.vr-ia-diag-row,.vr-ia-toggle-row+.vr-ia-toggle-row{border-top:1px solid color-mix(in srgb,currentColor 10%,transparent)}
.vr-ia-grow{min-width:0;flex:1}
.vr-ia-status strong{font-size:15px}
.vr-ia-subtitle{margin:12px 0 8px;font-size:14px}
.vr-ia-subgrid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.vr-ia-textarea{min-height:88px;resize:vertical}
.vr-ia-field-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:5px}
.vr-ia-badges{display:flex;align-items:center;gap:6px}
.vr-ia-badge{font-size:10px;opacity:.65}
.vr-ia-readonly{margin:0 0 10px;padding:8px 10px;border-radius:9px;background:color-mix(in srgb,currentColor 7%,transparent);font-size:12px}
.vr-ia-save-actions,.vr-ia-actions{display:flex;gap:8px;flex-wrap:wrap}
.vr-ia-toast{margin-top:10px;font-size:12px;opacity:.75}
.vr-ia-dev{margin-top:12px}
.vr-ia-manual{display:flex;flex-direction:column;gap:7px;margin-top:10px}
.vr-ia-code{display:block;overflow:auto;white-space:pre;padding:8px 10px;border:1px solid color-mix(in srgb,currentColor 12%,transparent);border-radius:8px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:11px}
.vr-settings-ia-root .vr-chain-row{align-items:center}
.vr-settings-ia-root .vr-field{margin-bottom:10px}
@media (max-width:760px){.vr-ia-subgrid{grid-template-columns:1fr}}
.vr-settings-ia-root{width:100%;min-width:0;color:var(--dsw-alias-label-primary)}
.vr-ia-page-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin:0 0 10px}
.vr-ia-page-title{margin:0 0 4px;font-size:20px;color:var(--dsw-alias-label-primary)}
.vr-ia-card-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.vr-ia-plugin-card{list-style:none;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-3);transition:border-color .16s,background .16s}
.vr-ia-plugin-card:hover{border-color:var(--dsw-alias-label-dimmed)}
.vr-ia-plugin-card-open{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-label-dimmed)}
.vr-ia-plugin-card-header{width:100%;box-sizing:border-box;appearance:none;border:0;background:none;font:inherit;color:inherit;text-align:left;cursor:pointer;display:flex;align-items:center;gap:10px;padding:11px 14px;border-radius:12px}
.vr-ia-fixed-header{cursor:default!important}
.vr-ia-fixed-header:hover{background:transparent!important}
.vr-ia-plugin-card-header:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.vr-ia-plugin-card-headtext{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.vr-ia-plugin-card-name{font-size:15px;font-weight:600;line-height:1.4;color:var(--dsw-alias-label-primary)}
.vr-ia-plugin-card-description{font-size:13px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.vr-ia-pending{flex:none;border-radius:999px;padding:1px 8px;font-size:11px;line-height:17px;font-weight:500;white-space:nowrap;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary)}
.vr-ia-chevron{flex:none;color:var(--dsw-alias-label-tertiary);transition:transform .16s}
.vr-ia-chevron-open{transform:rotate(180deg)}
.vr-ia-plugin-card-body{border-top:1px solid var(--dsw-alias-border-l2);margin:0 14px;padding-bottom:6px;min-width:0}
.vr-ia-plugin-card[data-vr-settings-card="strategy"] .vr-ia-plugin-card-body{border-top:0}
.vr-ia-plugin-card[data-vr-settings-card="strategy"] .vr-ia-plugin-card-description{display:none}
.vr-ia-card-readonly{margin:12px 0 0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.vr-ia-subcard{padding:8px 0}
.vr-ia-subcard+.vr-ia-subcard{border-top:1px solid var(--dsw-alias-border-l2)}
.vr-ia-card-footer{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:12px 0 4px;border-top:1px solid var(--dsw-alias-border-l2)}
.vr-ia-card-footer>.vr-hint,.vr-ia-card-footer>.vr-failed{flex:1;min-width:0;margin:0}
.vr-ia-card-footer .vr-btn{padding:5px 14px}
.vr-ia-discard{border-color:var(--dsw-alias-border-l2);background:none;color:var(--dsw-alias-label-secondary)}
.vr-ia-discard:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-dimmed)}
.vr-ia-save{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3);border-color:transparent}
.vr-ia-guide-models>strong,.vr-ia-guide-models>p{flex-basis:100%;margin:0}
.vr-ia-toggle-row,.vr-ia-backend-head,.vr-ia-diag-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:10px 0}
.vr-ia-diag-row+.vr-ia-diag-row,.vr-ia-toggle-row+.vr-ia-toggle-row{border-top:1px solid var(--dsw-alias-border-l2)}
.vr-ia-grow{min-width:0;flex:1}
.vr-ia-status strong{font-size:15px}
.vr-ia-model-summary{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:12px;margin:6px 0;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-3)}
.vr-ia-model-summary .vr-ia-grow{flex:1 1 140px}
.vr-ia-model-summary .vr-btn{flex:none;white-space:nowrap}
.vr-ia-model-picker{box-sizing:border-box;width:min(520px,calc(100vw - 28px));max-height:min(620px,calc(100dvh - 32px));overflow:auto;padding:18px;border:1px solid var(--dsw-alias-border-l2);border-radius:16px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:0 18px 60px #0005}
.vr-ia-model-picker:not([open]){display:none}
.vr-ia-model-picker::backdrop{background:#0006}
.vr-ia-picker-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:14px}
.vr-ia-picker-head h3{margin:0 0 5px;font-size:18px}
.vr-ia-model-picker>input{box-sizing:border-box;width:100%;margin:6px 0 10px}
.vr-ia-picker-footer{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-top:14px}
.vr-ia-model-summary strong{font-size:14px;line-height:1.35;overflow-wrap:anywhere}
.vr-ia-model-summary p{margin:3px 0 0;overflow-wrap:anywhere}
[data-vr-home-model-list] .vr-ia-actions{margin:10px 0 2px}
.vr-ia-add-model{margin-top:12px}
.vr-ia-add-model>summary{cursor:pointer;font-weight:600;color:var(--dsw-alias-label-primary);padding:10px 12px;border:1px dashed var(--dsw-alias-border-l2);border-radius:12px;text-align:center;list-style:none}
.vr-ia-add-model>summary::-webkit-details-marker{display:none}
.vr-ia-add-model[open]>summary{border-style:solid}
.vr-ia-add-model .vr-ia-actions{display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr))}
.vr-ia-add-model .vr-btn{white-space:normal;text-align:left;padding:10px}
.vr-ia-privacy{padding:6px 0}
.vr-ia-privacy>summary{cursor:pointer;color:var(--dsw-alias-label-secondary)}
.vr-ia-mode-header{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px}
.vr-ia-mode-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.vr-ia-mode-option{display:flex;align-items:flex-start;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:10px;cursor:pointer;min-width:0;box-sizing:border-box}
.vr-ia-mode-select{display:flex;gap:8px;align-items:flex-start;flex:1;min-width:0;cursor:pointer}
.vr-ia-mode-help{position:relative;flex:none}
.vr-ia-mode-help summary{list-style:none;cursor:pointer;font-size:16px;color:var(--dsw-alias-label-secondary);line-height:1.2}
.vr-ia-mode-help summary::-webkit-details-marker{display:none}
.vr-ia-mode-help summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);border-radius:4px}
.vr-ia-mode-help:not([open]) .vr-ia-mode-tooltip{display:none}
.vr-ia-mode-tooltip{position:absolute;right:0;top:calc(100% + 6px);width:min(240px,60vw);box-sizing:border-box;padding:10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;box-shadow:0 8px 24px #0003;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:12px;line-height:1.6;z-index:5;cursor:default}
.vr-ia-mode-option input{margin:3px 0 0;flex:none;accent-color:var(--dsw-alias-brand-primary)}
.vr-ia-mode-selected{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-3)}
.vr-ia-mode-option:focus-within{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.vr-ia-mode-copy{display:flex;flex-direction:column;gap:5px;min-width:0}
.vr-ia-mode-copy strong{font-size:14px;line-height:1.35;overflow-wrap:anywhere}
.vr-ia-mode-copy .vr-hint{margin:0;line-height:1.5}
.vr-ia-subtitle{margin:12px 0 8px;font-size:14px;color:var(--dsw-alias-label-primary)}
.vr-ia-subgrid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.vr-ia-textarea{min-height:88px;resize:vertical}
.vr-ia-field-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:5px}
.vr-ia-badges{display:flex;align-items:center;gap:6px}
.vr-ia-badge{font-size:10px;color:var(--dsw-alias-label-tertiary)}
.vr-ia-save-actions,.vr-ia-actions{display:flex;gap:8px;flex-wrap:wrap}
.vr-ia-toast{margin-top:10px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.vr-ia-dev{margin-top:12px}
.vr-ia-manual{display:flex;flex-direction:column;gap:7px;margin-top:10px}
.vr-ia-code{display:block;overflow:auto;white-space:pre;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:11px}
.vr-settings-ia-root .vr-chain-row{align-items:center;flex-wrap:wrap;gap:6px}
.vr-settings-ia-root .vr-chain-row .vr-input{flex:1 1 135px;min-width:0;max-width:100%;text-overflow:ellipsis}
.vr-settings-ia-root .vr-chain-row:focus-within{outline:1px solid var(--dsw-alias-brand-primary);outline-offset:4px;border-radius:8px}
.vr-settings-ia-root .vr-btn{min-height:30px}
.vr-settings-ia-root input[role="switch"]{appearance:none;flex:none;width:32px;height:19px;border-radius:999px;background:var(--dsw-alias-bg-module-platform);border:1px solid var(--dsw-alias-border-l2);position:relative;cursor:pointer;margin:2px 0}
.vr-settings-ia-root input[role="switch"]:before{content:"";position:absolute;top:2px;left:2px;width:13px;height:13px;border-radius:50%;background:var(--dsw-alias-label-secondary)}
.vr-settings-ia-root input[role="switch"]:checked{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.vr-settings-ia-root input[role="switch"]:checked:before{left:15px;background:var(--dsw-alias-bg-layer-3)}
.vr-settings-ia-root input[role="switch"]:disabled{opacity:.5;cursor:default}
.vr-settings-ia-root input[role="switch"]:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.vr-settings-ia-root .vr-field{margin-bottom:10px}
.vr-settings-ia-root .vr-owned-add-intro{font-size:14px;line-height:22px;margin:0 0 12px;overflow-wrap:anywhere}
.vr-settings-ia-root .vr-owned-add-footer{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:12px;margin-top:8px;padding-top:8px}
.vr-owned-text-action{font:inherit;color:var(--vr-ux-accent);border:0;background:none;padding:4px 0;cursor:pointer;white-space:nowrap}
.vr-owned-muted-action{color:var(--dsw-alias-label-secondary)}
.vr-owned-text-action:hover{text-decoration:underline}
.vr-settings-ia-root [data-vr-egress-notice]{padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:9px}
.vr-settings-ia-root [data-vr-egress-notice] p{margin:0 0 8px;line-height:1.6}
.vr-settings-ia-root{--vr-solid-panel:#fff;--vr-solid-subtle:#f4f5f7;--vr-solid-text:#202124;--vr-solid-muted:#5c626c;--vr-solid-line:#dedfe3;--vr-ux-accent:#2468c9}
body[data-ds-dark-theme] .vr-settings-ia-root{--vr-solid-panel:#242529;--vr-solid-subtle:#303137;--vr-solid-text:#f1f2f4;--vr-solid-muted:#b2b5bf;--vr-solid-line:#41434a;--vr-ux-accent:#8bb9ff}
.vr-ia-model-picker,.vr-ia-mode-tooltip{background:var(--vr-solid-panel,#fff)!important;color:var(--vr-solid-text,#202124)!important;border-color:var(--vr-solid-line,#dedfe3)!important}
.vr-ia-model-picker .vr-hint{color:var(--vr-solid-muted,#5c626c)!important}
.vr-settings-ia-root .vr-btn-save:not(:disabled){background:var(--vr-action-blue,#356ac3);color:#fff;border-color:transparent}
.vr-ia-model-picker{padding:22px;overscroll-behavior:contain}
.vr-ia-model-picker::backdrop{background:#0008}
.vr-ia-model-picker input{background:var(--vr-solid-subtle);color:var(--vr-solid-text);border:1px solid var(--vr-solid-line)}
.vr-ia-model-search-results>.vr-btn:hover,.vr-ia-model-search-results>.vr-btn:focus-visible{background:var(--vr-solid-subtle)}
.vr-ia-mode-help>button{appearance:none;background:none;border:0;padding:2px;color:var(--dsw-alias-label-secondary);font:inherit;font-size:0;line-height:1;width:20px;height:20px;display:grid;place-items:center;cursor:help}
.vr-ia-mode-help>button:before{content:"";display:block;width:16px;height:16px;background:currentColor;mask:url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22black%22%20stroke-width%3D%221.8%22%20stroke-linecap%3D%22round%22%3E%3Ccircle%20cx%3D%2212%22%20cy%3D%2212%22%20r%3D%229%22%2F%3E%3Cpath%20d%3D%22M12%2011v5m0-8h.01%22%2F%3E%3C%2Fsvg%3E") center/contain no-repeat}
.vr-ia-mode-help>button:focus-visible{outline:2px solid var(--vr-ux-accent);border-radius:4px}
.vr-ia-mode-help .vr-ia-mode-tooltip{display:none;top:auto;bottom:calc(100% + 6px);pointer-events:none}
.vr-ia-mode-help:hover .vr-ia-mode-tooltip,.vr-ia-mode-help:has(button:focus-visible) .vr-ia-mode-tooltip{display:block}
@media(hover:none){.vr-ia-mode-help:focus-within .vr-ia-mode-tooltip{display:block}}
.vr-ia-mode-option:focus-within{outline:none}
.vr-ia-mode-option:has(input:focus-visible){outline:2px solid var(--vr-ux-accent);outline-offset:2px}
.vr-settings-ia-root,.vr-settings-ia-root .vr-field,.vr-settings-ia-root .vr-group,.vr-settings-ia-root .vr-ia-plugin-card,.vr-settings-ia-root .vr-ia-plugin-card-body{content-visibility:visible;contain-intrinsic-size:none}
.vr-settings-ia-root{background:transparent;overflow-anchor:none}
.vr-ia-plugin-card{transition:none}
.vr-ia-mode-option{border-radius:10px}
.vr-ia-mode-selected{border-color:var(--vr-ux-accent);box-shadow:inset 0 0 0 1px var(--vr-ux-accent)}
.vr-ia-card-list{gap:0}
.vr-settings-ia-root .vr-ia-plugin-card{border:0;border-radius:0;background:transparent}
.vr-settings-ia-root .vr-ia-plugin-card+.vr-ia-plugin-card{border-top:1px solid var(--dsw-alias-border-l2);padding-top:6px;margin-top:12px}
.vr-settings-ia-root .vr-ia-plugin-card-header{padding:12px 0}
.vr-settings-ia-root .vr-ia-plugin-card-body{margin:0;border-top:0}
.vr-settings-ia-root .vr-ia-plugin-card-name{font-size:15px}
.vr-ia-mode-option{border-color:transparent;background:var(--dsw-alias-bg-module-platform);padding:14px 12px}
.vr-ia-mode-option.vr-ia-mode-selected{border-color:var(--vr-ux-accent);background:color-mix(in srgb,var(--vr-ux-accent) 9%,transparent);box-shadow:none}
.vr-ia-mode-option .vr-ia-mode-copy strong{font-size:15px}
.vr-ia-model-summary{padding:11px 12px;border:0;background:var(--dsw-alias-bg-module-platform)}
.vr-ia-model-summary .vr-btn{border:0;padding:6px 9px}
.vr-ia-add-model>summary{border:0;background:var(--dsw-alias-bg-module-platform);text-align:left;color:var(--dsw-alias-label-primary)}
.vr-ia-egress-flow{display:flex;flex-direction:column;gap:7px;padding:10px 12px;margin:12px 0;border-radius:10px;background:var(--dsw-alias-bg-module-platform)}
.vr-ia-flow-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:12px;font-weight:600}
.vr-ia-flow-node{display:flex;align-items:center;gap:6px}
.vr-ia-flow-node::before{content:"";display:block;width:17px;height:17px;background:currentColor;mask:var(--vr-flow-icon) center/contain no-repeat}
.vr-ia-flow-image{--vr-flow-icon:url("data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.7'%3E%3Crect x='3' y='3' width='18' height='18' rx='3'/%3E%3Cpath d='m3 17 6-6 4 4 3-3 5 5'/%3E%3Ccircle cx='15.5' cy='8' r='1.5'/%3E%3C/svg%3E")}
.vr-ia-flow-cloud{--vr-flow-icon:url("data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.7'%3E%3Cpath d='M7 18h11a4 4 0 0 0 0-8 6 6 0 0 0-11-1 4.5 4.5 0 0 0 0 9Z'/%3E%3C/svg%3E")}
.vr-ia-flow-local{--vr-flow-icon:url("data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.7'%3E%3Crect x='3' y='4' width='18' height='13' rx='2'/%3E%3Cpath d='M8 21h8m-4-4v4'/%3E%3C/svg%3E")}
.vr-ia-flow-arrow{color:var(--dsw-alias-label-tertiary)}
.vr-ia-egress-flow p{margin:0!important}
.vr-ia-flow-details[open]>p{margin-top:8px!important}
.vr-settings-ia-root .vr-ia-page-head{align-items:center;margin:0 0 14px}
.vr-settings-ia-root .vr-ia-page-head .vr-hint{margin:3px 0 0}
.vr-settings-ia-root .vr-ia-plugin-card+.vr-ia-plugin-card{padding-top:5px;margin-top:8px}
.vr-settings-ia-root .vr-ia-plugin-card-header{padding:9px 0}
.vr-settings-ia-root .vr-ia-subcard{padding:4px 0}
.vr-settings-ia-root .vr-ia-mode-option{padding:12px;min-height:70px}
.vr-settings-ia-root [data-vr-model-status]{margin:0 0 4px}
.vr-settings-ia-root [data-vr-model-status] strong{font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.vr-settings-ia-root [data-vr-home-routing]{align-items:center;padding:8px 0 12px}
.vr-settings-ia-root [data-vr-home-routing] .vr-hint{margin:2px 0 0}
.vr-settings-ia-root [data-vr-home-model-list]{border:1px solid var(--dsw-alias-border-l2);border-radius:12px;padding:0 12px}
.vr-settings-ia-root [data-vr-home-model-list] .vr-ia-model-summary{display:flex;align-items:center;gap:10px;margin:0;padding:12px 0;border:0;border-radius:0;background:transparent;min-width:0}
.vr-settings-ia-root [data-vr-home-model-list] .vr-ia-model-summary+.vr-ia-model-summary{border-top:1px solid var(--dsw-alias-border-l2)}
.vr-settings-ia-root [data-vr-model-source]::before{content:"";display:block;flex:0 0 30px;height:30px;border-radius:8px;background:var(--dsw-alias-label-secondary);mask:var(--vr-source-icon) center/22px 22px no-repeat}
.vr-settings-ia-root [data-vr-model-source="dsh"]{--vr-source-icon:url("data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.6' stroke-linejoin='round'%3E%3Cpath d='m12 3 9 5-9 5-9-5 9-5Zm9 5v8l-9 5-9-5V8m9 5v8'/%3E%3C/svg%3E")}
.vr-settings-ia-root [data-vr-model-source="local"]{--vr-source-icon:url("data:image/svg+xml,%3Csvg xmlns='http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='1.6' stroke-linecap='round'%3E%3Crect x='3' y='4' width='18' height='13' rx='2'/%3E%3Cpath d='M8 21h8m-4-4v4'/%3E%3C/svg%3E")}
.vr-settings-ia-root [data-vr-home-model-list] .vr-ia-model-summary .vr-ia-grow{flex:1 1 100px}
.vr-settings-ia-root .vr-ia-add-model{margin:0;border-top:1px solid var(--dsw-alias-border-l2)}
.vr-settings-ia-root .vr-ia-add-model>summary{padding:11px 0;background:transparent;font-size:13px;border-radius:0;color:var(--dsw-alias-brand-primary)}
.vr-settings-ia-root .vr-ia-add-model>summary:focus-visible{outline:2px solid var(--vr-ux-accent);outline-offset:2px}
.vr-settings-ia-root .vr-ia-egress-flow[data-vr-egress-notice]{border:0;border-radius:0;background:transparent;padding:10px 0 2px;margin:8px 0 0}
.vr-settings-ia-root .vr-ia-flow-row{font-size:12px}
.vr-settings-ia-root .vr-ia-privacy>summary{font-size:12px}
@media(max-width:480px){.vr-settings-ia-root [data-vr-home-model-list]{padding:0 8px}
.vr-settings-ia-root [data-vr-model-source]::before{flex-basis:22px}
.vr-settings-ia-root .vr-ia-page-head{align-items:flex-start}}
.vr-settings-ia-root .vr-ia-section-toolbar{display:flex;align-items:center;justify-content:space-between;gap:10px;position:relative}
.vr-settings-ia-root .vr-ia-section-toolbar>.vr-ia-plugin-card-header{flex:1;min-width:0}
.vr-settings-ia-root .vr-ia-section-toolbar>.vr-ia-add-model{flex:none;position:relative;border:0;margin:0}
.vr-settings-ia-root .vr-ia-section-toolbar>.vr-ia-add-model>summary{background:var(--dsw-alias-brand-primary);color:var(--vr-solid-panel);border-radius:8px;padding:7px 12px;font-weight:600}
.vr-settings-ia-root .vr-ia-section-toolbar>.vr-ia-add-model>.vr-ia-actions{position:absolute;right:0;top:calc(100% + 6px);z-index:12;min-width:220px;display:grid;gap:4px;margin:0;padding:8px;border:1px solid var(--vr-solid-line);border-radius:10px;background:var(--vr-solid-panel);color:var(--vr-solid-text);box-shadow:0 8px 24px #0004}
.vr-settings-ia-root [data-vr-model-table]{padding:0;overflow:visible;--vr-table-columns:minmax(0,1.4fr) minmax(0,1fr) minmax(0,1.05fr) minmax(54px,auto) minmax(46px,auto)}
.vr-settings-ia-root .vr-ia-table-head,.vr-settings-ia-root [data-vr-model-table] .vr-ia-model-summary{display:grid;grid-template-columns:var(--vr-table-columns);gap:8px;align-items:center;padding:10px 12px}
.vr-settings-ia-root .vr-ia-table-head{background:var(--dsw-alias-bg-module-platform);border-radius:11px 11px 0 0;border-bottom:1px solid var(--dsw-alias-border-l2);font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.vr-settings-ia-root .vr-ia-table-head span:last-child{grid-column:4/6}
.vr-settings-ia-root [data-vr-model-source]::before{display:none}
.vr-settings-ia-root [data-vr-model-source]>.vr-ia-grow{grid-column:1;grid-row:1;display:flex;align-items:center;gap:8px}
.vr-settings-ia-root [data-vr-model-source]>.vr-ia-grow::before{content:"";flex:0 0 20px;height:20px;background:var(--dsw-alias-label-secondary);mask:var(--vr-source-icon) center/19px 19px no-repeat}
.vr-settings-ia-root .vr-ia-model-origin{grid-column:2;grid-row:1;font-size:12px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;min-width:0}
.vr-settings-ia-root .vr-ia-capability-placeholder{grid-column:3;grid-row:1;font-size:12px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.vr-settings-ia-root .vr-ia-model-test{grid-column:4;grid-row:1}
.vr-settings-ia-root .vr-ia-model-edit{grid-column:5;grid-row:1}
.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-control]{display:contents!important}
.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-status]{grid-column:3;grid-row:1;overflow-wrap:anywhere}
.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-primary]{grid-column:4;grid-row:1;min-width:0;white-space:nowrap;padding:4px 7px!important}
.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-progress]{grid-column:1/-1;grid-row:2}
.vr-settings-ia-root [data-vr-model-table] .vr-ia-model-summary:has([data-vr-capability-control]) .vr-ia-capability-placeholder{display:none}
.vr-settings-ia-root [data-vr-model-table] .vr-ia-model-summary>.vr-btn{border:1px solid var(--dsw-alias-border-l2);padding:4px 8px;min-height:28px}
.vr-settings-ia-root .vr-ia-privacy{margin-top:16px;padding:14px 0 0;border-top:1px solid var(--dsw-alias-border-l2)}
.vr-settings-ia-root .vr-ia-privacy-heading{font-size:15px;margin:0 0 8px;font-weight:600}
.vr-settings-ia-root .vr-ia-privacy-grid{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:16px;align-items:start}
.vr-settings-ia-root .vr-ia-privacy-grid>.vr-ia-egress-flow{margin:0;padding:0}
.vr-settings-ia-root .vr-ia-privacy-grid>.vr-ia-toggle-row{padding:0 0 0 14px;border-left:1px solid var(--dsw-alias-border-l2);align-items:flex-start}
@container dvr-settings (max-width:540px){.vr-settings-ia-root [data-vr-model-table]{--vr-table-columns:minmax(0,1.2fr) minmax(0,1fr) 104px 56px}
.vr-settings-ia-root .vr-ia-table-head{display:none}
.vr-settings-ia-root [data-vr-model-source]>.vr-ia-grow{grid-column:1/3}
.vr-settings-ia-root .vr-ia-model-origin{grid-column:1;grid-row:2}
.vr-settings-ia-root .vr-ia-capability-placeholder,.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-status]{grid-column:2/5;grid-row:2}
.vr-settings-ia-root .vr-ia-model-edit{grid-column:4}
.vr-settings-ia-root .vr-ia-model-test,.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-primary]{grid-column:3}
.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-progress]{grid-row:3}
.vr-settings-ia-root .vr-ia-privacy-grid{grid-template-columns:1fr;gap:10px}
.vr-settings-ia-root .vr-ia-privacy-grid>.vr-ia-toggle-row{border-left:0;padding:4px 0}}
.vr-settings-ia-root{container-type:inline-size;container-name:dvr-settings}
.vr-settings-ia-root .vr-ia-page-title{display:flex;align-items:center;gap:9px;font-size:22px;line-height:1.25}
.vr-settings-ia-root .vr-ia-page-title>.vr-ia-section-icon{width:25px;height:25px}
.vr-settings-ia-root .vr-ia-section-icon{flex:none;color:var(--dsw-alias-label-primary)}
.vr-settings-ia-root [data-vr-settings-card="advanced"],.vr-settings-ia-root [data-vr-settings-card="diagnostics"]{margin-top:0;padding-top:0}
.vr-settings-ia-root [data-vr-settings-card="advanced"] .vr-ia-plugin-card-header,.vr-settings-ia-root [data-vr-settings-card="diagnostics"] .vr-ia-plugin-card-header{min-height:40px;padding:10px 1px}
.vr-settings-ia-root .vr-ia-flow-node{padding:6px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;background:var(--dsw-alias-bg-module-platform)}
.vr-settings-ia-root .vr-ia-table-head,.vr-settings-ia-root [data-vr-model-table] .vr-ia-model-summary{grid-template-columns:var(--vr-table-columns)}
.vr-settings-ia-root [data-vr-model-table]{--vr-table-columns:minmax(0,1.65fr) minmax(0,1fr) minmax(0,1fr) 104px 60px}
.vr-settings-ia-root [data-vr-model-table] .vr-ia-model-summary>.vr-btn{justify-self:stretch}
.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-primary]{justify-self:stretch}
@container dvr-settings (max-width:540px){.vr-settings-ia-root [data-vr-model-table]{--vr-table-columns:minmax(0,1.2fr) minmax(0,1fr) 104px 56px}
.vr-settings-ia-root .vr-ia-mode-options{gap:6px}
.vr-settings-ia-root .vr-ia-mode-option{padding:9px 7px}}
@container dvr-settings (max-width:370px){.vr-settings-ia-root .vr-ia-mode-options{grid-template-columns:1fr}
.vr-settings-ia-root .vr-ia-page-title{font-size:18px}
.vr-settings-ia-root .vr-ia-page-title>.vr-ia-section-icon{width:20px;height:20px}}
.vr-settings-ia-root{--vr-action-blue:#2d65bf;--vr-status-danger:#aa2a2a;--vr-status-warning:#79520b;--vr-status-success:#18794e}
body[data-ds-dark-theme] .vr-settings-ia-root{--vr-action-blue:#386dcc;--vr-status-danger:#f88b8b;--vr-status-warning:#f3c579;--vr-status-success:#83d7ad}
.vr-settings-ia-root .vr-ia-section-toolbar>.vr-ia-add-model>summary{background:var(--vr-action-blue);color:#fff}
.vr-settings-ia-root input[role="switch"]:checked{background:var(--vr-action-blue);border-color:var(--vr-action-blue)}
.vr-settings-ia-root input[role="switch"]:checked:before{background:#fff}
.vr-settings-ia-root .vr-ia-mode-option input{accent-color:var(--vr-action-blue)}
.vr-settings-ia-root [data-vr-model-status]:empty{display:none}
.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-status]{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;line-height:1.4}
.vr-settings-ia-root [data-vr-settings-card="strategy"] [data-vr-strategy-expert]:not([open]){padding:0;margin:0;border:0}
.vr-settings-ia-root [data-vr-settings-card="strategy"] .vr-ia-plugin-card-body{padding-bottom:0}
@media (max-width:560px){.vr-ia-mode-options{grid-template-columns:1fr}}
@media (max-width:760px){.vr-ia-page-head{align-items:stretch;flex-direction:column}
.vr-ia-subgrid{grid-template-columns:1fr}
.vr-ia-card-footer{align-items:flex-start;flex-direction:column}
.vr-ia-save-actions{width:100%;justify-content:flex-end}}
.vr-settings-ia-root{--vr-type-title:18px;--vr-line-title:28px;
  --vr-type-section:14px;--vr-line-section:22px;
  --vr-type-body:14px;--vr-line-body:22px;
  --vr-type-caption:12px;--vr-line-caption:18px;
  --vr-space-1:4px;--vr-space-2:8px;--vr-space-3:12px;--vr-space-4:16px;--vr-space-section:24px;
  --vr-disclosure-hover:color-mix(in srgb,var(--dsw-alias-label-primary) 5%,transparent);--vr-disclosure-active:color-mix(in srgb,var(--dsw-alias-label-primary) 9%,transparent);
  --vr-weight-heading:600;--vr-weight-body:400;
  --vr-action-height:28px;}
.vr-settings-ia-root .vr-ia-page-head{flex-direction:row;align-items:center;gap:var(--vr-space-3);margin:0 0 var(--vr-space-4)}
.vr-settings-ia-root .vr-ia-page-title{margin:0;font-size:var(--vr-type-title);line-height:var(--vr-line-title);font-weight:500;gap:var(--vr-space-2)}
.vr-settings-ia-root .vr-ia-page-title>.vr-ia-section-icon{width:18px;height:18px}
.vr-settings-ia-root .vr-ia-card-list{gap:0;padding:0;margin:0}
.vr-settings-ia-root .vr-ia-plugin-card+.vr-ia-plugin-card{margin-top:var(--vr-space-section);padding-top:0;border-top:0}
.vr-settings-ia-root .vr-ia-plugin-card-header{min-height:24px;padding:0;gap:var(--vr-space-2)}
.vr-settings-ia-root .vr-ia-plugin-card-name,.vr-settings-ia-root .vr-ia-privacy-heading{font-size:var(--vr-type-section);line-height:var(--vr-line-section);font-weight:var(--vr-weight-heading)}
.vr-settings-ia-root .vr-ia-plugin-card-body{padding:0;margin:0}
.vr-settings-ia-root [data-vr-settings-card="strategy"] .vr-ia-subcard,.vr-settings-ia-root [data-vr-settings-card="general"] .vr-ia-subcard{margin:0;padding:0}
.vr-settings-ia-root .vr-ia-mode-options{gap:var(--vr-space-3);margin-top:var(--vr-space-2)}
.vr-settings-ia-root .vr-ia-mode-option{min-height:64px;padding:var(--vr-space-3);gap:var(--vr-space-1);border-radius:var(--dsw-radius-md,8px);border-color:var(--dsw-alias-border-l2);background:transparent}
.vr-settings-ia-root .vr-ia-mode-option.vr-ia-mode-selected{border-color:var(--vr-ux-accent);background:color-mix(in srgb,var(--vr-ux-accent) 9%,transparent)}
.vr-settings-ia-root .vr-ia-mode-select{gap:var(--vr-space-2);align-items:flex-start}
.vr-settings-ia-root .vr-ia-mode-option input{margin:var(--vr-space-1) 0 0}
.vr-settings-ia-root .vr-ia-mode-copy{gap:0}
.vr-settings-ia-root .vr-ia-mode-option .vr-ia-mode-copy strong{font-size:var(--vr-type-body);line-height:var(--vr-line-body);font-weight:500}
.vr-settings-ia-root .vr-ia-mode-copy .vr-hint{font-size:var(--vr-type-caption);line-height:var(--vr-line-caption)}
.vr-settings-ia-root [data-vr-settings-card="strategy"] [data-vr-strategy-expert][open]{padding:var(--vr-space-1) 0 var(--vr-space-2)}
.vr-settings-ia-root [data-vr-settings-card="strategy"] [data-vr-strategy-expert][open] .vr-ia-subcard{padding:var(--vr-space-1) 0}
.vr-settings-ia-root [data-vr-settings-card="strategy"] .vr-ia-mode-header{justify-content:flex-end;min-height:0;margin:0 0 var(--vr-space-1)}
.vr-settings-ia-root [data-vr-home-routing]{padding:var(--vr-space-1) 0 var(--vr-space-2);gap:var(--vr-space-2)}
.vr-settings-ia-root [data-vr-home-routing] .vr-ia-field-head{margin:0}
.vr-settings-ia-root [data-vr-home-routing] .vr-label,.vr-settings-ia-root .vr-ia-privacy-grid .vr-label{font-size:var(--vr-type-body);line-height:var(--vr-line-body);font-weight:500}
.vr-settings-ia-root [data-vr-home-routing] .vr-hint{margin:0;font-size:var(--vr-type-caption);line-height:var(--vr-line-caption)}
.vr-settings-ia-root .vr-ia-section-toolbar{gap:var(--vr-space-2)}
.vr-settings-ia-root .vr-ia-section-toolbar>.vr-ia-add-model>summary{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:var(--vr-action-height);min-height:var(--vr-action-height);padding:0 var(--vr-space-2);font-size:var(--vr-type-caption);line-height:var(--vr-line-caption);font-weight:500;white-space:nowrap;text-align:center}
.vr-settings-ia-root .vr-ia-table-head{padding:var(--vr-space-1) var(--vr-space-3);font-size:var(--vr-type-caption);line-height:var(--vr-line-caption);font-weight:500;gap:var(--vr-space-2)}
.vr-settings-ia-root [data-vr-model-table] .vr-ia-model-summary{padding:var(--vr-space-2) var(--vr-space-3);gap:var(--vr-space-2);min-height:44px;box-sizing:border-box}
.vr-settings-ia-root [data-vr-model-source]>.vr-ia-grow{gap:var(--vr-space-2);min-width:0}
.vr-settings-ia-root [data-vr-model-source]>.vr-ia-grow::before{flex-basis:16px;height:16px;mask-size:16px 16px}
.vr-settings-ia-root .vr-ia-model-summary strong{font-size:var(--vr-type-body);line-height:var(--vr-line-body);font-weight:500;min-width:0;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.vr-settings-ia-root .vr-ia-model-origin,.vr-settings-ia-root .vr-ia-capability-placeholder,.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-status]{font-size:var(--vr-type-caption);line-height:var(--vr-line-caption)}
.vr-settings-ia-root [data-vr-model-table] .vr-ia-model-summary>.vr-btn,.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-primary]{box-sizing:border-box;min-height:var(--vr-action-height);font-size:var(--vr-type-caption);line-height:var(--vr-line-caption);padding:var(--vr-space-1) var(--vr-space-1)!important;font-weight:400}
.vr-settings-ia-root .vr-ia-privacy{margin-top:var(--vr-space-3);padding:var(--vr-space-3) 0 0}
.vr-settings-ia-root .vr-ia-privacy-heading{margin:0 0 var(--vr-space-2)}
.vr-settings-ia-root .vr-ia-privacy-grid{grid-template-columns:minmax(0,1.8fr) minmax(0,1fr);gap:var(--vr-space-4);align-items:start}
.vr-settings-ia-root .vr-ia-privacy-grid>.vr-ia-egress-flow{gap:var(--vr-space-1)}
.vr-settings-ia-root .vr-ia-flow-row{gap:var(--vr-space-1);font-size:var(--vr-type-caption);line-height:var(--vr-line-caption);font-weight:500}
.vr-settings-ia-root .vr-ia-flow-node{padding:2px var(--vr-space-1);gap:var(--vr-space-1)}
.vr-settings-ia-root .vr-ia-flow-node::before{width:14px;height:14px}
.vr-settings-ia-root .vr-ia-privacy-grid>.vr-ia-toggle-row{gap:var(--vr-space-2);padding:0 0 0 var(--vr-space-4);border-left:0}
.vr-settings-ia-root .vr-ia-privacy-grid .vr-ia-field-head{margin:0;flex-direction:column;align-items:flex-start;gap:2px}
.vr-settings-ia-root .vr-ia-privacy-grid .vr-ia-field-head>.vr-label{white-space:nowrap}
.vr-settings-ia-root .vr-ia-privacy-grid .vr-ia-badges{flex-wrap:wrap;max-width:100%}
.vr-settings-ia-root .vr-ia-privacy-grid>.vr-ia-toggle-row>input{flex-shrink:0}
.vr-settings-ia-root .vr-ia-privacy-grid .vr-hint{font-size:var(--vr-type-caption);line-height:var(--vr-line-caption);margin:0}
.vr-settings-ia-root .vr-ia-model-origin{overflow-wrap:anywhere;white-space:normal;min-width:0}
.vr-settings-ia-root .vr-free-pending-label{display:block;color:var(--vr-solid-muted);font-size:11px;line-height:16px}
.vr-settings-ia-root .vr-ia-status:empty{display:none}
.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-primary]{max-width:100%;white-space:nowrap;overflow-wrap:normal}
.vr-settings-ia-root .vr-ia-mode-help>button{width:24px;height:24px}
@container dvr-settings (max-width:340px){.vr-settings-ia-root [data-vr-model-table]{--vr-table-columns:minmax(0,1.2fr) minmax(0,1fr) 100px 52px}}
.vr-settings-ia-root [data-vr-settings-card="advanced"] .vr-ia-plugin-card-header,.vr-settings-ia-root [data-vr-settings-card="diagnostics"] .vr-ia-plugin-card-header{min-height:44px;padding:var(--vr-space-2) var(--vr-space-1);gap:var(--vr-space-2);border-radius:6px}
.vr-settings-ia-root .vr-ia-section-icon{width:16px;height:16px}
@container dvr-settings (max-width:540px){.vr-settings-ia-root .vr-ia-privacy-grid{grid-template-columns:1fr;gap:var(--vr-space-2)}
.vr-settings-ia-root .vr-ia-privacy-grid>.vr-ia-toggle-row{border-left:0;padding:0}}
@container dvr-settings (max-width:340px){.vr-settings-ia-root .vr-ia-page-head{flex-wrap:wrap}}
.vr-settings-ia-root .vr-ia-card-footer{padding:8px 0 0;gap:8px;flex-wrap:wrap}
.vr-settings-ia-root .vr-ia-card-footer .vr-btn{box-sizing:border-box;min-height:28px;padding:4px 10px;font-size:12px;line-height:18px}
.vr-settings-ia-root .vr-ia-plugin-card[data-vr-settings-card="general"] .vr-ia-section-toolbar>.vr-ia-plugin-card-header .vr-ia-chevron{margin-right:4px}
.vr-settings-ia-root button.vr-ia-plugin-card-header,.vr-settings-ia-root button.vr-ia-plugin-card-header[aria-expanded="true"]{background:transparent;border-radius:6px}
.vr-settings-ia-root button.vr-ia-plugin-card-header:hover{background:var(--vr-disclosure-hover)}
.vr-settings-ia-root button.vr-ia-plugin-card-header:active{background:var(--vr-disclosure-active)}
.vr-settings-ia-root button.vr-ia-plugin-card-header:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.vr-settings-ia-root .vr-ia-subcard .vr-field{gap:4px;padding:12px 0}
.vr-settings-ia-root .vr-ia-subcard .vr-field .vr-label{font-size:13px;line-height:20px;font-weight:500}
.vr-settings-ia-root .vr-ia-subcard .vr-field .vr-hint{font-size:12px;line-height:18px}
.vr-settings-ia-root .vr-ia-subcard .vr-input{box-sizing:border-box;min-height:32px;font-size:14px;line-height:22px}
.vr-settings-ia-root [data-vr-local-model-editor]{margin:auto;max-height:min(80vh,680px);overflow-y:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:8px}
.vr-settings-ia-root [data-vr-local-model-editor]>.vr-ia-subcard{padding:8px 0}
.vr-settings-ia-root [data-vr-local-model-editor] .vr-ia-backend-head{padding:8px 0 4px;gap:8px}
.vr-settings-ia-root [data-vr-local-model-editor] .vr-ia-backend-head strong{font-size:14px;line-height:22px;font-weight:500}
.vr-settings-ia-root #vr-vision-backend-chain{margin-top:8px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px}
.vr-settings-ia-root #vr-vision-backend-chain .vr-ia-field-head{gap:8px}
.vr-settings-ia-root #vr-vision-backend-chain .vr-chain-row{gap:8px}
.vr-settings-ia-root .vr-ia-model-picker{padding:16px;border-radius:8px;background:var(--vr-solid-panel,#fff)!important;color:var(--vr-solid-text,#202124)!important;border-color:var(--vr-solid-line,#dedfe3)!important;box-shadow:0 18px 60px #0005}
.vr-settings-ia-root .vr-ia-model-picker::backdrop{background:rgb(0 0 0 / 32%);-webkit-backdrop-filter:var(--dsw-mask-blur,blur(12px));backdrop-filter:var(--dsw-mask-blur,blur(12px))}
.vr-settings-ia-root .vr-owned-dialog-close:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,var(--vr-ux-accent));outline-offset:2px}
.vr-settings-ia-root .vr-owned-dialog-close{display:inline-flex;align-items:center;justify-content:center;flex:none;width:28px;min-width:28px;height:28px;border:0;background:transparent;color:var(--vr-solid-muted);border-radius:6px;cursor:pointer}
.vr-settings-ia-root .vr-owned-dialog-close:hover{background:var(--vr-solid-subtle)}
.vr-owned-status-dot{width:6px;height:6px;border-radius:50%;background:var(--vr-solid-muted);flex:none}
.vr-owned-status-dot[data-state="unknown"]{background:#b68a42}
.vr-owned-status-dot[data-state="rejected"]{background:#b95c5c}
.vr-settings-ia-root .vr-ui-glyph{flex:none;vertical-align:middle}
.vr-settings-ia-root [data-vr-egress-pending]{color:var(--vr-status-warning);font-weight:500}
.vr-settings-ia-root .vr-free-pending-label{color:var(--vr-status-warning)}
.vr-settings-ia-root .vr-ia-picker-head{margin-bottom:12px;gap:12px;align-items:flex-start}
.vr-settings-ia-root .vr-ia-picker-head h3{font-size:18px;line-height:28px;font-weight:500;margin:0 0 4px}
.vr-settings-ia-root .vr-ia-picker-head .vr-hint,.vr-settings-ia-root .vr-ia-model-picker .vr-hint{font-size:12px;line-height:18px}
.vr-settings-ia-root .vr-ia-picker-head>button{min-width:28px;height:28px;padding:0;font-size:18px;line-height:24px}
.vr-settings-ia-root .vr-ia-model-picker>input{min-height:36px;margin:4px 0 8px;font-size:14px;line-height:22px}
.vr-settings-ia-root .vr-ia-picker-check{display:grid;place-items:center;width:20px;height:20px;flex:none;color:var(--vr-ux-accent)}
.vr-settings-ia-root .vr-ia-picker-secondary{margin-inline-end:auto}
.vr-settings-ia-root .vr-visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
.vr-settings-ia-root .vr-ia-picker-footer{margin-top:12px;align-items:center;gap:8px;padding-top:12px;border-top:1px solid var(--vr-solid-line)}
.vr-settings-ia-root .vr-ia-picker-footer>.vr-owned-text-action{font-size:var(--vr-type-caption);line-height:var(--vr-line-caption);min-height:30px;padding:4px 6px}
.vr-settings-ia-root .vr-ia-picker-footer>.vr-owned-text-action:focus-visible{outline:2px solid var(--vr-ux-accent);outline-offset:1px;border-radius:4px}
.vr-settings-ia-root .vr-owned-local-editor{width:min(440px,calc(100vw - 32px))}
.vr-settings-ia-root .vr-owned-local-editor .vr-ia-subcard{padding:0;margin:12px 0 0;border:0;background:transparent}
.vr-settings-ia-root .vr-owned-local-editor .vr-ia-subcard .vr-field{padding:0;margin:0 0 12px;border:0}
.vr-settings-ia-root .vr-owned-local-editor .vr-ia-backend-head{align-items:center;padding:0 0 12px}
.vr-settings-ia-root .vr-owned-text-action:disabled{opacity:.45;cursor:default;text-decoration:none}
.vr-settings-ia-root .vr-ia-add-icon,.vr-settings-ia-root .vr-ia-section-icon,.vr-settings-ia-root .vr-ia-chevron{display:block;flex:none;align-self:center}
.vr-settings-ia-root .vr-ia-add-label{display:block;line-height:18px}
.vr-settings-ia-root .vr-ia-add-model>summary::marker{content:""}
.vr-settings-ia-root .vr-ia-section-toolbar>.vr-ia-plugin-card-header{align-items:center}
.vr-settings-ia-root .vr-ia-guide-button,.vr-settings-ia-root [data-vr-model-table] .vr-ia-model-summary>.vr-btn,.vr-settings-ia-root [data-vr-model-table] [data-vr-capability-primary],.vr-settings-ia-root .vr-ia-card-footer .vr-btn,.vr-settings-ia-root .vr-ia-picker-head>button{display:inline-flex;justify-content:center;align-items:center;text-align:center}
.vr-settings-ia-root .vr-ia-mode-help>button{box-sizing:border-box;padding:0;align-items:center;justify-items:center}
.vr-settings-ia-root .vr-ia-flow-arrow{display:inline-flex;align-items:center;justify-content:center;min-width:14px;height:18px;line-height:18px}
.vr-settings-ia-root :is(summary.vr-settings-disclosure,button.vr-settings-disclosure){display:flex;box-sizing:border-box;width:100%;min-height:32px;align-items:center;justify-content:flex-start;gap:8px;margin:0;padding:4px 0;list-style:none;cursor:pointer;font-size:var(--vr-type-caption);line-height:var(--vr-line-caption);font-weight:400;color:var(--dsw-alias-label-secondary);background:transparent;border:0;border-radius:6px}
.vr-settings-ia-root .vr-settings-disclosure>span{font:inherit;color:inherit}
.vr-settings-ia-root .vr-settings-disclosure:hover{background:var(--vr-disclosure-hover)}
.vr-settings-ia-root .vr-settings-disclosure:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.vr-settings-ia-root .vr-settings-disclosure::-webkit-details-marker{display:none}
.vr-settings-ia-root .vr-settings-disclosure::marker{content:""}
.vr-settings-ia-root .vr-settings-disclosure::before{content:"";box-sizing:border-box;width:7px;height:7px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(-45deg);flex:none;margin-left:3px}
.vr-settings-ia-root details[open]>.vr-settings-disclosure::before,.vr-settings-ia-root .vr-settings-disclosure[aria-expanded="true"]::before{transform:rotate(45deg)}
.vr-settings-ia-root .vr-ia-save-dock{position:sticky;bottom:0;z-index:6;box-sizing:border-box;margin-top:12px;padding:8px 12px;border:1px solid var(--vr-solid-line);border-radius:8px 8px 0 0;background:var(--vr-solid-panel,#fff);color:var(--vr-solid-text,#202124);box-shadow:0 -4px 16px #0002;max-height:40vh;overflow:auto}
.vr-settings-ia-root .vr-ia-save-dock .vr-ia-card-footer{align-items:center;flex-direction:row;justify-content:flex-end;gap:8px;flex-wrap:wrap;padding:6px 0;border-top:1px solid var(--vr-solid-line)}
.vr-settings-ia-root .vr-ia-save-dock .vr-ia-card-footer:first-child{border-top:0}
.vr-settings-ia-root .vr-ia-save-dock .vr-ia-save-section{font-size:12px;line-height:18px;flex:none;color:var(--vr-solid-text)}
.vr-settings-ia-root .vr-ia-save-dock .vr-ia-save-actions{width:auto;margin-left:auto;justify-content:flex-end}
.vr-settings-ia-root .vr-ia-save-dock .vr-hint{color:var(--vr-solid-muted)}
.vr-settings-ia-root .vr-owned-routing-group{margin:10px 0}
.vr-settings-ia-root .vr-owned-capability-table{width:100%;border-collapse:collapse;font-size:12px;margin:10px 0}
.vr-settings-ia-root .vr-owned-capability-table td,.vr-settings-ia-root .vr-owned-capability-table th{padding:6px 4px;text-align:left;border-bottom:1px solid var(--dsw-alias-border-l2)}
`
  document.head.appendChild(style)
  return () => style.remove()
}
