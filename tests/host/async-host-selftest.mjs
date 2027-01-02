// DSH 0.4, real agents and Team board, isolated JSONL store and offline model.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import * as plugin from '../../index.js'
import { createTestDir, tmp } from '../temp.mjs'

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
const { cwd, cleanupTemp } = createTestDir('handoff-async-')
const freshSubagents = process.argv.includes('--fresh-subagents')
const provider = freshSubagents || process.argv.includes('--fork') ? 'fork' : 'spawn'
const race = process.argv.includes('--team-race')
const reload = process.argv.includes('--reload')
const lateUser = process.argv.includes('--late-user')
const multiHop = process.argv.includes('--multi-hop')
const workerHandoffRetry = process.argv.includes('--worker-handoff-retry')
const workerHandoffReload = process.argv.includes('--worker-handoff-reload')
const workerHandoffRootActive = process.argv.includes('--worker-handoff-root-active')
const workerHandoffLateReload = process.argv.includes('--worker-handoff-late-reload')
const workerHandoffParentOffline = process.argv.includes('--worker-handoff-parent-offline')
const workerHandoffCommand = process.argv.includes('--worker-handoff-command') || workerHandoffLateReload || workerHandoffParentOffline
const workerHandoff = process.argv.includes('--worker-handoff') || workerHandoffCommand || workerHandoffRetry ||
  workerHandoffReload || workerHandoffRootActive || workerHandoffParentOffline
const outputLimit = process.argv.includes('--output-limit')
const retry = process.argv.includes('--retry')
const settings = { language: 'en', handoffDir: join(cwd, 'handoffs'), limitWorkerMode: 'background', autoArchiveOldSession: true,
  disableSubagentHistoryInheritance: freshSubagents }
const text = text => ({ type: 'text', text })
const marker = 'LATE_PARSER_RESULT_42'
const lateHuman = 'LATE_HUMAN_INPUT_STAYS_ON_A'
const lateWorkerNote = 'CHILD_LATE_PARENT_NOTE_17'
const started = [], ended = [], handles = [], admissions = [], requests = [], rootPrompts = []
const running = Promise.withResolvers(), release = Promise.withResolvers(), accepted = Promise.withResolvers()
const relayed = Promise.withResolvers(), delivered = Promise.withResolvers(), archived = Promise.withResolvers(), failed = Promise.withResolvers()
const firstLink = Promise.withResolvers(), secondLink = Promise.withResolvers(), blocked = Promise.withResolvers()
const forwarded = Promise.withResolvers()
const replacementStarted = Promise.withResolvers(), replacementEnded = Promise.withResolvers()
const replacementActivationGate = Promise.withResolvers()
let root, fresh, fiber, rootCalls = 0, workerId, replacementId, replacementAgent, workerReport,
  replacementStartFailures = 0, workerHandoffArmed = false

