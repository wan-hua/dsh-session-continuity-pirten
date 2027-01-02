import { createHash } from 'node:crypto'
import { isContinuation } from './continuity.js'
import { isFillTool, replyFinish } from './session-fill.js'

export const digest = text => createHash('sha256').update(text).digest('hex')

// Only call with FinishReason.failure from the adapter boundary. Never parse a
// transcript, a discarded attempt, a tool error or an agent/error exception.
export function sessionLimit(reason) {
  if (reason?.kind !== 'error') return
  const failure = reason.failure
  if (typeof failure?.message !== 'string') return
  let message = failure.message.trim()
  const prefix = /^(?:(?:[\w.-]+ )?API error \((\d{3})\)|(?:HTTP(?:\/[\d.]+)?\s+)?(\d{3})\b(?: Bad Request)?)\s*:?\s*/i.exec(message)
  if (prefix) message = message.slice(prefix[0].length)
  let envelope, body
  if (message.startsWith('{')) {
    try {
      envelope = JSON.parse(message)
      body = envelope.error ?? envelope
      message = body.message
    } catch { return }
  }
  const statuses = [failure.status, failure.statusCode, prefix?.[1] ?? prefix?.[2],
    envelope?.status, envelope?.statusCode, body?.status, body?.statusCode]
    .filter(s => s != null)
  if (statuses.some(s => s !== 400 && s !== '400')) return
  const error = body ?? failure
  const provider = error.code === 'invalid_request_error' || error.type === 'invalid_request_error'
  if (!statuses.length && !provider) return
  if (failure.code !== 'INVALID_REQUEST' && failure.code !== 'invalid_request_error' && !provider) return
  if (failure.code && !['INVALID_REQUEST', 'invalid_request_error', 'PI_AI_ERROR'].includes(failure.code)) return
  if (body?.code && body.code !== 'invalid_request_error' && body.code !== 'INVALID_REQUEST') return
  if (typeof message !== 'string') return
  message = message.trim().replace(/^GPT\s+/i, '')
  const turns = /^This session has reached its limit of ([1-9]\d*) (?:assistant )?turns?[.!]\s+(?:Tool use can add turns\.\s+)?Start a new session to continue[.!]/i.exec(message)
  if (turns) {
    const note = message.slice(turns[0].length)
    if (note && !/^\s+(?:Completed turns are unaffected\.|This request is not scored\.\s+Earlier records keep their own verdicts\.)$/i.test(note)) return
    const count = Number(turns[1])
    if (Number.isSafeInteger(count)) return { turns: count }
  }
  const context = /^This session is approaching the context limit of ([1-9]\d*)K[.!]\s+Start a new session to continue[.!](?:\s+Completed turns will still count toward your pass rate\.)?$/i.exec(message)
  if (context && Number.isSafeInteger(Number(context[1]))) return { contextLimit: context[1] + 'K' }
}

export function validReply(data) {
  if (data?.interrupted || !['stop', 'tool-calls'].includes(replyFinish(data))) return false
  return data?.message?.content?.some(b => {
    if (b.type === 'text') return !!b.text?.trim()
    if (b.type !== 'tool-call' || !b.id || !b.name?.trim() || isFillTool(b.name)) return false
    try {
      const args = JSON.parse(b.arguments)
      return args !== null && typeof args === 'object' && !Array.isArray(args)
    } catch { return false }
  }) === true
}

const textOf = blocks => blocks?.filter(b => b.type === 'text').map(b => b.text).join('\n') ?? ''
const offset = n => Number.isSafeInteger(n) && n >= 0
const isHuman = m => m?.source?.kind === 'user' && !isContinuation({ data: m })
const ref = (id, seq) => id + '#' + seq

