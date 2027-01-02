import assert from 'node:assert/strict'
import { digest, locator } from '../lib/checkpoint.js'
import { relayReport } from '../lib/relay.js'

function fixture() {
  const agents = new Map()
  const sessions = { flush: async () => true }
  const workspaceRegistry = { archivedSessionIds: [] }
  const services = { agents, sessions, workspaceRegistry }
  const ctx = { get: name => services[name] }
  function create(id) {
    const log = []
    const append = (type, data) => log.push({ type, data, seq: log.length })
    const inbox = { nextStep: [], nextTurn: [] }
    const agent = {
      id, log, append, inbox, wakes: 0, status: 'idle',
      session: { id, header: {}, inheritedEventCount: 0, get seq() { return log.length },
        readEvents: async (from = 0) => log.slice(from), snapshotEvents: from => log.slice(from) },
      inject(message) {
        append('agent/inbox/spliced', { inserted: [message] })
        inbox.nextStep.push(message)
      },
      wake() {
        agent.wakes++
        append('user/message', inbox.nextStep.shift())
      },
    }
    agents.set(id, agent)
    return agent
  }
  function connect(a, b) {
    const source = a.id, target = b.id, seq = a.log.length
    const requestId = 'handoff-v1-' + digest(source + target)
    const text = locator(source, seq) + '\nContinue.'
    const record = { source, target, requestId, hash: digest(text), start: 0, sourceEndExclusive: seq, workspace: 'test' }
    a.append('user/message', { source: { kind: 'session-handoff', status: 'pending', record: { ...record, stage: 'reserved' } } })
    const input = { id: requestId, role: 'user', source: { kind: 'user', rpcId: requestId }, content: [{ type: 'text', text }] }
    b.append('agent/inbox/spliced', { inserted: [input] })
    b.append('turn/start', { turn: 1 })
    b.append('user/message', input)
    b.append('assistant/message', { turn: 1, message: { content: [{ type: 'text', text: 'Ready' }] } })
    const confirmed = { ...record, stage: 'resumed', confirmation: 'text' }
    a.append('user/message', { source: { kind: 'session-handoff', status: 'succeeded', newSessionId: target, record: confirmed } })
    return confirmed
  }
  const a = create('a'), b = create('b'), c = create('c')
  const record = connect(a, b)
  const args = { ctx, record, key: 'bg-' + record.requestId, text: 'Worker finished.', allowed: () => true }
  return { a, b, c, connect, services, send: more => relayReport({ ...args, ...more }) }
}

{
  const { b, c, connect, send } = fixture()
  assert.deepEqual(await send(), { target: 'b', duplicate: false })
  assert.equal(b.log.at(-1).data.source.kind, 'session-handoff-result')
  assert.equal(b.log.at(-1).data.source.source, 'a')
  await assert.rejects(send({ text: 'different report' }), /Conflicting/)
  connect(b, c)
  assert.deepEqual(await send(), { target: 'b', duplicate: true })
  assert.equal(b.wakes, 1)
  assert.equal(c.wakes, 0)
}

{
  const { b, c, connect, send } = fixture()
  connect(b, c)
  await assert.rejects(send({ allowed: a => a !== b }), /access denied/)
  await assert.rejects(send({ blocked: a => a === c }), /not ready/)
  assert.deepEqual(await send(), { target: 'c', duplicate: false })
  assert.equal(b.wakes, 0)
  assert.equal(c.wakes, 1)
}

for (const [mutate, reason] of [
  [({ a }) => { a.log[0].data.source.record.target = 'other' }, /verify/],
  [({ a }) => { a.log[0].data.source.record.stage = 'conflict' }, /verify/],
  [({ b }) => { b.log[3].data.interrupted = true }, /verify/],
  [({ b }) => { b.log[2].data.content[0].text += ' edit' }, /verify/],
  [({ b }) => { b.session.header.origin = 'subagent' }, /Invalid/],
  [({ b }) => { b.inbox.hasPending = true }, /parked input/],
  [({ b }) => b.append('user/message', { source: { kind: 'session-handoff', status: 'pending' } }), /Unconfirmed/],
  [({ b, c, connect }) => { connect(b, c).workspace = 'elsewhere' }, /workspace/],
  [({ a, b, connect }) => connect(b, a), /Circular/],
  [({ services }) => services.workspaceRegistry.archivedSessionIds.push('b'), /not ready/],
]) {
  const f = fixture()
  mutate(f)
  await assert.rejects(f.send(), reason)
  assert.equal(f.b.wakes + f.c.wakes, 0)
}

{
  const { send, b } = fixture()
  const both = await Promise.all([send(), send()])
  assert.equal(both.filter(result => !result.duplicate).length, 1)
  assert.equal(b.wakes, 1)
}

{
  const { send, services, b } = fixture()
  services.sessions.flush = async () => false
  await assert.rejects(send(), /durability/)
  services.sessions.flush = async () => true
  assert.equal((await send()).duplicate, true)
  assert.equal(b.wakes, 1)
}

{
  const { send, b } = fixture()
  const wake = b.wake
  b.wake = () => { throw new Error('wake interrupted') }
  await assert.rejects(send(), /wake interrupted/)
  b.wake = wake
  const [queued] = b.inbox.nextStep
  b.inbox.nextStep[0] = { ...queued, source: { kind: 'user' } }
  await assert.rejects(send(), /claim not verified/)
  assert.equal(b.wakes, 0)
  b.inbox.nextStep[0] = queued
  assert.equal((await send()).duplicate, true)
  assert.equal(b.wakes, 1)
  assert.equal(b.log.filter(e => e.type === 'agent/inbox/spliced').length, 2, 'one continuation and one report')
}

for (const retry of [false, true]) {
  const { send, b } = fixture()
  if (retry) {
    b.wake = () => { throw new Error('wake interrupted') }
    await assert.rejects(send(), /wake interrupted/)
  }
  b.wake = () => { b.inbox.nextStep.length = 0 }
  await assert.rejects(send(), /admission unconfirmed/, 'verify the receipt after every wake')
  await assert.rejects(send(), /claim not verified/)
  assert.equal(b.log.filter(e => e.type === 'agent/inbox/spliced').length, 2)
}

{
  const { send, b } = fixture()
  b.wake = () => { b.inbox.nextStep.length = 0; throw new Error('claim interrupted') }
  await assert.rejects(send(), /claim interrupted/)
  await assert.rejects(send(), /claim not verified/)
  assert.equal(b.log.filter(e => e.type === 'agent/inbox/spliced').length, 2)
}

{
  const { send, b, c, connect } = fixture()
  connect(b, c)
  const read = c.session.readEvents
  c.session.readEvents = async (...args) => {
    b.append('assistant/message', { turn: 2, message: { content: [{ type: 'text', text: 'changed' }] } })
    return read(...args)
  }
  await assert.rejects(send(), /access denied/)
  assert.equal(c.wakes, 0)
}

{
  const { send, b, services } = fixture()
  let enabled = true
  services.sessions.flush = async () => { enabled = false; return true }
  await assert.rejects(send({ allowed: () => enabled }), /access denied/)
  assert.equal(b.wakes, 1)
  assert.equal(b.log.at(-1).data.source.kind, 'session-handoff-result')
}

console.log('relay-selftest: ok')
