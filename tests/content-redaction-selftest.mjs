import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { installContentRedaction } from '../lib/content-redaction.js'

class PiAiAdapter {}
class DeepSeekAdapter {}
const pi = new PiAiAdapter()
const llm = { adapters: new Map(), forAdapter(request) {
  assert.equal(this, llm)
  return request.filtered ? request : Object.freeze({ ...request, filtered: true })
} }
const original = llm.forAdapter
const events = new EventEmitter()
const config = { contentRedactionEnabled: false, disabledSessionIds: [] }
const ctx = {
  get: key => key === 'llm' ? llm : undefined,
  accessor(name, hooks) {
    assert.equal(name, 'llm:forAdapter')
    assert.equal(llm.forAdapter, original)
    llm.forAdapter = hooks.get(llm)
    return () => { llm.forAdapter = original }
  },
  on(event, listener) {
    events.on(event, listener)
    return () => events.off(event, listener)
  },
}
function toggle(enabled) {
  config.contentRedactionEnabled = enabled
  events.emit('loader/volatile-update', [['contentRedactionEnabled']])
}
async function collect(stream) {
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}
const dispose = installContentRedaction(ctx, () => config)
const text = text => ({ type: 'text', text })
const source = Object.freeze({ kind: 'model', model: 'm', provider: 'p', replayState: {
  response: { kind: 'pi-ai', version: 2, api: 'openai-responses', provider: 'p', model: 'm', stopReason: 'toolUse' },
  blocks: [{ type: 'reasoning', thinkingSignature: 'native-signature' }, { type: 'tool-call' }],
} })
const image = { type: 'image', attachment: { id: 'image-id' } }
const tool = { type: 'tool-call', name: 'send', id: 'c1', arguments:
  '{"password":"fixture-value","nested":[{"email":"alice\\u0040example.test","phone":13800138000}],"retries":2}' }
const messages = [
  { role: 'system', content: [text('api_key=fixture-key-123456789')] },
  { role: 'developer', content: [text('contact dev@example.test')] },
  { role: 'user', content: [text('电话 13800138000'), image] },
  { role: 'assistant', source, content: [{ type: 'reasoning', text: 'Bearer abcdefghijklmnopqrst' }, tool] },
  { role: 'tool', toolCallId: 'c1', content: [text('sent to alice@example.test')] },
  { role: 'assistant', source, content: [text('done')] },
]
for (const message of messages) {
  message.content.forEach(Object.freeze)
  Object.freeze(message.content)
  Object.freeze(message)
}
const input = Object.freeze({ messages: Object.freeze(messages), system: 'sys@example.test', sessionId: 'local',
  provider: 'p', model: 'm', purpose: 'session-title', tools: [{ name: 'send' }] })
const before = JSON.stringify(input)
assert.equal(llm.forAdapter, original)
toggle(true)
const output = llm.forAdapter(input, pi)
assert.ok(output.filtered)
assert.match(output.system, /^\[\[DSHR:[0-9a-f-]{36}\]\]$/)
assert.equal(output.sessionId, 'local')
assert.equal(output.tools, input.tools)
assert.ok(Object.isFrozen(output) && Object.isFrozen(output.messages))
assert.doesNotMatch(JSON.stringify(output), /fixture-|example\.test|13800138000|abcdefghijklmnopqrst/)
assert.equal(output.messages[2].content[1], image)
assert.equal(output.messages[3].source.replayState, undefined)
assert.equal(output.messages[3].content[1].id, 'c1')
const maskedArgs = JSON.parse(output.messages[3].content[1].arguments)
assert.match(maskedArgs.password, /^\[\[DSHR:[0-9a-f-]{36}\]\]$/)
assert.match(maskedArgs.nested[0].email, /^\[\[DSHR:[0-9a-f-]{36}\]\]$/)
assert.match(maskedArgs.nested[0].phone, /^\[\[DSHR:[0-9a-f-]{36}\]\]$/)
assert.equal(maskedArgs.retries, 2)
const placeholderCall = { role: 'user', content: [{ type: 'tool-call', name: 'send', id: 'c4',
  arguments: JSON.stringify({ apiKey: '{{API_KEY}}' }) }] }
