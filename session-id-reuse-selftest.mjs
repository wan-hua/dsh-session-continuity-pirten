import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { installSessionIdReuse } from './session-id-reuse.js'
import { apply } from './index.js'

const model = { api: 'openai-responses', baseUrl: 'https://example.invalid/v1' }
class PiAiAdapter {
  snapshot = { models: { getModel: () => model } }
}
class DeepSeekAdapter extends PiAiAdapter {}
const pi = new PiAiAdapter()
const sessions = new Map()
const agents = { get(id) {
  const session = sessions.get(id)
  if (session && !session.detached) return { id, session }
} }
const subagents = {
  rootOf(agent) {
    while (agent?.session.header.parentSession) agent = agents.get(agent.session.header.parentSession)
    return agent
  },
}
let failWorkingDirectory = false
const workingDirectory = {
  get(session) {
    if (failWorkingDirectory && session.id === 'service-error') throw new Error('directory unavailable')
    return session.cwd ?? session.header.cwd
  },
  host: session => session.host,
}
// Workspace membership outlives the in-memory Session.
const membership = new Map()
const workspaceRegistry = { resolveBySession(id) {
  const workspace = membership.get(id)
  return workspace === null ? undefined : { id: workspace ?? 'main' }
} }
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
  get: name => ({ llm, sessions, agents, subagents, workspaceRegistry, workingDirectory })[name],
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
const dispose = installSessionIdReuse(ctx, () => config, session => ({
  reuseStep: session.step, step: session.step + (session.header.isSeeded ? 25 : 0),
}), id => {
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
function release(id) {
  const session = sessions.get(id)
  sessions.delete(id)
  events.emit('session/disposed', session)
}
function close(id) {
  status(id, 'idle')
  release(id)
}
function prepare(provider = 'p', model = 'm', adapter = pi) {
  llm.adapters.set(provider, { adapter })
  return llm.prepareCall({ provider, model })
}
async function request(id, step = 1, extra = {}, header = {}, adapter = pi, prepared) {
  if ('workspace' in header) membership.set(id, header.workspace)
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
assert.equal(info('short').reason, 'noMatch')
assert.deepEqual(changes, [undefined, 'short'])
const beforeRequest = Date.now()
assert.equal(await request('short', 19), 'short')
const { at, ...short } = info('short')
assert.ok(at >= beforeRequest && at <= Date.now())
assert.deepEqual(short, { status: 'own', cacheId: 'short', reason: 'notFirst', threshold: 20, model: 'm', api: model.api,
  eligibility: 'busy', eligibilityStep: 19, eligibilityThreshold: 20 })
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
  model: 'm', api: model.api, at: loan.at, eligibility: 'busy', eligibilityStep: 1, eligibilityThreshold: 20,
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
const serviceKey = await request('service-error', 1, {}, { cwd: '/service-error' })
status('service-error', 'idle')
assert.equal(info('service-error').eligibility, 'eligible')
failWorkingDirectory = true
assert.equal(await request('service-error', 2, {}, { cwd: '/service-error' }), 'service-error')
failWorkingDirectory = false
status('service-error', 'idle')
assert.equal(await request('service-error-borrower', 1, {}, { cwd: '/service-error' }), 'service-error-borrower')
assert.equal(await request('service-error', 3, {}, { cwd: '/service-error' }), serviceKey)
for (const [name, adapter] of [['unsupported', new DeepSeekAdapter()], ['unknown', pi]]) {
  const header = { cwd: `/${name}-route` }
  const id = `${name}-owner`
  await request(id, 1, {}, header)
  status(id, 'idle')
  assert.equal(info(id).eligibility, 'eligible')
  if (name === 'unknown') pi.snapshot = { models: { getModel: () => undefined } }
  await request(id, 2, {}, header, adapter)
  pi.snapshot = first
  status(id, 'idle')
  assert.equal(info(id).status, name)
  assert.equal(await request(`${name}-peer`, 1, {}, header), `${name}-peer`)
  await request(id, 3)
  status(id, 'idle')
  assert.equal(await request(`${name}-back`, 1, {}, header), id)
}
assert.equal(await request('side', 1, {}, { origin: 'side', parentSession: 'short' }), 'side')
assert.equal(await request('seeded', 1, {}, { isSeeded: true }), 'seeded')
assert.equal(await request('title', 1, { purpose: 'session-title' }), 'title')
assert.equal(await request('direct', 1, {}, {}, new DeepSeekAdapter()), 'direct')
assert.equal(info('side').reason, 'session')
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
assert.deepEqual(info('next'), { status: 'own', cacheId: 'next', reason: 'route', model: 'other', api: model.api,
  eligibility: 'busy', eligibilityStep: 2, eligibilityThreshold: 20, at: info('next').at })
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

// A fork's step here is local, after the projection excludes inherited history.
const root = { cwd: '/workers' }
const spawn = { ...root, origin: 'subagent', parentSession: 'root' }
const fork = { ...spawn, parentSession: 'native-parent', isSeeded: true }
sessions.set('cold-root', { id: 'cold-root', header: root })
const coldChild = { ...spawn, parentSession: 'cold-root' }
await request('cold-source', 1, {}, coldChild)
status('cold-source', 'idle')
// The Agent registry detaches before the Session store. A pane can first read in between.
sessions.get('cold-source').detached = true
assert.equal(info('cold-source').eligibility, 'route')
const beforeRelease = changes.length
release('cold-source')
assert.deepEqual(changes.slice(beforeRelease), ['cold-source'])
assert.equal(info('cold-source').eligibility, 'eligible')
assert.equal(info('cold-root'), undefined)
assert.equal(await request('cold-peer', 1, {}, coldChild), 'cold-source', 'no parent request or binding required')
const host = { id: 'machine-a', cwd: '/project' }
const onHost = (id, executionHost) => {
  sessions.set(id, { id, header: coldChild, host: executionHost })
  return request(id)
}
await onHost('remote', host)
close('remote')
assert.equal(await request('local', 1, {}, coldChild), 'local')
assert.equal(await onHost('other-host', { ...host, id: 'machine-b' }), 'other-host')
assert.equal(await onHost('other-host-cwd', { ...host, cwd: '/elsewhere' }), 'other-host-cwd')
assert.equal(await onHost('remote-peer', { ...host }), 'remote')
const peer = sessions.get('remote-peer')
peer.host = undefined
events.emit('session/event', peer, { type: 'workspace-root/change', data: { cwd: peer.header.cwd } })
close(peer.id)
assert.equal(await onHost('after-host-change', host), 'after-host-change')
assert.equal(await request(peer.id, 2, {}, coldChild), peer.id)
sessions.get(peer.id).host = host
assert.equal(await request(peer.id, 3), 'remote', 'returning to the original host restores the borrowed key')
await request('root', 1, {}, root)
status('root', 'idle')
await request('native-parent', 25, {}, spawn, new DeepSeekAdapter())
assert.equal(info('native-parent').reason, 'api')
assert.equal(await request('spawn', 1, {}, spawn), 'spawn', 'children cannot borrow a root ID')
assert.equal(await request('busy-peer', 1, {}, fork), 'busy-peer')
assert.equal(await request('spawn', 19), 'spawn')
status('spawn', 'idle')
assert.equal(info('spawn').eligibility, 'eligible')
assert.equal(await request('root-peer', 1, {}, root), 'root', 'roots cannot borrow a newer child ID')
assert.equal(await request('other-tree', 1, {}, { ...spawn, parentSession: 'root-peer' }), 'other-tree')
await request('root', 25, {}, root, new DeepSeekAdapter())
assert.equal(info('root').reason, 'api')
membership.set('root', 'other')
assert.equal(info('spawn').eligibility, 'route')
assert.equal(await request('different-workspace', 1, {}, fork), 'different-workspace')
membership.set('root', 'main')
assert.equal(await request('different-cwd', 1, {}, { ...fork, cwd: '/elsewhere' }), 'different-cwd')
assert.equal(await request('different-model', 1, { model: 'other' }, fork), 'different-model')
assert.deepEqual(await Promise.all([request('fork', 1, {}, fork), request('rival', 1, {}, fork)]), ['spawn', 'rival'])
assert.equal(info('spawn').targetId, 'fork')
assert.equal(info('fork').sourceSteps, 19)
close('fork')
membership.set('root', 'other')
assert.equal(info('fork').eligibility, 'route', 'a released child still follows its root workspace')
membership.set('root', 'main')
assert.equal(await request('next-spawn', 1, {}, spawn), 'spawn')
assert.equal(info('next-spawn').sourceId, 'fork')
assert.equal(info('next-spawn').sourceSteps, 1)
assert.equal(await request('next-spawn', 20), 'spawn')
status('next-spawn', 'idle')
assert.equal(info('next-spawn').eligibility, 'limit')
assert.equal(await request('at-child-limit', 1, {}, fork), 'at-child-limit')
status('at-child-limit', 'idle')
enable(false)
assert.equal(info('at-child-limit'), undefined)
assert.equal(await request('disabled-child', 1, {}, spawn), 'disabled-child')
assert.equal(info('disabled-child'), undefined)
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
events.emit('session/event', sessions.get('older'), { type: 'workspace-root/change' })
close('older')
assert.equal(info('older').eligibility, 'route')
assert.equal(await request('after-move-closed'), 'after-move-closed')

const ungrouped = { cwd: '/ungrouped', workspace: null }
await request('ungrouped', 1, {}, ungrouped)
status('ungrouped', 'idle')
assert.equal(info('ungrouped').eligibility, 'eligible')
close('ungrouped')
assert.equal(info('ungrouped').eligibility, 'eligible')
assert.equal(await request('ungrouped-next', 1, {}, ungrouped), 'ungrouped')
const groupA = { cwd: '/moved-workspace', workspace: 'A' }
await request('moved', 1, {}, groupA)
status('moved', 'idle')
membership.set('moved', 'B')
assert.equal(info('moved').eligibility, 'route')
close('moved')
assert.equal(info('moved').eligibility, 'route')
assert.equal(await request('moved-peer', 1, {}, groupA), 'moved-peer')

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
  // The host emits before the entity's write continuation publishes its new members.
  const change = { domain: 'workspace', table: 'workspaces', key: 'main', operation: 'put' }
  events.emit('domain/changed', change)
  await Promise.resolve()
  membership.set('source', null)
  await setImmediate()
  assert.equal((await read(donor))[0][1].eligibility, 'route')
  membership.set('source', 'main')
  events.emit('domain/changed', change)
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
