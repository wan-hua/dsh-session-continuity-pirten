import { posix, win32 } from 'node:path'
import { validReply } from '../lib/checkpoint.js'
import { isFillTool } from '../lib/session-fill.js'

const metrics = ['queueWaitMs', 'recoveryReads', 'recoveryReadMs', 'firstActionMs', 'workerWaitMs',
  'snapshotToQueueMs', 'firstReplyMs', 'firstToolMs', 'evidenceReads', 'evidenceErrors']
const valid = value => Number.isSafeInteger(value) && value >= 0

function pathKey(path) {
  if (typeof path !== 'string' || !path.trim()) return null
  if (/^(?:[a-z]:[\\/]|\\\\)/i.test(path)) return win32.normalize(path).toLowerCase()
  return posix.normalize(path.replaceAll('\\', '/'))
}

// Use declared tool identities and paths, never match source code or output text.
function isRecovery(call, result, paths) {
  if (call?.name === 'session_handoff_read') return true
  if (call?.name !== 'read' && call?.name !== 'grep') return false
  if (!paths.length) return null
  let args
  try { args = typeof call.arguments === 'string' ? JSON.parse(call.arguments) : call.arguments } catch { return null }
  if (call.name === 'grep' && args && args.path === undefined) return false
  const path = pathKey(call.name === 'read' ? result?.data.meta?.path ?? args?.file_path : args?.path)
  return path === null ? null : paths.includes(path)
}

/**
 * Offline DSH 0.4.0-rc.1 snapshot of one fresh target. Keep consecutive seq,
 * type, time (epoch ms) and structural data from turn/start through turn/end.
 * Redact paths consistently, preserving read.file_path / grep.path in JSON arguments.
 * firstActionId is the human-reviewed numeric seq of a substantive assistant reply
 * or successful tool/call or PTC dispatch, never an inferred acknowledgment.
 */
