import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { continuityText, transferTimeline } from '../lib/continuity.js'

const empty = () => ({ trees: [], activeTreeId: null, annotations: [], reports: [], error: null })
const session = { id: 'source', view: empty() }
const target = { id: 'target', view: empty() }
const agent = { session: target, runMaintenance: fn => fn(new AbortController().signal) }
const sessionController = { resolveAgent: async () => ({ agent }) }
const options = { session, sessionController, targetId: target.id }
const timeline = { stateOf: s => ({ view: s.view }) }
assert.equal(await transferTimeline(options), false)
assert.equal(await transferTimeline({ ...options, timeline }), false)
session.view.trees.push({ id: 'tree-a', tasks: [{ id: 'original-id', status: 'paused', history: [{ at: 123 }] }] })
session.view.activeTreeId = 'tree-a'
await assert.rejects(transferTimeline({ ...options, timeline: { ...timeline, append() { throw new Error('flush failed') } } }), /flush failed/)
await assert.rejects(transferTimeline({ ...options, timeline: { ...timeline, append() {} } }), /verification failed/)
await assert.rejects(transferTimeline({ ...options, timeline, targetId: 'another' }), /target/)
const late = { id: 'late', end: 1_000_000_000 }
timeline.append = async (s, type, data) => {
  assert.equal(data.sessionId, target.id)
  if (type === 'plugin:timeline/import') {
    s.view.trees.push(structuredClone(data.tree))
    s.view.activeTreeId = data.tree.id
    session.view = { ...session.view, reports: [late] }
  } else {
    assert.equal(type, 'plugin:timeline/report')
    s.view.reports.push(data.report)
  }
}
assert.equal(await transferTimeline({ ...options, timeline }), true)
assert.deepEqual(target.view, session.view, 'also transfer reports completed while copying the plan')
const history = { state: { timeline: { source: session.id, tasks: [{ title: 'outdated' }] }, corrections: [], constraints: [], rejected: [] }, warnings: [] }
assert.doesNotMatch(continuityText(history, {}, true, true), /outdated/)
assert.match(continuityText(history, {}, true), /outdated/)

