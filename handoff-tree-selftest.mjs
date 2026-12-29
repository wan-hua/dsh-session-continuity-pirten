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
const fallback = process.argv.includes('--fallback')
const parentOnly = process.argv.includes('--parent-online')
const fork = process.argv.includes('--fork')
const lateUser = process.argv.includes('--late-user')
const lastChild = process.argv.includes('--two-hops') ? 2 : 1
const threshold = parentOnly ? 3 : 2
globalThis.fetch = () => { throw new Error('No network in this test') }

class Offline extends LlmAdapter {
  async listModels(provider) { return [{ provider, id: 'offline', name: 'Offline' }] }
  async *stream(request) {
    const id = request.sessionId
    const n = (calls.get(id) ?? 0) + 1
    calls.set(id, n)
    const messages = request.messages.flatMap(m => m.content.map(b => b.text)).join('\n')
    let block
    if (parentOnly && id === 'root') {
      admissions.push(messages)
      block = text('ack')
    } else if (id === started[lastChild]?.id) {
      assert.match(messages, /verify parser/)
      assert.equal(messages.split('[Subagent handoff]').length, 2, 'do not nest old handoff prompts')
      assert.match(messages, fallback ? /Automatic handoff/ : /old child progress/)
      assert.doesNotMatch(messages, /<session-pressure>/)
      block = text('final parser result ' + 'x'.repeat(800) + ' end of evidence')
    } else if (n < threshold) {
      if (id !== 'root' && !parentOnly) await waiting.promise
      block = { type: 'tool-call', name: 'advance', id: `advance-${id}-${n}`, arguments: '{}' }
    } else {
      assert.equal(n, threshold)
      assert.match(messages, /<session-pressure>/)
      block = fallback ? text('at limit') : { type: 'tool-call', name: 'session_handoff', id: `handoff-${id}`,
        arguments: JSON.stringify({ summary: id === 'root' ? 'root progress' : 'old child progress', nextPrompt: 'verify remaining changes' }) }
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
    async create() {
      assert.equal(ended.length, lastChild + 1, 'all activations must settle before creation')
      assert.equal(root.status, 'idle')
      fresh = await create('fresh')
      return { sessionId: fresh.id }
    },
    resolveAgent: () => ({ agent: fresh }),
    prompt({ content }) {
      assert.deepEqual(timeline.stateOf(fresh.session).view, timeline.stateOf(root.session).view)
      admissions.push(content[0].text)
      root.session.append('workspace/changes', { turn: 1 })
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
  await ctx.plugin(plugin, { language: 'en', handoffDir, stepsThreshold: threshold, subagentMaxItems: 0, subagentChars: 250 })
  root = await create('root')
  const now = Date.now()
  await timeline.append(root.session, 'plugin:timeline/tree', { version: 1, sessionId: root.id, callId: 'original',
    tree: { id: 'original-tree', title: 'Verify', description: '', createdAt: now, tasks: [] } })
  const service = ctx.get('subagents')
  assert.equal(service.capacityOf(root).limit, 1)
  const old = await service.startActivation({ provider: fork ? 'fork' : 'spawn', label: 'Parser', parent: root, delivery: 'parent',
    signal: new AbortController().signal, prompt: [text('verify parser')] })
  if (!parentOnly) {
    root.followup(createUserMessage({ content: [text('continue project')], source: { kind: 'user' } }))
    await pending.promise
    assert.equal(admissions.length, 0)
    if (lateUser) root.followup(createUserMessage({ content: [text('late user input')], source: { kind: 'user' } }))
    waiting.resolve()
    await (lateUser ? succeeded.promise : archived.promise)
    if (lateUser) {
      await root.whenIdle()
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
  } else {
    await old.result
    do { await root.whenIdle() } while (await service.waitForTreeWork(root))
    assert.match(admissions[0], /handed off to subagent/)
    assert.match(admissions.at(-1), /final parser result/)
  }
  assert.equal(started.length, lastChild + 1)
  assert.equal(started[1].provider, 'spawn')
  assert.notEqual(started[1].id, old.childId)
  assert.equal(started[1].parentSessionId, 'root')
  assert.equal(ended[lastChild].stopReason, 'completed')
  assert.equal(service.capacityOf(root).running, 0)
  console.log('handoff-tree-selftest: ok', { fallback, parentOnly, fork, lateUser, lastChild })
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
