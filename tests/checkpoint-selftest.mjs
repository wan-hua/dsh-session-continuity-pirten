import assert from 'node:assert/strict'
import { boundedPrompt, checkpoint, sessionLimit } from '../lib/checkpoint.js'
import { observeStart } from '../lib/delivery.js'

const message = 'This session has reached its limit of 100 turns. Start a new session to continue. Completed turns are unaffected.'
const body = JSON.stringify({ type: 'invalid_request_error', code: 'invalid_request_error', message })
const match = (props = {}, kind = 'error') => sessionLimit({ kind, failure: { message, code: 'INVALID_REQUEST', ...props } })
assert.deepEqual(match({ status: 400 }), { turns: 100 })
assert.deepEqual(match({ message: 'open API error (400): ' + body }), { turns: 100 })
assert.deepEqual(match({ message: body.replace('100', '37') }), { turns: 37 })
assert.deepEqual(match({ message: '400 ' + message.replace('100', '321') }), { turns: 321 })
assert.deepEqual(match({ code: 'invalid_request_error' }), { turns: 100 })
assert.deepEqual(match({ message: JSON.stringify({ error: JSON.parse(body) }) }), { turns: 100 })
const assistantLimit = 'This session has reached its limit of 100 assistant turns. Tool use can add turns. ' +
  'Start a new session to continue. This request is not scored. Earlier records keep their own verdicts.'
assert.deepEqual(match({ status: 400, message: 'pirten API error (400): ' + body.replace(message, assistantLimit) }), { turns: 100 })
const gptLimit = 'pirten API error (400): ' + body.replace(message, 'GPT ' + assistantLimit.replace('100', '130'))
assert.deepEqual(match({ status: 400, message: gptLimit }), { turns: 130 })
assert.deepEqual(match({ status: 400, message: 'This session has reached its limit of 37 assistant turns. Start a new session to continue.' }), { turns: 37 })
const context = 'This session is approaching the context limit of 250K. Start a new session to continue.'
const pirten = 'pirten API error (400): ' + JSON.stringify({ code: 'invalid_request_error',
  message: context + ' Completed turns will still count toward your pass rate.', type: 'invalid_request_error' })
assert.deepEqual(match({ message: pirten, code: 'PI_AI_ERROR' }), { contextLimit: '250K' })
assert.deepEqual(match({ message: pirten.replace(context, 'GPT ' + context), code: 'PI_AI_ERROR' }), { contextLimit: '250K' })
assert.deepEqual(match({ message: context.replace('250K', '128K'), status: 400 }), { contextLimit: '128K' })
const negatives = [
  {}, { message: '400 invalid_request_error' }, { message: 'open API error (429): ' + body },
  { message: JSON.stringify({ status: 429, error: JSON.parse(body) }) },
  { message: JSON.stringify({ statusCode: 503, error: JSON.parse(body) }), status: 400 },
  { message: pirten, status: 429 }, { message: pirten, code: 'QUOTA_EXCEEDED' },
  { message: pirten.replace('250K', '0K') }, { message: pirten.replace('Start a new session', 'Retry') },
  { message: pirten.replace('pass rate.', 'pass rate. Switch accounts.') },
  { message: 'This session is approaching the context limit of 250K.', status: 400 },
  { message: assistantLimit, status: 429 },
  { message: gptLimit, status: 429 },
  { message: gptLimit.replace('GPT ', 'Quoted '), status: 400 },
  { message: gptLimit.replace('GPT ', 'GPT said: '), status: 400 },
  { message: assistantLimit.replace('Start a new session to continue. ', ''), status: 400 },
  { message: assistantLimit + ' Switch accounts.', status: 400 },
  { message: message.replace('100', '0'), status: 400 },
  { message: message.replace('100', '1.5'), status: 400 },
  { message: message.replace('session', 'project'), status: 400 },
  { message: message.replace('Start a new session', 'Try again'), status: 400 },
  { message: '400 ' + message + ' Please switch accounts.' },
  { message: 'user said: ' + body, status: 400 },
  ...[401, 403, 413, 429, 500, 503].map(status => ({ message: 'open API error (400): ' + body, status })),
  ...['AUTH', 'TRANSPORT', 'QUOTA_EXCEEDED', 'RATE_LIMIT', 'SERVER', 'UNKNOWN'].map(code => ({ status: 400, code })),
]
for (const n of negatives) assert.equal(match(n), undefined, JSON.stringify(n))
assert.equal(match({ status: 400 }, 'aborted'), undefined)