// Run with the installed DSH Node/Electron runtime and --host for its actual
// Timeline reducer, schema, Session writer and storage service, entirely in memory.
async function hostTest() {
  const require = createRequire(import.meta.url)
  const load = name => import(pathToFileURL(require.resolve(`@deepseek-ai/${name}`, { paths: [process.env.DSH_INSTALL_DIR] })))
  const { Context } = await load('cordis')
  const { Session } = await load('dsh-session-store')
  const { apply, Config } = await load('dsh-timeline')
  const ctx = new Context()
  const sessions = new Map()
  const states = new Map()
  let projection
  const services = {
    agents: { list: () => [] }, tools: { register() {}, guard() {} }, systemPrompt: { section() {}, context() {} }, llm: {},
    sessions: { get: id => sessions.get(id), flush: async () => true }, sessionPersistence: {},
    sessionProjections: { register(definition) {
      projection = definition
      return { stateOf: s => states.get(s.id) }
    } },
  }
  for (const [key, service] of Object.entries(services)) {
    ctx.provide(key)
    ctx.set(key, service)
  }
  await apply(ctx, Config['~standard'].validate({ reportsEnabled: false }).value)
  const storage = ctx.get('timeline')
  const now = Date.now()
  function fresh(id, createdAt = now) {
    const header = { id, createdAt, isSeeded: false }
    const events = []
    states.set(id, projection.init(header, 0))
    const result = Session.fromData({
      header, isEmpty: true, inheritedEventCount: 0, snapshotEvents: () => [], readEvents: async () => events.slice(),
      append(rows) {
        events.push(...rows)
        states.set(id, rows.reduce(projection.apply, states.get(id)))
      },
    }, { mode: 'create' })
    sessions.set(id, result)
    return result
  }
  let current = fresh('native-0')
  const add = (kind, data) => storage.append(current, `plugin:timeline/${kind}`, { version: 1, sessionId: current.id, ...data })
  const task = { id: 'parent', parent: null, title: 'Parent', description: 'desc', status: 'active', done: [1, 3],
    timeShare: 2, remaining: 50, mode: 'parallel', note: 'note', details: 'full details', createdAt: now, updatedAt: now }
  const tree = { id: 'tree-1', title: 'Plan', description: '', createdAt: now, tasks: [task, { ...task, id: 'child', parent: task.id }] }
  await add('tree', { callId: 'start', tree })
  await add('priority', { treeId: tree.id, taskId: task.id, priority: 'P0', createdAt: now + 1 })
  await add('tree', { callId: 'other', tree: { ...tree, id: 'tree-2', tasks: [] } })
  await add('select', { callId: 'select', treeId: tree.id })
  await add('report', { report: { id: 'report-1', level: 0, start: now - 1000, end: now, policy: 'demo', children: [],
    source: 'model', toolCount: 3, covered: 2, contextSeq: 20, summary: { progress: ['saved'], uncertainties: [], userActions: [] } } })
  const note = { id: 'note-0000000000000001', target: { kind: 'task', tree: tree.id, task: 'child' }, text: 'Discussion', createdAt: now, reply: null }
  await add('annotation', { annotation: note })
  await add('reply', { id: note.id, text: 'Answer', createdAt: now + 2 })
  await add('annotation', { annotation: { ...note, id: 'note-0000000000000002', target: { kind: 'report', report: 'report-1' } } })
  await add('failure', { id: 'report-2', message: 'Report failed' })
  for (let hop = 1; hop <= 10; hop++) {
    if (hop === 6) {
      const control = { ...note, id: 'note-0000000000000003', control: { action: 'pause', delivery: 'sending', outcome: null } }
      await add('annotation', { annotation: control })
      await add('delivery', { id: control.id, delivery: 'accepted' })
      const saved = storage.stateOf(current).view.trees[0]
      await add('tree', { callId: 'pause', tree: { ...saved, tasks: saved.tasks.map(t => ({ ...t, status: 'paused', updatedAt: now + 3 })) } })
      await add('reply', { id: control.id, text: 'Paused', createdAt: now + 4 })
    }
    const next = fresh(`native-${hop}`)
    const baseline = structuredClone(storage.stateOf(current).view)
    const events = await current.readEvents()
    events.push({ type: 'plugin:timeline/request', data: { sessionId: current.id, version: 1, request: 'private' }, ignorable: true })
    const opts = { timeline: storage, session: current, targetId: next.id, events,
      sessionController: { resolveAgent: async () => ({ agent: { ...agent, session: next } }) } }
    assert.equal(await transferTimeline(opts), true)
    assert.deepEqual(storage.stateOf(next).view, baseline)
    const records = await next.readEvents()
    assert.ok(records.every(e => e.ignorable && e.data.sessionId === next.id && e.type !== 'plugin:timeline/request'))
    assert.deepEqual(records.reduce(projection.apply, projection.init(next.header, 0)).view, baseline)
    await assert.rejects(transferTimeline(opts), /not empty/)
    current = next
  }
  const previous = storage.stateOf(current).view
  await add('report', { report: { ...previous.reports[0], id: 'newest', end: now + 1 } })
  const resumed = fresh('long-idle', now + 8 * 86400000)
  const opts = { timeline: storage, session: current, targetId: resumed.id, events: await current.readEvents(),
    sessionController: { resolveAgent: async () => ({ agent: { ...agent, session: resumed } }) } }
  assert.equal(await transferTimeline(opts), true)
  const after = storage.stateOf(resumed).view
  assert.deepEqual(after.trees, previous.trees)
  assert.deepEqual(after.reports.map(r => r.id), ['newest'])
  assert.deepEqual(after.annotations, previous.annotations.filter(a => a.target.kind !== 'report'))
}

if (process.argv.includes('--host')) await hostTest()
console.log('timeline-selftest: ok' + (process.argv.includes('--host') ? ' (native DSH, 10 hops)' : ' (offline)'))
