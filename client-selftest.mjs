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
    return [forced === undefined ? initial : forced, () => {}]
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
const ctx = {
  logger: { warn() {}, error() {} },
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
      if (name !== 'conversation.composer.dock') throw new Error(`unexpected slot: ${name}`)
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
if (registration.options.name !== 'conversation.composer.dock') throw new Error('unexpected slot name')
if (registration.options.order !== 2) throw new Error('unexpected slot order')
if (typeof registration.component !== 'function') throw new Error('slot component is not a function')

const view = {
  turn: 21,
  step: 520,
  contextWindow: 262144,
  lastInputTokens: 162000,
  totalTokens: 3000000,
  ratio: 0.62,
  level: 'required',
  metrics: [
    { id: 'turns', enabled: true, value: 21, threshold: 30 },
    { id: 'steps', enabled: true, value: 520, threshold: 900 },
    { id: 'context', enabled: true, value: 0.62, threshold: 0.85 },
    { id: 'contextTokens', enabled: true, value: 162000, threshold: 160000 },
    { id: 'outputTokens', enabled: true, value: 27000, threshold: 60000 },
  ],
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
    inputActions: { setDraft() {}, submit() {} },
    ...props,
  })
}

// Collapsed strip: four-character label only, no icon, badge, or meta row.
const collapsed = render({})
if (collapsed === undefined) throw new Error('collapsed render returned nothing')
const collapsedText = JSON.stringify(collapsed)
if (!collapsedText.includes('dsh-handoff-root')) {
  console.error(collapsedText.slice(0, 1200))
  throw new Error('collapsed render missing root class')
}
if (!collapsedText.includes('dsh-handoff-title')) throw new Error('collapsed render missing title')
if (collapsedText.includes('"dsh-handoff-mark"')) throw new Error('collapsed render must not contain an icon')
if (collapsedText.includes('dsh-handoff-badge')) throw new Error('collapsed render must not contain a badge')
if (collapsedText.includes('"dsh-handoff-meta"')) throw new Error('collapsed render must not contain a meta row')

// The collapsed strip carries a small status pip left of the title, coloured by
// the current pressure level (green healthy / blue watch / amber recommended /
// red urgent, plus pending and done).
function findRing(node) {
  if (node === null || typeof node !== 'object') return undefined
  const className = node.props?.className
  if (typeof className === 'string' && className.split(' ').includes('dsh-handoff-ring')) return node
  const children = node.props?.children ?? node.children
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findRing(child)
    if (found !== undefined) return found
  }
  return undefined
}

const collapsedRing = findRing(collapsed)
if (collapsedRing === undefined) throw new Error('collapsed render missing usage ring')
if (collapsedRing.props['data-level'] !== 'required') {
  throw new Error(`unexpected ring level: ${String(collapsedRing.props['data-level'])}`)
}
if (collapsedRing.props['aria-hidden'] !== 'true') throw new Error('usage ring must be aria-hidden')
const ringCircles = Array.isArray(collapsedRing.props.children) ? collapsedRing.props.children : [collapsedRing.props.children]
if (ringCircles.length !== 2) throw new Error('usage ring must carry track and progress circles')
if (typeof ringCircles[1]?.props?.stroke !== 'string') throw new Error('usage ring missing progress colour')
if (typeof ringCircles[1]?.props?.strokeDasharray !== 'string') throw new Error('usage ring missing progress arc')
if (!collapsedText.includes('dsh-handoff-pct') || !collapsedText.includes('62%')) throw new Error('collapsed render missing context percentage')