export function analyzeHandoff({ startedAt, triggeredAt, workersSettledAt, snapshotStartedAt, queuedAt,
  events, handoffPath, transcriptPath, firstActionId }) {
  const out = Object.fromEntries(metrics.map(key => [key, null]))
  const origin = triggeredAt ?? startedAt
  const duration = (a, b) => valid(a) && valid(b) && b >= a ? b - a : null
  out.workerWaitMs = duration(triggeredAt, workersSettledAt)
  out.snapshotToQueueMs = duration(snapshotStartedAt ?? startedAt, queuedAt)
  out.firstTaskActionAt = out.firstReplyAt = out.firstSuccessfulToolAt = null
  if (!Array.isArray(events)) return out
  const start = events.findIndex(e => e?.type === 'turn/start')
  const open = events[start]
  if (open?.data?.turn !== 1 || !valid(open.seq) || !valid(open.time)) return out

  const turn = []
  const results = new Map()
  const dispatches = new Map()
  const nested = new Map()
  const key = data => JSON.stringify([data.rootCallId, data.subCallId])
  for (let i = start + 1; i < events.length; i++) {
    const e = events[i]
    if (e?.seq !== events[i - 1].seq + 1 || !valid(e.time) || e.time < events[i - 1].time ||
        !e.type || e.type === 'turn/start' || (e.data?.turn !== undefined && e.data.turn !== 1)) break
    turn.push(e)
    if (e.type === 'turn/end') break
    if (e.type === 'tool/result') {
      const id = e.data?.message?.toolCallId
      if (id) results.set(id, results.has(id) ? null : e)
    }
    if (e.type === 'tool/ptc-dispatch') {
      const id = key(e.data)
      dispatches.set(id, dispatches.has(id) ? null : e)
      const ok = e.data.isError === false && !e.data.error && !isFillTool(e.data.name)
      nested.set(e.data.rootCallId, ok || !!nested.get(e.data.rootCallId))
    }
  }

  // turn/start precedes the claim. queuedAt is sampled before prompt(), not at its receipt.
  const claim = turn.find(({ type, data }) => type === 'agent/inbox/spliced' && data?.target === 'next-turn' &&
    data.start === 0 && data.removedCount === 1 && data.inserted?.length === 0 && data.outcome === undefined)
  if (claim && valid(queuedAt) && queuedAt <= open.time) out.queueWaitMs = claim.time - queuedAt

  const paths = [handoffPath, transcriptPath].map(pathKey).filter(Boolean)
  const reads = []
  const seen = new Set()
  let evidenceReads = 0, evidenceErrors = 0, missingResult = false
  let unknown = false
  let action
  for (const e of turn) {
    const marked = e.seq === firstActionId
    if (e.type === 'assistant/message' && validReply(e.data) && out.firstReplyAt == null) {
      out.firstReplyAt = e.time
      out.firstReplyMs = duration(origin, e.time)
    }
    if (e.type === 'tool/call' || e.type === 'tool/ptc-dispatch-start') {
      const ptc = e.type === 'tool/ptc-dispatch-start'
      const id = ptc ? key(e.data) : e.data.callId
      if (ptc) {
        if (!e.data.subCallId || !e.data.rootCallId || seen.has(id)) unknown = true
        seen.add(id)
      }
      const result = ptc ? dispatches.get(id) : results.get(id)
      const paired = result && result.seq > e.seq && (ptc ? result.data.name === e.data.name : result.data.step === e.data.step)
      const ok = paired && !result.data.error && (ptc ? result.data.isError === false
        : result.data.message.isError === false && nested.get(id) !== false)
      if (!ptc && ok && !isFillTool(e.data.name) && (out.firstSuccessfulToolAt == null || result.time < out.firstSuccessfulToolAt)) {
        out.firstSuccessfulToolAt = result.time
        out.firstToolMs = duration(origin, result.time)
      }
      if (action) continue
      const recovery = isRecovery(e.data, paired ? result : null, paths)
      if (recovery === null || !e.data?.name) unknown = true
      else if (recovery) {
        reads.push([e.time, paired ? result.time : null])
        if (e.data.name === 'session_handoff_read') {
          evidenceReads++
          if (!paired) missingResult = true
          else if (!ok) evidenceErrors++
        }
      } else if (ok && marked && !isFillTool(e.data.name)) action = e
    } else if (e.type === 'tool/ptc-dispatch' && !action) {
      if (!seen.has(key(e.data))) unknown = true
      else if (marked && e.data.isError === false && !e.data.error && !isFillTool(e.data.name) &&
          isRecovery(e.data, e, paths) === false) action = e
    } else if (marked && e.type === 'assistant/message' && e.data && !e.data.interrupted &&
        (!e.data.message || validReply(e.data))) {
      action = e
    }
  }
  if (action && valid(origin) && origin <= open.time &&
      (!valid(queuedAt) || (origin <= queuedAt && queuedAt <= open.time))) {
    out.firstTaskActionAt = action.time
    out.firstActionMs = action.time - origin
  }

  // Without a boundary, an empty prefix is not evidence of zero recovery.
  if (!action && turn.at(-1)?.type !== 'turn/end') return out
  out.evidenceReads = evidenceReads
  if (!missingResult) out.evidenceErrors = evidenceErrors
  if (unknown) return out
  out.recoveryReads = reads.length
  let elapsed = 0
  let until = 0
  for (const [from, to] of reads) {
    if (to === null) return out
    // Union of call-to-result intervals within the pre-action window, including failed attempts.
    const end = Math.min(to, action?.time ?? to)
    elapsed += Math.max(0, end - Math.max(from, until))
    until = Math.max(until, end)
  }
  out.recoveryReadMs = elapsed
  return out
}

/** Nearest-rank percentiles over analyzed samples. Report the known denominator per metric. */
export function aggregateTimings(rows) {
  return Object.fromEntries(metrics.map(key => {
    const values = rows.map(row => row[key]).filter(valid).sort((a, b) => a - b)
    const n = values.length
    const rank = p => values[Math.ceil(n * p / 100) - 1] ?? null
    return [key, { n, p50: rank(50), p95: rank(95) }]
  }))
}
