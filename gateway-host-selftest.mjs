// Installed DSH, real retry middleware, pi-ai and OpenAI Responses transport.
// Intercept fetch *before* loading the SDK. There is no network or profile IO.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import * as plugin from './index.js'

const home = process.env.DSH_INSTALL_DIR
if (!home) {
  console.log('gateway-host-selftest: skipped (requires DSH_INSTALL_DIR)')
  process.exit(0)
}
if (!process.versions.electron && home.includes('app.asar')) {
  const run = spawnSync(process.env.DSH_NODE_EXECUTABLE, process.argv.slice(1), {
    stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  if (run.error) throw run.error
  process.exit(run.status ?? 1)
}

const tmp = fileURLToPath(new URL('./.tmp', import.meta.url))
await mkdir(tmp, { recursive: true })
const cwd = await mkdtemp(join(tmp, 'handoff-gateway-'))
const load = createRequire(join(home, 'package.json'))
const task = 'Verify inventory. Do not publish. Return checked total + 1.'
const proof = 'checked total = 36'
const answer = 'Verified total plus one is 37.'
const origin = 'https://handoff.invalid'
let scenario

function stream(item) {
  const output = item.type === 'function_call' ? { ...item, arguments: '' } : { ...item, content: [] }
  const pieces = [
    { type: 'response.created', response: { id: 'response_fixture' } },
    { type: 'response.output_item.added', output_index: 0, item: output },
    ...(item.type === 'message' ? [
      { type: 'response.content_part.added', output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } },
      { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: item.content[0].text },
    ] : []),
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { id: 'response_fixture', status: 'completed', output: [item],
      usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } } },
  ]
  return new Response(pieces.map(e => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join(''),
    { headers: { 'content-type': 'text/event-stream' } })
}

globalThis.fetch = async (url, init) => {
  const request = new Request(url, init)
  assert.equal(new URL(request.url).origin, origin)
  const body = await request.json()
  const id = request.headers.get('session-id') ?? request.headers.get('x-session-id') ?? request.headers.get('x-client-request-id')
  const s = scenario
  const old = id === s.source
  const history = body.input.some(row => row.type === 'function_call_output')
  const count = s.requests.filter(r => r.old === old).length
  const byId = s.mode !== 'history' && old && (count >= 1 || s.first)
  const byHistory = s.mode !== 'identity' && history
  const rejected = byId || byHistory || s.mode === 'account'
  s.requests.push({ old, items: body.input.length, history, status: rejected ? 400 : 200 })
  if (s.requests.length > 4) throw new Error('Unexpected extra request')
  assert.equal(id, old ? s.source : s.target?.id)
  if (body.prompt_cache_key != null) assert.equal(body.prompt_cache_key, id)
  if (rejected) {
    s.failedAt ??= performance.now()
    const message = 'This session has reached its limit of ' + s.limit + ' turns. Start a new session to continue. Completed turns are unaffected.'
    return Response.json({ code: 'invalid_request_error', type: 'invalid_request_error', message }, { status: 400 })
  }
  if (old) return stream({ type: 'function_call', call_id: 'call_count', id: 'fc_count', name: 'count_stock', arguments: '{}' })
  const input = JSON.stringify(body.input)
  if (count === 0) assert.ok(!body.previous_response_id && !history && !body.input.some(row => row.role === 'assistant'))
  assert.ok(!('turn' in body) && !('step' in body))
  assert.ok(input.includes(task))
  assert.equal(input.includes(proof), !s.first || count > 0)
  if (s.first && !count) return stream({ type: 'function_call', call_id: 'call_count', id: 'fc_count', name: 'count_stock', arguments: '{}' })
  return stream({ type: 'message', id: 'msg_total', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: answer, annotations: [] }] })
}

const { Context } = load('@deepseek-ai/cordis')
const { createUserMessage } = load('@deepseek-ai/dsh-llm')
const ctx = new Context()
const handles = []
async function mount(name, config) {
  const mod = load('@deepseek-ai/dsh-' + name)
  await ctx.plugin(mod.default ?? mod, config)
}
async function create(sessionId) {
  const handle = await ctx.get('agents').create({ sessionId, meta: { cwd }, agentOptions: { provider: 'fixture', model: 'm' } })
  handles.push(handle)
  return handle.agent
}
async function setup() {
  await mount('session-persistence-jsonl', { root: join(cwd, 'sessions') })
  for (const name of ['session-data-persisted', 'session-store', 'session-projection', 'session-query', 'storage']) await mount(name)
  await mount('storage-json', { root: join(cwd, 'storage') })
  await mount('storage-domain', { backend: 'json' })
  for (const name of ['workspace', 'system-prompt', 'tools', 'tool-registry-native', 'commands', 'agent', 'llm',
    'agent-loop', 'fs-local', 'working-directory', 'llm-retry']) await mount(name)
  ctx.provide('credentials', { resolve: async () => ({ value: 'offline-fixture' }) })
  await mount('llm-pi-ai', { providers: { fixture: {
    api: 'openai-responses', baseURL: origin + '/v1', models: [{ id: 'm' }], transport: 'sse', apiKeyEnv: 'FIXTURE_ONLY',
    retryPolicy: { mode: 'always', backoff: { initialDelayMs: 500, maxDelayMs: 500, jitterRatio: 0 } },
  } } })
  ctx.on('llm-pi-ai/request-headers', (request, headers, next) => {
    if (scenario?.mode === 'pinned') headers.set('session-id', scenario.source)
    return next()
  })
  ctx.get('tools').register({ name: 'count_stock', description: 'Count synthetic inventory',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
    async execute() { scenario.writes++; return proof } })
  ctx.provide('sessionController', {
    async create({ sessionId }) {
      scenario.created++
      scenario.target = await create(sessionId)
      return { sessionId }
    },
    resolveAgent: id => ({ agent: ctx.get('agents').get(id) }),
    prompt({ sessionId, requestId, content }) {
      scenario.queued++
      ctx.get('agents').get(sessionId).followup(createUserMessage({ content, source: { kind: 'user', rpcId: requestId } }))
      return { accepted: true }
    },
  })
  ctx.on('session/event', (s, e) => {
    if (e.type === 'llm/retry') {
      scenario.retry = e.data.failure.code + ' ' + e.data.failure.message.slice(0, 240)
      setImmediate(() => ctx.get('agents').get(s.id)?.cancel({ kind: 'hook', reason: 'fixture retry unexpected' }))
    }
    if (s.id === scenario.target?.id && e.type === 'assistant/message') {
      const b = e.data.message.content[0]
      if (scenario.first ? b.name === 'count_stock' : b.text === answer) scenario.actionAt ??= performance.now()
    }
    if (s.id === scenario.source && e.type === 'user/message' && e.data.source.kind === 'session-handoff' &&
        e.data.source.status !== 'pending') scenario.notice = e.data
  })
  await ctx.plugin(plugin, { language: 'en', transcript: false, subagents: 'off' })
}

