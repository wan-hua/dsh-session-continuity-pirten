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
  let workspaceRefresh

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

  // null is the shared top-level pool; undefined means no eligible local owner.
  function poolOf(session) {
    if (session.header.origin === 'subagent') {
      const agent = ctx.get('agents')?.get(session.id)
      const root = agent && ctx.get('subagents')?.rootOf(agent)
      return typeof root?.id === 'string' && root.id ? root.id : undefined
    }
    if (session.header.origin || session.header.parentSession || session.header.isSeeded) return
    return null
  }

  const workspaceOf = id => ctx.get('workspaceRegistry')?.resolveBySession(id)?.id ?? null

  function directoryOf(session) {
    const directory = ctx.get('workingDirectory')
    const host = directory?.host?.(session)
    return { cwd: directory?.get(session) ?? session.header.cwd, hostId: host?.id, hostCwd: host?.cwd }
  }

  function sameDirectory(a, b) {
    return a.cwd === b.cwd && a.hostId === b.hostId && a.hostCwd === b.hostCwd
  }

  function sameScope(a, b) {
    return a.pool === b.pool && a.workspace === b.workspace && sameDirectory(a, b) &&
      a.provider === b.provider && a.model === b.model && a.api === b.api && a.baseUrl === b.baseUrl
  }

  function stepOf(session) {
    const state = getPressureState(session)
    return session.header.origin === 'subagent' ? state?.reuseStep : state?.step
  }

  function stillInScope(session, scope) {
    try {
      // Membership can change even after the Session has left the live store.
      return workspaceOf(scope.owner) === scope.workspace &&
        (!session || (poolOf(session) === scope.pool && sameDirectory(directoryOf(session), scope)))
    } catch { return false }
  }

  function claim(id, scope, step) {
    const threshold = getConfig().sessionIdReuseThreshold
    let donor
    for (const [owner, binding] of bindings) {
      // The original owner must not use its donated ID, even after changing directories.
      if (binding.cacheId === id) return { scope, cacheId: randomUUID(), info: { status: 'fresh' } }
      if (step !== 1 || !sameScope(binding.scope, scope) || eligibility(binding, binding.steps, threshold,
        ctx.get('sessions').get(owner)) !== 'eligible') continue
      donor = owner
    }
    if (donor === undefined) {
      return { scope, cacheId: id, info: { status: 'own' } }
    }
    const { cacheId, steps } = bindings.get(donor)
    bindings.delete(donor)
    const at = Date.now()
    record(donor, { status: 'lent', cacheId, targetId: id, model: scope.model, api: scope.api, at })
    if (closed.delete(donor)) retain(donor, records, closedRecords)
    return { scope, cacheId, info: { status: 'reused', sourceId: donor, sourceSteps: steps, threshold, at } }
  }

  function eligibility(binding, step, threshold, session) {
    if (binding.status !== 'idle') return 'busy'
    if (!binding.onRoute || !stillInScope(session, binding.scope)) return 'route'
    if (!Number.isSafeInteger(step) || step < 1 || !Number.isSafeInteger(threshold) || threshold < 1) return 'unknown'
    return step >= threshold ? 'limit' : 'eligible'
  }

  function forCache(request, models, isPiAi) {
    if (!release || request.purpose !== undefined || !request.sessionId) return request
    const { sessionId: id } = request
    let session
    function unchanged(status, reason, api) {
      const binding = bindings.get(id)
      if (binding) binding.onRoute = false
      record(id, { status, reason, model: request.model, ...(api && { api }) })
      return request
    }
    try {
      session = ctx.get('sessions')?.get(id)
      if (!session) return bindings.has(id) ? unchanged('unknown', 'unknown') : request
      closedRecords.delete(id)
      const pool = poolOf(session)
      if (pool === undefined) return unchanged('unsupported', 'session')
      if (!isPiAi) return unchanged('unsupported', 'api')
      const model = models?.getModel(request.provider, request.model)
      if (!model?.api) return unchanged('unknown', 'unknown')
      if (!CACHE_APIS.has(model.api)) return unchanged('unsupported', 'api', model.api)
      if (!model.baseUrl) return unchanged('unknown', 'unknown', model.api)
      const step = stepOf(session)
      const directory = directoryOf(session)
      if (!directory.cwd || !Number.isSafeInteger(step) || step < 1) return unchanged('unknown', 'unknown', model.api)
      const owner = pool ?? id
      const scope = { pool, owner, workspace: workspaceOf(owner), ...directory,
        provider: request.provider, model: request.model, api: model.api, baseUrl: model.baseUrl }
      closed.delete(id)
      let binding = bindings.get(id)
      if (!binding) {
        binding = claim(id, scope, step)
        bindings.set(id, binding)
      }
      binding.steps = 0
      binding.status = 'running'
      // A temporary route change must neither export nor replace a borrowed key.
      if (binding.info.status !== 'reused') binding.scope = scope
      binding.onRoute = sameScope(binding.scope, scope)
      const threshold = getConfig().sessionIdReuseThreshold
      let info = binding.info
      if (!binding.onRoute) info = { status: 'own', reason: 'route' }
      else if (info.status === 'own') info = { status: 'own', reason: step === 1 ? 'noMatch' : 'notFirst', threshold }
      const cacheId = binding.onRoute ? binding.cacheId : id
      const result = cacheId === id ? request : Object.freeze({ ...request, sessionId: cacheId })
      record(id, { ...info, cacheId, model: request.model, api: model.api,
        eligibility: 'busy', eligibilityStep: step, eligibilityThreshold: threshold })
      return result
    } catch {
      // An incompatible optional service must never prevent a model call.
      if (session || bindings.has(id) || records.has(id)) return unchanged('unknown', 'unknown')
      return request
    }
  }

  function reset() {
    clearImmediate(workspaceRefresh)
    workspaceRefresh = undefined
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
      binding.status = status
      binding.steps = 0
      if (status === 'idle') {
        const steps = stepOf(session)
        binding.steps = Number.isSafeInteger(steps) && steps > 0 ? steps : 0
        if (binding.onRoute) {
          // Prefer the most recently idle matching session.
          bindings.delete(session.id)
          bindings.set(session.id, binding)
        }
      }
      notify(session.id)
    }),
    ctx.on('domain/changed', ({ domain, table }) => {
      if (!bindings.size || domain !== 'workspace' || table !== 'workspaces') return
      // WorkspaceEntity publishes its new membership after the table write resolves.
      workspaceRefresh ??= setImmediate(() => {
        workspaceRefresh = undefined
        notify()
      })
    }),
    ctx.on('session/event', ({ id }, event) => {
      if (event.type !== 'workspace-root/change') return
      const binding = bindings.get(id)
      if (!binding) return
      // Don't export the old directory's key after disposal. Recheck on the next main request.
      binding.onRoute = false
      notify(id)
    }),
    ctx.on('session/disposed', ({ id }) => {
      // Disposal evicts a Session from the store, not its history. Keep recent
      // closed bindings for resume, without retaining Session objects or logs.
      retain(id, bindings, closed)
      retain(id, records, closedRecords)
      // A live child can lose its Agent before disposal switches to the saved tree.
      if (bindings.get(id)?.scope.pool) notify(id)
    }),
    ctx.on('loader/volatile-update', paths => {
      const keys = new Set(paths.map(([key]) => key))
      if (keys.has('sessionIdReuseEnabled')) update()
      if (keys.has('sessionIdReuseEnabled') || keys.has('sessionIdReuseThreshold')) {
        notify()
      }
    }),
  ]
  function dispose() {
    for (const remove of off) remove()
    reset()
  }
  dispose.get = id => {
    if (unavailable) return unavailable
    const current = records.get(id)
    const binding = bindings.get(id)
    if (!current?.eligibility || !binding) return current
    const session = ctx.get('sessions')?.get(id)
    const step = session ? stepOf(session) : binding.steps
    const threshold = getConfig().sessionIdReuseThreshold
    const value = eligibility(binding, step, threshold, session)
    if (current.eligibility === value && current.eligibilityStep === step && current.eligibilityThreshold === threshold) return current
    const next = Object.freeze({ ...current, eligibility: value, eligibilityStep: step, eligibilityThreshold: threshold })
    records.set(id, next)
    return next
  }
  return dispose
}
