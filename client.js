/**
 * Session Handoff — Client half.
 *
 * A status ring in the composer toolbar. It reads the host-owned
 * `sessionHandoffPressure` projection (wired by index.js) and explains, in
 * plain language, whether this conversation is still healthy or should hand
 * off. The primary action puts a handoff request into the composer and sends
 * it, so the model can decide the exact checkpoint itself.
 *
 * The panel and bundle settings share the Host's configuration form.
 */

window.__ModuleLoader__.load({
  id: 'dsh-handoff-session',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    // DSH's Cordis context proxy throws on any service read that was not
    // declared in `inject`; optional chaining cannot catch that. `ctx.get`
    // is the supported side-channel for optional services.
    const serviceOf = (ctx, name) => {
      try {
        if (typeof ctx.get === 'function') return ctx.get(name)
      } catch {}
      try {
        return ctx[name]
      } catch {
        return undefined
      }
    }

    const PROJECTION_KEY = 'sessionHandoffPressure'

    const DICT = {
      zh: {
        title: '会话交接',
        behavior: '交接方式',
        autoHandoff: '自动交接',
        autoHint: '关闭后仍可使用 /handoff 或面板中的「现在交接」。',
        autoOpenNewSession: '自动切换到新会话',
        openHint: '续接指令入队后自动打开新会话，包括使用 /handoff 时。',
        autoArchiveOldSession: '交接后自动归档旧会话',
        archiveHint: '新会话就绪后尝试归档。旧会话仍有待处理输入时不会归档。',
        language: '交接文档与续接指令语言',
        handoffDir: '交接目录',
        dirHint: '相对于会话工作目录，也可填写绝对路径。',
        template: '「现在交接」提示词',
        templateHint: '面板中为本设备设置的提示词优先。最多 4000 个字符。',
        thresholds: '压力阈值',
        turnsEnabled: '轮数阈值',
        stepsEnabled: '步数阈值',
        contextEnabled: '上下文阈值',
        outputTokensEnabled: '输出 Token 阈值',
        thresholdHint: '达到任一启用阈值就停止普通工作，最多用一次模型请求收尾。模型未交接时插件会接手。上下文占比填写大于 0、不超过 1 的数。',
        manual: '仅手动交接',
        manualDesc: '自动阈值交接已关闭。仍可在此交接或使用 /handoff。',
        metric: '指标',
        ratioLabel: '上下文占比',
        contextTokens: '上下文 Token 数',
        outputTokens: '累计输出 Token 数',
        coldCacheBoost: '缓存未命中时的增幅',
        cacheHint: '命中率越低，越早触发交接。设为 0 关闭，最大为 4。',
        fillGroup: '会话填充',
        sessionFillEnabled: '收尾时补足步数',
        fillHint: '本会话跨轮累计步数。正常收尾时若未达标，将自动补步，必要时在同一会话开启下一轮。每补一步都会额外请求模型，增加等待时间、Token 用量和费用。可随时停止。',
        sessionFillThreshold: '会话最低步数',
        badFillThreshold: '会话最低步数必须是 1 到 100 之间的整数。',
        sessionFillSubagents: '同时填充本地子代理',
        fillSubagentsHint: '每个子代理单独计步、单独产生费用，不计入从父会话继承的步数。',
        fillProgress: '本会话累计步数 / 最低步数',
        handoffInputBlocked: '请先发送或处理当前草稿、引用和附件；交接不会替换未发送的输入。',
        handoffInputUnavailable: '无法读取当前输入状态，交接已暂时禁用以保护草稿。',
        sessionEnabled: '启用本会话插件',
        sessionEnabledHint: '仅关闭当前会话，不修改全局插件设置；同时暂停本会话内容脱敏。',
        sessionDisabled: '本会话已关闭',
        sessionDisabledDesc: '本会话不会自动交接或进行会话填充。打开此开关后恢复。',
        sessionEnabledSaved: '已启用本会话',
        sessionDisabledSaved: '已关闭本会话',
        sessionToggleUnavailable: '当前设置不可写，无法切换本会话。',
        sessionToggleSaveFailed: '切换本会话失败，请重试。',
        sessionToggleSaving: '正在切换…',
        privacyGroup: '隐私保护',
        contentRedactionEnabled: '内容脱敏',
        redactionHint: '遮盖 pi-ai 外发消息、工具参数和结果文本中的常见密钥、凭据、邮箱、中国大陆手机号和身份证号。规则可能误报或漏报；不自动还原，工具调用可能失败。本地历史不变；未知适配器及 DeepSeek 官方直连不处理。',
        transcriptGroup: '会话转录',
        transcript: '另存可检索的转录',
        transcriptMaxChars: '转录字符上限',
        lengthHint: '10,000 至 2,000,000，超出时省略中间部分。',
        transcriptToolOutput: '包含工具结果',
        toolOutputHint: '关闭后，转录仍会记录工具调用参数。',
        transcriptReasoning: '包含推理内容',
        subagentGroup: '子智能体',
        subagents: '交接时的处理方式',
        off: '不记录',
        keep: '只记录，不打断',
        interrupt: '记录并请求打断',
        subagentTakeover: '为详情中的未完成任务生成接手提示词',
        subagentMaxItems: '直属子智能体详情上限',
        itemsHint: '范围 0 至 50。启用记录时，即使设为 0，各层未确认完成的任务也会列入索引。',
        subagentChars: '任务或进度摘录字符上限',
        excerptHint: '每项 200 至 8000 个字符。',
        settingsLoading: '正在读取设置…',
        settingsUnavailable: '无法读取设置，请确认会话交接组件已启用。',
        readOnly: '当前配置为只读。',
        badThreshold: '请检查阈值数值。',
        badDir: '请填写交接目录。',
        changedElsewhere: '配置已在其他地方更新。请放弃更改，按最新设置重新编辑。',
        saveFailed: '保存失败，未保存的修改已保留。请检查设置后重试。',
        discard: '放弃更改',
        saveChanges: '保存更改',
        saving: '正在保存…',
        saved: '已保存',
        unsaved: '有未保存的更改',
        inactiveEdits: '已关闭的选项只保留原值。要保存修改，请先重新启用。',
        subtitle: '长会话的健康检查',
        pressure: '会话压力',
        elevatedPressure: '压力偏高',
        cacheAdjusted: '缓存修正后',
        health: '健康',
        normal: '正常',
        required: '必须交接',
        normalDesc: '尚未达到交接阈值。',
        requiredDesc: '已达到阈值。停止普通工作，最多再用一次模型请求收尾，随后自动交接。',
        context: '上下文',
        turns: '轮数',
        steps: '步数',
        mode: '下个会话模式',
        modeInherit: '继承当前模式',
        modeHint: '新会话用这个模式启动',
        modeBroken: '（不可用）',
        modeDefault: '默认',
        modePrompt: '下个会话模式：{name}（agentPreset: "{id}"）。请在调用 session_handoff 时把 agentPreset 设为 "{id}"。',
        model: '下个会话模型',
        modelInherit: '继承当前模型',
        modelHint: '新会话用这个模型启动',
        modelNone: '暂无可用模型',
        modelPrompt: '下个会话模型：{model}。请在调用 session_handoff 时把 model 设为 "{model}"。',
        threshold: '交接阈值',
        step1: '写入交接文档',
        step2: '开启新会话',
        step3: '续接指令入队',
        later: '稍后',
        now: '现在交接',
        early: '提前交接',
        handoff: '交接中…',
        done: '已交接',
        doneDesc: '新会话已就绪。旧会话不再处理新工作，尚未消费的输入保留在旧会话。',
        failed: '交接失败',
        failedDesc: '请检查错误信息，解决后使用 /handoff 重试。',
        retry: '重试交接',
        waiting: '正在等待旧会话停止并准备续接。',
        openNew: '打开新会话',
        autoOpened: '已自动切换到新会话',
        sent: '已发送交接指令',
        noData: '等待会话数据…',
        open: '查看',
        close: '关闭',
        aria: '会话交接状态',
        note: '点击后会向当前会话发送交接请求。',
        unavailable: '当前会话不可输入，无法发起交接。',
        handoffPrompt: '当前会话交接状态：{level}（上下文 {pct}，{turn} 轮，{step} 步）。请执行会话交接：先完成当前安全收尾，写一份完整交接文档并调用 session_handoff 开启新会话。',
        promptTitle: '交接提示词',
        promptEdit: '编辑',
        promptCollapse: '收起',
        promptHint: '可用占位符：{level} 当前等级、{pct} 上下文占比、{turn} 轮数、{step} 步数。留空则用默认文案。',
        promptSourceDefault: '当前使用内置默认文案，点「编辑」可以改。',
        promptSourceCustom: '当前使用你自定义的文案（只保存在这台设备）。',
        promptSourceConfig: '当前使用插件配置里的文案，点「编辑」可在这台设备上覆盖。',
        promptSave: '保存',
        promptReset: '恢复默认',
      },
      en: {
        behavior: 'Handoff behavior',
        autoHandoff: 'Automatic handoff',
        autoHint: 'When off, you can still use /handoff or Hand off now.',
        autoOpenNewSession: 'Switch to the new session automatically',
        openHint: 'Open the new session once the continuation is queued, including after /handoff.',
        autoArchiveOldSession: 'Automatically archive the old session after handoff',
        archiveHint: 'Archive once the new session is ready, unless the old session has pending input.',
        language: 'Document and continuation language',
        handoffDir: 'Handoff directory',
        dirHint: 'Relative to the session working directory, or an absolute path.',
        template: 'Hand off now instruction',
        templateHint: 'A device-specific instruction in the panel takes priority. Up to 4,000 characters.',
        thresholds: 'Pressure thresholds',
        turnsEnabled: 'Turn threshold',
        stepsEnabled: 'Step threshold',
        contextEnabled: 'Context thresholds',
        outputTokensEnabled: 'Output token threshold',
        thresholdHint: 'Any enabled threshold stops ordinary work. The model gets at most one wrap-up request before the plugin takes over. Enter a context ratio above 0 and at most 1.',
        manual: 'Manual handoff only',
        manualDesc: 'Automatic threshold handoff is off. You can still hand off here or use /handoff.',
        metric: 'Metric',
        ratioLabel: 'Context ratio',
        contextTokens: 'Context tokens',
        outputTokens: 'Cumulative output tokens',
        coldCacheBoost: 'Cold cache boost',
        cacheHint: 'A lower hit rate raises pressure sooner. Set to 0 to disable. Maximum: 4.',
        fillGroup: 'Session fill',
        sessionFillEnabled: 'Fill missing steps at the end of a turn',
        fillHint: 'Steps count across turns in this session. If the model finishes normally below the target, filling continues automatically, starting another turn in the same session if needed. Each extra step makes another model request and adds time, tokens and cost. You can stop at any time.',
        sessionFillThreshold: 'Minimum steps per session',
        badFillThreshold: 'Minimum steps must be an integer from 1 to 100.',
        sessionFillSubagents: 'Include local subagents',
        fillSubagentsHint: 'Each subagent counts its own steps and incurs separate costs. Steps inherited from the parent do not count.',
        fillProgress: 'Steps in this session / minimum steps',
        handoffInputBlocked: 'Send or handle the current draft, references, and attachments first. Handoff will not replace unsent input.',
        handoffInputUnavailable: 'Current input state is unavailable. Handoff is disabled to protect your draft.',
        sessionEnabled: 'Enable this session',
        sessionEnabledHint: 'Only this session changes; the global setting is unchanged. Content redaction also pauses here.',
        sessionDisabled: 'Session plugin off',
        sessionDisabledDesc: 'Automatic handoff and session filling are paused for this session. Turn this on to resume.',
        sessionEnabledSaved: 'Session plugin enabled',
        sessionDisabledSaved: 'Session plugin disabled',
        sessionToggleUnavailable: 'Settings are read-only; this session cannot be toggled.',
        sessionToggleSaveFailed: 'Could not toggle this session. Try again.',
        sessionToggleSaving: 'Updating…',
        privacyGroup: 'Privacy',
        contentRedactionEnabled: 'Redact sensitive content',
        redactionHint: 'Mask common keys, credentials, emails, and mainland Chinese mobile and ID numbers in messages, tool arguments and results sent via the recognized pi-ai adapter. Rules may misidentify or miss data. Placeholders are not restored and may break tool calls. Local history stays unchanged; unknown adapters and direct DeepSeek requests are excluded.',
        transcriptGroup: 'Session transcript',
        transcript: 'Save a searchable transcript',
        transcriptMaxChars: 'Transcript character limit',
        lengthHint: '10,000 to 2,000,000. The middle is omitted if the limit is exceeded.',
        transcriptToolOutput: 'Include tool results',
        toolOutputHint: 'The transcript still records tool call arguments when this is off.',
        transcriptReasoning: 'Include reasoning',
        subagentGroup: 'Subagents',
        subagents: 'At handoff',
        off: 'Ignore',
        keep: 'Record only',
        interrupt: 'Record and request interruption',
        subagentTakeover: 'Write resume instructions for unfinished tasks with details',
        subagentMaxItems: 'Direct subagent detail limit',
        itemsHint: 'From 0 to 50. When recording is on, even 0 keeps an index of unconfirmed work at all depths.',
        subagentChars: 'Task or progress excerpt length',
        excerptHint: '200 to 8,000 characters per field.',
        settingsLoading: 'Loading settings…',
        settingsUnavailable: 'Settings unavailable. Check that the Session Handoff component is enabled.',
        readOnly: 'These settings are read-only.',
        badThreshold: 'Check the threshold values.',
        badDir: 'Enter a handoff directory.',
        changedElsewhere: 'Settings changed elsewhere. Discard changes to edit the latest values.',
        saveFailed: 'Could not save. Your edits are still here. Check the settings and try again.',
        discard: 'Discard changes',
        saveChanges: 'Save changes',
        saving: 'Saving…',
        saved: 'Saved',
        unsaved: 'Unsaved changes',
        inactiveEdits: 'Disabled settings keep their saved values. Re-enable them to save edits.',
        title: 'Session handoff',
        subtitle: 'A health check for long conversations',
        pressure: 'Session pressure',
        elevatedPressure: 'Elevated pressure',
        cacheAdjusted: 'Cache-adjusted',
        health: 'Healthy',
        normal: 'Normal',
        required: 'Handoff required',
        normalDesc: 'No handoff threshold has been reached.',
        requiredDesc: 'Threshold reached. Ordinary work stops. The model gets at most one request to wrap up before automatic handoff.',
        context: 'Context',
        turns: 'Turns',
        steps: 'Steps',
        mode: 'Next session mode',
        modeInherit: 'Inherit current mode',
        modeHint: 'The fresh session starts with this mode',
        modeBroken: ' (unavailable)',
        modeDefault: 'default',
        modePrompt: 'Next session mode: {name} (agentPreset: "{id}"). When calling session_handoff, set agentPreset to "{id}".',
        model: 'Next session model',
        modelInherit: 'Inherit current model',
        modelHint: 'The fresh session starts with this model',
        modelNone: 'No models available',
        modelPrompt: 'Next session model: {model}. When calling session_handoff, set model to "{model}".',
        threshold: 'Handoff threshold',
        step1: 'Write the handoff',
        step2: 'Open a fresh session',
        step3: 'Queue the continuation',
        later: 'Later',
        now: 'Hand off now',
        early: 'Hand off early',
        handoff: 'Handing off…',
        done: 'Handed off',
        doneDesc: 'The new session is ready. The old session no longer runs work and retains any unread input.',
        failed: 'Handoff failed',
        failedDesc: 'Check the error, resolve it, then retry with /handoff.',
        retry: 'Retry handoff',
        waiting: 'Waiting for the old session to stop and the continuation to be queued.',
        openNew: 'Open new session',
        autoOpened: 'Switched to the new session',
        sent: 'Handoff request sent',
        noData: 'Waiting for session data…',
        open: 'Details',
        close: 'Close',
        aria: 'Session handoff status',
        note: 'Click to send a handoff request to this session.',
        unavailable: 'This session cannot accept input right now.',
        handoffPrompt: 'Current handoff status: {level} (context {pct}, {turn} turns, {step} steps). Safely wrap up the current work, write a complete handoff, and call session_handoff to open a fresh session.',
        promptTitle: 'Handoff instruction',
        promptEdit: 'Edit',
        promptCollapse: 'Close',
        promptHint: 'Placeholders: {level}, {pct}, {turn}, {step}. Leave it empty to use the built-in wording.',
        promptSourceDefault: 'Using the built-in wording. Edit it to make the request your own.',
        promptSourceCustom: 'Using your custom wording (saved on this device only).',
        promptSourceConfig: 'Using the wording from the plugin config. Edit it to override on this device.',
        promptSave: 'Save',
        promptReset: 'Reset',
      },
    }

    const metrics = [
      ['turns', 'turns', 'turnsThreshold', 'turnsEnabled'], ['steps', 'steps', 'stepsThreshold', 'stepsEnabled'],
      ['context', 'ratioLabel', 'contextThreshold', 'contextEnabled'], ['contextTokens', 'contextTokens', 'contextTokensThreshold', 'contextEnabled'],
      ['outputTokens', 'outputTokens', 'outputTokensThreshold', 'outputTokensEnabled'],
    ]

    function HandoffSettings({ form, t }) {
      const current = React.useSyncExternalStore(
        React.useCallback(listener => form.subscribe(listener), [form]),
        () => form.getSnapshot(),
      )
      const [draft, setDraft] = React.useState(null)
      const [status, setStatus] = React.useState('')
      if (current.status !== 'ready') {
        return h('p', { role: 'status' }, t(current.status === 'loading' ? 'settingsLoading' : 'settingsUnavailable'))
      }

      // Fence the whole edit against the revision the user actually saw.
      const base = draft?.base ?? current
      const saved = { turnsEnabled: true, stepsEnabled: true, contextEnabled: true, turnsThreshold: 30, stepsThreshold: 900, contextThreshold: 0.85, contextTokensThreshold: 160000, coldCacheBoost: 0.5,
        outputTokensEnabled: true, outputTokensThreshold: 60000,
        sessionFillEnabled: false, sessionFillThreshold: 20, sessionFillSubagents: false, contentRedactionEnabled: false, ...base.value }
      for (const [id, , field] of metrics) {
        if (id === 'outputTokens') continue
        saved[field] = base.value[field] ?? base.value[`${id}Urgent`] ?? saved[field]
      }
      const changes = draft?.changes ?? {}
      const values = { ...saved, ...changes }
      // Keep hidden drafts for re-enabling before save, but show and retain the saved numbers while off.
      const inactive = new Set()
      for (const [, , field, toggle] of metrics) if (!values[toggle]) inactive.add(field)
      if (!values.contextEnabled) inactive.add('coldCacheBoost')
      if (!values.sessionFillEnabled) {
        inactive.add('sessionFillThreshold')
        inactive.add('sessionFillSubagents')
      }
      const entries = Object.entries(changes)
      const edits = entries.filter(([key]) => !inactive.has(key))
      const busy = status === 'saving'
      const conflict = current.revision !== base.revision && !busy
      function change(key, value) {
        const next = { ...changes, [key]: value }
        if (saved[key] === value) delete next[key]
        setDraft(Object.keys(next).length ? { base, changes: next } : null)
        setStatus('')
      }
      const badThreshold = metrics.some(([id, , key, toggle]) => values[toggle] &&
        (!Number.isFinite(values[key]) || values[key] <= 0 || (id === 'context' ? values[key] > 1 : !Number.isInteger(values[key])))) ||
        values.contextEnabled && (!Number.isFinite(values.coldCacheBoost) || values.coldCacheBoost < 0 || values.coldCacheBoost > 4)
      const badFillThreshold = values.sessionFillEnabled &&
        (!Number.isInteger(values.sessionFillThreshold) || values.sessionFillThreshold < 1 || values.sessionFillThreshold > 100)
      const error = conflict ? 'changedElsewhere' : !values.handoffDir.trim() ? 'badDir'
        : badThreshold ? 'badThreshold' : badFillThreshold ? 'badFillThreshold' : ''
      const disabled = !current.writable || busy
      async function save(event) {
        event.preventDefault()
        if (!edits.length || error || disabled) return
        setStatus('saving')
        const ops = edits.map(([key, value]) => ({ op: 'set', path: [key], value }))
        try {
          if (await form.mutate(ops, base.revision)) {
            setDraft(null)
            setStatus('saved')
          } else setStatus('saveFailed')
        } catch {
          setStatus('saveFailed')
        }
      }

      const number = (key, min, max, step = 1, label = t(key)) => h('input', {
        name: key, type: 'number', min, max, step, 'aria-label': label,
        disabled: inactive.has(key), required: !inactive.has(key), value: inactive.has(key) ? saved[key] : values[key],
        onChange: e => change(key, e.target.value === '' ? '' : e.target.valueAsNumber),
      })
      const select = (key, options) => h('select', {
        name: key, value: values[key], onChange: e => change(key, e.target.value),
      }, options.map(([value, label]) => h('option', { key: value, value }, label)))
      const row = (key, control, hint, stacked = false) => h('label', { className: stacked ? 'hs-row hs-stack' : 'hs-row' },
        h('span', null, t(key), hint && h('small', null, t(hint))), control)
      const toggle = (key, hint) => {
        const checked = inactive.has(key) ? saved[key] : values[key]
        return row(key, h('input', {
          name: key, type: 'checkbox', role: 'switch', checked, 'aria-checked': checked, disabled: inactive.has(key),
          onChange: e => change(key, e.target.checked),
        }), hint)
      }
      const section = (key, ...children) => h('section', null, h('h3', null, t(key)), h('div', { className: 'hs-card' }, ...children))
      const draftMessage = edits.length < entries.length ? 'inactiveEdits' : 'unsaved'
      const message = !current.writable ? 'readOnly' : error || status || (draft ? draftMessage : '')
      return h('form', { className: 'dsh-handoff-settings', onSubmit: save },
        h('style', null, SETTINGS_CSS),
        h('fieldset', { disabled },
          section('behavior',
            toggle('autoHandoff', 'autoHint'), toggle('autoOpenNewSession', 'openHint'),
            toggle('autoArchiveOldSession', 'archiveHint'),
            row('language', select('language', [['zh', '中文'], ['en', 'English']])),
            row('handoffDir', h('input', { type: 'text', name: 'handoffDir', value: values.handoffDir, required: true,
              onChange: e => change('handoffDir', e.target.value) }), 'dirHint'),
            row('template', h('textarea', { name: 'handoffPrompt', rows: 3, maxLength: 4000, value: values.handoffPrompt,
              placeholder: t('promptHint'), onChange: e => change('handoffPrompt', e.target.value) }), 'templateHint', true)),
          section('thresholds',
            toggle('turnsEnabled'), toggle('stepsEnabled'), toggle('contextEnabled'), toggle('outputTokensEnabled'),
            h('div', { className: 'hs-metrics' },
              h('small', null, t('thresholdHint')),
              h('table', { 'aria-label': t('thresholds') },
                  h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('metric')), h('th', { scope: 'col' }, t('threshold')))),
                  h('tbody', null, metrics.map(([key, metric, field]) => h('tr', { key },
                    h('th', { scope: 'row' }, t(metric)),
                    h('td', null, number(field, key === 'context' ? 0 : 1, key === 'context' ? 1 : undefined, key === 'context' ? 'any' : 1, `${t(metric)} · ${t('threshold')}`))))))),
            row('coldCacheBoost', number('coldCacheBoost', 0, 4, 'any'), 'cacheHint')),
          section('fillGroup',
            toggle('sessionFillEnabled', 'fillHint'),
            row('sessionFillThreshold', number('sessionFillThreshold', 1, 100)),
            toggle('sessionFillSubagents', 'fillSubagentsHint')),
          section('privacyGroup', toggle('contentRedactionEnabled', 'redactionHint')),
          section('transcriptGroup',
            toggle('transcript'),
            row('transcriptMaxChars', number('transcriptMaxChars', 10000, 2000000), 'lengthHint'),
            toggle('transcriptToolOutput', 'toolOutputHint'), toggle('transcriptReasoning')),
          section('subagentGroup',
            row('subagents', select('subagents', ['off', 'keep', 'interrupt'].map(key => [key, t(key)]))),
            toggle('subagentTakeover'),
            row('subagentMaxItems', number('subagentMaxItems', 0, 50), 'itemsHint'),
            row('subagentChars', number('subagentChars', 200, 8000), 'excerptHint'))),
        h('div', { className: 'hs-actions' },
          h('small', { role: error || status === 'saveFailed' ? 'alert' : 'status' },
            message && t(message)),
          h('button', { type: 'button', disabled: busy || !draft, onClick: () => { setDraft(null); setStatus('') } }, t('discard')),
          h('button', { type: 'submit', disabled: disabled || !edits.length || !!error }, t('saveChanges'))))
    }

    const SETTINGS_CSS = `
      .dsh-handoff-settings {
        --hs-line: var(--dsw-alias-border-l1);
        --hs-text: var(--dsw-alias-label-primary);
        --hs-surface: var(--dsw-alias-bg-base);
        container-type: inline-size; color: var(--hs-text); font-size: 14px; line-height: 1.5;
      }
      .dsh-handoff-settings fieldset { border: 0; min-width: 0; padding: 0; margin: 0; }
      .dsh-handoff-settings h3 { font-size: 15px; font-weight: 600; margin: 20px 0 10px; }
      .dsh-handoff-settings .hs-card { border: 1px solid var(--hs-line); border-radius: 14px; padding: 0 18px; }
      .dsh-handoff-settings .hs-card > * + * { border-top: 1px solid var(--hs-line); }
      .dsh-handoff-settings .hs-row { display: flex; align-items: center; justify-content: space-between; gap: 18px; padding: 14px 0; }
      .dsh-handoff-settings .hs-stack { display: grid; grid-template-columns: minmax(0,1fr); gap: 8px; }
      .dsh-handoff-settings small { display: block; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); }
      .dsh-handoff-settings span small { margin-top: 3px; }
      .dsh-handoff-settings :is(input,select,textarea,button) {
        font: inherit; color: inherit; background: var(--hs-surface); box-sizing: border-box;
        border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; min-width: 0; padding: 6px 10px; margin: 0;
      }
      .dsh-handoff-settings :focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .dsh-handoff-settings :is(select,button,input[type=checkbox]) { cursor: pointer; }
      .dsh-handoff-settings :disabled:not(fieldset) { cursor: default; opacity: .55; }
      .dsh-handoff-settings input[type=checkbox] {
        appearance: none; padding: 3px; border: 0; flex: none; width: 36px; height: 22px;
        border-radius: 20px; background: var(--dsw-alias-state-idle-primary);
      }
      .dsh-handoff-settings input[type=checkbox]::before {
        content: ''; display: block; width: 16px; height: 16px; border-radius: 50%; background: var(--hs-surface);
      }
      .dsh-handoff-settings input[type=checkbox]:checked { background: var(--dsw-alias-brand-primary); }
      .dsh-handoff-settings input[type=checkbox]:checked::before { transform: translateX(14px); }
      .dsh-handoff-settings input[type=number] { width: 120px; font-variant-numeric: tabular-nums; }
      .dsh-handoff-settings input[type=text] { width: 46%; }
      .dsh-handoff-settings textarea { width: 100%; resize: vertical; min-height: 76px; }
      .dsh-handoff-settings .hs-metrics { padding: 15px 0; }
      .dsh-handoff-settings table { width: 100%; table-layout: fixed; border-collapse: collapse; margin-top: 8px; }
      .dsh-handoff-settings :is(td,th) { padding: 4px 0 4px 10px; text-align: left; font-weight: 400; overflow-wrap: anywhere; }
      .dsh-handoff-settings th:first-child { padding-left: 0; }
      .dsh-handoff-settings thead { font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .dsh-handoff-settings td input[type=number] { width: 100%; }
      .dsh-handoff-settings .hs-actions {
        display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 14px 0; position: sticky;
        bottom: 0; background: var(--hs-surface); border-top: 1px solid var(--hs-line); margin-top: 16px;
      }
      .dsh-handoff-settings .hs-actions small { flex: 1 1 110px; }
      .dsh-handoff-settings [role=alert] { color: var(--dsw-alias-state-error-primary); }
      .dsh-handoff-settings button { white-space: nowrap; font-size: 13px; padding: 7px 14px; }
      .dsh-handoff-settings button:enabled:hover { background: var(--dsw-alias-bg-layer-2); }
      .dsh-handoff-settings .hs-actions button[type=submit] { color: var(--hs-surface); background: var(--dsw-alias-brand-primary); }
      @container (max-width: 520px) {
        .dsh-handoff-settings .hs-card { padding: 0 12px; }
        .dsh-handoff-settings .hs-row:not(:has(input[type=checkbox])) { flex-direction: column; align-items: stretch; gap: 6px; }
        .dsh-handoff-settings .hs-row input:not([type=checkbox]) { width: 100%; }
        .dsh-handoff-settings :is(td,th) { padding-left: 4px; font-size: 12px; }
        .dsh-handoff-settings td input[type=number] { appearance: textfield; padding: 7px 3px; }
        .dsh-handoff-settings td input::-webkit-inner-spin-button { appearance: none; }
        .dsh-handoff-settings .hs-actions { justify-content: flex-end; }
        .dsh-handoff-settings .hs-actions small:empty { display: none; }
        .dsh-handoff-settings .hs-actions small { flex-basis: 100%; }
      }
    `

    const LEVEL_COLOR = {
      normal: 'var(--dsw-alias-state-success-primary, #16a34a)',
      required: 'var(--dsw-alias-state-error-primary, #dc2626)',
    }
    const DISABLED_COLOR = 'var(--dsw-alias-label-tertiary, rgba(0,0,0,.4))'

    // Module-level so returning to the old Session does not bounce the user
    // into the new one again (the component remounts when the view changes).
    const autoOpenedSessions = new Set()

    // The customised "hand off now" instruction is a Client-side preference, so
    // it lives in this browser rather than in the Host config. A Host config
    // value (`handoffPrompt`) still acts as the default every device starts
    // from; saving an empty editor clears the local override.
    const PROMPT_STORAGE_KEY = 'dsh-handoff-session.handoffPrompt'
    const PROMPT_MAX_CHARS = 4000

    function readStoredPrompt() {
      try {
        const api = globalThis.localStorage
        if (api === undefined || api === null) return ''
        const value = api.getItem(PROMPT_STORAGE_KEY)
        return typeof value === 'string' ? value : ''
      } catch {
        return ''
      }
    }

    function writeStoredPrompt(value) {
      try {
        const api = globalThis.localStorage
        if (api === undefined || api === null) return
        if (value === '') api.removeItem(PROMPT_STORAGE_KEY)
        else api.setItem(PROMPT_STORAGE_KEY, value)
      } catch {
        // A refused storage write must not break the button; the current
        // React state still carries the wording for this Session.
      }
    }

    function pct(value) {
      return `${Math.round(value * 100)}%`
    }

    // Host metric values include the cold-cache adjustment; view.ratio is raw context usage.
    function metricPressure({ enabled, value, threshold }) {
      if (enabled === false || !Number.isFinite(value) || !Number.isFinite(threshold) || threshold <= 0) return null
      return Math.max(0, value / threshold)
    }

    function pressurePercent(ratio) {
      // 0.72 / 0.8 is just below 0.9 in floating point. Keep the label and color in sync.
      return Math.floor((ratio + Number.EPSILON) * 100)
    }

    function pressureColor(percent) {
      if (percent >= 90) return LEVEL_COLOR.required
      if (percent >= 70) return 'var(--dsw-alias-state-warn-primary)'
      if (percent >= 50) return LEVEL_COLOR.normal
      return 'var(--dsw-alias-state-idle-primary)'
    }

    function levelLabel(t, level) {
      return t(level === 'required' ? 'required' : 'normal')
    }

    function levelDesc(t, level) {
      return t(level === 'required' ? 'requiredDesc' : 'normalDesc')
    }

    function MetricBar({ id, metric, view, t }) {
      const ratio = metricPressure(metric)
      const percent = ratio === null ? null : pressurePercent(ratio)
      const format = id === 'context' ? pct : value => String(Math.round(value))
      const value = id === 'context' ? view.ratio : metric.value
      const label = id === 'context' && ratio !== null && metric.value > value
        ? `${t(id)} · ${t('cacheAdjusted')} ${pct(metric.value)}` : t(id)
      return h(
        'div',
        { className: 'dsh-handoff-metric' },
        h(
          'div',
          { className: 'dsh-handoff-metric-head' },
          h('span', { className: 'dsh-handoff-metric-label' }, label),
          h(
            'span',
            { className: 'dsh-handoff-metric-value' },
            h('strong', null, format(value || 0)),
            h('span', { className: 'dsh-handoff-metric-threshold' }, ` / ${format(metric.threshold || 0)}`),
          ),
        ),
        ratio !== null && h(
          'div',
          { className: 'dsh-handoff-track', title: `${label} · ${t('pressure')} ${percent}%` },
          h('span', {
            className: 'dsh-handoff-fill',
            style: { width: pct(Math.min(1, ratio)), background: pressureColor(percent) },
          }),
        ),
      )
    }

    function FillProgress({ saved, view, t }) {
      if (!(saved?.sessionFillEnabled ?? view.fillEnabled)) return null
      if (view.fillScope !== 'main' && !(view.fillScope === 'subagent' && (saved?.sessionFillSubagents ?? view.fillSubagents))) return null
      const target = saved?.sessionFillThreshold ?? view.fillThreshold
      if (!Number.isInteger(target) || target < 1 || target > 100) return null
      const step = view.fillStep
      const known = Number.isSafeInteger(step) && step >= 0
      const count = `${known ? step : '—'} / ${target}`
      const title = `${t('fillProgress')}: ${count}`
      return h('span', { className: 'dsh-handoff-fill-progress', title,
        ...(known && { role: 'progressbar', 'aria-label': t('fillProgress'), 'aria-valuenow': Math.min(step, target),
          'aria-valuemax': target, 'aria-valuetext': count, style: { '--fill-progress': `${Math.min(1, step / target) * 100}%` } }),
      }, `${t('fillGroup')} ${count}`)
    }

    function HandoffStrip(props) {
      const { useProjection, inputActions, sessionId, t, getUiWorkspace, getSessions, form } = props
      const view = useProjection(PROJECTION_KEY)
      const inputReady = props.useInput?.(state => state?.phase === 'plain' && state.draft === ''
        && Array.isArray(state.occurrences) && state.occurrences.length === 0
        && Array.isArray(state.attachmentIds) && state.attachmentIds.length === 0)
      const settings = React.useSyncExternalStore(
        React.useCallback(listener => form?.subscribe?.(listener) ?? (() => {}), [form]),
        () => form?.getSnapshot?.(),
      )
      const saved = settings?.status === 'ready' ? settings.value : undefined
      const disabledSessionIds = Array.isArray(saved?.disabledSessionIds) ? saved.disabledSessionIds : undefined
      const sessionEnabled = !disabledSessionIds?.includes(String(sessionId))
      const toggleReady = !!disabledSessionIds && settings.writable === true && typeof form?.mutate === 'function'
      const [open, setOpen] = React.useState(false)
      const [sent, setSent] = React.useState(false)
      const [preset, setPreset] = React.useState('')
      const [model, setModel] = React.useState('')
      const [editing, setEditing] = React.useState(false)
      const [draftPrompt, setDraftPrompt] = React.useState('')
      const [customPrompt, setCustomPrompt] = React.useState(readStoredPrompt())
      const [toggleBusy, setToggleBusy] = React.useState(false)
      const [toggleStatus, setToggleStatus] = React.useState('')
      const rootRef = React.useRef(null)
      const toggleRef = React.useRef(null)
      const panelId = `dsh-handoff-panel-${String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '-')}`
      const panelTitleId = `${panelId}-title`

      React.useEffect(() => {
        if (!open) return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          // Escape inside the prompt editor cancels the edit only; the panel
          // stays open so a half-typed wording is not lost by accident.
          if (editing) {
            setEditing(false)
            return
          }
          setOpen(false)
        }
        const onDown = (event) => {
          if (rootRef.current !== null && !rootRef.current.contains(event.target)) setOpen(false)
        }
        document.addEventListener('keydown', onKey)
        document.addEventListener('pointerdown', onDown)
        return () => {
          document.removeEventListener('keydown', onKey)
          document.removeEventListener('pointerdown', onDown)
        }
      }, [editing, open])

      React.useEffect(() => {
        const id = view?.newSessionId
        if (typeof id !== 'string' || id === '') return undefined
        if (!sessionEnabled || settings?.status === 'loading') return undefined
        if (view?.autoOpenNewSession === false) return undefined
        const api = getUiWorkspace?.()
        if (typeof api?.openSession !== 'function') return undefined
        const key = `${String(sessionId)}:${id}`
        if (autoOpenedSessions.has(key)) return undefined
        const skip = () => autoOpenedSessions.has(key) || form?.getSnapshot?.()?.value?.disabledSessionIds?.includes?.(String(sessionId))
        // Do not add the key until the navigation actually fires: a re-render
        // during these 350 ms must not burn the one-shot guard.
        // Deliberately no cleanup — the navigation is still wanted if the strip
        // unmounts while the old turn is concluding.
        setTimeout(() => {
          if (skip()) return
          try {
            api.openSession(id)
            autoOpenedSessions.add(key)
          } catch {
            // The new Session may not be in the Client's list yet; refresh once
            // and retry. openSession is synchronous, so a throw here means the
            // navigation was refused rather than merely slow.
            Promise.resolve(getSessions?.()?.refresh?.())
              .then(() => {
                if (skip()) return
                api.openSession(id)
                autoOpenedSessions.add(key)
              })
              .catch(() => {})
          }
        }, 350)
        return undefined
      }, [form, getSessions, getUiWorkspace, sessionEnabled, sessionId, settings?.status, view?.newSessionId, view?.autoOpenNewSession])

      React.useEffect(() => {
        if (open) toggleRef.current?.focus?.()
      }, [open])

      React.useEffect(() => {
        if (!sent) return
        if (view?.handoffPending || view?.handoffFailed || view?.handoffSucceeded) {
          setSent(false)
          return
        }
        const timer = setTimeout(() => setSent(false), 8000)
        return () => clearTimeout(timer)
      }, [sent, view?.handoffPending, view?.handoffFailed, view?.handoffSucceeded])

      const rows = Array.isArray(view?.metrics) ? view.metrics : []
      const peak = rows.reduce((highest, metric) => {
        const ratio = metricPressure(metric)
        return ratio !== null && (!highest || ratio > highest.ratio) ? { id: metric.id, ratio } : highest
      }, null)
      const manual = view?.autoHandoff === false || (rows.length > 0 && rows.every(metric => !metric.enabled))
      const failed = view?.handoffFailed === true && !view.handoffPending && !view.handoffSucceeded
      const level = failed || (!manual && view?.level === 'required') ? 'required' : 'normal'
      const ratio = Number(view?.ratio) || 0
      const turn = Number(view?.turn) || 0
      const step = Number(view?.step) || 0
      const presets = Array.isArray(view?.presets)
        ? view.presets.filter((row) => row !== null && typeof row === 'object' && typeof row.id === 'string' && row.id !== '')
        : []
      const models = Array.isArray(view?.models)
        ? view.models.filter((row) => row !== null && typeof row === 'object' && typeof row.id === 'string' && row.id !== '')
        : []
      const succeeded = view?.handoffSucceeded === true
      const pending = view?.handoffPending === true || (sent && !failed && !succeeded)
      const waiting = view == null
      const peakPercent = pressurePercent(peak?.ratio ?? 0)
      const accent = waiting || !sessionEnabled ? DISABLED_COLOR : succeeded ? LEVEL_COLOR.normal
        : failed || pending ? LEVEL_COLOR.required : pressureColor(peakPercent)
      const pressureLabel = sessionEnabled && peak ? `${t('pressure')} ${peakPercent}% · ${t(peak.id)}` : ''
      const canOpen = sessionEnabled && succeeded && typeof view?.newSessionId === 'string' && view.newSessionId !== ''
      const inputWarning = !inputActions ? t('unavailable') : inputReady === true ? undefined
        : t(inputReady === false ? 'handoffInputBlocked' : 'handoffInputUnavailable')
      const canRequestHandoff = sessionEnabled && !!inputActions && inputReady === true && !succeeded && !pending
      const statusLabel = !sessionEnabled ? t('sessionDisabled') : succeeded ? t('done') : pending ? t('handoff') : failed ? t('failed') : manual ? t('manual')
        : level === 'normal' && peakPercent >= 70 ? t('elevatedPressure') : levelLabel(t, level)
      const description = !sessionEnabled ? t('sessionDisabledDesc') : succeeded ? t('doneDesc') : pending ? t('waiting') : failed ? t('failedDesc') : manual ? t('manualDesc') : levelDesc(t, level)
      const ringLevel = waiting ? 'loading' : !sessionEnabled ? 'disabled' : succeeded ? 'done' : pending ? 'pending' : level
      const detail = waiting ? t('noData') : canOpen ? t('openNew')
        : `${statusLabel} · ${t('context')} ${pct(ratio)} · ${t('turns')} ${turn} · ${t('steps')} ${step}`
      const triggerLabel = [t('title'), pressureLabel, detail].filter(Boolean).join(' · ')

      const toggleSession = React.useCallback(async () => {
        if (!toggleReady || toggleBusy) return
        const id = String(sessionId)
        const next = sessionEnabled
          ? [...disabledSessionIds, id]
          : disabledSessionIds.filter(value => value !== id)
        setToggleBusy(true)
        setToggleStatus('sessionToggleSaving')
        try {
          const ok = await form.mutate([{ op: 'set', path: ['disabledSessionIds'], value: next }], settings.revision)
          setToggleStatus(ok ? (sessionEnabled ? 'sessionDisabledSaved' : 'sessionEnabledSaved') : 'sessionToggleSaveFailed')
        } catch {
          setToggleStatus('sessionToggleSaveFailed')
        } finally {
          setToggleBusy(false)
        }
      }, [disabledSessionIds, form, sessionEnabled, sessionId, settings, toggleBusy, toggleReady])

      // Prompt resolution order: this device's saved edit, then the Host config
      // (`handoffPrompt` on the projection), then the built-in wording.
      const configuredPrompt = typeof view?.handoffPrompt === 'string' ? view.handoffPrompt.trim() : ''
      const builtinPrompt = t('handoffPrompt')
      const defaultPrompt = configuredPrompt !== '' ? configuredPrompt : builtinPrompt
      const activePrompt = customPrompt.trim() !== '' ? customPrompt : defaultPrompt
      const promptSource = customPrompt.trim() !== ''
        ? t('promptSourceCustom')
        : configuredPrompt !== ''
          ? t('promptSourceConfig')
          : t('promptSourceDefault')

      const beginEditPrompt = React.useCallback(() => {
        setDraftPrompt(activePrompt)
        setEditing(true)
      }, [activePrompt])

      const savePrompt = React.useCallback(() => {
        const next = draftPrompt.trim().slice(0, PROMPT_MAX_CHARS)
        setCustomPrompt(next)
        writeStoredPrompt(next)
        setEditing(false)
      }, [draftPrompt])

      const resetPrompt = React.useCallback(() => {
        setCustomPrompt('')
        writeStoredPrompt('')
        setDraftPrompt(defaultPrompt)
      }, [defaultPrompt])

      const requestHandoff = React.useCallback(() => {
        if (!canRequestHandoff) return
        let prompt = activePrompt
          .replaceAll('{pct}', pct(ratio))
          .replaceAll('{turn}', String(turn))
          .replaceAll('{step}', String(step))
          .replaceAll('{level}', levelLabel(t, level))
        const chosen = presets.find((row) => row.id === preset)
        if (chosen !== undefined && chosen.broken !== true) {
          prompt += `\n\n${t('modePrompt').replace('{name}', chosen.name ?? chosen.id).replaceAll('{id}', chosen.id)}`
        }
        const chosenModel = models.find((row) => row.id === model)
        if (chosenModel !== undefined) {
          prompt += `\n\n${t('modelPrompt').replaceAll('{model}', chosenModel.id)}`
        }
        inputActions.setDraft(failed ? '/handoff' : prompt)
        inputActions.submit()
        setSent(true)
        setOpen(false)
      }, [activePrompt, canRequestHandoff, failed, inputActions, level, model, models, preset, presets, ratio, step, t, turn])

      const openNewSession = React.useCallback(() => {
        const id = view?.newSessionId
        if (typeof id !== 'string' || id === '') return
        const api = getUiWorkspace?.()
        if (typeof api?.openSession !== 'function') return
        try {
          api.openSession(id)
        } catch {
          Promise.resolve(getSessions?.()?.refresh?.())
            .then(() => api.openSession(id))
            .catch(() => {})
        }
      }, [getSessions, getUiWorkspace, view?.newSessionId])

      return h(
        'div',
        { className: 'dsh-handoff-root', 'data-session-id': sessionId, ref: rootRef },
        h('style', { key: 'dsh-handoff-styles' }, styles),
        !waiting && open &&
           h(
             'div',
             {
               className: 'dsh-handoff-pop',
               id: panelId,
               role: 'dialog',
               'aria-label': t('aria'),
               'aria-labelledby': panelTitleId,
               'aria-modal': 'false',
               style: { '--handoff-accent': accent },
             },
            h(
              'div',
              { className: 'dsh-handoff-pop-head' },
              h(
                'div',
                { className: 'dsh-handoff-pop-title' },
                 h('strong', { id: panelTitleId }, t('title')),
                h('span', null, pressureLabel || t('subtitle')),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-handoff-icon-button',
                  'aria-label': t('close'),
                  onClick: () => setOpen(false),
                },
                '×',
              ),
            ),
             h(
               'div',
               { className: 'dsh-handoff-status', style: { background: `color-mix(in srgb, ${accent} 9%, transparent)`, borderColor: `color-mix(in srgb, ${accent} 22%, transparent)` } },
              h('span', { className: 'dsh-handoff-dot', style: { background: accent } }),
              h(
                'div',
                { className: 'dsh-handoff-status-copy' },
                h('strong', { style: { color: accent } }, statusLabel),
                 h('p', { role: 'status' }, description),
               ),
             ),
             h(
               'div',
               { className: 'dsh-handoff-session-toggle' },
               h(
                 'label',
                 { className: 'dsh-handoff-session-toggle-label' },
                 h('span', null,
                   h('strong', null, t('sessionEnabled')),
                   h('small', null, t('sessionEnabledHint')),
                 ),
                 h('input', {
                   ref: toggleRef,
                   type: 'checkbox',
                   role: 'switch',
                   checked: sessionEnabled,
                   'aria-checked': sessionEnabled,
                   disabled: !toggleReady || toggleBusy,
                   onChange: toggleSession,
                 }),
               ),
               h('p', { className: 'dsh-handoff-toggle-status', role: 'status' },
                 toggleStatus ? t(toggleStatus) : !toggleReady ? t('sessionToggleUnavailable') : ''),
             ),
             sessionEnabled && h(FillProgress, { saved, view, t }),
             h(
               'div',
              { className: 'dsh-handoff-metrics' },
              ...rows.map((metric) =>
                h(MetricBar, { key: metric.id, id: metric.id, metric, view, t }),
              ),
            ),
            !failed && presets.length > 0 &&
              h(
                'div',
                { className: 'dsh-handoff-mode' },
                h(
                  'label',
                  { className: 'dsh-handoff-mode-label' },
                  t('mode'),
                  h(
                    'select',
                    {
                      className: 'dsh-handoff-mode-select',
                      value: preset,
                      onChange: (event) => setPreset(event.target.value),
                    },
                    h('option', { value: '' }, t('modeInherit')),
                    ...presets.map((row) =>
                      h(
                        'option',
                        { key: row.id, value: row.id, disabled: row.broken === true },
                        `${row.name ?? row.id}${row.isDefault === true ? ` · ${t('modeDefault')}` : ''}${row.broken === true ? t('modeBroken') : ''}`,
                      ),
                    ),
                  ),
                ),
                h('span', { className: 'dsh-handoff-mode-hint' }, t('modeHint')),
              ),
            !failed && models.length > 0 &&
              h(
                'div',
                { className: 'dsh-handoff-mode' },
                h(
                  'label',
                  { className: 'dsh-handoff-mode-label' },
                  t('model'),
                  h(
                    'select',
                    {
                      className: 'dsh-handoff-mode-select',
                      value: model,
                      onChange: (event) => setModel(event.target.value),
                    },
                    h('option', { value: '' }, t('modelInherit')),
                    ...models.map((row) =>
                      h(
                        'option',
                        { key: row.id, value: row.id },
                        `${row.providerName ?? row.provider} · ${row.name ?? row.model}`,
                      ),
                    ),
                  ),
                ),
                h('span', { className: 'dsh-handoff-mode-hint' }, t('modelHint')),
              ),
            !failed && h(
              'div',
              { className: 'dsh-handoff-prompt' },
              h(
                'div',
                { className: 'dsh-handoff-prompt-head' },
                h('strong', null, t('promptTitle')),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-handoff-link',
                    onClick: editing ? () => setEditing(false) : beginEditPrompt,
                  },
                  editing ? t('promptCollapse') : t('promptEdit'),
                ),
              ),
              editing
                ? h(
                    'div',
                    { className: 'dsh-handoff-prompt-editor' },
                    h('textarea', {
                      className: 'dsh-handoff-prompt-input',
                      value: draftPrompt,
                      rows: 6,
                      maxLength: PROMPT_MAX_CHARS,
                      placeholder: defaultPrompt,
                      'aria-label': t('promptTitle'),
                      onChange: (event) => setDraftPrompt(event.target.value),
                    }),
                    h('p', { className: 'dsh-handoff-prompt-hint' }, t('promptHint')),
                    h(
                      'div',
                      { className: 'dsh-handoff-prompt-actions' },
                      h(
                        'button',
                        { type: 'button', className: 'dsh-handoff-link', onClick: resetPrompt },
                        t('promptReset'),
                      ),
                      h(
                        'button',
                        { type: 'button', className: 'dsh-handoff-button dsh-handoff-button-secondary', onClick: savePrompt },
                        t('promptSave'),
                      ),
                    ),
                  )
                : h('p', { className: 'dsh-handoff-prompt-current' }, promptSource),
            ),
            h(
              'div',
              { className: 'dsh-handoff-flow' },
              h('span', null, t('step1')),
              h('span', { className: 'dsh-handoff-arrow' }, '→'),
              h('span', null, t('step2')),
              h('span', { className: 'dsh-handoff-arrow' }, '→'),
              h('span', null, t('step3')),
            ),
            h(
              'div',
              { className: 'dsh-handoff-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-handoff-button dsh-handoff-button-secondary',
                  onClick: () => setOpen(false),
                },
                t('later'),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-handoff-button dsh-handoff-button-primary',
                   style: manual && !succeeded
                    ? { background: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-bg-base)' }
                    : { background: LEVEL_COLOR[level] },
                  onClick: canOpen ? openNewSession : requestHandoff,
                  disabled: !canOpen && !canRequestHandoff,
                  title: canOpen ? undefined : inputWarning,
                },
                  canOpen ? t('openNew') : succeeded ? t('done') : pending ? t('handoff') : failed ? t('retry') : manual || level === 'required' ? t('now') : t('early'),
              ),
            ),
            !canOpen && inputWarning
              ? h('p', { className: 'dsh-handoff-note', role: 'status' }, inputWarning)
              : !failed && !succeeded && !pending && h('p', { className: 'dsh-handoff-note' }, t('note')),
          ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-handoff-bar dsh-handoff-icon-trigger',
            'data-level': ringLevel,
            disabled: waiting,
            'aria-expanded': !waiting && open ? 'true' : 'false',
            'aria-controls': panelId,
            'aria-label': triggerLabel,
            title: canOpen ? `${triggerLabel} · ${view.newSessionId}` : triggerLabel,
            style: { color: accent },
            onClick: canOpen ? openNewSession : () => setOpen(!open),
          },
          (() => {
            const ringRadius = 5
            const ringLength = 2 * Math.PI * ringRadius
            const ringRatio = Math.min(1, peak?.ratio ?? 0)
            return h(
              'svg',
              {
                className: 'dsh-handoff-ring',
                width: 14,
                height: 14,
                viewBox: '0 0 14 14',
                'data-level': ringLevel,
                'aria-hidden': 'true',
              },
              h('circle', {
                cx: 7,
                cy: 7,
                r: ringRadius,
                fill: 'none',
                stroke: waiting ? DISABLED_COLOR : 'var(--dsw-alias-bg-layer-2, rgba(0,0,0,.12))',
                strokeWidth: 2,
              }),
              h('circle', {
                cx: 7,
                cy: 7,
                r: ringRadius,
                fill: 'none',
                stroke: accent,
                strokeWidth: 2,
                strokeLinecap: 'round',
                strokeDasharray: `${Math.round(ringRatio * ringLength * 100) / 100} ${ringLength}`,
                transform: 'rotate(-90 7 7)',
              }),
            )
          })(),
        ),
      )
    }

    const styles = `      .dsh-handoff-root {
        position: relative;
        display: inline-flex;
        align-items: center;
         margin: 0;
        width: auto;
        min-height: 0;
        font-family: inherit;
        color: var(--dsw-alias-label-primary, #1a1a1a);
      }
      .dsh-handoff-fill-progress {
        color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 18px;
         display: block; margin: 0 0 12px; padding: 8px 10px;
         border: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.1)); border-radius: 9px;
         font-variant-numeric: tabular-nums; white-space: nowrap;
      }
      .dsh-handoff-fill-progress[role=progressbar] {
        background: linear-gradient(to right, currentColor var(--fill-progress), var(--dsw-alias-bg-layer-2) 0) bottom / 100% 2px no-repeat;
      }
      .dsh-handoff-bar {
        display: inline-flex;
         align-items: center;
         justify-content: center;
         width: auto;
         min-width: 28px;
         min-height: 28px;
         margin: 0;
         padding: 4px;
        border: 0;
        border-radius: 5px;
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
      }
      .dsh-handoff-bar:hover {
        background: var(--dsw-alias-bg-layer-2, rgba(0,0,0,.05));
      }
      .dsh-handoff-bar:focus-visible {
        outline: 2px solid var(--dsw-static-blue-500, #2563eb);
        outline-offset: 1px;
      }
      .dsh-handoff-bar:disabled { cursor: default; opacity: .55; }
      .dsh-handoff-ring { flex: 0 0 auto; }
      .dsh-handoff-ring[data-level="required"],
      .dsh-handoff-ring[data-level="pending"] {
         animation: dsh-handoff-pulse 1.8s ease-in-out infinite;
      }
      .dsh-handoff-ring[data-level="disabled"] { opacity: .65; }
      @keyframes dsh-handoff-pulse {
        0%, 100% { opacity: 1; }
        50% { opacity: .55; }
      }
      @media (prefers-reduced-motion: reduce) {
        .dsh-handoff-ring { animation: none !important; }
      }
      .dsh-handoff-pop {
        position: absolute;
         right: auto;
         bottom: calc(100% + 6px);
         left: 0;
        width: min(360px, calc(100vw - 24px));
        z-index: 40;
        max-height: min(62vh, 560px);
        overflow: auto;
        padding: 14px;
        border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12));
        border-radius: 12px;
        background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-base, #fff));
        box-shadow: 0 12px 32px rgba(0, 0, 0, .18);
      }
      .dsh-handoff-pop-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 10px;
      }
      .dsh-handoff-pop-title { display: flex; flex-direction: column; gap: 2px; }
      .dsh-handoff-pop-title strong { font-size: 13px; }
      .dsh-handoff-pop-title span {
        color: var(--dsw-alias-label-secondary, rgba(0,0,0,.55));
        font-size: 11px;
      }
      .dsh-handoff-icon-button {
        width: 24px;
        height: 24px;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--dsw-alias-label-secondary, rgba(0,0,0,.55));
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
      }
      .dsh-handoff-icon-button:hover { background: var(--dsw-alias-bg-layer-2, rgba(0,0,0,.05)); }
      .dsh-handoff-status {
        display: flex;
        align-items: flex-start;
        gap: 9px;
        padding: 9px 10px;
        border: 1px solid;
        border-radius: 9px;
        margin-bottom: 12px;
      }
      .dsh-handoff-dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        margin-top: 4px;
        flex: 0 0 auto;
      }
      .dsh-handoff-status-copy { display: flex; flex-direction: column; gap: 3px; }
      .dsh-handoff-status-copy strong { font-size: 12px; }
      .dsh-handoff-status-copy p {
         margin: 0;
         color: var(--dsw-alias-label-secondary, rgba(0,0,0,.65));
         font-size: 11px;
         line-height: 1.5;
       }
      .dsh-handoff-session-toggle {
         margin-bottom: 12px;
         padding: 9px 10px;
         border: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.1));
         border-radius: 9px;
      }
      .dsh-handoff-session-toggle-label {
         display: flex; align-items: center; justify-content: space-between; gap: 12px;
         cursor: pointer;
      }
      .dsh-handoff-session-toggle-label > span { display: flex; flex-direction: column; gap: 2px; }
      .dsh-handoff-session-toggle-label strong { font-size: 11px; }
      .dsh-handoff-session-toggle-label small,
      .dsh-handoff-toggle-status {
         color: var(--dsw-alias-label-secondary, rgba(0,0,0,.55)); font-size: 10px; line-height: 1.5;
      }
      .dsh-handoff-session-toggle-label input {
         appearance: none; padding: 3px; border: 0; flex: none; width: 36px; height: 22px;
         border-radius: 20px; background: var(--dsw-alias-state-idle-primary, rgba(0,0,0,.2));
         cursor: pointer;
      }
      .dsh-handoff-session-toggle-label input::before {
         content: ''; display: block; width: 16px; height: 16px; border-radius: 50%;
         background: var(--dsw-alias-bg-base, #fff); transition: transform .16s ease;
      }
      .dsh-handoff-session-toggle-label input:checked { background: var(--dsw-alias-brand-primary); }
      .dsh-handoff-session-toggle-label input:checked::before { transform: translateX(14px); }
      .dsh-handoff-session-toggle-label input:disabled { cursor: default; opacity: .55; }
      .dsh-handoff-toggle-status { margin: 5px 0 0; }
      .dsh-handoff-metrics { display: flex; flex-direction: column; gap: 9px; margin-bottom: 12px; }
      .dsh-handoff-mode {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 12px;
        font-size: 11px;
        color: var(--dsw-alias-label-secondary, rgba(0,0,0,.65));
      }
      .dsh-handoff-mode-label { display: inline-flex; align-items: center; gap: 6px; }
      .dsh-handoff-mode-select {
        min-height: 26px;
        max-width: 190px;
        padding: 0 6px;
        border: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.14));
        border-radius: 7px;
        background: var(--dsw-alias-bg-layer-1, #fff);
        color: var(--dsw-alias-label-primary, #1a1a1a);
        font: inherit;
        font-size: 11px;
    }
      .dsh-handoff-mode-hint { font-size: 10px; opacity: .75; }
      .dsh-handoff-metric-head {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        margin-bottom: 4px;
        font-size: 11px;
      }
      .dsh-handoff-metric-label { color: var(--dsw-alias-label-secondary, rgba(0,0,0,.65)); }
      .dsh-handoff-metric-value strong { font-size: 11px; }
      .dsh-handoff-metric-threshold { color: var(--dsw-alias-label-secondary, rgba(0,0,0,.45)); }
      .dsh-handoff-track {
        position: relative;
        height: 5px;
        border-radius: 999px;
        background: var(--dsw-alias-bg-layer-2, rgba(0,0,0,.08));
        overflow: hidden;
      }
      .dsh-handoff-fill {
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        border-radius: 999px;
        transition: width .18s ease, background .18s ease;
      }
      .dsh-handoff-marker {
        position: absolute;
        top: -2px;
        bottom: -2px;
        width: 1px;
        background: var(--dsw-alias-label-secondary, rgba(0,0,0,.35));
        opacity: .6;
      }
      .dsh-handoff-prompt {
        margin-bottom: 10px;
        padding: 9px 10px;
        border: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.1));
        border-radius: 9px;
      }
      .dsh-handoff-prompt-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .dsh-handoff-prompt-head strong { font-size: 11px; }
      .dsh-handoff-link {
        padding: 0 2px;
        border: 0;
        background: transparent;
        color: var(--dsw-static-blue-500, #2563eb);
        font: inherit;
        font-size: 11px;
        cursor: pointer;
      }
      .dsh-handoff-link:hover { text-decoration: underline; }
      .dsh-handoff-prompt-current {
        margin: 4px 0 0;
        color: var(--dsw-alias-label-secondary, rgba(0,0,0,.6));
        font-size: 10px;
        line-height: 1.5;
      }
      .dsh-handoff-prompt-editor { display: flex; flex-direction: column; gap: 6px; margin-top: 7px; }
      .dsh-handoff-prompt-input {
        width: 100%;
        box-sizing: border-box;
        min-height: 84px;
        max-height: 200px;
        padding: 7px 8px;
        border: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.16));
        border-radius: 7px;
        background: var(--dsw-alias-bg-layer-1, #fff);
        color: var(--dsw-alias-label-primary, #1a1a1a);
        font: inherit;
        font-size: 11px;
        line-height: 1.5;
        resize: vertical;
      }
      .dsh-handoff-prompt-input:focus-visible {
        outline: 2px solid var(--dsw-static-blue-500, #2563eb);
        outline-offset: 1px;
      }
      .dsh-handoff-prompt-hint {
        margin: 0;
        color: var(--dsw-alias-label-secondary, rgba(0,0,0,.55));
        font-size: 10px;
        line-height: 1.5;
      }
      .dsh-handoff-prompt-actions {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .dsh-handoff-flow {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 5px;
        margin-bottom: 12px;
        color: var(--dsw-alias-label-secondary, rgba(0,0,0,.65));
        font-size: 11px;
      }      .dsh-handoff-arrow { opacity: .5; }
      .dsh-handoff-actions { display: flex; justify-content: flex-end; gap: 8px; }
      .dsh-handoff-button {
        min-height: 30px;
        padding: 0 12px;
        border-radius: 8px;
        font: inherit;
        font-size: 12px;
        cursor: pointer;
      }
      .dsh-handoff-button:disabled { opacity: .5; cursor: default; }
      .dsh-handoff-button-secondary {
        border: 1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.12));
        background: transparent;
        color: var(--dsw-alias-label-primary, #1a1a1a);
      }
      .dsh-handoff-button-secondary:hover { background: var(--dsw-alias-bg-layer-2, rgba(0,0,0,.04)); }
      .dsh-handoff-button-primary {
        border: 1px solid transparent;
        color: #fff;
      }
      .dsh-handoff-button-primary:hover { filter: brightness(1.05); }
      .dsh-handoff-note {
        margin: 9px 0 0;
        color: var(--dsw-alias-label-secondary, rgba(0,0,0,.5));
        font-size: 10px;
        line-height: 1.5;
      }
    `

    return {
      // Only the slot registry is required. locale, uiWorkspace and sessions are
      // read defensively so a newer Web shell that renames one cannot stop the
      // strip from mounting.
      inject: ['slots'],
      apply(ctx) {
        const locale = serviceOf(ctx, 'locale')
        const translate = locale?.bind?.('session-handoff')
        const t = (key) => {
          if (typeof translate === 'function') {
            try {
              const value = translate(key)
              if (typeof value === 'string' && value !== '') return value
            } catch {}
          }
          return DICT.zh[key] ?? key
        }

        ctx.effect(() => {
          const disposers = []
          try {
            disposers.push(locale.register('session-handoff', 'zh', DICT.zh))
            disposers.push(locale.register('session-handoff', 'en', DICT.en))
          } catch (error) {
            ctx.logger?.warn?.(`session-handoff ui: locale registration skipped: ${String(error)}`)
          }
          return () => {
            for (const dispose of disposers.reverse()) {
              try {
                dispose?.()
              } catch {}
            }
          }
        }, 'session-handoff ui strings')

        if (typeof ctx.inject === 'function') {
          ctx.inject(['configForms'], child => {
            child.slots.inject('plugins.bundle.config', () => child.slots.register(
              { name: 'plugins.bundle.config', key: 'dsh-handoff-session' },
              () => h(HandoffSettings, { form: child.configForms.get('session-handoff'), t }),
            ))
          })
        }

        try {
          ctx.slots.inject('conversation.input.left', () =>
            ctx.slots.register(
              {
                name: 'conversation.input.left',
                id: 'session-handoff',
                order: 0,
              },
              (props) =>
                h(HandoffStrip, {
                  ...props,
                  key: props.sessionId,
                  t,
                  form: serviceOf(ctx, 'configForms')?.get?.('session-handoff'),
                  getUiWorkspace: () => serviceOf(ctx, 'uiWorkspace'),
                  getSessions: () => serviceOf(ctx, 'sessions'),
                }),
            ),
          )
        } catch (error) {
          ctx.logger?.warn?.(`session-handoff ui: conversation.input.left unavailable (${String(error)}); the icon stays hidden`)
        }
      },
    }
  },
})
