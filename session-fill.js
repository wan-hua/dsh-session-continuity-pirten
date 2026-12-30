import { randomUUID } from 'node:crypto'

export const MAX_FILL_STEPS = 100
const TOOL = 'session_fill_step'
const SOURCE = 'session-fill'
const isFill = message => message.source?.kind === SOURCE
const owns = (run, message) => isFill(message) && message.id === run.id

// A PTC root can execute arbitrary programs. Admit only the one literal no-op.
function fillProgram(args, step) {
  if (typeof args?.code !== 'string' || args.sandbox_permissions != null) return false
  const call = args.code.trim().match(/^await\s+tools\.session_fill_step\s*\(\s*\{\s*(?:step|"step"|'step')\s*:\s*([1-9]\d*)\s*\}\s*\)\s*;?$/)
  return call?.[1] === String(step)
}

export function fillScope(header) {
  if (header?.origin === 'subagent') return 'subagent'
  return header && !header.origin && !header.parentSession && !header.isSeeded ? 'main' : null
}

// Match DSH's BlockAssembler: usage can follow finish, and omitted finish means stop.
export function replyFinish(data) {
  if (data?.interrupted) return 'aborted'
  const finish = data?.stream?.findLast(record => record.chunk?.type === 'finish')
  return finish ? finish.chunk.reason?.kind : 'stop'
}

export function isNaturalStop(data, finish = replyFinish(data)) {
  const content = data?.message?.content
  return finish === 'stop' &&
    Array.isArray(content) && content.some(b => b.type === 'text' && b.text?.trim()) &&
    !content.some(b => b.type === 'tool-call')
}

