import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { apply, Config } from './index.js'
import { isNaturalStop } from './session-fill.js'
import { runHandoffLifecycleSelftest } from './handoff-lifecycle-selftest.mjs'

// The shipped patch has one flat config of simple scalars; no YAML dependency.
const patch = await readFile(new URL('./cordis.patch.yml', import.meta.url), 'utf8')
const defaults = Object.fromEntries(Array.from(patch.matchAll(/^ {8}(\w+): (.+)$/gm), ([, key, raw]) => [
  key, /^(?:true|false|\d+(?:\.\d+)?)$/.test(raw) ? JSON.parse(raw) : raw.replace(/^'(.*)'$/, '$1'),
]))
assert.equal(defaults.turnsThreshold, 30)
assert.equal(defaults.stepsThreshold, 900)
assert.equal(defaults.contextThreshold, 0.85)
assert.equal(defaults.contextTokensThreshold, 160000)
assert.equal(defaults.outputTokensEnabled, true)
assert.equal(defaults.outputTokensThreshold, 60000)
assert.equal(defaults.contentRedactionEnabled, false)
assert.equal(defaults.sessionFillEnabled, false)
assert.equal(defaults.sessionFillThreshold, 20)
assert.ok(!Object.hasOwn(defaults, 'sessionFillSubagents'))
assert.equal(defaults.autoArchiveOldSession, true)
if (Config === undefined) {
  assert.throws(() => import.meta.resolve('@deepseek-ai/schemastery'), { code: 'ERR_MODULE_NOT_FOUND' })
  console.warn('selftest: skipped native Config defaults, volatile fields and validation (@deepseek-ai/schemastery not installed)')
} else {
  const fields = Config({})
  assert.ok(!Object.hasOwn(Config.dict, 'sessionFillSubagents'))
  assert.equal(Config({ sessionFillEnabled: true, sessionFillSubagents: false }).sessionFillEnabled.get(), true)
  assert.equal(Config({ sessionFillSubagents: true }).sessionFillEnabled.get(), false)
  assert.equal(Config.dict.disabledSessionIds.meta.hidden, true)
  assert.deepEqual(fields.disabledSessionIds.get(), [])
  assert.deepEqual(Config({ disabledSessionIds: ['session-a', 'session-a'] }).disabledSessionIds.get(), ['session-a', 'session-a'])
  assert.equal(fields.outputTokensEnabled.get(), true)
  assert.equal(fields.outputTokensThreshold.get(), 60000)
  for (const outputTokensThreshold of [0, -1, 1.5, '60000']) {
    assert.throws(() => Config({ outputTokensThreshold }), { name: 'ValidationError' })
  }
  const thresholds = ['turnsThreshold', 'stepsThreshold', 'contextThreshold', 'contextTokensThreshold']
  for (const key of thresholds) assert.equal(fields[key].get(), undefined, `${key} stays unset until runtime normalization`)
  const configured = Config({ ...defaults })
  assert.deepEqual(Object.fromEntries(Object.entries(configured).filter(([key]) => key in defaults).map(([key, field]) => [key, field.get()])), defaults)
  assert.equal(Config({ turnsUrgent: 22 }).turnsThreshold.get(), undefined, 'legacy urgent does not populate the new explicit field')
  assert.equal(Config({ turnsThreshold: 30, turnsUrgent: 22 }).turnsThreshold.get(), 30, 'explicit new threshold wins even when equal to the built-in default')
  for (const [key, value] of Object.entries({
    turnsEnabled: 'no', stepsEnabled: 'no', contextEnabled: 'no', outputTokensEnabled: 'no',
    sessionFillEnabled: 'no', sessionFillThreshold: 0,
    contentRedactionEnabled: 'no',
    turnsThreshold: 0, stepsThreshold: 1.5, contextThreshold: 1.1, contextTokensThreshold: 0, contextUrgent: 1.1, coldCacheBoost: 5, handoffDir: ' ', language: 'bad',
    handoffPrompt: 'x'.repeat(4001), autoHandoff: 'no', autoArchiveOldSession: 'no', transcriptMaxChars: 9999,
    subagents: 'other', subagentMaxItems: 51,
  })) assert.throws(() => Config({ [key]: value }), { name: 'ValidationError' }, key)
  for (const sessionFillThreshold of [-1, 1.5, 101]) {
    assert.throws(() => Config({ sessionFillThreshold }), { name: 'ValidationError' })
  }
  for (const sessionFillThreshold of [1, 100]) {
    assert.equal(Config({ sessionFillThreshold }).sessionFillThreshold.get(), sessionFillThreshold)
  }
  assert.throws(() => Config({ sessionFillThreshold: '20' }), { name: 'ValidationError' }, 'numeric string threshold')
}

const temp = await mkdtemp(join(tmpdir(), 'session-handoff-test-'))
const cleanup = []

let projection
let tool
let command
const eventHandlers = new Map()
const volatileUpdates = []
const toolGuards = []
const selectedModels = new Map()
let modelAtPrompt
let pressureContext
let concluded = false
let createdRequest
let promptedRequest
let sourceTitle = '培训、干部模块开发'
const renamedRequests = []
const sessionTitles = new Map()
// Two independent facts, exactly like the Host: an Agent can stay attached to
// this process after its stored log directory was deleted.
const liveSessions = new Set()
const persistedSessions = new Set()
let createdCount = 0
let queryAvailable = true
let persistenceAvailable = true
// Preset ids the fixture profile no longer has; requesting one fails like a
// real session.create does after a DSH upgrade or a preset rename.
const stalePresets = new Set()
// Workspaces the fixture registry reports; a handoff into a subdirectory of one
// exercises the refused-attach path.
const workspaces = []
// Workspace membership per workspace id. A Session whose stored log exists but
// which no workspace lists is the refused-attach leftover that must never be
// reused, so the registry has to answer with real sessionIds.
const workspaceMembers = new Map()

const state = {
  turn: 22,
  step: 677,
  contextWindow: 128000,
  lastInputTokens: 31200,
  totalTokens: 55_500_000,
  inputTokens: 56_000_000,
  outputTokens: 1000,
  handoffPending: [],
  handoffSucceeded: false,
}

const session = {
  id: 'old-session-1',
  header: { version: 1, createdAt: Date.now(), cwd: temp, isSeeded: false, agentPreset: 'desktop' },
  snapshotEvents() {
    return [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Please ship the handoff plugin.' }] } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Installing the bundle now.' }] } } },
      { type: 'tool/call', data: { name: 'bash', arguments: '{"command":"node selftest.mjs"}' } },
      { type: 'tool/result', data: { message: { content: [{ type: 'text', text: 'selftest: ok' }] } } },
    ]
  },
}

// Subagent fixtures: one still running, one finished, one that stopped
// unfinished, and a grandchild that needs an index entry but no detail card.
const subagentLogs = {
  'child-running': [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Refactor the parser module.\nYour parent agent id is "session-parent". Before you finish, send your result to that agent with send_message({ agent_id: "session-parent", message: "<self-contained result>" }). The parent shares your workspace but does not automatically receive your transcript.' }] } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Parser split is done; one edge case still fails.' }] } } },
    { type: 'user/message', data: { source: { kind: 'agent-message', senderSessionId: session.id }, content: [{ type: 'text', text: 'Keep the legacy format.' }] } },
    { type: 'user/message', data: { source: { kind: 'agent-message', senderSessionId: session.id }, content: [{ type: 'text', text: 'Check both parsers.' }] } },
    { type: 'turn/end', data: { reason: { kind: 'interrupted' } } },
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'user/message', data: { source: { kind: 'agent-message', senderSessionId: session.id }, content: [{ type: 'text', text: 'Include empty input.' }] } },
    { type: 'tool/call', data: { name: 'read' } },
    { type: 'tool/call', data: { name: 'bash' } },
    { type: 'turn/end', data: { reason: { kind: 'interrupted' } } },
  ],
  'child-done': [
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Write the CHANGELOG entry.' }] } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'CHANGELOG updated and verified.' }] } } },
    { type: 'turn/end', data: { reason: { kind: 'completed' } } },
  ],
  'child-failed': [
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Inherited parent task' }] } },
    { type: 'tool/call', data: { name: 'parent-only-tool' } },
    { type: 'user/message', data: { source: { kind: 'agent-message', senderSessionId: 'sibling' }, content: [{ type: 'text', text: 'Sibling message' }] } },
    { type: 'user/message', data: {
      source: { kind: 'agent-message', form: 'relay', senderSessionId: session.id },
      content: [
        { type: 'text', text: 'Agent lead sent a message: ' },
        { type: 'text', text: 'Run the benchmark suite.' },
        { type: 'text', text: 'Your final answer is delivered automatically if your parent is still online.' },
      ],
    } },
    { type: 'turn/end', data: { reason: { kind: 'error' } } },
  ],
  grandchild: [
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'nested work that belongs to its parent' }] } },
  ],
}
const interrupted = []
let subagentAvailable = true
let subagentReadFails = false
const subagents = {
  async listDescendants(rootSessionId) {
    if (rootSessionId !== session.id) return []
    return [
      { id: 'child-running', createdAt: 1, mode: 'continuable', label: 'builder', kind: 'child', hasChildren: true, parentId: 'old-session-1', depth: 1, activity: 'running' },
      { id: 'child-done', createdAt: 2, mode: 'continuable', label: 'scribe', kind: 'child', hasChildren: false, parentId: 'old-session-1', depth: 1, activity: 'inactive' },
      { id: 'child-failed', createdAt: 3, mode: 'continuable', kind: 'child', hasChildren: false, parentId: 'old-session-1', depth: 1, activity: 'inactive' },
      { id: 'grandchild', createdAt: 4, mode: 'continuable', label: 'nested', kind: 'child', hasChildren: false, parentId: 'child-running', depth: 2, activity: 'running' },
    ]
  },
  interrupt(id, authority) {
    interrupted.push({ id, authority })
  },
}

