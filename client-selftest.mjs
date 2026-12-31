/**
 * Client-half smoke test without a browser.
 *
 * It exercises the module contract (window.__ModuleLoader__.load), the slot
 * registration, and a full render of both the compact strip and the expanded
 * popover. React is replaced by an eager, hook-compatible stub, so this is a
 * logic test rather than a pixel test.
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, 'client.js'), 'utf8')

let loaded
const stateQueue = []
const updates = []
const store = new Map()
globalThis.localStorage = {
  getItem(key) {
    return store.has(key) ? store.get(key) : null
  },
  setItem(key, value) {
    store.set(key, String(value))
  },
  removeItem(key) {
    store.delete(key)
  },
}
const documentStub = {
  addEventListener() {},
  removeEventListener() {},
}

const React = {
  createElement(type, props, ...children) {
    const merged = { ...(props ?? {}) }
    if (children.length === 1) merged.children = children[0]
    else if (children.length > 1) merged.children = children
    if (typeof type === 'function') return type(merged)
    return { type, props: merged }
  },
  useState(initial) {
    const forced = stateQueue.shift()
    return [forced === undefined ? initial : forced, value => { updates.push(value) }]
  },
  useEffect() {},
  useSyncExternalStore(_, read) { return read() },
  useRef(value) {
    return { current: value }
  },
  useCallback(fn) {
    return fn
  },
}

globalThis.document = documentStub
globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      loaded = definition
    },
  },
}

// Evaluate the module wrapper exactly as the page loader would.
new Function('window', source)(globalThis.window)

if (loaded === undefined) throw new Error('client module did not call __ModuleLoader__.load')
if (loaded.id !== 'dsh-handoff-session') throw new Error(`unexpected module id: ${loaded.id}`)

const moduleFace = loaded.factory((specifier) => {
  if (specifier === 'react') return React
  throw new Error(`unexpected require: ${specifier}`)
})

if (!Array.isArray(moduleFace.inject) || !moduleFace.inject.includes('slots')) {
  throw new Error('client module must inject slots')
}

let registration
const disposed = []
const commands = []
const matched = () => ({ ok: true, value: { matched: true } })
let commandResult = matched
let composerWrites = 0
const ctx = {
  logger: { warn() {}, error() {} },
  sessions: {
    binding(id) {
      return { session: { async command(line) {
        commands.push([id, line])
        return commandResult()
      } } }
    },
  },
  effect(fn) {
    disposed.push(fn())
    return () => {}
  },
  locale: {
    bind: () => undefined,
    register: () => () => {},
  },
  slots: {
    inject(name, factory) {
      if (name !== 'conversation.input.left') throw new Error(`unexpected slot: ${name}`)
      factory()
    },
    register(options, component) {
      registration = { options, component }
      return () => {}
    },
  },
}

moduleFace.apply(ctx)

if (registration === undefined) throw new Error('no slot registration')
if (registration.options.id !== 'session-handoff') throw new Error('unexpected slot id')
if (registration.options.name !== 'conversation.input.left') throw new Error('unexpected slot name')
if (registration.options.order !== 0) throw new Error('unexpected slot order')
if (typeof registration.component !== 'function') throw new Error('slot component is not a function')

const view = {
  turn: 21,
  step: 520,
  contextWindow: 262144,
  lastInputTokens: 162000,
  totalTokens: 3000000,
  ratio: 0.62,
  tokenCount: 162000,
  outputTokens: 27000,
  autoHandoff: true,
  fillScope: 'main',
  handoffPending: false,
  handoffSucceeded: false,
  presets: [
    { id: 'standard', name: 'Standard', isDefault: true, broken: false },
    { id: 'ptc', name: 'PTC', isDefault: false, broken: false },
  ],
  models: [
    { id: 'deepseek/deepseek-chat', provider: 'deepseek', providerName: 'DeepSeek', model: 'deepseek-chat', name: 'DeepSeek Chat' },
  ],
}

function render(props) {
  return registration.component({
    sessionId: 'session-test',
    useProjection: () => view,
    useInput: select => select({ phase: 'plain', draft: '', occurrences: [], attachmentIds: [] }),
    inputActions: { setDraft() { composerWrites++ }, submit() { composerWrites++ } },
    ...props,
  })
}

// Collapsed strip: one status icon, with no standalone fill text in the dock.
const collapsed = render({})
if (collapsed === undefined) throw new Error('collapsed render returned nothing')
const collapsedText = JSON.stringify(collapsed)
if (!collapsedText.includes('dsh-handoff-root')) {
  console.error(collapsedText.slice(0, 1200))
  throw new Error('collapsed render missing root class')
}
if (!collapsedText.includes('dsh-handoff-icon-trigger')) throw new Error('collapsed render missing icon trigger')
if (collapsedText.includes('dsh-handoff-badge')) throw new Error('collapsed render must not contain a badge')
if (collapsedText.includes('"dsh-handoff-meta"')) throw new Error('collapsed render must not contain a meta row')
if (collapsedText.includes('会话填充')) throw new Error('collapsed render must not contain standalone fill text')

function findBar(node) {
  if (node === null || typeof node !== 'object') return undefined
  const className = node.props?.className
  if (typeof className === 'string' && className.split(' ').includes('dsh-handoff-bar')) return node
  const children = node.props?.children ?? node.children
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findBar(child)
    if (found !== undefined) return found
  }
  return undefined
}
const collapsedBar = findBar(collapsed)
if (collapsedBar === undefined) throw new Error('collapsed render missing label button')
assert.equal(collapsedBar.props.children.props.className, 'dsh-handoff-icon')
assert.equal(collapsedBar.props.children.props['aria-hidden'], 'true')
assert.doesNotMatch(collapsedText, /strokeDasharray|dsh-handoff-ring/)
assert.match(collapsedBar.props.title, /会话交接/)
assert.match(collapsedBar.props.title, /自动交接已开启.*62%/)
assert.equal(collapsedBar.props['data-status'], 'server')
for (const [change, status] of [
  [{ autoHandoff: false }, 'manual'], [{ fillScope: 'subagent' }, 'manual'],
  [{ handoffPending: true }, 'pending'], [{ handoffSucceeded: true }, 'done'], [{ handoffFailed: true }, 'failed'],
]) {
  const panel = render({ useProjection: () => ({ ...view, ...change }) })
  assert.equal(findBar(panel).props['data-status'], status)
}

// Expanded popover with a preset and model selected.
stateQueue.push(true, false, 'ptc', 'deepseek/deepseek-chat')
const expanded = render({
  useProjection: () => ({ ...view, fillEnabled: true, fillStep: 1, fillThreshold: 20 }),
})
const dialog = expanded.props.children.find(node => node?.props?.role === 'dialog')
const groups = []
// Only the summary of a closed disclosure is visible when the panel opens.
const compact = JSON.stringify(dialog, (_, node) => {
  if (node?.type !== 'details') return node
  assert.ok(!node.props.open)
  groups.push(node)
  const summary = node.props.children[0]
  assert.equal(summary.type, 'summary')
  return summary
})
assert.equal(groups.length, 2)
const [metrics, options] = groups
for (const value of ['轮数', '21', '步数', '520', '上下文占比', '62%']) {
  assert.ok(findByText(metrics.props.children[0], value), value)
}
for (const value of ['上下文 Token 数', '162000', '累计输出 Token 数', '27000']) {
  assert.ok(findByText(metrics, value), value)
}
assert.match(JSON.stringify(metrics), /不会触发交接/)
assert.match(JSON.stringify(options), /下个会话模式.*下个会话模型.*续接指令/)
for (const value of ['自动交接已开启', '"aria-label":"关闭"', '"role":"switch"', '当前设置不可写', '会话填充 1 / 20', '交接选项', '现在交接']) {
  assert.ok(compact.includes(value), value)
}
assert.match(compact, /启用本会话插件.*关闭.*脱敏/)
assert.doesNotMatch(compact, /不会触发交接|本轮因输出 Token|上下文 Token 数|累计输出 Token 数|下个会话模式|下个会话模型|续接指令/)
assert.doesNotMatch(JSON.stringify(dialog), /确认新会话启动|稍后|dsh-handoff-track|会话压力|必须交接|交接阈值/)

function findPrimary(node) {
  if (node === null || typeof node !== 'object') return undefined
  if (typeof node.props?.className === 'string' && node.props.className.includes('dsh-handoff-button-primary')) return node
  const children = node.props?.children ?? node.children
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findPrimary(child)
    if (found !== undefined) return found
  }
  return undefined
}
async function expectCommand(panel, line) {
  const action = findPrimary(panel)
  assert.equal(action.props.disabled, false)
  updates.length = 0
  await action.props.onClick()
  assert.deepEqual(commands.splice(0), [[panel.props['data-session-id'], line]])
  assert.equal(composerWrites, 0, 'a command must never write to or submit the composer')
}
await expectCommand(expanded, '/handoff --preset=ptc deepseek/deepseek-chat')

// The session toggle persists only the current Session id and leaves another
// Session enabled by default.
function findSwitch(node) {
  if (node === null || typeof node !== 'object') return undefined
  if (node.props?.role === 'switch') return node
  const children = node.props?.children ?? node.children
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findSwitch(child)
    if (found !== undefined) return found
  }
  return undefined
}
let sessionSnapshot = { status: 'ready', writable: true, revision: 4, value: { disabledSessionIds: [] } }
const sessionWrites = []
const sessionForm = {
  getSnapshot: () => sessionSnapshot,
  mutate: async (ops, revision) => {
    sessionWrites.push([ops, revision])
    if (revision !== sessionSnapshot.revision) return false
    sessionSnapshot = { ...sessionSnapshot, revision: revision + 1, value: { disabledSessionIds: ops[0].value } }
    return true
  },
}
ctx.configForms = { get(id) { assert.equal(id, 'session-handoff'); return sessionForm } }
function sessionPanel(sessionId) {
  stateQueue.push(true)
  return render({ sessionId })
}
const sessionSwitch = findSwitch(sessionPanel('session-a'))
if (sessionSwitch?.props.checked !== true) throw new Error('new Session must enable the plugin by default')
await sessionSwitch.props.onChange()
assert.deepEqual(sessionWrites[0], [[{ op: 'set', path: ['disabledSessionIds'], value: ['session-a'] }], 4])
const disabledPanel = sessionPanel('session-a')
if (findSwitch(disabledPanel)?.props.checked !== false) throw new Error('disabled Session toggle did not persist')
if (!JSON.stringify(disabledPanel).includes('本会话已关闭')) throw new Error('disabled Session status missing')
assert.equal(findPrimary(disabledPanel).props.disabled, true)
assert.equal(findBar(disabledPanel).props['data-status'], 'disabled')
const otherPanel = sessionPanel('session-b')
if (findSwitch(otherPanel)?.props.checked !== true) throw new Error('disabling one Session changed another Session')
await findSwitch(otherPanel).props.onChange()
assert.deepEqual(sessionSnapshot.value.disabledSessionIds, ['session-a', 'session-b'])
await findSwitch(sessionPanel('session-a')).props.onChange()
assert.deepEqual(sessionSnapshot.value.disabledSessionIds, ['session-b'])
assert.equal(findSwitch(sessionPanel('session-a')).props.checked, true)
assert.equal(findSwitch(sessionPanel('session-b')).props.checked, false)
await findSwitch(sessionPanel('session-b')).props.onChange()
assert.deepEqual(sessionSnapshot.value.disabledSessionIds, [])

// The opt-out can land between scheduling and actually opening the next session.
{
  const originalEffect = React.useEffect
  const originalTimeout = globalThis.setTimeout
  const opened = []
  const pending = []
  try {
    ctx.uiWorkspace = { openSession: id => opened.push(id) }
    React.useEffect = effect => effect()
    globalThis.setTimeout = callback => pending.push(callback)
    for (const sessionId of ['session-a', 'session-b']) {
      render({ sessionId, useProjection: () => ({ ...view, handoffSucceeded: true, newSessionId: `${sessionId}-next` }) })
    }
    assert.equal(pending.length, 2)
    sessionSnapshot = { ...sessionSnapshot, value: { disabledSessionIds: ['session-a'] } }
    for (const callback of pending) callback()
    assert.deepEqual(opened, ['session-b-next'])
  } finally {
    React.useEffect = originalEffect
    globalThis.setTimeout = originalTimeout
    delete ctx.uiWorkspace
  }
}
sessionSnapshot = { ...sessionSnapshot, value: {} }
const oldHostSwitch = findSwitch(sessionPanel('session-a'))
assert.equal(oldHostSwitch.props.disabled, true)
await oldHostSwitch.props.onChange()
assert.equal(sessionWrites.length, 4, 'Hosts without the opt-out field cannot save the switch')
delete ctx.configForms

// A manual handoff must not replace unsent input or submit its attachments.
for (const input of [
  undefined,
  { phase: 'plain', draft: '', occurrences: [] },
  { phase: 'plain', draft: 'unsent draft', occurrences: [], attachmentIds: [] },
  { phase: 'plain', draft: ' ', occurrences: [], attachmentIds: [] },
  { phase: 'plain', draft: '', occurrences: [{ occurrenceId: 'ref' }], attachmentIds: [] },
  { phase: 'plain', draft: '', occurrences: [], attachmentIds: ['attachment'] },
  { phase: 'claimed', draft: '/handoff', occurrences: [], attachmentIds: [] },
  { phase: 'adjudicating', draft: '/handoff', occurrences: [], attachmentIds: [] },
  { phase: 'submitting', draft: '/handoff', occurrences: [], attachmentIds: [] },
  { phase: 'sending', draft: '', occurrences: [], attachmentIds: [] },
]) {
  stateQueue.push(true)
  const guarded = render({ useInput: select => select(input) })
  const action = findPrimary(guarded)
  assert.equal(action.props.disabled, true)
  assert.match(JSON.stringify(guarded), /先发送或处理当前草稿/)
  await action.props.onClick()
  assert.equal(commands.length, 0)
  assert.equal(composerWrites, 0, 'blocked handoff must leave the editor and attachments untouched')
}
stateQueue.push(true)
const unavailableInput = render({ useInput: undefined })
assert.equal(findPrimary(unavailableInput).props.disabled, true, 'missing input state fails closed')
assert.match(JSON.stringify(unavailableInput), /无法读取当前输入状态/)

// Old projections may still contain local triggers. They are never action signals.
stateQueue.push(true)
const high = render({ useProjection: () => ({ ...view, turn: 400, step: 5000, ratio: 0.99, tokenCount: 300000,
  outputTokens: 80000, level: 'required', metrics: [{ id: 'steps', enabled: true, value: 5000, threshold: 1 }] }) })
assert.equal(findBar(high).props['data-status'], 'server')
assert.ok(findByText(high, '自动交接已开启'))
assert.match(JSON.stringify(high), /本轮因输出 Token 达到上限而结束.*轮次用尽或上下文接近上限.*要求新开会话/)
assert.doesNotMatch(JSON.stringify(high), /输出 Token 已达上限/)
for (const value of ['400', '5000', '99%', '300000', '80000']) assert.ok(findByText(high, value), value)
assert.doesNotMatch(JSON.stringify(high), /必须交接|会话压力|交接阈值|dsh-handoff-track|strokeDasharray/)
assert.equal(findPrimary(high).props.disabled, false)

stateQueue.push(true)
const missing = render({ useProjection: () => ({ ...view, tokenCount: undefined, outputTokens: undefined }) })
assert.ok(findByText(missing, '162000'))
assert.ok(findByText(missing, '—'))

stateQueue.push(true)
const manual = render({ sessionId: 'manual', useProjection: () => ({ ...view, autoHandoff: false }) })
assert.ok(findByText(manual, '仅手动交接'))
assert.ok(findByText(manual, '现在交接'))
await expectCommand(manual, '/handoff')

for (const [busy, fillScope] of [[true, 'main'], [false, 'subagent']]) {
  stateQueue.push(true, busy)
  const action = findPrimary(render({ useProjection: () => ({ ...view, fillScope }) }))
  assert.equal(action.props.disabled, true)
  await action.props.onClick()
  assert.equal(commands.length, 0)
}

// A missing binding or failed command must never fall back to an ordinary message.
const sessions = ctx.sessions
delete ctx.sessions
stateQueue.push(true)
const unavailableCommand = findPrimary(render({}))
assert.equal(unavailableCommand.props.disabled, true)
await unavailableCommand.props.onClick()
assert.equal(composerWrites, 0)
ctx.sessions = sessions
for (const [outcome, error] of [
  [() => ({ ok: true, value: { matched: false } }), 'unavailable'],
  [() => ({ ok: false, error: { message: 'rejected' } }), 'commandError'],
  [() => { throw new Error('offline') }, 'commandError'],
]) {
  commandResult = outcome
  stateQueue.push(true)
  await expectCommand(render({}), '/handoff')
  assert.ok(updates.includes(error))
}
commandResult = matched
for (const [preset, model] of [['retired', ''], ['', 'unknown/model']]) {
  stateQueue.push(true, false, preset, model)
  updates.length = 0
  await findPrimary(render({})).props.onClick()
  assert.ok(updates.includes('invalidSelection'))
  assert.equal(commands.length, 0, 'stale choices must not silently fall back to inheritance')
}

const PROMPT_KEY = 'dsh-handoff-session.continuationPrompt'
store.set(PROMPT_KEY, '自定义：等级 {level}，上下文 {pct}，第 {turn} 轮第 {step} 步')
stateQueue.push(true, false, 'ptc', 'deepseek/deepseek-chat')
const failure = render({ useProjection: () => ({ ...view, handoffFailed: true }) })
assert.ok(findByText(failure, '交接失败'))
assert.ok(findByText(failure, '重试交接'))
assert.doesNotMatch(JSON.stringify(failure), /交接选项/)
await expectCommand(failure, '/handoff')

stateQueue.push(true)
await expectCommand(render({ inputActions: undefined }), '/handoff -- 自定义：等级 自动交接已开启，上下文 62%，第 21 轮第 520 步')
store.set(PROMPT_KEY, 'deepseek/notes.md\n--preset=literal')
stateQueue.push(true, false, 'ptc', 'deepseek/deepseek-chat')
await expectCommand(render({}), '/handoff --preset=ptc deepseek/deepseek-chat -- deepseek/notes.md\n--preset=literal')
store.delete(PROMPT_KEY)

// Old templates may ask the source model to hand off. Only prefill the editor.
const legacyKey = 'dsh-handoff-session.handoffPrompt'
for (const local of ['请调用 session_handoff', '']) {
  if (local) store.set(legacyKey, local)
  const handoffPrompt = 'CFG {pct} / {turn}'
  stateQueue.push(true)
  const legacy = render({ useProjection: () => ({ ...view, handoffPrompt }) })
  await expectCommand(legacy, '/handoff')
  updates.length = 0
  findByText(legacy, '编辑').props.onClick()
  assert.ok(updates.includes(local || handoffPrompt))
  store.delete(legacyKey)
}

// The editor renders a textarea, and Save writes the wording to this device.
stateQueue.push(true, false, '', '', true, '保存我 {level}')
const editingRender = render({})
const editingText = JSON.stringify(editingRender)
if (!editingText.includes('dsh-handoff-prompt-input')) throw new Error('prompt editor missing textarea')
function findByText(node, text) {
  if (node === null || typeof node !== 'object') return undefined
  if (node.props?.children === text) return node
  const children = node.props?.children ?? node.children
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findByText(child, text)
    if (found !== undefined) return found
  }
  return undefined
}
const saveButton = findByText(editingRender, '保存')
if (saveButton === undefined) throw new Error('prompt editor missing save button')
saveButton.props.onClick()
if (store.get(PROMPT_KEY) !== '保存我 {level}') {
  throw new Error(`saved prompt was not stored: ${String(store.get(PROMPT_KEY))}`)
}
store.delete(PROMPT_KEY)

// Handoff already completed.
const succeeded = render({ useProjection: () => ({ ...view, handoffSucceeded: true }) })
if (!JSON.stringify(succeeded).includes('dsh-handoff-root')) throw new Error('succeeded render failed')
for (const [status, link, label] of [
  [{ handoffFailed: true }, { previousSessionId: 'old' }, /打开原会话.*old/],
  [{ handoffFailed: true }, { newSessionId: 'new' }, /打开新会话.*new/],
  [{ handoffPending: true }, { newSessionId: 'new' }, /打开新会话.*new/],
]) {
  const linked = render({ useProjection: () => ({ ...view, ...link, ...status }) })
  assert.match(findBar(linked).props.title, label)
}

// No projection yet.
const waiting = render({ useProjection: () => undefined })
assert.equal(findBar(waiting).props.disabled, true)
assert.equal(findBar(waiting).props['data-status'], 'loading')
assert.match(findBar(waiting).props.title, /会话交接.*等待会话数据/)

// Only this session's own steps contribute to filling, not inherited history.
{
  const fillView = { ...view, fillEnabled: true, fillScope: 'main', fillThreshold: 20, fillStep: 1 }
  const progress = (overrides = {}) => {
    stateQueue.push(true)
    return render({ useProjection: () => ({ ...fillView, ...overrides }) })
  }
  const collapsedFill = render({ useProjection: () => fillView })
  const workers = progress({ handoffPending: true, handoffStage: 'waiting-workers', workerWait: {
    limit: 100, since: Date.now() - 723000, workers: [{ label: 'Parser', status: 'completed' }, { label: 'Verifier', status: 'running' }],
  } })
  assert.match(JSON.stringify(workers), /等待子代理结算/)
  assert.match(JSON.stringify(workers), /上游轮次上限 100.*已等待 12:0.*子代理已完成 1 \/ 2/)
  assert.match(JSON.stringify(workers), /Parser.*已完成.*Verifier.*运行中.*5 分钟/)
  const contextWait = JSON.stringify(progress({ handoffPending: true, handoffStage: 'waiting-workers', workerWait: {
    limit: null, contextLimit: '250K', since: Date.now(), workers: [{ label: 'Verifier', status: 'running' }],
  } }))
  assert.match(contextWait, /上游上下文上限 250K.*已等待/)
  assert.doesNotMatch(contextWait, /上游轮次上限|输出 Token 已达上限/)
  const outputWait = JSON.stringify(progress({ handoffPending: true, handoffStage: 'waiting-workers', workerWait: {
    limit: null, outputLimit: true, since: Date.now(), workers: [{ label: 'Verifier', status: 'running' }],
  } }))
  assert.match(outputWait, /输出 Token 已达上限 · 已等待/)
  assert.doesNotMatch(outputWait, /上游轮次上限|上游上下文上限/)
  assert.match(JSON.stringify(progress({ handoffPending: true, handoffStage: 'model-started' })), /模型已启动，等待有效结果/)
  assert.match(JSON.stringify(progress({ handoffSucceeded: true, handoffConfirmation: 'tool' })), /已恢复工作，工具执行成功/)
  assert.match(JSON.stringify(progress({ handoffSucceeded: true, handoffConfirmation: 'text' })), /已收到新会话的文本答复/)
  assert.equal(findBar(collapsedFill).props.children.props.className, 'dsh-handoff-icon')
  assert.doesNotMatch(JSON.stringify(collapsedFill), /会话填充/)
  assert.doesNotMatch(JSON.stringify(progress({ fillEnabled: false })), /会话填充/)
  assert.doesNotMatch(JSON.stringify(progress({ fillScope: null })), /会话填充/)
  const childWithoutLegacyFlag = progress({ fillScope: 'subagent' })
  assert.ok(findByText(childWithoutLegacyFlag, '会话填充 1 / 20'), 'the main fill switch also enables subagent progress')
  assert.ok(findByText(progress({ fillStep: 0 }), '会话填充 0 / 20'))
  const child = progress({ fillScope: 'subagent', handoffSucceeded: true, newSessionId: 'next' })
  const label = findByText(child, '会话填充 1 / 20')
  assert.equal(label.props.role, 'progressbar')
  assert.equal(label.props['aria-valuenow'], 1)
  assert.equal(label.props['aria-valuemax'], 20)
  assert.ok(findByText(child, '打开新会话'))
  assert.ok(findByText(progress({ fillStep: undefined }), '会话填充 — / 20'))
  const over = findByText(progress({ fillStep: 28 }), '会话填充 28 / 20')
  assert.equal(over.props['aria-valuenow'], 20)
  assert.equal(over.props['aria-valuetext'], '28 / 20')
  assert.doesNotMatch(JSON.stringify(child), /填充中/)

  // Saved changes should not wait for another session event to update the panel.
  let saved = { status: 'ready', value: { sessionFillEnabled: true, sessionFillThreshold: 5, sessionFillSubagents: false } }
  ctx.configForms = { get: () => ({ getSnapshot: () => saved }) }
  assert.ok(findByText(progress({ fillEnabled: false, fillScope: 'subagent' }), '会话填充 1 / 5'), 'legacy false must not disable subagent filling')
  saved = { status: 'ready', value: { sessionFillEnabled: false } }
  assert.doesNotMatch(JSON.stringify(progress()), /会话填充/)
  saved = { status: 'loading' }
  assert.ok(findByText(progress(), '会话填充 1 / 20'))
  delete ctx.configForms
}

// The bundle form edits only changed fields and keeps the original revision.
{
  const patch = readFileSync(join(here, 'cordis.patch.yml'), 'utf8')
  const fields = [...patch.matchAll(/^        (\w+):/gm)].map(m => m[1])
  assert.doesNotMatch(patch, /Watch|Soft|Urgent|concludeTurn|turnsWatch|stepsSoft|contextTokensUrgent/i)
  assert.doesNotMatch(patch, /^        (?:(?:turns|steps|context|contextTokens|outputTokens)(?:Enabled|Threshold)|coldCacheBoost):/m)
  assert.match(patch, /^        autoArchiveOldSession: true$/m)
  assert.match(patch, /^        sessionFillEnabled: false$/m)
  assert.match(patch, /^        sessionFillThreshold: 20$/m)
  assert.doesNotMatch(patch, /^        sessionFillSubagents:/m)
  assert.match(patch, /^        contentRedactionEnabled: false$/m)
  let snapshot = { status: 'ready', revision: 7, writable: true,
    value: { handoffDir: '.dsh/handoffs', autoHandoff: true, autoOpenNewSession: true, autoArchiveOldSession: true,
      turnsEnabled: true, turnsThreshold: 30, stepsEnabled: true, stepsThreshold: 900,
      contextEnabled: true, contextThreshold: 0.85, contextTokensThreshold: 160000, coldCacheBoost: 0.5 } }
  let page
  const writes = []
  const form = { getSnapshot: () => snapshot, mutate: async (...args) => { writes.push(args); return true } }
  moduleFace.apply({ ...ctx, inject(names, use) {
    assert.deepEqual(names, ['configForms'])
    use({
      configForms: { get(id) { assert.equal(id, 'session-handoff'); return form } },
      slots: {
        inject(name, register) { assert.equal(name, 'plugins.bundle.config'); register() },
        register(options, component) { assert.equal(options.key, loaded.id); page = component },
      },
    })
  } })
  React.useSyncExternalStore = (_, read) => read()
  const state = []
  let cursor
  React.useState = initial => {
    const i = cursor++
    return [state[i] ?? initial, value => { state[i] = value }]
  }
  function editSettings() {
    cursor = 0
    const tree = page({ view: 'page' })
    const controls = {}
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit)
      if (!node?.props) return
      if (node.props.name) controls[node.props.name] = node.props
      visit(node.props.children)
    }
    visit(tree)
    return { controls, tree, submit: () => tree.props.onSubmit({ preventDefault() {} }) }
  }
  assert.deepEqual(Object.keys(editSettings().controls).sort(), fields.sort())
  assert.match(JSON.stringify(editSettings().tree), /各层未确认完成的任务也会列入索引/)
  editSettings().controls.autoHandoff.onChange({ target: { checked: false } })
  await editSettings().submit()
  assert.deepEqual(writes, [[[{ op: 'set', path: ['autoHandoff'], value: false }], 7]])
  snapshot = { ...snapshot, value: { ...snapshot.value, autoHandoff: false } }
  const archive = editSettings().controls.autoArchiveOldSession
  assert.equal(archive.role, 'switch')
  assert.equal(archive.checked, true)
  archive.onChange({ target: { checked: false } })
  assert.equal(editSettings().controls.autoArchiveOldSession.checked, false)
  assert.equal(editSettings().controls.autoOpenNewSession.checked, true)
  await editSettings().submit()
  assert.deepEqual(writes[1], [[{ op: 'set', path: ['autoArchiveOldSession'], value: false }], 7])
  snapshot = { ...snapshot, revision: 8, value: { ...snapshot.value, autoArchiveOldSession: false } }
  await editSettings().submit()
  assert.equal(writes.length, 2)

  state.length = 0
  const toggle = (key, checked) => editSettings().controls[key].onChange({ target: { checked } })

  // Legacy profiles default to no billable fill, and the old subagent flag is ignored.
  snapshot = { ...snapshot, revision: 10 }
  const fill = editSettings().controls.sessionFillEnabled
  const threshold = () => editSettings().controls.sessionFillThreshold
  assert.equal(editSettings().controls.sessionFillSubagents, undefined)
  assert.match(JSON.stringify(editSettings().tree), /会话填充.*主会话和本地子代理.*额外请求模型.*Token.*费用.*随时停止/)
  assert.equal(fill.role, 'switch')
  assert.equal(fill.checked, false)
  assert.equal(threshold().value, 20)
  assert.equal(threshold().disabled, true)
  toggle('sessionFillEnabled', true)
  assert.equal(threshold().disabled, false)
  assert.equal(threshold().required, true)
  assert.equal(threshold().min, 1)
  assert.equal(threshold().max, 100)
  assert.equal(threshold().step, 1)
  for (const value of ['', 0, -1, 1.5, 101]) {
    threshold().onChange({ target: { value: String(value), valueAsNumber: value } })
    assert.match(JSON.stringify(editSettings().tree), /会话最低步数必须是 1 到 100 之间的整数/)
    await editSettings().submit()
    assert.equal(writes.length, 2)
  }
  for (const value of [1, 100]) {
    threshold().onChange({ target: { value: String(value), valueAsNumber: value } })
    assert.doesNotMatch(JSON.stringify(editSettings().tree), /会话最低步数必须/)
  }
  threshold().onChange({ target: { value: '8', valueAsNumber: 8 } })
  toggle('sessionFillEnabled', false)
  assert.equal(threshold().value, 20)
  await editSettings().submit()
  assert.equal(writes.length, 2)
  toggle('sessionFillEnabled', true)
  assert.equal(threshold().value, 8)
  await editSettings().submit()
  assert.deepEqual(writes[2], [[
    { op: 'set', path: ['sessionFillThreshold'], value: 8 },
    { op: 'set', path: ['sessionFillEnabled'], value: true },
  ], 10])
  snapshot = { ...snapshot, revision: 11, value: { ...snapshot.value, sessionFillEnabled: true, sessionFillThreshold: 8, sessionFillSubagents: false } }
  threshold().onChange({ target: { value: '12', valueAsNumber: 12 } })
  toggle('sessionFillEnabled', false)
  assert.equal(threshold().value, 8)
  await editSettings().submit()
  assert.deepEqual(writes[3], [[{ op: 'set', path: ['sessionFillEnabled'], value: false }], 11])

  // Redaction defaults off on old profiles and never changes fill settings.
  snapshot = { ...snapshot, revision: 12, value: { ...snapshot.value, sessionFillEnabled: false } }
  const redaction = () => editSettings().controls.contentRedactionEnabled
  assert.equal(redaction().role, 'switch')
  assert.equal(redaction().checked, false)
  assert.match(JSON.stringify(editSettings().tree), /隐私保护.*内容脱敏.*pi-ai.*会话内临时令牌.*本地恢复.*映射仅保存在内存.*误报或漏报.*未知适配器及 DeepSeek 官方直连不处理/)
  toggle('contentRedactionEnabled', true)
  assert.equal(redaction()['aria-checked'], true)
  assert.equal(threshold().disabled, true)
  await editSettings().submit()
  assert.deepEqual(writes[4], [[{ op: 'set', path: ['contentRedactionEnabled'], value: true }], 12])
  snapshot = { ...snapshot, revision: 13, value: { ...snapshot.value, contentRedactionEnabled: true, sessionFillEnabled: true } }
  assert.equal(redaction().checked, true)
  toggle('contentRedactionEnabled', false)
  assert.equal(threshold().disabled, false)
  await editSettings().submit()
  assert.deepEqual(writes[5], [[{ op: 'set', path: ['contentRedactionEnabled'], value: false }], 13])
}

console.log('client selftest: ok')