export function installSessionFill(ctx, getConfig, getState, handingOff = () => false) {
  const runs = new Map()
  // A filtered claim can close the run without advancing the session step.
  const lastQueued = new WeakMap()
  const pendingEnds = new WeakMap()
  const wakeOnIdle = new WeakMap()
  const children = new Map()
  let disposed = false

  function close(session) {
    const run = runs.get(session)
    if (!run) return
    runs.delete(session)
    for (const off of run.off.reverse()) {
      try { off() } catch (error) { ctx.logger?.warn?.(`session fill cleanup: ${error}`) }
    }
  }

  // A live settings change can shorten an active run, never raise its original budget.
  function remaining(agent, turn, limit = MAX_FILL_STEPS) {
    if (disposed) return
    const config = getConfig()
    if (!config.sessionFillEnabled || config.disabledSessionIds?.includes?.(String(agent.session.id)) ||
        agent.inbox.nextTurn.length || agent.inbox.nextStep.length) return
    const { session } = agent
    const state = getState(session)
    if (!state?.fillScope || state.turn !== turn || state.fillBlocked || state.handoffPending?.length || state.handoffSucceeded || handingOff(session)) return
    const target = Math.min(config.sessionFillThreshold, limit)
    const step = state.fillStep
    if (Number.isSafeInteger(step) && step > 0 && step < target) return { step, target, ready: state.fillReady }
  }

  function start(agent, turn, target) {
    const { session } = agent
    const tools = agent.ctx?.tools
    if (!tools?.guard || !tools.restrict || !tools.get || !tools.register || !agent.ctx.on) return
    const run = { target, turn, off: [], usedSteps: new Set() }
    runs.set(session, run)
    const tool = {
      name: TOOL,
      host: 'independent',
      description: 'One no-op for session filling. Call once per step, without text, only during session filling.',
      parameters: {
        type: 'object',
        properties: {
          step: { type: 'integer', minimum: 1, maximum: MAX_FILL_STEPS },
        },
        required: ['step'],
        additionalProperties: false,
      },
      output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
      async execute(args, exec) {
        if (runs.get(session) !== run || exec.agent !== agent) throw new Error('Session filling is not active.')
        const step = args?.step
        if (!Number.isSafeInteger(step) || step !== run.step || run.usedSteps.has(step)) {
          throw new Error('Session fill step is missing, stale, or duplicated.')
        }
        run.usedSteps.add(step)
        // Return to turn-stopping each time: a bare tool continuation would still
        // spend a request if its pre-step messages were rewritten to empty.
        exec.concludeTurn()
        if (run.phase === 'admitted' && !exec.signal.aborted) {
          run.phase = 'done'
          const child = children.get(session.id)
          if (child?.answer) child.fillEntry = run.entry
        }
        return `Session fill step ${step} complete.`
      },
    }
    run.off.push(() => {
      // Cancellation with keepInbox can return an unopened claim to nextTurn.
      const owned = message => owns(run, message)
      if (agent.inbox.nextStep.some(owned) || agent.inbox.nextTurn.some(owned)) agent.inbox.remove(run.id)
    })
    run.off.push(tools.register(tool))
    // Restrict inherited tools and also guard any other agent-local registrations.
    run.off.push(tools.restrict({ allow: [] }))
    // Native exposes the tool directly; PTC exposes only run_code and binds the tool in its SDK.
    run.entry = tools.get(TOOL, agent) ? TOOL : 'run_code'
    run.visible = () => {
      const entry = tools.get(run.entry, agent)
      if (run.entry === TOOL) return entry === tool || entry?.origin === tool
      return entry?.name === 'run_code' && tools.getRegistration?.(TOOL, agent) === tool
    }
    run.off.push(tools.guard(exec => {
      if (exec.name === TOOL) return
      if (run.entry === 'run_code' && exec.name === run.entry && run.phase === 'admitted' && fillProgram(exec.arguments, run.step)) return
      return 'Only session filling is allowed during this step.'
    }))
    // The driver claims the whole batch before capturing the next step's tool list.
    run.off.push(agent.ctx.on('agent/inbox/claimed', ({ message }) => {
      if (owns(run, message)) run.phase = 'claimed'
      else close(session)
    }))
    run.off.push(agent.ctx.on('agent/pre-step', preStep))
    run.off.push(agent.ctx.on('session/event', (source, event) => {
      // Removing returned claims appends an inbox event; Session rejects reentrant appends.
      if (source === session && event.type === 'turn/end') queueMicrotask(() => close(session))
    }))
    return run
  }

  function advance(agent, turn, ended) {
    const { session } = agent
    try {
      const active = runs.get(session)
      if (active?.phase === 'queued') return
      const previous = ended?.run ?? active
      const next = remaining(agent, turn, previous?.target)
      const last = lastQueued.get(session)
      if (!next || last?.step === next.step) return close(session)
      if (previous) {
        if (previous.phase !== 'done' || previous.turn !== turn || next.step !== previous.step + 1) return close(session)
      } else if (!next.ready || (ended && last?.turn === turn)) return
      const run = active ?? start(agent, ended ? turn + 1 : turn, next.target)
      if (!run?.visible()) return close(session)
      run.step = next.step
      // A wake from idle commits turn/start (clearing fillReady) before pre-step.
      run.ready = ended ? false : next.ready
      run.phase = 'queued'
      run.id = randomUUID()
      const args = `{"step": ${next.step}}`
      const action = run.entry === TOOL ? `call ${TOOL} once with ${args}`
        : `call run_code once with description "Complete one session fill step" and exactly this code: \`await tools.${TOOL}(${args})\``
      const message = {
        id: run.id, role: 'user', source: { kind: SOURCE },
        content: [{ type: 'text', text: `[Session fill ${next.step}/${next.target}] This step only: ${action}. No text or other actions.` }],
      }
      lastQueued.set(session, { turn: run.turn, step: next.step })
      if (typeof agent.inject === 'function' && typeof agent.wake === 'function') {
        agent.inject(message)
        agent.wake()
      } else {
        agent.steer(message)
      }
    } catch (error) {
      close(session)
      ctx.logger?.warn?.(`session fill unavailable: ${error}`)
    }
  }

  function observeSession(session, event) {
    if (event.type === 'assistant/message') {
      const child = children.get(session.id)
      if (child && !runs.has(session)) {
        child.fillEntry = undefined
        child.answer = isNaturalStop(event.data)
          ? event.data.message.content.filter(b => b.type === 'text' && b.text)
          : undefined
      }
      return
    }
    if (event.type === 'turn/start') return pendingEnds.delete(session)
    if (event.type !== 'turn/end') return
    pendingEnds.delete(session)
    if (event.data?.reason?.kind !== 'completed' || !getConfig().sessionFillEnabled) return
    pendingEnds.set(session, { turn: event.data.turn, run: runs.get(session) })
  }

  // DSH 0.4 selects the last assistant block, even a tool-only fill. Restore
  // only its empty notice, in place, before the parent claims it or wakes.
  function restoreClosingText({ agent, message }) {
    const source = message.source
    if (source?.kind !== 'subagent-settled' || source.stopReason !== 'completed') return
    const child = children.get(source.senderSessionId)
    if (!child?.fillEntry || child.parent !== agent.session.id || message.content[1]?.text !== 'It left no closing message.') return
    agent.inbox.replace?.(message.id, {
      ...message,
      content: [message.content[0], { type: 'text', text: 'Its closing message:' }, ...child.answer, ...message.content.slice(2)],
    })
  }

  function withoutFill({ agent, signal, step }, decision) {
    if (decision.kind === 'enter') {
      const keep = decision.messages.filter(m => !isFill(m))
      if (keep.some(m => m.source?.kind !== 'runtime-context')) return { ...decision, messages: keep }
      decision = { ...decision, messages: [] }
    }
    // Both an empty first step and a rejected tool retry exit the driver without
    // checking the inbox. Input may arrive even after pre-step, before idle.
    if (step === 1 || decision.kind === 'reject') wakeOnIdle.set(agent.session, signal)
    return decision
  }

  function continueAfterIdle({ agent, status }) {
    if (status !== 'idle') return
    const { session } = agent
    const signal = wakeOnIdle.get(session)
    if (signal) {
      wakeOnIdle.delete(session)
      pendingEnds.delete(session)
      if (!signal.aborted && agent.inbox.hasPending) agent.wake?.()
      return
    }
    const end = pendingEnds.get(session)
    if (!end) return
    // Wait for scoped turn/end cleanup; a new turn or disposal invalidates this wake.
    queueMicrotask(() => {
      if (pendingEnds.get(session) !== end) return
      pendingEnds.delete(session)
      if (agent.status !== 'running' && !runs.has(session)) advance(agent, end.turn, end)
    })
  }

  async function preStep(input, next) {
    const { agent, turn, messages, signal } = input
    const { session } = agent
    const run = runs.get(session)
    const decision = await next()
    // AgentLoop returns preserved claims after pre-step unwinds, before turn/end.
    if (signal.aborted || decision.kind !== 'enter') return decision
    if (!run || runs.get(session) !== run) return withoutFill(input, decision)
    const budget = remaining(agent, turn, run.target)
    if (run.phase === 'claimed' && run.turn === turn && messages.length === 1 && owns(run, messages[0]) &&
        decision.messages.some(m => owns(run, m)) && budget?.step === run.step && budget.ready === run.ready && run.visible()) {
      run.phase = 'admitted'
      return decision
    }
    close(session)
    return withoutFill(input, messages.length ? decision : { kind: 'reject' })
  }

  const off = [
    // The committed end frame follows Session.append, so inbox injection is safe here.
    ctx.on('agent/assistant-stream', ({ agent, frame }) => {
      if (frame.type !== 'end' || frame.outcome.kind !== 'committed' || frame.outcome.eventType !== 'assistant/message') return
      if (runs.has(agent.session)) return // A fill response must settle its tool before advancing.
      const state = getState(agent.session)
      if (state?.fillReady) advance(agent, state.turn)
    }),
    ctx.on('agent/turn-stopping', ({ agent, turn, signal }) => {
      if (signal.aborted) return close(agent.session)
      advance(agent, turn)
    }),
    ctx.on('subagent/start', ({ id, local, parentSessionId }) => {
      if (local) children.set(id, { parent: parentSessionId })
    }),
    ctx.on('session/event', observeSession),
    ctx.on('agent/inbox/inserted', restoreClosingText),
    ctx.on('agent/status', continueAfterIdle),
    // A co-claimed user message or a resumed session must not replay maintenance.
    ctx.on('agent/pre-step', async (input, next) => {
      if (runs.has(input.agent.session) || !input.messages.some(isFill)) return next()
      const decision = await next()
      return decision.kind === 'enter' ? withoutFill(input, decision) : decision
    }),
    ctx.on('agent/disposed', ({ agent }) => {
      wakeOnIdle.delete(agent.session)
      pendingEnds.delete(agent.session)
      close(agent.session)
    }),
  ]
  function dispose() {
    disposed = true
    children.clear()
    for (const remove of off) remove()
    // An already captured step still needs its agent-scoped guard until it settles.
    for (const [session, run] of runs) if (run.phase === 'queued') close(session)
  }
  dispose.active = session => runs.has(session)
  // Settlement follows inbox delivery. A nested child may have no live
  // direct parent, so also preserve its answer for handoff's tree join.
  dispose.settle = end => {
    const child = children.get(end.id)
    children.delete(end.id)
    return child?.fillEntry && end.stopReason === 'completed' && end.lastAssistantMessage?.some(b => b.type === 'tool-call' && b.name === child.fillEntry)
      ? { ...end, lastAssistantMessage: child.answer } : end
  }
  return dispose
}
