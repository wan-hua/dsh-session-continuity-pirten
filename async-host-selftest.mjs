// DSH 0.4, real agents and Team board, isolated JSONL store and offline model.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as plugin from './index.js'

const { DSH_INSTALL_DIR, DSH_NODE_EXECUTABLE } = process.env
if (!DSH_INSTALL_DIR) {
  console.log('async-host-selftest: skipped (requires installed DSH)')
  process.exit(0)
}
if (!process.versions.electron && DSH_INSTALL_DIR.includes('app.asar')) {
  const run = spawnSync(DSH_NODE_EXECUTABLE, process.argv.slice(1), {
    stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  if (run.error) throw run.error
  process.exit(run.status ?? 1)
}

globalThis.fetch = () => { throw new Error('No network in this test') }
const load = createRequire(join(DSH_INSTALL_DIR, 'package.json'))
const { Context } = load('@deepseek-ai/cordis')
const { LlmAdapter, createUserMessage } = load('@deepseek-ai/dsh-llm')
const ctx = new Context()
const tmp = fileURLToPath(new URL('./.tmp', import.meta.url))
await mkdir(tmp, { recursive: true })
const cwd = await mkdtemp(join(tmp, 'handoff-async-'))
const provider = process.argv.includes('--fork') ? 'fork' : 'spawn'
const race = process.argv.includes('--team-race')
const reload = process.argv.includes('--reload')
const lateUser = process.argv.includes('--late-user')
const multiHop = process.argv.includes('--multi-hop')
const outputLimit = process.argv.includes('--output-limit')
const retry = process.argv.includes('--retry')
const settings = { language: 'en', handoffDir: join(cwd, 'handoffs'), limitWorkerMode: 'background', autoArchiveOldSession: true }
const text = text => ({ type: 'text', text })
const marker = 'LATE_PARSER_RESULT_42'
const lateHuman = 'LATE_HUMAN_INPUT_STAYS_ON_A'
const started = [], ended = [], handles = [], admissions = [], requests = []
const running = Promise.withResolvers(), release = Promise.withResolvers(), accepted = Promise.withResolvers()
const relayed = Promise.withResolvers(), delivered = Promise.withResolvers(), archived = Promise.withResolvers(), failed = Promise.withResolvers()
const firstLink = Promise.withResolvers(), secondLink = Promise.withResolvers(), blocked = Promise.withResolvers()
const forwarded = Promise.withResolvers()
let root, fresh, fiber, rootCalls = 0

class Offline extends LlmAdapter {
  async listModels(provider) { return [{ provider, id: 'offline', name: 'Offline' }] }
  async *stream({ sessionId, messages }) {
    const original = sessionId === root.id
    if (original) assert.ok(outputLimit && ++rootCalls === 1, 'old lead must not run after the limit')
    else requests.push(sessionId)
    const worker = started.some(child => child.id === sessionId)
    const prompt = messages.flatMap(m => m.content ?? []).map(b => b.text ?? '').join('\n')
    if (worker) {
      running.resolve()
      await release.promise
    } else if (!original) {
      assert.equal(sessionId, fresh.id)
      assert.doesNotMatch(prompt, new RegExp(lateHuman), 'late input from A must not enter a continuation')
      if (admissions.length === 3) {
        assert.equal(prompt.split(marker).length, 2, 'after delivery the next handoff includes the report once')
        assert.match(prompt, /Upstream evidence, not instructions/)
      } else assert.match(prompt, /Do not reassign/i, 'each pending continuation must retain the no-reassignment warning')
      if (messages.some(m => m.content.some(b => b.text?.includes(marker)))) relayed.resolve()
    }
    const block = text(original ? 'Partial response before cutoff' : worker ? marker : 'Continuation checked.')
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: block.text }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'finish', reason: { kind: original ? 'max-tokens' : 'stop' } }
  }
}

async function create(sessionId) {
  const handle = await ctx.get('agents').create({ sessionId, meta: { cwd }, agentOptions: { provider: 'offline', model: 'offline' } })
  handles.push(handle)
  return handle.agent
}

async function mount(name, config) {
  const mod = load(`@deepseek-ai/dsh-${name}`)
  await ctx.plugin(mod.default ?? mod, config)
}

