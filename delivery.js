import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { appendFile, readFile } from 'node:fs/promises'
import { handoffRequestId, transferTimeline } from './continuity.js'
import { digest, incomingLink, locator, sessionLimit, validReply } from './checkpoint.js'
import { isFillTool, isNaturalStop } from './session-fill.js'

const isReceipt = m => m?.source?.kind === 'user' && /^handoff-v1-[a-f0-9]{64}$/.test(m.source.rpcId)
const isWork = name => !!name && !isFillTool(name) && !['session_handoff', 'session_handoff_read'].includes(name)

// Fold both the admission and the first actual step. A removed, edited or
// superseded queue entry must never let a later unrelated reply earn success.
export function observeStart(state, event) {
  const { data, type } = event
  if (state?.started || state?.failure) return state
  if (type === 'agent/inbox/spliced') {
    const receipt = data.inserted?.find(isReceipt)
    if (!state && receipt && typeof receipt.content?.[0]?.text === 'string') {
      return { requestId: receipt.source.rpcId, id: receipt.id, hash: digest(receipt.content[0].text) }
    }
    return state
  }
  if (!state) return
  if (type === 'turn/start') return state.turn == null ? { ...state, turn: data.turn } : { ...state, failure: 'continuation turn replaced' }
  if (type === 'user/message') {
    if (data.source?.kind === 'session-fill') return { ...state, failure: 'automatic fill is not a continuation' }
    if (data.source?.kind !== 'user') return state
    if (state.turn == null || state.id !== data.id || state.requestId !== data.source.rpcId ||
        data.content?.length !== 1 || typeof data.content[0]?.text !== 'string' ||
        state.hash !== digest(data.content[0].text) || event.surfaceOp?.op === 'replace') {
      return { ...state, failure: 'continuation input changed' }
    }
    return { ...state, admitted: true, source: incomingLink(event)?.id ?? null }
  }
  // PTC dispatches carry a root call ID, but not necessarily a turn number.
  if (type === 'tool/ptc-dispatch' && state.calls?.includes(data.rootCallId)) {
    const prior = state.nested[data.rootCallId]
    const ok = data.isError === false && !data.error
    // A successful evidence-only program is neither work nor a failed attempt.
    const outcome = prior === 'work' || (ok && isWork(data.name)) ? 'work'
      : prior !== 'failed' && ok && data.name === 'session_handoff_read' ? 'evidence' : 'failed'
    return { ...state, nested: { ...state.nested, [data.rootCallId]: outcome } }
  }
  if (state.turn == null || data?.turn !== state.turn) return state
  if (type === 'assistant/message' && state.admitted) {
    const calls = data.message?.content?.filter(b => b.type === 'tool-call' && b.id && isWork(b.name)).map(b => b.id) ?? []
    // Even malformed arguments rule out a text-only task, but never prove execution.
    if (!validReply(data)) return calls.length ? { ...state, attemptedWork: true } : state
    const firstReplyAt = state.firstReplyAt ?? event.time ?? null
    const attemptedWork = !!(state.attemptedWork || state.calls?.length)
    const reply = { ...state, modelStarted: true, firstReplyAt, attemptedWork }
    if (isNaturalStop(data)) {
      if (attemptedWork) return { ...reply, failure: 'no successful tool result before closing reply' }
      return { ...reply, started: true, confirmation: 'text' }
    }
    // A narration accompanying a tool request is not an executed action.
    return { ...reply, calls, step: data.step ?? null, nested: {} }
  }
  if (type === 'tool/result' && state.calls?.length && (data.step ?? null) === state.step) {
    const id = data.message?.toolCallId ?? data.message?.source?.callId ?? data.callId
    if (!state.calls.includes(id)) return state
    const remaining = state.calls.filter(other => other !== id)
    if (data.error || data.message?.isError !== false || state.nested[id] === 'failed') {
      return { ...state, calls: remaining, attemptedWork: true }
    }
    if (state.nested[id] === 'evidence') return { ...state, calls: remaining }
    return { ...state, started: true, confirmation: 'tool', firstSuccessfulToolAt: event.time ?? null }
  }
  if (type === 'turn/end') {
    const error = data.reason?.error
    const limit = sessionLimit({ kind: 'error', failure: error })
    const failure = limit ? 'target also reached its session limit. Check route binding or account/project limits'
      : error?.code === 'REQUEST_HEADERS' ? 'target request headers rejected. Check route session binding'
      : (state.modelStarted ? 'no successful tool result or text answer' : 'no valid assistant message') +
        ' (' + (error?.code ?? data.reason?.kind ?? 'unknown') + ')'
    return { ...state, failure }
  }
  return state
}

