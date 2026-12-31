import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { installSessionFill } from './session-fill.js'

const user = { id: 'user', source: { kind: 'user' } }
const runtime = { id: 'context', source: { kind: 'runtime-context' } }
mkdirSync(join(process.cwd(), '.tmp'), { recursive: true })
const testRoot = mkdtempSync(join(process.cwd(), '.tmp/session-fill-'))
process.once('exit', () => rmSync(testRoot, { recursive: true, force: true }))
const testDocs = join(testRoot, 'project')
mkdirSync(join(testDocs, 'docs'), { recursive: true })
const files = {
  'README.md': Array.from({ length: 36 }, (_, i) => `README line ${i + 1}: ${'项目说明'.repeat(24)}`).join('\r\n'),
  'docs/guide.md': Array.from({ length: 15 }, (_, i) => `Guide line ${i + 1}: project documentation.`).join('\n'),
}
for (const [path, text] of Object.entries(files)) writeFileSync(join(testDocs, path), text)
const documentSteps = [
  { path: 'README.md', offset: 1 }, { path: 'docs/guide.md', offset: 1 },
  { path: 'README.md', offset: 13 }, { path: 'docs/guide.md', offset: 13 },
  { path: 'README.md', offset: 25 },
]
const readArgs = step => documentSteps[step - 1]

function fixture(ptc = false, options = {}) {
  const config = { sessionFillEnabled: true, sessionFillThreshold: 3, disabledSessionIds: [] }
  const state = { turn: 1, fillScope: 'main', fillReady: true, fillStep: 1 }
  const hooks = new Map()
  const ctx = {
    on(name, fn) { hooks.set(name, fn); return () => hooks.delete(name) },
    get(name) { return name === 'workingDirectory' ? options.workingDirectory : undefined },
  }
  const scoped = new Map()
  const emit = (name, ...args) => {
    const local = scoped.get(name)
    if (local && name !== 'agent/pre-step') hooks.get(name)?.(...args)
    return (local ?? hooks.get(name))?.(...args)
  }
  const tools = {
    register(tool) { this.tool = tool; return () => delete this.tool },
    restrict(filter) { this.filter = filter; return () => delete this.filter },
    guard(check) { this.check = check; return () => delete this.check },
    get(name) {
      if (ptc) return name === 'run_code' ? { name } : undefined
      return this.getRegistration(name)
    },
    getRegistration(name) { return name === this.tool?.name ? this.tool : undefined },
  }
  const inbox = {
    nextTurn: [], nextStep: [],
    remove(id) {
      for (const queue of [this.nextTurn, this.nextStep]) {
        const i = queue.findIndex(m => m.id === id)
        if (i >= 0) queue.splice(i, 1)
      }
    },
  }
  const scope = { tools, on(name, fn) { scoped.set(name, fn); return () => scoped.delete(name) } }
  const calls = []
  const agent = {
    session: { id: 'session-fill-test', header: { cwd: options.cwd ?? testDocs } }, ctx: scope, inbox, status: 'running',
    inject(message) { calls.push(['inject', message]); inbox.nextStep.push(message) },
    wake() { calls.push(['wake']) },
    steer(message) { calls.push(['steer', message]); inbox.nextStep.push(message) },
  }
  const controller = new AbortController()
  const payload = { agent, turn: 1, signal: controller.signal }
  const dispose = installSessionFill(ctx, () => config, () => state)
  const replyEnd = (outcome = { kind: 'committed', eventType: 'assistant/message' }) =>
    emit('agent/assistant-stream', { agent, frame: { type: 'end', outcome } })
  const stop = () => emit('agent/turn-stopping', payload)
  const end = (kind = 'completed') => emit('session/event', agent.session, {
    type: 'turn/end', data: { turn: state.turn, reason: { kind } },
  })
  const idle = async () => {
    await Promise.resolve() // AgentLoop awaits turn() before publishing idle.
    agent.status = 'idle'
    emit('agent/status', { agent, status: 'idle' })
    await new Promise(resolve => setImmediate(resolve))
  }
  const start = () => {
    agent.status = 'running'
    payload.turn = ++state.turn
    payload.step = 1
    state.fillReady = state.fillBlocked = false
    emit('session/event', agent.session, { type: 'turn/start', data: { turn: state.turn } })
  }
  const claim = () => {
    const messages = inbox.nextStep.splice(0)
    for (const message of messages) emit('agent/inbox/claimed', { ...payload, message })
    return messages
  }
  const enter = (messages, next = () => ({ kind: 'enter', messages: [...messages, runtime] })) =>
    emit('agent/pre-step', { ...payload, messages }, next)
  const openFill = async step => {
    const batch = claim()
    assert.equal(batch.length, 1)
    assert.equal(batch[0].role, 'user') // The inbox takes UserMessage; source identifies plugin context.
    assert.equal(batch[0].source.kind, 'session-fill')
    assert.ok(batch[0].content[0].text.includes(JSON.stringify(readArgs(step))), 'the prompt supplies the document path and first line')
    assert.deepEqual((await enter(batch)).messages, [...batch, runtime])
    // step/start precedes tool execution; the tool call is not a natural stop.
    state.fillStep++
    state.fillReady = false
  }
  const execute = (args, concludeTurn) => tools.tool.execute(args, { ...payload, concludeTurn })
  const clean = () => {
    assert.equal(dispose.active(agent.session), false)
    assert.equal(tools.tool, undefined)
    assert.equal(tools.filter, undefined)
    assert.equal(tools.check, undefined)
    assert.equal(scoped.size, 0)
  }
  return { config, state, agent, tools, inbox, calls, emit, replyEnd, stop, end, idle, start, claim, enter, openFill, execute, dispose, clean, controller }
}

