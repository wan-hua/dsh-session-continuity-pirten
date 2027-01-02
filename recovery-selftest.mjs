import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { apply } from './index.js'

const tmp = fileURLToPath(new URL('./.tmp', import.meta.url))
await mkdir(tmp, { recursive: true })
const cwd = await mkdtemp(join(tmp, 'handoff-recovery-'))
const signal = new AbortController().signal
const text = text => [{ type: 'text', text }]
const user = (id, value) => ({ id, source: { kind: 'user', rpcId: id }, role: 'user', content: text(value) })
const failure = { status: 400, code: 'INVALID_REQUEST',
  message: 'This session has reached its limit of 17 turns. Start a new session to continue.' }
const turnsFailure = { status: 400, code: 'INVALID_REQUEST',
  message: 'pirten API error (400): {"code":"invalid_request_error","message":"This session has reached its limit of 100 assistant turns. Tool use can add turns. Start a new session to continue. This request is not scored. Earlier records keep their own verdicts.","type":"invalid_request_error"}' }
const gptTurnsFailure = { status: 400, code: 'INVALID_REQUEST',
  message: 'pirten API error (400): {"code":"invalid_request_error","message":"GPT This session has reached its limit of 130 assistant turns. Tool use can add turns. Start a new session to continue. This request is not scored. Earlier records keep their own verdicts.","type":"invalid_request_error"}' }
const contextFailure = { code: 'PI_AI_ERROR',
  message: 'pirten API error (400): {"code":"invalid_request_error","message":"This session is approaching the context limit of 250K. Start a new session to continue. Completed turns will still count toward your pass rate.","type":"invalid_request_error"}' }
const titleUpdate = { source: { kind: 'provider', provider: 'session-title-all-prompts-llm' }, title: 'Updated', messageSeqs: [2] }
const model = { provider: 'offline', model: 'fixture' }
const notices = agent => agent.events.filter(e => e.data?.source?.kind === 'session-handoff')
const last = agent => notices(agent).at(-1)?.data.source
const phase = agent => last(agent)?.status
const wait = async (check, agent) => {
  for (let i = 0; i < 300; i++) {
    if (check()) return
    await delay(5)
  }
  assert.fail('Timed out. Last notice: ' + notices(agent).at(-1)?.data.content[0].text)
}