export function sourceRecord(events, session) {
  const notice = events.findLast(e => e.seq >= (session.inheritedEventCount ?? 0) && e.type === 'user/message' &&
    e.data?.source?.kind === 'session-handoff' && e.data.source.record?.source === session.id)
  return notice?.data.source.record
}

// A settlement can wake the parked source. Its rejected turn consumes a
// queue prefix, not a message ID: accept only claims we saw enter this tail.
function backgroundChanges(record) {
  const ids = new Set(record.background.workers.map(w => w?.id).filter(id => typeof id === 'string' && id && id !== record.source))
  const pending = { 'next-step': 0, 'next-turn': 0 }
  let turn, claimed
  function known(message) {
    const source = message?.source
    return message?.role === 'user' && ids.has(source?.senderSessionId) &&
      ((source.kind === 'agent-message' && source.form === 'relay') ||
       (source.kind === 'subagent-settled' && source.form === 'notice'))
  }
  return {
    accepts({ type, data, surfaceOp }) {
      if (type === 'subagent/catalog') {
        const localMode = data.mode === 'one-shot' || data.mode === 'continuable'
        const localVersion = [0, 1, 3].includes(data.version)
        if (!localVersion || !localMode || typeof data.childId !== 'string' || data.childId === '' ||
            !Number.isSafeInteger(data.childCreatedAt) || data.childCreatedAt < 0 ||
            (data.mode === 'continuable' && typeof data.label !== 'string') ||
            (data.version === 3 && (data.mode !== 'continuable' || typeof data.name !== 'string'))) return false
        // A local worker can hand its task to a replacement sibling after the
        // root checkpoint. The parent catalog entry establishes that identity
        // before its Team updates and settlement message arrive.
        ids.add(data.childId)
        return true
      }
      if (type === 'team/task') {
        const task = data.task
        return data.version === 2 && data.teamId === record.source && typeof task?.id === 'string' && task.id &&
          Number.isSafeInteger(task.revision) && task.revision > 1 && ids.has(task.ownerId) &&
          (task.status === 'in_progress' || task.status === 'completed')
      }
      if (type === 'user/message') return surfaceOp === 'append' && known(data)
      if (type === 'agent/inbox/spliced') {
        const { target, start, inserted, removedCount = 0 } = data
        if (!Object.hasOwn(pending, target) || data.outcome || !Array.isArray(inserted)) return false
        if (inserted.length) {
          if (start !== pending[target] || removedCount !== 0 || !inserted.every(known)) return false
          pending[target] += inserted.length
        } else {
          if (!turn || start !== 0 || !pending[target] || removedCount !== (target === 'next-turn' ? 1 : pending[target])) return false
          pending[target] -= removedCount
          claimed = true
        }
        return true
      }
      if (type === 'turn/start' && !turn && (pending['next-turn'] || pending['next-step']) &&
          Number.isSafeInteger(data.turn) && data.turn > 0) {
        turn = data.turn
        claimed = false
        return true
      }
      if (type === 'turn/end' && turn && data.turn === turn && claimed && data.reason?.kind === 'blocked') {
        turn = undefined
        return true
      }
      return false
    },
    get open() { return !!turn },
  }
}