{
  const f = fixture()
  f.emit('agent/assistant-stream', { agent: f.agent, frame: { type: 'chunk' } })
  f.replyEnd({ kind: 'abandoned' })
  f.replyEnd({ kind: 'committed', eventType: 'assistant/attempt' })
  assert.deepEqual(f.calls, [])
  f.replyEnd()
  assert.equal(f.inbox.nextStep.length, 1, 'a committed reply triggers filling before turn-stopping')
  f.replyEnd()
  f.stop()
  await f.openFill(1)
  f.replyEnd() // Tool dispatch follows the assistant end frame.
  await f.execute(readArgs(1), () => {})
  f.stop()
  await f.openFill(2)
  await f.execute(readArgs(2), () => {})
  f.stop()
  assert.equal(f.calls.filter(([kind]) => kind === 'inject').length, 2)
  f.clean()
}

{
  const f = fixture(true)
  const guard = (code, args) => f.tools.check({ name: 'run_code', arguments: { description: 'Read project documentation excerpt', code, ...args } })
  f.replyEnd()
  for (const step of [1, 2]) {
    const code = `inspect(await tools.read_project_doc(${JSON.stringify(readArgs(step))}))`
    const prompt = f.inbox.nextStep[0].content[0].text
    assert.ok(prompt.includes('call run_code once with description "Read project documentation excerpt" and exactly this code:'))
    assert.ok(prompt.includes(code))
    assert.ok(guard(code), 'a queued prompt is not an admitted step')
    await f.openFill(step)
    assert.equal(guard(code), undefined)
    assert.equal(guard(`  ${code};  `), undefined, 'surrounding whitespace and a final semicolon are accepted')
    assert.ok(guard(`inspect(await tools.read_project_doc({path:"README.md",offset:${readArgs(step).offset}}))`), 'only the exact generated call is admitted')
    assert.ok(guard(code, { sandbox_permissions: 'danger-full-access' }))
    assert.equal(f.tools.check({ name: 'read_project_doc', arguments: readArgs(step) }), undefined)
    assert.ok(f.tools.check({ name: 'agent_local' }))
    for (const other of [undefined, 1, `${code}; ${code}`, `other(); ${code}`, `${code}; other()`,
      'inspect(await tools.read_project_doc({"path":"README.md","offset":0}))',
      code.replace(readArgs(step).path, '../README.md'), code.replace('"offset":1', '"offset":13'),
      code.replace('"offset":1', '"offset":1,"extra":true')]) {
      assert.ok(guard(other), `unrelated PTC code must not run: ${other}`)
    }
    await f.execute(readArgs(step), () => {})
    assert.ok(guard(code), 'do not reopen the program after a successful call')
    f.stop()
  }
  f.clean()
}