async function check(mode, first = false) {
  const s = scenario = { mode, first, source: 'fixture-' + mode + (first ? '-first' : ''), limit: first ? 100 : 37,
    created: 0, queued: 0, writes: 0, requests: [] }
  const root = await create(s.source)
  root.followup(createUserMessage({ content: [{ type: 'text', text: task }], source: { kind: 'user', rpcId: 'fixture' } }))
  for (let i = 0; i < 500 && !s.notice && !s.retry; i++) await delay(10)
  await root.whenIdle()
  assert.equal(s.retry, undefined)
  assert.ok(s.notice, 'no handoff, requests ' + JSON.stringify(s.requests))
  const failed = mode === 'account' || mode === 'pinned'
  assert.equal(s.notice.source.status, failed ? 'failed' : 'succeeded', s.notice.content[0].text)
  await s.target.whenIdle()
  assert.equal(s.created, 1)
  assert.equal(s.queued, 1)
  assert.equal(s.writes, failed ? 0 : 1)
  assert.equal(s.requests.filter(r => r.old).length, first ? 1 : 2)
  assert.equal(s.requests.filter(r => !r.old).length, mode === 'pinned' ? 0 : first && !failed ? 2 : 1)
  if (!failed) {
    assert.ok(s.actionAt >= s.failedAt)
    const record = s.notice.source.record
    assert.equal(record.stage, 'resumed')
    assert.equal(record.confirmation, first ? 'tool' : 'text')
    assert.ok(record.triggeredAt <= record.workersSettledAt && record.workersSettledAt <= record.snapshotStartedAt)
    assert.ok(record.snapshotStartedAt <= record.queuedAt && record.queuedAt <= record.firstReplyAt)
    if (first) assert.ok(record.firstSuccessfulToolAt >= record.firstReplyAt)
  }
  const archived = () => ctx.get('workspaceRegistry').archivedSessionIds.includes(root.id)
  for (let i = 0; i < 50 && !failed && !archived(); i++) await delay(10)
  assert.equal(archived(), !failed)
  const log = await root.session.readEvents()
  const steps = log.filter(e => e.type === 'step/start')
  if (mode === 'account' || mode === 'history') {
    // Drop the live handle and force DSH to replay the persisted target.
    const id = s.target.id
    await handles.pop().dispose()
    const resumed = await ctx.get('agents').resume({ resumeSessionId: id, agentOptions: { provider: 'fixture', model: 'm' } })
    handles.push(resumed)
    s.target = resumed.agent
    const view = ctx.get('sessionProjections').getProjections(s.target.session, ['sessionHandoffPressure']).values.sessionHandoffPressure
    assert.equal(view.previousSessionId, root.id)
    assert.equal(view.handoffFailed, failed)
    assert.equal(view.turn, 1)
    assert.equal(view.step, 1)
  }
  if (!failed) {
    const seq = log.find(e => e.type === 'user/message' && e.data.source.kind === 'user').seq
    const original = await ctx.get('tools').get('session_handoff_read').execute({ sessionId: root.id, seq },
      { agent: s.target, signal: new AbortController().signal })
    assert.equal(JSON.parse(original).text, task)
  }
  console.log(JSON.stringify({ mode, first, turn: steps.at(-1).data.turn, step: steps.at(-1).data.step, requests: s.requests,
    created: s.created, queued: s.queued, writes: s.writes, actionMs: failed ? null : Math.round(s.actionAt - s.failedAt) }))
}
try {
  await setup()
  for (const mode of ['identity', 'history', 'both']) await check(mode)
  await check('identity', true)
  await check('account', true)
  await check('pinned', true)
  console.log('gateway-host-selftest: ok')
} finally {
  for (const handle of handles.reverse()) await handle.dispose()
  await ctx.fiber.dispose()
  assert.equal(dirname(cwd), tmp)
  await rm(cwd, { recursive: true, force: true })
}
