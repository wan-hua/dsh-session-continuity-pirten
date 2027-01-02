import { randomUUID } from 'node:crypto'
import { incomingLink } from './checkpoint.js'
import { flush, observeStart } from './delivery.js'

const KIND = 'session-handoff-result'

function outgoing(session, events) {
  const notice = events.findLast(e => e.seq >= (session.inheritedEventCount ?? 0) &&
    e.type === 'user/message' && e.data.source?.kind === 'session-handoff')
  if (!notice) return
  const { status, record, newSessionId } = notice.data.source
  if (status !== 'succeeded' || record?.stage !== 'resumed' || record.source !== session.id ||
      !record.target || newSessionId !== record.target || notice.surfaceOp?.op === 'replace') {
    throw new Error(`Unconfirmed outgoing handoff: ${session.id}`)
  }
  return record
}

function sameRoute(a, b) {
  return a && a.source === b.source && a.target === b.target && a.workspace === b.workspace &&
    a.requestId === b.requestId && a.hash === b.hash && a.sourceEndExclusive === b.sourceEndExclusive
}

// A locator in a prompt cannot authorize delivery: check the actual reservation
// and the same first-turn receipt used by the foreground handoff.
function verifyHop(previous, record, events) {
  const receipt = events.reduce(observeStart, undefined)
  const link = incomingLink(events.find(e => e.type === 'user/message' && e.data.id === receipt?.id))
  const notice = link && previous[link.seq]
  if (!Number.isSafeInteger(record.sourceEndExclusive) || record.sourceEndExclusive < 0 ||
      !receipt?.started || receipt.source !== record.source || receipt.requestId !== record.requestId ||
      receipt.hash !== record.hash || link?.id !== record.source || link.seq < record.sourceEndExclusive ||
      notice?.type !== 'user/message' || notice.surfaceOp?.op === 'replace' ||
      notice.data.source?.kind !== 'session-handoff' || notice.data.source.status !== 'pending' ||
      notice.data.source.record?.stage !== 'reserved' || !sameRoute(notice.data.source.record, record)) {
    throw new Error(`Cannot verify background result route: ${record.target}`)
  }
}

function matches(message, source, text) {
  const m = message.source
  return m?.kind === KIND && m.key === source.key && m.source === source.source && m.requestId === source.requestId &&
    message.content?.length === 1 && message.content[0].type === 'text' && message.content[0].text === text
}

function marker(events, source, text, id) {
  let consumed = false
  for (const event of events) {
    const input = event.type === 'user/message'
    const messages = input ? [event.data] : event.type === 'agent/inbox/spliced' ? event.data.inserted : []
    for (const message of messages ?? []) {
      const m = message.source
      if (m?.kind !== KIND || m.key !== source.key) continue
      if (!message.id || (id && id !== message.id) || !matches(message, source, text) ||
          event.surfaceOp?.op === 'replace' || (input && !id)) throw new Error('Conflicting background result receipt')
      id = message.id
      if (input) consumed = true
    }
  }
  if (id) return { id, consumed }
}

/** Route only through verified, confirmed ordinary sessions. Never reinject an uncertain claim. */
export async function relayReport({ ctx, record, text, key, signal, allowed, blocked }) {
  if (!key || !text?.trim() || record.stage !== 'resumed') throw new Error('Missing confirmed background report')
  const agents = ctx.get('agents'), sessions = ctx.get('sessions')
  const source = { kind: KIND, key, source: record.source, requestId: record.requestId }
  const route = new Map(), snapshots = new Map()
  function guard() {
    signal?.throwIfAborted()
    for (const [id, agent] of route) {
      if (agents.get(id) !== agent || allowed(agent) !== true ||
          (snapshots.has(id) && agent.session.seq !== snapshots.get(id))) {
        throw new Error(`Background result access denied: ${id}`)
      }
    }
  }
  async function read(id) {
    guard()
    if (route.has(id)) throw new Error('Circular background handoff')
    const live = agents.get(id)
    const resolved = live ?? await ctx.get('sessionController').resolveAgent(id)
    const agent = resolved?.agent ?? resolved
    const session = agent?.session
    if (session?.id !== id || (route.size && (session.inheritedEventCount !== 0 || session.header.isSeeded ||
        session.header.parentSession || session.header.origin))) throw new Error(`Invalid background session: ${id}`)
    route.set(id, agent)
    guard()
    return { agent, log: await session.readEvents() }
  }
  // Include any concurrent receipt or subsequent handoff committed during the
  // async read. No await between this last snapshot and the inbox splice.
  function latest({ agent, log }) {
    guard()
    const { session } = agent
    if (log.length < session.seq && session.snapshotEvents) log = log.concat(session.snapshotEvents(log.length))
    if (log.length !== session.seq || log.some((e, i) => e.seq !== i)) throw new Error(`Unstable background session: ${session.id}`)
    snapshots.set(session.id, log.length)
    return { agent, log, next: outgoing(session, log) }
  }
  let current = latest(await read(record.source))
  if (!sameRoute(current.next, record)) throw new Error('Background handoff source changed')
  let accepted
  while (current.next) {
    const { log, next } = current
    if (next.workspace !== record.workspace) throw new Error('Background result workspace changed')
    current = latest(await read(next.target))
    verifyHop(log, next, current.log)
    const seen = marker(current.log, source, text)
    if (seen) {
      if (accepted || (!seen.consumed && current.next)) throw new Error('Uncertain prior background delivery')
      accepted = { ...seen, agent: current.agent }
    }
  }
  guard()
  const { agent, log } = current
  const { session } = agent
  const unavailable = () => blocked?.(agent) || ctx.get('workspaceRegistry')?.archivedSessionIds?.includes(session.id)
  if (unavailable() || session.seq !== log.length) {
    throw new Error(`Background target not ready: ${session.id}`)
  }
  if (accepted) {
    const target = accepted.agent.session
    await flush(sessions, target)
    guard()
    if (accepted.consumed) return { target: target.id, duplicate: true }
    const pending = [...agent.inbox.nextStep, ...agent.inbox.nextTurn]
    if (pending.length !== 1 || pending[0].id !== accepted.id || !matches(pending[0], source, text) || unavailable()) {
      throw new Error('Background result claim not verified')
    }
    if (agent.status !== 'idle') return { target: target.id, duplicate: true }
  } else {
    if (typeof agent.inject !== 'function' || typeof agent.wake !== 'function') throw new Error('Background inbox unsupported')
    if (agent.status === 'idle' && agent.inbox.hasPending) throw new Error('Background target has parked input')
  }
  snapshots.delete(session.id)
  const id = accepted?.id ?? randomUUID()
  if (!accepted) agent.inject({ id, role: 'user', source, content: [{ type: 'text', text }] })
  agent.wake()
  await flush(sessions, session)
  const result = marker(await session.readEvents(log.length), source, text, accepted?.id)
  guard()
  // A removed inbox entry alone is not evidence that the target received the report.
  if (result?.id !== id || (!result.consumed && (unavailable() ||
      ![...agent.inbox.nextStep, ...agent.inbox.nextTurn].some(m => m.id === id && matches(m, source, text))))) {
    throw new Error('Background result admission unconfirmed')
  }
  return { target: session.id, duplicate: !!accepted }
}