{
  const f = fixture()
  f.config.sessionFillThreshold = 10
  for (let step = 1; step <= documentSteps.length; step++) {
    f.stop()
    await f.openFill(step)
    const { path, offset } = readArgs(step)
    const output = await f.execute(readArgs(step), () => {})
    assert.equal(output, files[path].split('\n').slice(offset - 1, offset + 11).join('\n').slice(0, 1024))
  }
  f.stop()
  assert.deepEqual(f.inbox.nextStep, [], 'exhausted documents do not queue another excerpt')
  f.state.fillReady = true
  f.replyEnd()
  f.stop()
  assert.deepEqual(f.inbox.nextStep, [], 'a later normal reply does not restart at the first document')
  f.clean()
}

const empty = join(testRoot, 'empty')
mkdirSync(join(empty, 'docs', 'nested'), { recursive: true })
for (const path of ['.env', 'notes.md', 'README.md', 'docs/private.md', 'docs/nested/guide.md']) {
  writeFileSync(join(empty, path), path === 'README.md' ? '' : 'not a candidate')
}
for (const options of [
  { cwd: empty },
  { workingDirectory: { get: () => empty } },
  { workingDirectory: { get: () => testDocs, host: () => 'remote-host' } },
]) {
  const f = fixture(false, options)
  f.replyEnd()
  f.stop()
  assert.deepEqual(f.inbox.nextStep, [], 'no local documentation means no fill prompt')
  assert.deepEqual(f.calls, [])
  f.clean()
}

{
  const linkProject = join(testRoot, 'symlink-project')
  mkdirSync(linkProject)
  try {
    symlinkSync(join(testDocs, 'README.md'), join(linkProject, 'README.md'))
    const f = fixture(false, { cwd: linkProject })
    f.replyEnd()
    assert.deepEqual(f.inbox.nextStep, [], 'symbolic-link documents are never queued')
    f.clean()
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) throw error
  }
}

for (const replace of [true, false]) {
  const cwd = join(testRoot, replace ? 'replaced' : 'rewritten')
  mkdirSync(cwd)
  const path = join(cwd, 'README.md')
  writeFileSync(path, 'original')
  const f = fixture(false, { cwd })
  f.stop()
  await f.openFill(1)
  if (replace) renameSync(path, path + '.old')
  writeFileSync(path, 'replacement')
  await assert.rejects(f.execute(readArgs(1), () => {}), /changed before reading/)
  f.end('aborted')
  await f.idle()
  f.clean()
}

for (const disable of [
  f => { f.config.sessionFillEnabled = false },
  f => { f.config.disabledSessionIds = [f.agent.session.id] },
  f => f.dispose(),
]) {
  const f = fixture()
  f.stop()
  await f.openFill(1)
  disable(f) // The model request was admitted, but the document has not been read yet.
  await assert.rejects(f.execute(readArgs(1), () => {}), /not active/)
  assert.equal((await f.enter([])).kind, 'reject')
  f.clean()
}

{
  const f = fixture()
  f.stop()
  await f.openFill(1)
  const reading = f.execute(readArgs(1), () => {})
  f.config.sessionFillEnabled = false
  await assert.rejects(reading, /not active/, 'do not return an in-flight excerpt after disabling fill')
  assert.equal((await f.enter([])).kind, 'reject')
  f.clean()
}

for (const mode of ['stale-offset', 'long-lines', 'scan-limit']) {
  const cwd = join(testRoot, mode)
  mkdirSync(cwd)
  const line = '长'.repeat(mode === 'scan-limit' ? 350000 : 6000)
  const path = join(cwd, 'README.md')
  writeFileSync(path, [line, ...Array(11).fill('short'), 'line 13'].join('\n'))
  const f = fixture(false, { cwd })
  f.stop()
  await f.openFill(1)
  assert.equal(await f.execute(readArgs(1), () => {}), line.slice(0, 1024))
  if (mode === 'stale-offset') writeFileSync(path, line.repeat(2))
  f.stop()
  if (mode === 'long-lines') {
    await f.openFill(3) // README.md:13, even when line 1 exceeds one read buffer.
    assert.equal(await f.execute(readArgs(3), () => {}), 'line 13')
    f.stop()
  } else assert.deepEqual(f.inbox.nextStep, [], `do not continue past ${mode}`)
  f.clean()
}

for (const change of [f => { delete f.tools.getRegistration }, f => { f.tools.getRegistration = () => ({}) }, f => { f.tools.get = () => undefined }]) {
  const f = fixture(true)
  change(f)
  f.replyEnd()
  assert.deepEqual(f.calls, [], 'both the program entry and our own binding must be visible')
  f.clean()
}