// Claims are usable only when the *same* immutable message is present in
// the durable insertion and is claimed for the failed turn. Never peek at
// nextTurn[0] to infer which task failed.
export function checkpoint({ session, events, turn, claims, outputLimit, en, pending, state = {}, verifiedClaims = [] }) {
  const id = session.id
  const inputs = [], calls = new Map(), fillRoots = new Set()
  const own = events.filter(e => e.seq >= (session.inheritedEventCount ?? 0) && e.surfaceOp?.op !== 'replace')
  let current, cutoff
  for (const { type, seq, data } of own) {
    if (type === 'turn/start') current = data.turn
    if (type === 'user/message' && isHuman(data)) inputs.push({ seq, data, turn: current })
    if (type === 'assistant/message') {
      if (outputLimit && data.turn === turn && replyFinish(data) === 'max-tokens') {
        const text = textOf(data.message?.content)
        cutoff = text.trim() ? { seq, text } : undefined
      }
      for (const b of data.message?.content ?? []) {
        if (b.type === 'tool-call' && b.id) calls.set(b.id, { seq, name: b.name, status: 'not-started' })
      }
    }
    if (type === 'tool/call' && data.callId) calls.set(data.callId, { seq, name: data.name, status: 'unknown' })
    // PTC stores the document excerpt in the outer run_code result.
    if (type === 'tool/ptc-dispatch' && isFillTool(data.name)) fillRoots.add(data.rootCallId)
    if (type === 'tool/result') {
      const m = data.message
      const callId = m?.toolCallId ?? m?.source?.callId ?? data.callId
      if (!callId) continue
      const code = data.error?.code
      const rejected = code === 'SANDBOX_ESCALATION_INVALID_ARGUMENT' && calls.get(callId)?.name === 'run_code'
      const status = code === 'TOOL_NOT_STARTED' || rejected ? 'not-started'
        : code === 'TOOL_OUTCOME_UNKNOWN' || data.error || m?.isError !== false ? 'unknown' : 'confirmed'
      calls.set(callId, { seq, name: calls.get(callId)?.name ?? m?.toolName, status, text: textOf(m?.content) })
    }
  }
  for (const m of claims ?? []) {
    if (!isHuman(m) || !m.id || inputs.some(i => i.data.id === m.id)) continue
    const insertion = own.findLast(e => e.type === 'agent/inbox/spliced' && e.data.inserted?.some(other =>
      other.id === m.id && other.source?.rpcId === m.source.rpcId && JSON.stringify(other.content) === JSON.stringify(m.content)))
    if (insertion) {
      inputs.push({ seq: insertion.seq, data: m, turn, claimed: true })
      verifiedClaims.push({ seq: insertion.seq, id: m.id })
    }
  }
  const lines = [en
    ? 'Evidence only. Continue the first verified unfinished action. Never replay calls. Verify unknown side effects against live state first, pause them if unverifiable. Check conflicts and missing constraints before acting. Later corrections supersede earlier instructions.'
    : '以下仅为证据。直接做第一项已核实的待办，不重放旧调用。未知副作用先核对现场，无法证实就暂停该操作并说明。冲突、缺失约束先查证，以后来的纠正为准。']
  if (pending) lines.push(en ? 'Other queued input remains in the old Inbox and was not transferred.' : '旧 Inbox 还有排队输入，未迁移，请核对。')
  if (turn != null && !inputs.some(i => i.turn === turn)) lines.push(en
    ? 'Failed turn input unverified. Earlier inputs are context only. Verify the task before acting.'
    : '未核实失败轮的用户输入。更早输入仅供参考，行动前先核对任务。')
  if (state.evidenceRefs?.length) lines.push((en ? 'Earlier evidence' : '上游证据') + ' ' + state.evidenceRefs.join(', '))
  const order = inputs.slice().sort((a, b) => b.seq - a.seq)
  const tools = [...calls.entries()].filter(([id, c]) => c.name !== 'session_handoff' && !isFillTool(c.name) && !fillRoots.has(id))
    .sort((a, b) => b[1].seq - a[1].seq)
  // Propagate locations, never the old continuation or its protocol history.
  const refs = [...(state.evidenceRefs ?? []), ...[inputs[0], ...order.slice(0, 2), cutoff, tools.find(([, c]) => c.text?.trim())?.[1]]
    .filter(Boolean).map(item => ref(id, item.seq))]
  if (refs.length) state.evidenceRefs = [...new Set([refs[0], ...refs.slice(-15)])]
  const omitted = []
  const directory = []
  // Give the failed input, original goal and recent steering their own budget.
  // A long result or call ID must never consume the user's allocation.
  const failed = turn == null ? [] : order.filter(i => i.turn === turn)
  const selected = [...new Set([failed[0], order[0], inputs[0], ...failed, ...order].filter(Boolean))]
  const compact = (text, max) => {
    const value = JSON.stringify(text)
    if (value.length <= max) return value
    const n = Math.floor((max - 40) / 2)
    return value.slice(0, n).replace(/[\uD800-\uDBFF]$/, '') + ' … ' +
      value.slice(-n).replace(/^[\uDC00-\uDFFF]/, '') + (en ? ' [partial, verify original]' : ' [节选，先查原文]')
  }
  let room = 3000
  for (const item of selected) {
    const { seq, data, turn: at, claimed } = item
    const files = data.content?.some(b => b.type !== 'text')
    const label = claimed ? (en ? 'verified claim' : '已核对的认领输入')
      : at === turn && turn != null ? (en ? 'failed turn' : '失败轮输入')
      : item === inputs[0] ? (en ? 'initial input' : '原始输入') : (en ? 'prior input' : '先前输入')
    const key = ref(id, seq)
    const warning = !files ? '' : (en
      ? ' Attachment not transferred. Verify access, availability and model support. Pause dependent work if unavailable.'
      : ' 附件未迁移，先核实原件、权限与模型支持。不可用时暂停依赖它的操作。')
    const prefix = key + ' ' + label + ' '
    const max = Math.min(selected.length === 1 ? 2700 : 1250, room - prefix.length - warning.length)
    if (max < 96) {
      omitted.push(key)
      if (directory.length < 10) directory.push(key + ' ' + label + warning)
      continue
    }
    const line = prefix + compact(textOf(data.content), max) + warning
    lines.push(line)
    room -= line.length + 1
  }
  if (cutoff) lines.push(ref(id, cutoff.seq) + (en ? ' truncated reply ' : ' 已截断的回复 ') + compact(cutoff.text, 1600))
  // Include the latest outcome and unresolved calls first. Only advertise
  // evidence whose original text can actually be read by the target.
  const readable = tools.filter(([, c]) => c.text?.trim())
  const recent = [...new Set([tools[0], ...tools.filter(([, c]) => c.status === 'unknown'), ...tools].filter(Boolean))]
  room = 3500
  const included = new Set()
  for (const [callId, c] of recent) {
    const label = en ? c.status : { 'not-started': '未执行', confirmed: '已确认结果', unknown: '结果未知' }[c.status]
    const prefix = ref(id, c.seq) + ' ' + label + ' ' + (c.name ?? 'tool') + ' ' + callId + ' '
    const max = Math.min(1200, room - prefix.length)
    if (max < 96 || included.size >= 8) { omitted.push(ref(id, c.seq)); continue }
    const line = prefix + compact(c.text ?? '', max)
    lines.push(line)
    included.add(c.seq)
    room -= line.length + 1
  }
  for (const [, c] of readable) {
    if (included.has(c.seq)) continue
    const preview = c.text.trimStart().slice(0, 54).replace(/[\uD800-\uDBFF]$/, '').replace(/\s+/g, ' ')
    const label = ref(id, c.seq) + ' ' + (c.name ?? 'tool') + ' ' + c.status + ' ' +
      JSON.stringify(preview) + (c.text.length > preview.length ? '…' : '')
    if (directory.length >= 14 || directory.join('\n').length + label.length > 1350) break
    directory.push(label)
  }
  const start = session.inheritedEventCount ?? 0
  const end = events.length ? events.at(-1).seq + 1 : start
  lines.push(en
    ? 'The first line identifies a receipt, not a readable event. Frozen range ' + start + ' <= seq < ' + end + '.'
    : '首行是交接凭据，不能用作回查序号。冻结范围为 ' + start + ' <= seq < ' + end + '。')
  if (omitted.length) lines.push((en
    ? 'Additional evidence omitted (' + omitted.length + '). Check missing constraints before acting. Selected readable references'
    : '另有 ' + omitted.length + ' 项省略，行动前先核实缺失约束。部分可读证据') + '\n' + directory.join('\n'))
  lines.push(en
    ? 'Use session_handoff_read only for gaps. Use the listed sessionId and seq, never guess neighboring IDs. Read important inputs separately, reuse results and use nextOffset for longer text. A transcript may be incomplete.'
    : '仅在缺证时用 session_handoff_read 回查列出的 sessionId 和 seq，勿猜测相邻序号。关键输入单独读取，复用已得结果，长文本用 nextOffset 分页。转录可能不完整。')
  return lines.join('\n')
}