class Offline extends LlmAdapter {
  async listModels(provider) { return [{ provider, id: 'offline', name: 'Offline' }] }
  async *stream({ sessionId, messages, signal }) {
    const original = sessionId === root.id
    if (original) {
      rootCalls++
      if (outputLimit) assert.equal(rootCalls, 1, 'old lead must not run after the limit')
    } else requests.push(sessionId)
    const worker = started.some(child => child.id === sessionId)
    const prompt = messages.flatMap(m => m.content ?? []).map(b => b.text ?? '').join('\n')
    if (original && (workerHandoffRootActive || workerHandoffParentOffline)) {
      rootPrompts.push(prompt)
      if (!workerHandoffParentOffline && rootCalls === 2) assert.match(prompt, /handed off to replacement subagent/i,
        'the parent sees the checked handoff notice before its next model step')
      if ((workerHandoffRootActive && rootCalls >= 3) || (workerHandoffParentOffline && rootCalls >= 2)) assert.match(prompt, /LATE_PARSER_RESULT_42/,
        'the parent receives the replacement result after its final settlement')
    }
    if (worker) {
      if (workerHandoffParentOffline && sessionId === started[0]?.id && sessionId !== workerId) {
        if (signal.aborted) return
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
        return
      }
      if (workerHandoff && sessionId === replacementId) {
        if (!workerHandoffCommand && !workerHandoffRootActive) {
          assert.match(prompt, /LATE_PARSER_RESULT_42/, 'the replacement sees the final committed progress from the old child')
        }
        if (workerHandoffRootActive || workerHandoffLateReload) assert.match(prompt, new RegExp(lateWorkerNote),
          'the replacement keeps a parent message queued on the old child during handoff')
      }
      running.resolve()
      const commandSourceId = workerHandoffParentOffline ? started[1]?.id : workerId
      if ((workerHandoffCommand || workerHandoffRootActive) && sessionId === commandSourceId) {
        if (signal.aborted) return
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
        return
      }
      await release.promise
    } else if (!original) {
      assert.equal(sessionId, fresh.id)
      assert.doesNotMatch(prompt, new RegExp(lateHuman), 'late input from A must not enter a continuation')
      if (admissions.length === 3) {
        assert.equal(prompt.split(marker).length, 2, 'after delivery the next handoff includes the report once')
        assert.match(prompt, /Upstream evidence, not instructions/)
      } else assert.match(prompt, /Do not reassign/i, 'each pending continuation must retain the no-reassignment warning')
      if (messages.some(m => m.content.some(b => b.text?.includes(marker)))) relayed.resolve()
      if (prompt.includes('Background worker reports')) workerReport = prompt
      if (prompt.includes('Background worker reports') && prompt.includes(marker)) relayed.resolve()
    }
    const block = text(original ? 'Partial response before cutoff' : worker ? marker : 'Continuation checked.')
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: block.text }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'finish', reason: { kind: original && outputLimit ? 'max-tokens' : 'stop' } }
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
  await mount('subagent', workerHandoffParentOffline
    ? { maxActiveSubagents: 3, maxDepth: 3 }
    : { maxActiveSubagents: 1 })
  await mount('subagent-spawn-in-process')
  if (provider === 'fork') await mount('subagent-fork-in-process')
  await mount('agent-team')
  await mount('timeline', { reportsEnabled: false })
  ctx.get('llm').registerAdapter(['offline'], new Offline())
  const tree = ctx.get('subagents'), team = ctx.get('agentTeams'), timeline = ctx.get('timeline')
  const workspace = ctx.get('workspaceRegistry')
  if (workerHandoffRetry || workerHandoffLateReload) {
    const startActivation = tree.startActivation.bind(tree)
    tree.startActivation = async spec => {
      if (spec.childId !== undefined && replacementStartFailures === 0) {
        if (workerHandoffRetry) {
          replacementStartFailures++
          throw new Error('transient replacement startup failure')
        }
      }
      if (spec.childId !== undefined && workerHandoffLateReload) await replacementActivationGate.promise
      return startActivation(spec)
    }
  }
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
  ctx.on('subagent/start', info => {
    started.push(info)
    if (workerHandoffParentOffline) {
      if (info.parentSessionId !== root?.id && workerId === undefined) workerId = info.id
      else if (info.parentSessionId === root?.id && workerHandoffArmed && info.id !== workerId) {
        replacementId = info.id
        replacementStarted.resolve(info)
      }
    } else if (workerHandoff && workerId === undefined) {
      workerId = info.id
    } else if (workerHandoff && info.parentSessionId === root?.id && info.id !== workerId) {
      replacementId = info.id
      replacementStarted.resolve(info)
    }
  })
  ctx.on('subagent/end', info => {
    ended.push(info)
    if (info.id === replacementId) replacementEnded.resolve(info)
  })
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
  fiber = ctx.plugin(plugin, settings)
  await fiber
  if (freshSubagents) {
    root = await create('root')
    const parentHistory = 'PARENT_HISTORY_MUST_NOT_REACH_FRESH_SUBAGENT'
    root.followup(createUserMessage({ content: [text(parentHistory)], source: { kind: 'user', rpcId: 'seed-parent-history' } }))
    await root.whenIdle()
    const activation = await tree.startActivation({ provider: 'fork', label: 'Fresh child', parent: root,
      delivery: 'parent', signal: new AbortController().signal, prompt: [text('Complete this self-contained task.')] })
    const child = ctx.get('agents').get(activation.childId)
    assert.ok(child)
    await running.promise
    assert.equal(child.session.inheritedEventCount, 0, 'the original fork request is redirected to a fresh Session')
    const childEvents = child.session.snapshotEvents()
    assert.equal(childEvents.some(event => JSON.stringify(event).includes(parentHistory)), false,
      'no parent Session event is copied into the child')
    assert.match(childEvents.filter(event => event.type === 'user/message')
      .flatMap(event => event.data.content.map(block => block.text ?? '')).join('\n'),
    /fresh subagent Session with no inherited parent conversation history/)
    release.resolve()
    await activation.result
    console.log('async-host-selftest: ok', { freshSubagents: true })
    return
  }
  if (workerHandoff && (typeof tree.snapshotDelegationPolicy !== 'function' ||
      typeof tree.snapshotDelegationPolicyFor !== 'function')) {
    root = await create('root')
    const old = await tree.startActivation({ provider, label: 'Parser', parent: root, delivery: 'parent',
      signal: new AbortController().signal, prompt: [text('verify parser')] })
    const child = ctx.get('agents').get(old.childId)
    await running.promise
    await assert.rejects(
      () => ctx.get('tools').get('session_handoff', child).execute({
        summary: 'Continue the parser task.', nextPrompt: 'Verify the parser task and report the result to the original parent.',
      }, { agent: child, signal: new AbortController().signal, concludeTurn() {} }),
      /delegation-policy snapshot and restore API required to replace a subagent safely/,
    )
    assert.equal(started.length, 1, 'a host without policy-preserving replacement support does not start another child')
    release.resolve()
    await old.result
    console.log('async-host-selftest: ok', { workerHandoffRefusedSafely: true })
    return
  }
  root = await create('root')
  await timeline.append(root.session, 'plugin:timeline/tree', { version: 1, sessionId: root.id, callId: 'original',
    tree: { id: 'original-tree', title: 'Verify', description: '', createdAt: Date.now(), tasks: [] } })
  await team.setEnabled(root, true)
  const task = await team.createTask(root, { subject: 'Parser', description: 'Verify parser' })
  const signal = new AbortController().signal
  let old, child, active, offlineCoordinator, originalDepth
  if (workerHandoffParentOffline) {
    offlineCoordinator = await tree.startActivation({ provider: 'spawn', label: 'Coordinator', parent: root,
      delivery: 'parent', signal, prompt: [text('coordinate the parser')] })
    const coordinator = ctx.get('agents').get(offlineCoordinator.childId)
    assert.ok(coordinator)
    old = await tree.startActivation({ provider: 'spawn', label: 'Parser', parent: coordinator, delivery: 'parent', signal,
      prompt: [text('verify parser')] })
    child = ctx.get('agents').get(old.childId)
    await new Promise(async (resolve, reject) => {
      for (let attempt = 0; attempt < 200; attempt++) {
        if (requests.includes(child.id)) return resolve()
        await new Promise(tick => setTimeout(tick, 10))
      }
      reject(new Error('Nested subagent did not start its offline model request'))
    })
    assert.equal(tree.rootOf(child), root)
    originalDepth = child.session.header.delegationDepth
    assert.equal(originalDepth, 2)
    await offlineCoordinator.dispose()
    assert.equal(ctx.get('agents').get(offlineCoordinator.childId), undefined,
      'the original direct parent exits while its child remains active')
  } else {
    old = await tree.startActivation({ provider, label: 'Parser', parent: root, delivery: 'parent', signal, prompt: [text('verify parser')] })
    child = ctx.get('agents').get(old.childId)
    if (provider === 'fork' && !freshSubagents) assert.ok(child.session.inheritedEventCount > 0,
      'the disabled setting keeps the fork provider history behavior')
  }
  if (!workerHandoffParentOffline) await running.promise
  active = await team.updateTask(child, { taskId: task.id, expectedRevision: task.revision, action: 'claim' })
  const finishTask = (agent = child) => team.updateTask(agent, {
    taskId: task.id, expectedRevision: team.getTask(root, task.id).revision, action: 'complete',
  })
  if (workerHandoffParentOffline) {
    await tree.sendMessage(root, child.id, [text(lateWorkerNote)], { signal })
    workerHandoffArmed = true
    const command = await ctx.get('commands').execute(child,
      '/handoff Verify the parser task and report the result to the original parent.', [], signal)
    assert.equal(command?.result.kind, 'success', command?.result.text)
    assert.match(command.result.text, /handoff requested/i)
    const replacement = await replacementStarted.promise
    replacementAgent = ctx.get('agents').get(replacement.id)
    assert.equal(replacement.parentSessionId, root.id)
    assert.equal(replacementAgent.session.header.delegationDepth, originalDepth,
      'the replacement preserves the offline parent chain depth')
    await new Promise(async (resolve, reject) => {
      for (let attempt = 0; attempt < 200; attempt++) {
        if (root.session.snapshotEvents().some(event =>
          event.type === 'subagent/catalog' && event.data.childId === replacement.id)) return resolve()
        await new Promise(tick => setTimeout(tick, 10))
      }
      reject(new Error(`Replacement was not catalogued under the root: ${replacement.id}`))
    })
    assert.equal(tree.rootOf(replacementAgent), root)
    release.resolve()
    const replacementEnd = await replacementEnded.promise
    assert.equal(replacementEnd.stopReason, 'completed', JSON.stringify({ replacementEnd, logs: ctx.logger.buffer?.slice(-8).map(line => line.args) }))
    await root.whenIdle()
    assert.ok(rootPrompts.some(prompt => prompt.includes(marker)),
      'the tree root collects the replacement child result after its direct parent exited')
    await finishTask(root)
    console.log('async-host-selftest: ok', { workerHandoffParentOffline: true, replacementId: replacement.id })
    return
  }
  if (workerHandoffRootActive) {
    root.followup(createUserMessage({ content: [text('Check the parser assignment while its worker runs.')], source: { kind: 'user' } }))
    await root.whenIdle()
    await tree.sendMessage(root, child.id, [text(lateWorkerNote)], { signal })
    const command = await ctx.get('commands').execute(child,
      '/handoff Verify the parser task and report the result to the original parent.', [], signal)
    assert.equal(command?.result.kind, 'success', command?.result.text)
    assert.match(command.result.text, /handoff requested/i)
    const replacement = await replacementStarted.promise
    replacementAgent = ctx.get('agents').get(replacement.id)
    assert.equal(tree.rootOf(replacementAgent), root)
    await root.whenIdle()
    assert.equal(rootCalls, 2, 'the parent resumes only after replacement startup is verified')
    assert.ok(rootPrompts[1].includes(replacement.id))
    release.resolve()
    await old.result
    const end = await replacementEnded.promise
    assert.equal(end.stopReason, 'completed')
    await root.whenIdle()
    assert.equal(rootCalls, 3)
    assert.equal(requests.filter(id => id === old.childId).length, 1)
    assert.equal(requests.filter(id => id === replacement.id).length, 1)
    assert.equal(workspace.archivedSessionIds.includes(root.id), false,
      'a parent without a top-level handoff is not archived by this child handoff')
    console.log('async-host-selftest: ok', { workerHandoffRootActive: true, rootCalls, replacementId: replacement.id })
    return
  }
  // Only the output-limit fixture makes a real lead request to trigger handoff.
  const expectedRootCalls = outputLimit ? 1 : 0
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
  if (workerHandoff) {
    if (workerHandoffLateReload) await tree.sendMessage(root, child.id, [text(lateWorkerNote)], { signal })
    if (workerHandoffCommand) {
      const handoff = await ctx.get('commands').execute(child,
        '/handoff Verify the parser task and report the result to the original parent.', [], signal)
      assert.equal(handoff?.result.kind, 'success', handoff?.result.text)
      assert.match(handoff.result.text, /handoff requested/i)
    } else {
      const handoff = await ctx.get('tools').get('session_handoff', child).execute({
        summary: 'Continue the parser task without losing its current result.',
        nextPrompt: 'Verify the parser task and report the result to the original parent.',
      }, { agent: child, signal, concludeTurn() {} })
      assert.equal(handoff.status, 'pending')
    }
    if (!workerHandoffCommand) {
      assert.equal(ended.length, 0, 'the old child is still running when its handoff is requested')
    }
    if (workerHandoffLateReload) {
      const directory = join(cwd, '.dsh', 'handoffs')
      const prefix = `.child-handoff-${root.id.slice(-8)}-${child.id.slice(-8)}-`
      let latePath
      for (let attempt = 0; attempt < 200 && latePath === undefined; attempt++) {
        const entries = await readdir(directory).catch(error => error.code === 'ENOENT' ? [] : Promise.reject(error))
        const markerFile = entries.find(name => name.startsWith(prefix) && name.endsWith('.json'))
        if (markerFile !== undefined && entries.includes(`${markerFile}.late`)) latePath = join(directory, `${markerFile}.late`)
        else await new Promise(resolve => setTimeout(resolve, 10))
      }
      assert.ok(latePath, 'late worker messages are durably attached to the pending child marker')
      assert.match(await readFile(latePath, 'utf8'), new RegExp(lateWorkerNote))
      await fiber.dispose()
      fiber = ctx.plugin(plugin, settings)
      await fiber
      replacementActivationGate.resolve()
    } else if (workerHandoffReload) {
      await fiber.dispose()
      fiber = ctx.plugin(plugin, settings)
      await fiber
      release.resolve()
      await old.result
    }
    if (!workerHandoffReload && !workerHandoffLateReload) release.resolve()
    const replacement = await replacementStarted.promise
    replacementAgent = ctx.get('agents').get(replacement.id)
    if (workerHandoffCommand) assert.equal(ended.filter(info => info.id === old.childId).length, 1,
      'the command stops the old child before starting its replacement')
    assert.notEqual(replacement.id, old.childId, 'a child handoff creates a replacement child')
    assert.equal(replacement.parentSessionId, root.id, 'the replacement stays owned by the original live parent')
    assert.equal(tree.rootOf(replacementAgent), root)
    const taskTransferred = Promise.withResolvers()
    const offTaskTransfer = ctx.on('session/event', session => {
      if (session === root.session && team.getTask(root, task.id).ownerId === replacement.id) taskTransferred.resolve()
    })
    if (team.getTask(root, task.id).ownerId === replacement.id) taskTransferred.resolve()
    try { await taskTransferred.promise }
    finally { offTaskTransfer?.() }
    assert.equal(team.getTask(root, task.id).ownerId, replacement.id, 'the live Team task moves to its replacement owner')
  } else {
    assert.deepEqual(requests, [child.id, fresh.id], 'target must respond before child release')
  }
  const projections = ctx.get('sessionProjections')
  const sourceView = projections.getProjections(root.session, ['sessionHandoffPressure', 'agentTeam']).values
  assert.ok(sourceView.sessionHandoffPressure.background.workers.some(worker => worker.id === child.id), 'settings projection must expose the original worker')
  assert.ok(sourceView.agentTeam.tasks.some(item => item.id === task.id && item.subject === 'Parser'), 'settings projection must expose A\'s task')
  assert.deepEqual(sourceView.sessionHandoffPressure.backgroundSources, [], 'A has no upstream source')
  const targetView = projections.getProjections(fresh.session, ['sessionHandoffPressure']).values.sessionHandoffPressure
  assert.equal(targetView.previousSessionId, root.id, 'settings projection must expose B\'s source')
  assert.deepEqual(targetView.backgroundSources, [root.id], 'settings projection must expose the original source session')
  assert.equal(ended.length, workerHandoff ? 1 : 0)
  assert.equal(tree.rootOf(workerHandoff ? replacementAgent : child), root)
  assert.equal(tree.capacityOf(root).running, 1)
  assert.equal(workspace.archivedSessionIds.includes(root.id), false)
    if (workerHandoffLateReload) release.resolve()
  async function remount(config) {
    await ctx.get('sessions').flush(root.session)
    await fiber.dispose()
    fiber = ctx.plugin(plugin, config)
    await fiber
    await new Promise(resolve => setImmediate(resolve))
  }
  if (reload) await remount(settings)
  if (lateUser) {
    root.followup(createUserMessage({ content: [text(lateHuman)], source: { kind: 'user', rpcId: 'late-human-input' } }))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(rootCalls, expectedRootCalls, 'the handoff gate must stop a newly claimed turn before it requests the model')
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
  if (!race) await finishTask(workerHandoff ? root : child)
  const done = team.getTask(root, task.id)
  assert.equal(done.status, 'completed')
  assert.equal(done.revision, active.revision + (workerHandoff ? 2 : 1))
  assert.equal(workspace.archivedSessionIds.includes(root.id), false)
  if (retry) await remount({ ...settings, disabledSessionIds: [fresh.id] })
  release.resolve()
  await old.result
  if (workerHandoff) {
    const end = await replacementEnded.promise
    assert.equal(end.stopReason, 'completed')
  }
  if (retry) {
    const paused = await blocked.promise
    assert.ok(paused.background.report.text.includes(marker))
    assert.equal(workspace.archivedSessionIds.includes(root.id), false)
    assert.equal(requests.filter(id => id === fresh.id).length, 1, 'do not inject while the target is disabled')
    await remount(settings)
  }
  const record = workerHandoff ? await delivered.promise : (await Promise.all([relayed.promise, delivered.promise]))[1]
  assert.equal(record.background.receiver, fresh.id)
  assert.ok((await readFile(record.handoffPath + '.workers.md', 'utf8')).includes(marker))
  if (workerHandoff) {
    assert.ok(workerReport?.includes(marker), 'the fresh Session receives the replacement child result')
    assert.doesNotMatch(workerReport, /handoff failed|unavailable|invalid child/i)
    assert.equal(record.background.workers.find(worker => worker.id === replacementId)?.status, 'completed',
      'the replacement child settles and is included in the verified background roster')
  }
  if (workerHandoffRetry) assert.equal(replacementStartFailures, 1, 'the same durable handoff marker retries a transient startup failure')
  if (!lateUser) await archived.promise
  await fresh.whenIdle()
  assert.equal(started.length, workerHandoff ? 2 : 1)
  assert.deepEqual(ended.map(e => [e.parentSessionId, e.stopReason]), workerHandoff
    ? [[root.id, workerHandoffCommand ? 'aborted' : 'completed'], [root.id, 'completed']]
    : [[root.id, 'completed']])
  assert.equal(workspace.archivedSessionIds.includes(root.id), !lateUser)
  assert.equal(admissions.length, multiHop ? 2 : 1)
  assert.equal(rootCalls, expectedRootCalls)
  if (lateUser) {
    await root.whenIdle()
    const human = root.inbox.nextTurn.filter(m => m.source.kind === 'user')
    assert.deepEqual(human.map(m => [m.source.rpcId, m.content[0].text]), [['late-human-input', lateHuman]])
  }
  if (workerHandoff) {
    assert.equal(requests.filter(id => id === old.childId).length, 1)
    assert.equal(requests.filter(id => id === replacementId).length, 1)
    assert.equal(requests.filter(id => id === fresh.id).length, 2)
  } else {
    assert.deepEqual(requests, multiHop ? [child.id, b.id, fresh.id, fresh.id] : [child.id, fresh.id, fresh.id])
  }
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
  console.log('async-host-selftest: ok', {
    provider, race, reload, lateUser, multiHop, workerHandoff, workerHandoffCommand,
    workerHandoffRetry, workerHandoffReload, outputLimit, retry,
  })
}

const timeout = setTimeout(() => {
  const log = root?.session.snapshotEvents() ?? []
  const handoffs = log.filter(event => event.type === 'user/message' && event.data.source?.kind === 'session-handoff')
    .map(event => ({ status: event.data.source.status, background: event.data.source.record?.background?.status }))
  const record = log.findLast(event => event.type === 'user/message' && event.data.source?.kind === 'session-handoff'
    && event.data.source.status === 'succeeded')?.data.source.record
  failed.reject(new Error(`Timeout: ${JSON.stringify({ requests, admissions, started: started.map(x => x.id), ended: ended.length,
    workerReport: !!workerReport, workerResultReceived: workerReport?.includes(marker), handoffs,
    tail: log.slice(record?.sourceEndExclusive ?? log.length).map(event => event.type),
    logs: ctx.logger.buffer?.slice(-5).map(line => line.args) })}`))
}, 12000)
try {
  await Promise.race([test(), failed.promise])
} finally {
  clearTimeout(timeout)
  await fiber?.dispose()
  release.resolve()
  for (const handle of handles.reverse()) await handle.dispose()
  await ctx.fiber.dispose()
  assert.equal(dirname(cwd), tmp)
  cleanupTemp()
}
