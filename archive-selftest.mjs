import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { apply } from './index.js'

const tmp = fileURLToPath(new URL('./.tmp', import.meta.url))
await mkdir(tmp, { recursive: true })
const cwd = await mkdtemp(join(tmp, 'handoff-archive-'))

// DSH 0.4 can publish a turn's Git summary after whenIdle(), during creation.
async function check(id, { change, pending, reject, failTimeline, enabled = true, archive = false } = {}) {
  const events = []
  const archived = []
  const nextTurn = []
  const input = { id: 'late', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'wait' }] }
  let tool, dispose, finish, timer, continuation
  const done = new Promise(resolve => { finish = resolve })
  const session = {
    id, header: { id, cwd }, get seq() { return events.length },
    async readEvents(from, to) { return events.slice(from, to) },
    append(type, data) {
      events.push({ seq: events.length, type, data })
      if (data.source?.kind === 'session-handoff' && data.source.status !== 'pending') finish(data)
    },
  }
  function queueInput() {
    nextTurn.push(input)
    session.append('agent/inbox/spliced', { target: 'next-turn', start: 0, inserted: [input] })
  }
  if (pending === 'before') queueInput()
  const agent = {
    id, session, status: 'running',
    inbox: { nextTurn, nextStep: [], get hasPending() { return nextTurn.length > 0 } },
    cancel() {
      session.append('turn/end', { turn: 1, reason: { kind: 'aborted', reason: { kind: 'hook', reason: 'session_handoff' } } })
      this.status = 'idle'
    },
    async whenIdle() { assert.equal(this.status, 'idle') },
  }
  await apply({
    effect(setup) { dispose = setup() },
    tools: { register(definition) { tool = definition } },
    systemPrompt: { context() {} }, commands: { register() {} }, sessionProjections: { register() {} },
    timeline: failTimeline ? {
      stateOf(s) { return { view: { trees: s === session ? [{ id: 'original' }] : [], annotations: [], reports: [] } } },
      append() { throw new Error('storage failed') },
    } : undefined,
    sessionController: {
      resolveAgent(id) { return { agent: { session: { id } } } },
      create() {
        assert.equal(agent.status, 'idle')
        session.append('workspace/changes', { turn: 1 })
        if (change) session.append(change, change === 'user/message' ? input : {})
        return { sessionId: `${id}-new` }
      },
      prompt(request) {
        continuation = request.content[0].text
        if (pending === 'during') queueInput()
        return { accepted: !reject }
      },
    },
    workspaceRegistry: { async archiveSession(...args) { archived.push(args) } },
  }, { language: 'en', autoArchiveOldSession: enabled, transcript: false })
  try {
    const result = await tool.execute({ summary: id, nextPrompt: 'continue' }, { agent, signal: new AbortController().signal })
    assert.equal(result.status, 'pending')
    const timeout = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`${id}: no terminal notice`)), 3000) })
    const notice = await Promise.race([done, timeout])
    assert.equal(notice.source.status, reject || failTimeline ? 'failed' : 'succeeded', notice.content[0].text)
    if (failTimeline) {
      assert.equal(continuation, undefined)
      assert.match(notice.content[0].text, /timeline-failure-new.*storage failed.*handoff-.*\.md/i)
    }
    await setImmediate()
    assert.deepEqual(archived, archive ? [[id]] : [], id)
    if (archive) assert.doesNotMatch(continuation, /Source changed after the snapshot/)
    if (pending) assert.deepEqual(nextTurn, [input])
  } finally {
    clearTimeout(timer)
    dispose()
  }
}

try {
  await check('workspace-summary', { archive: true })
  await check('new-input', { change: 'user/message' })
  await check('preserved-input', { pending: 'before' })
  await check('queued-input', { pending: 'during' })
  await check('task-edit', { change: 'plugin:timeline/tree' })
  await check('directory-changed', { change: 'workspace-root/change' })
  await check('rejected', { reject: true })
  await check('timeline-failure', { failTimeline: true })
  await check('disabled', { enabled: false })
  console.log('archive-selftest: ok')
} finally {
  assert.equal(dirname(cwd), tmp)
  await rm(cwd, { recursive: true, force: true })
}
