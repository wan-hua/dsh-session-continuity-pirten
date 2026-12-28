/**
 * Session Handoff — Client half.
 *
 * A compact status strip in the composer dock. It reads the host-owned
 * `sessionHandoffPressure` projection (wired by index.js) and explains, in
 * plain language, whether this conversation is still healthy or should hand
 * off. The primary action puts a handoff request into the composer and sends
 * it, so the model can decide the exact checkpoint itself.
 *
 * The dock uses the projection and InputActions. The bundle settings page
 * edits the Host entry through DSH's shared configuration form.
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
        openHint: '模型完成交接后切换。直接使用 /handoff 时需手动打开。',
        autoArchiveOldSession: '交接后自动归档旧会话',
        archiveHint: '续接提示入队后，等旧会话空闲再尝试归档。归档会取消置顶，保留历史记录。',
        concludeTurn: '交接成功后结束当前轮次',
        language: '交接文档与续接指令语言',
        handoffDir: '交接目录',
        dirHint: '相对于会话工作目录，也可填写绝对路径。',
        template: '「现在交接」提示词',
        templateHint: '面板中为本设备设置的提示词优先。最多 4000 个字符。',
        thresholds: '压力阈值',
        turnsEnabled: '轮数阈值',
        stepsEnabled: '步数阈值',
        contextEnabled: '上下文阈值',
        contextHint: '同时控制上下文占比、Token 数和缓存未命中时的增幅。',
        thresholdHint: '仅启用的指标参与压力判断。关闭后仍保留统计和已保存的阈值。占比用 0 到 1 表示，例如 0.6 代表 60%。',
        thresholdOff: '阈值已关闭',
        manual: '仅手动交接',
        manualDesc: '所有压力阈值均已关闭。仍可在此交接或使用 /handoff。',
        metric: '指标',
        ratioLabel: '上下文占比',
        tokensLabel: '上下文 Token 数',
        coldCacheBoost: '缓存未命中时的增幅',
        cacheHint: '命中率越低，越早提示。设为 0 关闭，最大为 4。',
        cacheGroup: '模型上下文缓存',
        sessionIdReuseEnabled: '会话 ID 复用',
        reuseHint: '支持 OpenAI Chat Completions、Responses、Codex、Azure OpenAI Responses 及兼容接口，不支持 DeepSeek 官方直连。工作区、目录、提供方、模型、接口和地址相同时，新会话首步可沿用低于步数阈值的空闲会话的缓存 ID。本地 ID 和历史不变。点击输入框下方的复用状态查看详情。',
        reuse_reused: '已复用', reuse_own: '未复用', reuse_fresh: '新分配', reuse_lent: '已借出',
        reuse_waiting: '等待请求', reuse_unsupported: '不支持复用', reuse_unknown: '暂无记录',
        why_reused: '最近一次主请求使用了其他会话的缓存 ID。',
        why_lent: '原缓存 ID 已借给其他会话，下次请求将重新确定缓存 ID。',
        why_fresh: '原 ID 已借出，最近一次主请求使用了新分配的缓存 ID。',
        why_waiting: '发起首次模型请求后，可在这里查看复用结果。',
        why_noMatch: '没有符合条件的空闲短会话。',
        why_notFirst: '仅在新会话的第一步尝试复用。',
        why_route: '请求环境已变化，本次未使用借入的 ID。',
        why_api: '当前模型接口不支持复用。',
        why_session: '仅普通顶层会话或能确定根会话的本地子代理可参与复用；子代理仅在同一子代理树内互借。',
        why_host: '当前版本的宿主不支持会话 ID 复用。',
        why_unknown: '没有可核实的请求记录，暂时无法判断是否复用。',
        eligibility_eligible: '当前空闲且步数低于阈值，可供匹配的新会话尝试复用（不保证复用成功）。',
        eligibility_busy: '当前会话仍在运行或未空闲，不能作为可复用来源。',
        eligibility_limit: '当前步数已达到或超过阈值，不能作为可复用来源。',
        eligibility_route: '当前环境与新会话不匹配，不能作为可复用来源。',
        eligibility_unknown: '当前资格无法确认；不会假定此会话可复用。',
        currentEligibility: '当前出借资格', currentSteps: '本会话步数', reuseHistory: '上次请求结果', reuseHistoryReason: '上次未复用原因', reuseBorrowedIn: '上次已借入', reuseUnavailable: '资格未知',
        reuse_eligible: '可复用', reuse_busy: '运行中', reuse_limit: '已达阈值', reuse_route: '环境不符',
        reuse_updating: '更新中',
        eligibility_updating: '复用资格正在同步，暂不判断当前是否可复用。',
        handoffInputBlocked: '请先发送或处理当前草稿、引用和附件；交接不会替换未发送的输入。',
        handoffInputUnavailable: '无法读取当前输入状态，交接已暂时禁用以保护草稿。',
        upstreamId: '上游缓存 ID', previousId: '原缓存 ID', localId: '本地会话 ID',
        copy: '复制', copied: '已复制', copyFailed: '复制失败，请手动选择 ID 复制。',
        reuseSource: '来源会话', reuseTarget: '借给会话', sourceSteps: '来源步数 / 阈值',
        relatedUnavailable: '会话不可用', relatedFailed: '暂时无法打开此会话。',
        requestModel: '请求模型', requestApi: '接口类型',
        reusedAt: '复用时间', lentAt: '借出时间', requestAt: '请求时间',
        sessionIdReuseThreshold: '复用步数阈值',
        badReuseThreshold: '复用步数阈值必须是正整数。',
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
        badOrder: '{metric}应满足：留意 ≤ 建议交接 ≤ 尽快交接。',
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
        health: '健康',
        watch: '留意',
        recommended: '建议交接',
        urgent: '尽快交接',
        healthDesc: '已启用的指标均未达到留意阈值。',
        watchDesc: '有指标达到留意阈值，请在下一个检查点记录进展。',
        recommendedDesc: '建议在下一个检查点交接。',
        urgentDesc: '请完成当前动作后尽快交接。',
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
        threshold: '建议阈值',
        step1: '写入交接文档',
        step2: '开启新会话',
        step3: '续接指令入队',
        later: '稍后',
        now: '现在交接',
        early: '提前交接',
        handoff: '交接中…',
        done: '已交接',
        doneDesc: '本会话已完成交接，新会话已就绪。',
        openNew: '打开新会话',
        autoOpened: '已自动切换到新会话',
        sent: '已发送交接指令',
        noData: '等待会话数据…',
        open: '查看',
        close: '关闭',
        aria: '会话交接状态',
        note: '点击后会发送一条交接指令；模型会先判断当前是否处于可安全停下的检查点。',
        unavailable: '当前会话不可输入，无法发起交接。',
        handoffPrompt: '当前会话压力等级：{level}（上下文 {pct}，{turn} 轮，{step} 步）。请现在执行会话交接：先判断当前是否处于可安全停下的检查点；如果是，就写一份完整交接文档并调用 session_handoff 开启新会话；如果不是，请说明还差哪一步，完成后再交接。',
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
        openHint: 'Applies to model-initiated handoffs. Open the session manually after /handoff.',
        autoArchiveOldSession: 'Automatically archive the old session after handoff',
        archiveHint: 'Once the continuation prompt is queued, the plugin tries to archive the old session when idle. Archiving unpins it but keeps its history.',
        concludeTurn: 'End the current turn after a successful handoff',
        language: 'Document and continuation language',
        handoffDir: 'Handoff directory',
        dirHint: 'Relative to the session working directory, or an absolute path.',
        template: 'Hand off now instruction',
        templateHint: 'A device-specific instruction in the panel takes priority. Up to 4,000 characters.',
        thresholds: 'Pressure thresholds',
        turnsEnabled: 'Turn thresholds',
        stepsEnabled: 'Step thresholds',
        contextEnabled: 'Context thresholds',
        contextHint: 'Controls context ratio, token count and cold cache boost together.',
        thresholdHint: 'Only enabled metrics affect pressure. Turning them off keeps the counts and saved thresholds. Enter a ratio from 0 to 1, e.g. 0.6 for 60%.',
        thresholdOff: 'Thresholds off',
        manual: 'Manual handoff only',
        manualDesc: 'All pressure thresholds are off. You can still hand off here or use /handoff.',
        metric: 'Metric',
        ratioLabel: 'Context ratio',
        tokensLabel: 'Context tokens',
        coldCacheBoost: 'Cold cache boost',
        cacheHint: 'A lower hit rate raises pressure sooner. Set to 0 to disable. Maximum: 4.',
        cacheGroup: 'Model context cache',
        sessionIdReuseEnabled: 'Reuse session IDs',
        reuseHint: 'Supports OpenAI Chat Completions, Responses, Codex, Azure OpenAI Responses and compatible APIs, not direct DeepSeek connections. A new session can reuse an idle session’s cache ID on its first step if the idle session is below the step limit and the workspace, directory, provider, model, API and endpoint match. Local IDs and histories stay separate. Click the status below the composer for details.',
        reuse_reused: 'Reused', reuse_own: 'Not reused', reuse_fresh: 'New ID', reuse_lent: 'Lent out',
        reuse_waiting: 'Awaiting request', reuse_unsupported: 'Unsupported', reuse_unknown: 'No record',
        why_reused: 'The last main request used another session’s cache ID.',
        why_lent: 'Another session borrowed the previous cache ID. The next request will determine which ID to use.',
        why_fresh: 'The original ID was lent out. The last main request used a newly assigned cache ID.',
        why_waiting: 'The result will appear after the first model request.',
        why_noMatch: 'No eligible idle session was available.',
        why_notFirst: 'Only the first step of a new session can borrow an ID.',
        why_route: 'The request environment changed. This request did not use the borrowed ID.',
        why_api: 'This model API does not support reuse.',
        why_session: 'Reuse is limited to ordinary top-level sessions and local subagents with a determinable root; subagents can borrow only within the same subagent tree.',
        why_host: 'This version of the host does not support session ID reuse.',
        why_unknown: 'No request record is available to verify reuse.',
        eligibility_eligible: 'Idle and below the step threshold: a matching new session may reuse this ID (not guaranteed).',
        eligibility_busy: 'This session is running or not idle, so it cannot be a reuse source.',
        eligibility_limit: 'The current step count has reached or exceeded the threshold, so it cannot be a reuse source.',
        eligibility_route: 'The current environment does not match, so this session cannot be a reuse source.',
        eligibility_unknown: 'Eligibility cannot be confirmed; this session is not assumed reusable.',
        currentEligibility: 'Current lending eligibility', currentSteps: 'This session steps', reuseHistory: 'Last request', reuseHistoryReason: 'Reason not reused last time', reuseBorrowedIn: 'Borrowed last time', reuseUnavailable: 'Eligibility unknown',
        reuse_eligible: 'Reusable', reuse_busy: 'Running', reuse_limit: 'At step limit', reuse_route: 'Environment mismatch',
        reuse_updating: 'Updating',
        eligibility_updating: 'Reuse eligibility is syncing; current eligibility is not yet confirmed.',
        handoffInputBlocked: 'Send or handle the current draft, references, and attachments first. Handoff will not replace unsent input.',
        handoffInputUnavailable: 'Current input state is unavailable. Handoff is disabled to protect your draft.',
        upstreamId: 'Upstream cache ID', previousId: 'Previous cache ID', localId: 'Local session ID',
        copy: 'Copy', copied: 'Copied', copyFailed: 'Could not copy. Select the ID and copy it manually.',
        reuseSource: 'Borrowed from', reuseTarget: 'Lent to', sourceSteps: 'Source steps / limit',
        relatedUnavailable: 'Session unavailable', relatedFailed: 'Could not open this session.',
        requestModel: 'Request model', requestApi: 'API',
        reusedAt: 'Reused at', lentAt: 'Lent at', requestAt: 'Requested at',
        sessionIdReuseThreshold: 'Step threshold for reuse',
        badReuseThreshold: 'The step threshold for reuse must be a positive integer.',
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
        badOrder: '{metric}: thresholds must not decrease from left to right.',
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
        health: 'Healthy',
        watch: 'Watch',
        recommended: 'Handoff recommended',
        urgent: 'Handoff soon',
        healthDesc: 'All enabled metrics are below their watch thresholds.',
        watchDesc: 'A metric has reached its watch threshold. Record your progress at the next checkpoint.',
        recommendedDesc: 'Consider handing off at the next checkpoint.',
        urgentDesc: 'Finish the current step and hand off as soon as possible.',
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
        threshold: 'Suggested at',
        step1: 'Write the handoff',
        step2: 'Open a fresh session',
        step3: 'Queue the continuation',
        later: 'Later',
        now: 'Hand off now',
        early: 'Hand off early',
        handoff: 'Handing off…',
        done: 'Handed off',
        doneDesc: 'This conversation handed off and the new session is ready.',
        openNew: 'Open new session',
        autoOpened: 'Switched to the new session',
        sent: 'Handoff request sent',
        noData: 'Waiting for session data…',
        open: 'Details',
        close: 'Close',
        aria: 'Session handoff status',
        note: 'Clicking sends a handoff request. The model first checks whether this is a safe checkpoint.',
        unavailable: 'This session cannot accept input right now.',
        handoffPrompt: 'Current session pressure: {level} (context {pct}, {turn} turns, {step} steps). Please perform the session handoff now: first decide whether this is a safe checkpoint. If it is, write a complete handoff and call session_handoff to open a fresh session. If not, state exactly what remains, finish it, then hand off.',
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
      ['turns', 'turns', 'turnsEnabled'], ['steps', 'steps', 'stepsEnabled'],
      ['context', 'ratioLabel', 'contextEnabled'], ['contextTokens', 'tokensLabel', 'contextEnabled'],
    ]
    const levels = [ ['Watch', 'watch'], ['Soft', 'recommended'], ['Urgent', 'urgent'] ]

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
      const saved = { turnsEnabled: true, stepsEnabled: true, contextEnabled: true,
        sessionIdReuseEnabled: false, sessionIdReuseThreshold: 20, contentRedactionEnabled: false, ...base.value }
      const changes = draft?.changes ?? {}
      const values = { ...saved, ...changes }
      // Keep hidden drafts for re-enabling before save, but show and retain the saved numbers while off.
      const inactive = new Set()
      for (const [key, , toggle] of metrics) {
        if (!values[toggle]) for (const [level] of levels) inactive.add(key + level)
      }
      if (!values.contextEnabled) inactive.add('coldCacheBoost')
      if (!values.sessionIdReuseEnabled) inactive.add('sessionIdReuseThreshold')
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
      const wrongOrder = metrics.find(([key, , toggle]) => {
        if (!values[toggle]) return false
        const row = levels.map(([level]) => values[key + level])
        return row.every(Number.isFinite) && (row[0] > row[1] || row[1] > row[2])
      })
      const badReuseThreshold = values.sessionIdReuseEnabled &&
        (!Number.isSafeInteger(values.sessionIdReuseThreshold) || values.sessionIdReuseThreshold < 1)
      const error = conflict ? 'changedElsewhere' : !values.handoffDir.trim() ? 'badDir'
        : wrongOrder ? 'badOrder' : badReuseThreshold ? 'badReuseThreshold' : ''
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
      const toggle = (key, hint) => row(key, h('input', {
        name: key, type: 'checkbox', role: 'switch', checked: values[key], 'aria-checked': values[key],
        onChange: e => change(key, e.target.checked),
      }), hint)
      const section = (key, ...children) => h('section', null, h('h3', null, t(key)), h('div', { className: 'hs-card' }, ...children))
      const draftMessage = edits.length < entries.length ? 'inactiveEdits' : 'unsaved'
      const message = !current.writable ? 'readOnly' : error || status || (draft ? draftMessage : '')
      return h('form', { className: 'dsh-handoff-settings', onSubmit: save },
        h('style', null, SETTINGS_CSS),
        h('fieldset', { disabled },
          section('behavior',
            toggle('autoHandoff', 'autoHint'), toggle('autoOpenNewSession', 'openHint'),
            toggle('autoArchiveOldSession', 'archiveHint'), toggle('concludeTurn'),
            row('language', select('language', [['zh', '中文'], ['en', 'English']])),
            row('handoffDir', h('input', { type: 'text', name: 'handoffDir', value: values.handoffDir, required: true,
              onChange: e => change('handoffDir', e.target.value) }), 'dirHint'),
            row('template', h('textarea', { name: 'handoffPrompt', rows: 3, maxLength: 4000, value: values.handoffPrompt,
              placeholder: t('promptHint'), onChange: e => change('handoffPrompt', e.target.value) }), 'templateHint', true)),
          section('thresholds',
            toggle('turnsEnabled'), toggle('stepsEnabled'), toggle('contextEnabled', 'contextHint'),
            h('div', { className: 'hs-metrics' },
              h('small', null, t('thresholdHint')),
              h('table', { 'aria-label': t('thresholds') },
                h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('metric')),
                  levels.map(([level, label]) => h('th', { key: level, scope: 'col' }, t(label))))),
                h('tbody', null, metrics.map(([key, metric]) => h('tr', { key },
                  h('th', { scope: 'row' }, t(metric)),
                  levels.map(([level, label]) => h('td', { key: level }, number(key + level, 0,
                    key === 'context' ? 1 : undefined, key === 'context' ? 'any' : 1, `${t(metric)} · ${t(label)}`)))))))),
            row('coldCacheBoost', number('coldCacheBoost', 0, 4, 'any'), 'cacheHint')),
          section('cacheGroup',
            toggle('sessionIdReuseEnabled', 'reuseHint'),
            row('sessionIdReuseThreshold', number('sessionIdReuseThreshold', 1))),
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
            message === 'badOrder' ? t(message).replace('{metric}', t(wrongOrder[1])) : message && t(message)),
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

    // Level colors must stay readable on both themes. Do not use
    // --dsw-alias-brand-primary here: in the DSH palette it maps to
    // neutral-bluish-1000 (near black), so the "watch" dot rendered black.
    // --dsw-static-blue-500 is a raw palette color and is re-declared per theme.
    const LEVEL_COLOR = {
      manual: 'var(--dsw-alias-label-secondary)',
      low: 'var(--dsw-alias-state-success-primary, #16a34a)',
      watch: 'var(--dsw-static-blue-500, #3b82f6)',
      recommended: 'var(--dsw-alias-state-warn-primary, #d97706)',
      urgent: 'var(--dsw-alias-state-error-primary, #dc2626)',
    }

    const LEVEL_RANK = { low: 0, watch: 1, recommended: 2, urgent: 3 }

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

    function levelOf(value, watch, soft, urgent) {
      if (value >= urgent) return 'urgent'
      if (value >= soft) return 'recommended'
      if (value >= watch) return 'watch'
      return 'low'
    }

    function pct(value) {
      return `${Math.round(value * 100)}%`
    }

    function metricValue(id, metric, view) {
      if (id === 'context') {
        return {
          value: Number(view.ratio) || 0,
          display: pct(Number(view.ratio) || 0),
          soft: Number(metric.soft) || 0,
          urgent: Number(metric.urgent) || 1,
          softDisplay: pct(Number(metric.soft) || 0),
        }
      }
      return {
        value: Number(metric.value) || 0,
        display: String(Math.round(Number(metric.value) || 0)),
        soft: Number(metric.soft) || 0,
        urgent: Number(metric.urgent) || 1,
        softDisplay: String(Math.round(Number(metric.soft) || 0)),
      }
    }

    function levelLabel(t, level) {
      if (level === 'manual') return t('manual')
      if (level === 'urgent') return t('urgent')
      if (level === 'recommended') return t('recommended')
      if (level === 'watch') return t('watch')
      return t('health')
    }

    function levelDesc(t, level) {
      if (level === 'manual') return t('manualDesc')
      if (level === 'urgent') return t('urgentDesc')
      if (level === 'recommended') return t('recommendedDesc')
      if (level === 'watch') return t('watchDesc')
      return t('healthDesc')
    }

    function MetricBar({ id, metric, view, t }) {
      const enabled = metric.enabled !== false
      const info = metricValue(id, metric, view)
      const ratio = Math.max(0, Math.min(1, info.value / (info.urgent || 1)))
      const softRatio = Math.max(0, Math.min(1, info.soft / (info.urgent || 1)))
      const color = LEVEL_COLOR[metric.level] ?? LEVEL_COLOR.low
      const label = id === 'turns' ? t('turns') : id === 'steps' ? t('steps') : t('context')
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
            h('strong', null, info.display),
            h('span', { className: 'dsh-handoff-metric-soft' }, enabled ? ` / ${info.softDisplay}` : ` · ${t('thresholdOff')}`),
          ),
        ),
        enabled && h(
          'div',
          { className: 'dsh-handoff-track' },
          h('span', {
            className: 'dsh-handoff-fill',
            style: { width: `${Math.round(ratio * 100)}%`, background: color },
          }),
          h('span', {
            className: 'dsh-handoff-marker',
            style: { left: `${Math.round(softRatio * 100)}%` },
            title: `${t('threshold')} ${info.softDisplay}`,
          }),
        ),
      )
    }

    // Share one event stream across split panes. Reopening after a disconnect
    // or a change of sessions always starts with a fresh snapshot.
    function createReuseFeed() {
      const listeners = new Map()
      let source
      let records = new Map()
      function publish(next) {
        records = next
        for (const notify of listeners.keys()) notify()
      }
      function connect() {
        source?.close()
        source = undefined
        const ids = new Set(listeners.values())
        for (const id of records.keys()) if (!ids.has(id)) records.delete(id)
        if (!ids.size || !window.EventSource) return
        const query = new URLSearchParams()
        for (const id of ids) query.append('session', id)
        try {
          source = new window.EventSource(`/api/session-handoff/reuse?${query}`)
        } catch {
          publish(new Map())
          return
        }
        const stream = source
        stream.onmessage = event => {
          if (source === stream) publish(new Map(JSON.parse(event.data)))
        }
        stream.onerror = () => {
          if (source === stream) publish(new Map())
        }
      }
      return {
        subscribe(id, notify) {
          listeners.set(notify, id)
          connect()
          return () => { if (listeners.delete(notify)) connect() }
        },
        get: id => records.get(id),
        dispose() { listeners.clear(); connect() },
      }
    }

    function useReuseStatus({ sessionId, reuseFeed, form }, view) {
      const saved = React.useSyncExternalStore(
        React.useCallback(notify => form?.subscribe?.(notify) ?? (() => {}), [form]),
        () => {
          const current = form?.getSnapshot?.()
          return current?.status === 'ready' ? current.value?.sessionIdReuseEnabled : undefined
        },
      )
      const enabled = saved ?? view?.reuseEnabled
      const savedThreshold = React.useSyncExternalStore(
        React.useCallback(notify => form?.subscribe?.(notify) ?? (() => {}), [form]),
        () => {
          const current = form?.getSnapshot?.()
          return current?.status === 'ready' ? current.value?.sessionIdReuseThreshold : undefined
        },
      )
      const record = React.useSyncExternalStore(
        React.useCallback(notify => enabled ? reuseFeed.subscribe(sessionId, notify) : () => {}, [enabled, sessionId, reuseFeed]),
        () => reuseFeed.get(sessionId),
      )
      if (!enabled) return null
      const snapshotComplete = Number.isSafeInteger(record?.eligibilityStep) && record.eligibilityStep >= 0
        && Number.isSafeInteger(record?.eligibilityThreshold) && record.eligibilityThreshold > 0
      // A verdict and the numbers behind it must come from one publication.
      const incomplete = !snapshotComplete && ['eligible', 'busy', 'limit', 'route'].includes(record?.eligibility)
      const updating = incomplete || (snapshotComplete && Number.isSafeInteger(savedThreshold) && record.eligibilityThreshold !== savedThreshold)
      return {
        ...(record ?? { status: view?.step === 0 ? 'waiting' : 'unknown' }),
        eligibility: updating ? 'updating' : record?.eligibility,
        stepNow: incomplete ? undefined : snapshotComplete ? record.eligibilityStep : view?.step,
        thresholdNow: incomplete ? undefined : snapshotComplete ? record.eligibilityThreshold : savedThreshold ?? view?.reuseThreshold,
      }
    }

    function IdRow({ label, id, t }) {
      const [feedback, setFeedback] = React.useState('')
      React.useEffect(() => {
        if (feedback !== 'copied') return
        const timer = setTimeout(() => setFeedback(''), 1600)
        return () => clearTimeout(timer)
      }, [feedback])
      async function copy() {
        try {
          await navigator.clipboard.writeText(id)
          setFeedback('copied')
        } catch {
          setFeedback('copyFailed')
        }
      }
      const action = t(feedback === 'copied' ? 'copied' : 'copy')
      return h('div', { className: 'dsh-reuse-id' },
        h('div', { className: 'dsh-handoff-prompt-head' }, h('span', null, label),
          h('button', { type: 'button', className: 'dsh-handoff-link', onClick: copy,
            'aria-label': `${action} ${label}`, 'aria-live': 'polite' }, action)),
        h('code', null, id),
        feedback === 'copyFailed' && h('span', { role: 'alert' }, t(feedback)))
    }

    function RelatedSession({ id, useSessions, useSessionAccess, getUiWorkspace, t, close }) {
      const allowed = useSessionAccess?.(id, 'session/follow')
      const title = useSessions?.(list => allowed && list.byId[id] ? list.projectionsBySession[id]?.values.title || id : null)
      const [error, setError] = React.useState(false)
      if (!title) return t('relatedUnavailable')
      const workspace = getUiWorkspace?.()
      if (!workspace?.openSession) return title
      function jump() {
        try {
          workspace.openSession(id)
          close()
        } catch {
          setError(true)
        }
      }
      return h('span', null,
        h('button', { type: 'button', className: 'dsh-handoff-link', title: id, onClick: jump }, `${title} ↗`),
        error && h('span', { role: 'alert' }, t('relatedFailed')))
    }

    const API_NAMES = {
      'openai-completions': 'OpenAI Chat Completions', 'openai-responses': 'OpenAI Responses',
      'openai-codex-responses': 'Codex Responses', 'azure-openai-responses': 'Azure OpenAI Responses',
    }

    function ReuseEntry({ reuse, sessionId, t, useSessions, useSessionAccess, getUiWorkspace, expanded, toggle, trigger }) {
      const { status, cacheId, reason, sourceId, targetId, sourceSteps, threshold, thresholdNow, eligibility, api, model, at } = reuse
      const pop = React.useRef(null)
      React.useEffect(() => {
        const node = pop.current
        if (!node) return
        // Other dock entries can leave less than one panel width to our left.
        const fit = () => {
          const edge = node.offsetParent?.getBoundingClientRect().right
          if (edge != null) node.style.right = `${Math.min(0, edge - node.offsetWidth - 12)}px`
        }
        fit()
        window.addEventListener('resize', fit)
        return () => window.removeEventListener('resize', fit)
      }, [expanded, status])
      const lent = status === 'lent'
      const related = lent ? targetId : sourceId
      const label = t(`reuse_${status}`)
      const current = ['eligible', 'busy', 'limit', 'route', 'updating'].includes(eligibility) ? eligibility
        : ['lent', 'unsupported', 'waiting'].includes(status) ? status : 'unknown'
      const currentLabel = current === 'unknown' ? t('reuseUnavailable') : t(`reuse_${current}`)
      const color = current === 'eligible' ? LEVEL_COLOR.low : current === 'busy' || current === 'limit' || current === 'route' || status === 'fresh'
        ? LEVEL_COLOR.watch : status === 'reused' ? LEVEL_COLOR.low : LEVEL_COLOR.manual
      const stepValue = Number.isSafeInteger(reuse.stepNow) ? reuse.stepNow : '—'
      const thresholdValue = Number.isInteger(thresholdNow) && thresholdNow > 0 ? thresholdNow : '—'
      const stepSummary = `${t('currentSteps')} ${stepValue} / ${thresholdValue}`
      const title = `${t('sessionIdReuseEnabled')} · ${currentLabel} · ${stepSummary}${cacheId ? ` · ${cacheId.slice(0, 8)}` : ''}`
      const why = reason || (status === 'own' ? 'unknown' : status === 'unsupported' ? 'api' : status)
      const row = (key, value) => h('div', { className: 'dsh-reuse-row' }, h('span', null, t(key)), h('span', null, value))
      const close = () => { toggle(); trigger.current?.focus() }
      return h('div', { className: 'dsh-reuse-entry' },
        h('button', { type: 'button', className: 'dsh-handoff-bar dsh-reuse-trigger', ref: trigger,
          style: { color }, 'aria-expanded': expanded, 'aria-haspopup': 'dialog', 'aria-label': title, title, onClick: toggle },
          h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', stroke: 'currentColor', fill: 'none',
            strokeWidth: 2, strokeLinecap: 'round', 'aria-hidden': 'true' },
            h('path', { d: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l2-2' })),
          h('span', { className: 'dsh-handoff-title' }, currentLabel),
          status === 'reused' && h('span', { className: 'dsh-reuse-steps' }, t('reuseBorrowedIn')),
          h('span', { className: 'dsh-reuse-steps' }, `${stepValue} / ${thresholdValue}`),
          cacheId && h('code', null, cacheId.slice(0, 8))),
        expanded && h('div', { className: 'dsh-handoff-pop dsh-reuse-pop', ref: pop, role: 'dialog', 'aria-label': t('sessionIdReuseEnabled') },
          h('div', { className: 'dsh-handoff-pop-head' },
            h('strong', null, t('currentEligibility')),
            h('button', { type: 'button', className: 'dsh-handoff-icon-button', autoFocus: true, 'aria-label': t('close'), onClick: close }, '×')),
          h('div', { className: 'dsh-handoff-status-copy' },
            h('strong', { style: { color } }, currentLabel),
            h('p', null, current === 'updating' ? t('eligibility_updating') : ['eligible', 'busy', 'limit', 'route'].includes(current)
              ? t(`eligibility_${current}`)
              : eligibility === 'unknown' ? t('eligibility_unknown') : t(`why_${why}`))),
          row('currentSteps', `${stepValue} / ${thresholdValue}`),
          ['reused', 'own', 'fresh'].includes(status) && row('reuseHistory', label),
          status === 'own' && reason && row('reuseHistoryReason', t(`why_${reason}`)),
          cacheId && h(IdRow, { key: `cache:${cacheId}`, label: t(lent ? 'previousId' : 'upstreamId'), id: cacheId, t }),
          h(IdRow, { key: sessionId, label: t('localId'), id: sessionId, t }),
          related && row(lent ? 'reuseTarget' : 'reuseSource', h(RelatedSession, {
            key: related, id: related, useSessions, useSessionAccess, getUiWorkspace, t, close })),
          sourceSteps != null && threshold != null && row('sourceSteps', `${sourceSteps} / ${threshold}`),
          model && row('requestModel', model),
          api && row('requestApi', API_NAMES[api] || api),
          at != null && row(lent ? 'lentAt' : status === 'reused' ? 'reusedAt' : 'requestAt', new Date(at).toLocaleString()),
            ))
    }

    function HandoffStrip(props) {
      const { useProjection, inputActions, sessionId, t, getUiWorkspace, getSessions } = props
      const view = useProjection(PROJECTION_KEY)
      const inputReady = props.useInput?.(state => state?.phase === 'plain' && state.draft === ''
        && Array.isArray(state.occurrences) && state.occurrences.length === 0
        && Array.isArray(state.attachmentIds) && state.attachmentIds.length === 0)
      const reuse = useReuseStatus(props, view)
      const [panel, setPanel] = React.useState('')
      const open = panel === 'handoff'
      const reuseTrigger = React.useRef(null)
      const [sent, setSent] = React.useState(false)
      const [preset, setPreset] = React.useState('')
      const [model, setModel] = React.useState('')
      const [editing, setEditing] = React.useState(false)
      const [draftPrompt, setDraftPrompt] = React.useState('')
      const [customPrompt, setCustomPrompt] = React.useState(readStoredPrompt())
      const rootRef = React.useRef(null)

      React.useEffect(() => {
        if (!panel) return undefined
        if (panel === 'reuse' && !reuseTrigger.current) { setPanel(''); return }
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          // Escape inside the prompt editor cancels the edit only; the panel
          // stays open so a half-typed wording is not lost by accident.
          if (panel === 'handoff' && editing === true) {
            setEditing(false)
            return
          }
          setPanel('')
          if (panel === 'reuse') reuseTrigger.current?.focus()
        }
        const onDown = (event) => {
          if (rootRef.current !== null && !rootRef.current.contains(event.target)) setPanel('')
        }
        document.addEventListener('keydown', onKey)
        document.addEventListener('pointerdown', onDown)
        return () => {
          document.removeEventListener('keydown', onKey)
          document.removeEventListener('pointerdown', onDown)
        }
      }, [editing, panel, Boolean(reuse)])

      React.useEffect(() => {
        const id = view?.newSessionId
        if (typeof id !== 'string' || id === '') return undefined
        if (view?.autoOpenNewSession === false) return undefined
        const api = getUiWorkspace?.()
        if (typeof api?.openSession !== 'function') return undefined
        const key = `${String(sessionId)}:${id}`
        if (autoOpenedSessions.has(key)) return undefined
        // Do not add the key until the navigation actually fires: a re-render
        // during these 350 ms must not burn the one-shot guard.
        // Deliberately no cleanup — the navigation is still wanted if the strip
        // unmounts while the old turn is concluding.
        setTimeout(() => {
          if (autoOpenedSessions.has(key)) return
          try {
            api.openSession(id)
            autoOpenedSessions.add(key)
          } catch {
            // The new Session may not be in the Client's list yet; refresh once
            // and retry. openSession is synchronous, so a throw here means the
            // navigation was refused rather than merely slow.
            Promise.resolve(getSessions?.()?.refresh?.())
              .then(() => {
                if (autoOpenedSessions.has(key)) return
                api.openSession(id)
                autoOpenedSessions.add(key)
              })
              .catch(() => {})
          }
        }, 350)
        return undefined
      }, [getSessions, getUiWorkspace, sessionId, view?.newSessionId, view?.autoOpenNewSession])

      React.useEffect(() => {
        if (!sent || view?.handoffPending === true || view?.handoffSucceeded === true) return undefined
        const timer = setTimeout(() => setSent(false), 8000)
        return () => clearTimeout(timer)
      }, [sent, view?.handoffPending, view?.handoffSucceeded])

      const rows = Array.isArray(view?.metrics) ? view.metrics : []
      const manual = rows.length > 0 && rows.every(metric => metric.enabled === false)
      const contextOff = rows.some(metric => metric.id === 'context' && metric.enabled === false)
      const level = manual ? 'manual' : view?.level ?? 'low'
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
      const pending = view?.handoffPending === true || sent
      const accent = succeeded ? LEVEL_COLOR.low : LEVEL_COLOR[level] ?? LEVEL_COLOR.low
      const canOpen = succeeded && typeof view?.newSessionId === 'string' && view.newSessionId !== ''
      const inputWarning = !inputActions ? t('unavailable') : inputReady === true ? undefined
        : t(inputReady === false ? 'handoffInputBlocked' : 'handoffInputUnavailable')
      const canRequestHandoff = !!inputActions && inputReady === true && !succeeded && !pending
      const statusLabel = succeeded ? t('done') : pending ? t('handoff') : levelLabel(t, level)
      // The pip mirrors the popover dot so the collapsed strip carries the same
      // signal without needing a word: green = healthy, blue = watch,
      // amber = recommended, red = urgent.
      const pipLevel = succeeded ? 'done' : pending ? 'pending' : level
      const pipColor = succeeded
        ? LEVEL_COLOR.low
        : pending
          ? LEVEL_COLOR.recommended
          : LEVEL_COLOR[level] ?? LEVEL_COLOR.low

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
        inputActions.setDraft(prompt)
        inputActions.submit()
        setSent(true)
        setPanel('')
      }, [activePrompt, canRequestHandoff, inputActions, level, model, models, preset, presets, ratio, step, t, turn])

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

      const reuseEntry = reuse && h(ReuseEntry, { ...props, reuse, trigger: reuseTrigger,
        expanded: panel === 'reuse', toggle: () => setPanel(panel === 'reuse' ? '' : 'reuse') })
      if (view === undefined || view === null) {
        return h(
          'div',
          { className: 'dsh-handoff-root', 'data-session-id': sessionId, ref: rootRef },
          h('style', { key: 'dsh-handoff-styles' }, styles),
          reuseEntry,
          h(
            'div',
            { className: 'dsh-handoff-bar dsh-handoff-bar-muted', title: t('noData') },
            h('span', { className: 'dsh-handoff-pip dsh-handoff-pip-muted', 'aria-hidden': 'true' }),
            h('span', { className: 'dsh-handoff-title' }, t('title')),
          ),
        )
      }

      return h(
        'div',
        { className: 'dsh-handoff-root', 'data-session-id': sessionId, ref: rootRef },
        h('style', { key: 'dsh-handoff-styles' }, styles),
        reuseEntry,
        open &&
          h(
            'div',
            {
              className: 'dsh-handoff-pop',
              role: 'dialog',
              'aria-label': t('aria'),
              style: { '--handoff-accent': accent },
            },
            h(
              'div',
              { className: 'dsh-handoff-pop-head' },
              h(
                'div',
                { className: 'dsh-handoff-pop-title' },
                h('strong', null, t('title')),
                h('span', null, t('subtitle')),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-handoff-icon-button',
                  'aria-label': t('close'),
                  onClick: () => setPanel(''),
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
                h('p', null, succeeded ? t('doneDesc') : levelDesc(t, level)),
              ),
            ),
            h(
              'div',
              { className: 'dsh-handoff-metrics' },
              ...rows.map((metric) =>
                h(MetricBar, { key: metric.id, id: metric.id, metric, view, t }),
              ),
            ),
            presets.length > 0 &&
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
            models.length > 0 &&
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
            h(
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
                  onClick: () => setPanel(''),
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
                    : { background: accent },
                  onClick: canOpen ? openNewSession : requestHandoff,
                  disabled: !canOpen && !canRequestHandoff,
                  title: canOpen ? undefined : inputWarning,
                },
                canOpen ? t('openNew') : succeeded ? t('done') : pending ? t('handoff') : level === 'low' ? t('early') : t('now'),
              ),
            ),
            !canOpen && inputWarning
              ? h('p', { className: 'dsh-handoff-note', role: 'status' }, inputWarning)
              : h('p', { className: 'dsh-handoff-note' }, t('note')),
          ),
        h(
          'button',
          {
            type: 'button',
            className: 'dsh-handoff-bar',
            'data-level': succeeded ? 'done' : pending ? 'pending' : level,
            'aria-expanded': open ? 'true' : 'false',
            'aria-label': canOpen
              ? t('openNew')
              : `${t('title')} · ${t('context')} ${pct(ratio)} · ${t('turns')} ${turn} · ${t('steps')} ${step}`,
            title: canOpen
              ? `${t('openNew')} · ${view.newSessionId}`
              : `${levelLabel(t, level)} · ${t('context')} ${pct(ratio)} · ${t('turns')} ${turn} · ${t('steps')} ${step}`,
            style: { color: accent },
            onClick: canOpen ? openNewSession : () => setPanel(open ? '' : 'handoff'),
          },
          !contextOff && (() => {
            const ringRadius = 5
            const ringLength = 2 * Math.PI * ringRadius
            const ringRatio = Math.max(0, Math.min(1, Number(view?.ratio) || 0))
            return h(
              'svg',
              {
                className: 'dsh-handoff-ring',
                width: 14,
                height: 14,
                viewBox: '0 0 14 14',
                'data-level': pipLevel,
                'aria-hidden': 'true',
              },
              h('circle', {
                cx: 7,
                cy: 7,
                r: ringRadius,
                fill: 'none',
                stroke: 'var(--dsw-alias-bg-layer-2, rgba(0,0,0,.12))',
                strokeWidth: 2,
              }),
              h('circle', {
                cx: 7,
                cy: 7,
                r: ringRadius,
                fill: 'none',
                stroke: pipColor,
                strokeWidth: 2,
                strokeLinecap: 'round',
                strokeDasharray: `${Math.round(ringRatio * ringLength * 100) / 100} ${ringLength}`,
                transform: 'rotate(-90 7 7)',
              }),
            )
          })(),
          h('span', { className: 'dsh-handoff-title' }, canOpen ? t('openNew') : t('title')),
          !canOpen && h('span', { className: 'dsh-handoff-pct' }, pct(ratio)),
        ),
      )
    }

    const styles = `      .dsh-handoff-root {
        position: relative;
        display: inline-flex;
        align-items: center;
        margin-left: auto;
        width: auto;
        min-height: 0;
        font-family: inherit;
        color: var(--dsw-alias-label-primary, #1a1a1a);
      }
      .dsh-handoff-bar {
        display: inline-flex;
        align-items: center;
        width: auto;
        min-height: 18px;
        margin: 0;
        padding: 0 4px;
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
      .dsh-handoff-bar-muted { cursor: default; opacity: .55; }
      .dsh-handoff-title {
        font-size: 12px;
        font-weight: 500;
        line-height: 18px;
        white-space: nowrap;
      }
      .dsh-handoff-pip {
        display: inline-block;
        flex: 0 0 auto;
        width: 6px;
        height: 6px;
        margin-right: 6px;
        border-radius: 999px;
        background: var(--dsw-alias-state-success-primary, #16a34a);
      }
      .dsh-handoff-ring {
        flex: 0 0 auto;
        margin-right: 5px;
      }
      .dsh-handoff-ring[data-level="recommended"],
      .dsh-handoff-ring[data-level="urgent"],
      .dsh-handoff-ring[data-level="pending"] {
        animation: dsh-handoff-pulse 1.8s ease-in-out infinite;
      }
      .dsh-handoff-pct {
        margin-left: 5px;
        color: var(--dsw-alias-label-secondary, rgba(0,0,0,.55));
        font-size: 10px;
        line-height: 18px;
        font-variant-numeric: tabular-nums;
      }
      .dsh-handoff-pip[data-level="recommended"],
      .dsh-handoff-pip[data-level="urgent"],
      .dsh-handoff-pip[data-level="pending"] {
        animation: dsh-handoff-pulse 1.8s ease-in-out infinite;
      }
      @keyframes dsh-handoff-pulse {
        0%, 100% { opacity: 1; }
        50% { opacity: .55; }
      }
      @media (prefers-reduced-motion: reduce) {
        .dsh-handoff-pip,
        .dsh-handoff-ring { animation: none !important; }
      }
      .dsh-handoff-pip-muted { background: var(--dsw-alias-label-tertiary, rgba(0,0,0,.28)); }
      .dsh-handoff-pop {
        position: absolute;
        right: 0;
        bottom: calc(100% + 6px);
        left: auto;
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
      .dsh-handoff-metric-soft { color: var(--dsw-alias-label-secondary, rgba(0,0,0,.45)); }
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
      .dsh-reuse-entry { display: inline-flex; margin-right: 4px; }
      .dsh-reuse-trigger { gap: 4px; max-width: min(100%, 360px); flex-wrap: wrap; }
      .dsh-reuse-trigger code { font: 11px/1.5 ui-monospace, monospace; }
      .dsh-reuse-steps { color: var(--dsw-alias-label-secondary); font-size: 10px; font-variant-numeric: tabular-nums; }
      .dsh-reuse-trigger code::before { content: '· '; }
      .dsh-reuse-trigger[aria-expanded=true] { background: var(--dsw-alias-bg-layer-2); }
      .dsh-reuse-pop {
        box-sizing: border-box; font-size: 12px; line-height: 1.5;
        white-space: normal; overflow-wrap: anywhere; text-align: left;
      }
      .dsh-reuse-pop .dsh-handoff-pop-head { align-items: center; margin-bottom: 5px; font-size: 13px; }
      .dsh-reuse-pop .dsh-handoff-link { max-width: 100%; font-size: 12px; min-height: 24px; white-space: normal; overflow-wrap: anywhere; }
      .dsh-reuse-pop :focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
      .dsh-reuse-pop [role=alert] { display: block; color: var(--dsw-alias-state-error-primary); }
      .dsh-reuse-id {
        padding: 5px 9px 8px; margin: 8px 0; border-radius: 8px;
        background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary);
      }
      .dsh-reuse-id code { font: 12px/1.5 ui-monospace, monospace; color: var(--dsw-alias-label-primary); user-select: all; }
      .dsh-reuse-row { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin: 4px 0; }
      .dsh-reuse-row > :first-child { color: var(--dsw-alias-label-secondary); flex-shrink: 0; }
      .dsh-reuse-row > :last-child { min-width: 0; text-align: right; font-variant-numeric: tabular-nums; }
      @media (pointer: coarse) { .dsh-reuse-trigger { min-height: 28px; } }
      @media (max-width: 560px) {
        .dsh-reuse-trigger { flex-direction: column; justify-content: center; gap: 0; max-width: 120px; }
        .dsh-reuse-trigger svg, .dsh-reuse-trigger code::before { display: none; }
        .dsh-reuse-trigger code { line-height: 13px; }
      }
    `

    return {
      // Only the slot registry is required. locale, uiWorkspace and sessions are
      // read defensively so a newer Web shell that renames one cannot stop the
      // strip from mounting.
      inject: ['slots'],
      apply(ctx) {
        const reuseFeed = createReuseFeed()
        ctx.effect(() => reuseFeed.dispose, 'session-handoff cache ID feed')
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
          ctx.slots.inject('conversation.composer.dock', () =>
            ctx.slots.register(
              {
                name: 'conversation.composer.dock',
                id: 'session-handoff',
                order: 2,
              },
              (props) =>
                h(HandoffStrip, {
                  ...props,
                  t,
                  reuseFeed,
                  form: serviceOf(ctx, 'configForms')?.get?.('session-handoff'),
                  getUiWorkspace: () => serviceOf(ctx, 'uiWorkspace'),
                  getSessions: () => serviceOf(ctx, 'sessions'),
                }),
            ),
          )
        } catch (error) {
          ctx.logger?.warn?.(`session-handoff ui: composer dock unavailable (${String(error)}); the strip stays hidden`)
        }
      },
    }
  },
})
