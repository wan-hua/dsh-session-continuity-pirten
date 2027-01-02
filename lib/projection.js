import { clamp, finite } from './config.js'
import { observeStart } from './delivery.js'
import { fillScope, isNaturalStop, replyFinish } from './session-fill.js'

const PROJECTION_KEY = 'sessionHandoffPressure'

export function hasPendingHandoff(state) {
  return Array.isArray(state.handoffPending) ? state.handoffPending.length > 0 : Boolean(state.handoffPending)
}

/** Read the pressure projection on either side of the 0.2 -> 0.3 registration change. */
export function readPressureState(handle, projections, session) {
  if (handle !== undefined && typeof handle.stateOf === 'function') {
    try {
      return handle.stateOf(session)
    } catch {
      // Fall through to the legacy registry read below.
    }
  }
  // DSH 0.2.0-0.2.1 returns a disposer from register() and exposes the state
  // only through the registry-level stateOf(session, key) call.
  if (projections !== undefined && typeof projections.stateOf === 'function') {
    try {
      return projections.stateOf(session, PROJECTION_KEY)
    } catch {
      // Both the handle and the legacy registry read failed; continue without metrics.
    }
  }
  return undefined
}

function blockFill(state) {
  return state.fillBlocked ? state : { ...state, fillBlocked: true, fillReady: false }
}