const normalRing = findRing(render({ useProjection: () => ({ ...view, level: 'normal' }) }))
if (normalRing?.props['data-level'] !== 'normal') throw new Error('normal status must use the normal ring')
const requiredRing = findRing(render({ useProjection: () => ({ ...view, level: 'required' }) }))
if (requiredRing?.props['data-level'] !== 'required') throw new Error('required status must use the required ring')
const pendingRing = findRing(render({ useProjection: () => ({ ...view, handoffPending: true }) }))
if (pendingRing?.props['data-level'] !== 'pending') throw new Error('pending handoff must use the pending ring')
const doneRing = findRing(render({ useProjection: () => ({ ...view, handoffSucceeded: true }) }))
if (doneRing?.props['data-level'] !== 'done') throw new Error('completed handoff must use the done ring')
// Only the normal and required threshold states remain in the UI.
assert.match(source, /normal: '正常'/)
assert.match(source, /required: '必须交接'/)
assert.ok(source.includes("const LEVEL_COLOR = {\n      normal:") && source.includes("      required: 'var(--dsw-alias-state-error-primary"))
assert.doesNotMatch(source.replace('`${id}Urgent`', ''), /\b(?:watch|soft|urgent|recommended|concludeTurn)\b/i)

// The label itself is always tinted with the level colour, never a neutral
// fallback that can render near-black on the dock.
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
if (typeof collapsedBar.props.style?.color !== 'string') throw new Error('label must carry a level colour')
if (collapsedBar.props.style.color.includes('label-secondary')) {
  throw new Error('label must not fall back to the neutral secondary colour')
}

// Expanded popover (open=true, sent=false, preset=ptc).
let draft
stateQueue.push(true, false, 'ptc', 'deepseek/deepseek-chat')
const expanded = render({ inputActions: { setDraft: (value) => { draft = value }, submit() {} } })
const expandedText = JSON.stringify(expanded)
assert.match(expandedText, /续接指令入队/)
assert.ok(findByText(expanded, '累计输出 Token 数'))
assert.ok(findByText(expanded, '27000'))
assert.ok(findByText(expanded, ' / 60000'))
if (!expandedText.includes('dsh-handoff-pop')) throw new Error('expanded render missing popover')
if (!expandedText.includes('dsh-handoff-metric')) throw new Error('expanded render missing metric rows')
if (!expandedText.includes('dsh-handoff-actions')) throw new Error('expanded render missing actions')
if (!expandedText.includes('dsh-handoff-mode-select')) throw new Error('expanded render missing mode picker')
if (!expandedText.includes('下个会话模型')) throw new Error('expanded render missing model picker')

// The chosen mode must reach the draft prompt as an explicit agentPreset id.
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
const primary = findPrimary(expanded)
if (primary === undefined) throw new Error('missing primary action')
primary.props.onClick()
if (typeof draft !== 'string' || !draft.includes('agentPreset: "ptc"')) {
  throw new Error(`handoff draft did not carry the chosen preset: ${String(draft)}`)
}
if (!draft.includes('把 model 设为 "deepseek/deepseek-chat"')) {
  throw new Error(`handoff draft did not carry the chosen model: ${String(draft)}`)
}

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
  let writes = 0
  stateQueue.push(true)
  const guarded = render({
    useInput: select => select(input),
    inputActions: { setDraft() { writes++ }, submit() { writes++ } },
  })
  const action = findPrimary(guarded)
  assert.equal(action.props.disabled, true)
  assert.match(JSON.stringify(guarded), /先发送或处理当前草稿/)
  action.props.onClick()
  assert.equal(writes, 0, 'blocked handoff must leave the editor and attachments untouched')
}
stateQueue.push(true)
const unavailableInput = render({ useInput: undefined })
assert.equal(findPrimary(unavailableInput).props.disabled, true, 'missing input state fails closed')
assert.match(JSON.stringify(unavailableInput), /无法读取当前输入状态/)

