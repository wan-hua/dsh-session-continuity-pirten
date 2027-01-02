import { randomUUID } from 'node:crypto'
import { isCredentialPlaceholder, isSecretKey, redactText } from './redaction-rules.js'

const tokenPattern = /\[\[DSHR:[0-9a-f-]{36}\]\]/g
const staticReplace = (_value, kind) => ({ email: '[EMAIL]', 'id-card': '[ID_CARD]', phone: '[PHONE]' }[kind] ?? '[REDACTED]')

function redactArguments(raw, replace) {
  replace ??= staticReplace
  let data
  try {
    data = JSON.parse(raw)
  } catch (error) {
    if (error instanceof SyntaxError) return redactText(raw, replace)
    throw error
  }
  let changed = false
  const json = JSON.stringify(data, (key, value) => {
    let next = value
    if (isSecretKey(key) && value != null) {
      const raw = String(value)
      next = isCredentialPlaceholder(raw) ? staticReplace(raw) : replace(raw)
    }
    else if (typeof value === 'string') next = redactText(value, replace)
    else if (typeof value === 'number' && Number.isInteger(value)) {
      const masked = redactText(String(value), replace)
      if (masked !== String(value)) next = masked
    }
    if (value !== next) changed = true
    return next
  })
  return changed ? json : raw
}

function redactMessage(message, replace) {
  const content = message.content.map(block => {
    if (block.type === 'text' || block.type === 'reasoning') {
      const text = redactText(block.text, replace)
      if (text !== block.text) return Object.freeze({ ...block, text })
    } else if (block.type === 'tool-call') {
      const args = redactArguments(block.arguments, replace)
      if (args !== block.arguments) return Object.freeze({ ...block, arguments: args })
    }
    return block
  })
  if (content.every((block, i) => block === message.content[i])) return message
  const result = { ...message, content: Object.freeze(content) }
  // Native signatures attest to the original assistant blocks, not the masked ones.
  if (message.role === 'assistant' && message.source?.replayState !== undefined) {
    const { replayState, ...source } = message.source
    result.source = Object.freeze(source)
  }
  return Object.freeze(result)
}

function restoreText(text, reverse) {
  return text.replace(tokenPattern, token => reverse.get(token) ?? token)
}

function restoreArguments(raw, reverse) {
  let data
  try {
    data = JSON.parse(raw)
  } catch (error) {
    if (error instanceof SyntaxError) return restoreText(raw, reverse)
    throw error
  }
  let changed = false
  const json = JSON.stringify(data, (key, value) => {
    const next = typeof value === 'string' ? restoreText(value, reverse) : value
    if (next !== value) changed = true
    return next
  })
  return changed ? json : raw
}

function restoreBlock(block, reverse) {
  if (block.type === 'text' || block.type === 'reasoning') {
    const text = restoreText(block.text, reverse)
    if (text !== block.text) return Object.freeze({ ...block, text })
  } else if (block.type === 'tool-call') {
    const args = restoreArguments(block.arguments, reverse)
    if (args !== block.arguments) return Object.freeze({ ...block, arguments: args })
  }
  return block
}

// Some gateways/models populate every advertised option. Narrow only the
// outbound PTC declaration, never a submitted call or the registry's schema.
function projectPtc(request, sessionId, omitEscalation) {
  const entry = request.tools?.length === 1 && request.tools[0]
  if (entry?.name !== 'run_code' || !entry.parameters?.properties?.sandbox_permissions ||
      entry.parameters.required?.some(key => key === 'sandbox_permissions' || key === 'justification') ||
      !omitEscalation?.(sessionId)) return request
  const { sandbox_permissions, justification, ...properties } = entry.parameters.properties
  const parameters = Object.freeze({ ...entry.parameters, properties: Object.freeze(properties), additionalProperties: false })
  return Object.freeze({ ...request, tools: Object.freeze([Object.freeze({ ...entry, parameters })]) })
}