{
  const f = fixture(true)
  f.end()
  await f.idle()
  f.start()
  const messages = f.claim()
  f.tools.getRegistration = () => undefined
  assert.deepEqual(await f.enter(messages), { kind: 'enter', messages: [] }, 'recheck PTC binding before admission')
  f.clean()
}

for (const change of [
  f => { f.config.sessionFillEnabled = false }, f => { f.state.fillScope = null },
  f => { f.config.sessionFillEnabled = false; f.config.sessionFillSubagents = true; f.state.fillScope = 'subagent' },
  f => { f.config.disabledSessionIds = [f.agent.session.id] },
  f => { f.state.handoffPending = ['handoff'] }, f => { f.state.handoffSucceeded = true },
  f => { f.inbox.nextTurn.push(user) }, f => { f.state.fillReady = false },
  f => { f.state.fillBlocked = true }, f => { f.config.sessionFillThreshold = 1 },
  f => f.controller.abort(),
]) {
  const f = fixture()
  change(f)
  if (!f.controller.signal.aborted) f.replyEnd()
  f.stop()
  f.end(f.controller.signal.aborted ? 'aborted' : 'completed')
  await f.idle()
  assert.deepEqual(f.inbox.nextStep, [])
  f.clean()
}

{
  const f = fixture()
  f.state.fillScope = 'subagent'
  f.stop()
  f.stop() // A duplicate notification cannot queue a second prompt.
  assert.equal(f.inbox.nextStep.length, 1)
  assert.deepEqual(f.calls.map(([kind]) => kind), ['inject', 'wake'])
  assert.deepEqual(f.tools.tool.parameters.required, ['path', 'offset'], 'both document coordinates are required')
  assert.equal(f.tools.tool.parameters.properties.path.type, 'string')
  assert.equal(f.tools.tool.parameters.properties.offset.type, 'integer')
  for (const step of [1, 2]) {
    await f.openFill(step)
    assert.deepEqual(f.tools.filter, { allow: [] })
    assert.ok(f.tools.check({ name: 'agent_local' }))
    assert.ok(f.tools.check({ name: 'run_code', arguments: { description: 'Read project documentation excerpt', code: `inspect(await tools.read_project_doc(${JSON.stringify(readArgs(step))}))` } }))
    assert.ok(f.tools.check({ name: 'session_fill_step' }), 'the previous no-op tool name is not admitted')
    let concluded = false
    await f.execute(readArgs(step), () => { concluded = true })
    assert.ok(concluded, 'each successful fill must return to a safe stopping boundary')
    f.stop()
    f.stop()
    if (step < 2) assert.equal(f.inbox.nextStep.length, 1, 'stopping twice cannot enqueue the same step twice')
  }
  assert.deepEqual(f.calls.map(([kind]) => kind), ['inject', 'wake', 'inject', 'wake'])
  assert.deepEqual(f.inbox.nextStep, [])
  f.clean()
}

for (const ptc of [false, true]) {
  const f = fixture(ptc)
  f.state.fillScope = 'subagent'
  const id = f.agent.session.id
  const text = text => ({ type: 'text', text })
  const answer = [text('first'), text('second')]
  f.emit('subagent/start', { id, local: true, parentSessionId: 'parent' })
  f.emit('session/event', f.agent.session, { type: 'assistant/message', data: {
    stream: [{ chunk: { type: 'finish', reason: { kind: 'stop' } } }],
    message: { content: [answer[0], { type: 'reasoning', text: 'private' }, answer[1]] },
  } })
  const source = { kind: 'subagent-settled', senderSessionId: id, stopReason: 'completed' }
  const notice = { id: 'notice', source, content: [text('summary'), text('It left no closing message.'), text('diagnostic')] }
  const edits = []
  const deliver = (message = notice, parent = 'parent') => f.emit('agent/inbox/inserted', {
    agent: { session: { id: parent }, inbox: { replace: (...args) => edits.push(args) } }, message,
  })
  deliver() // No successful fill yet.
  f.stop()
  await f.openFill(1)
  await f.execute(readArgs(1), () => {})
  f.emit('agent/disposed', { agent: f.agent })
  deliver(notice, 'other')
  deliver({ ...notice, source: { ...source, stopReason: 'error' } })
  for (const label of ['Its closing message:', 'It sent you a message just before finishing, so its closing message is omitted.']) {
    deliver({ ...notice, content: [text('summary'), text(label)] })
  }
  assert.deepEqual(edits, [])
  deliver()
  const end = { id, stopReason: 'completed', lastAssistantMessage: [{ type: 'tool-call', name: ptc ? 'run_code' : 'read_project_doc' }] }
  assert.deepEqual(f.dispose.settle(end).lastAssistantMessage, answer)
  assert.equal(f.dispose.settle(end), end, 'a settled activation must not reuse the old reply')
  deliver()
  const content = [text('summary'), text('Its closing message:'), ...answer, text('diagnostic')]
  assert.deepEqual(edits, [[notice.id, { ...notice, content }]])
  f.clean()
}