const ctx = {
  on(event, handler) {
    const handlers = eventHandlers.get(event) ?? []
    handlers.push(handler)
    eventHandlers.set(event, handlers)
    if (event === 'loader/volatile-update') volatileUpdates.push(handler)
    return () => {
      const index = handlers.indexOf(handler)
      if (index !== -1) handlers.splice(index, 1)
      const update = volatileUpdates.indexOf(handler)
      if (update !== -1) volatileUpdates.splice(update, 1)
    }
  },
  effect(setup) {
    const disposer = setup()
    cleanup.push(disposer)
    return disposer
  },
  logger: { warn() {} },
  sessionProjections: {
    register(definition) {
      projection = definition
      return Promise.resolve({
        stateOf(_session) {
          return state
        },
        readerFor(_session) {
          return () => state
        },
        async dispose() {},
      })
    },
    stateOf() {
      throw new Error('registry-level stateOf is deprecated in DSH 0.3')
    },
  },
  systemPrompt: {
    context(context) {
      pressureContext = context
      return () => {}
    },
  },
  tools: {
    guard(handler) { toolGuards.push(handler); return () => {} },
    register(definition) {
      tool = definition
      return () => {}
    },
  },
  workspaceRegistry: {
    list: () => workspaces.map((workspace) => ({ ...workspace, sessionIds: [...(workspaceMembers.get(workspace.id) ?? [])] })),
  },
  agents: { currentInitiator: () => undefined },
  // Host services the durability probe reaches through ctx.get: optional, so
  // the fallback chain stays testable by switching them off.
  sessionQuery: {
    async listSessions() {
      const ids = [...new Set([...persistedSessions, ...liveSessions])]
      return ids.map((id) => ({
        header: { id, createdAt: 0, cwd: temp },
        live: liveSessions.has(id),
        persisted: persistedSessions.has(id),
      }))
    },
    async readSession(sessionId) {
      if (subagentReadFails && sessionId === 'child-failed') throw new Error('corrupt subagent log')
      return { session: { id: sessionId }, inheritedEventCount: sessionId === 'child-failed' ? 2 : 0, events: subagentLogs[sessionId] ?? [] }
    },
    async readTitleSnapshots(ids) {
      return ids.map((sessionId) => sessionTitles.has(sessionId)
        ? { sessionId, status: 'fulfilled', value: { session: { id: sessionId }, title: { title: sessionTitles.get(sessionId) } } }
        : { sessionId, status: 'fulfilled', value: { session: { id: sessionId } } })
    },
  },
  sessionPersistence: {
    async stat(sessionId) {
      return persistedSessions.has(sessionId) ? { header: { id: sessionId }, revision: 'r1' } : undefined
    },
  },
  sessionTitle: {
    get(target) {
      if (target.id === 'old-session-1' && sourceTitle !== undefined) return { title: sourceTitle }
      return undefined
    },
  },
  get(name) {
    if (name === 'sessionQuery' && queryAvailable) return ctx.sessionQuery
    if (name === 'sessionPersistence' && persistenceAvailable) return ctx.sessionPersistence
    if (name === 'subagents' && subagentAvailable) return subagents
    // Every other registered service resolves like a real Host would; services
    // switched off above stay absent, which is what the lookup contract means.
    if (name === 'sessionQuery' || name === 'sessionPersistence') return undefined
    return ctx[name]
  },
  sessionController: {
    // The real contract reports domain failures as { error }, never as a throw.
    async resolveAgent(sessionId) {
      if (!liveSessions.has(sessionId)) return { error: { code: 'session/not-found', message: `session "${sessionId}" not found` } }
      return {
        agent: {
          id: sessionId,
          model: {
            select(selection) {
              selectedModels.set(sessionId, { ...selection })
            },
          },
        },
      }
    },
    async create(request) {
      createdRequest = request
      if (request.agentPreset !== undefined && stalePresets.has(request.agentPreset)) {
        throw new Error(`session/create-failed: agent preset "${request.agentPreset}" is not in this profile`)
      }
      const sessionId = `new-session-${++createdCount}`
      liveSessions.add(sessionId)
      persistedSessions.add(sessionId)
      // Real DSH lists a freshly created Session in the workspace it belongs to.
      if (typeof request.workspaceId === 'string') {
        const members = workspaceMembers.get(request.workspaceId) ?? []
        members.push(sessionId)
        workspaceMembers.set(request.workspaceId, members)
      }
      return { sessionId, agentPreset: request.agentPreset }
    },
    async prompt(request, signal) {
      assert.equal(signal.aborted, false)
      modelAtPrompt = selectedModels.get(request.sessionId)
      promptedRequest = request
      return { accepted: true }
    },
    async rename(request) {
      renamedRequests.push(request)
      sessionTitles.set(request.sessionId, request.title)
      return { title: request.title, seq: 1 }
    },
  },
  commands: {
    register(definition) {
      assert.equal(command, undefined, 'unregister the previous command before replacing it')
      command = definition
      return () => { command = undefined }
    },
  },
  llm: {
    listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
    async isModelInCatalog(provider, model) {
      return (await this.listModels(provider)).some(entry => entry.id === model)
    },
    async resolveCallConfig(choice) {
      if (choice.reasoningEffort === 'unsupported') throw new Error('unsupported effort')
      return { reasoningEffort: 'medium', ...choice }
    },
    async listModels(provider) {
      return provider === 'deepseek'
        ? [{ provider: 'deepseek', id: 'deepseek-chat', name: 'DeepSeek Chat' }]
        : []
    },
  },
}

// Model the Loader's stable field handles, including on Hosts without the schema peer.
const settings = { ...defaults, disabledSessionIds: [] }
await apply(ctx, Object.fromEntries(Object.keys(settings).map(key => [key, { get: () => settings[key] }])))
function updateSettings(changes) {
  Object.assign(settings, changes)
  const paths = Object.keys(changes).map(key => [key])
  for (const handler of [...volatileUpdates]) handler(paths)
}
assert.ok(projection, 'projection registered')
assert.ok(tool, 'tool registered')
assert.ok(command, 'handoff command registered')
assert.equal(command.name, 'handoff')
assert.ok(pressureContext, 'pressure context registered')
assert.equal(tool.name, 'session_handoff')
assert.deepEqual(tool.parameters.required, ['summary', 'nextPrompt'])
assert.ok(tool.output.schema.properties.transcriptPath, 'output schema declares transcriptPath')
assert.deepEqual(tool.output.schema.required, ['status', 'message'], 'pending output has no target paths')
assert.ok(tool.output.schema.properties.subagents, 'output schema declares subagents')
// Created/reused results keep their complete optional metadata; only a pending
// result is constrained to the minimal status/message pair above.
assert.deepEqual(tool.output.presentationMeta({}, { newSessionId: 'new-session-1', handoffPath: 'x', transcriptPath: 'y' }), {
  newSessionId: 'new-session-1',
  handoffPath: 'x',
  transcriptPath: 'y',
})
assert.deepEqual(tool.output.presentationMeta({}, { status: 'pending' }), { status: 'pending' })

