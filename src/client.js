window.__ModuleLoader__.load({
  id: '@nakiripolaris/dsh-vision-router',
  factory(require) {
    const { createElement: h, Fragment: ReactFragment, useState, useEffect, useRef } = require('react')
    const id = 'vision-router'
    function stableIdHash(value) {
      var text = String(value || '')
      var hash = 2166136261
      for (var i = 0; i < text.length; i++) {
        hash ^= text.charCodeAt(i)
        hash = Math.imul(hash, 16777619) >>> 0
      }
      return hash >>> 0
    }

    function settingsSectionOrder(slots, id) {
      // Keep third-party settings in a dedicated high-order band, after DSH's
      // built-in General / Models / Plugins / Agent Presets rows. The full
      // stable 32-bit plugin-id hash makes an accidental same-order tie between
      // independent plugins extremely unlikely. If an already-registered plugin
      // still occupies that exact value, walk forward deterministically until a
      // free order is found. DSH currently sorts settings rows by numeric order
      // only, so this is the strongest conflict avoidance available to a plugin.
      var order = 1000000 + stableIdHash(id)
      try {
        if (!slots || typeof slots.entries !== 'function') return order
        var used = new Set()
        var entries = slots.entries('settings.section')
        if (entries && typeof entries[Symbol.iterator] === 'function') {
          Array.from(entries).forEach(function (entry) {
            var options = entry && entry.options
            if (!options || options.id === id || !Number.isFinite(options.order)) return
            used.add(options.order)
          })
        }
        while (used.has(order)) order += 1
      } catch (_) {}
      return order
    }

    const {
      Button,
      Menu,
      SettingsForm,
      SettingsValueField,
      Switch,
      SegmentedControl,
      Modal,
      Tag,
      IconEyeOutlineRegular,

      IconChevronRightOutlineRegular,
      IconChevronDownOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives')

    const tx = (cn, en) => (document.documentElement.lang.toLowerCase().startsWith('zh') ? cn : en)
    const div = (className, ...children) => h('div', { className }, ...children)
    const hint = (text) => h('p', { className: 'vr-hint' }, text)
    const button = (label, onClick, disabled, variant = 'outline') =>
      h(Button, { size: 'sm', variant, disabled, onClick }, label)

    const local = (url) => ['127.0.0.1', '[::1]'].includes(url.hostname)
    const enabled = (value) => value.enabled && value.tool !== false
    function form(value) {
      return {
        model: value.model,
        provider: value.provider || '',
        binding: value.binding || '',
        enabled: enabled(value),
        localOnlyVision: value.localOnlyVision,
        seconds: String(value.timeoutMs / 1000),
        desktopScreenshot: value.desktopScreenshot,
        mode: value.mode,
        depth: value.depth,
        guidance: value.guidance,
        limit: String(value.limit),
      }
    }
    function route(state, catalog) {
      return catalog.models.find(
        (m) => m.binding === state.binding && m.provider === state.provider && m.model === state.model,
      )
    }
    function status(value) {
      if (!value.model) return tx('未配置', 'Not configured')
      const chosen = value.provider ? route(value, value.catalog) : value
      if (!chosen) return tx('请重新选择模型', 'Select again')
      if (!enabled(value)) return tx('已暂停', 'Paused')
      if (value.localOnlyVision && !local(new URL(chosen.endpoint)))
        return tx('已拦截远程请求', 'Remote blocked')
      return tx('已启用', 'Enabled')
    }
    function Settings({ connection }) {
      const [saved, setSaved] = useState(null)
      const [draft, setDraft] = useState(null)
      const [busy, setBusy] = useState('')
      const [modal, setModal] = useState(null)
      const [advanced, setAdvanced] = useState(false)
      const [message, notify] = useState(null)
      const [diagnostics, setDiagnostics] = useState(false)
      const [query, setQuery] = useState('')
      const [showReport, setReport] = useState(false)
      const lock = useRef(null)
      const ticket = useRef(null)
      const rpc = (action, data = {}) => connection.rpc.call('/polaris-vision-router', action, data)
      function cancel() {
        const token = ticket.current
        ticket.current = null
        if (token) void rpc('cancelTest', { token }).catch(() => {})
      }
      function close() {
        cancel()
        setModal(null)
      }
      function change(patch) {
        close()
        notify(null)
        setDraft((prev) => ({ ...prev, ...patch }))
      }
      async function run(action, input) {
        if (lock.current) return
        const request = {}
        lock.current = request
        setBusy(action)
        notify(null)
        try {
          const result = await rpc(action === 'refresh' ? 'get' : action, input)
          if (lock.current !== request) {
            if (action === 'prepareTest' && result.ok)
              void rpc('cancelTest', { token: result.value.token }).catch(() => {})
            return
          }
          if (action === 'confirmTest')
            setSaved((s) => ({
              ...s,
              lastTest: {
                binding: draft.binding || undefined,
                model: draft.model,
                time: Date.now(),
                ok: result.ok,
                elapsedMs: result.value?.elapsedMs,
              },
            }))
          if (!result.ok) {
            notify({ error: true, text: result.error })
            return
          }
          const value = result.value
          if (action === 'refresh') {
            setSaved((s) => ({
              ...s,
              catalog: value.catalog,
              writable: value.writable,
              lastTest: value.lastTest,
            }))
            notify({ text: tx('已刷新本机目录', 'Local catalog updated') })
          } else if (action === 'prepareTest') {
            ticket.current = value.token
            setModal(value)
          } else if (action === 'confirmTest') {
            notify({
              text:
                tx('文本连接测试成功', 'Text request succeeded') +
                ' · ' +
                value.elapsedMs +
                ' ms · ' +
                tx('未验证图片能力', 'Image support not tested'),
            })
          } else {
            setSaved(value)
            setDraft(form(value))
            if (action === 'save') notify({ text: tx('已保存到本机', 'Saved locally') })
          }
        } catch {
          if (lock.current === request)
            notify({
              error: true,
              text: tx('无法连接 DSH，请重新打开设置。', 'Could not reach DSH. Reopen settings.'),
            })
        } finally {
          if (lock.current === request) {
            lock.current = null
            setBusy('')
          }
        }
      }
      useEffect(() => {
        setSaved(null)
        setDraft(null)
        setModal(null)
        void run('get')
        return () => {
          lock.current = null
          cancel()
        }
      }, [connection])
      const feedback =
        message &&
        h(
          'p',
          { role: message.error ? 'alert' : 'status', className: message.error ? 'vr-error' : 'vr-feedback' },
          message.text,
        )
      if (!saved || !draft)
        return div(
          'vr-settings',
          feedback || hint(tx('正在加载设置…', 'Loading…')),
          message && button(tx('重新加载', 'Reload'), () => run('get'), !!busy),
        )

      const exists = !!saved.model
      const disabled = !!busy || !saved.writable
      const original = form(saved)
      const dirty = Object.keys(original).some((k) => original[k] !== draft[k])
      const legacy = !draft.provider && draft.model && saved.endpoint
      const chosen = legacy ? saved : route(draft, saved.catalog)
      const url = chosen && new URL(chosen.endpoint)
      const remote = url && !local(url)
      const blocked = remote && draft.localOnlyVision
      const testBlocked = remote && (saved.localOnlyVision || draft.localOnlyVision)
      const seconds = Number(draft.seconds),
        timeoutMs = Math.round(seconds * 1000)
      const badTime = !(seconds >= 1 && seconds <= 600 && Math.abs(seconds * 1000 - timeoutMs) < 1e-7)
      const badLimit = !/^(0|[1-9]\d?|100)$/.test(draft.limit)
      const badGuide = draft.guidance.length > 500
      const invalid = !chosen || badTime || badLimit || badGuide
      function payload(active) {
        const { seconds, limit, ...rest } = draft
        return {
          ...rest,
          revision: saved.revision,
          enabled: active,
          tool: true,
          timeoutMs,
          limit: Number(limit),
          ...(legacy ? { endpoint: saved.endpoint, apiKey: '', keepKey: saved.hasKey } : {}),
        }
      }
      function save(active) {
        if (!invalid && !disabled) void run('save', payload(active))
      }
      function startTest(event) {
        if (!event?.isTrusted || disabled || invalid || testBlocked || modal) return
        void run('prepareTest', payload(true))
      }
      function confirmTest(event) {
        if (
          !event?.isTrusted ||
          disabled ||
          invalid ||
          testBlocked ||
          !ticket.current ||
          ticket.current !== modal?.token
        )
          return
        const token = ticket.current
        ticket.current = null
        setModal(null)
        void run('confirmTest', { token, confirmed: true })
      }
      function remove() {
        setModal(null)
        void run('save', {
          revision: saved.revision,
          enabled: false,
          tool: true,
          model: '',
          endpoint: '',
          apiKey: '',
          timeoutMs: saved.timeoutMs,
          localOnlyVision: saved.localOnlyVision,
        })
      }
      function field(key, label, error, placeholder) {
        const initial = { limit: '0', seconds: '60', guidance: '' }[key]
        return h(SettingsValueField, {
          id: 'vr-' + key,
          label,
          placeholder,
          numeric: key !== 'guidance',
          text: draft[key],
          disabled,
          invalid: !!error,
          invalidLabel: error || '',
          overridden: draft[key] !== initial,
          overriddenLabel: tx('自定义', 'Custom'),
          resetLabel: tx('恢复默认', 'Reset'),
          onEdit: (value) => change({ [key]: value }),
          onReset: () => change({ [key]: initial }),
        })
      }
      function row(label, description, control) {
        return div('vr-row', div('vr-copy', h('span', null, label), description), control)
      }
      function segment(key, label, opts) {
        const id = 'vr-' + key,
          selected = id + '-' + draft[key]
        return row(
          label,
          h(
            'div',
            { id: selected + '-panel', role: 'tabpanel', 'aria-labelledby': selected },
            hint(opts.find((o) => o[0] === draft[key])[2]),
          ),
          h(SegmentedControl, {
            id,
            label,
            disabled,
            value: draft[key],
            options: opts.map(([value, label]) => ({ value, label })),
            onChange: (v) => change({ [key]: v }),
          }),
        )
      }
      function disclosure(label, open, set, id) {
        return h(
          Button,
          {
            size: 'sm',
            variant: 'ghost',
            'aria-expanded': open,
            'aria-controls': id,
            onClick: () => set(!open),
          },
          h(open ? IconChevronDownOutlineRegular : IconChevronRightOutlineRegular, { size: 14 }),
          label,
        )
      }
      function picker() {
        const search = query.trim().toLowerCase()
        const groups = new Map()
        for (const m of c.models) {
          if (![m.providerName, m.provider, m.model, m.name].join(' ').toLowerCase().includes(search))
            continue
          if (!groups.has(m.provider)) groups.set(m.provider, [])
          groups.get(m.provider).push(m)
        }
        const items = []
        for (const [provider, models] of groups) {
          const title = models[0].providerName
          items.push({
            type: 'label',
            id: 'group-' + provider,
            text: title === provider ? title : title + ' · ' + provider,
          })
          for (const m of models.sort((a, b) => Number(b.image) - Number(a.image))) {
            items.push({
              id: m.binding,
              label: h(
                'span',
                { className: 'vr-option', title: m.name + ' · ' + m.model },
                h('span', { className: 'vr-model-id' }, m.model),
                h(
                  'span',
                  { className: 'vr-capability' },
                  m.image ? tx('支持图片', 'Image') : tx('未声明', 'Unknown'),
                ),
              ),
            })
          }
        }
        const open = !!modal?.picker
        const text = chosen ? chosen.model : tx('选择模型', 'Select model')
        return h(Menu, {
          portal: true,
          autoFocus: true,
          minWidthFromAnchor: true,
          align: 'end',
          open,
          items,
          selectedId: draft.binding,
          maxVisibleRows: 9,
          listClassName: 'vr-menu',
          onClose: close,
          search: {
            label: tx('搜索供应商或模型', 'Search provider or model'),
            clearLabel: tx('清空', 'Clear'),
            value: query,
            onChange: setQuery,
            emptyMessage: c.models.length
              ? tx('没有匹配的模型', 'No matches')
              : tx('请先在 DSH 配置模型', 'Configure a model in DSH first'),
          },
          onSelect: (id) => {
            const m = c.models.find((m) => m.binding === id)
            if (m && !disabled) change({ provider: m.provider, model: m.model, binding: m.binding })
          },
          anchor: h(
            Button,
            {
              variant: 'outline',
              size: 'sm',
              disabled,
              'aria-haspopup': 'menu',
              'aria-expanded': open,
              title: text,
              onClick: () => {
                if (open) close()
                else {
                  setQuery('')
                  setModal({ picker: true })
                }
              },
            },
            h('span', { className: 'vr-selected' }, text),
            h(IconChevronDownOutlineRegular, { size: 12 }),
          ),
        })
      }
      function toggle(key, label, help) {
        return row(
          label,
          hint(help),
          h(Switch, { label, checked: draft[key], disabled, onChange: (state) => change({ [key]: state }) }),
        )
      }
      function confirmation() {
        if (!modal) return null
        if (modal.picker) return null
        const testing = !!modal.token
        return h(
          Modal,
          {
            open: true,
            onClose: close,
            closeLabel: tx('关闭', 'Close'),
            title: testing
              ? tx('确认测试连接？', 'Test this connection?')
              : tx('移除插件配置？', 'Clear plugin settings?'),
            footer: h(
              ReactFragment,
              null,
              h(
                Button,
                { size: 'sm', variant: 'outline', 'data-modal-autofocus': true, onClick: close },
                tx('取消', 'Cancel'),
              ),
              button(
                testing ? tx('确认并发送一次', 'Confirm and send once') : tx('确认移除', 'Remove'),
                testing ? confirmTest : remove,
                disabled,
                'primary',
              ),
            ),
          },
          testing
            ? div(
                'vr-confirm',
                h('strong', null, modal.endpoint),
                h(
                  'span',
                  null,
                  tx('模型 ', 'Model ') +
                    (modal.provider ? modal.provider + ' · ' : '') +
                    modal.model +
                    (modal.wireModel && modal.wireModel !== modal.model ? ' → ' + modal.wireModel : ''),
                ),
                h(
                  'span',
                  null,
                  tx('发送一条固定文本', 'Send one fixed text message') + ' “' + modal.prompt + '”',
                ),
                hint(
                  modal.hasKey
                    ? tx('将使用此模型配置的认证方式。', 'Uses the model’s authentication settings.')
                    : tx('不附带密钥。', 'No key attached.'),
                ),
                hint(
                  tx(
                    '不发送图片、对话或文件，不保存设置。请求可能产生费用。确认在 60 秒内有效。',
                    'No images, conversations or files. Settings stay unchanged. Charges may apply. Confirm within 60 seconds.',
                  ),
                ),
              )
            : hint(
                tx(
                  '识图将停止，本页未保存的修改也会放弃。',
                  'Vision will stop. Unsaved edits will be discarded.',
                ),
              ),
        )
      }
      const testLabel = busy === 'confirmTest' ? tx('测试中…', 'Testing…') : tx('测试连接', 'Test connection')
      const saveLabel =
        busy === 'save'
          ? tx('保存中…', 'Saving…')
          : exists
            ? tx('保存修改', 'Save changes')
            : tx('保存并启用', 'Save and enable')
      const { catalog: c, lastTest: t } = saved
      const modelTest = t && t.binding === saved.binding && t.model === saved.model
      const yn = (v) => (v ? tx('已开启', 'On') : tx('已关闭', 'Off'))
      const rows = [
        ['Vision Router', saved.version],
        [
          tx('设置协议', 'Settings RPC'),
          saved.writable ? tx('正常 · 可写', 'Writable') : tx('只读', 'Read only'),
        ],
        [
          tx('模型目录', 'Model catalog'),
          c.providers +
            tx(' 个供应商 · ', ' providers · ') +
            c.models.length +
            tx(' 个可选模型', ' selectable models'),
        ],
        [
          tx('图片能力元数据', 'Image metadata'),
          c.models.length -
            c.text +
            tx(' 个支持图片 · ', ' image-capable · ') +
            c.text +
            tx(' 个未声明图片 · ', ' without image input · ') +
            c.unsupported +
            tx(' 项不支持 · ', ' unsupported · ') +
            c.errors +
            tx(' 项异常', ' errors'),
        ],
        [tx('生效配置', 'Saved settings'), status(saved)],
        [
          tx('识图模型', 'Vision model'),
          saved.model ? (saved.provider || tx('旧配置', 'Legacy')) + ' · ' + saved.model : '—',
        ],
        [
          tx('文本连接', 'Text test'),
          modelTest
            ? (t.ok ? tx('成功', 'Passed') + ' · ' + t.elapsedMs + ' ms' : tx('失败', 'Failed')) +
              ' · ' +
              new Date(t.time).toLocaleTimeString()
            : tx('未检测', 'Not tested'),
        ],
        [tx('仅允许本机识图', 'Local only'), yn(saved.localOnlyVision)],
        [tx('桌面截图', 'Desktop capture'), yn(saved.desktopScreenshot)],
        [tx('超时', 'Timeout'), saved.timeoutMs / 1000 + ' s'],
        [
          tx('识图结果去向', 'Results sent to'),
          tx('当前聊天模型（可能为云端）', 'Current chat model (may be remote)'),
        ],
      ]
      const report = rows.map(([k, v]) => k + '  ' + v).join('\n')
      async function copy() {
        try {
          await navigator.clipboard.writeText(report)
          notify({ text: tx('诊断信息已复制', 'Diagnostics copied') })
        } catch {
          setReport(true)
          notify({ error: true, text: tx('请在下方手动复制。', 'Copy the report below.') })
        }
      }
      const available =
        tx('共 ', '') +
        c.models.length +
        tx(' 个模型，', ' models, ') +
        (c.models.length - c.text) +
        tx(' 个声明支持图片', ' with image input')
      const selection = chosen
        ? (legacy ? tx('旧配置', 'Legacy') : chosen.providerName) +
          ' · ' +
          (local(url) ? tx('本机', 'Local') : tx('远程', 'Remote')) +
          ' · ' +
          url.host
        : available
      const caption = blocked
        ? tx('仅允许本机识图已拦截远程模型。', 'Local only blocks this model.')
        : testBlocked
          ? tx('需先保存关闭本机限制，才能测试远程模型。', 'Save the policy change before testing.')
          : chosen?.image === false
            ? tx('该模型未声明图片输入，可能无法识图。', 'Image support is unconfirmed.')
            : draft.model && !chosen
              ? tx('模型或地址已变更，请重新选择。', 'Model or address changed. Select again.')
              : !c.models.length
                ? tx('请先在 DSH 模型设置中配置模型。', 'Configure a model in DSH first.')
                : null
      return div(
        'vr-settings',
        div(
          'vr-head',
          h('h2', null, 'Vision Router'),
          h(Tag, { tone: enabled(saved) && saved.model ? 'info' : 'neutral' }, status(saved)),
        ),
        saved.invalid &&
          hint(
            tx(
              '原配置读取失败，已停用。保存将替换原文件。',
              'Invalid settings. Saving replaces the original file.',
            ),
          ),
        div(
          'vr-group',
          div(
            'vr-head',
            h('h3', null, tx('模型', 'Model')),
            button(tx('刷新模型', 'Refresh models'), () => run('refresh'), !!busy, 'ghost'),
          ),
          div(
            'vr-card',
            row(tx('识图模型', 'Vision model'), hint(selection), picker()),
            caption && hint(caption),
            saved.endpoint &&
              hint(
                tx(
                  '保存 DSH 模型后将清除旧接口和密钥。',
                  'Saving a DSH model clears the previous endpoint and key.',
                ),
              ),
            exists &&
              toggle(
                'enabled',
                tx('启用识图', 'Enable vision'),
                tx('暂停后保留模型和偏好。', 'Pausing keeps your preferences.'),
              ),
            hint(
              tx(
                '纯文本主模型请在会话的模型菜单选择「Vision Router · 纯文本识图」下的「+ 识图」版本。',
                'For text-only chat, choose the + 识图 variant under Vision Router in the chat model menu.',
              ),
            ),
            row(
              tx('连接测试', 'Connection test'),
              hint(
                tx(
                  '确认后只发送一条固定文本。每次发送图片都需另行批准。',
                  'One fixed text message after confirmation. Images require separate approval.',
                ),
              ),
              button(testLabel, startTest, (disabled && busy !== 'prepareTest') || invalid || testBlocked),
            ),
            feedback,
          ),
        ),
        div(
          'vr-group',
          h('h3', null, tx('识图策略', 'Vision strategy')),
          div(
            'vr-card',
            segment('mode', tx('查证方式', 'Verification'), [
              [
                'demand',
                tx('按需识图', 'On demand'),
                tx('根据当前问题查看图片，按需继续查证。', 'Answer the current question directly.'),
              ],
              [
                'deep',
                tx('深度识图', 'In depth'),
                tx(
                  '在一次请求中先看整体，再逐项查证。后续追问仍需逐次批准。',
                  'Survey the image and verify details in one request. Follow-ups need approval.',
                ),
              ],
            ]),
            segment('depth', tx('看图深度', 'Detail'), [
              ['quick', tx('快速', 'Quick'), tx('优先整体判断，简洁回答。', 'Prioritize a quick overview.')],
              [
                'standard',
                tx('标准', 'Standard'),
                tx('根据问题判断需要核对的细节。', 'Check details as needed.'),
              ],
              [
                'careful',
                tx('细致', 'Careful'),
                tx('交叉核对局部细节，列出依据和不确定之处。', 'Cross-check details and report uncertainty.'),
              ],
            ]),
          ),
        ),
        div(
          'vr-card',
          div(
            'vr-fold',
            disclosure(tx('高级设置', 'Advanced'), advanced, setAdvanced, 'vr-advanced'),
            advanced &&
              h(
                'div',
                { className: 'vr-advanced', id: 'vr-advanced' },
                toggle(
                  'localOnlyVision',
                  tx('仅允许本机识图', 'Local only'),
                  tx('仅允许回环 IP，限制同时适用于测试连接。', 'Allow loopback IPs only, including tests.'),
                ),
                saved.screenshotSupported
                  ? toggle(
                      'desktopScreenshot',
                      tx('桌面截图', 'Desktop capture'),
                      tx(
                        '允许调用截图工具。批准后手动框选，发送前再次询问。',
                        'Approve a screen selection, then approve sending it.',
                      ),
                    )
                  : hint(tx('选区截图仅支持 macOS。', 'Screen selection requires macOS.')),
                field(
                  'guidance',
                  tx('自定义识图引导', 'Custom guidance'),
                  badGuide && tx('引导最多 500 字。', 'Maximum 500 characters.'),
                  tx('可选，例如重点核对表格合计', 'Optional instructions for the vision model'),
                ),
                div(
                  'vr-limits',
                  field(
                    'limit',
                    tx('每轮查证上限（0 不限）', 'Checks per turn (0 unlimited)'),
                    badLimit && tx('请输入 0–100 的整数。', 'Enter 0–100.'),
                  ),
                  field(
                    'seconds',
                    tx('单次超时（秒）', 'Timeout (seconds)'),
                    badTime && tx('请输入 1–600 秒。', 'Enter 1–600 seconds.'),
                  ),
                ),
                exists &&
                  div(
                    'vr-row',
                    button(
                      tx('移除配置', 'Remove configuration'),
                      () => setModal({ remove: true }),
                      disabled,
                      'ghost',
                    ),
                  ),
              ),
          ),
          div(
            'vr-fold',
            disclosure(tx('诊断', 'Diagnostics'), diagnostics, setDiagnostics, 'vr-diag'),
            diagnostics &&
              h(
                'div',
                { id: 'vr-diag', className: 'vr-advanced' },
                hint(
                  tx(
                    '只显示已保存配置和本机状态，重新检测不会联网。',
                    'Saved settings and local state only. Refresh is offline.',
                  ),
                ),
                ...rows.map(([label, value]) =>
                  h('div', { className: 'vr-row', key: label }, hint(label), h('span', null, value)),
                ),
                div(
                  'vr-actions',
                  button(tx('重新检测模型', 'Refresh catalog'), () => run('refresh'), !!busy),
                  button(tx('复制诊断信息', 'Copy diagnostics'), copy, false),
                  button(tx('查看诊断信息', 'Show report'), () => setReport(!showReport), false, 'ghost'),
                ),
                showReport && h('pre', { style: { whiteSpace: 'pre-wrap', userSelect: 'text' } }, report),
              ),
          ),
        ),
        div(
          'vr-footer',
          h(SettingsForm, {
            flushStart: true,
            labels: {
              save: saveLabel,
              saving: tx('保存中…', 'Saving…'),
              unavailable: '',
              readOnly: tx('当前设置只读。', 'Read only.'),
              saveFailed: tx('保存失败', 'Save failed'),
            },
            state: {
              available: true,
              writable: saved.writable,
              dirty,
              invalid: !!(disabled || invalid || (!exists && blocked)),
              saving: busy === 'save',
              failed: false,
            },
            onSave: () => save(exists ? draft.enabled : true),
            onDiscard: cancel,
          }),
          div(
            'vr-actions',
            !exists && button(tx('仅保存', 'Save only'), () => save(false), disabled || invalid),
            dirty && button(tx('放弃修改', 'Discard'), () => change(original), !!busy, 'ghost'),
            dirty && hint(tx('尚未保存', 'Unsaved')),
          ),
        ),
        confirmation(),
      )
    }
    return {
      inject: ['slots', 'connection'],
      apply(ctx) {
        // Keep credentials, pending edits and one-use test approvals in a single editor.
        ctx.inject?.(['settingsNavigation'], (scope) => {
          scope.effect(() =>
            scope.slots.inject('plugins.bundle.config', function* () {
              yield scope.slots.register(
                { name: 'plugins.bundle.config', key: '@nakiripolaris/dsh-vision-router' },
                () => div(
                  'vr-settings',
                  div('vr-head',
                    hint(tx('管理识图模型、识图策略和连接测试。', 'Manage the vision model, strategy and connection test.')),
                    button(tx('打开识图设置', 'Open vision settings'),
                      () => scope.settingsNavigation.open({ section: id }), false, 'primary'),
                  ),
                ),
              )
            }),
          )
        })
        ctx.effect(() =>
          ctx.slots.inject('settings.section', function* () {
            yield ctx.slots.register(
              {
                name: 'settings.section',
                id,
                order: settingsSectionOrder(ctx.slots, id),
                label: () => 'Vision Router',
                inject: () => ({ connection: ctx.connection }),
              },
              Settings,
            )
          }),
        )
        ctx.effect(() =>
          ctx.slots.inject('settings.section.icon', function* () {
            yield ctx.slots.register({ name: 'settings.section.icon', id }, IconEyeOutlineRegular)
          }),
        )
      },
    }
  },
  meta: () => ({ stylesheets: { 'src/client/settings.css': { text: settingsStyles } } }),
})

function settingsStyles() {
  return String.raw`
.vr-settings,.vr-group,.vr-confirm,.vr-copy,.vr-advanced{display:flex;flex-direction:column;min-width:0}
.vr-settings{color:var(--dsw-alias-label-primary);gap:16px;padding:4px 0;container-type:inline-size}
.vr-settings h2,.vr-settings h3{margin:0;font-weight:500}
.vr-settings h2{font-size:18px;line-height:28px}
.vr-settings h3{font-size:13px;line-height:22px}
.vr-settings .vr-group{gap:10px}
.vr-settings .vr-row,.vr-settings .vr-actions,.vr-settings .vr-head,.vr-settings .vr-footer{display:flex;align-items:center;flex-wrap:wrap;min-width:0;gap:8px}
.vr-settings .vr-head,.vr-settings .vr-row{justify-content:space-between}
.vr-settings .vr-card{min-width:0;border:var(--dsh-hairline-width) solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill);padding:0 16px}
.vr-settings .vr-row,.vr-settings .vr-fold{font-size:14px;line-height:20px;padding:12px 0;gap:16px;overflow-wrap:anywhere}
.vr-settings .vr-fold{padding:10px 0}
.vr-settings .vr-row+.vr-row,.vr-settings .vr-fold+.vr-fold{border-top:var(--dsh-hairline-width) solid var(--dsw-alias-border-l2)}
.vr-settings .vr-copy{gap:4px;flex:1 1 180px}
.vr-settings .vr-hint,.vr-confirm .vr-hint,.vr-settings .vr-feedback,.vr-settings .vr-error,.vr-capability{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;margin:0}
.vr-settings .vr-feedback,.vr-settings .vr-error,.vr-settings .vr-card>.vr-hint{padding-bottom:12px}
.vr-settings .vr-error{color:var(--dsw-alias-state-error-primary)}
.vr-settings .vr-feedback{color:var(--dsw-alias-label-primary)}
.vr-settings .vr-limits{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px}
.vr-settings .vr-limits>*{min-width:0}
.vr-settings .vr-advanced{padding:8px 0;gap:4px}
.vr-settings #vr-diag .vr-row{padding:8px 0;font-size:13px}
.vr-settings .vr-selected,.vr-model-id{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block;min-width:0}
.vr-settings .vr-selected{max-width:min(230px,52cqi)}
.vr-menu{width:min(380px,calc(100vw - 40px))}
.vr-option{display:flex;gap:16px;align-items:center;justify-content:space-between;max-width:100%;min-width:0;flex:1}
.vr-capability{flex:none}
.vr-settings .vr-actions{justify-content:flex-start}
.vr-settings .vr-footer{margin-top:-8px}
.vr-confirm{gap:10px;overflow-wrap:anywhere}
@container (max-width:410px){.vr-settings .vr-row{gap:8px}.vr-settings .vr-copy{flex-basis:140px}}
`
}