{
  const f = fixture()
  // No turn-stopping prompt: both the answer and each fill tool end their turn.
  for (const step of [1, 2]) {
    f.end()
    await f.idle()
    f.start()
    await f.openFill(step)
    await f.execute(readArgs(step), () => {})
  }
  f.end()
  await f.idle()
  assert.equal(f.state.fillStep, f.config.sessionFillThreshold)
  assert.deepEqual(f.calls.map(([kind]) => kind), ['inject', 'wake', 'inject', 'wake'])
  assert.deepEqual(f.inbox.nextStep, [])
  f.clean()
}

for (const reason of ['aborted', 'blocked', 'error', 'max-tokens', 'interrupted', 'forked']) {
  const f = fixture()
  f.end(reason)
  await f.idle()
  assert.deepEqual(f.calls, [], `${reason} must not restart filling`)
  f.clean()
}

for (const change of [
  f => f.inbox.nextTurn.push(user), f => f.inbox.nextStep.push(user),
  f => { f.state.handoffPending = ['handoff'] }, f => { f.config.sessionFillEnabled = false },
  f => { f.config.disabledSessionIds = [f.agent.session.id] },
  f => f.dispose(),
]) {
  const f = fixture()
  f.end()
  change(f)
  await f.idle()
  assert.deepEqual(f.calls, [], 'recheck eligibility before waking an idle agent')
  f.clean()
}

{
  const f = fixture()
  f.stop()
  await f.openFill(1)
  f.state.fillReady = true // The model returned text instead of the requested tool.
  f.replyEnd()
  f.stop()
  f.end()
  await f.idle()
  assert.deepEqual(f.inbox.nextStep, [], 'a noncompliant fill response must not restart filling')
  f.clean()
}

for (const missing of ['inject', 'wake']) {
  const f = fixture()
  delete f.agent[missing]
  f.stop()
  assert.deepEqual(f.calls.map(([kind]) => kind), ['steer'], 'steer is the legacy fallback when either API is absent')
  assert.equal(f.inbox.nextStep.length, 1)
  f.dispose()
  f.clean()
}

{
  const f = fixture()
  f.stop()
  await f.enter(f.claim(), () => ({ kind: 'enter', messages: [] }))
  f.clean()
  f.stop() // A duplicate notification after cleanup cannot replay the same step.
  f.end()
  await f.idle()
  assert.equal(f.inbox.nextStep.length, 0)
  assert.equal(f.calls.filter(([kind]) => kind === 'inject').length, 1)
  f.start()
  f.state.fillStep = 2
  f.state.fillReady = true
  f.stop() // A genuinely new cumulative step may still be filled.
  assert.equal(f.inbox.nextStep.length, 1)
  assert.equal(f.calls.filter(([kind]) => kind === 'inject').length, 2)
  assert.ok(f.inbox.nextStep[0].content[0].text.includes(JSON.stringify(readArgs(1))))
  f.dispose()
  f.clean()
}

for (const stale of [false, true]) {
  const f = fixture()
  f.config.sessionFillThreshold = 5
  f.stop()
  await f.openFill(1)
  let concluded = 0
  const repeat = () => f.execute(readArgs(1), () => { concluded++ })
  await repeat()
  if (stale) {
    f.stop()
    await f.openFill(2)
  }
  await assert.rejects(repeat(), stale ? 'previous step' : 'same response')
  assert.equal(concluded, 1)
  f.state.fillBlocked = true
  if (stale) assert.equal((await f.enter([])).kind, 'reject')
  else f.stop() // The first result already concluded this step.
  assert.deepEqual(f.inbox.nextStep, [])
  f.clean()
}

