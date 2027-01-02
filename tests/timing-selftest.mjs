import assert from 'node:assert/strict'
import { aggregateTimings, analyzeHandoff } from '../scripts/handoff-timing.mjs'

const startedAt = 1_800_000_000_000
const handoffPath = 'C:\\demo\\a.md'
const transcriptPath = 'C:\\demo\\a.transcript.md'
const event = (seq, ms, type, data = { turn: 1 }) => ({ seq, time: startedAt + ms, type, data })
const call = (seq, ms, name, callId, args) => event(seq, ms, 'tool/call',
  { turn: 1, step: 1, name, callId, arguments: JSON.stringify(args) })
const result = (seq, ms, toolCallId, isError = false) => event(seq, ms, 'tool/result',
  { turn: 1, step: 1, message: { toolCallId, isError } })
const claim = { target: 'next-turn', start: 0, inserted: [], removedCount: 1 }
const events = [
  event(0, 25, 'turn/start'),
  event(1, 27, 'agent/inbox/spliced', claim),
  event(2, 30, 'assistant/message'), // acknowledgment
  call(3, 36, 'read', 'code', { file_path: 'C:/src/a.md' }),
  result(4, 39, 'code'),
  call(5, 40, 'read', 'doc', { file_path: 'c:/demo/a.md' }),
  call(6, 45, 'grep', 'log', { path: transcriptPath, pattern: 'x' }),
  result(7, 50, 'doc'),
  result(8, 60, 'log'),
  call(9, 75, 'edit', 'fix', {}),
  result(10, 85, 'fix'),
  call(11, 90, 'read', 'late', { file_path: handoffPath }),
  result(12, 94, 'late'),
  event(13, 100, 'turn/end'),
  event(14, 110, 'turn/start', { turn: 2 }),
  event(15, 120, 'assistant/message', { turn: 2 }),
]
const sample = { startedAt, queuedAt: startedAt + 20, handoffPath, transcriptPath, firstActionId: 9, events }
const run = change => analyzeHandoff({ ...sample, ...change })
const classic = ({ queueWaitMs, recoveryReads, recoveryReadMs, firstActionMs }) =>
  ({ queueWaitMs, recoveryReads, recoveryReadMs, firstActionMs })
assert.deepEqual(classic(run()), { queueWaitMs: 7, recoveryReads: 2, recoveryReadMs: 20, firstActionMs: 75 })
for (const firstActionId of [undefined, 1, 5, 6, 10, 15]) assert.equal(run({ firstActionId }).firstActionMs, null)
assert.equal(run({ events: [...events.slice(0, 10), result(10, 85, 'fix', true)] }).firstActionMs, null)
assert.equal(run({ events: [events[0], event(1, 27, 'agent/inbox/spliced', { ...claim, outcome: 'canceled' })] }).queueWaitMs, null)
assert.equal(run({ events: [] }).recoveryReads, null)
assert.equal(run({ events: events.slice(0, 3) }).recoveryReads, null)
assert.equal(run({ events: events.filter(e => e.seq !== 5) }).firstActionMs, null)
assert.equal(run({ events: [...events.slice(0, 7), event(7, 50, 'turn/end')] }).recoveryReadMs, null)
assert.equal(run({ startedAt: startedAt + 30 }).firstActionMs, null)
assert.equal(run({ events: [...events.slice(0, 5), call(5, 40, 'read', 'x', {}), event(6, 45, 'turn/end')] }).recoveryReads, null)
assert.deepEqual(classic(run({ events: [...events.slice(0, 5), event(5, 40, 'assistant/message')], firstActionId: 5 })),
  { queueWaitMs: 7, recoveryReads: 0, recoveryReadMs: 0, firstActionMs: 40 })
const rows = Array.from({ length: 20 }, (_, i) => ({ firstActionMs: 20 - i }))
assert.deepEqual(aggregateTimings([...rows, { firstActionMs: null }]).firstActionMs, { n: 20, p50: 10, p95: 19 })
assert.deepEqual(aggregateTimings([]).queueWaitMs, { n: 0, p50: null, p95: null })
const dispatch = (seq, ms, id, error, name = 'session_handoff_read') => event(seq, ms,
  error == null ? 'tool/ptc-dispatch-start' : 'tool/ptc-dispatch',
  { rootCallId: 'ptc', subCallId: id, name, arguments: {}, isError: error })
const ptc = [
  ...events.slice(0, 2),
  event(2, 28, 'assistant/message', { turn: 1, message: { content: [{ type: 'text', text: 'Checking' }] } }),
  call(3, 30, 'run_code', 'ptc', {}),
  dispatch(4, 31, 'a'), dispatch(5, 32, 'b'), dispatch(6, 41, 'b', true), dispatch(7, 43, 'a', false),
  dispatch(8, 46, 'action', null, 'edit'), dispatch(9, 47, 'action', false, 'edit'),
  result(10, 49, 'ptc'), event(11, 53, 'turn/end'),
]
const report = run({ events: ptc, firstActionId: 9, triggeredAt: startedAt - 723119,
  workersSettledAt: startedAt - 3, snapshotStartedAt: startedAt })
assert.equal(report.workerWaitMs, 723116)
assert.equal(report.firstActionMs, 723166)
assert.equal(report.firstTaskActionAt, startedAt + 47)
assert.equal(report.firstReplyAt, startedAt + 28)
assert.equal(report.firstSuccessfulToolAt, startedAt + 49)
assert.equal(report.snapshotToQueueMs, 20)
assert.equal(report.evidenceReads, 2)
assert.equal(report.evidenceErrors, 1)
assert.equal(report.recoveryReads, 2)
assert.equal(report.recoveryReadMs, 12)
assert.equal(run({ events: ptc, firstActionId: 7 }).firstActionMs, null)
assert.equal(run({ events: ptc, firstActionId: 8 }).firstActionMs, 46)
assert.equal(run({ events: [...ptc.slice(0, 6), event(6, 40, 'turn/end')] }).evidenceErrors, null)
const direct = run({ events: [...events.slice(0, 3), call(3, 32, 'session_handoff_read', 'r', {}),
  result(4, 34, 'r'), event(5, 40, 'turn/end')] })
assert.equal(direct.evidenceReads, 1)
assert.equal(direct.recoveryReadMs, 2)
for (const name of ['session_fill_step', 'read_project_doc']) {
  const fill = run({ events: [...events.slice(0, 3), call(3, 32, name, 'fill', {}), result(4, 34, 'fill'),
    event(5, 40, 'turn/end')], firstActionId: 3 })
  assert.equal(fill.firstSuccessfulToolAt, null)
  assert.equal(fill.firstActionMs, null)
  const nested = [...ptc.slice(0, 4), dispatch(4, 31, 'fill', null, name), dispatch(5, 32, 'fill', false, name),
    result(6, 34, 'ptc'), event(7, 40, 'turn/end')]
  for (const firstActionId of [3, 4, 5]) {
    const report = run({ events: nested, firstActionId })
    assert.equal(report.firstSuccessfulToolAt, null)
    assert.equal(report.firstActionMs, null)
  }
}
console.log('timing selftest: ok')
