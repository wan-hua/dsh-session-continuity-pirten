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

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

let loaded
const stateQueue = []
const updates = []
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
if (loaded.id !== 'dsh-session-continuity-pirten') throw new Error(`unexpected module id: ${loaded.id}`)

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
  [{ autoHandoff: false }, 'manual'], [{ fillScope: 'subagent' }, 'subagent'],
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
assert.match(JSON.stringify(options), /下个会话模式.*下个会话模型/)
for (const value of ['自动交接已开启', '"aria-label":"关闭"', '"role":"switch"', '当前设置不可写', '会话填充 1 / 20', '交接选项', '现在交接']) {
  assert.ok(compact.includes(value), value)
}
assert.match(compact, /启用本会话插件.*关闭.*脱敏/)
assert.doesNotMatch(compact, /不会触发交接|本轮因输出 Token|上下文 Token 数|累计输出 Token 数|下个会话模式|下个会话模型/)
assert.doesNotMatch(JSON.stringify(dialog), /续接指令|交接提示词|编辑|textarea/)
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
    pending.length = 0
    render({ sessionId: 'session-c', useProjection: () => ({ ...view, handoffSucceeded: true, newSessionId: 'c-next' }) })
    assert.equal(pending.length, 1)
    sessionSnapshot = { ...sessionSnapshot, value: { disabledSessionIds: [], autoOpenNewSession: false } }
    pending[0]()
    assert.deepEqual(opened, ['session-b-next'], 'turning off automatic navigation must cancel a pending switch')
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

stateQueue.push(true, true)
const busy = render({ useProjection: () => ({ ...view, fillScope: 'main' }) })
assert.equal(findPrimary(busy).props.disabled, true)

stateQueue.push(true, false)
const child = render({ useProjection: () => ({ ...view, fillScope: 'subagent' }) })
assert.ok(findByText(child, '本地子代理可在此执行 /handoff，由原父级代理树接收替代任务结果。'))
assert.doesNotMatch(JSON.stringify(child), /仅手动交接|交接选项/)
{
  const panel = child
  const action = findPrimary(panel)
  assert.equal(action.props.disabled, false)
  await expectCommand(panel, '/handoff')
}

stateQueue.push(true, false)
const handedOffChild = render({ useProjection: () => ({ ...view, fillScope: 'subagent', handoffSucceeded: true, newSessionId: 'replacement-child' }) })
assert.equal(findPrimary(handedOffChild).props.children, '打开新会话')
assert.equal(findPrimary(handedOffChild).props.disabled, false)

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

stateQueue.push(true, false, 'ptc', 'deepseek/deepseek-chat')
const failure = render({ useProjection: () => ({ ...view, handoffFailed: true }) })
assert.ok(findByText(failure, '交接失败'))
assert.ok(findByText(failure, '重试交接'))
assert.doesNotMatch(JSON.stringify(failure), /交接选项/)
await expectCommand(failure, '/handoff')

// Neither a legacy projection nor a saved template may add text to the command.
globalThis.localStorage = { getItem: () => 'legacy instruction' }
for (const [preset, model, line] of [
  ['', '', '/handoff'],
  ['ptc', '', '/handoff --preset=ptc'],
  ['', 'deepseek/deepseek-chat', '/handoff deepseek/deepseek-chat'],
]) {
  stateQueue.push(true, false, preset, model)
  const panel = render({ inputActions: undefined, useProjection: () => ({
    ...view, handoffPrompt: 'legacy template', presets: preset ? view.presets : [], models: model ? view.models : [],
  }) })
  assert.equal(JSON.stringify(panel).includes('交接选项'), !!(preset || model))
  await expectCommand(panel, line)
}
delete globalThis.localStorage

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