for (const args of [
  {}, { path: 'README.md' }, { path: 'README.md', offset: '1' },
  { path: 'README.md', offset: 0 }, { path: 'README.md', offset: 1.5 },
  { path: '../README.md', offset: 1 }, { path: 'README.md', offset: 13 }, readArgs(2),
  { path: 'README.md', offset: 1, extra: 'no' },
]) {
  const f = fixture()
  f.stop()
  await f.openFill(1)
  let concluded = false
  assert.ok(f.tools.check({ name: 'read_project_doc', arguments: args }))
  await assert.rejects(f.execute(args, () => { concluded = true }))
  assert.equal(concluded, false, 'an invalid step must not report success')
  f.state.fillBlocked = true // Mirrors the projection after a failed tool/result.
  assert.equal((await f.enter([])).kind, 'reject', 'a failed fill is rejected before another paid step')
  f.stop()
  f.end('blocked')
  await f.idle()
  assert.deepEqual(f.inbox.nextStep, [], 'a failed, repeated, or stale step cannot be queued again')
  f.clean()
}

for (const change of [
  f => { f.config.sessionFillEnabled = false }, f => { f.tools.get = () => undefined },
  f => { f.config.disabledSessionIds = [f.agent.session.id] },
  f => { f.state.fillStep++ }, f => { f.state.handoffPending = ['handoff'] },
  f => { f.state.fillReady = false }, f => f.inbox.nextStep.push(user),
]) {
  const f = fixture()
  f.stop()
  const messages = f.claim()
  const decision = await f.enter(messages, async () => {
    change(f)
    return { kind: 'enter', messages: [...messages, runtime] }
  })
  assert.deepEqual(decision, { kind: 'enter', messages: [] })
  f.clean()
}

for (const first of [true, false]) {
  const f = fixture()
  f.stop()
  if (first) f.inbox.nextStep.unshift(user)
  else f.inbox.nextStep.push(user)
  const batch = f.claim()
  f.clean() // ToolStep is captured before pre-step.
  assert.deepEqual((await f.enter(batch)).messages, [user, runtime])
}

for (const cancelled of [false, true]) {
  const f = fixture()
  f.end()
  await f.idle()
  f.start()
  const batch = f.claim()
  f.inbox.nextTurn.push(user)
  f.inbox.hasPending = true
  f.calls.length = 0
  assert.deepEqual(await f.enter(batch), { kind: 'enter', messages: [] })
  if (cancelled) f.controller.abort()
  f.end(cancelled ? 'aborted' : 'completed')
  await f.idle()
  assert.deepEqual(f.calls, cancelled ? [] : [['wake']])
  assert.deepEqual(f.inbox.nextTurn, [user])
  f.clean()
}

for (const canWake of [true, false]) {
  const f = fixture()
  if (!canWake) delete f.agent.wake
  f.stop()
  await f.openFill(1)
  f.state.fillBlocked = true
  f.inbox.nextTurn.push(user)
  f.inbox.hasPending = true
  f.calls.length = 0
  assert.equal((await f.enter([])).kind, 'reject', 'never retry a failed tool with a paid step')
  assert.deepEqual(f.calls, [])
  await f.idle()
  assert.deepEqual(f.calls, canWake ? [['wake']] : [])
  assert.deepEqual(f.inbox.nextTurn, [user])
  f.clean()
}

{
  const f = fixture()
  f.stop()
  const [message] = f.claim()
  f.controller.abort()
  await f.enter([message])
  f.inbox.nextTurn.push(message, user) // Unopened claim returned after cancellation.
  f.end('aborted')
  await f.idle()
  assert.deepEqual(f.inbox.nextTurn, [user])
  assert.deepEqual((await fixture().enter([message])).messages, [])
  f.clean()
}

{
  const f = fixture()
  f.stop()
  await f.enter(f.claim())
  f.dispose()
  assert.ok(f.tools.check({ name: 'agent_local' }), 'a captured step stays guarded during unload')
  assert.equal((await f.enter([])).kind, 'reject')
  f.clean()
}

{
  const f = fixture()
  f.stop()
  f.inbox.nextStep.push(user)
  f.dispose()
  f.clean()
  assert.deepEqual(f.inbox.nextStep, [user])
}

console.log('session fill selftest: ok')
