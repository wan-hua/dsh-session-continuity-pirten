import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { installContentRedaction } from './content-redaction.js'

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
assert.equal(output.system, '[EMAIL]')
assert.equal(output.sessionId, 'local')
assert.equal(output.tools, input.tools)
assert.ok(Object.isFrozen(output) && Object.isFrozen(output.messages))
assert.doesNotMatch(JSON.stringify(output), /fixture-|example\.test|13800138000|abcdefghijklmnopqrst/)
assert.equal(output.messages[2].content[1], image)
assert.equal(output.messages[3].source.replayState, undefined)
assert.equal(output.messages[3].content[1].id, 'c1')
assert.deepEqual(JSON.parse(output.messages[3].content[1].arguments), {
  password: '[REDACTED]', nested: [{ email: '[EMAIL]', phone: '[PHONE]' }], retries: 2,
})
assert.equal(output.messages[5], messages[5])
assert.equal(llm.forAdapter(input, pi).messages[3], output.messages[3])
config.disabledSessionIds = ['local']
assert.equal(llm.forAdapter(input, pi).messages, messages, 'a disabled Session bypasses content redaction')
assert.equal(llm.forAdapter({ ...input, sessionId: 'other' }, pi).messages[3], output.messages[3], 'other Sessions remain redacted')
config.disabledSessionIds = []
assert.equal(JSON.stringify(input), before)
assert.equal(llm.forAdapter(input, new DeepSeekAdapter()).messages, messages)
const clean = { filtered: true, messages: [{ role: 'user', content: [text('hello')] }] }
assert.equal(llm.forAdapter(clean, pi), clean)
clean.messages[0].content[0].text = 'new@example.test'
assert.equal(llm.forAdapter(clean, pi).messages[0].content[0].text, '[EMAIL]')
for (const [raw, expected] of [
  ['{"password":"fixture-value","unfinished":', '{"password":"[REDACTED]","unfinished":'],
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
dispose()
assert.equal(llm.forAdapter, original)
assert.deepEqual(events.eventNames(), [])
console.log('content redaction selftest: ok')
