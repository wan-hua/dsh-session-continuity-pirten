import { randomUUID } from 'node:crypto'

export const MAX_FILL_STEPS = 100
const TOOL = 'session_fill_step'
const SOURCE = 'session-fill'
const isFill = message => message.source?.kind === SOURCE
const owns = (run, message) => isFill(message) && message.id === run.id

function withoutFill(decision) {
  if (decision.kind !== 'enter') return decision
  const keep = decision.messages.filter(m => !isFill(m))
  return { ...decision, messages: keep.some(m => m.source?.kind !== 'runtime-context') ? keep : [] }
}

export function fillScope(header) {
  if (header?.origin === 'subagent') return 'subagent'
  return header && !header.origin && !header.parentSession && !header.isSeeded ? 'main' : null
}

// turn-stopping also fires for output truncation and tools that conclude the turn.
export function isNaturalStop(data) {
  const finish = data?.stream?.at(-1)?.chunk
  const content = data?.message?.content
  return !data?.interrupted && finish?.type === 'finish' && finish.reason?.kind === 'stop' &&
    Array.isArray(content) && content.some(b => b.type === 'text' && b.text?.trim()) &&
    !content.some(b => b.type === 'tool-call')
}

export function installSessionFill(ctx, getConfig, getState, handingOff = () => false) {
  const runs = new Map()
  // A filtered claim can close the run without advancing the session step.
  const queuedStep = new WeakMap()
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
  function remaining(agent, turn) {
    if (disposed) return
    const config = getConfig()
    if (!config.sessionFillEnabled || agent.inbox.nextTurn.length || agent.inbox.nextStep.length) return
    const { session } = agent
    const state = getState(session)
    if (!state || state.turn !== turn || state.fillBlocked || state.handoffPending?.length || state.handoffSucceeded || handingOff(session)) return
    if (state.fillScope !== 'main' && !(state.fillScope === 'subagent' && config.sessionFillSubagents)) return
    const target = Math.min(config.sessionFillThreshold, runs.get(session)?.target ?? MAX_FILL_STEPS)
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
        if (run.phase === 'admitted' && !exec.signal.aborted) run.phase = 'done'
        return `Session fill step ${step} complete.`
      },
    }
    run.visible = () => {
      const visible = tools.get(TOOL, agent)
      return visible === tool || visible?.origin === tool
    }
    run.off.push(() => {
      // Cancellation with keepInbox can return an unopened claim to nextTurn.
      const owned = message => owns(run, message)
      if (agent.inbox.nextStep.some(owned) || agent.inbox.nextTurn.some(owned)) agent.inbox.remove(run.id)
    })
    run.off.push(tools.register(tool))
    // Restrict inherited tools and also guard any other agent-local registrations.
    run.off.push(tools.restrict({ allow: [] }))
    run.off.push(tools.guard(exec => exec.name === TOOL ? undefined : 'Only session filling is allowed during this step.'))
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

  function stopping({ agent, turn, signal }) {
    const { session } = agent
    try {
      const active = runs.get(session)
      if (active?.phase === 'queued') return
      const next = !signal.aborted && remaining(agent, turn)
      if (!next || (!active && !next.ready) || queuedStep.get(session) === next.step) return close(session)
      if (active && (active.phase !== 'done' || active.turn !== turn || next.step !== active.step + 1)) return close(session)
      const run = active ?? start(agent, turn, next.target)
      if (!run?.visible()) return close(session)
      run.step = next.step
      run.ready = next.ready
      run.phase = 'queued'
      run.id = randomUUID()
      const message = {
        id: run.id, role: 'user', source: { kind: SOURCE },
        content: [{ type: 'text', text: `[Session fill ${next.step}/${next.target}] Answer complete. This step only: call ${TOOL} once with {"step": ${next.step}}. No text or other actions.` }],
      }
      queuedStep.set(session, next.step)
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

  async function preStep({ agent, turn, messages, signal }, next) {
    const { session } = agent
    const run = runs.get(session)
    const decision = await next()
    // AgentLoop returns preserved claims after pre-step unwinds, before turn/end.
    if (signal.aborted || decision.kind !== 'enter') return decision
    if (!run || runs.get(session) !== run) return withoutFill(decision)
    const budget = remaining(agent, turn)
    if (run.phase === 'claimed' && run.turn === turn && messages.length === 1 && owns(run, messages[0]) &&
        decision.messages.some(m => owns(run, m)) && budget?.step === run.step && budget.ready === run.ready && run.visible()) {
      run.phase = 'admitted'
      return decision
    }
    close(session)
    if (messages.length) return withoutFill(decision)
    // A failed tool forces an automatic retry. Rejecting it stops the driver,
    // so wake any queued user turn once the current driver has exited.
    if (agent.inbox.hasPending && typeof agent.wake === 'function') {
      const off = agent.ctx.on('agent/status', ({ status }) => {
        if (status !== 'idle') return
        off()
        if (!signal.aborted) agent.wake()
      })
    }
    return { kind: 'reject' }
  }

  const off = [
    ctx.on('agent/turn-stopping', stopping),
    // A co-claimed user message or a resumed session must not replay maintenance.
    ctx.on('agent/pre-step', async ({ agent, messages }, next) => {
      if (runs.has(agent.session) || !messages.some(isFill)) return next()
      return withoutFill(await next())
    }),
    ctx.on('agent/disposed', ({ agent }) => close(agent.session)),
  ]
  function dispose() {
    disposed = true
    for (const remove of off) remove()
    // An already captured step still needs its agent-scoped guard until it settles.
    for (const [session, run] of runs) if (run.phase === 'queued') close(session)
  }
  dispose.active = session => runs.has(session)
  return dispose
}