const placeholderArgs = llm.forAdapter({ ...input, messages: [placeholderCall] }, pi).messages[0].content[0].arguments
assert.equal(JSON.parse(placeholderArgs).apiKey, '[REDACTED]')
const templateCall = { role: 'user', content: [{ type: 'tool-call', name: 'send', id: 'c5',
  arguments: JSON.stringify({ apiKey: '{{YOUR_API_KEY}}' }) }] }
const templateArgs = llm.forAdapter({ ...input, messages: [templateCall] }, pi).messages[0].content[0].arguments
assert.equal(JSON.parse(templateArgs).apiKey, '[REDACTED]')
const credentialTemplateCall = { role: 'user', content: [{ type: 'tool-call', name: 'send', id: 'c6',
  arguments: JSON.stringify({ apiKey: '{{API_KEY}}' }) }] }
const credentialTemplateArgs = llm.forAdapter({ ...input, messages: [credentialTemplateCall] }, pi).messages[0].content[0].arguments
assert.equal(JSON.parse(credentialTemplateArgs).apiKey, '[REDACTED]', 'known template values never enter the reversible map')
assert.equal(output.messages[5], messages[5])
assert.equal(llm.forAdapter(input, pi).messages[3], output.messages[3])
const modelCall = { type: 'tool-call', name: 'send', id: 'c2', arguments: JSON.stringify({
  password: maskedArgs.password, nested: [{ email: maskedArgs.nested[0].email, phone: maskedArgs.nested[0].phone,
    note: `contact ${maskedArgs.nested[0].email}; [[DSHR:00000000-0000-4000-8000-000000000000]]` }],
}) }
const stream = events.listeners('llm/stream')[0].call(llm, input, () => (async function* () {
  yield { type: 'tool-call-delta', index: 0, id: 'c2', argumentsDelta: maskedArgs.password }
  yield { type: 'block-end', index: 0, block: modelCall }
})())
const restored = await collect(stream)
assert.equal(restored[0].argumentsDelta, maskedArgs.password, 'partial deltas stay masked')
assert.deepEqual(JSON.parse(restored[1].block.arguments), {
  password: 'fixture-value', nested: [{ email: 'alice@example.test', phone: '13800138000',
    note: 'contact alice@example.test; [[DSHR:00000000-0000-4000-8000-000000000000]]' }],
})
const visible = events.listeners('llm/stream')[0].call(llm, input, () => (async function* () {
  yield { type: 'block-end', index: 1, block: { type: 'text', text: `message to ${maskedArgs.nested[0].email}` } }
})())
assert.equal((await collect(visible))[0].block.text, 'message to alice@example.test')
const lazyInput = { ...input, sessionId: 'lazy-session', provider: 'lazy-provider' }
const lazyStream = events.listeners('llm/stream')[0].call(llm, lazyInput, () => (async function* () {
  const request = llm.forAdapter({ ...lazyInput, messages: [{ role: 'user', content: [text('lazy@example.test')] }] }, pi)
  const token = request.messages[0].content[0].text
  yield { type: 'block-end', index: 0, block: { type: 'text', text: `echo ${token}` } }
})())
assert.equal((await collect(lazyStream))[0].block.text, 'echo lazy@example.test',
  'restore mapping created when the adapter stream starts')
const otherProvider = events.listeners('llm/stream')[0].call(llm, { ...input, provider: 'other' }, () => (async function* () {
  yield { type: 'block-end', index: 1, block: { type: 'text', text: maskedArgs.nested[0].email } }
})())
assert.equal((await collect(otherProvider))[0].block.text, maskedArgs.nested[0].email, 'tokens are provider-scoped')
events.emit('session/disposed', { id: 'local' })
const afterDisposed = events.listeners('llm/stream')[0].call(llm, input, () => (async function* () {
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'c3', name: 'send',
    arguments: JSON.stringify({ password: maskedArgs.password }) } }
})())
assert.equal(JSON.parse((await collect(afterDisposed))[0].block.arguments).password, maskedArgs.password,
  'disposing a Session forgets its tokens')