// Fold a few durable events through the projection.
let folded = projection.init(session.header, 0)
folded = projection.apply(folded, { type: 'turn/start', data: { turn: 1 } })
folded = projection.apply(folded, { type: 'step/start', data: { turn: 1, step: 1 } })
folded = projection.apply(folded, { type: 'step/start', data: { turn: 1, step: 2 } })
folded = projection.apply(folded, { type: 'step/start', data: { turn: 1, step: 3 } })
folded = projection.apply(folded, { type: 'request/context', data: { contextWindow: 128000 } })
folded = projection.apply(folded, {
  type: 'assistant/message',
  data: { usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 800 } },
})
assert.equal(folded.turn, 1)
assert.equal(folded.step, 3)
assert.equal(folded.contextWindow, 128000)
assert.equal(folded.lastInputTokens, 1800)
assert.equal(folded.inputTokens, 1800)
assert.equal(folded.totalTokens, 2000)
assert.equal(folded.outputTokens, 200)
assert.equal(projection.stateVersion, 13)
{
  const message = (s, usage) => projection.apply(s, { type: 'assistant/message', data: { usage } })
  for (const usage of [undefined, { totalTokens: 90000 }, { outputTokens: -1 }, { outputTokens: Infinity }]) {
    assert.equal(message(folded, usage).outputTokens, 200, 'only reported, valid output counts contribute')
  }
  const next = projection.apply(folded, { type: 'turn/start', data: { turn: 2 } })
  const below = message(next, { outputTokens: 59799 })
  assert.equal(below.outputTokens, 59999)
  assert.equal(projection.wire.view(below).level, 'normal')
  updateSettings({ contextEnabled: false })
  const at = message(below, { outputTokens: 1 })
  const view = projection.wire.view(at)
  assert.equal(view.outputTokens, 60000)
  assert.equal(view.outputTokensThreshold, 60000)
  assert.deepEqual(view.metrics.at(-1), { id: 'outputTokens', enabled: true, value: 60000, threshold: 60000 })
  assert.equal(view.level, 'required')
  assert.match(view.reason, /output/i)
  updateSettings({ outputTokensEnabled: false })
  const disabled = projection.wire.view(message(at, { outputTokens: 1 }))
  assert.equal(disabled.outputTokens, 60001)
  assert.equal(disabled.level, 'normal')
  updateSettings({ outputTokensEnabled: true, outputTokensThreshold: 60001 })
  assert.equal(projection.wire.view(at).level, 'normal')
  updateSettings(defaults)
}
const naturalStop = {
  interrupted: false,
  stream: [{ chunk: { type: 'finish', reason: { kind: 'stop' } } }],
  message: { content: [{ type: 'text', text: 'Done.' }] },
}
assert.equal(isNaturalStop(naturalStop), true, 'plain text stop is fill-eligible')
assert.equal(isNaturalStop({ ...naturalStop, stream: [{ chunk: { type: 'finish', reason: { kind: 'max-tokens' } } }] }), false, 'max-tokens is not natural')
assert.equal(isNaturalStop({ ...naturalStop, message: { content: [{ type: 'tool-call', name: 'bash' }] } }), false, 'tool conclusion is not natural')
assert.equal(projection.apply(folded, { type: 'assistant/message', data: naturalStop }).fillReady, true)
{
  const text = { type: 'text', text: '你希望用哪种颜色？' }
  const usage = { chunk: { type: 'usage' } }
  const reply = (stream, content = [text]) => projection.apply(folded, {
    type: 'assistant/message', data: { stream, message: { content } },
  })
  assert.equal(reply([]).fillReady, true, 'an unanswered question needs no explicit finish')
  assert.equal(reply([...naturalStop.stream, usage]).fillReady, true)
  assert.equal(reply([], [text, { type: 'tool-call', name: 'read' }]).fillReady, false)
  assert.equal(reply([], [{ type: 'text', text: '  ' }]).fillReady, false)
  assert.equal(reply([], [{ type: 'reasoning', text: 'thinking' }]).fillReady, false)
  for (const kind of ['max-tokens', 'aborted', 'error']) {
    const state = reply([{ chunk: { type: 'finish', reason: { kind } } }, usage])
    assert.equal(state.fillReady, false, kind)
    assert.equal(state.fillBlocked, true, kind)
  }
}
assert.equal(projection.apply(folded, {
  type: 'assistant/message',
  data: { ...naturalStop, interrupted: true },
}).fillReady, false)
const truncatedTurn = projection.apply(folded, { type: 'turn/start', data: { turn: 2 } })
const maxTokens = projection.apply(truncatedTurn, {
  type: 'assistant/message',
  data: { ...naturalStop, stream: [{ chunk: { type: 'finish', reason: { kind: 'max-tokens' } } }] },
})
assert.equal(maxTokens.fillReady, false)
assert.equal(maxTokens.fillBlocked, true, 'max-tokens blocks filling for the whole turn')
const recoveredText = projection.apply(
  projection.apply(maxTokens, { type: 'step/start', seq: 10, data: { turn: 2, step: 2 } }),
  { type: 'assistant/message', data: naturalStop },
)
assert.equal(recoveredText.fillReady, false, 'later text cannot clear a same-turn truncation block')
assert.equal(recoveredText.fillBlocked, true)
const nextTurnText = projection.apply(
  projection.apply(recoveredText, { type: 'turn/start', data: { turn: 3 } }),
  { type: 'assistant/message', data: naturalStop },
)
assert.equal(nextTurnText.fillBlocked, false, 'a new turn clears the truncation block')
assert.equal(nextTurnText.fillReady, true, 'a new turn can fill after a natural stop')
const toolErrorTurn = projection.apply(folded, { type: 'turn/start', data: { turn: 2 } })
const toolError = projection.apply(toolErrorTurn, {
  type: 'tool/result',
  data: { error: { name: 'tool-failed' }, message: { toolCallId: 'tool-error' } },
})
assert.equal(toolError.fillBlocked, true, 'a tool error blocks filling for the turn')
assert.equal(projection.apply(toolError, { type: 'assistant/message', data: naturalStop }).fillReady, false, 'a later natural stop cannot fill after a tool error')
const inheritedBoundary = [0, 1, 2].reduce((current, seq) => projection.apply(current, {
  type: 'step/start', seq, data: { turn: 1, step: seq + 1 },
}), projection.init({ ...session.header, origin: 'subagent' }, 2))
assert.equal(inheritedBoundary.step, 3, 'inherited steps still count toward pressure')
assert.equal(inheritedBoundary.fillStep, 1, 'the first step at the inherited-event boundary is owned')
assert.equal(projection.wire.view(inheritedBoundary).fillStep, 1)
assert.equal(projection.wire.view(inheritedBoundary).fillScope, 'subagent')
const forkOutput = [59999, 1].reduce((current, outputTokens, seq) => projection.apply(current, {
  type: 'assistant/message', seq, data: { usage: { outputTokens } },
}), projection.init({ ...session.header, origin: 'subagent' }, 1))
assert.equal(forkOutput.outputTokens, 1, 'a fork counts only its own output, starting at the inherited-event boundary')
assert.equal(projection.wire.view(forkOutput).level, 'normal')
assert.ok(!Object.hasOwn(folded, 'cacheReadTokens'))
assert.ok(!Object.hasOwn(folded, 'reportedPromptTokens'))
assert.ok(Math.abs(folded.lastCacheHit - 800 / 1800) < 0.0001, `expected lastCacheHit 800/1800, got ${folded.lastCacheHit}`)
{
  const initial = projection.wire.view(folded)
  assert.equal(initial.fillEnabled, false)
  assert.equal(initial.fillThreshold, 20)
  assert.ok(!Object.hasOwn(initial, 'fillSubagents'))
  assert.equal(initial.fillScope, 'main')
  assert.equal(initial.fillStep, 3)
  assert.ok(!Object.hasOwn(initial, 'cacheStats'))
  updateSettings({ sessionFillEnabled: true, sessionFillThreshold: '4' })
  const stringThreshold = projection.wire.view(folded)
  assert.equal(stringThreshold.fillEnabled, false, 'numeric strings do not enable filling')
  assert.equal(stringThreshold.fillThreshold, 20, 'invalid string threshold falls back to the default')
  updateSettings(defaults)
  updateSettings({ sessionFillEnabled: true, sessionFillThreshold: 4, stepsEnabled: false })
  const nextTurn = projection.apply(folded, { type: 'turn/start', data: { turn: 2 } })
  const nextStep = projection.apply(nextTurn, { type: 'step/start', data: { turn: 2, step: 1 } })
  const current = projection.wire.view(nextStep)
  assert.equal(current.fillEnabled, true)
  assert.equal(projection.wire.view(inheritedBoundary).fillEnabled, true)
  assert.equal(current.step, 4, 'step count spans turns even with pressure steps disabled')
  assert.equal(current.fillStep, 4)
  assert.equal(current.fillThreshold, 4)
  assert.equal(current.effectiveRatio, initial.effectiveRatio)
  updateSettings(defaults)
}

// A successful tool result flips the handoff flag; a failed one does not.
folded = projection.apply(folded, { type: 'tool/call', data: { name: 'session_handoff', callId: 'call-1' } })
assert.deepEqual(folded.handoffPending, ['call-1'])
  folded = projection.apply(folded, { type: 'tool/result', data: { error: { name: 'x' }, message: { toolCallId: 'call-1' } } })
  assert.equal(folded.handoffSucceeded, false)
  assert.equal(folded.handoffFailed, true)
  assert.equal(projection.wire.view(folded).handoffParked, false)
