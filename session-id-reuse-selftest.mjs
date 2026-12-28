import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { installSessionIdReuse } from './session-id-reuse.js'
import { apply } from './index.js'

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
const changes = []
const dispose = installSessionIdReuse(ctx, () => config, session => ({ step: session.step }), id => {
  changes.push(id)
  if (id === 'old-endpoint') throw new Error('observer failed')
})
const info = dispose.get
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
assert.equal(info('disabled'), undefined)
status('disabled', 'idle')
enable(true)
assert.deepEqual(changes, [undefined])
assert.equal(await request('short'), 'short')
assert.deepEqual(changes, [undefined, 'short'])
const beforeRequest = Date.now()
assert.equal(await request('short', 19), 'short')
const { at, ...short } = info('short')
assert.ok(at >= beforeRequest && at <= Date.now())
assert.deepEqual(short, { status: 'own', cacheId: 'short', reason: 'noMatch', threshold: 20, model: 'm', api: model.api, eligibility: 'busy' })
assert.equal(await request('parallel'), 'parallel') // still running, not a candidate
assert.equal(info('short').eligibility, 'busy')
status('short', 'idle')
assert.equal(info('short').eligibility, 'eligible')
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
const beforeLoan = Date.now()
assert.equal(await request('old-endpoint', 1, {}, {}, pi, await earlier), 'short')
const loan = info('old-endpoint')
assert.ok(loan.at >= beforeLoan && loan.at <= Date.now())
assert.deepEqual(loan, {
  status: 'reused', cacheId: 'short', sourceId: 'short', sourceSteps: 19, threshold: 20,
  model: 'm', api: model.api, at: loan.at, eligibility: 'busy',
})
assert.ok(Object.isFrozen(loan))
assert.deepEqual(info('short'), { status: 'lent', cacheId: 'short', targetId: 'old-endpoint', model: 'm', api: model.api, at: loan.at })
assert.deepEqual(changes.slice(-2), ['short', 'old-endpoint'])
assert.equal(await request('new-endpoint'), 'other-url')
assert.doesNotMatch(JSON.stringify(info('new-endpoint')), /https|baseUrl|scope|other.invalid/)
status('old-endpoint', 'idle')
pi.snapshot = { models: { getModel: () => ({ ...model, api: 'openai-completions' }) } }
assert.equal(await request('other-api'), 'other-api')
pi.snapshot = { models: { getModel: () => ({ ...model, api: 'unknown' }) } }
assert.equal(await request('unknown'), 'unknown')
assert.equal(info('unknown').status, 'unsupported')
assert.equal(info('unknown').reason, 'api')
assert.equal(info('unknown').cacheId, undefined)
status('unknown', 'idle')
assert.equal(await request('unknown-next'), 'unknown-next')
pi.snapshot = first
assert.equal(await request('child', 1, {}, { origin: 'subagent', parentSession: 'short' }), 'child')
assert.equal(await request('seeded', 1, {}, { isSeeded: true }), 'seeded')
assert.equal(await request('title', 1, { purpose: 'session-title' }), 'title')
assert.equal(await request('direct', 1, {}, {}, new DeepSeekAdapter()), 'direct')
assert.equal(info('child').reason, 'session')
assert.equal(info('seeded').reason, 'session')
assert.equal(info('title'), undefined)
assert.equal(info('direct').status, 'unsupported')
assert.equal(info('direct').cacheId, undefined)
assert.equal(await request('resumed', 3), 'resumed')
assert.equal(info('resumed').reason, 'notFirst')
assert.deepEqual(await Promise.all([request('next'), request('concurrent')]), ['short', 'concurrent'])
const next = info('next')
assert.equal(next.sourceId, 'old-endpoint')
assert.equal(next.cacheId, 'short')
assert.equal(info('old-endpoint').targetId, 'next')
assert.equal(info('short').targetId, 'old-endpoint')
assert.equal(await request('next', 1, { purpose: 'session-title' }), 'next')
assert.equal(info('next'), next)
sessions.get('short').cwd = '/elsewhere'
const resumed = await request('short', 20)
assert.notEqual(resumed, 'short') // donated ID belongs to next now
assert.equal(info('short').status, 'fresh')
assert.equal(info('short').cacheId, resumed)
sessions.get('short').cwd = '/w'
assert.equal(await request('short', 21), resumed)
assert.equal(await request('short', 22, { model: 'other' }), resumed)
assert.equal(await request('next'), 'short') // retry
assert.equal(info('next'), next)
assert.notEqual(await request('next', 2, { model: 'other' }), 'short')
assert.deepEqual(info('next'), { status: 'own', cacheId: 'next', reason: 'route', model: 'other', api: model.api, eligibility: 'busy', at: info('next').at })
assert.equal(await request('next', 2, {}, {}, new DeepSeekAdapter()), 'next')
assert.equal(info('next').status, 'unsupported')
assert.equal(info('next').cacheId, undefined)
assert.equal(await request('next', 3), 'short') // switching back restores the original route's binding
assert.equal(info('next').sourceId, next.sourceId)
assert.equal(info('next').eligibility, 'busy')
assert.equal(await request('next', 20), 'short') // never switch mid-session
close('next')
assert.equal(await request('at-limit', 20), 'at-limit')
status('at-limit', 'idle')
assert.equal(info('at-limit').eligibility, 'limit')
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
assert.equal(changes.at(-1), undefined)
assert.equal(info('third'), undefined)
assert.equal(info('short'), undefined)
assert.equal(await request('third', 3), 'third')
enable(true)
assert.equal(await request('fresh'), 'fresh')
assert.equal(await request('third', 4), 'third')
assert.equal(await request('fresh', 2), 'fresh')
status('fresh', 'idle')
config.sessionIdReuseThreshold = 2
events.emit('loader/volatile-update', [['sessionIdReuseThreshold']])
assert.equal(info('fresh').eligibility, 'limit')
assert.equal(await request('custom-limit'), 'custom-limit')
close('custom-limit')
assert.equal(await request('from-closed'), 'custom-limit')
assert.equal(info('custom-limit').status, 'lent')
assert.equal(info('from-closed').threshold, 2)
config.sessionIdReuseThreshold = 1
status('from-closed', 'idle')
assert.equal(await request('minimum'), 'minimum')
config.sessionIdReuseThreshold = 2
assert.equal(await request('no-step', 0), 'no-step')
assert.equal(info('no-step').status, 'unknown')
status('no-step', 'idle')
assert.equal(await request('no-donor'), 'custom-limit') // eligibility uses the current threshold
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
assert.equal(info('closed-0'), undefined)
assert.equal(info('closed-1').status, 'own')
for (let i = 0; i <= 64; i++) {
  await request(`unsupported-${i}`, 1, {}, {}, new DeepSeekAdapter())
  close(`unsupported-${i}`)
}
assert.equal(info('unsupported-0'), undefined)
assert.equal(info('closed-1'), undefined) // observing unsupported calls cannot evict an eligible binding
assert.equal(await request('evicted', 1, {}, { cwd: '/closed-0' }), 'evicted')
assert.equal(await request('retained', 1, {}, { cwd: '/closed-1' }), 'closed-1')
assert.equal(info('closed-1').targetId, 'retained')
assert.equal(await request('most-recent', 2), 'newer') // live bindings are never evicted
pi.snapshot = { models: { getModel: () => { throw new Error('unavailable catalog') } } }
assert.equal(await request('most-recent', 3), 'most-recent')
assert.equal(info('most-recent').status, 'unknown')
assert.equal(info('most-recent').cacheId, undefined)
pi.snapshot = first
dispose()
assert.equal(info('retained'), undefined)
assert.deepEqual(llm, original)
assert.deepEqual(events.eventNames(), [])