// Disabled rows keep their counts without a threshold progress bar.
const off = (...ids) => view.metrics.map(row => ids.includes(row.id) ? { ...row, enabled: false } : row)
stateQueue.push(true)
const mixed = render({ useProjection: () => ({ ...view, metrics: off('steps', 'context', 'contextTokens', 'outputTokens') }) })
assert.equal(findRing(mixed).props['data-level'], 'required')
const mixedText = JSON.stringify(mixed)
assert.equal(mixedText.match(/"className":"dsh-handoff-track"/g)?.length, 1)
assert.ok(findByText(mixed, ' / 30'))
assert.ok(findByText(mixed, '520'))
assert.ok(findByText(mixed, '62%'))
assert.ok(findByText(mixed, ' / 900'))
assert.ok(findByText(mixed, ' / 85%'))
assert.ok(findByText(mixed, '27000'))
// Status is a single projection-level normal/required value.
for (const [turn, level, message] of [
  [1, 'normal', /尚未达到交接阈值/],
  [30, 'required', /达到阈值/],
]) {
  stateQueue.push(true)
  const metrics = off('steps', 'context', 'contextTokens', 'outputTokens').map(row => row.id === 'turns' ? { ...row, value: turn } : row)
  const panel = render({ useProjection: () => ({ ...view, turn, level, ratio: 0.01, metrics }) })
  assert.match(JSON.stringify(panel), message)
}
stateQueue.push(true)
let submitted = false
const manual = render({
  useProjection: () => ({ ...view, level: 'normal', metrics: off(...view.metrics.map(row => row.id)) }),
  inputActions: { setDraft(value) { assert.match(value, /请执行会话交接/) }, submit() { submitted = true } },
})
assert.ok(findByText(manual, '仅手动交接'))
assert.match(JSON.stringify(manual), /自动阈值交接已关闭/)
assert.doesNotMatch(JSON.stringify(manual), /"className":"dsh-handoff-track"/)
assert.equal(findPrimary(manual).props.disabled, false)
findPrimary(manual).props.onClick()
assert.equal(submitted, true)

stateQueue.push(true)
const autoOff = render({ useProjection: () => ({ ...view, autoHandoff: false }) })
assert.ok(findByText(autoOff, '仅手动交接'))
assert.ok(findByText(autoOff, '现在交接'))
assert.doesNotMatch(JSON.stringify(autoOff), /已达到阈值/)
stateQueue.push(true, true)
let retryDraft, retries = 0
const failure = render({
  useProjection: () => ({ ...view, handoffFailed: true }),
  inputActions: { setDraft(value) { retryDraft = value }, submit() { retries++ } },
})
assert.ok(findByText(failure, '交接失败'))
assert.ok(findByText(failure, '重试交接'))
assert.equal(findPrimary(failure).props.disabled, false)
findPrimary(failure).props.onClick()
assert.equal(retryDraft, '/handoff')
assert.equal(retries, 1)

// The handoff instruction itself is customisable. A saved edit on this device
// wins over the built-in wording and over the Host config.
const PROMPT_KEY = 'dsh-handoff-session.handoffPrompt'
store.set(PROMPT_KEY, '自定义：等级 {level}，上下文 {pct}，第 {turn} 轮第 {step} 步')
let customDraft
stateQueue.push(true, false, '', '')
const customExpanded = render({ inputActions: { setDraft: (value) => { customDraft = value }, submit() {} } })
findPrimary(customExpanded).props.onClick()
if (typeof customDraft !== 'string' || !customDraft.startsWith('自定义：等级 必须交接，上下文 62%，第 21 轮第 520 步')) {
  throw new Error(`custom prompt was not used: ${String(customDraft)}`)
}
store.delete(PROMPT_KEY)

