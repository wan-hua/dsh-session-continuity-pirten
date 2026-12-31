// Installed DSH, real retry middleware, pi-ai and OpenAI Responses transport.
// Intercept fetch *before* loading the SDK. There is no network or profile IO.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
const documentation = 'Gateway fixture documentation: the verified inventory is synthetic.\nRead from the isolated test workspace.'
await writeFile(join(cwd, 'README.md'), documentation)
const load = createRequire(join(home, 'package.json'))
const task = 'Verify inventory. Do not publish. Return checked total + 1.'
const proof = 'checked total = 36'
const partial = 'Inventory verified. The final figure is'
const answer = 'Verified total plus one is 37.'
const origin = 'https://handoff.invalid'
const ptc = process.argv.includes('--ptc')
const countCode = 'inspect(await tools.count_stock({}))'
const fillCode = 'inspect(await tools.read_project_doc({"path":"README.md","offset":1}))'
let scenario

function stream(item) {
  const output = item.type === 'function_call' ? { ...item, arguments: '' } : { ...item, content: [] }
  const status = item.status ?? 'completed'
  const pieces = [
    { type: 'response.created', response: { id: 'response_fixture' } },
    { type: 'response.output_item.added', output_index: 0, item: output },
    ...(item.type === 'message' ? [
      { type: 'response.content_part.added', output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } },
      { type: 'response.output_text.delta', output_index: 0, content_index: 0, delta: item.content[0].text },
    ] : []),
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.' + status, response: { id: 'response_fixture', status, output: [item],
      ...(status === 'incomplete' && { incomplete_details: { reason: 'max_output_tokens' } }),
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
  const byHistory = !ptc && s.mode !== 'identity' && history
  const truncated = s.mode === 'output' && old && count === 1
  const rejected = !truncated && (byId || byHistory || s.mode === 'account')
  if (ptc) s.schemas.push(body.tools.find(t => t.name === 'run_code')?.parameters)
  s.requests.push({ old, items: body.input.length, history, status: rejected ? 400 : 200 })
  if (s.requests.length > 4) throw new Error('Unexpected extra request')
  assert.equal(id, old ? s.source : s.target?.id)
  if (body.prompt_cache_key != null) assert.equal(body.prompt_cache_key, id)
  if (truncated || rejected) s.failedAt ??= performance.now()
  if (truncated) return stream({ type: 'message', id: 'msg_partial', role: 'assistant', status: 'incomplete',
    content: [{ type: 'output_text', text: partial, annotations: [] }] })
  if (rejected) {
    const message = s.mode === 'context'
      ? 'This session is approaching the context limit of 250K. Start a new session to continue. Completed turns will still count toward your pass rate.'
      : 'This session has reached its limit of ' + s.limit + ' turns. Start a new session to continue. Completed turns are unaffected.'
    return Response.json({ code: 'invalid_request_error', type: 'invalid_request_error', message }, { status: 400 })
  }
  if (old) return stream({ type: 'function_call', call_id: 'call_count', id: 'fc_count', name: 'count_stock', arguments: '{}' })
  const input = JSON.stringify(body.input)
  if (count === 0) assert.ok(!body.previous_response_id && !history && !body.input.some(row => row.role === 'assistant'))
  assert.ok(!('turn' in body) && !('step' in body))
  assert.ok(input.includes(task))
  if (s.mode === 'output') assert.ok(input.includes(partial))
  const invalid = s.mode === 'invalid-args'
  assert.equal(input.includes(proof), !invalid && (!s.first || count > 0))
  if (ptc && (count === 0 || count === 2)) {
    const id = count ? 'fill' : 'count'
    if (count) {
      assert.ok(input.includes('Session fill 2/3'))
      assert.ok(input.includes(JSON.stringify(fillCode).slice(1, -1)))
      assert.ok(!input.includes('session_fill_step'))
    }
    const args = count ? { code: fillCode, description: 'Read project documentation excerpt' }
      : { code: countCode, description: 'Count synthetic inventory' }
    // A provider can ignore the schema. The host must still reject this request.
    if (invalid && !count) Object.assign(args, { sandbox_permissions: 'workspace-write', justification: '' })
    return stream({ type: 'function_call', call_id: 'call_' + id, id: 'fc_' + id, name: 'run_code',
      arguments: JSON.stringify(args) })
  }
  if (s.first && !count) return stream({ type: 'function_call', call_id: 'call_count', id: 'fc_count', name: 'count_stock', arguments: '{}' })
  return stream({ type: 'message', id: 'msg_total', role: 'assistant', status: 'completed',
    content: [{ type: 'output_text', text: invalid ? 'The tool did not execute.' : answer, annotations: [] }] })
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
  if (ptc) {
    await mount('sandbox-policy', { mode: 'danger-full-access', workspaceRoot: cwd })
    // Exercise the installed PTC dispatcher without evaluating any generated code.
    await ctx.plugin(class extends load('@deepseek-ai/dsh-ptc-runtime').PtcRuntime {
      language = 'typescript'
      get sandboxMode() { return 'danger-full-access' }
      get timeout() { return { defaultMs: 120000, maxMs: 600000 } }
      resolve(request) { return { timeoutMs: this.timeout.defaultMs, ...request } }
      async run({ program, bindings }) {
        const tools = bindings.find(b => b.global === 'tools').functions
        if (program === countCode) return { output: [{ type: 'text', text: await tools.count_stock({}) }] }
        assert.equal(program, fillCode)
        return { output: [{ type: 'text', text: await tools.read_project_doc({ path: 'README.md', offset: 1 }) }] }
      }
    })
  }
  for (const name of ['workspace', 'system-prompt', 'tools', ptc ? 'tool-registry-ptc' : 'tool-registry-native', 'commands', 'agent', 'llm',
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
      if (scenario.mode === 'context') {
        const source = ctx.get('agents').get(scenario.source).session
        const input = (await source.readEvents()).find(e => e.type === 'user/message' && e.data.source.kind === 'user')
        source.append('session/title', { title: 'Updated', messageSeqs: [input.seq],
          source: { kind: 'provider', provider: 'session-title-all-prompts-llm', model: { provider: 'fixture', model: 'm' } } })
      }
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
      if (scenario.first ? b.name === (ptc ? 'run_code' : 'count_stock') : b.text === answer) scenario.actionAt ??= performance.now()
    }
    if (s.id === scenario.source && e.type === 'user/message' && e.data.source.kind === 'session-handoff' &&
        e.data.source.status !== 'pending') scenario.notice = e.data
  })
  await ctx.plugin(plugin, { language: 'en', transcript: false, subagents: 'off', sessionFillEnabled: ptc, sessionFillThreshold: 3 })
}