export function changedSource(tail, record) {
  const background = record?.source && Array.isArray(record.background?.workers) ? backgroundChanges(record) : null
  const retries = new Set()
  for (const event of tail) {
    const { type, data } = event
    if (type === 'workspace/changes' || /^plugin:timeline\/(?:request|report|failure)$/.test(type) ||
        (type === 'user/message' && data.source?.kind === 'session-handoff')) continue
    if (type === 'session/title-llm-request' ||
        (type === 'session/title' && ['provider', 'fallback'].includes(data.source?.kind))) continue
    // DSH logs the retry itself. Only a matching, empty /handoff adds no new instructions.
    if (type === 'command/run' && data.name === 'handoff' && data.source?.kind === 'user' &&
        typeof data.args === 'string' && !data.args.trim() && typeof data.commandId === 'string' &&
        data.commandId && !retries.has(data.commandId)) {
      retries.add(data.commandId)
      continue
    }
    if (type === 'command/done' && data.kind === 'success' && retries.delete(data.commandId)) continue
    if (background?.accepts(event)) continue
    return true
  }
  return retries.size !== 0 || !!background?.open
}

export async function flush(sessions, session) {
  if (!await sessions?.flush?.(session)) throw new Error('No durability acknowledgment for ' + session.id)
}

export async function reserve({ session, events, sourceEndExclusive, workspace, handoffPath, transcriptPath,
  cwd, preset, model, title, state, prompt, timings, automatic, timelineCopied, pending, en, save, verifiedClaims, background }) {
  const source = session.id
  const target = 'session-' + randomUUID()
  const prior = events.find(e => e.seq >= (session.inheritedEventCount ?? 0) && incomingLink(e))
  const seq = session.seq
  const text = locator(source, seq) + '\n' + prompt
  const requestId = handoffRequestId(source, target, state, text)
  const record = {
    source, target, requestId, sourceEndExclusive, start: session.inheritedEventCount ?? 0,
    priorSeq: prior?.seq ?? null, workspace, handoffPath, hash: digest(text), automatic, pending, stage: 'reserved',
    ...(background && { background }),
    claims: verifiedClaims, startedAt: timings.startedAt,
    triggeredAt: timings.triggeredAt, workersSettledAt: timings.workersSettledAt ?? null, snapshotStartedAt: timings.snapshotStartedAt,
  }
  // Keep the existing Markdown as the only payload store. The Session log
  // binds its contents and the reserved ID before any create or queue call.
  const payload = { source, target, requestId, sourceEndExclusive, state, text, title, cwd, preset, model,
    timelineCopied, transcript: !!transcriptPath, timings }
  const json = JSON.stringify(payload).replaceAll('>', '\\u003e').replaceAll('<', '\\u003c')
  record.payloadHash = digest(json)
  const label = en ? 'New session' : '新会话'
  const footer = `\n<!-- dsh-handoff:v1 ${json} -->\n- ${label}: \`${target}\`\n`
  // A live worker can otherwise occupy the exact log slot named by locator()
  // between writing the receipt and synchronously publishing it in save().
  if (background) appendFileSync(handoffPath, footer)
  else await appendFile(handoffPath, footer)
  if (session.seq !== seq) throw new Error('Source changed during reservation. Verify before retrying.')
  await save(record)
  return { record, payload }
}

export async function recover(record) {
  const text = await readFile(record.handoffPath, 'utf8')
  const json = text.match(/\n<!-- dsh-handoff:v1 (\{[^\n]*\}) -->\r?\n- (?:New session|新会话): [^\n]+\s*$/)?.[1]
  if (!json || digest(json) !== record.payloadHash) throw new Error('Missing or changed handoff document')
  const payload = JSON.parse(json)
  if (payload.target !== record.target || payload.source !== record.source || digest(payload.text) !== record.hash ||
      handoffRequestId(record.source, record.target, payload.state, payload.text) !== record.requestId) {
    throw new Error('Invalid handoff receipt')
  }
  return { record, payload }
}

async function targetLog(agent, record) {
  const session = agent?.session
  if (session?.id !== record.target || session.id === record.source || session.inheritedEventCount !== 0 ||
      session.header?.isSeeded || session.header?.parentSession || session.header?.origin) {
    throw new Error('Cannot verify a fresh ordinary target')
  }
  const events = await session.readEvents()
  if (events.some((e, i) => e.seq !== i)) throw new Error('Target log not stable')
  return events
}

