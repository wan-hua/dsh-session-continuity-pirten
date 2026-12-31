import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { changedSource, recover, reserve } from './delivery.js'
import { locator } from './checkpoint.js'
import { backgroundRoster, settleBackground } from './background.js'

const background = { from: 0, cwd: 'project', workers: [{ id: 'child' }], status: 'running' }
const record = { source: 'root', background }
const task = { id: 'task-1', status: 'completed', revision: 3, ownerId: 'child' }
const progress = { type: 'team/task', data: { version: 2, teamId: 'root', task } }
const start = { type: 'turn/start', data: { turn: 2 } }
const end = { type: 'turn/end', data: { turn: 2, reason: { kind: 'blocked' } } }
const message = (kind, form) => ({ role: 'user', id: kind, source: { kind, form, senderSessionId: 'child' } })
const relay = message('agent-message', 'relay')
const notice = message('subagent-settled', 'notice')
const human = { role: 'user', id: 'h', source: { kind: 'user' } }
const splice = (target, inserted, extra) => ({ type: 'agent/inbox/spliced', data: { target, start: 0, inserted, ...extra } })
const insert = splice('next-turn', [notice])
const claim = splice('next-turn', [], { removedCount: 1 })
const normal = [insert, start, claim, end]
const steering = [splice('next-step', [relay]), start, splice('next-step', [], { removedCount: 1 }), end]
const changed = tail => changedSource(tail, record)
assert.equal(changed([progress, ...normal]), false)
assert.equal(changed(steering), false)
assert.equal(changed([steering[0], insert, start, steering[2], claim, end]), false)
assert.equal(changed([{ type: 'user/message', data: relay, surfaceOp: 'append' }]), false)
assert.equal(changedSource(normal), true)
assert.equal(changedSource([progress], { source: 'root' }), true)
assert.equal(changedSource(normal, { ...record, background: { workers: [] } }), true)
for (const tail of [
  [start, end], [insert, start, end], [claim], [insert, start, claim],
  [insert, start, claim, { ...end, data: { turn: 3, reason: { kind: 'blocked' } } }],
  [insert, start, claim, { ...end, data: { turn: 2, reason: { kind: 'completed' } } }],
  [insert, start, claim, { type: 'step/start', data: { turn: 2 } }, end],
  [insert, start, splice('next-step', [], { removedCount: 1 }), end],
  [insert, start, splice('next-turn', [], { removedCount: 1, outcome: 'canceled' }), end],
  [splice('next-turn', [human, notice])], [splice('next-turn', [notice], { removedCount: 1 })],
  [splice('next-step', [{ ...relay, source: { ...relay.source, senderSessionId: 'foreign' } }])],
  [{ type: 'user/message', data: human, surfaceOp: 'append' }],
  [{ type: 'user/message', data: notice, surfaceOp: { op: 'replace' } }],
  [{ ...progress, data: { ...progress.data, teamId: 'other' } }],
  [{ ...progress, data: { ...progress.data, task: { ...task, ownerId: 'foreign' } } }],
  [{ ...progress, data: { ...progress.data, task: { ...task, status: 'deleted' } } }],
  [{ type: 'workspace-root/change' }], [{ type: 'team/mode' }], [{ type: 'unknown' }],
]) assert.equal(changed(tail), true, JSON.stringify(tail))

// Missing capabilities, unknown branches, external work and unrelated roots must use the wait path.
{
  const agent = { id: 'root', session: { id: 'root', seq: 6 }, inject() {}, wake() {} }
  const child = { id: 'child' }
  const row = { kind: 'child', mode: 'continuable', id: 'child', activity: 'running' }
  const service = { rootOf: () => agent, waitForTreeWork: async () => false, listDescendants: async () => [row] }
  const query = { readSession() {} }
  const agents = new Map([[child.id, child]])
  const roster = overrides => backgroundRoster({ agent, service, query, agents, from: 2, cwd: 'project', ...overrides })
  const state = await roster()
  assert.equal(state.from, 2)
  assert.equal(state.workers[0].since, 6)
  for (const overrides of [{ query: null }, { agents: new Map() }, { service: {} }, { from: 7 },
    { service: { ...service, rootOf: worker => worker } }]) assert.equal(await roster(overrides), undefined)
  for (const rows of [[], [{ ...row, activity: 'inactive' }], [{ ...row, mode: 'external' }],
    [{ ...row, mode: 'unknown' }], [row, { kind: 'diagnostic', id: 'missing' }]]) {
    assert.equal(await roster({ service: { ...service, listDescendants: async () => rows } }), undefined)
  }
  const joinState = { from: 2, running: new Set(), messages: new Map(), results: new Map(), ended: new Map() }
  const noticeAt = (seq, id) => ({ seq, type: 'user/message', data: { ...notice,
    source: { ...notice.source, senderSessionId: id, stopReason: 'completed' } } })
  agent.session.readEvents = async () => [noticeAt(3, child.id)]
  const settle = () => settleBackground({ agent, service, agents, query, record: { ...record, background: state },
    join: joinState, successors: new Map(), signal: new AbortController().signal, pending: () => [], allowed: () => true })
  row.activity = 'inactive'
  await assert.rejects(settle(), /Cannot confirm worker settlement/)
  agent.session.readEvents = async () => [noticeAt(6, child.id), noticeAt(7, 'foreign')]
  await assert.rejects(settle(), /Unverified worker: foreign/)
}

const tmp = fileURLToPath(new URL('./.tmp/', import.meta.url))
await mkdir(tmp, { recursive: true })
const cwd = await mkdtemp(join(tmp, 'background-delivery-'))
try {
  const session = { id: record.source, seq: 3 }
  const handoffPath = join(cwd, 'handoff.md')
  await writeFile(handoffPath, '# handoff\n')
  let saved, seq
  const options = {
    session, handoffPath, cwd, sourceEndExclusive: 2, events: [], background, automatic: true,
    verifiedClaims: [], pending: false, workspace: 'project', timings: { startedAt: 1, triggeredAt: 1, snapshotStartedAt: 1 },
    prompt: 'Continue', state: {}, save(value) { saved = value; seq = session.seq++ },
  }
  const reservation = await reserve(options)
  assert.deepEqual(saved.background, background)
  assert.equal(reservation.payload.text, locator(record.source, seq) + '\nContinue')
  assert.deepEqual(await recover(saved), JSON.parse(JSON.stringify(reservation)))
  saved = undefined
  let offset = 4
  const unstable = { id: record.source, get seq() { return offset++ } }
  await assert.rejects(reserve({ ...options, session: unstable }), /Source changed during reservation/)
  assert.equal(saved, undefined)
} finally {
  await rm(cwd, { recursive: true, force: true })
}
console.log('background-delivery-selftest: ok')
