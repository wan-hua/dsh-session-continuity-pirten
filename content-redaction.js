import { isSecretKey, redactText } from './redaction-rules.js'

// pi-ai parses tool arguments as JSON. Match decoded values, not their escapes.
function redactArguments(raw) {
  let data
  try {
    data = JSON.parse(raw)
  } catch (error) {
    if (error instanceof SyntaxError) return redactText(raw)
    throw error
  }
  let changed = false
  const json = JSON.stringify(data, (key, value) => {
    let next = value
    if (isSecretKey(key) && value != null) next = '[REDACTED]'
    else if (typeof value === 'string') next = redactText(value)
    else if (typeof value === 'number' && Number.isInteger(value)) {
      const masked = redactText(String(value))
      if (masked !== String(value)) next = masked
    }
    if (value !== next) changed = true
    return next
  })
  return changed ? json : raw
}

function redactMessage(message) {
  const content = message.content.map(block => {
    if (block.type === 'text' || block.type === 'reasoning') {
      const text = redactText(block.text)
      if (text !== block.text) return Object.freeze({ ...block, text })
    } else if (block.type === 'tool-call') {
      const args = redactArguments(block.arguments)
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

export function installContentRedaction(ctx, getConfig) {
  let release
  function update() {
    if (!getConfig().contentRedactionEnabled) {
      release?.()
      release = undefined
      return
    }
    if (release) return
    const llm = ctx.get?.('llm')
    const original = llm?.forAdapter
    if (typeof original !== 'function' || typeof ctx.accessor !== 'function') {
      ctx.logger?.warn?.('session-handoff: content redaction unavailable on this DSH build')
      return
    }
    // Repeated steps share frozen history. Never retain a Session or cache mutable input.
    const history = new WeakMap()
    function forAdapter(options, adapter) {
      const request = original.call(this, options, adapter)
      if (!release || this.adapters !== llm.adapters || adapter?.constructor?.name !== 'PiAiAdapter') return request
      const sessionId = typeof options?.sessionId === 'string' ? options.sessionId : ''
      if (sessionId !== '' && getConfig().disabledSessionIds?.includes?.(sessionId)) return request
      try {
        const system = typeof request.system === 'string' ? redactText(request.system) : request.system
        const messages = request.messages.map(message => {
          if (history.has(message)) return history.get(message)
          const masked = redactMessage(message)
          if (Object.isFrozen(message) && Object.isFrozen(message.content) && message.content.every(Object.isFrozen)) {
            history.set(message, masked)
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
    release = ctx.accessor('llm:forAdapter', { get: () => forAdapter })
  }
  update()
  const off = ctx.on('loader/volatile-update', paths => {
    if (paths.some(([key]) => key === 'contentRedactionEnabled')) update()
  })
  return () => { off(); release?.(); release = undefined }
}