function assertBlank(agent, events) {
  if (events.length !== agent.session.seq || agent.status !== 'idle' || agent.inbox?.hasPending || events.some(e =>
    /^(?:turn\/|step\/|request\/|assistant\/|user\/|system\/|tool\/|agent\/inbox\/|session\/end-seed)/.test(e.type))) {
    throw new Error('Target already has work, input or inherited history')
  }
}

function checkReceipt(state, record) {
  if (state && (state.requestId !== record.requestId || state.hash !== record.hash)) throw new Error('Unrelated or edited target input')
  if (state?.failure) throw new Error('Continuation startup failed: ' + state.failure)
  return state
}

// Subscribe before admission. Replay closes the gap on resume or a lost RPC
// response. All writes are made by the async caller, outside session/event.
function watchStart(ctx, target, record, signal, log) {
  let state = log.reduce(observeStart, undefined)
  let timer, finish, replied
  let offset = log.length
  const done = new Promise(resolve => { finish = resolve })
  const firstReply = new Promise(resolve => { replied = resolve })
  const stop = () => finish('Handoff stopped before confirmation')
  const observe = event => {
    if (event.seq !== offset) return
    offset++
    state = observeStart(state, event)
    if (state?.modelStarted) replied()
    if (state?.started || state?.failure) finish()
  }
  const off = ctx.on('session/event', (s, event) => { if (s === target.session) observe(event) })
  async function replay() {
    // If an event landed between the first snapshot and subscription,
    // refold from that exact offset. Ignore events already seen live.
    while (offset < target.session.seq) {
      const from = offset
      const tail = await target.session.readEvents(from)
      for (const event of tail) observe(event)
      if (offset === from) throw new Error('Target log gap')
    }
    return checkReceipt(state, record)
  }
  signal.addEventListener('abort', stop, { once: true })
  return {
    replay,
    async wait(onReply) {
      if (!await replay()) throw new Error('Queue receipt unavailable. Check target before retrying.')
      if (!state.started) {
        timer = setTimeout(() => finish('Continuation startup unconfirmed. Check target before retrying.'), 120000)
        timer.unref?.()
        if (!state.modelStarted) await Promise.race([firstReply, done])
        if (state.modelStarted && !state.started && !state.failure && !signal.aborted) await onReply(state.firstReplyAt)
        const reason = await done
        if (reason) throw new Error(reason)
        checkReceipt(state, record)
        if (!state?.started) throw new Error('Startup evidence missing')
      }
      return state
    },
    close() {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      off?.()
    },
  }
}