// Handoff already completed.
const succeeded = render({ useProjection: () => ({ ...view, handoffSucceeded: true }) })
if (!JSON.stringify(succeeded).includes('dsh-handoff-root')) throw new Error('succeeded render failed')
for (const [status, link, label, retry] of [
  [{ handoffFailed: true }, { previousSessionId: 'old' }, '打开原会话', false],
  [{ handoffFailed: true, startupFailed: true }, { previousSessionId: 'old' }, '打开原会话', false],
  [{ handoffFailed: true }, { newSessionId: 'new' }, '打开新会话', true],
  [{ handoffPending: true }, { newSessionId: 'new' }, '打开新会话', false],
  [{ handoffSucceeded: true }, { newSessionId: 'new' }, '打开新会话', false],
  [{ handoffSucceeded: true, background: { status: 'blocked' } }, { newSessionId: 'new' }, '打开新会话', true],
]) {
  const opened = []
  ctx.uiWorkspace = { openSession: id => opened.push(id) }
  const props = { useProjection: () => ({ ...view, ...link, ...status }) }
  const bar = findBar(render(props))
  const id = link.newSessionId ?? link.previousSessionId
  assert.match(bar.props.title, new RegExp(`${label}.*${id}`))
  updates.length = 0
  bar.props.onClick()
  assert.deepEqual(updates, [true], 'the status button must still open the panel when a link exists')
  stateQueue.push(true, false, 'ptc', 'deepseek/deepseek-chat')
  const panel = render(props)
  assert.equal(!!findByText(panel, '重试交接'), retry)
  if (retry) {
    await expectCommand(panel, '/handoff')
    stateQueue.push(true)
    const guarded = render({ ...props, useInput: () => false })
    assert.equal(findPrimary(guarded).props.disabled, true)
    assert.equal(findByText(guarded, label).props.disabled, undefined)
  }
  findByText(panel, label).props.onClick()
  assert.deepEqual(opened, [id])
  delete ctx.uiWorkspace
}

// A second-hop failure before the new target is available belongs to this source.
for (const state of [{ handoffStage: 'reserved' }, { startupFailed: false }]) {
  stateQueue.push(true)
  const secondFailure = render({ useProjection: () => ({ ...view, handoffFailed: true, previousSessionId: 'old', ...state }) })
  await expectCommand(secondFailure, '/handoff')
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
  saved = { status: 'ready', value: { sessionFillEnabled: false, autoHandoff: false } }
  assert.equal(findBar(progress()).props['data-status'], 'manual')
  assert.doesNotMatch(JSON.stringify(progress()), /会话填充/)
  saved = { status: 'loading' }
  assert.ok(findByText(progress(), '会话填充 1 / 20'))
  delete ctx.configForms
}