async function check(mode, first = false) {
  const s = scenario = { mode, first, source: 'fixture-' + mode + (first ? '-first' : ''), limit: first ? 100 : 37,
    created: 0, queued: 0, writes: 0, requests: [], schemas: [] }
  const root = await create(s.source)
  root.followup(createUserMessage({ content: [{ type: 'text', text: task }], source: { kind: 'user', rpcId: 'fixture' } }))
  for (let i = 0; i < 500 && !s.notice && !s.retry; i++) await delay(10)
  await root.whenIdle()
  assert.equal(s.retry, undefined)
  const log = await root.session.readEvents()
  if (mode === 'output') assert.equal(log.find(e => e.type === 'turn/end')?.data.reason.kind, 'max-tokens')
  assert.ok(s.notice, 'no handoff, requests ' + JSON.stringify(s.requests))
  const failed = mode === 'account' || mode === 'pinned' || mode === 'invalid-args'
  assert.equal(s.notice.source.status, failed ? 'failed' : 'succeeded', s.notice.content[0].text)
  await s.target.whenIdle()
  assert.equal(s.created, 1)
  assert.equal(s.queued, 1)
  assert.equal(s.writes, failed ? 0 : 1)
  assert.equal(s.requests.filter(r => r.old).length, first ? 1 : 2)
  assert.equal(s.requests.filter(r => !r.old).length, ptc ? 3 : mode === 'pinned' ? 0 : first && !failed ? 2 : 1)
  if (ptc) {
    const keys = schema => Object.keys(schema.properties).sort()
    const full = ['code', 'description', 'justification', 'sandbox_permissions', 'timeoutMs']
    const ordinary = ['code', 'description', 'timeoutMs']
    assert.deepEqual(s.schemas.map(keys), [full, ordinary, ordinary, ordinary])
    assert.ok(s.schemas.slice(1).every(schema => schema.additionalProperties === false))
    assert.deepEqual(keys(ctx.get('tools').get('run_code', s.target).parameters), full)
    const events = await s.target.session.readEvents()
    const nested = events.filter(e => e.type === 'tool/ptc-dispatch')
    assert.deepEqual(nested.map(e => e.data.name), failed ? ['read_project_doc'] : ['count_stock', 'read_project_doc'])
    assert.ok(nested.every(e => e.data.isError === false))
    assert.deepEqual(nested.at(-1).data.arguments, { path: 'README.md', offset: 1 })
    const results = events.filter(e => e.type === 'tool/result')
    assert.ok(results.at(-1).data.message.content.some(block => block.type === 'text' && block.text === documentation))
    if (failed) assert.equal(results[0].data.error?.code, 'SANDBOX_ESCALATION_INVALID_ARGUMENT')
  }
  if (!failed) {
    assert.ok(s.actionAt >= s.failedAt)
    const record = s.notice.source.record
    assert.equal(record.stage, 'resumed')
    if (mode === 'context') assert.ok(log.some(e => e.type === 'session/title' && e.seq >= record.sourceEndExclusive))
    assert.equal(record.confirmation, first ? 'tool' : 'text')
    assert.ok(record.triggeredAt <= record.workersSettledAt && record.workersSettledAt <= record.snapshotStartedAt)
    assert.ok(record.snapshotStartedAt <= record.queuedAt && record.queuedAt <= record.firstReplyAt)
    if (first) assert.ok(record.firstSuccessfulToolAt >= record.firstReplyAt)
  }
  const archived = () => ctx.get('workspaceRegistry').archivedSessionIds.includes(root.id)
  for (let i = 0; i < 50 && !failed && !archived(); i++) await delay(10)
  assert.equal(archived(), !failed)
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
  if (!failed && !ptc) {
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
  if (ptc) {
    await check('identity', true)
    await check('invalid-args', true)
  } else {
    for (const mode of ['identity', 'history', 'both', 'context', 'output']) await check(mode)
    await check('identity', true)
    await check('account', true)
    await check('pinned', true)
  }
  console.log('gateway-host-selftest: ok')
} finally {
  for (const handle of handles.reverse()) await handle.dispose()
  await ctx.fiber.dispose()
  assert.equal(dirname(cwd), tmp)
  await rm(cwd, { recursive: true, force: true })
}