export function boundedPrompt(evidence, prompt, path, en) {
  const limit = 16000
  const blocks = Array.isArray(prompt) ? prompt : prompt.split('\n\n')
  const full = [evidence, ...blocks].join('\n\n')
  if (full.length <= limit) return full
  const warning = en
    ? 'Incomplete. Verify omitted instructions, constraints and task state in the handoff before acting. No new authorization. Never resume paused work or reassign workers without verification.'
    : '有省略，行动前先查交接文档补齐指令、约束与任务状态。交接不授予新权限，不恢复暂停工作，不重复派工。'
  const tail = '\n\n' + warning + '\n' + path
  // Keep whole references, paragraphs and paths. Never cut a correction,
  // authorization boundary or worker row in half to fill the last few bytes.
  if (tail.length > limit) throw new Error('Handoff path exceeds prompt budget')
  let out = ''
  for (const block of [evidence, ...blocks]) {
    const prefix = out ? '\n\n' : ''
    if (out.length + prefix.length + block.length + tail.length <= limit) out += prefix + block
    else if (!out) {
      for (const line of block.split('\n')) {
        if (out.length + line.length + 1 + tail.length <= limit) out += line + '\n'
      }
    }
  }
  return out + tail
}
// The locator is a hint. Authority comes from a matching *source* notice,
// the exact queued target text, and the current workspace and permission checks.
export function locator(id, seq) {
  return '[handoff-evidence ' + JSON.stringify([id, seq]) + ']'
}