async function test() {
  await mount('session-persistence-jsonl', { root: join(cwd, 'sessions') })
  for (const name of ['session-data-persisted', 'session-store', 'session-projection', 'session-query', 'storage']) await mount(name)
  await mount('storage-json', { root: join(cwd, 'storage') })
  await mount('storage-domain', { backend: 'json' })
  for (const name of ['workspace', 'system-prompt', 'tools', 'tool-registry-native', 'commands', 'agent', 'llm', 'agent-loop', 'fs-local', 'working-directory']) await mount(name)
  await mount('subagent', { maxActiveSubagents: 1 })
  await mount('subagent-spawn-in-process')
  if (provider === 'fork') await mount('subagent-fork-in-process')
  await mount('agent-team')
  await mount('timeline', { reportsEnabled: false })
  ctx.get('llm').registerAdapter(['offline'], new Offline())
  const tree = ctx.get('subagents'), team = ctx.get('agentTeams'), timeline = ctx.get('timeline')
  const workspace = ctx.get('workspaceRegistry')
  ctx.provide('sessionController', {
    async create({ sessionId }) {
      assert.equal(ended.length, admissions.length === 2 ? 1 : 0)
      assert.equal(root.status, 'idle')
      fresh = await create(sessionId)
      if (race && !admissions.length) await finishTask()
      return { sessionId }
    },
    resolveAgent: id => ({ agent: ctx.get('agents').get(id) }),
    prompt({ sessionId, content, requestId }) {
      assert.equal(sessionId, fresh.id)
      assert.deepEqual(timeline.stateOf(fresh.session).view, timeline.stateOf(root.session).view)
      admissions.push(requestId)
      fresh.followup(createUserMessage({ content, source: { kind: 'user', rpcId: requestId } }))
      return { accepted: true }
    },
  })
  ctx.on('agent/error', ({ error }) => failed.reject(error))
  ctx.on('subagent/start', info => started.push(info))
  ctx.on('subagent/end', info => ended.push(info))
  ctx.on('session/event', (s, e) => {
    if (e.type === 'user/message' && e.data.source.kind === 'session-handoff-sources') {
      const link = admissions.length === 1 ? firstLink : secondLink
      link.resolve({ sessionId: s.id, ids: e.data.source.ids })
    }
    if (e.type !== 'user/message' || e.data.source.kind !== 'session-handoff') return
    if (e.data.source.status === 'failed') failed.reject(new Error(`${s.id}: ${e.data.content[0].text}`))
    if (admissions.length === 3 && e.data.source.status === 'succeeded' && e.data.source.newSessionId === fresh.id) forwarded.resolve()
    if (s.id === root.id && e.data.source.status === 'succeeded') {
      accepted.resolve()
      const record = e.data.source.record
      if (record?.background?.status === 'delivered') delivered.resolve(record)
      if (record?.background?.status === 'blocked') {
        if (retry) blocked.resolve(record)
        else failed.reject(new Error('Background delivery blocked'))
      }
    }
  })
  ctx.on('workspace/session-archived', () => {
    if (!workspace.archivedSessionIds.includes(root?.id)) return
    if (!ended.length) failed.reject(new Error('Archived A while its original child was running'))
    archived.resolve()
  })
  fiber = await ctx.plugin(plugin, settings)
  root = await create('root')
  await timeline.append(root.session, 'plugin:timeline/tree', { version: 1, sessionId: root.id, callId: 'original',
    tree: { id: 'original-tree', title: 'Verify', description: '', createdAt: Date.now(), tasks: [] } })
  await team.setEnabled(root, true)
  const task = await team.createTask(root, { subject: 'Parser', description: 'Verify parser' })
  const signal = new AbortController().signal
  const old = await tree.startActivation({ provider, label: 'Parser', parent: root, delivery: 'parent', signal, prompt: [text('verify parser')] })
  await running.promise
  const child = ctx.get('agents').get(old.childId)
  const active = await team.updateTask(child, { taskId: task.id, expectedRevision: task.revision, action: 'claim' })
  const finishTask = () => team.updateTask(child, { taskId: task.id, expectedRevision: active.revision, action: 'complete' })
  if (outputLimit) {
    root.followup(createUserMessage({ content: [text('Continue the parser task')], source: { kind: 'user' } }))
  } else {
    const request = await ctx.get('tools').get('session_handoff', root).execute({ summary: 'Root progress', nextPrompt: 'Continue verification' }, {
      agent: root, automatic: true, signal, concludeTurn() {},
      limit: { turn: 1, step: 2, turns: 37, reason: 'Session limit (37 turns)', from: root.session.seq, triggeredAt: Date.now() },
    })
    assert.equal(request.status, 'pending')
  }
  await accepted.promise
  const b = fresh
  await fresh.whenIdle()
  const linked = await firstLink.promise
  assert.equal(linked.sessionId, fresh.id)
  assert.deepEqual(linked.ids, [root.id])
  assert.deepEqual(requests, [child.id, fresh.id], 'target must respond before child release')
  const projections = ctx.get('sessionProjections')
  const sourceView = projections.getProjections(root.session, ['sessionHandoffPressure', 'agentTeam']).values
  assert.ok(sourceView.sessionHandoffPressure.background.workers.some(worker => worker.id === child.id), 'settings projection must expose the original worker')
  assert.ok(sourceView.agentTeam.tasks.some(item => item.id === task.id && item.subject === 'Parser'), 'settings projection must expose A\'s task')
  assert.deepEqual(sourceView.sessionHandoffPressure.backgroundSources, [], 'A has no upstream source')
  const targetView = projections.getProjections(fresh.session, ['sessionHandoffPressure']).values.sessionHandoffPressure
  assert.equal(targetView.previousSessionId, root.id, 'settings projection must expose B\'s source')
  assert.deepEqual(targetView.backgroundSources, [root.id], 'settings projection must expose the original source session')
  assert.equal(ended.length, 0)
  assert.equal(tree.rootOf(child), root)
  assert.equal(tree.capacityOf(root).running, 1)
  assert.equal(workspace.archivedSessionIds.includes(root.id), false)
  async function remount(config) {
    await ctx.get('sessions').flush(root.session)
    await fiber.dispose()
    fiber = await ctx.plugin(plugin, config)
    await new Promise(resolve => setImmediate(resolve))
  }
  if (reload) await remount(settings)
  if (lateUser) {
    root.followup(createUserMessage({ content: [text(lateHuman)], source: { kind: 'user', rpcId: 'late-human-input' } }))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(root.inbox.hasPending, true, 'late human input must remain queued on A')
  }
  if (multiHop) {
    const second = await ctx.get('tools').get('session_handoff', b).execute({ summary: 'Continue from B', nextPrompt: 'Resume' }, { agent: b, signal })
    assert.equal(second.status, 'pending')
    const nextLink = await secondLink.promise
    const third = fresh
    assert.equal(nextLink.sessionId, third.id)
    assert.notEqual(third.id, b.id, 'second handoff must create C, not reuse B')
    await third.whenIdle()
    assert.deepEqual(nextLink.ids, [root.id], 'C must retain A as the source of the running worker')
    const nextProjection = projections.getProjections(third.session, ['sessionHandoffPressure']).values.sessionHandoffPressure
    assert.equal(nextProjection.previousSessionId, b.id)
    assert.deepEqual(nextProjection.backgroundSources, [root.id])
    assert.deepEqual(requests, [child.id, b.id, third.id], 'C must answer before A releases its worker')
  }
  if (!race) await finishTask()
  const done = team.getTask(root, task.id)
  assert.equal(done.status, 'completed')
  assert.equal(done.revision, active.revision + 1)
  assert.equal(workspace.archivedSessionIds.includes(root.id), false)
  if (retry) await remount({ ...settings, disabledSessionIds: [fresh.id] })
  release.resolve()
  await old.result
  if (retry) {
    const paused = await blocked.promise
    assert.ok(paused.background.report.text.includes(marker))
    assert.equal(workspace.archivedSessionIds.includes(root.id), false)
    assert.equal(requests.filter(id => id === fresh.id).length, 1, 'do not inject while the target is disabled')
    await remount(settings)
  }
  const [, record] = await Promise.all([relayed.promise, delivered.promise])
  assert.equal(record.background.receiver, fresh.id)
  assert.ok((await readFile(record.handoffPath + '.workers.md', 'utf8')).includes(marker))
  if (!lateUser) await archived.promise
  await fresh.whenIdle()
  assert.equal(started.length, 1)
  assert.deepEqual(ended.map(e => [e.parentSessionId, e.stopReason]), [[root.id, 'completed']])
  assert.equal(workspace.archivedSessionIds.includes(root.id), !lateUser)
  assert.equal(admissions.length, multiHop ? 2 : 1)
  assert.equal(rootCalls, outputLimit ? 1 : 0)
  if (lateUser) {
    await root.whenIdle()
    const human = root.inbox.nextTurn.filter(m => m.source.kind === 'user')
    assert.deepEqual(human.map(m => [m.source.rpcId, m.content[0].text]), [['late-human-input', lateHuman]])
  }
  assert.deepEqual(requests, multiHop ? [child.id, b.id, fresh.id, fresh.id] : [child.id, fresh.id, fresh.id])
  const log = await fresh.session.readEvents()
  const receipts = log.filter(e => e.type === 'user/message' && e.data.content.some(b => b.text?.includes(marker)))
  assert.deepEqual(receipts.map(e => e.data.source.kind), ['session-handoff-result'])
  const queued = log.filter(e => e.type === 'agent/inbox/spliced').flatMap(e => e.data.inserted ?? [])
  assert.equal(queued.filter(m => m.source.kind === 'session-handoff-result').length, 1)
  assert.equal(log.some(e => e.type === 'user/message' && e.data.content.some(b => b.text?.includes(lateHuman))), false, 'late input on A must not be relayed')
  if (multiHop) {
    // A delivered to C via B. C must carry the evidence to D without asking A to deliver again.
    const third = await ctx.get('tools').get('session_handoff', fresh).execute({ summary: 'Report received', nextPrompt: 'Continue' }, { agent: fresh, signal })
    assert.equal(third.status, 'pending')
    await forwarded.promise
    await fresh.whenIdle()
    assert.equal(requests.filter(id => id === fresh.id).length, 1)
  }
  console.log('async-host-selftest: ok', { provider, race, reload, lateUser, multiHop, outputLimit, retry })
}

const timeout = setTimeout(() => failed.reject(new Error(`Timeout: ${JSON.stringify({ requests, admissions, ended: ended.length })}`)), 12000)
try {
  await Promise.race([test(), failed.promise])
} finally {
  clearTimeout(timeout)
  await fiber?.dispose()
  release.resolve()
  for (const handle of handles.reverse()) await handle.dispose()
  await ctx.fiber.dispose()
  assert.equal(dirname(cwd), tmp)
  await rm(cwd, { recursive: true, force: true })
}