export function installContentRedaction(ctx, getConfig, omitEscalation) {
  let release
  let offUnavailable
  const sessions = new Map()
  function isProtected(options, config = getConfig()) {
    return config.contentRedactionEnabled && !config.disabledSessionIds?.includes?.(options?.sessionId)
  }
  function update() {
    const redact = getConfig().contentRedactionEnabled
    if (!redact) sessions.clear()
    if (!redact && !omitEscalation) {
      release?.()
      release = undefined
      offUnavailable?.()
      offUnavailable = undefined
      return
    }
    if (release) return
    const llm = ctx.get?.('llm')
    const original = llm?.forAdapter
    function unavailable() {
      if (offUnavailable) return
      if (redact) ctx.logger?.warn?.('session-handoff: content redaction hook unavailable on this DSH build')
      offUnavailable = ctx.on('llm/stream', function (options, next) {
        if (isProtected(options)) throw new Error('session-handoff: model request blocked because the content redaction hook is unavailable')
        return next()
      })
    }
    if (typeof original !== 'function' || typeof ctx.accessor !== 'function') return unavailable()
    function stateFor(sessionId, provider) {
      let providers = sessions.get(sessionId)
      if (!providers) sessions.set(sessionId, providers = new Map())
      let state = providers.get(provider)
      if (!state) {
        state = { forward: new Map(), reverse: new Map(), history: new WeakMap() }
        providers.set(provider, state)
      }
      return state
    }
    function forAdapter(options, adapter) {
      const sessionId = typeof options?.sessionId === 'string' ? options.sessionId : ''
      const config = getConfig()
      if (!release || this.adapters !== llm.adapters || config.disabledSessionIds?.includes?.(sessionId)) {
        return original.call(this, options, adapter)
      }
      if (adapter?.constructor?.name !== 'PiAiAdapter') {
        if (isProtected(options, config)) throw new Error('session-handoff: model request blocked because the adapter does not support content redaction')
        return original.call(this, options, adapter)
      }
      let request = original.call(this, options, adapter)
      if (sessionId) request = projectPtc(request, sessionId, omitEscalation)
      if (!config.contentRedactionEnabled) return request
      try {
        const state = sessionId === '' ? undefined : stateFor(sessionId, options.provider)
        const replace = state ? value => {
          let token = state.forward.get(value)
          if (!token) {
            token = `[[DSHR:${randomUUID()}]]`
            state.forward.set(value, token)
            state.reverse.set(token, value)
          }
          return token
        } : staticReplace
        const system = typeof request.system === 'string' ? redactText(request.system, replace) : request.system
        const messages = request.messages.map(message => {
          if (state?.history.has(message)) return state.history.get(message)
          const masked = redactMessage(message, replace)
          if (state && Object.isFrozen(message) && Object.isFrozen(message.content) && message.content.every(Object.isFrozen)) {
            state.history.set(message, masked)
          }
          return masked
        })
        if (system === request.system && messages.every((m, i) => m === request.messages[i])) return request
        return Object.freeze({ ...request, ...(system === request.system ? {} : { system }), messages: Object.freeze(messages) })
      } catch {
        // Do not send the original on error or echo sensitive input in diagnostics.
        throw new Error('session-handoff: pi-ai request blocked because content redaction failed')
      }
    }
    let releaseAdapter
    try {
      releaseAdapter = ctx.accessor('llm:forAdapter', { get: () => forAdapter })
    } catch {
      return unavailable()
    }
    offUnavailable?.()
    offUnavailable = undefined
    const offStream = ctx.on('llm/stream', function (options, next) {
      if (!release || this.adapters !== llm.adapters) return next()
      const sessionId = typeof options?.sessionId === 'string' ? options.sessionId : ''
      const config = getConfig()
      if (!config.contentRedactionEnabled || !sessionId || config.disabledSessionIds?.includes?.(sessionId)) return next()
      const source = next()
      return (async function* () {
        let reverse
        for await (const chunk of source) {
          reverse ??= sessions.get(sessionId)?.get(options?.provider)?.reverse
          if (chunk.type === 'block-end') {
            if (!reverse?.size) {
              yield chunk
              continue
            }
            const block = restoreBlock(chunk.block, reverse)
            yield block === chunk.block ? chunk : Object.freeze({ ...chunk, block })
          } else yield chunk
        }
      })()
    })
    const offDisposed = ctx.on('session/disposed', session => sessions.delete(session.id))
    release = () => { offDisposed(); offStream(); releaseAdapter() }
  }
  update()
  const off = ctx.on('loader/volatile-update', paths => {
    if (paths.some(([key]) => key === 'contentRedactionEnabled')) update()
  })
  return () => { off(); release?.(); release = undefined; offUnavailable?.(); offUnavailable = undefined; sessions.clear() }
}