/** Register the pressure projection. */
export function registerProjection({ projections, logger, toolName, getConfig, getPresets, getModels }) {
  if (projections === undefined || typeof projections.register !== 'function') {
    logger?.warn?.('session-handoff: this DSH build exposes no sessionProjections service; pressure metrics and the panel status stay empty until it returns')
    return undefined
  }
  return projections.register({
    key: PROJECTION_KEY,
    stateVersion: 19,
    stateSchema: { parse: (value) => value },
    wire: {
      viewSchema: { parse: (value) => value },
      view: (state) => {
        const config = getConfig()
        const tokenCount = state.lastInputTokens > 0 ? state.lastInputTokens : 0
        const ratio = state.contextWindow > 0 && tokenCount > 0 ? tokenCount / state.contextWindow : 0
        return {
          turn: state.turn,
          step: state.step,
          contextWindow: state.contextWindow,
          lastInputTokens: state.lastInputTokens,
          totalTokens: state.totalTokens,
          outputTokens: state.outputTokens,
          ratio,
          cacheHit: tokenCount > 0 ? clamp(Number(state.lastCacheHit ?? 1), 0, 1) : 1,
          fillEnabled: config.sessionFillEnabled,
          fillThreshold: config.sessionFillThreshold,
          fillStep: state.fillStep,
          fillScope: state.fillScope,
          tokenCount,
          autoHandoff: config.autoHandoff,
          handoffPending: hasPendingHandoff(state),
          handoffFailed: !!state.handoffFailed || !!state.startup?.failure,
          startupFailed: !!state.startup?.failure,
          previousSessionId: state.startup?.source ?? null,
          backgroundSources: state.backgroundSources ?? [],
          background: state.handoffRecord?.background ? {
            status: state.handoffRecord.background.status,
            workers: state.handoffRecord.background.workers.map(({ id, label, status }) => ({ id, label: label || id, status })),
          } : null,
          handoffStage: state.handoffRecord?.stage ?? null,
          workerWait: state.handoffRecord?.stage === 'waiting-workers' ? {
            since: state.handoffRecord.triggeredAt, updatedAt: state.handoffRecord.updatedAt,
            limit: state.handoffRecord.limit.turns ?? null,
            contextLimit: state.handoffRecord.limit.contextLimit ?? null,
            outputLimit: state.handoffRecord.limit.outputLimit === true,
            workers: state.handoffRecord.workers.map(({ id, label, status }) => ({ label: label || id, status })),
          } : null,
          handoffConfirmation: state.handoffRecord?.confirmation ?? null,
          handoffParked: state.handoffSucceeded,
          handoffSucceeded: state.handoffSucceeded,
          newSessionId: state.newSessionId ?? null,
          autoOpenNewSession: config.autoOpenNewSession,
          presets: typeof getPresets === 'function' ? getPresets() : [],
          models: typeof getModels === 'function' ? getModels() : [],
        }
      },
    },
    init: (header, inheritedEventCount = 0) => ({
      turn: 0,
      step: 0,
      contextWindow: 0,
      lastInputTokens: 0,
      lastCacheHit: 1,
      totalTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      // Forks inherit step pressure, but not the parent's output or fill progress.
      fillScope: fillScope(header),
      fillStep: 0,
      fillReady: false,
      fillBlocked: false,
      inFillStep: false,
      inheritedEventCount: Number.isSafeInteger(inheritedEventCount) ? inheritedEventCount : 0,
      handoffPending: [],
      handoffFailed: false,
      handoffSucceeded: false,
      handoffRecord: null,
      startup: null,
      newSessionId: null,
    }),
    apply: (state, event) => {
      if (event.seq >= state.inheritedEventCount && (state.startup || event.type === 'agent/inbox/spliced')) {
        const startup = observeStart(state.startup, event) ?? null
        if (startup !== state.startup) state = { ...state, startup }
      }
      switch (event.type) {
        case 'session/end-seed':
          return event.data?.inherited === true
            ? { ...state, handoffPending: [], handoffSucceeded: false, handoffFailed: false, handoffRecord: null, startup: null, newSessionId: null, backgroundSources: [] }
            : state
        case 'turn/start':
          return { ...state, turn: Number(event.data?.turn) || state.turn, fillReady: false, fillBlocked: false, inFillStep: false }
        case 'step/start':
          // event.data.step is the step index within one turn; the policy needs
          // the cumulative session step count, so count step/start events.
          return {
            ...state,
            step: state.step + 1,
            fillReady: false,
            inFillStep: false,
            fillStep: state.fillStep + (state.inheritedEventCount === 0 || event.seq >= state.inheritedEventCount ? 1 : 0),
          }
        case 'request/context':
          return {
            ...state,
            contextWindow: Number(event.data?.contextWindow) || state.contextWindow,
          }
        case 'assistant/message': {
          // AgentLoop keeps max-tokens as the turn outcome even after later steering.
          const finish = replyFinish(event.data)
          if (finish === 'max-tokens' || finish === 'aborted' || finish === 'error') state = blockFill(state)
          const fillReady = !state.fillBlocked && isNaturalStop(event.data, finish)
          const usage = event.data?.usage
          if (usage === undefined || usage === null) return { ...state, fillReady }
          const uncached = Number(usage.inputTokens) || 0
          const cacheRead = Number(usage.cacheReadTokens) || 0
          const cacheWrite = Number(usage.cacheWriteTokens) || 0
          const prompt = uncached + cacheRead + cacheWrite
          const output = Math.max(0, finite(usage.outputTokens, 0))
          const total = Number(usage.totalTokens) || prompt + output
          return {
            ...state,
            fillReady,
            lastInputTokens: prompt,
            lastCacheHit: prompt > 0 ? cacheRead / prompt : 1,
            totalTokens: state.totalTokens + total,
            inputTokens: state.inputTokens + prompt,
            outputTokens: state.outputTokens + (event.seq < state.inheritedEventCount ? 0 : output),
          }
        }
        case 'user/message': {
          const source = event.data?.source
          if (source?.kind === 'session-handoff-sources' && event.seq >= state.inheritedEventCount &&
              state.startup?.started && state.startup.requestId === source.requestId) {
            return { ...state, backgroundSources: source.ids }
          }
          if (source?.kind === 'session-fill') return { ...state, inFillStep: true }
          if (source?.kind !== 'session-handoff') return state
          if (source.status === 'failed') state = blockFill(state)
          return {
            ...state,
            handoffPending: source.status === 'pending' ? [event.data.id] : [],
            handoffFailed: source.status === 'failed',
            handoffSucceeded: source.status === 'succeeded',
            handoffRecord: source.record ?? state.handoffRecord,
            newSessionId: source.newSessionId ?? null,
          }
        }
        case 'tool/call': {
          if (event.data?.name !== toolName) return state
          const callId = String(event.data.callId)
          const pending = Array.isArray(state.handoffPending) ? state.handoffPending : []
          return {
            ...state,
            handoffPending: [...pending.filter((id) => id !== callId), callId].slice(-8),
          }
        }
        case 'tool/ptc-dispatch':
          return event.data?.name === toolName && event.data.isError ? blockFill(state) : state
        case 'tool/result': {
          const { error, message } = event.data ?? {}
          const failed = error != null || message?.isError === true
          const callId = String(message?.toolCallId ?? event.data?.callId ?? '')
          const pending = Array.isArray(state.handoffPending) ? state.handoffPending : []
          const handoff = pending.includes(callId)
          // An ordinary tool error is input to the next step, not a terminal turn outcome.
          if (failed && (handoff || state.inFillStep || error?.name === 'AbortError')) state = blockFill(state)
          if (!handoff) return state
          const handoffPending = pending.filter((id) => id !== callId)
          if (failed) return { ...state, handoffPending, handoffFailed: !state.handoffSucceeded }
          if (event.data?.meta?.status === 'pending') return state
          const newSessionId = event.data?.meta?.newSessionId
          if (!newSessionId) return { ...state, handoffPending }
          return {
            ...state,
            handoffPending,
            handoffSucceeded: true,
            handoffFailed: false,
            newSessionId,
          }
        }
        default:
          return state
      }
    },
  })
}
