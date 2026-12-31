/**
 * Session Handoff — Client half.
 *
 * The composer button shows handoff status and read-only counts from the
 * Host projection. Only an explicit user action sends a request here.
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
        autoHint: '顶层会话因输出 Token 达到上限而结束本轮，或服务端因轮次用尽或上下文接近上限而要求新开会话时，自动交接。关闭后仍可使用 /handoff 或「现在交接」。',
        autoOpenNewSession: '自动切换到新会话',
        openHint: '确认新会话已开始续接后自动打开，包括使用 /handoff 时。',
        autoArchiveOldSession: '交接后自动归档旧会话',
        archiveHint: '新会话就绪后尝试归档。旧会话仍有待处理输入时不会归档。',
        language: '交接文档与续接指令语言',
        handoffDir: '交接目录',
        dirHint: '相对于会话工作目录，也可填写绝对路径。',
        template: '「现在交接」提示词',
        templateHint: '面板中为本设备设置的提示词优先。最多 4000 个字符。',
        manual: '仅手动交接',
        serverLimit: '自动交接已开启',
        serverLimitDesc: '本轮因输出 Token 达到上限而结束，或服务端因轮次用尽或上下文接近上限而要求新开会话时，自动交接。也可随时手动交接。',
        reserved: '已登记断点',
        created: '已创建目标',
        prepared: '已核实迁移',
        queued: '已入队',
        'waiting-workers': '等待子代理结算',
        'model-started': '模型已启动，等待有效结果',
        toolConfirmed: '已恢复工作，工具执行成功',
        textConfirmed: '已收到新会话的文本答复',
        waitHint: '原会话已停止模型请求。子代理结算后将自动续接。',
        stalled: '超过 5 分钟未收到状态更新，可检查子代理。等待仍在继续。',
        workerCount: '子代理已完成',
        workerElapsed: '已等待',
        workerLimit: '上游轮次上限',
        workerContextLimit: '上游上下文上限',
        workerOutputLimit: '输出 Token 已达上限',
        workerRunning: '运行中',
        workerDone: '已完成',
        workerCheck: '需核实',
        conflict: '目标身份冲突',
        manualDesc: '当前会话不会自动交接。请点击「现在交接」或输入 /handoff。',
        ratioLabel: '上下文占比',
        contextTokens: '上下文 Token 数',
        outputTokens: '累计输出 Token 数',
        fillGroup: '会话填充',
        sessionFillEnabled: '回复后补齐步数',
        fillHint: '主会话和本地子代理分别计步。没有工具调用的文本回复（包括反问）结束后，步数不足时自动补齐，必要时开启下一轮。每补一步都会额外请求模型，增加等待时间和 Token 用量，也可能增加费用。可随时停止。',
        sessionFillThreshold: '会话最低步数',
        badFillThreshold: '会话最低步数必须是 1 到 100 之间的整数。',
        fillProgress: '本会话累计步数 / 最低步数',
        handoffInputBlocked: '请先发送或处理当前草稿、引用和附件；交接不会替换未发送的输入。',
        handoffInputUnavailable: '无法读取当前输入状态，交接已暂时禁用以保护草稿。',
        sessionEnabled: '启用本会话插件',
        sessionEnabledHint: '关闭后，本会话的内容脱敏也会暂停。',
        sessionDisabled: '本会话已关闭',
        sessionDisabledDesc: '本会话不会自动交接或进行会话填充。打开此开关后恢复。',
        sessionEnabledSaved: '已启用本会话',
        sessionDisabledSaved: '已关闭本会话',
        sessionToggleUnavailable: '当前设置不可写，无法切换本会话。',
        sessionToggleSaveFailed: '切换本会话失败，请重试。',
        sessionToggleSaving: '正在切换…',
        privacyGroup: '隐私保护',
        contentRedactionEnabled: '内容脱敏',
        redactionHint: '发给 pi-ai 的敏感值会替换为会话内临时令牌；模型最终输出和工具参数中的已知令牌会在本地恢复。映射仅保存在内存，关闭脱敏或会话结束时清理。规则可能误报或漏报；未知适配器及 DeepSeek 官方直连不处理。',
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
        badDir: '请填写交接目录。',
        changedElsewhere: '配置已在其他地方更新。请放弃更改，按最新设置重新编辑。',
        saveFailed: '保存失败，未保存的修改已保留。请检查设置后重试。',
        discard: '放弃更改',
        saveChanges: '保存更改',
        saving: '正在保存…',
        saved: '已保存',
        unsaved: '有未保存的更改',
        inactiveEdits: '已关闭的选项只保留原值。要保存修改，请先重新启用。',
        subtitle: '计数仅供参考，不会触发交接。',
        options: '交接选项',
        context: '上下文',
        turns: '轮数',
        steps: '步数',
        mode: '下个会话模式',
        modeInherit: '继承当前模式',
        modeBroken: '（不可用）',
        modeDefault: '默认',
        modePrompt: '下个会话模式：{name}（agentPreset: "{id}"）。请在调用 session_handoff 时把 agentPreset 设为 "{id}"。',
        model: '下个会话模型',
        modelInherit: '继承当前模型',
        modelNone: '暂无可用模型',
        modelPrompt: '下个会话模型：{model}。请在调用 session_handoff 时把 model 设为 "{model}"。',
        now: '现在交接',
        handoff: '交接中…',
        done: '已交接',
        doneDesc: '新会话已就绪。旧会话不再处理新工作，尚未消费的输入保留在旧会话。',
        failed: '交接失败',
        failedDesc: '请检查错误信息，解决后使用 /handoff 重试。',
        retry: '重试交接',
        waiting: '正在等待旧会话停止和新会话启动。',
        openSource: '打开原会话',
        openNew: '打开新会话',
        autoOpened: '已自动切换到新会话',
        sent: '已发送交接指令',
        noData: '等待会话数据…',
        open: '查看',
        close: '关闭',
        aria: '会话交接状态',
        unavailable: '当前会话不可输入，无法发起交接。',
        handoffPrompt: '请执行会话交接（上下文 {pct}，{turn} 轮，{step} 步）：先安全结束当前工作，写一份完整交接文档并调用 session_handoff 开启新会话。',
        promptTitle: '交接提示词',
        promptEdit: '编辑',
        promptCollapse: '收起',
        promptHint: '可用占位符：{pct} 上下文占比、{turn} 轮数、{step} 步数。留空则用默认文案。',
        promptSourceDefault: '内置默认',
        promptSourceCustom: '本机自定义',
        promptSourceConfig: '插件配置',
        promptSave: '保存',
        promptReset: '恢复默认',
      },
      en: {
        behavior: 'Handoff behavior',
        autoHandoff: 'Automatic handoff',
        autoHint: 'Hand off a top-level session when a turn ends at the output token limit or the server requires a new session because turns ran out or the context limit is near. When off, you can still use /handoff or Hand off now.',
        autoOpenNewSession: 'Switch to the new session automatically',
        openHint: 'Open the new session after confirmed startup, including after /handoff.',
        autoArchiveOldSession: 'Automatically archive the old session after handoff',
        archiveHint: 'Archive once the new session is ready, unless the old session has pending input.',
        language: 'Document and continuation language',
        handoffDir: 'Handoff directory',
        dirHint: 'Relative to the session working directory, or an absolute path.',
        template: 'Hand off now instruction',
        templateHint: 'A device-specific instruction in the panel takes priority. Up to 4,000 characters.',
        manual: 'Manual handoff only',
        serverLimit: 'Automatic handoff enabled',
        serverLimitDesc: 'Handoff starts when a turn ends at the output token limit or the server requires a new session because turns ran out or the context limit is near. You can also hand off manually at any time.',
        reserved: 'Checkpoint saved',
        created: 'Target created',
        prepared: 'Migration verified',
        queued: 'Queued',
        'waiting-workers': 'Waiting for subagents',
        'model-started': 'Model started, awaiting a successful result',
        toolConfirmed: 'Work resumed with a successful tool result',
        textConfirmed: 'Text reply received in the new session',
        waitHint: 'Model requests have stopped here. Handoff will continue after the subagents settle.',
        stalled: 'No status change for 5 minutes. Check the subagents if needed. Waiting continues.',
        workerCount: 'Subagents completed',
        workerElapsed: 'Elapsed',
        workerLimit: 'Server turn limit',
        workerContextLimit: 'Server context limit',
        workerOutputLimit: 'Output token limit reached',
        workerRunning: 'Running',
        workerDone: 'Completed',
        workerCheck: 'Verify',
        conflict: 'Target identity conflict',
        manualDesc: 'Automatic handoff is off for this session. Choose Hand off now or type /handoff.',
        ratioLabel: 'Context ratio',
        contextTokens: 'Context tokens',
        outputTokens: 'Cumulative output tokens',
        fillGroup: 'Session fill',
        sessionFillEnabled: 'Fill missing steps after a reply',
        fillHint: 'The main session and each local subagent count steps separately. After a text reply without tool calls, even a question, fill any missing steps and start another turn if needed. Each extra model request adds time and tokens and may cost more. You can stop at any time.',
        sessionFillThreshold: 'Minimum steps per session',
        badFillThreshold: 'Minimum steps must be an integer from 1 to 100.',
        fillProgress: 'Steps in this session / minimum steps',
        handoffInputBlocked: 'Send or handle the current draft, references, and attachments first. Handoff will not replace unsent input.',
        handoffInputUnavailable: 'Current input state is unavailable. Handoff is disabled to protect your draft.',
        sessionEnabled: 'Enable this session',
        sessionEnabledHint: 'Turning this off also pauses redaction here.',
        sessionDisabled: 'Session plugin off',
        sessionDisabledDesc: 'Automatic handoff and session filling are paused for this session. Turn this on to resume.',
        sessionEnabledSaved: 'Session plugin enabled',
        sessionDisabledSaved: 'Session plugin disabled',
        sessionToggleUnavailable: 'Settings are read-only; this session cannot be toggled.',
        sessionToggleSaveFailed: 'Could not toggle this session. Try again.',
        sessionToggleSaving: 'Updating…',
        privacyGroup: 'Privacy',
        contentRedactionEnabled: 'Redact sensitive content',
        redactionHint: 'Sensitive values sent to pi-ai are replaced with temporary session tokens; known tokens in final model output and tool arguments are restored locally. The in-memory mapping is cleared when redaction is disabled or the Session ends. Rules may misidentify or miss data; unknown adapters and direct DeepSeek requests are excluded.',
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
        subtitle: 'Counts are read-only and never trigger handoff.',
        options: 'Handoff options',
        context: 'Context',
        turns: 'Turns',
        steps: 'Steps',
        mode: 'Next session mode',
        modeInherit: 'Inherit current mode',
        modeBroken: ' (unavailable)',
        modeDefault: 'default',
        modePrompt: 'Next session mode: {name} (agentPreset: "{id}"). When calling session_handoff, set agentPreset to "{id}".',
        model: 'Next session model',
        modelInherit: 'Inherit current model',
        modelNone: 'No models available',
        modelPrompt: 'Next session model: {model}. When calling session_handoff, set model to "{model}".',
        now: 'Hand off now',
        handoff: 'Handing off…',
        done: 'Handed off',
        doneDesc: 'The new session is ready. The old session no longer runs work and retains any unread input.',
        failed: 'Handoff failed',
        failedDesc: 'Check the error, resolve it, then retry with /handoff.',
        retry: 'Retry handoff',
        waiting: 'Waiting for the old session to stop and the continuation to start.',
        openSource: 'Open source session',
        openNew: 'Open new session',
        autoOpened: 'Switched to the new session',
        sent: 'Handoff request sent',
        noData: 'Waiting for session data…',
        open: 'Details',
        close: 'Close',
        aria: 'Session handoff status',
        unavailable: 'This session cannot accept input right now.',
        handoffPrompt: 'Please hand off this session (context {pct}, {turn} turns, {step} steps). Safely wrap up the current work, write a complete handoff, and call session_handoff to open a fresh session.',
        promptTitle: 'Handoff instruction',
        promptEdit: 'Edit',
        promptCollapse: 'Close',
        promptHint: 'Placeholders: {pct} context usage, {turn} turns, {step} steps. Leave empty to use the default.',
        promptSourceDefault: 'Built-in',
        promptSourceCustom: 'Custom on this device',
        promptSourceConfig: 'Plugin settings',
        promptSave: 'Save',
        promptReset: 'Reset',
      },
    }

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
      const saved = { sessionFillEnabled: false, sessionFillThreshold: 20, contentRedactionEnabled: false, ...base.value }
      const changes = draft?.changes ?? {}
      const values = { ...saved, ...changes }
      // Preserve a hidden fill target draft until the user re-enables session fill.
      const inactive = key => key === 'sessionFillThreshold' && !values.sessionFillEnabled
      const entries = Object.entries(changes)
      const edits = entries.filter(([key]) => !inactive(key))
      const busy = status === 'saving'
      const conflict = current.revision !== base.revision && !busy
      function change(key, value) {
        const next = { ...changes, [key]: value }
        if (saved[key] === value) delete next[key]
        setDraft(Object.keys(next).length ? { base, changes: next } : null)
        setStatus('')
      }
      const badFillThreshold = values.sessionFillEnabled &&
        (!Number.isInteger(values.sessionFillThreshold) || values.sessionFillThreshold < 1 || values.sessionFillThreshold > 100)
      const error = conflict ? 'changedElsewhere' : !values.handoffDir.trim() ? 'badDir'
        : badFillThreshold ? 'badFillThreshold' : ''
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

      const number = (key, min, max) => h('input', {
        name: key, type: 'number', min, max, step: 1, 'aria-label': t(key),
        disabled: inactive(key), required: !inactive(key), value: inactive(key) ? saved[key] : values[key],
        onChange: e => change(key, e.target.value === '' ? '' : e.target.valueAsNumber),
      })
      const select = (key, options) => h('select', {
        name: key, value: values[key], onChange: e => change(key, e.target.value),
      }, options.map(([value, label]) => h('option', { key: value, value }, label)))
      const row = (key, control, hint, stacked = false) => h('label', { className: stacked ? 'hs-row hs-stack' : 'hs-row' },
        h('span', null, t(key), hint && h('small', null, t(hint))), control)
      const toggle = (key, hint) => {
        const checked = values[key]
        return row(key, h('input', {
          name: key, type: 'checkbox', role: 'switch', checked, 'aria-checked': checked,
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
          section('fillGroup',
            toggle('sessionFillEnabled', 'fillHint'),
            row('sessionFillThreshold', number('sessionFillThreshold', 1, 100))),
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
        .dsh-handoff-settings .hs-actions { justify-content: flex-end; }
        .dsh-handoff-settings .hs-actions small:empty { display: none; }
        .dsh-handoff-settings .hs-actions small { flex-basis: 100%; }
      }
    `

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

    function FillProgress({ saved, view, t }) {
      if (!view.fillScope || !(saved?.sessionFillEnabled ?? view.fillEnabled)) return null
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

    function WorkerProgress({ wait, t }) {
      const [now, setNow] = React.useState(Date.now())
      React.useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [])
      const elapsed = Math.max(0, Math.floor((now - wait.since) / 1000))
      const time = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0')
      const completed = wait.workers.filter(w => w.status === 'completed').length
      const stalled = now - (wait.updatedAt ?? wait.since) >= 300000
      return h('div', { className: 'dsh-handoff-workers' },
        h('p', null, [wait.limit && t('workerLimit') + ' ' + wait.limit,
          wait.contextLimit && t('workerContextLimit') + ' ' + wait.contextLimit,
          wait.outputLimit === true && t('workerOutputLimit'), t('workerElapsed') + ' ' + time,
          t('workerCount') + ' ' + completed + ' / ' + wait.workers.length].filter(Boolean).join(' · ')),
        h('ul', null, ...wait.workers.map(({ label, status }, i) => {
          const key = status === 'completed' ? 'workerDone' : status === 'running' ? 'workerRunning' : 'workerCheck'
          return h('li', { key: i }, h('span', { title: label }, label), h('span', null, t(key)))
        })),
        stalled && h('p', null, t('stalled')))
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
          if (editing && rootRef.current?.querySelector('.dsh-handoff-options[open]')) {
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
        if (view?.handoffPending || view?.handoffFailed) return undefined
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
      }, [form, getSessions, getUiWorkspace, sessionEnabled, sessionId, settings?.status, view?.newSessionId, view?.autoOpenNewSession, view?.handoffPending, view?.handoffFailed])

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

      const serverOnly = view?.autoHandoff === true && view.fillScope === 'main'
      const failed = view?.handoffFailed === true && !view.handoffPending && !view.handoffSucceeded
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
      const status = waiting ? 'loading' : !sessionEnabled ? 'disabled' : succeeded ? 'done'
        : pending ? 'pending' : failed ? 'failed' : serverOnly ? 'server' : 'manual'
      const idle = status === 'server' || status === 'manual'
      const accent = waiting || !sessionEnabled ? 'var(--dsw-alias-label-tertiary)'
        : succeeded ? 'var(--dsw-alias-state-success-primary)' : failed ? 'var(--dsw-alias-state-error-primary)'
        : pending ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)'
      const linkedId = view?.newSessionId || (failed && view?.previousSessionId)
      const canOpen = sessionEnabled && (succeeded || failed || pending) && typeof linkedId === 'string' && linkedId !== ''
      const inputWarning = !inputActions ? t('unavailable') : inputReady === true ? undefined
        : t(inputReady === false ? 'handoffInputBlocked' : 'handoffInputUnavailable')
      const canRequestHandoff = sessionEnabled && !!inputActions && inputReady === true && !succeeded && !pending
      const stage = view?.handoffStage && !succeeded ? t(view.handoffStage) : ''
      const workerWait = pending && view?.workerWait
      const confirmation = view?.handoffConfirmation
      const completedLabel = confirmation === 'tool' ? t('toolConfirmed') : confirmation === 'text' ? t('textConfirmed') : t('done')
      const statusLabel = !sessionEnabled ? t('sessionDisabled') : succeeded ? completedLabel : pending ? stage || t('handoff')
        : failed ? t('failed') : t(serverOnly ? 'serverLimit' : 'manual')
      const description = !sessionEnabled ? t('sessionDisabledDesc') : succeeded ? t('doneDesc') : workerWait ? t('waitHint')
        : pending ? t('waiting') : failed ? t('failedDesc') : t(serverOnly ? 'serverLimitDesc' : 'manualDesc')
      const openLabel = view?.newSessionId ? t('openNew') : t('openSource')
      const detail = waiting ? t('noData') : canOpen ? [statusLabel, failed && stage, openLabel].filter(Boolean).join(' · ')
        : `${statusLabel} · ${t('context')} ${pct(ratio)} · ${t('turns')} ${turn} · ${t('steps')} ${step}`
      const triggerLabel = `${t('title')} · ${detail}`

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
          .replaceAll('{level}', statusLabel)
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
      }, [activePrompt, canRequestHandoff, failed, inputActions, model, models, preset, presets, ratio, statusLabel, step, t, turn])

      const openNewSession = React.useCallback(() => {
        const id = linkedId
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
      }, [getSessions, getUiWorkspace, linkedId])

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
             },
            h('div', { className: 'dsh-handoff-pop-head' },
              h('strong', { id: panelTitleId }, t('title')),
              h('span', { role: 'status', style: { color: accent } }, statusLabel),
              h('button', { type: 'button', className: 'dsh-handoff-icon-button',
                'aria-label': t('close'), onClick: () => setOpen(false) }, '×')),
            !idle && h('p', null, description),
            sessionEnabled && workerWait && h(WorkerProgress, { wait: workerWait, t }),
            h('label', { className: 'dsh-handoff-session-toggle-label' },
              h('span', null, t('sessionEnabled'), h('small', null, t('sessionEnabledHint'))),
              h('input', {
                ref: toggleRef, type: 'checkbox', role: 'switch', checked: sessionEnabled,
                'aria-checked': sessionEnabled, disabled: !toggleReady || toggleBusy, onChange: toggleSession,
              })),
            h('p', { role: 'status' }, toggleStatus ? t(toggleStatus) : !toggleReady ? t('sessionToggleUnavailable') : ''),
            h('div', { className: 'dsh-handoff-stats' },
              h('details', null,
                h('summary', null, ...[['turns', turn], ['steps', step], ['ratioLabel', pct(ratio)]].map(([key, value]) =>
                  h('span', { key, className: 'dsh-handoff-metric' }, h('span', null, t(key)), h('b', null, String(value))))),
                h('dl', null, ...[['contextTokens', view.tokenCount ?? view.lastInputTokens], ['outputTokens', view.outputTokens]]
                  .map(([key, value]) => h('div', { key }, h('dt', null, t(key)), h('dd', null, String(value ?? '—'))))),
                h('p', null, t('subtitle')),
                idle && h('p', null, description)),
              sessionEnabled && h(FillProgress, { saved, view, t })),
            h('div', { className: 'dsh-handoff-actions' },
              idle && h('details', { className: 'dsh-handoff-options' },
                h('summary', null, t('options')),
                presets.length > 0 && h('label', null, t('mode'),
                  h('select', { className: 'dsh-handoff-mode-select', value: preset, onChange: e => setPreset(e.target.value) },
                    h('option', { value: '' }, t('modeInherit')),
                    ...presets.map(row => h('option', { key: row.id, value: row.id, disabled: row.broken === true },
                      `${row.name ?? row.id}${row.isDefault === true ? ` · ${t('modeDefault')}` : ''}${row.broken === true ? t('modeBroken') : ''}`)))),
                models.length > 0 && h('label', null, t('model'),
                  h('select', { className: 'dsh-handoff-mode-select', value: model, onChange: e => setModel(e.target.value) },
                    h('option', { value: '' }, t('modelInherit')),
                    ...models.map(row => h('option', { key: row.id, value: row.id }, `${row.providerName ?? row.provider} · ${row.name ?? row.model}`)))),
                h('div', { className: 'dsh-handoff-prompt-head' },
                  t('promptTitle'), !editing && h('small', null, promptSource),
                  h('button', { type: 'button', className: 'dsh-handoff-link', 'aria-expanded': editing,
                    onClick: editing ? () => setEditing(false) : beginEditPrompt }, editing ? t('promptCollapse') : t('promptEdit'))),
                editing && h('div', { className: 'dsh-handoff-prompt-editor' },
                  h('textarea', {
                    className: 'dsh-handoff-prompt-input', value: draftPrompt, rows: 4, maxLength: PROMPT_MAX_CHARS,
                    placeholder: defaultPrompt, 'aria-label': t('promptTitle'), onChange: e => setDraftPrompt(e.target.value),
                  }),
                  h('p', null, t('promptHint')),
                  h('div', { className: 'dsh-handoff-prompt-actions' },
                    h('button', { type: 'button', className: 'dsh-handoff-link', onClick: resetPrompt }, t('promptReset')),
                    h('button', { type: 'button', className: 'dsh-handoff-button dsh-handoff-button-secondary', onClick: savePrompt }, t('promptSave'))))),
              h('button', {
                type: 'button', className: 'dsh-handoff-button dsh-handoff-button-primary',
                onClick: canOpen ? openNewSession : requestHandoff,
                disabled: !canOpen && !canRequestHandoff, title: canOpen ? undefined : inputWarning,
              }, canOpen ? openLabel : succeeded ? t('done') : pending ? t('handoff') : failed ? t('retry') : t('now'))),
            !canOpen && inputWarning && h('p', { role: 'status' }, inputWarning),
          ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-handoff-bar dsh-handoff-icon-trigger',
            'data-status': status,
            disabled: waiting,
            'aria-expanded': !waiting && open ? 'true' : 'false',
            'aria-controls': panelId,
            'aria-label': triggerLabel,
            title: canOpen ? triggerLabel + ' · ' + linkedId : triggerLabel,
            style: { color: accent },
            onClick: canOpen ? openNewSession : () => setOpen(!open),
          },
          h('svg', {
            className: 'dsh-handoff-icon', width: 16, height: 16, viewBox: '0 0 24 24',
            fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round',
            strokeLinejoin: 'round', 'aria-hidden': 'true',
          }, h('path', { d: 'M3 7h18l-4-4M21 17H3l4 4' })),
        ),
      )
    }

    const styles = `
      .dsh-handoff-root {
        position: relative;
        display: inline-flex;
        align-items: center;
        margin: 0;
        width: auto;
        min-height: 0;
        font-family: inherit;
        color: var(--dsw-alias-label-primary, #1a1a1a);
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
      .dsh-handoff-icon { flex: 0 0 auto; }
      .dsh-handoff-bar[data-status="pending"] .dsh-handoff-icon {
        animation: dsh-handoff-pulse 1.8s ease-in-out infinite;
      }
      @keyframes dsh-handoff-pulse {
        0%, 100% { opacity: 1; }
        50% { opacity: .55; }
      }
      @media (prefers-reduced-motion: reduce) {
        .dsh-handoff-icon { animation: none !important; }
      }
      .dsh-handoff-pop {
        --handoff-muted: var(--dsw-alias-label-secondary, #646970);
        --handoff-line: var(--dsw-alias-border-l1, rgba(0,0,0,.12));
        position: absolute;
        bottom: calc(100% + 6px);
        left: 0;
        box-sizing: border-box;
        width: min(340px, calc(100vw - 64px));
        z-index: 40;
        max-height: min(70vh, 560px);
        overflow: auto;
        padding: 12px 14px;
        font-size: 12px;
        line-height: 1.5;
        white-space: normal;
        overflow-wrap: anywhere;
        border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12));
        border-radius: 12px;
        background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-base, #fff));
        box-shadow: 0 12px 32px rgba(0, 0, 0, .18);
      }
      .dsh-handoff-pop p, .dsh-handoff-pop small {
        display: block; margin: 0; color: var(--handoff-muted); font-size: 11px;
      }
      .dsh-handoff-pop p:not(:empty) { margin-top: 5px; }
      .dsh-handoff-pop-head { display: flex; align-items: center; gap: 10px; }
      .dsh-handoff-pop-head strong { font-size: 14px; flex: none; }
      .dsh-handoff-pop-head span { font-size: 11px; }
      .dsh-handoff-icon-button {
        flex: none;
        margin-left: auto;
        padding: 0;
        width: 24px;
        height: 24px;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--handoff-muted);
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
      }
      .dsh-handoff-icon-button:hover { background: var(--dsw-alias-bg-layer-2, rgba(0,0,0,.05)); }
      .dsh-handoff-workers ul { max-height: 120px; overflow: auto; padding: 0; margin: 5px 0 0; }
      .dsh-handoff-workers li { display: flex; gap: 8px; justify-content: space-between; font-size: 11px; line-height: 1.7; }
      .dsh-handoff-workers li span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dsh-handoff-workers li span:last-child { flex-shrink: 0; }
      .dsh-handoff-session-toggle-label {
        display: flex; align-items: center; justify-content: space-between; gap: 12px;
        margin-top: 10px; cursor: pointer;
      }
      .dsh-handoff-session-toggle-label input {
        appearance: none; box-sizing: border-box; margin: 0; padding: 3px; border: 0; flex: none;
        width: 36px; height: 22px; border-radius: 20px; cursor: pointer;
        background: var(--dsw-alias-state-idle-primary, rgba(0,0,0,.2));
      }
      .dsh-handoff-session-toggle-label input::before {
        content: ''; display: block; width: 16px; height: 16px; border-radius: 50%;
        background: var(--dsw-alias-bg-base, #fff); transition: transform .16s ease;
      }
      .dsh-handoff-session-toggle-label input:checked { background: var(--dsw-alias-brand-primary, #2563eb); }
      .dsh-handoff-session-toggle-label input:checked::before { transform: translateX(14px); }
      .dsh-handoff-session-toggle-label input:disabled { cursor: default; opacity: .55; }
      .dsh-handoff-pop summary {
        display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px;
        min-height: 28px; cursor: pointer; list-style: none; color: var(--handoff-muted);
      }
      .dsh-handoff-pop summary::-webkit-details-marker { display: none; }
      .dsh-handoff-pop summary::after {
        content: ''; width: 6px; height: 6px; margin: 0 3px 3px;
        border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg);
      }
      .dsh-handoff-pop details[open] > summary::after { transform: rotate(225deg); margin-bottom: -3px; }
      .dsh-handoff-pop summary:hover { color: var(--dsw-alias-label-primary); }
      .dsh-handoff-stats {
        border-block: 1px solid var(--handoff-line); margin: 10px 0; padding: 6px 0;
        font-variant-numeric: tabular-nums;
      }
      .dsh-handoff-stats summary { justify-content: space-between; }
      .dsh-handoff-metric { display: inline-flex; gap: 5px; align-items: baseline; }
      .dsh-handoff-metric b { color: var(--dsw-alias-label-primary, #1a1a1a); font-size: 13px; font-weight: 600; }
      .dsh-handoff-stats dl { margin: 4px 0; }
      .dsh-handoff-stats dl div { display: flex; justify-content: space-between; gap: 8px; }
      .dsh-handoff-stats dt { color: var(--handoff-muted); }
      .dsh-handoff-stats dd { margin: 0; }
      .dsh-handoff-fill-progress {
        display: flex; align-items: center; gap: 10px; margin: 4px 0;
        color: var(--handoff-muted); font-size: 11px;
      }
      .dsh-handoff-fill-progress[role=progressbar]::after {
        content: ''; flex: 1; height: 3px; border-radius: 3px;
        background: linear-gradient(to right, currentColor var(--fill-progress), var(--handoff-line) 0);
      }
      .dsh-handoff-actions {
        display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 8px;
      }
      .dsh-handoff-options { min-width: 0; margin-right: auto; }
      .dsh-handoff-options[open] { flex-basis: 100%; }
      .dsh-handoff-options summary { justify-content: flex-start; width: fit-content; }
      .dsh-handoff-options label, .dsh-handoff-prompt-head, .dsh-handoff-prompt-actions {
        display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px;
      }
      .dsh-handoff-mode-select {
        min-height: 28px; width: 58%; min-width: 0; padding: 0 6px;
        border: 1px solid var(--handoff-line);
        border-radius: 7px;
        background: var(--dsw-alias-bg-layer-1, #fff);
        color: var(--dsw-alias-label-primary, #1a1a1a);
        font: inherit;
      }
      .dsh-handoff-prompt-head small { margin-left: auto; }
      .dsh-handoff-link {
        padding: 4px 2px;
        border: 0;
        background: transparent;
        color: var(--dsw-alias-brand-primary, #2563eb);
        font: inherit;
        cursor: pointer;
      }
      .dsh-handoff-link:hover { text-decoration: underline; }
      .dsh-handoff-prompt-input {
        display: block;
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
        resize: vertical;
      }
      .dsh-handoff-pop :focus-visible {
        outline: 2px solid var(--dsw-static-blue-500, #2563eb);
        outline-offset: 1px;
      }
      .dsh-handoff-button {
        min-height: 30px;
        padding: 0 12px;
        border-radius: 8px;
        font: inherit;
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
        background: var(--dsw-alias-brand-primary, #2563eb);
        color: var(--dsw-alias-bg-base, #fff);
      }
      .dsh-handoff-button-primary:hover { filter: brightness(1.05); }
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
