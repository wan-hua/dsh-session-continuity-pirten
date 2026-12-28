import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'

/** Exercise the live-Agent handoff lifecycle against the selftest Host fixture. */
export async function runHandoffLifecycleSelftest({ tool, sessionController, session, temp, eventHandlers, state, updateSettings, defaults }) {
  let releaseIdle
  let created
  const createdPromise = new Promise(resolve => { created = resolve })
  let rollbackCreated
  const rollbackCreatedPromise = new Promise(resolve => { rollbackCreated = resolve })
  let createCount = 0
  const createdIds = []
  let prompted
  const promptedPromise = new Promise(resolve => { prompted = resolve })
  let succeeded
  const succeededPromise = new Promise(resolve => { succeeded = resolve })
  const create = sessionController.create
  const prompt = sessionController.prompt
  sessionController.create = async request => {
    const result = await create(request)
    createCount += 1
    createdIds.push(result.sessionId)
    if (createCount === 1) created(result)
    if (createCount === 2) rollbackCreated(result)
    return result
  }
  sessionController.prompt = async (...args) => {
    const result = await prompt(...args)
    prompted(result)
    return result
  }

  const explicit = { id: 'explicit-user-message', role: 'user', source: { kind: 'user' } }
  const automation = { id: 'unfinished-tool-message', role: 'assistant', source: { kind: 'tool' } }
  const removed = []
  const source = {
    ...session, id: 'live-handoff-lifecycle', header: { ...session.header, cwd: temp },
    append(_event, data) { if (data.source?.status === 'succeeded') succeeded() },
  }
  const agent = {
    session: source, status: 'running',
    inbox: { nextStep: [explicit], nextTurn: [automation], hasPending: false, remove(id) { removed.push(id) } },
    cancel(options) { assert.deepEqual(options, { kind: 'hook', reason: 'session_handoff' }) },
    whenIdle() { return new Promise(resolve => { releaseIdle = resolve }) },
  }
  const execute = () => tool.execute(
    { summary: 'live lifecycle', nextPrompt: 'continue live lifecycle', forceNew: true },
    { agent, signal: new AbortController().signal, concludeTurn() {} },
  )
  const pending = await execute()
  assert.deepEqual(Object.keys(pending).sort(), ['message', 'status'])
  assert.equal(pending.status, 'pending')
  await setImmediate()
  assert.equal(typeof releaseIdle, 'function', 'wait for Agent idle before creating continuation')
  releaseIdle()
  await createdPromise
  await promptedPromise
  await succeededPromise
  assert.deepEqual(removed, [automation.id], 'discard automation but preserve explicit user input')
  assert.ok(agent.inbox.nextStep.includes(explicit), 'explicit message remains queued')
  await assert.rejects(execute(), /already handed off/, 'a parked Session cannot hand off twice')

  // index.js registers the handoff gate/fallback before session-fill installs
  // its own listeners on the same events; take the handoff ones by order.
  const preStep = eventHandlers.get('agent/pre-step')?.[0]
  const stopping = eventHandlers.get('agent/turn-stopping')?.[0]
  assert.equal(typeof preStep, 'function')
  assert.equal(typeof stopping, 'function')
  const beforeCancelled = createdCountValue()
  const cancelledSession = { ...session, id: 'cancelled-wrap-up', header: { ...session.header, cwd: temp } }
  const cancelled = new AbortController()
  updateSettings({ turnsThreshold: 20, autoHandoff: true })
  state.turn = 30
  const cancelledAgent = { session: cancelledSession, status: 'idle', send() {} }
  assert.deepEqual(await preStep({ agent: cancelledAgent, messages: [], signal: cancelled.signal }, async () => ({ kind: 'enter' })), { kind: 'enter' })
  cancelled.abort()
  state.turn = 1
  stopping({ agent: cancelledAgent, signal: new AbortController().signal })
  await setImmediate()
  assert.equal(createdCountValue(), beforeCancelled, 'cancelled wrap-up latch does not trigger a later handoff')

  const rollbackSession = { ...session, id: 'context-rollback-wrap-up', header: { ...session.header, cwd: temp } }
  const rollbackAgent = { session: rollbackSession, status: 'idle', send() {} }
  state.turn = 30
  assert.deepEqual(await preStep({ agent: rollbackAgent, messages: [], signal: new AbortController().signal }, async () => ({ kind: 'enter' })), { kind: 'enter' })
  state.turn = 1
  stopping({ agent: rollbackAgent, signal: new AbortController().signal })
  await createdForRollback()
  updateSettings(defaults)
  state.turn = 22

  sessionController.create = create
  sessionController.prompt = prompt

  function createdCountValue() { return createdIds.length }
  async function createdForRollback() {
    return Promise.race([rollbackCreatedPromise, new Promise((_, reject) =>
      setTimeout(() => reject(new Error('context rollback did not start the fallback handoff')), 3000))])
  }
}