folded = projection.apply(folded, { type: 'tool/call', data: { name: 'session_handoff', callId: 'call-2' } })
folded = projection.apply(folded, { type: 'tool/result', data: { message: { toolCallId: 'call-2' }, meta: { newSessionId: 'new-session-1' } } })
  assert.equal(folded.handoffSucceeded, true)
  assert.equal(folded.handoffFailed, false)
  assert.equal(projection.wire.view(folded).handoffParked, true)
  assert.equal(folded.newSessionId, 'new-session-1')
  folded = projection.apply(folded, { type: 'user/message', data: {
    id: 'handoff-pending', role: 'user', source: { kind: 'session-handoff', status: 'pending' },
    content: [{ type: 'text', text: 'pending handoff' }],
  } })
  assert.deepEqual(folded.handoffPending, ['handoff-pending'])
  assert.equal(folded.handoffSucceeded, false)
  folded = projection.apply(folded, { type: 'user/message', data: {
    id: 'handoff-pending', role: 'user', source: { kind: 'session-handoff', status: 'failed' },
    content: [{ type: 'text', text: 'handoff failed' }],
  } })
  assert.equal(folded.handoffFailed, true)
  assert.equal(projection.wire.view(folded).handoffParked, false)
{
  const parent = projection.apply(folded, { type: 'tool/call', data: { name: 'session_handoff', callId: 'open' } })
  assert.equal(projection.apply(parent, { type: 'session/end-seed', data: {} }), parent, 'ordinary restore is not a fork')
  const fork = projection.apply(parent, { type: 'session/end-seed', data: { inherited: true } })
  assert.deepEqual(fork, { ...parent, handoffPending: [], handoffFailed: false, handoffSucceeded: false, newSessionId: null })
  assert.equal(projection.wire.view(fork).newSessionId, null)
  assert.equal(projection.apply(fork, { type: 'tool/result', data: { callId: 'open' } }), fork)
}

// DSH compares context text across steps and may read it twice before committing.
const readPressure = () => pressureContext.text({ session })
const pressure = readPressure()
assert.equal(pressure, '', 'metrics below the single handoff threshold must not prompt')
assert.equal(readPressure(), pressure)
{
  const saved = { ...state }
  state.turn = 1
  for (const step of [1, 249, 250, 499, 500, 501, 899, 900, 901]) {
    Object.assign(state, { step, lastInputTokens: 10000 + step, totalTokens: step * 20000 })
    const view = projection.wire.view(state)
    assert.equal(view.step, step)
    assert.equal(view.lastInputTokens, 10000 + step)
    if (step < 900) assert.equal(readPressure(), '', `below threshold at step ${step}`)
    else assert.match(readPressure(), /level: required/, `at threshold at step ${step}`)
  }
  const urgent = readPressure()
  assert.equal(readPressure(), urgent, 'repeated reads at the same step are stable')
  state.step++
  assert.match(readPressure(), /reason: step 902 reached 900/, 'the reason tracks the current step')
  Object.assign(state, saved)
  assert.equal(readPressure(), pressure)
  for (const header of [{ origin: 'subagent' }, { parentSession: 'parent' }]) {
    assert.equal(pressureContext.text({ session: { header } }), '')
  }
  state.handoffPending = ['pending-call']
  assert.equal(readPressure(), '')
  state.handoffPending = []
  state.handoffSucceeded = true
  assert.equal(readPressure(), '')
  Object.assign(state, saved)
  state.step = 900
  updateSettings({ disabledSessionIds: [session.id] })
  assert.equal(readPressure(), '', 'a disabled Session must not receive automatic pressure prompts')
  const guard = toolGuards.at(-1)
  assert.equal(guard({ agent: { session }, name: 'bash' }), undefined, 'turning off handoff must not block ordinary tools')
  assert.match(guard({ agent: { session }, name: 'session_handoff' }), /disabled/)
  const manual = await command.handler({ agent: { session }, rawInput: '' })
  assert.equal(manual.kind, 'error')
  assert.match(manual.text, /disabled/)
  updateSettings({ disabledSessionIds: [] })
  assert.match(readPressure(), /level: required/, 're-enabling restores the current threshold')
  state.step = saved.step
}


// Adaptive thresholds: absolute token count and a cold-cache boost, not only a
// window-relative percentage. A small ratio in a huge window still warns once
// the prompt itself passes the soft token threshold.
const tokenView = projection.wire.view({
  ...folded,
  turn: 1,
  step: 3,
  contextWindow: 1000000,
  lastInputTokens: 120000,
  lastCacheHit: 1,
})
assert.equal(tokenView.level, 'normal')
assert.equal(tokenView.tokenCount, 120000)
const coldView = projection.wire.view({
  ...folded,
  turn: 1,
  step: 3,
  contextWindow: 128000,
  lastInputTokens: 60000,
  lastCacheHit: 0.1,
})
assert.ok(coldView.effectiveRatio > coldView.ratio, 'cold cache must boost the effective ratio')
assert.equal(coldView.level, 'normal')
const savedCache = { lastCacheHit: state.lastCacheHit, lastInputTokens: state.lastInputTokens }
state.lastCacheHit = 0.1
state.lastInputTokens = 60000
assert.equal(readPressure(), pressure, 'cache and token changes within a level must not refresh context')

// Each enabled metric independently crosses its one handoff threshold.
for (const [id, high, omitted] of [
  ['turns', { turn: 30 }, /\bturn(?:>=| )\d/],
  ['steps', { step: 900 }, /\bstep(?:>=| )\d/],
  ['outputTokens', { outputTokens: 60000 }, /output/i],
  ['context', { lastInputTokens: 120000 }, /\bcontext(?:>=| )\d|\b(?:cache|tokens)\b/],
]) {
  const key = `${id}Enabled`
  assert.equal(defaults[key], true, key)
  const sample = { ...state, ...high }
  const before = projection.wire.view(sample)
  assert.equal(before.level, 'required', id)
  updateSettings({ [key]: false })
  const view = projection.wire.view(sample)
  assert.equal(view.level, 'normal', id)
  assert.deepEqual(view.metrics, before.metrics.map(metric =>
    metric.id === id || (id === 'context' && metric.id === 'contextTokens')
      ? { ...metric, enabled: false, ...(id === 'context' && metric.id === 'context' ? { value: view.ratio } : {}) } : metric))
  if (id === 'context') {
    assert.equal(view.effectiveRatio, view.ratio)
    assert.equal(view.tokenCount, sample.lastInputTokens)
  }
  assert.equal(readPressure(), pressure)
  updateSettings({ [key]: true })
  assert.equal(projection.wire.view(sample).level, 'required', id)
}
if (savedCache.lastCacheHit === undefined) delete state.lastCacheHit
else state.lastCacheHit = savedCache.lastCacheHit
state.lastInputTokens = savedCache.lastInputTokens

// Model catalog and the /handoff command are exposed through ctx services.
await new Promise((resolve) => setTimeout(resolve, 0))
const catalogView = projection.wire.view(folded)
assert.ok(Array.isArray(catalogView.models))
assert.ok(catalogView.models.some((row) => row.id === 'deepseek/deepseek-chat'))

// Exercise the full handoff.
const result = await tool.execute(
  {
    goal: 'Ship the session handoff plugin.',
    summary: 'Host half is implemented; install and integration verification remain.\n## 待办\nExample heading in user text.',
    completed: ['Registered projection, policy section, context block, and tool.'],
    remaining: ['Install the bundle.', 'Run an end-to-end handoff in the desktop app.'],
    decisions: ['Host-only; no Client half in v1.'],
    files: ['index.js` with a backtick inside', 'cordis.patch.yml'],
    verification: ['node --check index.js'],
    nextPrompt: 'Install the bundle, then start a session and call session_handoff.\n\n```bash\n## 目标\nnode selftest.mjs\n```',
  },
  {
    agent: { session },
    signal: new AbortController().signal,
    concludeTurn() {
      concluded = true
    },
  },
)

assert.equal(result.status, 'created')
assert.equal(result.sourceChanged, false)
assert.equal(result.receiptSaved, true)
assert.match(result.message, /3 direct, 2 running across all depths.*3 to verify, 2 detailed resume prompts/)
assert.ok(result.timings.queuedAt >= result.timings.startedAt)
for (const field of ['documentMs', 'createMs', 'snapshotMs', 'admissionMs']) {
  assert.ok(Number.isFinite(result.timings[field]) && result.timings[field] >= 0, field)
}
assert.equal(result.newSessionId, 'new-session-1')
assert.ok(result.transcriptPath, 'transcript sidecar path returned')
assert.equal(concluded, true)
assert.equal(createdRequest.cwd, temp)
assert.equal(createdRequest.agentPreset, 'desktop')
assert.equal(promptedRequest.sessionId, 'new-session-1')
assert.equal(promptedRequest.mode, 'queue')
assert.ok(promptedRequest.requestId)
assert.deepEqual(renamedRequests[0], { sessionId: 'new-session-1', title: '培训、干部模块开发（续 1）' })
const continuationText = promptedRequest.content[0].text
assert.match(continuationText, /接手任务：培训、干部模块开发（续 1）/)
assert.match(continuationText, /直接推进/)
assert.doesNotMatch(continuationText, /请先阅读交接文档|先简短确认|完整转录/)
assert.match(continuationText, /可能裁剪/)
assert.match(continuationText, /Install the bundle\.[\s\S]*Run an end-to-end handoff/)
for (const detail of [
  'Ship the session handoff plugin.', 'Host half is implemented', 'Registered projection',
  'Host-only; no Client half in v1.', 'cordis.patch.yml', 'node --check index.js',
  'then start a session and call session_handoff.', result.handoffPath, result.transcriptPath,
]) assert.ok(continuationText.includes(detail), `missing from queued handoff: ${detail}`)