function fixture(name, config = {}) {
  const agents = new Map(), tools = new Map(), handlers = new Map(), archived = [], prompts = []
  let dispose, projection, command, publishing = false
  const state = { creates: 0, mode: name, retry: 0 }
  const settings = { language: 'en', subagents: 'off', transcript: false, ...config }
  const emit = (name, ...args) => {
    for (const handler of handlers.get(name) ?? []) handler(...args)
  }
  function create(id) {
    const events = []
    const session = {
      id, header: { id, cwd, agentPreset: 'standard' }, inheritedEventCount: 0,
      get seq() { return events.length },
      async readEvents(from, to) { return events.slice(from, to) },
      append(type, data) {
        assert.ok(!publishing, 'reentrant log append')
        const e = { seq: events.length, type, data: structuredClone(data) }
        events.push(e)
        publishing = true
        try { emit('session/event', session, e) } finally { publishing = false }
        return e
      },
    }
    const agent = { session, id, events, status: 'idle', inbox: { nextStep: [], nextTurn: [],
      get hasPending() { return this.nextTurn.length > 0 || this.nextStep.length > 0 },
      remove(id) { this.nextStep = this.nextStep.filter(m => m.id !== id) } }, cancel() {}, async whenIdle() {},
      model: { current: () => model, select() {} } }
    agents.set(id, agent)
    return agent
  }
  const root = create(name)
  function reply(agent) {
    agent.session.append('assistant/message', { turn: 1, step: 1, message: { content: text('Checked inventory') } })
    agent.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  }
  const ctx = {
    on(name, handler, options) {
      const rows = handlers.get(name) ?? []
      rows[options?.prepend ? 'unshift' : 'push'](handler)
      handlers.set(name, rows)
      return () => { const i = rows.indexOf(handler); if (i >= 0) rows.splice(i, 1) }
    },
    effect(setup) { dispose = setup() },
    commands: { register(def) { command = def } },
    tools: { register(def) { tools.set(def.name, def) }, guard(fn) { state.guards ??= []; state.guards.push(fn) } },
    agents: { get: id => agents.get(id), list: () => [...agents.values()] },
    systemPrompt: { context() {} },
    sessionProjections: {
      register(def) {
        projection = def
        return { stateOf: s => agents.get(s.id).events.reduce(def.apply, def.init(s.header)) }
      },
    },
    llm: { listProviders: () => [{ id: model.provider }], isModelInCatalog: () => true },
    workspaceRegistry: {
      async archiveSession(id) { archived.push(id) },
      resolveBySession(id) { if (state.moved === id) return { id: 'elsewhere' } },
    },
    sessionQuery: {
      listSessions() {
        if (state.unknown) throw new Error('listing unavailable')
        return [...agents.keys()].map(id => ({ header: { id }, persisted: true, live: true }))
      },
      async readEvent({ sessionId, seq, before, after }) {
        const agent = agents.get(sessionId)
        if (!agent || agent.id === state.missing) throw new Error('unavailable')
        return { session: agent.session.header, inheritedEventCount: 0, target: agent.events[seq],
          events: agent.events.slice(seq - before, seq + after + 1) }
      },
    },
    sessions: { async flush() { return true } },
    sessionController: {
      async create({ sessionId, agentPreset }) {
        const source = state.source ?? root
        assert.ok(sessionId && !agents.has(sessionId))
        assert.equal(last(source).record.target, sessionId)
        assert.equal(last(source).record.stage, 'reserved')
        state.creates++
        const target = state.target = create(sessionId)
        if (state.mode === 'lost-create') throw new Error('create RPC lost')
        if (state.mode === 'stop-create') dispose()
        if (state.mode === 'inherited') target.session.inheritedEventCount = 2
        if (state.mode === 'busy') target.session.append('turn/start', { turn: 1 })
        if (state.mode === 'wrong-preset') target.session.header.agentPreset = 'different'
        if (state.mode === 'wrong-cwd') target.session.header.cwd = tmp
        if (state.mode === 'wrong-model') target.model.current = () => ({ ...model, model: 'wrong' })
        if (state.mode === 'late') source.session.append('plugin:timeline/tree', {})
        if (state.updateTitle) source.session.append('session/title', titleUpdate)
        return { sessionId: state.mode === 'wrong-id' ? root.id : sessionId, agentPreset }
      },
      resolveAgent: id => ({ agent: agents.get(id) }),
      async prompt(request) {
        const source = state.source ?? root
        const { sessionId, requestId, content } = request
        assert.equal(last(source).record.requestId, requestId)
        assert.equal(last(source).record.stage, 'prepared')
        assert.ok(content[0].text.trim())
        if (state.mode === 'no-admission') throw new Error('before admission')
        prompts.push(request)
        const target = agents.get(sessionId)
        const m = { ...user('continuation', ''), content, source: { kind: 'user', rpcId: requestId } }
        target.session.append('agent/inbox/spliced', { inserted: [m], target: 'next-turn', start: 0 })
        if (state.mode === 'asleep') {
          target.inbox.nextTurn.push(m)
          target.wake = () => {
            assert.equal(target.inbox.nextTurn.shift(), m)
            target.session.append('turn/start', { turn: 1 })
            target.session.append('step/start', { turn: 1, step: 1 })
            target.session.append('user/message', m)
            reply(target)
          }
          return { accepted: true }
        }
        target.session.append('turn/start', { turn: 1 })
        target.session.append('step/start', { turn: 1, step: 1 })
        target.session.append('user/message', m)
        if (state.mode === 'failed-start') {
          await limit(target)
          target.session.append('turn/end', { turn: 1, reason: { kind: 'error', error: failure } })
        } else if (state.mode !== 'queued') reply(target)
        if (state.mode === 'stop-prompt') dispose()
        if (state.mode === 'lost-prompt') throw new Error('lost reply')
        return { accepted: true }
      },
    },
  }
  function manual(agent = root, rawInput = 'continue inventory') { return command.handler({ agent, rawInput, signal }) }
  function limit(agent = root, error = failure) {
    return handlers.get('agent/request-finish')[0]({ agent, turn: 1, step: 2, reason: { kind: 'error', failure: error }, signal },
      () => { state.retry++; return { kind: 'retry' } })
  }
  async function start() {
    await apply(ctx, settings)
    assert.ok(projection)
  }
  const view = agent => projection.wire.view(agent.events.reduce(projection.apply, projection.init(agent.session.header)))
  return { ctx, view, root, state, settings, agents, tools, archived, prompts, emit, start, manual, limit, reply, stop: () => dispose() }
}