const unsupported = installSessionIdReuse({ ...ctx, accessor: undefined }, () => config)
assert.deepEqual(unsupported.get('session'), { status: 'unsupported', reason: 'host' })
enable(false)
assert.equal(unsupported.get('session'), undefined)
unsupported()

// A conflicting accessor must not leave half the interception installed.
enable(true)
assert.throws(() => installSessionIdReuse({ ...ctx, accessor(name, hooks) {
  if (name === 'llm:adapterStream') throw new Error('conflicting accessor')
  return ctx.accessor(name, hooks)
} }, () => config), /conflicting accessor/)
assert.deepEqual(llm, original)

// Run both the dispatch hook and its owner-only feed. A loan refreshes an idle
// donor even if the donor's log receives no new events.
{
  let route, cleanup
  const services = {
    sessionProjections: { register: () => ({ stateOf: session => ({ step: session.step }) }) },
    connection: { fetch: { register(entry) { route = entry; return () => { route = undefined } } } },
  }
  await apply({ ...ctx, get: name => services[name] ?? ctx.get(name), effect: setup => { cleanup = setup() } }, config)
  assert.deepEqual(route.methods, ['GET'])
  assert.equal(route.path, '/api/session-handoff/reuse')
  const url = `http://localhost${route.path}`
  assert.equal((await route.fetch(new Request(url))).status, 400)
  const open = async (id, signal) => {
    const response = await route.fetch(new Request(`${url}?session=${id}`, { signal }))
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('content-type'), 'text/event-stream')
    return response.body.getReader()
  }
  const read = async reader => JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6))
  const abort = new AbortController()
  const donor = await open('source', abort.signal)
  assert.deepEqual(await read(donor), [['source', null]])
  await request('unrelated')
  await request('source')
  assert.equal((await read(donor))[0][1].status, 'own')
  status('source', 'idle')
  assert.equal((await read(donor))[0][1].eligibility, 'eligible')
  config.sessionIdReuseThreshold = 1
  events.emit('loader/volatile-update', [['sessionIdReuseThreshold']])
  assert.equal((await read(donor))[0][1].eligibility, 'limit')
  config.sessionIdReuseThreshold = 2
  events.emit('loader/volatile-update', [['sessionIdReuseThreshold']])
  assert.equal((await read(donor))[0][1].eligibility, 'eligible')
  const split = await open('source&session=target')
  await read(split)
  const slow = await open('target')
  const cacheId = await request('target')
  assert.equal((await read(donor))[0][1].targetId, 'target')
  const pair = new Map(await read(split))
  assert.equal(pair.get('source').targetId, 'target')
  assert.equal(pair.get('target')?.sourceId, 'source', 'a loan updates both panes in one snapshot')
  assert.deepEqual(await read(slow), [['target', null]])
  assert.equal((await read(slow))[0][1].cacheId, cacheId)
  await slow.cancel()
  const target = await open('target')
  const [[id, details]] = await read(target)
  assert.equal(id, 'target')
  assert.equal(details.cacheId, cacheId)
  assert.equal(details.sourceId, 'source')
  assert.equal(details.status, 'reused')
  abort.abort()
  assert.equal((await donor.read()).done, true)
  enable(false)
  assert.deepEqual(await read(target), [['target', null]])
  assert.deepEqual(await read(split), [['source', null], ['target', null]])
  await split.cancel()
  await target.cancel()
  const remaining = await open('source')
  await read(remaining)
  cleanup()
  assert.equal((await remaining.read()).done, true)
  assert.equal(route, undefined)
  assert.deepEqual(events.eventNames(), [])
}
console.log('session ID reuse selftest: ok')
