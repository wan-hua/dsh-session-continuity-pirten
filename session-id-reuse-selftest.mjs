import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { installSessionIdReuse } from './session-id-reuse.js'

const model = { api: 'openai-responses', baseUrl: 'https://example.invalid/v1' }
class PiAiAdapter {
  snapshot = { models: { getModel: () => model } }
}
class DeepSeekAdapter extends PiAiAdapter {}
const pi = new PiAiAdapter()
const sessions = new Map()
const workingDirectory = { get: session => session.cwd ?? session.header.cwd }
const workspaceRegistry = { resolveBySession: id => ({ id: sessions.get(id).header.workspace ?? 'main' }) }
const events = new EventEmitter()
const config = { sessionIdReuseEnabled: false, sessionIdReuseThreshold: 20 }
const llm = {
  adapters: new Map(),
  async prepareCall(route) {
    const registration = this.adapters.get(route.provider)
    const config = Object.freeze({ ...route })
    return { config, stream: options => this.adapterStream(options, { registration, config, dispatch: req => req }) }
  },
  adapterStream(options, prepared) {
    const request = this.forAdapter(options, prepared?.registration.adapter)
    return prepared ? prepared.dispatch(request) : request
  },
  forAdapter(options) {
    assert.equal(this, llm)
    return Object.freeze({ ...options, filtered: true })
  },
}
const original = { ...llm }
const ctx = {
  get: name => ({ llm, sessions, workspaceRegistry, workingDirectory })[name],
  on(name, fn) {
    events.on(name, fn)
    return () => events.off(name, fn)
  },
  accessor(name, hooks) {
    const method = name.slice('llm:'.length)
    assert.equal(llm[method], original[method])
    llm[method] = hooks.get(llm)
    return () => { llm[method] = original[method] }
  },
}
const dispose = installSessionIdReuse(ctx, () => config, session => ({ step: session.step }))
function enable(value) {
  config.sessionIdReuseEnabled = value
  events.emit('loader/volatile-update', [['sessionIdReuseEnabled']])
}
function status(id, status) {
  const session = sessions.get(id)
  session.status = status
  events.emit('agent/status', { agent: { session, status }, status })
}
function close(id) {
  status(id, 'idle')
  events.emit('session/disposed', sessions.get(id))
  sessions.delete(id)
}
function prepare(provider = 'p', model = 'm', adapter = pi) {
  llm.adapters.set(provider, { adapter })
  return llm.prepareCall({ provider, model })
}
async function request(id, step = 1, extra = {}, header = {}, adapter = pi, prepared) {
  if (!sessions.has(id)) sessions.set(id, { id, header: { cwd: '/w', isSeeded: false, ...header } })
  const session = sessions.get(id)
  if (session.status !== 'running') status(id, 'running')
  session.step = step
  const options = Object.freeze({ sessionId: id, provider: 'p', model: 'm', messages: Object.freeze([]), ...extra })
  const call = prepared ?? await prepare(options.provider, options.model, adapter)
  const result = call.stream(options)
  assert.equal(session.id, id)
  assert.equal(options.sessionId, id)
  assert.equal(result.messages, options.messages)
  assert.equal(result.filtered, true)
  assert.ok(Object.isFrozen(result))
  return result.sessionId
}