const markdown = await readFile(result.handoffPath, 'utf8')
assert.match(markdown, /# 会话交接文档/)
assert.match(markdown, /轮次 \/ 步数: 22 \/ 677/)
assert.match(markdown, /## 已完成/)
assert.match(markdown, /## 继续指令/)
assert.match(markdown, /^## 转录$/m)
assert.match(markdown, /````text/, 'fence grows past inner backticks')

// Match real line numbers, not lookalike headings inside the summary or code fence.
const lines = markdown.split(/\r?\n/)
for (const [section, lastLine] of [
  ['目标', 'Ship the session handoff plugin.'], ['当前状态', 'Example heading in user text.'],
  ['待办', 'Run an end-to-end handoff in the desktop app.'], ['继续指令', '````'],
]) {
  const end = lines.findIndex(line => line.endsWith(lastLine))
  const start = lines.lastIndexOf(`## ${section}`, end)
  assert.ok(start >= 0 && end > start, section)
  const location = `${section} L${start + 1}-L${end + 1}`
  assert.ok(continuationText.includes(location), `missing evidence range: ${location}`)
}

// Subagents: the running direct child and the failed one are handed over; the
// completed one is documented but not respawned; the grandchild is not detailed.
assert.deepEqual(result.subagents, { available: true, total: 3, running: 2, interrupted: 2, takeover: 2, omitted: 0 })
assert.match(markdown, /## 子智能体 \(3\/3\)/)
assert.match(markdown, /Refactor the parser module\./)
assert.doesNotMatch(markdown, /Your parent agent id/, 'old parent delivery boilerplate is stripped')
assert.match(markdown, /Write the CHANGELOG entry\./)
assert.match(markdown, /Parser split is done; one edge case still fails\./)
assert.match(markdown, /交接时仍在运行/)
assert.match(markdown, /Run the benchmark suite\./)
assert.doesNotMatch(markdown, /Inherited parent task|parent-only-tool|Sibling message|Agent lead sent|delivered automatically/)
for (const text of [markdown, continuationText]) {
  assert.match(text, /Refactor the parser module\.[\s\S]*Keep the legacy format\.[\s\S]*Check both parsers\.[\s\S]*Include empty input\.[\s\S]*Parser split is done/)
  assert.match(text, /grandchild.*child-running.*nested work that belongs to its parent/)
  assert.match(text, /已请求打断[；;]复查：运行中/)
}
assert.equal(interrupted.length, 2, 'both running descendants were interrupted')
assert.deepEqual(interrupted.map((entry) => entry.id).sort(), ['child-running', 'grandchild'])
assert.equal(interrupted[0].authority.kind, 'ancestor')

assert.match(continuationText, /## 子智能体接手/)
assert.match(continuationText, /Refactor the parser module\./)
assert.match(continuationText, /Parser split is done; one edge case still fails\./)
assert.match(continuationText, /Run the benchmark suite\./)
assert.doesNotMatch(continuationText, /Write the CHANGELOG entry\./, 'completed subagent is not handed over')

const transcript = await readFile(result.transcriptPath, 'utf8')
assert.match(transcript, /Please ship the handoff plugin/)
assert.match(transcript, /Installing the bundle now/)
assert.match(transcript, /selftest: ok/)

// The same old Session is idempotent while the recorded Session is durable.
const retry = () => tool.execute(
  { summary: 'again', nextPrompt: 'again' },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
const again = await retry()
assert.equal(again.status, 'reused')
assert.equal(again.newSessionId, 'new-session-1')
assert.equal(again.transcriptPath, result.transcriptPath)
assert.deepEqual(again.subagents, { available: false, total: 0, running: 0, interrupted: 0, takeover: 0, omitted: 0 })
await writeFile(result.handoffPath, markdown.replace(/^## 转录$/m, '## 完整转录'))
assert.equal((await retry()).transcriptPath, result.transcriptPath, 'legacy transcript heading remains readable')

// forceNew bypasses reuse even when the recorded Session is still durable.
sourceTitle = '你正在接手一个已经交接的会'
const forced = await tool.execute(
  { summary: 'forced', nextPrompt: 'forced', forceNew: true },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
assert.equal(forced.status, 'created')
assert.equal(forced.newSessionId, 'new-session-2')
assert.equal(renamedRequests.at(-1).title, 'forced（续 1）', 'generic takeover title yields to the handoff summary')

// The regression this version fixes: the stored log of the recorded Session is
// deleted while its Agent stays attached to the process. Reuse would strand the
// user in a conversation that cannot survive a restart, so a replacement is
// created without asking for forceNew.
persistedSessions.delete('new-session-2')
assert.ok(liveSessions.has('new-session-2'), 'the stale Session is still live in memory')
const recreated = await tool.execute(
  { summary: 'recreated', nextPrompt: 'recreated' },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
assert.equal(recreated.status, 'created')
assert.equal(recreated.newSessionId, 'new-session-3')
assert.match(recreated.message, /Replaced: new-session-2/)
assert.match(recreated.message, /stored log is gone/)

// A recorded Session that is neither live nor stored is replaced as well.
liveSessions.clear()
persistedSessions.delete('new-session-3')
const recovered = await tool.execute(
  { summary: 'recovered', nextPrompt: 'recovered' },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
assert.equal(recovered.status, 'created')
assert.equal(recovered.newSessionId, 'new-session-4')
assert.match(await readFile(recovered.handoffPath, 'utf8'), /recovered/)

// Fallback 1: without sessionQuery the live-Agent probe decides, and its
// { error } answer now counts as a dead Session.
queryAvailable = false
persistenceAvailable = false
liveSessions.delete('new-session-4')
persistedSessions.delete('new-session-4')
const errorProbe = await tool.execute(
  { summary: 'error probe', nextPrompt: 'error probe' },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
assert.equal(errorProbe.status, 'created')
assert.equal(errorProbe.newSessionId, 'new-session-5')
assert.match(errorProbe.message, /Replaced: new-session-4/)
assert.match(errorProbe.message, /resolveAgent reported/)

// Fallback 2: persistence.stat still catches a stored-log deletion even when
// the Agent answers as live.
liveSessions.add('new-session-5')
persistedSessions.delete('new-session-5')
persistenceAvailable = true
const statProbe = await tool.execute(
  { summary: 'stat probe', nextPrompt: 'stat probe' },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
assert.equal(statProbe.status, 'created')
assert.equal(statProbe.newSessionId, 'new-session-6')
assert.match(statProbe.message, /Replaced: new-session-5/)
assert.match(statProbe.message, /no stored log/)

// Last resort: with no durability service and a live Agent, reuse is allowed so
// the tool never punishes a Host that predates these services.
persistedSessions.add('new-session-6')
persistenceAvailable = false
const unverified = await tool.execute(
  { summary: 'unverified', nextPrompt: 'unverified' },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
assert.equal(unverified.status, 'reused')
assert.equal(unverified.newSessionId, 'new-session-6')

// A mode chosen in the handoff panel overrides inheritance and is recorded in
// both the creation request and the handoff document.
const chosenMode = await tool.execute(
  { summary: 'chosen mode', nextPrompt: 'chosen mode', forceNew: true, agentPreset: 'ptc' },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
assert.equal(chosenMode.status, 'created')
assert.equal(chosenMode.newSessionId, 'new-session-7')
assert.equal(createdRequest.agentPreset, 'ptc')
assert.match(await readFile(chosenMode.handoffPath, 'utf8'), /- Agent 预设: `ptc`/)

// A corrupt subagent log is warned about, never fatal: the handoff still lands.
queryAvailable = true
subagentReadFails = true
const unreadable = await tool.execute(
  { summary: 'unreadable subagent', nextPrompt: 'unreadable subagent', forceNew: true },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
assert.equal(unreadable.status, 'created')
assert.match(await readFile(unreadable.handoffPath, 'utf8'), /## 子智能体/)
assert.match(promptedRequest.content[0].text, /child-failed/)
assert.doesNotMatch(promptedRequest.content[0].text, /Run the benchmark suite\.|全部完成/)
subagentReadFails = false
queryAvailable = false

// A preset id this profile no longer has must not cost the user a new Session:
// creation is retried once with the profile default, and the result says so.
stalePresets.add('retired')
const stalePreset = await tool.execute(
  { summary: 'stale preset', nextPrompt: 'stale preset', forceNew: true, agentPreset: 'retired' },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
assert.equal(stalePreset.status, 'created')
assert.equal(createdRequest.agentPreset, undefined)
assert.match(stalePreset.message, /retired/)
assert.match(stalePreset.message, /default preset/)
stalePresets.clear()

// A Session started in a subdirectory of a workspace still gets a successor: DSH
// refuses to attach it to the parent workspace, but the new Session already
// exists in the right cwd, so the handoff must not be reported as a failure.
workspaces.push({
  id: 'ws-parent',
  path: join(temp, '..'),
  async attachSession(sessionId) {
    throw new Error(`cannot attach session '${sessionId}' to workspace 'ws-parent': its cwd resolves to '${temp}'`)
  },
})
const nestedCwd = await tool.execute(
  { summary: 'nested cwd', nextPrompt: 'nested cwd', forceNew: true },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
assert.equal(nestedCwd.status, 'created')
assert.match(nestedCwd.message, /could not join workspace ws-parent/)
// The attach was refused, so no workspace lists the new Session. Handing over
// again must not reuse that stranded Session: it is exactly the leftover that
// strands the user in a conversation the UI cannot open.
assert.equal(workspaceMembers.get('ws-parent')?.length ?? 0, 0)
const strandedRetry = await tool.execute(
  { summary: 'stranded retry', nextPrompt: 'stranded retry' },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
if (process.env.EXPECT_OLD) console.error('DIAG nested=', nestedCwd.newSessionId, 'status=', strandedRetry.status, 'new=', strandedRetry.newSessionId)
assert.equal(strandedRetry.status, 'created')
assert.notEqual(strandedRetry.newSessionId, nestedCwd.newSessionId)

// A Session the registry does list stays reusable, so the guard above does not
// turn every handoff into a fresh Session.
workspaces.pop()
workspaces.push({ id: 'ws-home', path: join(temp, '..') })
workspaceMembers.set('ws-home', [strandedRetry.newSessionId])
const listedRetry = await tool.execute(
  { summary: 'listed retry', nextPrompt: 'listed retry' },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
assert.equal(listedRetry.status, 'reused', 'a listed Session is reusable')
assert.equal(listedRetry.newSessionId, strandedRetry.newSessionId)
workspaces.pop()

// Compatibility: a DSH build that exposes only the hard requirements (tools +
// systemPrompt) must still activate. Missing optional services produce warnings,
// and the tool fails with a clear message instead of crashing the Host.
{
  let compatTool
  const warnings = []
  const bare = {
    effect(setup) {
      const disposer = setup()
      cleanup.push(disposer)
      return disposer
    },
    logger: { warn: (message) => warnings.push(String(message)) },
    // A Host that moved every optional service behind a throwing lookup.
    get() {
      throw new Error('unknown service')
    },
    agentPresets: {
      async remoteExportList() {
        return { presets: [{ id: 'ptc', name: 'PTC' }] }
      },
    },
    systemPrompt: {
      context() { return () => {} },
    },
    tools: {
      register(definition) {
        compatTool = definition
        return () => {}
      },
    },
  }
  await apply(bare, {})
  assert.equal(typeof compatTool?.execute, 'function')
  assert.ok(warnings.some((line) => /sessionProjections/.test(line)), `expected a projection warning, got ${JSON.stringify(warnings)}`)
  await assert.rejects(
    () => compatTool.execute(
      { summary: 'bare host', nextPrompt: 'bare host' },
      { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
    ),
    /sessionController/,
  )
}

// Compatibility: DSH 0.2.0/0.2.1 return a synchronous disposer from
// sessionProjections.register() and expose the state only through the
// registry-level stateOf(session, key) call.
{
  let legacyPressure
  let registryReads = 0
  const legacy = {
    effect(setup) {
      const disposer = setup()
      cleanup.push(disposer)
      return disposer
    },
    logger: { warn() {} },
    get() {
      throw new Error('unknown service')
    },
    sessionProjections: {
      register() {
        return () => {}
      },
      stateOf(sessionArg, key) {
        registryReads += 1
        assert.equal(sessionArg, session)
        assert.equal(key, 'sessionHandoffPressure')
        return state
      },
    },
    systemPrompt: {
      context(context) {
        legacyPressure = context
        return () => {}
      },
    },
    tools: {
      register() {
        return () => {}
      },
    },
  }
  await apply(legacy, { turnsUrgent: 22 })
  assert.ok(legacyPressure, 'legacy pressure context registered')
  const legacyText = legacyPressure.text({ agent: { session } })
  assert.match(legacyText, /level: required/)
  assert.ok(registryReads > 0, 'legacy registry stateOf was read')
  await apply(legacy, { turnsUrgent: 22, turnsThreshold: 30 })
  assert.equal(legacyPressure.text({ agent: { session } }), '', 'the current threshold takes precedence over migrated urgent config')
}

// A repeated handoff from the same task gets the next number, never a duplicate.
queryAvailable = true
persistenceAvailable = true
sourceTitle = '培训、干部模块开发（续 1）'
const numbered = await tool.execute(
  { summary: 'numbered', nextPrompt: 'numbered', forceNew: true },
  { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
)
assert.equal(numbered.status, 'created')
assert.equal(renamedRequests.at(-1).title, '培训、干部模块开发（续 2）')

// Selecting the next-Session model: validated against the catalog, recorded in
// the handoff document, and applied to the fresh Session before its prompt.
const route = { provider: 'deepseek', model: 'deepseek-chat' }
const targetModel = 'deepseek/deepseek-chat'
const liveModel = { ...route, reasoningEffort: 'high' }
const modelAgent = { session, model: { current: () => ({ ...liveModel }) } }
let defaultWrites = 0
ctx.sessionController.selectModel = async ({ sessionId, ...selected }) => {
  defaultWrites++
  await setImmediate()
  selectedModels.set(sessionId, selected)
  return { selected }
}
async function checkModel(agent, model, expected) {
  const result = await tool.execute(
    { summary: 'modeled', nextPrompt: 'modeled', model, forceNew: true },
    { agent, signal: new AbortController().signal, concludeTurn() {} },
  )
  assert.equal(result.status, 'created')
  assert.equal(result.model, targetModel)
  assert.equal(promptedRequest.sessionId, result.newSessionId)
  assert.deepEqual(modelAtPrompt, expected)
  return result
}
const withModel = await checkModel(modelAgent, targetModel, liveModel)
const modelDoc = await readFile(withModel.handoffPath, 'utf8')
assert.match(modelDoc, /模型: `deepseek\/deepseek-chat`/)
await assert.rejects(
  () => tool.execute(
    { summary: 'bad model', nextPrompt: 'bad model', model: 'nope/missing', forceNew: true },
    { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
  ),
  /Unknown model provider/,
)

const inherited = await checkModel(modelAgent, undefined, liveModel)
assert.match(inherited.message, /- Model: inherited deepseek\/deepseek-chat/)
ctx.agents.currentInitiator = () => modelAgent
await checkModel(undefined, targetModel, liveModel)
ctx.agents.currentInitiator = () => undefined

// A route change or a pending reset to Auto must not revive a previous effort.
const recordedSession = { ...session, requestHeader: () => ({ config: { ...liveModel } }) }
for (const current of [{ ...liveModel, provider: 'other' }, { ...liveModel, model: 'other' }, route]) {
  await checkModel({ session: recordedSession, model: { current: () => ({ ...current }) } }, targetModel, route)
}

// With no live selection, only an explicit effort in the header is portable.
await checkModel({ session: recordedSession }, undefined, liveModel)
const autoSession = { ...session, requestHeader: () => ({ config: liveModel, adapterDefaults: { reasoningEffort: true } }) }
await checkModel({ session: autoSession }, undefined, route)

// Catalog and effort failures must precede even the transcript and child interrupts.
{
  const before = [createdCount, interrupted.length, promptedRequest, await readdir(dirname(withModel.handoffPath))]
  const unsupported = { session, model: { current: () => ({ ...route, reasoningEffort: 'unsupported' }) } }
  await assert.rejects(() => checkModel(unsupported, undefined, route), /unsupported effort/)
  const { llm } = ctx
  ctx.llm = { ...llm, resolveCallConfig: undefined }
  await assert.rejects(() => checkModel(modelAgent, undefined, liveModel), /cannot verify.*effort/i)
  ctx.llm = { ...llm, isModelInCatalog: async () => false }
  await assert.rejects(() => checkModel(modelAgent, targetModel, route), /Unknown model/)
  await assert.rejects(() => checkModel(modelAgent, undefined, route), /Unknown model/)
  ctx.llm = { ...llm, isModelInCatalog: undefined, listModels: async () => [] }
  await assert.rejects(() => checkModel(modelAgent, targetModel, route), /Unknown model/)
  ctx.llm.listModels = undefined
  await assert.rejects(() => checkModel(modelAgent, targetModel, route), /catalog/i)
  ctx.llm = llm
  const controller = ctx.sessionController
  ctx.sessionController = { ...controller, resolveAgent: undefined, selectModel: undefined }
  await assert.rejects(() => checkModel(modelAgent, targetModel, liveModel), /cannot select a model/)
  ctx.sessionController = controller
  assert.deepEqual([createdCount, interrupted.length, promptedRequest, await readdir(dirname(withModel.handoffPath))], before)
}

// DSH's controller also persists the profile default. Use it only as a fallback.
assert.equal(defaultWrites, 0, 'handoff should only select the model on the new Agent')
const { resolveAgent } = ctx.sessionController
delete ctx.sessionController.resolveAgent
await checkModel(modelAgent, targetModel, liveModel)
{
  const { llm } = ctx
  const savedPrompt = promptedRequest
  let checks = 0
  ctx.llm = { ...llm, isModelInCatalog: async () => ++checks === 1 }
  await assert.rejects(() => checkModel(modelAgent, targetModel, liveModel), /selecting model .*Unknown model/)
  assert.equal(defaultWrites, 1, 'a changed catalog must stop selection before writing profile defaults')
  ctx.llm = llm
  ctx.sessionController.selectModel = async () => ({ selected: route })
  await assert.rejects(() => checkModel(modelAgent, undefined, liveModel), /did not confirm/)
  assert.equal(promptedRequest, savedPrompt, 'an unconfirmed effort must not silently become Auto')
}
ctx.sessionController.resolveAgent = resolveAgent
delete ctx.sessionController.selectModel

// Existing callbacks must see edits without a new apply() or a Session event.
{
  assert.equal(projection.wire.view(state).level, 'normal')
  updateSettings({ turnsThreshold: 25, stepsThreshold: 700, handoffPrompt: 'Continue at {step}', autoOpenNewSession: false })
  const view = projection.wire.view(state)
  assert.equal(view.level, 'normal')
  assert.equal(view.handoffPrompt, 'Continue at {step}')
  assert.equal(view.autoOpenNewSession, false)
  assert.equal(readPressure(), '')

  updateSettings({ turnsThreshold: 20, autoHandoff: false, language: 'en', handoffDir: 'custom', transcript: false, subagents: 'off' })
  assert.equal(projection.wire.view(state).level, 'required')
  updateSettings({ autoHandoff: true })
  const guard = toolGuards.at(-1)
  assert.match(guard({ agent: { session }, name: 'bash' }), /Only session_handoff is allowed/, 'ordinary tools are blocked at threshold')
  assert.equal(guard({ agent: { session }, name: 'session_handoff' }), undefined, 'the handoff tool remains allowed')
  updateSettings({ autoHandoff: false })
  assert.equal(readPressure(), '')
  assert.match(command.input.hint, /instruction/)
  const manual = await tool.execute(
    { goal: 'Ship it', summary: 'manual handoff', remaining: ['test'], decisions: ['  '], nextPrompt: 'continue', forceNew: true },
    { agent: { session }, signal: new AbortController().signal, concludeTurn() {} },
  )
  assert.equal(dirname(manual.handoffPath), join(temp, 'custom'))
  assert.equal(manual.transcriptPath, null)
  assert.equal(manual.subagents.available, false)
  assert.match(promptedRequest.content[0].text, /Incomplete handoff/)
  assert.match(promptedRequest.content[0].text, /Transcript disabled/)
  assert.doesNotMatch(promptedRequest.content[0].text, /Proceed directly|Transcript export failed/)

  const action = 'Verify the release build.'
  const constraint = 'No changes to ' + 'protected/'.repeat(500) + 'config.'
  const complete = { goal: 'Release v2', summary: 'Build ready', remaining: [action], decisions: [constraint], nextPrompt: action, forceNew: true }
  updateSettings({ transcript: true, subagents: 'keep' })
  const before = interrupted.length
  const kept = await tool.execute(complete, { agent: { session }, signal: new AbortController().signal })
  const english = promptedRequest.content[0].text
  assert.match(english, /Task to continue:/)
  assert.match(english, /Proceed directly/)
  assert.doesNotMatch(english, /Read the handoff document first|Briefly confirm|Incomplete handoff/i)
  assert.match(english, /Omit .*optional .*empty strings/)
  assert.match(english, /omit sandbox_permissions.*justification/i)
  assert.match(english, /validation .*correct .*retry.*Never retry unchanged/i)
  assert.doesNotMatch(english, /timeline_pull|timeline_read/)
  assert.equal(english.split(action).length, 2, 'identical first action and nextPrompt appear once')
  assert.ok(english.includes(constraint), 'long constraints survive the compact prompt')
  assert.match(english, /may be truncated/)
  assert.match(await readFile(kept.handoffPath, 'utf8'), /^## Transcript$/m)
  assert.equal(interrupted.length, before, 'keep does not interrupt running descendants')
  assert.match(english, /do not duplicate/i)
  assert.match(english, /Refactor the parser module\./)

  updateSettings({ language: 'zh', subagentMaxItems: 0 })
  const brokenLog = { ...session, async readEvents() { throw new Error('log unavailable') } }
  const limited = await tool.execute(complete, { agent: { session: brokenLog }, signal: new AbortController().signal })
  assert.equal(limited.transcriptPath, null)
  assert.equal(limited.subagents.omitted, 3)
  assert.match(promptedRequest.content[0].text, /转录导出失败 \(readEvents\)/)
  assert.match(promptedRequest.content[0].text, /grandchild.*nested work/)
  assert.match(promptedRequest.content[0].text, /未列出/)
  assert.match(promptedRequest.content[0].text, /省略未使用的可选参数，不用空字符串占位/)
  assert.match(promptedRequest.content[0].text, /参数校验失败时先修正参数，不要原样重试/)
  assert.doesNotMatch(promptedRequest.content[0].text, /timeline_pull|timeline_read/)
  assert.doesNotMatch(promptedRequest.content[0].text, /全部完成|转录已关闭/)
  updateSettings(defaults)
  assert.equal(readPressure(), pressure)
  assert.match(command.input.hint, /续接指令/)
}

// Disabling all thresholds retains statistics and allows manual /handoff.
updateSettings({ turnsEnabled: false, stepsEnabled: false, contextEnabled: false, outputTokensEnabled: false })
const allOff = projection.wire.view(state)
assert.equal(allOff.level, 'normal')
assert.deepEqual(allOff.metrics.map(m => m.value), [state.turn, state.step, state.lastInputTokens / state.contextWindow, state.lastInputTokens, state.outputTokens])
assert.ok(allOff.metrics.every(m => m.enabled === false))
assert.equal(readPressure(), '')
const archives = []
ctx.workspaceRegistry.archiveSession = async (...args) => { archives.push(args) }
const session2 = {
  id: 'old-session-2',
  header: { ...session.header },
  snapshotEvents: () => session.snapshotEvents(),
}
const commandResult = await command.handler({
  agent: { session: session2, status: 'idle' },
  rawInput: 'deepseek/deepseek-chat Continue the plugin work',
  signal: new AbortController().signal,
})
assert.equal(commandResult.kind, 'success', commandResult.text)
updateSettings(defaults)
assert.ok(projection.wire.view(state).metrics.every(m => m.enabled === true))
assert.match(commandResult.text, /Handoff complete/)
assert.match(promptedRequest.content[0].text, /Continue the plugin work/)
assert.match(promptedRequest.content[0].text, /信息不足/)
assert.doesNotMatch(promptedRequest.content[0].text, /直接推进/)
await setImmediate()
assert.deepEqual(archives.splice(0), [[session2.id]], 'idle legacy Host: archive only the source, without stopActivity')
const subagentCommand = await command.handler({
  agent: { session: { ...session2, id: 'child-1', header: { ...session2.header, origin: 'subagent' } } },
  rawInput: '',
  signal: new AbortController().signal,
})
assert.equal(subagentCommand.kind, 'error')
assert.match(subagentCommand.text, /subagent/)

// Only registered providers start a model token. A standalone -- ends model parsing.
for (const [rawInput, instruction, expected] of [
  ['src/main.js 继续检查', 'src/main.js 继续检查'],
  ['-- deepseek/notes.md keep -- literal', 'deepseek/notes.md keep -- literal'],
  ['deepseek/deepseek-chat -- src/main.js', 'src/main.js', route],
  ['--debug src/main.js', '--debug src/main.js'],
]) {
  const agent = { session: { ...session2, id: `command-${createdCount}` }, status: 'idle' }
  const reply = await command.handler({ agent, rawInput, signal: new AbortController().signal })
  assert.equal(reply.kind, 'success', reply.text)
  assert.deepEqual(modelAtPrompt, expected)
  assert.ok(promptedRequest.content[0].text.includes(`继续指令: ${instruction}`), rawInput)
  assert.deepEqual(archives.splice(0), [[agent.session.id]])
}

// Only an accepted continuation earns an archive. The tool must return before
// the source Agent can go idle, or the two would wait for each other forever.
{
  subagentAvailable = false
  const agent = { session: { ...session, id: 'archive-source' }, status: 'idle' }
  const handoff = (forceNew = false) => tool.execute(
    { summary: 'archive', nextPrompt: 'continue', forceNew },
    { agent, signal: new AbortController().signal, concludeTurn() {} },
  )
  const { create, prompt } = ctx.sessionController
  const savedPrompt = promptedRequest
  const { resolveAgent } = ctx.sessionController
  ctx.sessionController.resolveAgent = async () => ({ agent: { model: { select() { throw new Error('selection failed') } } } })
  agent.model = { current: () => route }
  await assert.rejects(handoff(), /selecting model deepseek\/deepseek-chat failed: selection failed.*handoff document/)
  assert.equal(promptedRequest, savedPrompt, 'failed inheritance must not queue a default model')
  ctx.sessionController.resolveAgent = resolveAgent
  delete agent.model
  ctx.sessionController.create = async () => { throw new Error('create failed') }
  await assert.rejects(handoff(), /create failed/)
  ctx.sessionController.create = create
  ctx.sessionController.prompt = async () => { throw new Error('prompt refused') }
  await assert.rejects(handoff(), /prompt refused/)
  ctx.sessionController.prompt = async () => ({ accepted: false })
  await assert.rejects(handoff(), /continuation prompt was rejected/)
  ctx.sessionController.prompt = prompt
  await setImmediate()
  assert.deepEqual(archives, [])

  let releaseIdle
  agent.status = 'running'
  agent.whenIdle = () => new Promise(resolve => { releaseIdle = resolve })
  assert.equal((await handoff()).status, 'created', 'a rejected prompt must not leave a reusable handoff')
  assert.match(promptedRequest.content[0].text, /未能读取子智能体列表/)
  assert.doesNotMatch(promptedRequest.content[0].text, /全部完成/)
  assert.deepEqual(archives, [])
  agent.status = 'idle'
  releaseIdle()
  await setImmediate()
  assert.deepEqual(archives.splice(0), [[agent.session.id]])

  // Neither activity during creation nor an input arriving after queue acceptance
  // may be silently hidden by automatic archiving.
  const lateEvents = []
  agent.session.seq = 0
  agent.session.readEvents = async (from = 0, to) => lateEvents.slice(from, to)
  const addInput = () => {
    lateEvents.push({ type: 'agent/inbox/spliced', data: { inserted: [{ role: 'user' }] } })
    agent.session.seq = lateEvents.length
  }
  agent.status = 'running'
  await handoff(true)
  addInput()
  agent.status = 'idle'
  releaseIdle()
  await setImmediate()
  assert.deepEqual(archives, [])
  for (const change of ['tree', 'select', 'import', 'import-ready', 'remove', 'priority', 'annotation', 'delivery', 'reply', null]) {
    agent.status = 'running'
    await handoff(true)
    for (const event of ['request', 'report', 'failure']) lateEvents.push({ type: `plugin:timeline/${event}` })
    if (change) lateEvents.push({ type: `plugin:timeline/${change}` })
    lateEvents.push({ type: 'tool/result' }, { type: 'turn/end' })
    agent.session.seq = lateEvents.length
    agent.status = 'idle'
    releaseIdle()
    await setImmediate()
    assert.deepEqual(archives.splice(0), change ? [] : [[agent.session.id]], change ?? 'reports alone do not block archiving')
  }
  // Reports can arrive before prompt admission as well as while waiting for idle.
  ctx.sessionController.create = req => {
    lateEvents.push({ type: 'plugin:timeline/request' }, { type: 'plugin:timeline/report' })
    agent.session.seq = lateEvents.length
    return create(req)
  }
  ctx.sessionController.prompt = (...args) => {
    lateEvents.push({ type: 'plugin:timeline/failure' })
    agent.session.seq = lateEvents.length
    return prompt(...args)
  }
  assert.equal((await handoff(true)).sourceChanged, false)
  assert.doesNotMatch(promptedRequest.content[0].text, /快照后原会话有变动/)
  releaseIdle()
  await setImmediate()
  assert.deepEqual(archives.splice(0), [[agent.session.id]])
  ctx.sessionController.prompt = prompt
  ctx.sessionController.create = req => { addInput(); return create(req) }
  const stale = await handoff(true)
  ctx.sessionController.create = create
  assert.equal(stale.sourceChanged, true)
  assert.match(promptedRequest.content[0].text, /快照后原会话有变动/)
  assert.match(await readFile(stale.handoffPath, 'utf8'), /快照后原会话有变动/)
  assert.deepEqual(archives, [])
  delete agent.session.seq
  delete agent.session.readEvents

  releaseIdle = undefined
  agent.status = 'running'
  assert.equal((await handoff(true)).status, 'created')
  updateSettings({ autoArchiveOldSession: false })
  agent.status = 'idle'
  releaseIdle()
  await setImmediate()
  assert.deepEqual(archives, [], 'disabling archive while waiting cancels it')

  delete agent.whenIdle
  assert.equal((await handoff(true)).status, 'created')
  updateSettings({ autoArchiveOldSession: true })
  assert.equal((await handoff()).status, 'reused')
  agent.status = 'running'
  assert.equal((await handoff(true)).status, 'created')
  await setImmediate()
  assert.deepEqual(archives, [], 'no archive on reuse, when disabled, or on a busy legacy Host')

  agent.status = 'idle'
  ctx.workspaceRegistry.archiveSession = async (...args) => {
    archives.push(args)
    throw new Error('archive refused')
  }
  assert.equal((await handoff(true)).status, 'created')
  await setImmediate()
  assert.deepEqual(archives, [[agent.session.id]])
  delete ctx.workspaceRegistry.archiveSession
}

// DSH 0.4: directory, workspace membership and the recorded preset can all
// differ from the values at Session creation. Two workspaces may share a root.
{
  const cwd = join(temp, 'checkout')
  const source = {
    ...session, id: 'continued',
    async readEvents() {
      return [{ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Current log' }] } }]
    },
  }
  const owner = {
    id: 'owner', defaultEnvironmentId: 'env-owner',
    async attachSession(id) { workspaceMembers.get(this.id).push(id) },
  }
  workspaces.push({ id: 'other', defaultEnvironmentId: 'env-other' }, owner)
  workspaceMembers.set(owner.id, [source.id])
  const roots = new Map(workspaces.map(ws => [ws.defaultEnvironmentId, cwd]))
  ctx.workspaceRegistry.environments = { mainDirectory: id => roots.get(id) }
  ctx.workspaceRegistry.resolveBySession = id => workspaces.find(ws => workspaceMembers.get(ws.id)?.includes(id))
  ctx.workingDirectory = { get: () => cwd }
  ctx.agentPresets = { presetForSession: () => 'standard' }
  const handoff = (options = {}) => tool.execute(
    { summary: 'continue', nextPrompt: 'continue', ...options },
    { agent: { session: source }, signal: new AbortController().signal, concludeTurn() {} },
  )
  const first = await handoff()
  assert.deepEqual(createdRequest, { workspaceId: owner.id, agentPreset: 'standard' })
  assert.equal(dirname(first.handoffPath), join(cwd, '.dsh', 'handoffs'))
  assert.match(await readFile(first.handoffPath, 'utf8'), /- Agent 预设: `standard`/)
  assert.match(await readFile(first.transcriptPath, 'utf8'), /Current log/)
  assert.equal((await handoff()).status, 'reused')

  // Changing the main directory must not move ongoing work to the new root.
  roots.set(owner.defaultEnvironmentId, temp)
  const moved = await handoff({ agentPreset: 'ptc', forceNew: true })
  assert.deepEqual(createdRequest, { cwd, agentPreset: 'ptc' })
  assert.equal(ctx.workspaceRegistry.resolveBySession(moved.newSessionId), owner)

  // Ungrouped Sessions must neither pick a workspace by path nor reuse a
  // successor from another workspace. Their own successors are reusable.
  workspaceMembers.get(owner.id).shift()
  const ungrouped = await handoff()
  assert.equal(ungrouped.status, 'created')
  assert.deepEqual(createdRequest, { cwd, agentPreset: 'standard' })
  assert.equal(ctx.workspaceRegistry.resolveBySession(ungrouped.newSessionId), undefined)
  assert.equal((await handoff()).newSessionId, ungrouped.newSessionId)
}

// A later assignment replaces the first completed one. An image is not progress text.
{
  subagentAvailable = true
  updateSettings({ subagentMaxItems: 0, subagents: 'keep', transcript: false, autoArchiveOldSession: false })
  subagentLogs['child-done'].push(
    { type: 'turn/start', data: { turn: 2 } },
    { type: 'user/message', data: { source: { kind: 'agent-message', senderSessionId: session.id }, content: [{ type: 'text', text: 'Second assignment' }] } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'image', attachment: { name: 'plot.png' } }] } } },
    { type: 'turn/end', data: { reason: { kind: 'completed' } } },
  )
  const exec = { agent: { session }, signal: new AbortController().signal, concludeTurn() {} }
  const args = { summary: 'Quoted example:\n## 转录\n\n`wrong.transcript.md`', nextPrompt: 'next' }
  const fresh = await tool.execute({ ...args, forceNew: true }, exec)
  assert.match(promptedRequest.content[0].text, /child-done.*Second assignment/)
  assert.doesNotMatch(promptedRequest.content[0].text, /Write the CHANGELOG/)
  const cached = await tool.execute(args, exec)
  assert.equal(cached.status, 'reused')
  assert.equal(cached.handoffPath, fresh.handoffPath)
  assert.equal(cached.transcriptPath, null)
  ctx.sessionProjections.getProjections = () => ({ values: {
    goal: { goal: { objective: 'Offline inventory', phase: 'active' } },
    agentTeam: { tasks: [{ id: 'old-handle', subject: 'Reconcile rows', status: 'pending', blockedBy: [] }] },
  } })
  const manual = await command.handler({ agent: { session: { ...session, id: 'manual-recovery' } },
    rawInput: '', signal: new AbortController().signal })
  assert.equal(manual.kind, 'success')
  assert.match(promptedRequest.content[0].text, /信息不足[\s\S]*Offline inventory[\s\S]*Reconcile rows/)
  assert.doesNotMatch(promptedRequest.content[0].text, /old-handle|直接推进|Please ship the handoff plugin/)
}

try {
  await runHandoffLifecycleSelftest({ tool, sessionController: ctx.sessionController, session, temp, eventHandlers, state, updateSettings, defaults })
} finally {
  for (const dispose of cleanup.reverse()) dispose?.()
  await rm(temp, { recursive: true, force: true })
}
console.log('selftest: ok')
