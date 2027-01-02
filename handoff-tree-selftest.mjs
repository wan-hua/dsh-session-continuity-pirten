// Isolated DSH 0.4 integration: real agent drivers, subagents, Timeline and archive.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as plugin from './index.js'

// Desktop packages live inside app.asar. Plain Node cannot load them directly.
if (!process.env.DSH_INSTALL_DIR) {
  console.log('handoff-tree-selftest: skipped (requires installed DSH)')
  process.exit(0)
}
if (!process.versions.electron && process.env.DSH_INSTALL_DIR.includes('app.asar')) {
  const run = spawnSync(process.env.DSH_NODE_EXECUTABLE, process.argv.slice(1), {
    stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  if (run.error) throw run.error
  process.exit(run.status ?? 1)
}

const tmp = fileURLToPath(new URL('./.tmp', import.meta.url))
await mkdir(tmp, { recursive: true })
const cwd = await mkdtemp(join(tmp, 'handoff-tree-'))
const handoffDir = join(cwd, 'handoffs')
const load = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'))
const { Context } = load('@deepseek-ai/cordis')
const { LlmAdapter, createUserMessage } = load('@deepseek-ai/dsh-llm')
const ctx = new Context()
const text = text => ({ type: 'text', text })
const calls = new Map()
const started = [], ended = [], admissions = []
const pending = Promise.withResolvers(), archived = Promise.withResolvers(), succeeded = Promise.withResolvers()
const handles = []
const waiting = Promise.withResolvers()
const fork = process.argv.includes('--fork')
const lateUser = process.argv.includes('--late-user')
const reload = process.argv.includes('--reload')
const longChild = process.argv.includes('--two-hops')
globalThis.fetch = () => { throw new Error('No network in this test') }

class Offline extends LlmAdapter {
  async listModels(provider) { return [{ provider, id: 'offline', name: 'Offline' }] }
  async *stream(request) {
    const id = request.sessionId
    const n = (calls.get(id) ?? 0) + 1
    calls.set(id, n)
    const messages = request.messages.flatMap(m => m.content.map(b => b.text)).join('\n')
    assert.doesNotMatch(messages, /<session-pressure\b/)
    let block
    if (id === 'root') {
      block = text('The host owns the verified limit handoff.')
    } else if (started.some(child => child.id === id)) {
      await waiting.promise
      block = longChild && n < 4 ? { type: 'tool-call', name: 'advance', id: `advance-${id}-${n}`, arguments: '{}' }
        : text('final parser result ' + 'x'.repeat(800) + ' end of evidence')
    } else {
      assert.match(messages, /verify parser|final parser result/)
      block = text('Continuation checked the parser result.')
    }
    yield { type: 'block-start', index: 0, blockType: block.type }
    yield block.type === 'text' ? { type: 'text-delta', index: 0, text: block.text }
      : { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'finish', reason: { kind: block.type === 'text' ? 'stop' : 'tool-calls' } }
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
  if (fork) await mount('subagent-fork-in-process')
  await mount('timeline', { reportsEnabled: false })
  ctx.get('llm').registerAdapter(['offline'], new Offline())
  ctx.get('tools').register({ name: 'advance', description: 'No-op', parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: () => [] }, async execute() { return 'ok' } })
  const timeline = ctx.get('timeline')
  let root, fresh
  ctx.provide('sessionController', {
    async create({ sessionId }) {
      assert.equal(ended.length, 1, 'the server-limit handoff waits for the original child to settle')
      assert.equal(root.status, 'idle')
      fresh = await create(sessionId)
      return { sessionId: fresh.id }
    },
    resolveAgent: () => ({ agent: fresh }),
    prompt({ content, requestId }) {
      assert.deepEqual(timeline.stateOf(fresh.session).view, timeline.stateOf(root.session).view)
      admissions.push(content[0].text)
      root.session.append('workspace/changes', { turn: 1 })
      fresh.followup(createUserMessage({ content, source: { kind: 'user', rpcId: requestId } }))
      return { accepted: true }
    },
  })
  ctx.on('agent/error', ({ error }) => archived.reject(error))
  ctx.on('subagent/start', info => started.push(info))
  ctx.on('subagent/end', info => ended.push(info))
  ctx.on('session/event', (s, e) => {
    if (s.id !== 'root' || e.type !== 'user/message' || e.data.source.kind !== 'session-handoff') return
    if (e.data.source.status === 'failed') archived.reject(new Error(e.data.content[0].text))
    if (e.data.source.status === 'pending') pending.resolve()
    if (e.data.source.status === 'succeeded') succeeded.resolve()
  })
  ctx.on('workspace/session-archived', () => archived.resolve())
  const settings = { language: 'en', handoffDir, subagentMaxItems: 0, subagentChars: 250 }
  if (longChild) settings.stepsThreshold = 1 // A saved legacy threshold must not restart the child.
  const fiber = ctx.plugin(plugin, settings)
  await fiber
  root = await create('root')
  const now = Date.now()
  await timeline.append(root.session, 'plugin:timeline/tree', { version: 1, sessionId: root.id, callId: 'original',
    tree: { id: 'original-tree', title: 'Verify', description: '', createdAt: now, tasks: [] } })
  const service = ctx.get('subagents')
  assert.equal(service.capacityOf(root).limit, 1)
  const old = await service.startActivation({ provider: fork ? 'fork' : 'spawn', label: 'Parser', parent: root, delivery: 'parent',
    signal: new AbortController().signal, prompt: [text('verify parser')] })
  const handoff = ctx.get('tools').get('session_handoff', root)
  const triggeredAt = Date.now()
  const handoffRequest = await handoff.execute({ summary: 'root progress', nextPrompt: 'verify remaining changes' }, {
    agent: root, automatic: true, signal: new AbortController().signal,
    limit: { turn: 1, step: 2, turns: 37, reason: 'Session limit (37 turns)', from: root.session.seq, triggeredAt },
    concludeTurn() {},
  })
  assert.equal(handoffRequest.status, 'pending')
  await Promise.race([pending.promise, archived.promise])
  const view = ctx.get('sessionProjections').getProjections(root.session, ['sessionHandoffPressure']).values.sessionHandoffPressure
  assert.equal(view.handoffStage, 'waiting-workers')
  assert.equal(view.workerWait.workers.length, 1)
  assert.equal(view.workerWait.workers[0].status, 'running')
  if (reload) {
    const from = root.session.seq
    await ctx.get('sessions').flush(root.session)
    await fiber.dispose()
    const restored = Promise.withResolvers()
    const off = ctx.on('session/event', (s, e) => {
      if (s.id === 'root' && e.seq >= from && e.data.source?.record?.stage === 'waiting-workers') restored.resolve()
    })
    await ctx.plugin(plugin, settings)
    await Promise.race([restored.promise, archived.promise])
    off()
    const after = ctx.get('sessionProjections').getProjections(root.session, ['sessionHandoffPressure']).values.sessionHandoffPressure
    assert.deepEqual(after.workerWait.workers, view.workerWait.workers)
    assert.equal(after.workerWait.since, view.workerWait.since)
  }
  assert.equal(admissions.length, 0)
  if (lateUser) root.followup(createUserMessage({ content: [text('late user input')], source: { kind: 'user' } }))
  waiting.resolve()
  await old.result
  await (lateUser ? succeeded.promise : archived.promise)
  if (lateUser) {
    await root.whenIdle()
    // The success notice is published before the durability barrier returns.
    await ctx.get('sessions').flush(root.session)
    assert.equal(root.inbox.nextTurn[0].content[0].text, 'late user input')
    assert.doesNotMatch(admissions[0], /late user input/)
  }
  assert.deepEqual(ctx.get('workspaceRegistry').archivedSessionIds, lateUser ? [] : ['root'])
  assert.equal(admissions.length, 1)
  assert.match(admissions[0], /Start with timeline_pull\b/)
  assert.match(admissions[0], /Use timeline_read only\b/)
  assert.match(admissions[0], /Do not rebuild\b/)
  assert.ok(admissions[0].indexOf('timeline_pull') < admissions[0].indexOf('timeline_read'), 'Timeline recovery starts with the selected tree\'s pending work')
  assert.match(admissions[0], /Omit .*optional .*empty strings/)
  assert.match(admissions[0], /omit sandbox_permissions.*justification/i)
  assert.match(admissions[0], /validation .*correct .*retry.*Never retry unchanged/i)
  assert.match(admissions[0], /final parser result/)
  assert.doesNotMatch(admissions[0], /Source changed|end of evidence|request interruption/)
  const files = (await readdir(handoffDir)).filter(n => n.endsWith('-root.md'))
  assert.equal(files.length, 1)
  assert.match(await readFile(join(handoffDir, files[0]), 'utf8'), /end of evidence/)
  assert.equal(started.length, 1, 'high local subagent steps do not start a replacement child')
  assert.equal(started[0].provider, fork ? 'fork' : 'spawn')
  assert.equal(started[0].parentSessionId, 'root')
  assert.equal(ended[0].stopReason, 'completed')
  assert.equal(calls.get(old.childId), longChild ? 4 : 1, 'the child may do multiple local steps without auto-handoff')
  assert.equal(service.capacityOf(root).running, 0)
  console.log('handoff-tree-selftest: ok', { fork, lateUser, longChild, reload })
}

const timeout = setTimeout(() => { console.error('Timeout', { calls, started, ended }); process.exit(1) }, 12000)
try {
  await test()
} finally {
  waiting.resolve()
  for (const handle of handles.reverse()) await handle.dispose()
  await ctx.fiber.dispose()
  clearTimeout(timeout)
  assert.equal(dirname(cwd), tmp)
  await rm(cwd, { recursive: true, force: true })
}