function startInventory({ session }) {
  session.append('turn/start', { turn: 1 })
  session.append('step/start', { turn: 1, step: 1 })
  session.append('user/message', user('task', 'Report inventory'))
}

function truncated(agent, end = 'max-tokens', partial = 'Inventory subtotal: 123') {
  const { seq } = agent.session.append('assistant/message', { turn: 1, step: 1,
    stream: [{ chunk: { type: 'finish', reason: { kind: 'max-tokens' } } }],
    message: { content: [{ type: 'reasoning', text: 'private reasoning' }, ...text(partial)] } })
  agent.session.append('turn/end', { turn: 1, reason: { kind: end } })
  return seq
}

async function check(name, test, config) {
  const f = fixture(name, config)
  try {
    await f.start()
    await test(f)
    await delay(10)
  } finally { f.stop() }
}

try {
  for (const settled of [true, false]) {
    await check('restart-workers-' + settled, async ({ ctx, root, state, limit, emit, start, stop, prompts, archived, view, manual }) => {
      let running = true
      let release
      const barrier = new Promise(resolve => { release = resolve })
      ctx.subagents = {
        listDescendants: () => running ? [{ kind: 'child', id: 'worker', activity: 'running', label: 'Checker' }] : [],
        waitForTreeWork: () => running ? barrier : false,
      }
      const s = root.session
      const input = user('claim', 'Recover this exact claim')
      s.append('agent/inbox/spliced', { inserted: [input] })
      s.append('turn/start', { turn: 1 })
      emit('agent/inbox/claimed', { agent: root, turn: 1, message: input })
      await limit()
      s.append('turn/end', { turn: 1, reason: { kind: 'error', error: failure } })
      await wait(() => last(root)?.record?.stage === 'waiting-workers', root)
      const trigger = last(root).record.triggeredAt
      assert.deepEqual(view(root).workerWait.workers, [{ label: 'Checker', status: 'running' }])
      assert.equal(view(root).workerWait.limit, 17)
      assert.equal(state.creates, 0)
      stop()
      running = false
      release(false)
      await delay(10)
      function settle() {
        s.append('agent/inbox/spliced', { inserted: [{ id: 'settled', source: {
          kind: 'subagent-settled', senderSessionId: 'worker', stopReason: 'completed',
        }, content: text('Verified worker outcome') }] })
      }
      if (settled) settle()
      await start()
      emit('agent/created', { agent: root })
      if (!settled) {
        await wait(() => phase(root) === 'failed', root)
        assert.equal(state.creates, 0, 'empty catalog is insufficient')
        assert.deepEqual(archived, [])
        settle()
        await manual()
      }
      await wait(() => phase(root) === 'succeeded', root)
      assert.equal(last(root).record.triggeredAt, trigger)
      assert.ok(last(root).record.workersSettledAt >= trigger)
      assert.equal(state.creates, 1)
      assert.equal(prompts.length, 1)
      assert.match(prompts[0].content[0].text, /Recover this exact claim/)
      assert.match(prompts[0].content[0].text, /Verified worker outcome/)
    })
  }
  for (const [name, error] of [['new-turn-limit', turnsFailure], ['gpt-turn-limit', gptTurnsFailure]]) {
    await check(name, async ({ root, state, limit, prompts, archived }) => {
      startInventory(root)
      await limit(root, error)
      assert.equal(state.retry, 0, name)
      root.session.append('turn/end', { turn: 1, reason: { kind: 'error', error } })
      await wait(() => phase(root) === 'succeeded', root)
      assert.equal(state.creates, 1)
      assert.equal(prompts.length, 1)
      assert.deepEqual(archived, [root.id])
    })
  }
  await check('worker-progress', async ({ root, ctx, state, limit, emit, view, prompts }) => {
    const waiters = Promise.withResolvers()
    let settled = false
    ctx.subagents = {
      listDescendants: () => settled ? [] : [{ kind: 'child', id: 'one', label: 'Verifier', activity: 'running' }],
      waitForTreeWork: () => settled ? false : waiters.promise,
    }
    root.cancel = () => assert.fail('do not cancel the failed request')
    startInventory(root)
    state.updateTitle = true
    await limit(root, contextFailure)
    assert.equal(state.retry, 0)
    root.session.append('turn/end', { turn: 1, reason: { kind: 'error', error: contextFailure } })
    await wait(() => view(root).workerWait?.workers.length === 1, root)
    assert.equal(last(root).record.limit.contextLimit, '250K')
    assert.equal(view(root).workerWait.contextLimit, '250K')
    assert.equal(view(root).workerWait.limit, null)
    const worker = { id: 'one', parentSessionId: root.id }
    emit('subagent/end', { ...worker, stopReason: 'aborted' })
    await wait(() => view(root).workerWait.workers[0].status === 'aborted', root)
    emit('subagent/start', worker)
    await wait(() => view(root).workerWait.workers[0].status === 'running', root)
    emit('subagent/end', { ...worker, stopReason: 'completed', lastAssistantMessage: text('Verification done') })
    await wait(() => view(root).workerWait.workers[0].status === 'completed', root)
    assert.equal(state.creates, 0)
    settled = true
    waiters.resolve(true)
    await wait(() => phase(root) === 'succeeded', root)
    assert.equal(view(root).workerWait, null)
    assert.equal(state.creates, 1)
    assert.equal(prompts.length, 1)
    assert.match(prompts[0].content[0].text, /failed turn.*Report inventory/)
    assert.match(prompts[0].content[0].text, /context limit/i)
    assert.doesNotMatch(prompts[0].content[0].text, /turn limit|250K turns/i)
  })
  await check('queued', async ({ root, state, archived, manual, view }) => {
    await manual()
    await wait(() => last(root)?.record?.stage === 'queued', root)
    const target = state.target.session
    for (let step = 1; step <= 12; step++) {
      if (step > 1) target.append('step/start', { turn: 1, step })
      const calls = Array.from({ length: [9, 10, 12].includes(step) ? 2 : 1 }, (_, i) => ({
        type: 'tool-call', id: `${step}-${i}`, name: 'run_code', arguments: '{}',
      }))
      target.append('assistant/message', { turn: 1, step, message: { content: calls } })
      for (const { id } of calls) target.append('tool/result', { turn: 1, step, message: { toolCallId: id, isError: true } })
    }
    target.append('step/start', { turn: 1, step: 13 })
    target.append('assistant/message', { turn: 1, step: 13, message: { content: text('Unable to run the tools.') } })
    target.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await wait(() => phase(root) !== 'pending', root)
    assert.equal(phase(root), 'failed', 'text after rejected work is not a pure-text handoff')
    assert.equal(view(state.target).handoffFailed, true)
    assert.equal(view(state.target).startupFailed, true)
    assert.equal(view(root).startupFailed, false)
    assert.deepEqual(archived, [])
  })
  await check('queued', async ({ root, state, ctx, manual, start, stop, reply }) => {
    stop()
    ctx.get = name => ctx[name]
    ctx.llm.forAdapter = input => input
    ctx.accessor = (name, hooks) => {
      assert.equal(name, 'llm:forAdapter')
      const original = ctx.llm.forAdapter
      ctx.llm.forAdapter = hooks.get()
      return () => { ctx.llm.forAdapter = original }
    }
    let mode = 'workspace-write', approval = 'ask'
    ctx.sandboxPolicy = { defaultMode: 'danger-full-access', overrideOf: () => mode }
    ctx.approval = { overrideOf: () => approval }
    await start()
    await manual()
    await wait(() => last(root)?.record?.stage === 'queued', root)
    const schema = { name: 'run_code', parameters: { properties: { code: {}, description: {}, sandbox_permissions: {}, justification: {} } } }
    const request = { sessionId: state.target.id, tools: [schema] }
    const visible = () => ctx.llm.forAdapter(request, new (class PiAiAdapter {})()).tools[0]
    assert.equal(visible(), schema, 'a narrower session override can still request approval')
    approval = 'never'
    assert.equal(visible().parameters.properties.sandbox_permissions, undefined)
    approval = 'ask'
    mode = undefined
    assert.equal(visible().parameters.properties.justification, undefined, 'full access by default')
    mode = 'read-only'
    assert.equal(visible(), schema, 'do not cache a previous permission preset')
    reply(state.target)
    await wait(() => phase(root) === 'succeeded', root)
  })
  await check('queued', async ({ root, state, prompts, archived, manual, start, stop }) => {
    await manual()
    await wait(() => last(root)?.record?.stage === 'queued', root)
    const target = state.target.session
    const guard = args => state.guards.map(fn => fn({ agent: state.target, name: 'run_code', arguments: args })).find(Boolean)
    const bad = { code: 'inspect(1)', description: 'Inspect result', sandbox_permissions: 'workspace-write', justification: '' }
    assert.equal(guard(bad), undefined, 'leave validation and structured error codes to the host')
    assert.equal(bad.justification, '')
    assert.equal(guard({ code: 'inspect(1)', description: 'Check' }), undefined)
    assert.equal(guard({ ...bad, justification: 'Required for the test' }), undefined)
    function call(step) {
      target.append('assistant/message', { turn: 1, step, message: { content: [...text('Checking'),
        { type: 'tool-call', name: 'run_code', id: 'c' + step, arguments: '{}' }] } })
    }
    function result(step, isError, id = 'c' + step) {
      target.append('tool/result', { turn: 1, step, message: { toolCallId: id, isError } })
    }
    call(1)
    await wait(() => last(root)?.record?.stage === 'model-started', root)
    result(1, true)
    stop()
    await start()
    call(2)
    result(2, false, 'unrelated')
    result(2, true)
    call(3)
    target.append('tool/ptc-dispatch', { rootCallId: 'c3', name: 'read', isError: true })
    result(3, false)
    await delay(25)
    assert.deepEqual(archived, [])
    assert.equal(phase(root), 'pending')
    call(4)
    target.append('tool/ptc-dispatch', { rootCallId: 'c4', name: 'session_handoff_read', isError: false })
    result(4, false)
    await delay(10)
    assert.equal(phase(root), 'pending', 'evidence reads alone do not prove progress')
    call(5)
    result(5, false)
    await wait(() => archived.length === 1, root)
    assert.equal(last(root).record.confirmation, 'tool')
    assert.equal(prompts.length, 1)
  })
  await check('queued', async ({ root, state, archived, prompts, manual }) => {
    await manual()
    await wait(() => last(root)?.record?.stage === 'queued', root)
    const target = state.target.session
    target.append('assistant/message', { turn: 1, step: 1, message: { content: [
      { type: 'tool-call', name: 'run_code', id: 'invalid', arguments: '{}' },
    ] } })
    target.append('tool/result', { turn: 1, step: 1, message: { toolCallId: 'invalid', isError: true } })
    target.append('turn/end', { turn: 1, reason: { kind: 'error', error: failure } })
    await wait(() => phase(root) === 'failed', root)
    assert.deepEqual(archived, [])
    assert.equal((await manual(state.target)).kind, 'error')
    assert.equal(state.creates, 1)
    assert.equal(prompts.length, 1)
  })
  await check('race', async ({ root, state, manual, limit, emit, prompts, archived }) => {
    const s = root.session
    s.append('turn/start', { turn: 1 })
    s.append('user/message', user('task', 'continue stock'))
    const pending = user('pending', 'not part of the failure')
    root.inbox.nextTurn.push(pending)
    s.append('agent/inbox/spliced', { inserted: [pending] })
    await limit()
    await limit()
    emit('agent/error', { agent: root, turn: 1, error: new Error(failure.message) })
    await delay(10)
    assert.equal(state.creates, 0, 'must wait for turn/end')
    s.append('turn/end', { turn: 1, reason: { kind: 'error', error: failure } })
    await Promise.all([manual(), manual()])
    await wait(() => phase(root) === 'succeeded', root)
    assert.equal(state.creates, 1)
    assert.equal(prompts.length, 1)
    assert.equal(state.retry, 0)
    assert.match(prompts[0].content[0].text, /continue stock/)
    assert.doesNotMatch(prompts[0].content[0].text, /not part of the failure/)
    assert.deepEqual(root.inbox.nextTurn, [pending])
    assert.deepEqual(archived, [])
  }, { turnsThreshold: 1 })
  for (const mode of ['output-limit', 'queued']) {
    await check(mode, async ({ root, state, prompts, archived, tools }) => {
      startInventory(root)
      const partial = 'Inventory subtotal: 123' + 'x'.repeat(4500) + 'MIDDLE' + 'y'.repeat(2000) + 'next item:'
      const seq = truncated(root, 'max-tokens', partial)
      if (mode === 'queued') {
        await wait(() => last(root)?.record?.stage === 'queued', root)
        truncated(state.target)
        await wait(() => phase(root) === 'failed', root)
        assert.deepEqual(archived, [])
        assert.deepEqual(notices(state.target), [], 'an unconfirmed target cannot hand off again')
      } else {
        await wait(() => phase(root) === 'succeeded', root)
        const read = offset => tools.get('session_handoff_read').execute({ sessionId: root.id, seq, offset },
          { agent: state.target, signal }).then(JSON.parse)
        const first = await read(0)
        assert.equal(first.truncated, true)
        assert.equal(first.text + (await read(first.nextOffset)).text, partial)
      }
      assert.equal(state.creates, 1)
      assert.equal(prompts.length, 1)
      const prompt = prompts[0].content[0].text
      assert.match(prompt, /output token limit/i)
      assert.ok(prompt.includes(root.id + '#' + seq + ' truncated reply'))
      assert.match(prompt, /Inventory subtotal: 123.*next item:/)
      assert.doesNotMatch(prompt, /private reasoning|MIDDLE/)
    })
  }
  for (const mode of ['completed', 'aborted', 'fill']) {
    await check(mode, async ({ root }) => {
      startInventory(root)
      if (mode === 'fill') root.session.append('user/message', { source: { kind: 'session-fill' } })
      truncated(root, mode === 'fill' ? 'max-tokens' : mode)
      await delay(10)
      assert.deepEqual(notices(root), [], mode)
    })
  }
  for (const name of ['disabled', 'manual-only', 'child']) {
    await check(name, async ({ root, state, limit, manual }) => {
      if (name === 'child') root.session.header.origin = 'subagent'
      startInventory(root)
      await limit()
      await limit(root, contextFailure)
      assert.equal(state.retry, 2)
      truncated(root)
      await delay(10)
      assert.deepEqual(notices(root), [])
      assert.equal(state.creates, 0)
      if (name === 'manual-only') {
        await manual()
        await wait(() => phase(root) === 'succeeded', root)
      }
    }, { disabledSessionIds: ['disabled'], autoHandoff: name !== 'manual-only' })
  }
  const retry = { commandId: 'cmd-1', name: 'handoff', args: ' ', source: { kind: 'user' } }
  const run = changes => ['command/run', { ...retry, commandId: 'previous', args: '', ...changes }]
  const done = ['command/done', { commandId: 'previous', kind: 'success' }]
  for (const [allowed, ...history] of [
    [true, run(), done], // The command was acknowledged before its detached delivery failed.
    [false, run({ name: 'clear' }), done],
    [false, run({ args: 'change the task' }), done],
    [false, run()],
    [false, done],
    [false, ['user/message', user('late', 'Stop')]],
  ]) {
    await check('wrong-model', async ({ root, state, limit, manual, archived, prompts }) => {
      startInventory(root)
      state.updateTitle = true
      await limit(root, contextFailure)
      root.session.append('turn/end', { turn: 1, reason: { kind: 'error', error: contextFailure } })
      await wait(() => phase(root) === 'failed', root)
      const { stage, target, requestId } = last(root).record
      assert.equal(stage, 'created')
      assert.equal(state.target.session.seq, 0)
      state.target.model.current = () => model
      const previous = last(root)
      for (const event of history) root.session.append(...event)
      root.session.append('command/run', retry)
      const result = await manual(root, retry.args)
      assert.equal(result.kind, 'success')
      root.session.append('command/done', { commandId: retry.commandId, ...result })
      await wait(() => last(root) !== previous && phase(root) !== 'pending', root)
      assert.equal(state.creates, 1)
      assert.equal(phase(root), allowed ? 'succeeded' : 'failed')
      assert.equal(prompts.length, allowed ? 1 : 0)
      if (allowed) {
        assert.equal(prompts[0].sessionId, target)
        assert.equal(prompts[0].requestId, requestId)
        await wait(() => archived.length === 1, root)
      }
      assert.deepEqual(archived, allowed ? [root.id] : [])
    })
  }
  for (const name of ['wrong-id', 'wrong-cwd', 'wrong-preset', 'wrong-model', 'inherited', 'busy', 'late', 'failed-start']) {
    await check(name, async ({ root, state, manual, archived, prompts }) => {
      await manual()
      await wait(() => phase(root) === 'failed', root)
      assert.equal(state.creates, 1)
      assert.equal(prompts.length, name === 'failed-start' ? 1 : 0)
      assert.deepEqual(archived, [])
      if (name === 'failed-start') {
        assert.equal((await manual(state.target)).kind, 'error')
        await manual()
        await delay(20)
        assert.equal(state.creates, 1)
        assert.equal(prompts.length, 1)
      }
    })
  }
  for (const change of ['cwd', 'workspace', 'model', 'source']) {
    await check('asleep', async ({ root, state, manual, start, stop, archived, prompts }) => {
      await manual()
      await wait(() => last(root)?.record?.stage === 'queued', root)
      stop()
      const target = state.target
      if (change === 'cwd') target.session.header.cwd = tmp
      if (change === 'workspace') state.moved = target.id
      if (change === 'model') target.model.current = () => ({ ...model, model: 'other' })
      if (change === 'source') root.session.append('user/message', user('late', 'Pause the task'))
      await start()
      await wait(() => phase(root) !== 'pending', root)
      assert.equal(phase(root), 'failed', `must not wake a changed ${change}`)
      assert.equal(target.inbox.nextTurn.length, 1)
      assert.equal(prompts.length, 1)
      assert.deepEqual(archived, [])
      if (change !== 'source') {
        target.session.header.cwd = cwd
        state.moved = undefined
        target.model.current = () => model
        await manual(root, '')
        await wait(() => phase(root) === 'succeeded', root)
        assert.equal(target.inbox.nextTurn.length, 0)
        assert.equal(prompts.length, 1, 'wake the original receipt without resubmitting it')
      }
    })
  }
  for (const name of ['lost-create', 'lost-prompt', 'stop-create', 'stop-prompt', 'queued', 'asleep', 'no-admission']) {
    await check(name, async ({ root, state, manual, start, stop, archived, prompts, reply }) => {
      await manual()
      if (name.startsWith('stop-')) {
        await wait(() => state.creates === 1 && (name === 'stop-create' || prompts.length === 1), root)
        await delay(15)
        state.mode = 'resume'
        await start()
      } else if (name === 'queued' || name === 'asleep') {
        await wait(() => last(root)?.record?.stage === 'queued', root)
        assert.equal(phase(root), 'pending')
        assert.deepEqual(archived, [])
        stop()
        await start()
        if (name === 'queued') {
          await delay(20)
          assert.deepEqual(archived, [])
          reply(state.target)
        }
      } else if (name === 'no-admission') {
        await wait(() => phase(root) === 'failed', root)
        state.mode = 'resume'
        state.unknown = true
        await manual()
        await delay(20)
        assert.equal(prompts.length, 0)
        state.unknown = false
        await manual()
      }
      await wait(() => phase(root) === 'succeeded' && archived.length === 1, root)
      assert.equal(state.creates, 1)
      assert.equal(prompts.length, 1)
    })
  }
  for (const status of ['pending', 'consumed', 'claimed', 'removed']) {
    await check('upstream-' + status, async ({ root, manual, prompts, archived, emit, limit }) => {
      const report = { id: 'report', role: 'user', content: text('Parser: verified 42 records'),
        source: { kind: 'session-handoff-result', source: 'original', requestId: 'handoff-1', key: 'bg-handoff-1' } }
      root.session.append('agent/inbox/spliced', { inserted: [report] })
      if (status === 'pending') root.inbox.nextStep.push(report)
      if (status === 'consumed') root.session.append('user/message', report)
      if (status === 'claimed') {
        root.session.append('turn/start', { turn: 1 })
        emit('agent/inbox/claimed', { agent: root, turn: 1, message: report })
        await limit()
        root.session.append('turn/end', { turn: 1, reason: { kind: 'error', error: failure } })
      } else await manual()
      await wait(() => phase(root) === 'succeeded', root)
      const prompt = prompts[0].content[0].text
      assert.equal(prompt.split('Parser: verified 42 records').length, status === 'removed' ? 1 : 2, 'carry only received results, once')
      assert.doesNotMatch(prompt, /(?:initial input|verified claim|failed turn).*Parser/)
      if (status === 'pending') {
        assert.deepEqual(root.inbox.nextStep, [report])
        assert.deepEqual(archived, [])
      }
    })
  }
  await check('chain', async ({ root, state, manual, prompts, tools, settings }) => {
    const long = 'x'.repeat(16000) + 'MIDDLE_PROOF' + 'z'.repeat(16000) + 'TAIL_PROOF'
    root.session.append('user/message', user('task', 'Never publish. Reconcile inventory.'))
    root.session.append('user/message', user('change', 'Correction: use JSON only.'))
    root.session.append('tool/call', { name: 'read', callId: 'read-1' })
    root.session.append('tool/result', { message: { toolCallId: 'read-1', isError: false, content: text(long) } })
    root.session.append('user/message', { ...user('attachment', 'see file'), content: [...text('see file'), { type: 'file' }] })
    let agent = root
    for (let hop = 0; hop < 10; hop++) {
      state.source = agent
      await manual(agent)
      await wait(() => phase(agent) === 'succeeded', agent)
      agent = state.target
    }
    assert.equal(prompts.length, 10)
    assert.equal(state.creates, 10)
    const read = args => tools.get('session_handoff_read').execute({ sessionId: root.id, ...args }, { agent, signal }).then(JSON.parse)
    const facts = [[0, 'Never publish.'], [0, 'Reconcile inventory.'], [1, 'Correction: use JSON only.'], [3, 'MIDDLE_PROOF', 16000], [3, 'TAIL_PROOF', 32000]]
    const missing = facts.filter(([, fact]) => !prompts[0].content[0].text.includes(fact))
    assert.equal(missing.length, 1)
    for (const [seq, fact, offset] of facts) assert.ok((await read({ seq, offset })).text.includes(fact))
    assert.equal((await read({ seq: 1, before: 1, after: 1 })).context.length, 2)
    assert.match((await read({ seq: 4 })).attachment, /Not transferred/)
    await assert.rejects(read({ seq: last(root).record.sourceEndExclusive }), /range/)
    await assert.rejects(read({ seq: 0, before: 1 }), /range/)
    await assert.rejects(read({ sessionId: 'unrelated', seq: 0 }), /verified handoff chain/)
    state.moved = root.id
    await assert.rejects(read({ seq: 0 }), /access denied/)
    state.moved = undefined
    settings.disabledSessionIds = [root.id]
    await assert.rejects(read({ seq: 0 }), /access denied/)
    settings.disabledSessionIds = []
    state.missing = root.id
    await assert.rejects(read({ seq: 0 }), /unavailable/)
    state.missing = undefined
    agent.events.find(e => e.type === 'user/message').data.content[0].text += 'modified'
    await assert.rejects(read({ seq: 0 }), /Unverified/)
    console.log('Ten hops: first prompt missing ' + missing.length + '/' + facts.length + ', unavailable after lookup 0/' + facts.length)
  }, { autoArchiveOldSession: false })
  console.log('recovery-selftest: ok')
} finally {
  assert.equal(dirname(cwd), tmp)
  await rm(cwd, { recursive: true, force: true })
}
