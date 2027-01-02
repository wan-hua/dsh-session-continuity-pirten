/**
 * Session Continuity — Client half.
 *
 * The composer button shows handoff status and read-only counts from the
 * Host projection. Manual handoffs run /handoff without touching the composer.
 *
 * The panel and bundle settings share the Host's configuration form.
 */

window.__ModuleLoader__.load({
  id: 'dsh-session-continuity-pirten',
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
        archiveHint: '新会话就绪且后台回传完成后尝试归档。旧会话仍有待处理的用户输入或未核实变更时不会归档。',
        language: '交接文档与新会话引导语言',
        handoffDir: '交接目录',
        dirHint: '相对于会话工作目录，也可填写绝对路径。',
        manual: '仅手动交接',
        subagent: '子代理会话',
        subagentDesc: '本地子代理可在此执行 /handoff，由原父级代理树接收替代任务结果。',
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
        fillHint: '主会话和本地子代理分别计步。纯文本回复后，步数不足时只读项目文档，读完即停。摘录会进入会话历史，可能发送给模型。每步都会额外请求模型，增加等待时间和 Token 用量，也可能增加费用。可随时停止。',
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
        redactionHint: '开启后，未按会话停用的 pi-ai 请求会遮蔽已识别敏感值；不支持的适配器或无法挂钩时会阻止请求。规则可能误报或漏报，不扫描附件，也不改写原始会话记录。',
        transcriptGroup: '会话转录',
        transcript: '另存可检索的转录',
        transcriptRedactionEnabled: '脱敏转录副本',
        transcriptRedactionHint: '遮蔽新导出转录中已识别的敏感内容，不改写原始会话或已有转录。',
        transcriptMaxChars: '转录字符上限',
        lengthHint: '10,000 至 2,000,000，超出时省略中间部分。',
        transcriptToolOutput: '包含工具结果',
        toolOutputHint: '关闭后，转录仍会记录工具调用参数。',
        transcriptReasoning: '包含推理内容',
        subagentGroup: '子智能体',
        limitWorkerMode: '自动达限交接策略',
        wait: '等待子代理完成后交接',
        background: '先交接，子代理后台继续',
        limitWorkerHint: '后台模式让新会话先接手，原会话保留本地子代理并转交结果。无法确认运行状态时仍会等待。',
        disableSubagentHistoryInheritance: '阻止子代理继承父会话历史',
        subagentHistoryHint: '本地 fork 子代理改用 spawn 新会话，并要求任务提示自包含。继承型外部提供方会被阻止启动。普通会话 fork 不受影响。',
        upstreamWorkers: '原会话子代理',
        upstreamTasks: '原会话共享任务',
        upstreamRunning: '后台交接中',
        upstreamBlocked: '后台回传需核实',
        upstreamDelivered: '后台结果已送达',
        upstreamUnavailable: '原会话状态不可用',
        upstreamBoardError: '原任务板状态不可用',
        source: '原会话',
        subagents: '子代理快照',
        subagentsHint: '仅普通手动交接可请求打断。关闭快照不会关闭达限交接的结果回传。',
        off: '不记录快照',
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
        model: '下个会话模型',
        modelInherit: '继承当前模型',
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
        noData: '等待会话数据…',
        close: '关闭',
        aria: '会话交接状态',
        unavailable: '当前会话无法执行 /handoff 命令。',
        commandError: '无法确认 /handoff 是否已执行。请检查会话状态后再试。',
        invalidSelection: '所选模式或模型不可用，请重新选择。',
      },
      en: {
        behavior: 'Handoff behavior',
        autoHandoff: 'Automatic handoff',
        autoHint: 'Hand off a top-level session when a turn ends at the output token limit or the server requires a new session because turns ran out or the context limit is near. When off, you can still use /handoff or Hand off now.',
        autoOpenNewSession: 'Switch to the new session automatically',
        openHint: 'Open the new session after confirmed startup, including after /handoff.',
        autoArchiveOldSession: 'Automatically archive the old session after handoff',
        archiveHint: 'Archive once the new session is ready and background results arrive, unless the old session has pending user input or unverified changes.',
        language: 'Document and continuation language',
        handoffDir: 'Handoff directory',
        dirHint: 'Relative to the session working directory, or an absolute path.',
        manual: 'Manual handoff only',
        subagent: 'Subagent session',
        subagentDesc: 'Local subagents can run /handoff here. The original parent tree receives the replacement task result.',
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
        fillHint: 'The main session and local subagents count steps separately. After a text-only reply, fill missing steps by reading project documents until no excerpts remain. Excerpts enter the session history and may be sent to the model. Each extra model request adds time and tokens and may cost more. You can stop at any time.',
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
        redactionHint: 'When enabled, recognized sensitive values are masked in pi-ai requests unless the Session is opted out; unsupported adapters or unavailable hooks block the request. Rules may miss or misidentify text. Attachments and original session records are unchanged.',
        transcriptGroup: 'Session transcript',
        transcript: 'Save a searchable transcript',
        transcriptRedactionEnabled: 'Redact transcript copies',
        transcriptRedactionHint: 'Mask recognized sensitive content in new transcript exports. Original sessions and existing transcripts are unchanged.',
        transcriptMaxChars: 'Transcript character limit',
        lengthHint: '10,000 to 2,000,000. The middle is omitted if the limit is exceeded.',
        transcriptToolOutput: 'Include tool results',
        toolOutputHint: 'The transcript still records tool call arguments when this is off.',
        transcriptReasoning: 'Include reasoning',
        subagentGroup: 'Subagents',
        limitWorkerMode: 'Automatic handoff at a limit',
        wait: 'Wait for subagents to finish',
        background: 'Hand off first, keep subagents running',
        limitWorkerHint: 'In background mode the new session starts first. The source keeps local subagents and relays results. If their activity cannot be verified, handoff still waits.',
        disableSubagentHistoryInheritance: 'Prevent subagents inheriting parent history',
        subagentHistoryHint: 'Local fork subagents are routed through spawn with a self-contained task reminder. History-inheriting external providers are blocked. Ordinary Session forks are unaffected.',
        upstreamWorkers: 'Source subagents',
        upstreamTasks: 'Source shared tasks',
        upstreamRunning: 'Background handoff in progress',
        upstreamBlocked: 'Check background delivery',
        upstreamDelivered: 'Background results delivered',
        upstreamUnavailable: 'Source status unavailable',
        upstreamBoardError: 'Source task board unavailable',
        source: 'Source session',
        subagents: 'Subagent snapshots',
        subagentsHint: 'Only ordinary manual handoffs can request interruption. Turning off snapshots does not disable result delivery at a limit.',
        off: 'No snapshots',
        keep: 'Record only',
        interrupt: 'Record and request interruption',
        subagentTakeover: 'Write resume instructions for unfinished tasks with details',
        subagentMaxItems: 'Direct subagent detail limit',
        itemsHint: 'From 0 to 50. When recording is on, even 0 keeps an index of unconfirmed work at all depths.',
        subagentChars: 'Task or progress excerpt length',
        excerptHint: '200 to 8,000 characters per field.',
        settingsLoading: 'Loading settings…',
        settingsUnavailable: 'Settings unavailable. Check that the Session Continuity component is enabled.',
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
        model: 'Next session model',
        modelInherit: 'Inherit current model',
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
        noData: 'Waiting for session data…',
        close: 'Close',
        aria: 'Session handoff status',
        unavailable: 'The /handoff command is unavailable in this session.',
        commandError: 'Could not confirm /handoff execution. Check the session before retrying.',
        invalidSelection: 'The chosen mode or model is unavailable. Please select again.',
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
      const saved = { limitWorkerMode: 'wait', sessionFillEnabled: false, sessionFillThreshold: 20,
        contentRedactionEnabled: false, disableSubagentHistoryInheritance: false, ...base.value }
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
      const row = (key, control, hint) => h('label', { className: 'hs-row' },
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
              onChange: e => change('handoffDir', e.target.value) }), 'dirHint')),
          section('fillGroup',
            toggle('sessionFillEnabled', 'fillHint'),
            row('sessionFillThreshold', number('sessionFillThreshold', 1, 100))),
          section('privacyGroup', toggle('contentRedactionEnabled', 'redactionHint')),
          section('transcriptGroup',
            toggle('transcript'),
            toggle('transcriptRedactionEnabled', 'transcriptRedactionHint'),
            row('transcriptMaxChars', number('transcriptMaxChars', 10000, 2000000), 'lengthHint'),
            toggle('transcriptToolOutput', 'toolOutputHint'), toggle('transcriptReasoning')),
          section('subagentGroup',
            row('limitWorkerMode', select('limitWorkerMode', [['wait', t('wait')], ['background', t('background')]]), 'limitWorkerHint'),
            toggle('disableSubagentHistoryInheritance', 'subagentHistoryHint'),
            row('subagents', select('subagents', ['off', 'keep', 'interrupt'].map(key => [key, t(key)])), 'subagentsHint'),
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
      .dsh-handoff-settings small { display: block; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); }
      .dsh-handoff-settings span small { margin-top: 3px; }
      .dsh-handoff-settings :is(input,select,button) {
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

    const backgroundLabel = status => status === 'running' ? 'upstreamRunning' : status === 'delivered' ? 'upstreamDelivered'
      : status === 'blocked' ? 'upstreamBlocked' : 'upstreamUnavailable'

    // Use only Host-confirmed links. The source board remains the single writer.
    function sourceIds(view, target) {
      return Array.isArray(view?.backgroundSources)
        ? [...new Set(view.backgroundSources.filter(id => typeof id === 'string' && id && id !== target))] : []
    }

    function observeUpstream(scope, target, tasks, locale, t) {
      const { list } = scope.sessions
      let previous, revision, cached = []
      return {
        subscribe(listener) {
          const off = list.subscribe(listener)
          const languageOff = locale?.subscribe?.(listener)
          return () => { off(); languageOff?.() }
        },
        getSnapshot() {
          const byId = list.getSnapshot().projectionsBySession
          const lang = locale?.getSnapshot?.()?.revision
          if (byId === previous && lang === revision) return cached
          previous = byId
          revision = lang
          cached = sourceIds(byId?.[target]?.values?.[PROJECTION_KEY], target).flatMap(id => {
            const values = byId[id]?.values
            const background = values?.[PROJECTION_KEY]?.background
            const board = values?.agentTeam
            const workspace = serviceOf(scope, 'uiWorkspace')
            const action = values && workspace?.openSession ? { kind: 'goto', onClick: () => workspace.openSession(id) } : undefined
            const row = (key, text, status, ...details) => ({
              id: JSON.stringify([id, key]), text, status, time: null, action,
              details: { description: [`${t('source')}: ${id}`, ...details.filter(Boolean)] },
            })
            if (tasks) {
              if (board?.failure) return [row(null, t('upstreamBoardError'), 'attention')]
              if (board?.enabled === false || !Array.isArray(board?.tasks)) return []
              return board.tasks.filter(task => task.status !== 'deleted').map(task => row(task.id, task.subject,
                task.status === 'completed' ? 'done' : task.status === 'in_progress' ? 'running' : 'waiting',
                task.ownerName || task.ownerId, task.description))
            }
            const workers = (background?.workers ?? []).map(w => row(w.id, w.label || w.id,
              w.status === 'completed' ? 'done' : w.status === 'running' ? 'running' : 'attention'))
            if (!background || background.status === 'blocked' || !workers.length) {
              workers.unshift(row(null, t(backgroundLabel(background?.status)),
                background?.status === 'delivered' ? 'done' : background?.status === 'running' ? 'running' : 'attention'))
            }
            return workers
          })
          return cached
        },
      }
    }

    function BackgroundSummary({ ids, list, workspace, t }) {
      const byId = React.useSyncExternalStore(
        React.useCallback(listener => list?.subscribe?.(listener) ?? (() => {}), [list]),
        () => list?.getSnapshot?.()?.projectionsBySession,
      )
      return h('div', { className: 'dsh-handoff-workers' }, h('ul', null, ...ids.map(id => {
        const values = byId?.[id]?.values
        const status = values?.[PROJECTION_KEY]?.background?.status
        return h('li', { key: id }, h('span', { title: id }, t(backgroundLabel(status)), ' · ', id.slice(-8)),
          values && workspace?.openSession && h('button', { type: 'button', className: 'dsh-handoff-button',
            title: id, onClick: () => workspace.openSession(id) }, t('openSource')))
      })))
    }

    function HandoffStrip(props) {
      const { useProjection, sessionId, t, getUiWorkspace, getSessions, form } = props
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
      const [commandBusy, setCommandBusy] = React.useState(false)
      const [preset, setPreset] = React.useState('')
      const [model, setModel] = React.useState('')
      const [toggleBusy, setToggleBusy] = React.useState(false)
      const [toggleStatus, setToggleStatus] = React.useState('')
      const [commandError, setCommandError] = React.useState('')
      const rootRef = React.useRef(null)
      const toggleRef = React.useRef(null)
      const panelId = `dsh-handoff-panel-${String(sessionId).replace(/[^a-zA-Z0-9_-]/g, '-')}`
      const panelTitleId = `${panelId}-title`

      React.useEffect(() => {
        if (!open) return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false)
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
      }, [open])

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
        const skip = () => {
          const current = form?.getSnapshot?.()?.value
          return autoOpenedSessions.has(key) || current?.autoOpenNewSession === false || current?.disabledSessionIds?.includes?.(String(sessionId))
        }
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

      const automatic = view?.fillScope === 'main' && (saved?.autoHandoff ?? view.autoHandoff) === true
      const child = view?.fillScope === 'subagent'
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
      const pending = view?.handoffPending === true || commandBusy
      const waiting = view == null
      const status = waiting ? 'loading' : !sessionEnabled ? 'disabled' : succeeded ? 'done'
        : pending ? 'pending' : failed ? 'failed' : child ? 'subagent' : automatic ? 'server' : 'manual'
      const idle = status === 'server' || status === 'manual'
      const accent = waiting || !sessionEnabled ? 'var(--dsw-alias-label-tertiary)'
        : succeeded ? 'var(--dsw-alias-state-success-primary)' : failed ? 'var(--dsw-alias-state-error-primary)'
        : pending ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)'
      // Only a failed incoming continuation must be retried in its previous session.
      const failedStartup = failed && (view.startupFailed ?? (!view.newSessionId && !view.handoffStage && !!view.previousSessionId))
      const linkedId = view?.newSessionId || (failedStartup && view.previousSessionId)
      const canOpen = sessionEnabled && (succeeded || failed || pending) && typeof linkedId === 'string' && linkedId !== ''
      const retry = (failed && !failedStartup) || (succeeded && view.background?.status === 'blocked')
      const openOnly = canOpen && !retry
      const session = getSessions()?.binding?.(sessionId)?.session
      const commandReady = typeof session?.command === 'function'
      const inputWarning = inputReady !== true ? t(inputReady === false ? 'handoffInputBlocked' : 'handoffInputUnavailable')
        : !commandReady ? t('unavailable') : undefined
      const canRequestHandoff = sessionEnabled && commandReady && inputReady === true && !pending &&
        (idle || retry || (child && !succeeded))
      const stage = view?.handoffStage && !succeeded ? t(view.handoffStage) : ''
      const workerWait = pending && view?.workerWait
      const upstream = sourceIds(view, sessionId)
      const confirmation = view?.handoffConfirmation
      const completedLabel = confirmation === 'tool' ? t('toolConfirmed') : confirmation === 'text' ? t('textConfirmed') : t('done')
      const statusLabel = !sessionEnabled ? t('sessionDisabled') : succeeded ? completedLabel : pending ? stage || t('handoff')
        : failed ? t('failed') : t(child ? 'subagent' : automatic ? 'serverLimit' : 'manual')
      const description = !sessionEnabled ? t('sessionDisabledDesc') : succeeded ? t('doneDesc') : workerWait ? t('waitHint')
        : pending ? t('waiting') : child ? t('subagentDesc') : failed ? t('failedDesc') : t(automatic ? 'serverLimitDesc' : 'manualDesc')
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

      async function requestHandoff() {
        if (!canRequestHandoff) return
        let line = '/handoff'
        if (!retry) {
          const validPreset = !preset || (!/\s/.test(preset) && presets.some(row => row.id === preset && !row.broken))
          const validModel = !model || (/^[^/\s]+\/\S+$/.test(model) && models.some(row => row.id === model))
          if (!validPreset || !validModel) {
            setCommandError('invalidSelection')
            return
          }
          if (preset) line += ` --preset=${preset}`
          if (model) line += ` ${model}`
        }
        setCommandBusy(true)
        setCommandError('')
        try {
          const result = await session.command(line)
          if (!result.ok) setCommandError('commandError')
          else if (!result.value.matched) setCommandError('unavailable')
          else setOpen(false)
        } catch {
          setCommandError('commandError')
        } finally {
          setCommandBusy(false)
        }
      }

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
            sessionEnabled && view.background && h('p', null, t(backgroundLabel(view.background.status))),
            sessionEnabled && upstream.length > 0 && h(BackgroundSummary, {
              ids: upstream, list: getSessions()?.list, workspace: getUiWorkspace(), t,
            }),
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
              idle && commandReady && (presets.length > 0 || models.length > 0) && h('details', { className: 'dsh-handoff-options' },
                h('summary', null, t('options')),
                presets.length > 0 && h('label', null, t('mode'),
                  h('select', { className: 'dsh-handoff-mode-select', value: preset, onChange: e => setPreset(e.target.value) },
                    h('option', { value: '' }, t('modeInherit')),
                    ...presets.map(row => h('option', { key: row.id, value: row.id, disabled: row.broken === true },
                      `${row.name ?? row.id}${row.isDefault === true ? ` · ${t('modeDefault')}` : ''}${row.broken === true ? t('modeBroken') : ''}`)))),
                models.length > 0 && h('label', null, t('model'),
                  h('select', { className: 'dsh-handoff-mode-select', value: model, onChange: e => setModel(e.target.value) },
                    h('option', { value: '' }, t('modelInherit')),
                    ...models.map(row => h('option', { key: row.id, value: row.id }, `${row.providerName ?? row.provider} · ${row.name ?? row.model}`))))),
              canOpen && retry && h('button', { type: 'button', className: 'dsh-handoff-button', onClick: openNewSession }, openLabel),
              h('button', {
                type: 'button', className: 'dsh-handoff-button dsh-handoff-button-primary',
                onClick: openOnly ? openNewSession : requestHandoff,
                disabled: !openOnly && !canRequestHandoff, title: openOnly ? undefined : inputWarning,
              }, openOnly ? openLabel : pending ? t('handoff') : retry ? t('retry') : succeeded ? t('done') : t('now'))),
            !openOnly && inputWarning && h('p', { role: 'status' }, inputWarning),
            !openOnly && commandError && h('p', { role: 'alert' }, t(commandError)),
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
            onClick: () => setOpen(!open),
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
      .dsh-handoff-options label {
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
          ctx.inject(['sessions', 'sessionPanelActivities'], scope => {
            for (const [id, key, order] of [['handoff-workers', 'upstreamWorkers', 205], ['handoff-tasks', 'upstreamTasks', 255]]) {
              scope.effect(() => scope.sessionPanelActivities.register({
                id, order, showOnIsland: false, title: () => t(key),
                observe: target => observeUpstream(scope, target, id === 'handoff-tasks', locale, t),
              }), `session-handoff: ${id}`)
            }
          })
          ctx.inject(['configForms'], child => {
            child.slots.inject('plugins.bundle.config', () => child.slots.register(
              { name: 'plugins.bundle.config', key: 'dsh-session-continuity-pirten' },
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