// Without a saved edit the Host config wording is used, still with placeholders.
let configDraft
stateQueue.push(true, false, '', '')
const configExpanded = render({
  useProjection: () => ({ ...view, handoffPrompt: 'CFG {pct} / {turn}' }),
  inputActions: { setDraft: (value) => { configDraft = value }, submit() {} },
})
findPrimary(configExpanded).props.onClick()
if (typeof configDraft !== 'string' || !configDraft.startsWith('CFG 62% / 21')) {
  throw new Error(`configured prompt was not used: ${String(configDraft)}`)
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

// No projection yet.
const waiting = render({ useProjection: () => undefined })
if (!JSON.stringify(waiting).includes('dsh-handoff-bar-muted')) throw new Error('waiting render failed')

// Only this session's own steps contribute, even when the pressure step count includes inherited history.
{
  const progress = (overrides = {}) => render({ useProjection: () => ({ ...view, fillEnabled: true, fillScope: 'main',
    fillThreshold: 20, fillStep: 1, fillSubagents: false, ...overrides }) })
  assert.doesNotMatch(collapsedText, /会话填充/)
  assert.doesNotMatch(JSON.stringify(progress({ fillEnabled: false })), /会话填充/)
  assert.doesNotMatch(JSON.stringify(progress({ fillScope: null })), /会话填充/)
  assert.doesNotMatch(JSON.stringify(progress({ fillScope: 'subagent' })), /会话填充/)
  assert.ok(findByText(progress({ fillStep: 0 }), '会话填充 0 / 20'))
  const child = progress({ fillScope: 'subagent', fillSubagents: true, handoffSucceeded: true, newSessionId: 'next' })
  const label = findByText(child, '会话填充 1 / 20')
  assert.notEqual(label.props.className, 'dsh-handoff-fill', 'the pressure bar uses absolute positioning')
  assert.equal(label.props.role, 'progressbar')
  assert.equal(label.props['aria-valuenow'], 1)
  assert.equal(label.props['aria-valuemax'], 20)
  assert.ok(findByText(child, '打开新会话'))
  assert.ok(findByText(progress({ fillStep: undefined }), '会话填充 — / 20'))
  const over = findByText(progress({ fillStep: 28 }), '会话填充 28 / 20')
  assert.equal(over.props['aria-valuenow'], 20)
  assert.equal(over.props['aria-valuetext'], '28 / 20')
  assert.doesNotMatch(JSON.stringify(child), /填充中/)

  // Saved changes should not wait for another session event to update the dock.
  let saved = { status: 'ready', value: { sessionFillEnabled: true, sessionFillThreshold: 5, sessionFillSubagents: true } }
  ctx.configForms = { get: () => ({ getSnapshot: () => saved }) }
  assert.ok(findByText(progress({ fillEnabled: false, fillScope: 'subagent' }), '会话填充 1 / 5'))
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
  const thresholdFields = ['turnsThreshold', 'stepsThreshold', 'contextThreshold', 'contextTokensThreshold', 'outputTokensThreshold']
  assert.deepEqual(fields.filter(key => thresholdFields.includes(key)), thresholdFields)
  assert.match(patch, /^        outputTokensEnabled: true$/m)
  assert.match(patch, /^        outputTokensThreshold: 60000$/m)
  assert.match(patch, /^        autoArchiveOldSession: true$/m)
  assert.match(patch, /^        sessionFillEnabled: false$/m)
  assert.match(patch, /^        sessionFillThreshold: 20$/m)
  assert.match(patch, /^        sessionFillSubagents: false$/m)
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
  assert.equal(editSettings().controls.outputTokensThreshold.value, 60000)
  assert.equal(editSettings().controls.outputTokensEnabled.checked, true)
  const current = snapshot
  const { turnsThreshold, ...old } = snapshot.value
  snapshot = { ...snapshot, value: { ...old, turnsUrgent: 22 } }
  assert.equal(editSettings().controls.turnsThreshold.value, 22)
  snapshot = { ...snapshot, value: { ...snapshot.value, turnsThreshold } }
  assert.equal(editSettings().controls.turnsThreshold.value, 30)
  snapshot = current
  assert.match(JSON.stringify(editSettings().tree), /各层未确认完成的任务也会列入索引/)
  editSettings().controls.autoHandoff.onChange({ target: { checked: false } })
  const ratio = value => editSettings().controls.contextThreshold.onChange({ target: { value: String(value), valueAsNumber: value } })
  ratio(0.7)
  await editSettings().submit()
  assert.deepEqual(writes, [[[{ op: 'set', path: ['autoHandoff'], value: false }, { op: 'set', path: ['contextThreshold'], value: 0.7 }], 7]])
  snapshot = { ...snapshot, value: { ...snapshot.value, autoHandoff: false, contextThreshold: 0.7 } }
  const archive = editSettings().controls.autoArchiveOldSession
  assert.equal(archive.role, 'switch')
  assert.equal(archive.checked, true)
  archive.onChange({ target: { checked: false } })
  assert.equal(editSettings().controls.autoArchiveOldSession.checked, false)
  assert.equal(editSettings().controls.autoOpenNewSession.checked, true)
  await editSettings().submit()
  assert.deepEqual(writes[1], [[{ op: 'set', path: ['autoArchiveOldSession'], value: false }], 7])
  snapshot = { ...snapshot, revision: 8, value: { ...snapshot.value, outputTokensEnabled: true, outputTokensThreshold: 45000 } }
  await editSettings().submit()
  assert.equal(writes.length, 2)

  state.length = 0
  const toggle = (key, checked) => editSettings().controls[key].onChange({ target: { checked } })
  for (const key of ['turnsEnabled', 'stepsEnabled', 'contextEnabled', 'outputTokensEnabled']) {
    const control = editSettings().controls[key]
    assert.equal(control.role, 'switch')
    assert.equal(control.checked, true)
    toggle(key, false)
    const { controls } = editSettings()
    for (const [name, input] of Object.entries(controls)) {
      if (input.type !== 'number' || name === 'sessionFillThreshold') continue
      const group = name === 'coldCacheBoost' || name.startsWith('context') ? 'context' : name.replace(/Threshold$/, '')
      assert.equal(input.disabled, key === group + 'Enabled', name)
      assert.equal(input.value, snapshot.value[name])
    }
    toggle(key, true)
    await editSettings().submit()
    assert.equal(writes.length, 2)
  }
  ratio(0.3)
  editSettings().controls.coldCacheBoost.onChange({ target: { value: '' } })
  toggle('contextEnabled', false)
  assert.doesNotMatch(JSON.stringify(editSettings().tree), /检查阈值数值/)
  assert.match(JSON.stringify(editSettings().tree), /要保存修改，请先重新启用/)
  assert.equal(editSettings().controls.contextThreshold.value, 0.7)
  assert.equal(editSettings().controls.coldCacheBoost.value, 0.5)
  toggle('contextEnabled', true)
  assert.match(JSON.stringify(editSettings().tree), /请检查阈值数值/)
  toggle('contextEnabled', false)
  await editSettings().submit()
  assert.deepEqual(writes[2], [[{ op: 'set', path: ['contextEnabled'], value: false }], 8])
  snapshot = { ...snapshot, revision: 9, value: { ...snapshot.value, contextEnabled: false } }
  assert.equal(editSettings().controls.contextTokensThreshold.disabled, true)
  toggle('contextEnabled', true)
  assert.equal(editSettings().controls.contextTokensThreshold.disabled, false)
  assert.equal(editSettings().controls.contextThreshold.value, 0.7)
  await editSettings().submit()
  assert.deepEqual(writes[3], [[{ op: 'set', path: ['contextEnabled'], value: true }], 9])

  // Legacy profiles default to no billable fill, independently of the pressure metrics.
  snapshot = { ...snapshot, revision: 10, value: { ...snapshot.value, stepsEnabled: false } }
  const fill = editSettings().controls.sessionFillEnabled
  const threshold = () => editSettings().controls.sessionFillThreshold
  const children = () => editSettings().controls.sessionFillSubagents
  assert.match(JSON.stringify(editSettings().tree), /会话填充.*跨轮累计.*额外请求模型.*Token.*费用.*随时停止.*每个子代理单独计步、单独产生费用/)
  assert.equal(fill.role, 'switch')
  assert.equal(fill.checked, false)
  assert.equal(children().disabled, true)
  assert.equal(children().checked, false)
  assert.equal(threshold().value, 20)
  assert.equal(threshold().disabled, true)
  toggle('sessionFillEnabled', true)
  assert.equal(children().disabled, false)
  toggle('sessionFillSubagents', true)
  assert.equal(threshold().disabled, false)
  assert.equal(threshold().required, true)
  assert.equal(threshold().min, 1)
  assert.equal(threshold().max, 100)
  assert.equal(threshold().step, 1)
  for (const value of ['', 0, -1, 1.5, 101]) {
    threshold().onChange({ target: { value: String(value), valueAsNumber: value } })
    assert.match(JSON.stringify(editSettings().tree), /会话最低步数必须是 1 到 100 之间的整数/)
    await editSettings().submit()
    assert.equal(writes.length, 4)
  }
  for (const value of [1, 100]) {
    threshold().onChange({ target: { value: String(value), valueAsNumber: value } })
    assert.doesNotMatch(JSON.stringify(editSettings().tree), /会话最低步数必须/)
  }
  threshold().onChange({ target: { value: '8', valueAsNumber: 8 } })
  toggle('sessionFillEnabled', false)
  assert.equal(threshold().value, 20)
  assert.equal(children().checked, false)
  await editSettings().submit()
  assert.equal(writes.length, 4)
  toggle('sessionFillEnabled', true)
  assert.equal(threshold().value, 8)
  assert.equal(children()['aria-checked'], true)
  await editSettings().submit()
  assert.deepEqual(writes[4], [[
    { op: 'set', path: ['sessionFillSubagents'], value: true },
    { op: 'set', path: ['sessionFillThreshold'], value: 8 },
    { op: 'set', path: ['sessionFillEnabled'], value: true },
  ], 10])
  snapshot = { ...snapshot, revision: 11, value: { ...snapshot.value, sessionFillEnabled: true, sessionFillThreshold: 8, sessionFillSubagents: true } }
  threshold().onChange({ target: { value: '12', valueAsNumber: 12 } })
  toggle('sessionFillEnabled', false)
  assert.equal(threshold().value, 8)
  assert.equal(children().disabled, true)
  assert.equal(children().checked, true)
  await editSettings().submit()
  assert.deepEqual(writes[5], [[{ op: 'set', path: ['sessionFillEnabled'], value: false }], 11])

  // Redaction defaults off on old profiles and never changes fill settings.
  snapshot = { ...snapshot, revision: 12, value: { ...snapshot.value, sessionFillEnabled: false } }
  const redaction = () => editSettings().controls.contentRedactionEnabled
  assert.equal(redaction().role, 'switch')
  assert.equal(redaction().checked, false)
  assert.match(JSON.stringify(editSettings().tree), /隐私保护.*内容脱敏.*pi-ai.*误报或漏报.*不自动还原.*工具调用可能失败.*未知适配器及 DeepSeek 官方直连不处理/)
  toggle('contentRedactionEnabled', true)
  assert.equal(redaction()['aria-checked'], true)
  assert.equal(threshold().disabled, true)
  await editSettings().submit()
  assert.deepEqual(writes[6], [[{ op: 'set', path: ['contentRedactionEnabled'], value: true }], 12])
  snapshot = { ...snapshot, revision: 13, value: { ...snapshot.value, contentRedactionEnabled: true, sessionFillEnabled: true } }
  assert.equal(redaction().checked, true)
  toggle('contentRedactionEnabled', false)
  assert.equal(threshold().disabled, false)
  await editSettings().submit()
  assert.deepEqual(writes[7], [[{ op: 'set', path: ['contentRedactionEnabled'], value: false }], 13])

  const output = () => editSettings().controls.outputTokensThreshold
  assert.equal(output().disabled, false, 'independent of context thresholds')
  assert.equal(output().value, 45000)
  for (const value of ['', 0, -1, 1.5]) {
    output().onChange({ target: { value: String(value), valueAsNumber: value } })
    assert.match(JSON.stringify(editSettings().tree), /请检查阈值数值/)
    await editSettings().submit()
    assert.equal(writes.length, 8)
  }
  output().onChange({ target: { value: '75000', valueAsNumber: 75000 } })
  toggle('outputTokensEnabled', false)
  assert.equal(output().value, 45000)
  toggle('outputTokensEnabled', true)
  await editSettings().submit()
  assert.deepEqual(writes[8], [[{ op: 'set', path: ['outputTokensThreshold'], value: 75000 }], 13])
}

console.log('client selftest: ok')
