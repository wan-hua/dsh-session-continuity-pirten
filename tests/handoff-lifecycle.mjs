import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'

/** Exercise the live-Agent handoff lifecycle against the selftest Host fixture. */
export async function runHandoffLifecycleSelftest({ tool, sessionController, session, temp, eventHandlers, state }) {
  let releaseIdle
  let created
  const createdPromise = new Promise(resolve => { created = resolve })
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

  const beforeHighCounters = createdIds.length
  const saved = { turn: state.turn, step: state.step, contextWindow: state.contextWindow, lastInputTokens: state.lastInputTokens, outputTokens: state.outputTokens }
  Object.assign(state, { turn: 1000, step: 10000, contextWindow: 1000000, lastInputTokens: 900000, outputTokens: 100000 })
  const preStepHandlers = eventHandlers.get('agent/pre-step') ?? []
  assert.ok(preStepHandlers.length > 0, 'the real in-flight handoff gate remains installed')
  const passiveAgent = { session: { ...session, id: 'high-local-diagnostics', header: { ...session.header, cwd: temp } }, status: 'idle' }
  for (const handler of preStepHandlers) {
    const decision = await handler({ agent: passiveAgent, messages: [], signal: new AbortController().signal }, async () => ({ kind: 'enter' }))
    assert.equal(decision.kind, 'enter', 'local counters do not reject an ordinary Agent step')
  }
  for (const handler of eventHandlers.get('agent/turn-stopping') ?? []) handler({ agent: passiveAgent, turn: 1000, signal: new AbortController().signal })
  for (const handler of eventHandlers.get('agent/error') ?? []) handler({ agent: passiveAgent, error: new Error('ordinary model error'), signal: new AbortController().signal })
  await setImmediate()
  assert.equal(createdIds.length, beforeHighCounters, 'high local counts and ordinary stop/error events do not hand off')
  Object.assign(state, saved)

  sessionController.create = create
  sessionController.prompt = prompt
}
