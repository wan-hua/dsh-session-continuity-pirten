import { randomUUID } from 'node:crypto'

// Only protocols where pi-ai uses sessionId for prompt caching / request affinity.
// DeepSeek's native adapter also looks up the local session log with this ID.
const CACHE_APIS = new Set(['openai-responses', 'openai-completions', 'openai-codex-responses', 'azure-openai-responses'])

export function installSessionIdReuse(ctx, getConfig, getPressureState, onChange) {
  // One owner per cache ID. Only idle bindings have a positive step count.
  const bindings = new Map()
  const closed = new Set()
  // Observing an unsupported request or a loan must not evict a reusable binding.
  const records = new Map()
  const closedRecords = new Set()
  let release
  let unavailable

  function notify(id) {
    // UI updates cannot affect adapter dispatch.
    try { onChange?.(id)?.catch?.(() => {}) } catch {}
  }

  function record(id, value) {
    // Loans keep the original transfer time; other results describe this dispatch.
    value.at ??= Date.now()
    const previous = records.get(id)
    if (previous?.at === value.at && JSON.stringify(previous) === JSON.stringify(value)) return
    records.set(id, Object.freeze(value))
    notify(id)
  }

  function retain(id, entries, recent) {
    if (!entries.has(id)) return
    recent.add(id)
    if (recent.size <= 64) return
    const oldest = recent.values().next().value
    recent.delete(oldest)
    entries.delete(oldest)
    if (entries === records) notify(oldest)
  }

  function scopeOf(session, request, model) {
    const cwd = ctx.get('workingDirectory')?.get(session) ?? session.header.cwd
    if (!cwd) return
    const workspace = ctx.get('workspaceRegistry')?.resolveBySession(session.id)?.id
    return JSON.stringify([workspace, cwd, request.provider, request.model, model.api, model.baseUrl])
  }

  function claim(session, scope, request, model) {
    const { id } = session
    const step = getPressureState(session)?.step
    if (!Number.isSafeInteger(step) || step < 1) return
    const threshold = getConfig().sessionIdReuseThreshold
    let donor
    for (const [owner, binding] of bindings) {
      // The original owner must not use its donated ID, even after changing directories.
      if (binding.cacheId === id) return { scope, cacheId: randomUUID(), info: { status: 'fresh' } }
      if (step !== 1 || binding.scope !== scope || !binding.steps || binding.steps >= threshold) continue
      // A live session can move to another workspace while idle.
      const source = ctx.get('sessions').get(owner)
      if (!source || scopeOf(source, request, model) === scope) donor = owner
    }
    if (donor === undefined) {
      return { scope, cacheId: id, info: { status: 'own', reason: step === 1 ? 'noMatch' : 'notFirst', threshold } }
    }
    const { cacheId, steps } = bindings.get(donor)
    bindings.delete(donor)
    const at = Date.now()
    record(donor, { status: 'lent', cacheId, targetId: id, model: request.model, api: model.api, at })
    if (closed.delete(donor)) retain(donor, records, closedRecords)
    return { scope, cacheId, info: { status: 'reused', sourceId: donor, sourceSteps: steps, threshold, at } }
  }

  function forCache(request, models, isPiAi) {
    if (!release || request.purpose !== undefined || !request.sessionId) return request
    const { sessionId: id } = request
    let session
    function unchanged(status, reason, api) {
      record(id, { status, reason, model: request.model, ...(api && { api }) })
      return request
    }
    try {
      session = ctx.get('sessions')?.get(id)
      if (!session) return request
      closedRecords.delete(id)
      if (session.header.origin || session.header.parentSession || session.header.isSeeded) return unchanged('unsupported', 'session')
      if (!isPiAi) return unchanged('unsupported', 'api')
      const model = models?.getModel(request.provider, request.model)
      if (!model?.api) return unchanged('unknown', 'unknown')
      if (!CACHE_APIS.has(model.api)) return unchanged('unsupported', 'api', model.api)
      if (!model.baseUrl) return unchanged('unknown', 'unknown', model.api)
      const scope = scopeOf(session, request, model)
      if (!scope) return unchanged('unknown', 'unknown', model.api)
      closed.delete(id)
      let binding = bindings.get(id)
      if (!binding) {
        binding = claim(session, scope, request, model)
        if (!binding) return unchanged('unknown', 'unknown', model.api)
        bindings.set(id, binding)
      }
      binding.steps = 0
      // A temporary route change must neither export nor replace a borrowed key.
      if (binding.info.status !== 'reused') binding.scope = scope
      binding.onRoute = binding.scope === scope
      const info = binding.onRoute ? binding.info : { status: 'own', reason: 'route' }
      const cacheId = binding.onRoute ? binding.cacheId : id
      const result = cacheId === id ? request : Object.freeze({ ...request, sessionId: cacheId })
      record(id, { ...info, cacheId, model: request.model, api: model.api })
      return result
    } catch {
      // An incompatible optional service must never prevent a model call.
      if (session || records.has(id)) record(id, { status: 'unknown', reason: 'unknown' })
      return request
    }
  }

  function reset() {
    release?.()
    release = undefined
    unavailable = undefined
    bindings.clear()
    closed.clear()
    records.clear()
    closedRecords.clear()
  }

  function update() {
    if (!getConfig().sessionIdReuseEnabled) return reset()
    if (release) return
    const llm = ctx.get?.('llm')
    const prepare = llm?.prepareCall
    const stream = llm?.adapterStream
    if (typeof prepare !== 'function' || typeof stream !== 'function' || typeof llm?.adapters?.get !== 'function' ||
        typeof ctx.accessor !== 'function') {
      ctx.logger?.warn?.('session-handoff: this DSH build does not support session ID reuse')
      unavailable = Object.freeze({ status: 'unsupported', reason: 'host' })
      return
    }
    // DSH 0.4 captures the pi-ai catalog synchronously, before prepareCall's first
    // await. Reading adapter.snapshot at dispatch can pick a different endpoint.
    const catalogs = new WeakMap()
    function prepareCall(config, ...args) {
      const pending = prepare.call(this, config, ...args)
      if (this.adapters !== llm.adapters) return pending
      const adapter = this.adapters.get(config?.provider)?.adapter
      if (adapter?.constructor?.name !== 'PiAiAdapter') return pending
      const models = adapter.snapshot?.models
      return pending.then(call => {
        if (models && call.config) catalogs.set(call.config, models)
        return call
      })
    }
    function adapterStream(options, prepared) {
      if (this.adapters !== llm.adapters || typeof prepared?.dispatch !== 'function') return stream.call(this, options, prepared)
      const models = catalogs.get(prepared.config)
      const isPiAi = prepared.registration?.adapter?.constructor?.name === 'PiAiAdapter'
      // Wrap only the final dispatch, after the original forAdapter replay filter.
      return stream.call(this, options, { ...prepared, dispatch: request => prepared.dispatch(forCache(request, models, isPiAi)) })
    }
    const offPrepare = ctx.accessor('llm:prepareCall', { get: () => prepareCall })
    try {
      const offStream = ctx.accessor('llm:adapterStream', { get: () => adapterStream })
      release = () => { offStream(); offPrepare() }
    } catch (error) {
      offPrepare()
      throw error
    }
  }

  update()
  const off = [
    ctx.on('agent/status', ({ agent: { session }, status }) => {
      const binding = bindings.get(session.id)
      if (!binding) return
      closed.delete(session.id)
      binding.steps = 0
      if (status !== 'idle' || !binding.onRoute) return
      const steps = getPressureState(session)?.step
      if (!Number.isSafeInteger(steps) || steps < 1 || steps >= getConfig().sessionIdReuseThreshold) return
      binding.steps = steps
      // Prefer the most recently idle matching session.
      bindings.delete(session.id)
      bindings.set(session.id, binding)
    }),
    ctx.on('session/disposed', ({ id }) => {
      // Disposal evicts a Session from the store, not its history. Keep recent
      // closed bindings for resume, without retaining Session objects or logs.
      retain(id, bindings, closed)
      retain(id, records, closedRecords)
    }),
    ctx.on('loader/volatile-update', paths => {
      if (!paths.some(([key]) => key === 'sessionIdReuseEnabled')) return
      update()
      notify()
    }),
  ]
  function dispose() {
    for (const remove of off) remove()
    reset()
  }
  dispose.get = id => unavailable ?? records.get(id)
  return dispose
}