// Source activities mirror the old root only; duplicated local task IDs from
// two hops must not collapse into one item. No action may mutate the old tree.
{
  const pressure = 'sessionHandoffPressure'
  const target = { values: { [pressure]: { backgroundSources: ['a', 'b', 'missing', 'a', 'session-test'] } } }
  const old = (status, subject) => ({ values: {
    [pressure]: { background: { status: 'running', workers: [{ id: 'w', label: subject, status }] } },
    agentTeam: { enabled: true, tasks: [{ id: 'task-1', subject, ownerName: 'reviewer', status: 'in_progress' }] },
  } })
  let projectionsBySession = { 'session-test': target, a: old('running', 'first'), b: old('completed', 'second') }
  const opened = [], listeners = new Set(), activities = new Map(), cleanup = []
  const list = {
    getSnapshot: () => ({ projectionsBySession }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
  }
  const workspace = { openSession: id => opened.push(id) }
  const current = () => target.values[pressure]
  // No session panel activity service on older Hosts: the composer still has a status and link.
  ctx.sessions.list = list
  ctx.uiWorkspace = workspace
  stateQueue.push(true)
  const summary = render({ useProjection: current })
  assert.match(JSON.stringify(summary), /后台交接中.*原会话状态不可用/)
  findByText(summary, '打开原会话').props.onClick()
  assert.deepEqual(opened, ['a'])
  delete ctx.sessions.list
  delete ctx.uiWorkspace
  moduleFace.apply({ ...ctx, inject(names, use) {
    if (names.includes('configForms')) return
    assert.deepEqual(names, ['sessions', 'sessionPanelActivities'])
    use({ sessions: { list }, uiWorkspace: workspace, effect(fn) { cleanup.push(fn()) },
      sessionPanelActivities: { register(activity) {
        activities.set(activity.id, activity)
        return () => activities.delete(activity.id)
      } },
    })
  } })
  const workers = activities.get('handoff-workers').observe('session-test')
  const tasks = activities.get('handoff-tasks').observe('session-test')
  assert.deepEqual(activities.get('handoff-workers').observe('another').getSnapshot(), [])
  assert.deepEqual(workers.getSnapshot().map(w => w.status), ['running', 'done', 'attention'])
  assert.equal(workers.getSnapshot()[2].action, undefined)
  const rows = tasks.getSnapshot()
  assert.equal(tasks.getSnapshot(), rows)
  assert.equal(rows.length, 2)
  assert.notEqual(rows[0].id, rows[1].id)
  assert.equal(rows[0].onStop, undefined)
  assert.ok(rows[0].details.description.includes('reviewer'))
  rows[1].action.onClick()
  assert.deepEqual(opened, ['a', 'b'])
  let change = 0
  const off = tasks.subscribe(() => change++)
  const updated = old('completed', 'first')
  updated.values[pressure].background.status = 'blocked'
  updated.values.agentTeam.tasks[0].status = 'completed'
  projectionsBySession = { ...projectionsBySession, a: updated }
  for (const notify of listeners) notify()
  assert.equal(change, 1)
  assert.equal(tasks.getSnapshot()[0].status, 'done')
  assert.equal(workers.getSnapshot()[0].text, '后台回传需核实')
  projectionsBySession = { 'session-test': target }
  assert.equal(tasks.getSnapshot().length, 0)
  assert.ok(workers.getSnapshot().every(w => w.status === 'attention' && !w.action))
  projectionsBySession = { 'session-test': { values: { [pressure]: { backgroundSources: [] } } }, a: updated }
  assert.deepEqual(workers.getSnapshot(), [])
  assert.deepEqual(tasks.getSnapshot(), [])
  off()
  for (const dispose of cleanup) dispose()
  assert.equal(listeners.size, 0)
  assert.equal(activities.size, 0)
}

// The bundle form edits only changed fields and keeps the original revision.
{
  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  const fields = [...patch.matchAll(/^        (\w+):/gm)].map(m => m[1])
  assert.doesNotMatch(patch, /Watch|Soft|Urgent|concludeTurn|turnsWatch|stepsSoft|contextTokensUrgent/i)
  assert.doesNotMatch(patch, /^        (?:(?:turns|steps|context|contextTokens|outputTokens)(?:Enabled|Threshold)|coldCacheBoost):/m)
  assert.match(patch, /^        autoArchiveOldSession: true$/m)
  assert.match(patch, /^        limitWorkerMode: wait$/m)
  assert.match(patch, /^        sessionFillEnabled: false$/m)
  assert.match(patch, /^        sessionFillThreshold: 20$/m)
  assert.doesNotMatch(patch, /^        (?:sessionFillSubagents|handoffPrompt):/m)
  assert.match(patch, /^        contentRedactionEnabled: false$/m)
  let snapshot = { status: 'ready', revision: 7, writable: true,
    value: { handoffDir: '.dsh/handoffs', autoHandoff: true, autoOpenNewSession: true, autoArchiveOldSession: true,
      handoffPrompt: 'legacy template', turnsEnabled: true, turnsThreshold: 30, stepsEnabled: true, stepsThreshold: 900,
      contextEnabled: true, contextThreshold: 0.85, contextTokensThreshold: 160000, coldCacheBoost: 0.5 } }
  let page
  const writes = []
  const form = { getSnapshot: () => snapshot, mutate: async (...args) => { writes.push(args); return true } }
  moduleFace.apply({ ...ctx, inject(names, use) {
    if (names.includes('sessionPanelActivities')) return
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
  assert.match(JSON.stringify(editSettings().tree), /会话填充.*主会话和本地子代理.*只读项目文档.*会话历史.*发送给模型.*额外请求模型.*Token.*费用.*随时停止/)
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
  assert.match(JSON.stringify(editSettings().tree), /隐私保护.*内容脱敏.*未按会话停用.*pi-ai.*不支持的适配器或无法挂钩时会阻止请求.*不改写原始会话记录/)
  assert.equal(editSettings().controls.transcriptRedactionEnabled.role, 'switch')
  assert.match(JSON.stringify(editSettings().tree), /脱敏转录副本.*不改写原始会话或已有转录/)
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

  assert.equal(editSettings().controls.limitWorkerMode.value, 'wait')
  assert.match(JSON.stringify(editSettings().tree), /自动达限交接策略.*先交接，子代理后台继续/)
  editSettings().controls.limitWorkerMode.onChange({ target: { value: 'background' } })
  await editSettings().submit()
  assert.deepEqual(writes[6], [[{ op: 'set', path: ['limitWorkerMode'], value: 'background' }], 13])
}

console.log('client selftest: ok')