config.disabledSessionIds = ['local']
assert.equal(llm.forAdapter(input, pi).messages, messages, 'a disabled Session bypasses content redaction')
const otherSession = llm.forAdapter({ ...input, sessionId: 'other' }, pi).messages[3]
assert.notEqual(otherSession, output.messages[3], 'other Sessions use independent tokens')
assert.doesNotMatch(JSON.stringify(otherSession), /fixture-value|alice@example\.test|13800138000/)
config.disabledSessionIds = []
assert.equal(JSON.stringify(input), before)
const unsupported = { message: 'session-handoff: model request blocked because the adapter does not support content redaction' }
assert.throws(() => llm.forAdapter(input, new DeepSeekAdapter()), unsupported)
assert.throws(() => llm.forAdapter({ messages }, new DeepSeekAdapter()), unsupported)
const clean = { filtered: true, messages: [{ role: 'user', content: [text('hello')] }] }
assert.equal(llm.forAdapter(clean, pi), clean)
clean.messages[0].content[0].text = 'new@example.test'
assert.equal(llm.forAdapter(clean, pi).messages[0].content[0].text, '[EMAIL]')
for (const [raw, expected] of [
  ['{"password":"fixture-value","unfinished":', '{"password":"[REDACTED]","unfinished":'],
  ['{"databasePassword":"fixture-value"}', '{"databasePassword":"[REDACTED]"}'],
  ['{ "safe": 2 }', '{ "safe": 2 }'],
]) {
  const message = { role: 'assistant', source, content: [{ ...tool, arguments: raw }] }
  const masked = llm.forAdapter({ messages: [message] }, pi).messages[0]
  assert.equal(masked.content[0].arguments, expected)
  assert.equal(message.content[0].arguments, raw)
  if (raw === expected) assert.equal(masked, message)
}
assert.throws(() => llm.forAdapter({ messages: [{ get content() { throw Error('private data') } }] }, pi),
  { message: 'session-handoff: pi-ai request blocked because content redaction failed' })
toggle(false)
assert.equal(llm.forAdapter, original)
assert.equal(llm.forAdapter(input, pi).messages, messages)
toggle(true)
const afterDisabled = events.listeners('llm/stream')[0].call(llm, input, () => (async function* () {
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'c3', name: 'send',
    arguments: JSON.stringify({ password: maskedArgs.password }) } }
})())
assert.equal(JSON.parse((await collect(afterDisabled))[0].block.arguments).password, maskedArgs.password,
  'disabling redaction forgets the token mapping')
dispose()
assert.equal(llm.forAdapter, original)
assert.deepEqual(events.eventNames(), [])

const parameters = { type: 'object', required: ['code', 'description'], properties: {
  code: { type: 'string' }, description: { type: 'string' }, sandbox_permissions: { type: 'string' }, justification: { type: 'string' },
} }
const ptc = { ...input, tools: [{ name: 'run_code', parameters }], purpose: 'agent' }
const stop = installContentRedaction(ctx, () => config, id => id === 'local')
for (const enabled of [true, false, true]) {
  toggle(enabled)
  const out = llm.forAdapter(ptc, pi)
  assert.deepEqual(Object.keys(out.tools[0].parameters.properties), ['code', 'description'])
  assert.equal(out.messages === messages, !enabled)
  assert.equal(llm.forAdapter({ ...ptc, sessionId: 'other' }, pi).tools, ptc.tools)
  if (enabled) assert.throws(() => llm.forAdapter(ptc, new DeepSeekAdapter()), unsupported)
  else assert.equal(llm.forAdapter(ptc, new DeepSeekAdapter()).tools, ptc.tools)
  config.disabledSessionIds = ['local']
  assert.equal(llm.forAdapter(ptc, pi).tools, ptc.tools)
  config.disabledSessionIds = []
}
assert.ok(parameters.properties.sandbox_permissions)
stop()
assert.equal(llm.forAdapter, original)
assert.deepEqual(events.eventNames(), [])
for (const accessor of [undefined, () => { throw new Error('internal hook error') }]) {
  const stopUnavailable = installContentRedaction({ ...ctx, accessor }, () => config)
  const guard = events.listeners('llm/stream')[0]
  let sent = 0
  const send = () => ++sent
  assert.throws(() => guard.call(llm, input, send), /request blocked because the content redaction hook is unavailable/)
  assert.equal(sent, 0)
  config.disabledSessionIds = ['local']
  assert.equal(guard.call(llm, input, send), 1)
  config.disabledSessionIds = []
  toggle(false)
  assert.equal(events.listeners('llm/stream').length, 0)
  toggle(true)
  assert.equal(events.listeners('llm/stream').length, 1)
  stopUnavailable()
  assert.deepEqual(events.eventNames(), [])
}
console.log('content redaction selftest: ok')