const text = text => [{ type: 'text', text }]
const user = (id, value) => ({ id, role: 'user', content: text(value), source: { kind: 'user', rpcId: id } })
const claimed = user('claim', 'verified claim')
const queued = user('queued', 'unrelated queued task')
const events = []
function add(type, data) { events.push({ seq: events.length, type, data }) }
add('agent/inbox/spliced', { inserted: [claimed, queued] })
add('turn/start', { turn: 2 })
add('user/message', { ...user('task', 'Use only local inventory'), content: [
  ...text('Use only local inventory'), { type: 'image', attachment: { name: 'private.png' } },
] })
add('assistant/message', { message: { content: [
  { type: 'tool-call', id: 'not-run', name: 'post' },
  { type: 'tool-call', id: 'unknown', name: 'send' },
] } })
add('tool/call', { name: 'send', callId: 'unknown' })
add('tool/result', { message: { isError: true, toolCallId: 'unknown' }, error: { code: 'TOOL_OUTCOME_UNKNOWN' } })
add('tool/result', { message: { isError: true, toolCallId: 'not-run' }, error: { code: 'TOOL_NOT_STARTED' } })
add('tool/call', { name: 'read', callId: 'done' })
add('tool/result', { message: { isError: false, toolCallId: 'done', content: text('x'.repeat(30000) + 'end proof') } })
add('tool/call', { name: 'read_project_doc', callId: 'fill' })
add('tool/result', { message: { isError: false, toolCallId: 'fill', content: text('local docs only') } })
add('tool/call', { name: 'run_code', callId: 'ptc-fill' })
add('tool/ptc-dispatch', { name: 'read_project_doc', rootCallId: 'ptc-fill', isError: false })
add('tool/result', { message: { isError: false, toolCallId: 'ptc-fill', content: text('nested docs only') } })
const evidence = checkpoint({ session: { id: 'old' }, turn: 2, events, claims: [claimed, user('other', 'unverified')], pending: true, en: true })
assert.match(evidence, /old#0 verified claim/)
assert.match(evidence, /old#2 failed turn.*Use only local inventory/)
assert.match(evidence, /Attachment not transferred/)
assert.match(evidence, /old#5 unknown send unknown/)
assert.match(evidence, /old#6 not-started post not-run/)
assert.match(evidence, /old#8 confirmed read done.*end proof.*partial/)
assert.doesNotMatch(evidence, /read_project_doc|ptc-fill|docs only/)
assert.doesNotMatch(evidence, /private.png|unrelated queued task|unverified/)
assert.match(evidence, /old Inbox/)
const limited = boundedPrompt(evidence, 'x'.repeat(20000), 'handoff.md', true)
assert.ok(limited.length <= 16000)
assert.match(limited, /Incomplete.*handoff[\s\S]*handoff.md/)
assert.doesNotMatch(limited.slice(evidence.length), /xxx/)
const longLoop = [
  { type: 'turn/start', data: { turn: 1 } },
  { type: 'user/message', data: user('a', 'Optimize throughput without changing the schema.') },
  { type: 'turn/start', data: { turn: 2 } },
  { type: 'user/message', data: user('b', 'Write the plan and continue.') },
  ...Array.from({ length: 100 }, (_, i) => ({ type: 'tool/result', data: { message: {
    toolCallId: 'call' + i, isError: false, content: text('large'.repeat(3000) + 'END' + i),
  } } })),
].map((e, seq) => ({ ...e, seq }))
const priority = checkpoint({ session: { id: 'old' }, turn: 2, events: longLoop, en: true })
assert.match(priority, /old#1 initial input.*without changing the schema/)
assert.match(priority, /old#3 failed turn.*Write the plan/)
assert.match(priority, /END99/)
assert.match(priority, /0 <= seq < 104/)
assert.doesNotMatch(priority, /old#104\b/)
assert.match(priority, /Selected readable references/)
const blocks = boundedPrompt(priority, ['mandatory rules', 'oversized'.repeat(3000), 'end report'], 'handoff.md', true)
assert.match(blocks, /mandatory rules\n\nend report/)
assert.doesNotMatch(blocks, /oversized/)
assert.ok(blocks.length <= 16000)
const incoming = user('handoff-v1-' + '1'.repeat(64), 'fixture')
const opened = [
  { type: 'agent/inbox/spliced', data: { inserted: [incoming] } },
  { type: 'turn/start', data: { turn: 1 } },
  { type: 'user/message', data: incoming },
]
const reply = { type: 'assistant/message', data: { turn: 1, message: { content: text('total is 37') } } }
const started = events => events.reduce(observeStart, undefined)?.started === true
assert.ok(started([...opened, reply]))
assert.ok(!started(opened))
{
  const call = name => ({ type: 'assistant/message', data: { turn: 1, message: { content: [
    { type: 'tool-call', id: 'read', name, arguments: '{}' },
  ] } } })
  const nested = (name, isError) => ({ type: 'tool/ptc-dispatch', data: { rootCallId: 'read', name, isError } })
  const result = { type: 'tool/result', data: { turn: 1, message: { toolCallId: 'read', isError: false } } }
  const evidence = nested('session_handoff_read', false)
  assert.ok(started([...opened, call('session_handoff_read'), result, reply]))
  assert.ok(!started([...opened, call('run_code'), evidence, result]))
  assert.ok(started([...opened, call('run_code'), evidence, result, reply]), 'a text answer after an evidence read must work in PTC too')
  for (const failed of [[evidence, nested('check', true)], [nested('check', true), evidence]]) {
    assert.ok(!started([...opened, call('run_code'), ...failed, result, reply]))
  }
}
assert.ok(!started([...opened, { ...reply, type: 'assistant/attempt' }]))
for (const args of ['{', '{}']) {
  const call = { type: 'tool-call', id: 'c', name: 'read', arguments: args }
  const attempt = { type: 'assistant/message', data: { turn: 1, message: { content: [call] } } }
  assert.ok(!started([...opened, attempt, reply]), 'a missing result cannot be replaced by closing text')
}
for (const data of [
  { interrupted: true }, { turn: 2 }, { message: { content: text(' ') } },
  { message: { content: [{ type: 'reasoning', text: 'hidden' }] } },
  { message: { content: [{ type: 'tool-call', id: '1', name: 'session_fill_step', arguments: '{}' }] } },
  { message: { content: [{ type: 'tool-call', id: '1', name: 'read_project_doc', arguments: '{}' }] } },
  { message: { content: [{ type: 'tool-call', id: '1', name: 'test', arguments: '{' }] } },
  ...['error', 'aborted', 'max-tokens'].map(kind => ({ stream: [{ chunk: { type: 'finish', reason: { kind } } }] })),
]) assert.ok(!started([...opened, { ...reply, data: { ...reply.data, ...data } }]))
for (const name of ['session_fill_step', 'read_project_doc']) {
  const call = tool => ({ type: 'assistant/message', data: { turn: 1, message: { content: [
    { type: 'tool-call', id: 'fill', name: tool, arguments: '{}' },
  ] } } })
  const result = { type: 'tool/result', data: { turn: 1, message: { toolCallId: 'fill', isError: false } } }
  assert.ok(!started([...opened, call(name), result]))
  assert.ok(!started([...opened, call('run_code'), { type: 'tool/ptc-dispatch', data: { name, rootCallId: 'fill', isError: false } }, result]))
}
assert.ok(!started([...opened, { type: 'user/message', data: { source: { kind: 'session-fill' } } }, reply]))
assert.ok(!started([...opened, { type: 'turn/end', data: { turn: 1, reason: { kind: 'error' } } }, reply]))
assert.ok(!started([...opened.slice(0, 2), { type: 'user/message', data: { ...incoming, content: text('edited') } }, reply]))
console.log('checkpoint-selftest: ok, false positives 0/' + (negatives.length + 1))