export async function deliver({ ctx, session, record, payload, controller, query, sessions, timeline, events,
  signal, guard, verifyRoute, select, rename, workspace, sameDirectory, save, resume }) {
  const { target: id, requestId } = record
  const { title, cwd, preset, model, text } = payload
  guard()
  if (!model) throw new Error('Cannot establish model route for the new Session')
  if (!text?.trim()) throw new Error('Missing continuation')
  // A previous attempt might have appended the reservation but failed
  // its persistence barrier. A retry must cross it before doing any work.
  if (resume) await flush(sessions, session)
  if (record.stage === 'conflict') throw new Error('Creation identity conflict. Inspect both Sessions.')
  async function lookup() {
    const listing = await query?.listSessions?.(signal)
    if (!Array.isArray(listing)) throw new Error('Cannot verify target existence')
    return listing.find(row => row.header?.id === id)
  }
  const found = await lookup()
  if (found && record.stage !== 'reserved' && found.persisted === false) throw new Error('Target log is not durable')
  if (found && !resume) {
    await save({ ...record, stage: 'conflict' })
    throw new Error('Reserved identity is already in use')
  }
  if (!found) {
    if (record.stage !== 'reserved') throw new Error('Registered target missing. Do not recreate it.')
    guard()
    const request = sameDirectory ? { workspaceId: workspace.id } : { cwd }
    let answer
    try {
      answer = await controller.create({ ...request, sessionId: id, ...(preset ? { agentPreset: preset } : {}) })
    } catch (error) {
      if (!await lookup()) throw error
      answer = { sessionId: id }
    }
    if (answer?.sessionId !== id || id === session.id) {
      await save({ ...record, stage: 'conflict' })
      throw new Error('Host returned a different Session: ' + answer?.sessionId)
    }
    if (preset && answer.agentPreset && answer.agentPreset !== preset) throw new Error('Preset mismatch')
  }
  guard()
  const resolved = await controller.resolveAgent(id)
  const target = resolved?.agent ?? resolved
  let log = await targetLog(target, record)
  const receipt = checkReceipt(log.reduce(observeStart, undefined), record)
  if (receipt && (!resume || !['prepared', 'queued', 'model-started'].includes(record.stage))) throw new Error('Unexpected prior target input')
  if (!receipt) {
    if (['queued', 'model-started'].includes(record.stage)) throw new Error('Previously accepted input no longer verifiable')
    assertBlank(target, log)
    if (record.stage === 'reserved') await save({ ...record, stage: 'created' })
    if (workspace && !sameDirectory) await workspace.attachSession(id)
    await verifyRoute(target, false)
    guard()
    await rename(id, title)
    await select(id, model)
    await verifyRoute(target, true)
    guard()
    if (changedSource(await session.readEvents(record.sourceEndExclusive), record)) throw new Error('Source changed before Timeline migration')
    const copied = await transferTimeline({ timeline, session, sessionController: controller, targetId: id, events, resume })
    if (copied !== payload.timelineCopied) throw new Error('Timeline state changed')
    await flush(sessions, target.session)
    await save({ ...record, stage: 'prepared' })
    log = await targetLog(target, record)
  }
  // A sleeping, unclaimed receipt needs the same checks as a new prompt before waking it.
  if (receipt?.turn == null) {
    const tail = await session.readEvents(record.sourceEndExclusive)
    await verifyRoute(target, true)
    if (record.sourceEndExclusive + tail.length !== session.seq || changedSource(tail, record)) {
      throw new Error('Source changed after the snapshot. Check later input and task state.')
    }
    if (!receipt) assertBlank(target, log)
  }
  guard()
  const watch = watchStart(ctx, target, record, signal, log)
  const queuedAt = record.queuedAt ?? Date.now()
  try {
    if (!receipt) {
      try {
        const result = await controller.prompt({ sessionId: id, requestId, mode: 'queue', content: [{ type: 'text', text }] }, signal)
        if (result?.accepted !== true) throw new Error('prompt not accepted')
      } catch (error) {
        if (!await watch.replay()) throw error
      }
    } else if (resume && receipt.turn == null && target.status === 'idle' && target.inbox.nextStep.length === 0 &&
        target.inbox.nextTurn.length === 1 && target.inbox.nextTurn[0].id === receipt.id &&
        target.inbox.nextTurn[0].source?.rpcId === requestId && target.inbox.nextTurn[0].content?.length === 1 &&
        target.inbox.nextTurn[0].content[0].text === text) {
      // A restart can leave an accepted, unclaimed message asleep. Wake only
      // that exact queue entry, never resubmit it or replay a consumed claim.
      target.wake?.()
    }
    await flush(sessions, target.session)
    const queued = { ...record, stage: 'queued', queuedAt }
    if (!['queued', 'model-started'].includes(record.stage)) await save(queued)
    const confirmed = await watch.wait(async firstReplyAt => {
      if (record.stage !== 'model-started') await save({ ...queued, stage: 'model-started', firstReplyAt })
    })
    await flush(sessions, target.session)
    guard()
    return { ...queued, stage: 'resumed', confirmation: confirmed.confirmation,
      firstReplyAt: confirmed.firstReplyAt, firstSuccessfulToolAt: confirmed.firstSuccessfulToolAt ?? null }
  } finally {
    watch.close()
  }
}