assert.equal(await request('disabled'), 'disabled')
status('disabled', 'idle')
enable(true)
assert.equal(await request('short'), 'short')
assert.equal(await request('short', 19), 'short')
assert.equal(await request('parallel'), 'parallel') // still running, not a candidate
status('short', 'idle')
assert.equal(await request('other-directory', 1, {}, { cwd: '/other' }), 'other-directory')
assert.equal(await request('other-workspace', 1, {}, { workspace: 'other' }), 'other-workspace')
assert.equal(await request('other-model', 1, { model: 'other' }), 'other-model')
assert.equal(await request('other-provider', 1, { provider: 'other' }), 'other-provider')
const first = pi.snapshot
const earlier = prepare()
pi.snapshot = { models: { getModel: () => ({ ...model, baseUrl: 'https://other.invalid/v1' }) } }
assert.equal(await request('other-url'), 'other-url')
status('other-url', 'idle')
// A provider reload between preparation and dispatch must not mix endpoints.
assert.equal(await request('old-endpoint', 1, {}, {}, pi, await earlier), 'short')
assert.equal(await request('new-endpoint'), 'other-url')
status('old-endpoint', 'idle')
pi.snapshot = { models: { getModel: () => ({ ...model, api: 'openai-completions' }) } }
assert.equal(await request('other-api'), 'other-api')
pi.snapshot = { models: { getModel: () => ({ ...model, api: 'unknown' }) } }
assert.equal(await request('unknown'), 'unknown')
status('unknown', 'idle')
assert.equal(await request('unknown-next'), 'unknown-next')
pi.snapshot = first
assert.equal(await request('child', 1, {}, { origin: 'subagent', parentSession: 'short' }), 'child')
assert.equal(await request('seeded', 1, {}, { isSeeded: true }), 'seeded')
assert.equal(await request('title', 1, { purpose: 'session-title' }), 'title')
assert.equal(await request('direct', 1, {}, {}, new DeepSeekAdapter()), 'direct')
assert.equal(await request('resumed', 3), 'resumed')
assert.deepEqual(await Promise.all([request('next'), request('concurrent')]), ['short', 'concurrent'])
sessions.get('short').cwd = '/elsewhere'
const resumed = await request('short', 20)
assert.notEqual(resumed, 'short') // donated ID belongs to next now
sessions.get('short').cwd = '/w'
assert.equal(await request('short', 21), resumed)
assert.equal(await request('short', 22, { model: 'other' }), resumed)
assert.equal(await request('next'), 'short') // retry
assert.notEqual(await request('next', 2, { model: 'other' }), 'short')
assert.equal(await request('next', 3), 'short') // switching back restores the original route's binding
assert.equal(await request('next', 20), 'short') // never switch mid-session
close('next')
assert.equal(await request('at-limit'), 'at-limit')
assert.equal(await request('next', 21), 'short') // not eligible to donate, but still owns its key
status('next', 'idle')
assert.equal(await request('over-limit'), 'over-limit')

close('at-limit')
assert.equal(await request('at-limit', 2), 'at-limit') // resumed before another session claimed it
assert.equal(await request('after-resume'), 'after-resume')
status('after-resume', 'idle')
status('after-resume', 'running')
assert.equal(await request('while-waking'), 'while-waking') // before the resumed agent's first request
status('after-resume', 'idle')
assert.equal(await request('borrower'), 'after-resume')
close('borrower')
assert.equal(await request('borrower', 2), 'after-resume')
assert.equal(await request('while-resumed'), 'while-resumed')
status('borrower', 'idle')
assert.equal(await request('third'), 'after-resume')
assert.equal(await request('competing'), 'competing')
assert.notEqual(await request('after-resume', 2), 'after-resume')
assert.notEqual(await request('borrower', 3), 'after-resume')
assert.equal(await request('third', 2), 'after-resume')
status('third', 'idle')
enable(false)
assert.equal(await request('third', 3), 'third')
enable(true)
assert.equal(await request('fresh'), 'fresh')
assert.equal(await request('third', 4), 'third')
assert.equal(await request('fresh', 2), 'fresh')
status('fresh', 'idle')
config.sessionIdReuseThreshold = 2
events.emit('loader/volatile-update', [['sessionIdReuseThreshold']])
assert.equal(await request('custom-limit'), 'custom-limit')
close('custom-limit')
assert.equal(await request('from-closed'), 'custom-limit')
config.sessionIdReuseThreshold = 1
status('from-closed', 'idle')
assert.equal(await request('minimum'), 'minimum')
config.sessionIdReuseThreshold = 2
assert.equal(await request('no-step', 0), 'no-step')
status('no-step', 'idle')
assert.equal(await request('no-donor'), 'no-donor')
assert.equal(llm.adapterStream({ sessionId: 'from-closed' }).sessionId, 'from-closed') // unprepared

await request('older')
await request('newer')
status('older', 'idle')
status('newer', 'idle')
assert.equal(await request('most-recent'), 'newer')
sessions.get('older').cwd = '/moved'
assert.equal(await request('after-move'), 'after-move')

for (let i = 0; i <= 64; i++) {
  await request(`closed-${i}`, 1, {}, { cwd: `/closed-${i}` })
  close(`closed-${i}`)
}
assert.equal(await request('evicted', 1, {}, { cwd: '/closed-0' }), 'evicted')
assert.equal(await request('retained', 1, {}, { cwd: '/closed-1' }), 'closed-1')
assert.equal(await request('most-recent', 2), 'newer') // live bindings are never evicted
dispose()
assert.deepEqual(llm, original)
assert.deepEqual(events.eventNames(), [])

// A conflicting accessor must not leave half the interception installed.
assert.throws(() => installSessionIdReuse({ ...ctx, accessor(name, hooks) {
  if (name === 'llm:adapterStream') throw new Error('conflicting accessor')
  return ctx.accessor(name, hooks)
} }, () => config), /conflicting accessor/)
assert.deepEqual(llm, original)
console.log('session ID reuse selftest: ok')
