// Real DSH drivers, tool registry, local children and persisted events; only the model is offline.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as plugin from './index.js'

const home = process.env.DSH_INSTALL_DIR
if (!home) {
  console.log('session-fill-host-selftest: skipped (requires installed DSH)')
  process.exit(0)
}
if (!process.versions.electron && home.includes('app.asar')) {
  const run = spawnSync(process.env.DSH_NODE_EXECUTABLE, process.argv.slice(1), {
    stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  if (run.error) throw run.error
  process.exit(run.status ?? 1)
}

globalThis.fetch = () => { throw new Error('No network in this test') }
const load = createRequire(join(home, 'package.json'))
const { Context } = load('@deepseek-ai/cordis')
const { LlmAdapter, createUserMessage } = load('@deepseek-ai/dsh-llm')
const ctx = new Context()
const tmp = fileURLToPath(new URL('./.tmp', import.meta.url))
await mkdir(tmp, { recursive: true })
const cwd = await mkdtemp(join(tmp, 'session-fill-host-'))
const config = { autoHandoff: false, sessionFillEnabled: true, sessionFillThreshold: 3 }
const handles = [], errors = [], notices = []
const calls = new Map()
let toolRuns = 0
const text = text => ({ type: 'text', text })
const user = value => createUserMessage({ source: { kind: 'user' }, content: [text(value)] })

class Offline extends LlmAdapter {
  async listModels(provider) { return [{ provider, id: 'offline', name: 'Offline' }] }
  async *stream({ sessionId, messages, tools }) {
    const steps = calls.get(sessionId) ?? []
    calls.set(sessionId, steps)
    assert.ok(steps.length < 10, 'unexpected fill loop')
    let block = text(`answer:${sessionId}`)
    if (tools.some(t => t.name === 'session_fill_step')) {
      const prompt = messages.findLast(m => m.source?.kind === 'session-fill')
      const step = Number(prompt.content[0].text.match(/"step":\s*(\d+)/)[1])
      steps.push(step)
      block = { type: 'tool-call', id: `fill-${sessionId}-${step}`, name: 'session_fill_step', arguments: JSON.stringify({ step }) }
    } else if (sessionId === 'tool-middle' && !steps.length) {
      steps.push('tool')
      block = { type: 'tool-call', id: 'noop', name: 'host_noop', arguments: '{}' }
    } else {
      steps.push('answer')
      if (sessionId === 'no-finish') block = text('Which color would you prefer?')
    }
    yield { type: 'block-start', index: 0, blockType: block.type }
    yield block.type === 'text' ? { type: 'text-delta', index: 0, text: block.text }
      : { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
    yield { type: 'block-end', index: 0, block }
    if (sessionId === 'no-finish' && block.type === 'text') return
    yield { type: 'finish', reason: { kind: block.type === 'text' ? 'stop' : 'tool-calls' } }
    if (sessionId === 'usage-after-finish' && block.type === 'text') {
      yield { type: 'usage', usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 } }
    }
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
  for (const name of ['workspace', 'system-prompt', 'tools', 'tool-registry-native', 'commands', 'agent', 'llm', 'agent-loop',
    'fs-local', 'working-directory', 'subagent', 'subagent-spawn-in-process', 'subagent-fork-in-process']) await mount(name)
  ctx.get('llm').registerAdapter(['offline'], new Offline())
  ctx.get('tools').register({
    name: 'host_noop', host: 'independent', description: 'No-op middle-step probe tool.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: { type: 'string' }, render: (_, t) => [text(t)] },
    async execute() { toolRuns++; return 'noop done' },
  })
  ctx.on('agent/error', ({ error }) => errors.push(error))
  ctx.on('session/event', (session, { type, data }) => {
    if (type === 'tool/result' && (data.error || data.message.isError)) errors.push(data)
    if (session.id === 'root' && type === 'user/message' && data.source.kind === 'subagent-settled') {
      notices.push(data.content.map(b => b.text).join(''))
    }
    // Enable too late for turn-stopping so the next fill must wake an idle driver.
    if (session.id.startsWith('idle') && type === 'turn/end' && data.turn === 1) config.sessionFillEnabled = true
  })
  await ctx.plugin({ inject: plugin.inject, apply: c => plugin.apply(c, config) })
  const root = await create('root')
  root.followup(user('hello'))
  await root.whenIdle()
  assert.deepEqual(calls.get(root.id), ['answer', 1, 2])
  root.followup(user('continue'))
  await root.whenIdle()
  assert.deepEqual(calls.get(root.id), ['answer', 1, 2, 'answer'])

  for (const id of ['no-finish', 'usage-after-finish', 'tool-middle']) {
    const shaped = await create(id)
    shaped.followup(user('go'))
    await shaped.whenIdle()
    assert.deepEqual(calls.get(id), id === 'tool-middle' ? ['tool', 'answer', 2] : ['answer', 1, 2], id)
    // The first fill must be queued by the reply itself, not the turn-stopping fallback.
    const events = shaped.session.snapshotEvents()
    const queued = events.findIndex(e => e.type === 'agent/inbox/spliced' && e.data.inserted?.some(m => m.source.kind === 'session-fill'))
    const answerEnd = events.findIndex(e => e.type === 'step/end' && e.data.step === (id === 'tool-middle' ? 2 : 1))
    assert.ok(queued >= 0 && queued < answerEnd, id)
  }
  assert.equal(toolRuns, 1)

  for (const late of [false, true]) {
    config.sessionFillEnabled = false
    const idle = await create(late ? 'idle-late' : 'idle')
    const followup = () => queueMicrotask(() => idle.followup(user('new input')))
    let interrupted = false
    idle.ctx.on('agent/inbox/claimed', ({ message }) => {
      if (message.source.kind !== 'session-fill' || interrupted) return
      interrupted = true
      if (late) config.sessionFillEnabled = false
      else followup()
    })
    // Input can arrive after pre-step has filtered the fill but before idle.
    if (late) idle.ctx.on('session/event', (session, { type, data }) => {
      if (session === idle.session && type === 'turn/end' && data.turn === 2) followup()
    })
    idle.followup(user('first'))
    await idle.whenIdle()
    assert.equal(interrupted, true)
    assert.equal(idle.inbox.hasPending, false, 'a filtered idle fill must not strand the new turn: ' + idle.id)
    assert.deepEqual(calls.get(idle.id), late ? ['answer', 'answer'] : ['answer', 'answer', 2])
  }

  // A fork inherits a parent already over the threshold, but starts its own counter at zero.
  for (const [provider, enabled] of [['spawn', true], ['fork', true], ['spawn', false]]) {
    config.sessionFillEnabled = enabled
    config.sessionFillSubagents = !enabled // A stale override cannot change the shared switch.
    const child = await ctx.get('subagents').startActivation({ provider, parent: root, label: provider, delivery: 'parent',
      signal: new AbortController().signal, prompt: [text('report')] })
    assert.equal((await child.result).stopReason, 'completed')
    await root.whenIdle()
    assert.deepEqual(calls.get(child.childId), enabled ? ['answer', 1, 2] : ['answer'], provider)
    assert.equal(notices.length, 1)
    const notice = notices.pop()
    assert.equal(notice.split(`answer:${child.childId}`).length, 2, notice)
    assert.doesNotMatch(notice, /It left no closing message/)
  }
  assert.deepEqual(errors, [])
  console.log('session fill host selftest: ok')
}

const timeout = setTimeout(() => { console.error('Timeout', calls, errors); process.exit(1) }, 15000)
try {
  await test()
} finally {
  for (const h of handles.reverse()) await h.dispose()
  await ctx.fiber.dispose()
  clearTimeout(timeout)
  assert.equal(dirname(cwd), tmp)
  await rm(cwd, { recursive: true, force: true })
}