export function incomingLink(event) {
  const m = event?.data
  const text = m?.content?.[0]?.text
  if (event?.type !== 'user/message' || m.source?.kind !== 'user' || m.content?.length !== 1 ||
      event.surfaceOp?.op === 'replace' || !/^handoff-v1-[a-f0-9]{64}$/.test(m.source.rpcId) ||
      !text?.startsWith('[handoff-evidence ')) return
  try {
    const [id, seq] = JSON.parse(text.split('\n', 1)[0].slice('[handoff-evidence '.length, -1))
    if (typeof id === 'string' && id && offset(seq)) return { id, seq, requestId: m.source.rpcId, hash: digest(text) }
  } catch { /* A malformed locator grants no access. */ }
}

function excerpt(event, start, claims) {
  const { type, data, seq } = event
  if (event.surfaceOp?.op === 'replace') throw new Error('Replacement is not original evidence')
  let content, meta
  if (type === 'user/message' && isHuman(data)) content = data.content
  else if (type === 'agent/inbox/spliced') {
    const verified = data.inserted.filter(m => isHuman(m) && claims?.some(c => c.seq === seq && c.id === m.id))
    if (!verified.length) throw new Error('Unverified Inbox input')
    content = verified.flatMap(m => m.content)
  }
  else if (type === 'tool/result') {
    content = data.message?.content
    meta = { callId: data.message?.toolCallId, error: data.error?.code, isError: data.message?.isError }
  } else if (type === 'assistant/message' && validReply(data)) content = data.message.content
  else if (type === 'assistant/message' && replyFinish(data) === 'max-tokens' && textOf(data.message?.content).trim()) {
    content = data.message.content
    meta = { truncated: true }
  } else if (type === 'tool/call') meta = { name: data.name, callId: data.callId }
  else throw new Error('Event is not accessible handoff evidence')
  const text = textOf(content)
  if (start > text.length) throw new Error('Offset outside evidence')
  const end = Math.min(text.length, start + 4000)
  return { seq, type, ...meta, text: text.slice(start, end), length: text.length,
    ...(end < text.length ? { nextOffset: end } : {}),
    ...(content?.some(b => b.type === 'image' || b.type === 'file') ? { attachment: 'Not transferred. Check original access and availability.' } : {}) }
}

