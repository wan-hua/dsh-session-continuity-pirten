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
const copiedIds = []
new Function('window', 'navigator', source)(globalThis.window, { clipboard: { writeText: id => copiedIds.push(id) } })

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
  level: 'recommended',
  metrics: [
    { id: 'turns', value: 21, watch: 10, soft: 20, urgent: 30, level: 'recommended' },
    { id: 'steps', value: 520, watch: 250, soft: 500, urgent: 900, level: 'recommended' },
    { id: 'context', value: 0.62, watch: 0.4, soft: 0.6, urgent: 0.85, level: 'recommended' },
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
if (collapsedRing.props['data-level'] !== 'recommended') {
  throw new Error(`unexpected ring level: ${String(collapsedRing.props['data-level'])}`)
}
if (collapsedRing.props['aria-hidden'] !== 'true') throw new Error('usage ring must be aria-hidden')
const ringCircles = Array.isArray(collapsedRing.props.children) ? collapsedRing.props.children : [collapsedRing.props.children]
if (ringCircles.length !== 2) throw new Error('usage ring must carry track and progress circles')
if (typeof ringCircles[1]?.props?.stroke !== 'string') throw new Error('usage ring missing progress colour')
if (typeof ringCircles[1]?.props?.strokeDasharray !== 'string') throw new Error('usage ring missing progress arc')
if (!collapsedText.includes('dsh-handoff-pct') || !collapsedText.includes('62%')) throw new Error('collapsed render missing context percentage')

const lowRing = findRing(render({ useProjection: () => ({ ...view, level: 'low' }) }))
if (lowRing?.props['data-level'] !== 'low') throw new Error('healthy level must use the low ring')
const urgentRing = findRing(render({ useProjection: () => ({ ...view, level: 'urgent' }) }))
if (urgentRing?.props['data-level'] !== 'urgent') throw new Error('urgent level must use the urgent ring')
const pendingRing = findRing(render({ useProjection: () => ({ ...view, handoffPending: true }) }))
if (pendingRing?.props['data-level'] !== 'pending') throw new Error('pending handoff must use the pending ring')
const doneRing = findRing(render({ useProjection: () => ({ ...view, handoffSucceeded: true }) }))
if (doneRing?.props['data-level'] !== 'done') throw new Error('completed handoff must use the done ring')
// Regression guard: --dsw-alias-brand-primary resolves to neutral-bluish-1000
// (near black) in the DSH light palette, which painted the watch pip black.
const watchRing = findRing(render({ useProjection: () => ({ ...view, level: 'watch' }) }))
if (watchRing?.props['data-level'] !== 'watch') throw new Error('watch level must use the watch ring')
const watchCircles = Array.isArray(watchRing.props.children) ? watchRing.props.children : [watchRing.props.children]
const watchRingColor = String(watchCircles[1]?.props?.stroke ?? '')
if (watchRingColor.includes('brand-primary')) {
  throw new Error(`watch ring must not use the near-black brand token: ${watchRingColor}`)
}
if (!watchRingColor.includes('blue')) throw new Error(`watch ring must be blue: ${watchRingColor}`)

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

// Expanded popover (panel=handoff, sent=false, preset=ptc).
let draft
stateQueue.push('handoff', false, 'ptc', 'deepseek/deepseek-chat')
const expanded = render({ inputActions: { setDraft: (value) => { draft = value }, submit() {} } })
const expandedText = JSON.stringify(expanded)
assert.match(expandedText, /续接指令入队/)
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
  stateQueue.push('handoff')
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
stateQueue.push('handoff')
const unavailableInput = render({ useInput: undefined })
assert.equal(findPrimary(unavailableInput).props.disabled, true, 'missing input state fails closed')
assert.match(JSON.stringify(unavailableInput), /无法读取当前输入状态/)

// Disabled rows keep their counts, without a threshold comparison or a progress bar.
const off = (...ids) => view.metrics.map(row => ids.includes(row.id) ? { ...row, enabled: false } : row)
stateQueue.push('handoff')
const mixed = render({ useProjection: () => ({ ...view, metrics: off('steps', 'context') }) })
assert.equal(findRing(mixed), undefined)
const mixedText = JSON.stringify(mixed)
assert.equal(mixedText.match(/"className":"dsh-handoff-track"/g)?.length, 1)
assert.equal(mixedText.match(/阈值已关闭/g)?.length, 2)
assert.ok(findByText(mixed, ' / 20'))
assert.ok(findByText(mixed, '520'))
assert.ok(findByText(mixed, '62%'))
assert.equal(findByText(mixed, ' / 500'), undefined)
assert.equal(findByText(mixed, ' / 60%'), undefined)
// Turn-only pressure says nothing about how much context is in use.
for (const [turn, level, message] of [
  [1, 'low', /均未达到留意阈值/],
  [10, 'watch', /有指标达到留意阈值/],
  [30, 'urgent', /完成当前动作后尽快交接/],
]) {
  stateQueue.push('handoff')
  const metrics = off('steps', 'context').map(row => row.id === 'turns' ? { ...row, value: turn, level } : row)
  const panel = render({ useProjection: () => ({ ...view, turn, level, ratio: 0.01, metrics }) })
  assert.match(JSON.stringify(panel), message)
}
stateQueue.push('handoff')
let submitted = false
const manual = render({
  useProjection: () => ({ ...view, level: 'low', metrics: off('turns', 'steps', 'context') }),
  inputActions: { setDraft(value) { assert.match(value, /仅手动交接/) }, submit() { submitted = true } },
})
assert.ok(findByText(manual, '仅手动交接'))
assert.match(JSON.stringify(manual), /所有压力阈值均已关闭/)
assert.doesNotMatch(JSON.stringify(manual), /"className":"dsh-handoff-track"/)
assert.equal(findPrimary(manual).props.disabled, false)
findPrimary(manual).props.onClick()
assert.equal(submitted, true)

// The handoff instruction itself is customisable. A saved edit on this device
// wins over the built-in wording and over the Host config.
const PROMPT_KEY = 'dsh-handoff-session.handoffPrompt'
store.set(PROMPT_KEY, '自定义：等级 {level}，上下文 {pct}，第 {turn} 轮第 {step} 步')
let customDraft
stateQueue.push('handoff', false, '', '')
const customExpanded = render({ inputActions: { setDraft: (value) => { customDraft = value }, submit() {} } })
findPrimary(customExpanded).props.onClick()
if (typeof customDraft !== 'string' || !customDraft.startsWith('自定义：等级 建议交接，上下文 62%，第 21 轮第 520 步')) {
  throw new Error(`custom prompt was not used: ${String(customDraft)}`)
}
store.delete(PROMPT_KEY)

// Without a saved edit the Host config wording is used, still with placeholders.
let configDraft
stateQueue.push('handoff', false, '', '')
const configExpanded = render({
  useProjection: () => ({ ...view, handoffPrompt: 'CFG {pct} / {turn}' }),
  inputActions: { setDraft: (value) => { configDraft = value }, submit() {} },
})
findPrimary(configExpanded).props.onClick()
if (typeof configDraft !== 'string' || !configDraft.startsWith('CFG 62% / 21')) {
  throw new Error(`configured prompt was not used: ${String(configDraft)}`)
}

// The editor renders a textarea, and Save writes the wording to this device.
stateQueue.push('handoff', false, '', '', true, '保存我 {level}')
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

// The cache ID is the dispatch result, not the local session, source session or handoff target.
{
  const cacheId = '87654321-1111-4444-8888-999999999999'
  const borrowed = { status: 'reused', eligibility: 'eligible', eligibilityStep: 19, eligibilityThreshold: 20,
    cacheId, sourceId: 'source', sourceSteps: 12, threshold: 20,
    model: 'test-model', api: 'openai-responses', at: Date.now() }
  const entries = { byId: { source: {}, target: {} }, projectionsBySession: { source: { values: { title: '原会话' } } } }
  const opened = []
  ctx.uiWorkspace = { openSession: id => opened.push(id) }
  let stream
  window.EventSource = class {
    constructor(url) { this.url = url; stream = this }
    close() { this.closed = true }
  }
  const subscriptions = []
  React.useSyncExternalStore = (subscribe, read) => {
    subscriptions.push(subscribe(() => {}))
    return read()
  }
  render({})
  assert.equal(stream, undefined, 'disabled: no subscription')
  const projected = { useProjection: () => ({ ...view, reuseEnabled: true }) }
  const EventSource = window.EventSource
  delete window.EventSource
  assert.ok(findByText(render(projected), '资格未知'), 'no form or event stream')
  ctx.configForms = { get: () => ({}) }
  window.EventSource = class { constructor() { throw new Error('unavailable') } }
  assert.ok(findByText(render(projected), '资格未知'), 'an unsupported stream cannot break the strip')
  for (const off of subscriptions.splice(0)) off()
  window.EventSource = EventSource
  let savedThreshold = 20
  ctx.configForms = { get: () => ({ getSnapshot: () => ({ status: 'ready', value: { sessionIdReuseEnabled: true, sessionIdReuseThreshold: savedThreshold } }), subscribe: () => () => {} }) }
  assert.ok(findByText(render({ useProjection: () => ({ ...view, step: 0 }) }), '等待请求'))
  assert.equal(stream.url, '/api/session-handoff/reuse?session=session-test')
  const first = stream
  render({ sessionId: 'other' })
  assert.ok(first.closed)
  assert.equal(stream.url, '/api/session-handoff/reuse?session=session-test&session=other')
  React.useSyncExternalStore = (_, read) => read()
  first.onmessage({ data: JSON.stringify([['session-test', borrowed]]) })
  assert.ok(findByText(render({}), '资格未知'), 'ignore stale subscription')
  function cacheView(reuse, _unused = null, allowed = true, panel = 'reuse') {
    stream.onmessage({ data: JSON.stringify([['session-test', reuse]]) })
    stateQueue.push(panel)
    return render({
      useProjection: () => ({ ...view, reuseThreshold: 19, handoffSucceeded: true, newSessionId: 'next' }),
      useSessions: select => select(entries),
      useSessionAccess: (_, action) => allowed && action === 'session/follow',
    })
  }
  assert.doesNotMatch(collapsedText, /"aria-haspopup":"dialog"/)
  const closed = cacheView(borrowed, null, true, '')
  assert.ok(findByText(closed, '上次已借入'))
  const collapsedReuse = findBar(closed)
  assert.ok(collapsedReuse.props['aria-label'].includes('本会话步数 19 / 20'))
  assert.ok(collapsedReuse.props.title.includes('本会话步数 19 / 20'))
  assert.ok(findByText(closed, '87654321'))
  assert.ok(findByText(closed, '打开新会话'))
  assert.ok(!JSON.stringify(closed).includes(cacheId))
  const details = cacheView(borrowed, { readTokens: 864, hitRate: 0.864 })
  for (const text of ['当前出借资格', '可复用', '本会话步数', '19 / 20', '上次请求结果', '已复用',
    '上游缓存 ID', cacheId, '本地会话 ID', 'session-test', '12 / 20', 'OpenAI Responses', 'test-model', '复用时间']) {
    assert.ok(findByText(details, text), text)
  }
  assert.match(JSON.stringify(details), /低于阈值/)
  assert.doesNotMatch(JSON.stringify(details), /cacheStats|cacheHit|缓存命中率|缓存读取|cache hit rate|cache reads|本会话缓存统计|Session cache usage/)
  assert.equal(findPrimary(details), undefined)
  await findByText(details, '复制').props.onClick()
  assert.deepEqual(copiedIds, [cacheId])
  findByText(details, '原会话 ↗').props.onClick()
  const lent = cacheView({ status: 'lent', cacheId, targetId: 'target' })
  assert.ok(findByText(lent, '原缓存 ID'))
  assert.ok(findByText(lent, '已借出'))
  assert.ok(findByText(lent, '本会话步数'))
  findByText(lent, 'target ↗').props.onClick()
  assert.deepEqual(opened, ['source', 'target'])
  const denied = cacheView(borrowed, null, false)
  assert.ok(findByText(denied, '会话不可用'))
  assert.doesNotMatch(JSON.stringify(denied), /原会话/)
  for (const [status, reason, label, explanation] of [
    ['own', 'noMatch', '未复用', '没有符合条件'], ['own', 'notFirst', '未复用', '第一步'],
    ['own', 'route', '未复用', '请求环境'], ['fresh', undefined, '新分配', '原 ID 已借出'],
    ['unsupported', 'api', '不支持复用', '模型接口'], ['unsupported', 'session', '不支持复用', '同一子代理树'],
    ['unsupported', 'host', '不支持复用', '宿主'], ['waiting', undefined, '等待请求', '首次模型请求'],
    ['unknown', undefined, '资格未知', '无法判断'],
  ]) {
    const tree = cacheView({ status, reason, cacheId: status === 'fresh' ? cacheId : undefined })
    assert.ok(findByText(tree, label))
    assert.ok(JSON.stringify(tree).includes(explanation))
  }
  for (const [eligibility, label, explanation] of [
    ['eligible', '可复用', '低于阈值'], ['busy', '运行中', '仍在运行'], ['limit', '已达阈值', '达到或超过'],
    ['route', '环境不符', '环境与新会话不匹配'], ['unknown', '资格未知', '不会假定'],
  ]) {
    const tree = cacheView({ status: 'own', eligibility, eligibilityStep: eligibility === 'limit' ? 20 : 19, eligibilityThreshold: 20, reason: 'unknown' })
    assert.ok(findByText(tree, label), label)
    assert.ok(JSON.stringify(tree).includes(explanation), explanation)
  }
  const zero = cacheView({ status: 'own', eligibility: 'limit', eligibilityStep: 520, eligibilityThreshold: 20,
    reason: 'notFirst', at: Date.now() })
  assert.ok(findByText(zero, '请求时间'))
  assert.ok(findByText(zero, '520 / 20'))
  assert.ok(findByText(zero, '本会话步数'))
  assert.ok(findByText(zero, '上次未复用原因'))
  assert.match(JSON.stringify(zero), /第一步/)
  await findByText(zero, '复制').props.onClick()
  assert.deepEqual(copiedIds, [cacheId, 'session-test'])
  savedThreshold = 17
  const fallbackThreshold = cacheView({ status: 'own', eligibility: 'eligible' })
  assert.ok(findByText(fallbackThreshold, '更新中'), 'eligibility without its SSE step/threshold pair is not current')
  assert.ok(findByText(fallbackThreshold, '— / —'), 'do not synthesize an eligibility pair from the form and view')
  assert.equal(findByText(fallbackThreshold, '可复用'), undefined)
  const thresholdFirst = cacheView({ status: 'own', eligibility: 'eligible', eligibilityStep: 19, eligibilityThreshold: 20 })
  assert.ok(findByText(thresholdFirst, '更新中'), 'a new setting invalidates the previous eligibility snapshot')
  assert.ok(findByText(thresholdFirst, '19 / 20'), 'updating state keeps the last confirmed pair together')
  assert.equal(findByText(thresholdFirst, '可复用'), undefined)
  const thresholdSettled = cacheView({ status: 'own', eligibility: 'limit', eligibilityStep: 19, eligibilityThreshold: 17 })
  assert.ok(findByText(thresholdSettled, '已达阈值'))
  assert.ok(findByText(thresholdSettled, '19 / 17'))
  savedThreshold = 20
  const eventFirst = cacheView({ status: 'own', eligibility: 'limit', eligibilityStep: 19, eligibilityThreshold: 17 })
  assert.ok(findByText(eventFirst, '更新中'), 'an early eligibility event is not paired with an old setting')
  assert.ok(findByText(eventFirst, '19 / 17'))
  savedThreshold = 17
  const eventSettled = cacheView({ status: 'own', eligibility: 'limit', eligibilityStep: 19, eligibilityThreshold: 17 })
  assert.ok(findByText(eventSettled, '已达阈值'))
  assert.ok(findByText(render({ sessionId: 'other' }), '资格未知'))
  stream.onerror()
  assert.ok(findByText(render({}), '资格未知'))
  for (const off of subscriptions) off()
  assert.ok(stream.closed)
  stream.onmessage({ data: JSON.stringify([['session-test', borrowed]]) })
  assert.ok(findByText(render({}), '资格未知'), 'a closed feed cannot restore a cleared ID')
  delete window.EventSource
  delete ctx.configForms
  delete ctx.uiWorkspace
}

// The bundle form edits only changed fields and keeps the original revision.
{
  const patch = readFileSync(join(here, 'cordis.patch.yml'), 'utf8')
  const fields = [...patch.matchAll(/^        (\w+):/gm)].map(m => m[1])
  assert.match(patch, /^        autoArchiveOldSession: true$/m)
  assert.match(patch, /^        sessionIdReuseEnabled: false$/m)
  assert.match(patch, /^        sessionIdReuseThreshold: 20$/m)
  assert.match(patch, /^        contentRedactionEnabled: false$/m)
  let snapshot = { status: 'ready', revision: 7, writable: true,
    value: { handoffDir: '.dsh/handoffs', autoHandoff: true, autoOpenNewSession: true, autoArchiveOldSession: true,
      turnsWatch: 10, turnsSoft: 20, turnsUrgent: 30, stepsWatch: 250, stepsSoft: 500, stepsUrgent: 900,
      contextWatch: 0.4, contextSoft: 0.6, contextUrgent: 0.85, coldCacheBoost: 0.5,
      contextTokensWatch: 48000, contextTokensSoft: 100000, contextTokensUrgent: 160000 } }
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
  const ratio = value => editSettings().controls.contextSoft.onChange({ target: { value: String(value), valueAsNumber: value } })
  ratio('')
  assert.equal(editSettings().controls.contextSoft.required, true)
  assert.doesNotMatch(JSON.stringify(editSettings().tree), /应满足/)
  ratio(0.3)
  assert.match(JSON.stringify(editSettings().tree), /上下文占比应满足/)
  await editSettings().submit()
  assert.equal(writes.length, 0)
  ratio(0.7)
  await editSettings().submit()
  assert.deepEqual(writes, [[[{ op: 'set', path: ['autoHandoff'], value: false }, { op: 'set', path: ['contextSoft'], value: 0.7 }], 7]])
  const archive = editSettings().controls.autoArchiveOldSession
  assert.equal(archive.role, 'switch')
  assert.equal(archive.checked, true)
  archive.onChange({ target: { checked: false } })
  assert.equal(editSettings().controls.autoArchiveOldSession.checked, false)
  assert.equal(editSettings().controls.autoOpenNewSession.checked, true)
  await editSettings().submit()
  assert.deepEqual(writes[1], [[{ op: 'set', path: ['autoArchiveOldSession'], value: false }], 7])
  ratio(0.8)
  snapshot = { ...snapshot, revision: 8 }
  await editSettings().submit()
  assert.equal(writes.length, 2)

  state.length = 0
  const toggle = (key, checked) => editSettings().controls[key].onChange({ target: { checked } })
  for (const key of ['turnsEnabled', 'stepsEnabled', 'contextEnabled']) {
    const control = editSettings().controls[key]
    assert.equal(control.role, 'switch')
    assert.equal(control.checked, true) // Legacy config without flags.
    toggle(key, false)
    const { controls } = editSettings()
    for (const [name, input] of Object.entries(controls)) {
      if (input.type !== 'number' || name === 'sessionIdReuseThreshold') continue
      const group = name === 'coldCacheBoost' || name.startsWith('context') ? 'context' : name.replace(/(Watch|Soft|Urgent)$/, '')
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
  assert.doesNotMatch(JSON.stringify(editSettings().tree), /应满足/)
  assert.match(JSON.stringify(editSettings().tree), /要保存修改，请先重新启用/)
  assert.equal(editSettings().controls.contextSoft.value, 0.6)
  assert.equal(editSettings().controls.coldCacheBoost.value, 0.5)
  toggle('contextEnabled', true)
  assert.match(JSON.stringify(editSettings().tree), /上下文占比应满足/)
  toggle('contextEnabled', false)
  await editSettings().submit()
  assert.deepEqual(writes[2], [[{ op: 'set', path: ['contextEnabled'], value: false }], 8])
  snapshot = { ...snapshot, revision: 9, value: { ...snapshot.value, contextEnabled: false } }
  assert.equal(editSettings().controls.contextTokensSoft.disabled, true)
  toggle('contextEnabled', true)
  assert.equal(editSettings().controls.contextTokensSoft.disabled, false)
  assert.equal(editSettings().controls.contextSoft.value, 0.6)
  await editSettings().submit()
  assert.deepEqual(writes[3], [[{ op: 'set', path: ['contextEnabled'], value: true }], 9])

  // Legacy profiles default to no reuse, independently of the pressure metrics.
  snapshot = { ...snapshot, revision: 10, value: { ...snapshot.value, stepsEnabled: false } }
  const reuse = editSettings().controls.sessionIdReuseEnabled
  const threshold = () => editSettings().controls.sessionIdReuseThreshold
  assert.match(JSON.stringify(editSettings().tree), /OpenAI Chat Completions、Responses、Codex、Azure OpenAI Responses 及兼容接口，不支持 DeepSeek 官方直连/)
  assert.equal(reuse.role, 'switch')
  assert.equal(reuse.checked, false)
  assert.equal(threshold().value, 20)
  assert.equal(threshold().disabled, true)
  toggle('sessionIdReuseEnabled', true)
  assert.equal(threshold().disabled, false)
  assert.equal(threshold().required, true)
  assert.equal(threshold().min, 1)
  assert.equal(threshold().step, 1)
  for (const value of ['', 0, -1, 1.5]) {
    threshold().onChange({ target: { value: String(value), valueAsNumber: value } })
    assert.match(JSON.stringify(editSettings().tree), /复用步数阈值必须是正整数/)
    await editSettings().submit()
    assert.equal(writes.length, 4)
  }
  threshold().onChange({ target: { value: '8', valueAsNumber: 8 } })
  toggle('sessionIdReuseEnabled', false)
  assert.equal(threshold().value, 20)
  await editSettings().submit()
  assert.equal(writes.length, 4)
  toggle('sessionIdReuseEnabled', true)
  assert.equal(threshold().value, 8)
  await editSettings().submit()
  assert.deepEqual(writes[4], [[
    { op: 'set', path: ['sessionIdReuseThreshold'], value: 8 },
    { op: 'set', path: ['sessionIdReuseEnabled'], value: true },
  ], 10])
  snapshot = { ...snapshot, revision: 11, value: { ...snapshot.value, sessionIdReuseEnabled: true, sessionIdReuseThreshold: 8 } }
  threshold().onChange({ target: { value: '12', valueAsNumber: 12 } })
  toggle('sessionIdReuseEnabled', false)
  assert.equal(threshold().value, 8)
  await editSettings().submit()
  assert.deepEqual(writes[5], [[{ op: 'set', path: ['sessionIdReuseEnabled'], value: false }], 11])

  // Redaction defaults off on old profiles and never changes cache settings.
  snapshot = { ...snapshot, revision: 12, value: { ...snapshot.value, sessionIdReuseEnabled: false } }
  const redaction = () => editSettings().controls.contentRedactionEnabled
  assert.equal(redaction().role, 'switch')
  assert.equal(redaction().checked, false)
  assert.match(JSON.stringify(editSettings().tree), /隐私保护.*内容脱敏.*pi-ai.*误报或漏报.*不自动还原.*工具调用可能失败.*未知适配器及 DeepSeek 官方直连不处理/)
  toggle('contentRedactionEnabled', true)
  assert.equal(redaction()['aria-checked'], true)
  assert.equal(threshold().disabled, true)
  await editSettings().submit()
  assert.deepEqual(writes[6], [[{ op: 'set', path: ['contentRedactionEnabled'], value: true }], 12])
  snapshot = { ...snapshot, revision: 13, value: { ...snapshot.value, contentRedactionEnabled: true, sessionIdReuseEnabled: true } }
  assert.equal(redaction().checked, true)
  toggle('contentRedactionEnabled', false)
  assert.equal(threshold().disabled, false)
  await editSettings().submit()
  assert.deepEqual(writes[7], [[{ op: 'set', path: ['contentRedactionEnabled'], value: false }], 13])
}

console.log('client selftest: ok')