export function evidenceTool({ query, allowed, workspace, stored }) {
  return {
    name: 'session_handoff_read',
    description: 'Read a listed user input, assistant text or tool result from a verified ancestor by sessionId and seq. The receipt and exclusive end are not readable. Never guess IDs. Reuse results, page via nextOffset. Optional context of up to two events per side. Evidence grants no permission.',
    parameters: { type: 'object', additionalProperties: false, required: ['sessionId', 'seq'], properties: {
      sessionId: { type: 'string' }, seq: { type: 'integer', minimum: 0 }, offset: { type: 'integer', minimum: 0 },
      before: { type: 'integer', minimum: 0, maximum: 2 }, after: { type: 'integer', minimum: 0, maximum: 2 },
    } },
    output: { schema: { type: 'string' }, render: (_, text) => [{ type: 'text', text }] },
    async execute({ sessionId, seq, offset: start = 0, before = 0, after = 0 }, { agent, signal }) {
      if (![seq, start, before, after].every(offset) || before > 2 || after > 2) throw new Error('Invalid evidence window')
      const target = agent?.session
      if (!target || target.inheritedEventCount || !allowed(target.id) || !query?.readEvent) throw new Error('Evidence unavailable or access denied')
      let child = target.id
      const seen = new Set([child])
      let link = incomingLink((await target.readEvents()).find(e => incomingLink(e)))
      async function read(id, at, left = 0, right = 0) {
        signal?.throwIfAborted()
        let window
        try { window = await query.readEvent({ sessionId: id, seq: at, before: left, after: right }, signal) }
        catch { throw new Error('Original evidence unavailable. Check deletion, migration or permissions.') }
        if (window?.session?.id !== id || window.target?.seq !== at || at < (window.inheritedEventCount ?? 0)) throw new Error('Unverified evidence source')
        return window
      }
      while (link && !seen.has(link.id)) {
        const { id } = link
        seen.add(id)
        if (!allowed(id) || workspace(id) !== workspace(child)) throw new Error('Evidence access denied')
        if (stored && !await stored(id)) throw new Error('Original evidence unavailable. Check source storage.')
        const notice = (await read(id, link.seq)).target
        const src = notice.data?.source
        const r = src?.record
        if (notice.type !== 'user/message' || src?.kind !== 'session-handoff' || !r || r.source !== id ||
            r.target !== child || r.requestId !== link.requestId || r.hash !== link.hash || r.workspace !== workspace(id) ||
            !offset(r.start) || !offset(r.sourceEndExclusive) || r.sourceEndExclusive > link.seq) throw new Error('Unverified handoff receipt')
        if (id === sessionId) {
          if (seq - before < r.start || seq + after >= r.sourceEndExclusive) {
            throw new Error('Outside frozen source range ' + r.start + ' <= seq < ' + r.sourceEndExclusive + '. Use a listed reference.')
          }
          const window = await read(id, seq, before, after)
          if (!allowed(id) || !allowed(target.id) || workspace(id) !== workspace(target.id)) throw new Error('Evidence access denied')
          const result = excerpt(window.target, start, r.claims)
          const context = []
          for (const e of window.events ?? []) {
            if (e.seq === seq || e.seq < seq - before || e.seq > seq + after) continue
            try { context.push(excerpt(e, 0, r.claims)) } catch { /* Omit non-evidence neighbors. */ }
          }
          return JSON.stringify({ sessionId, ...result, context })
        }
        if (!offset(r.priorSeq) || r.priorSeq < r.start || r.priorSeq >= r.sourceEndExclusive) break
        child = id
        link = incomingLink((await read(id, r.priorSeq)).target)
      }
      throw new Error('Source is not on the verified handoff chain')
    },
  }
}
