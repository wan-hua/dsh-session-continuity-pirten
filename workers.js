/** Catalog diagnostics identify unreachable branches, not completed workers. */
export async function listWorkers(service, rootId) {
  const rows = await service.listDescendants(rootId)
  if (!Array.isArray(rows)) throw new Error('Invalid subagent list')
  const workers = new Map()
  for (const row of rows) {
    if (row?.kind !== 'child' && row?.kind !== 'diagnostic') continue
    if (typeof row.id !== 'string' || !row.id.trim() || row.id === rootId || workers.has(row.id)) continue
    const depth = row.depth ?? 1
    const diagnostic = row.kind === 'diagnostic'
    // An external execution has no local Session: absence cannot confirm it stopped.
    const knownActivity = row.activity === 'running' || (row.activity === 'inactive' && row.mode !== 'external')
    const activity = !diagnostic && knownActivity ? row.activity : 'unknown'
    workers.set(row.id, {
      id: row.id, depth, diagnostic, activity,
      parentId: typeof row.parentId === 'string' && row.parentId ? row.parentId : depth === 1 ? rootId : undefined,
      mode: typeof row.mode === 'string' ? row.mode : 'unknown',
      label: typeof row.label === 'string' ? row.label.trim() || undefined : undefined,
      path: typeof row.path === 'string' ? row.path : undefined,
      unfinished: true, interruptRequested: false, interruptConfirmed: false,
    })
  }
  return workers
}

function excerpt(text, max) {
  const line = (text || '').replace(/\s+/g, ' ').trim()
  return line.length <= max ? line : `${line.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
}

// A settlement can wake the parent and be claimed by a rejected pre-step.
// Neither the current inbox nor user/message alone is a complete result log.
export function captureWorkerMessages(join, messages) {
  if (!join) return
  for (const message of messages) {
    const { kind, senderSessionId } = message.source ?? {}
    if (!senderSessionId || (kind !== 'agent-message' && kind !== 'subagent-settled')) continue
    join.messages.set(message.id ?? message, message)
  }
}

export async function joinTree({ service, agents, agent, live, join, pending, signal, onSnapshot }) {
  const { session } = agent
  const list = async () => {
    if (!service?.listDescendants) return []
    const rows = await listWorkers(service, session.id)
    const running = [...rows.values()].filter(item => item.activity === 'running')
    for (const item of running) join.running.add(item.id)
    return running
  }
  let running = await list()
  // Register the in-flight set before the potentially long host barrier.
  await onSnapshot?.(running)
  for (;;) {
    signal.throwIfAborted()
    const seq = session.seq
    let joined = false
    if (service?.waitForTreeWork) {
      joined = await untilStopped(service.waitForTreeWork(agent), signal)
    } else if (running.length) {
      // Older Hosts do not expose the tree barrier. Never interrupt or guess.
      await untilStopped(Promise.all(running.map(({ id }) => {
        const child = agents?.get?.(id)
        if (!child?.whenIdle || child.status === 'idle') throw new Error(`Cannot confirm subagent settlement: ${id}`)
        return child.whenIdle()
      })), signal)
      running = await list()
      joined = true
    }
    // The old activation releases its slot before its replacement is admitted.
    const starts = pending()
    if (starts.length) await untilStopped(Promise.all(starts), signal)
    signal.throwIfAborted()
    // Legacy tools run inline: the driver cannot go idle before the tool returns.
    if (!joined && !starts.length && seq === session.seq && (!live || agent.status !== 'running')) return
    if (live) await agent.whenIdle()
  }
}

// Unloading the plugin must release the waiter without cancelling any worker.
async function untilStopped(work, signal) {
  signal.throwIfAborted()
  let stop
  const aborted = new Promise((_, reject) => {
    stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
  })
  try { return await Promise.race([work, aborted]) }
  finally { signal.removeEventListener('abort', stop) }
}

// An empty live catalog after restart is not proof of completion. Require a
// settlement from the parent log or a terminal turn in the same child's log.
export async function verifyWorkers({ service, query, session, join, workers, signal }) {
  if (!workers.length) return
  const rows = service?.listDescendants ? await listWorkers(service, session.id) : new Map()
  const messages = new Map()
  for (const event of await session.readEvents(join.from)) {
    const inserted = event.type === 'agent/inbox/spliced' ? event.data.inserted
      : event.type === 'user/message' ? [event.data] : []
    for (const { source } of inserted ?? []) {
      if (event.surfaceOp?.op !== 'replace' && source?.kind === 'subagent-settled' && source.stopReason) {
        messages.set(source.senderSessionId, event.seq)
      }
    }
  }
  for (const { id, since, sinceTime } of workers) {
    signal.throwIfAborted()
    const row = rows.get(id)
    if (row?.activity === 'running') throw new Error('Worker still running: ' + id)
    if (messages.get(id) >= since || join.ended.get(id)?.stopReason) continue
    if (row?.activity === 'inactive' && query?.readSession) {
      const log = await query.readSession(id)
      const events = log?.events?.slice(log.inheritedEventCount ?? 0)
      const end = events?.findLast(e => e.type === 'turn/end' || e.type === 'turn/start')
      if (log?.session?.id === id && end?.type === 'turn/end' && end.time >= sinceTime &&
          end.data.reason?.kind === 'completed') {
        const reply = events.findLast(e => e.type === 'assistant/message' && e.data.turn === end.data.turn)
        join.ended.set(id, { stopReason: 'completed', lastAssistantMessage: reply?.data.message?.content })
        continue
      }
    }
    throw new Error('Cannot confirm worker settlement. Verify before retrying: ' + id)
  }
}

export function workerResults(join, events, successors) {
  if (!join) return
  // During recovery a new live notification can arrive before replay. Preserve
  // log order so an older aborted activation cannot supersede the final one.
  const pending = join.messages
  join.messages = new Map()
  for (const event of events ?? []) {
    if ((event.seq ?? -1) < join.from || event.surfaceOp?.op === 'replace') continue
    if (event.type === 'agent/inbox/spliced') captureWorkerMessages(join, event.data?.inserted ?? [])
    if (event.type === 'user/message') captureWorkerMessages(join, [event.data])
  }
  for (const [key, message] of pending) if (!join.messages.has(key)) join.messages.set(key, message)
  for (const { source, content } of join.messages.values()) {
    const id = source.senderSessionId
    if (source.kind === 'subagent-settled' && (successors.has(id) || join.results.get(id)?.failedStart)) continue
    const row = join.results.get(id) ?? { texts: [] }
    const text = content?.filter(b => b?.type === 'text').map(b => b.text).join('\n').trim()
    if (text && !row.texts.includes(text)) row.texts.push(text)
    if (source.stopReason) {
      row.reason = source.stopReason
      row.closing = text
    }
    join.results.set(id, row)
  }
  // Nested and external activations may have no durable log or direct notice.
  for (const [id, end] of join.ended) {
    if (successors.has(id) || join.results.get(id)?.failedStart) continue
    const row = join.results.get(id) ?? { texts: [] }
    const text = end.lastAssistantMessage?.filter(b => b.type === 'text').map(b => b.text).join('\n').trim()
    if (text && !row.texts.includes(text)) row.texts.push(text)
    if (text) row.closing = text
    row.reason = end.stopReason
    join.results.set(id, row)
  }
}

export function workerResultText(results, config, full = false) {
  if (!results?.size) return ''
  const lines = []
  for (const [id, { reason, texts, closing }] of results) {
    const text = full ? texts.join('\n') : (closing || texts.at(-1) || '')
    const limit = Math.min(config.subagentChars, Math.max(96, Math.floor(4000 / results.size) - 66))
    const body = full || text.length <= limit ? text : text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
    lines.push(`- ${id} (${reason ?? 'message'}):\n${body.replace(/^/gm, '  > ')}`)
  }
  return lines.join('\n')
}

/** Keep direct-child detail limits separate from the complete pre-interrupt index. */
export async function collectSubagents({ service, query, logger, session, config, agent, summarizeSubagentEvents, beforeInterrupt, join, successors }) {
  const report = {
    available: false, total: 0, running: 0, omitted: 0, items: [], index: [],
    interruptRequested: 0, interruptConfirmed: 0, interruptFailed: 0,
  }
  if (config.subagents === 'off' || typeof service?.listDescendants !== 'function') return report
  let workers
  try {
    workers = await listWorkers(service, session.id)
    report.available = true
  } catch (error) {
    report.error = String(error)
    logger?.warn?.(`session_handoff could not list subagents: ${error}`)
    return report
  }
  const initial = [...workers.values()].filter(item => !successors?.has(item.id))
  const children = initial.filter(item => !item.diagnostic)
  const running = children.filter(item => item.activity === 'running')
  let direct = children.filter(item => item.depth === 1)
  if (!direct.length) direct = children
  report.total = direct.length
  report.running = running.length
  report.omitted = Math.max(0, direct.length - config.subagentMaxItems)
  if (report.omitted) direct.sort((a, b) => Number(b.activity === 'running') - Number(a.activity === 'running'))
  report.items = direct.slice(0, config.subagentMaxItems)
  const detailed = new Set(report.items)

  // Share an iterator so concurrent log reads cannot reorder the catalog or retain every log.
  async function snapshot(items) {
    const queue = items.values()
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
      for (const item of queue) {
        const full = detailed.has(item)
        if (full) Object.assign(item, { task: '', progress: '', tools: [], turns: 0, steps: 0, lastTime: 0 })
        let summary
        if (!item.diagnostic && item.mode !== 'external' && typeof query?.readSession === 'function') {
          try {
            const log = await query.readSession(item.id)
            if (log) summary = summarizeSubagentEvents(log, config.subagentChars, item.parentId, join?.running.has(item.id))
          } catch (error) {
            logger?.warn?.(`session_handoff could not read subagent ${item.id}: ${error}`)
          }
        }
        if (join?.running.has(item.id) && !join.results.get(item.id)?.reason && summary?.result) {
          const row = join.results.get(item.id) ?? { texts: [] }
          if (!row.texts.includes(summary.result)) row.texts.push(summary.result)
          row.reason = summary.lastTurnReason
          join.results.set(item.id, row)
        }
        if (full) Object.assign(item, summary)
        item.shortTask = excerpt(summary?.task, 96)
        const delivered = join?.results.get(item.id)
        item.unfinished = delivered?.reason
          ? delivered.reason !== 'completed' || !delivered.texts.length
          : item.activity !== 'inactive' || summary?.lastTurnReason !== 'completed' || !summary.progress?.trim()
      }
    }))
  }

  await snapshot(initial)
  report.index = initial.filter(item => item.unfinished)
  if (!join && config.subagents === 'interrupt' && running.length) {
    const interrupt = typeof service.interrupt === 'function' ? service.interrupt.bind(service) : undefined
    if (interrupt) await beforeInterrupt?.(report)
    const authority = agent === undefined ? { kind: 'user' } : { kind: 'ancestor', agent }
    for (const item of running) {
      try {
        if (!interrupt) throw new Error('Interrupt unavailable')
        const receipt = await interrupt(item.id, authority)
        if (receipt === false || receipt?.accepted === false) throw new Error('Interrupt rejected')
        item.interruptRequested = true
        report.interruptRequested++
      } catch (error) {
        item.interruptError = String(error)
        report.interruptFailed++
        logger?.warn?.(`session_handoff could not interrupt subagent ${item.id}: ${error}`)
      }
    }
  }

  // Interrupt is fire-and-return. One observation, not a wait for the old tree to settle.
  let latest
  try {
    latest = await listWorkers(service, session.id)
  } catch (error) {
    latest = new Map()
    logger?.warn?.(`session_handoff could not recheck subagents: ${error}`)
  }
  for (const item of initial) {
    const current = latest.get(item.id)
    item.latestActivity = current?.activity ?? 'unknown'
    if (item.latestActivity !== item.activity) item.unfinished = true
    if (item.interruptRequested && item.latestActivity === 'inactive' && item.mode !== 'external') {
      item.interruptConfirmed = true
      report.interruptConfirmed++
    }
    latest.delete(item.id)
  }
  // Never interrupt a worker first seen after the checkpoint was written.
  const added = [...latest.values()].filter(item => !successors?.has(item.id))
  if (join && (running.length || initial.some(item => item.latestActivity === 'running') || added.some(item => item.activity === 'running'))) {
    throw new Error('Subagent work restarted during handoff. Retry after settlement.')
  }
  await snapshot(added)
  for (const item of added) item.added = true
  report.index = [...initial, ...added].filter(item => item.unfinished)
  return report
}

/** Render a self-contained checkpoint even if no detailed takeover prompts are enabled. */
export function subagentIndexText(report, config) {
  if (config.subagents === 'off' || !report?.index?.length) return ''
  const en = config.language === 'en'
  const states = en
    ? { running: 'running', inactive: 'inactive', unknown: 'activity unknown' }
    : { running: '运行中', inactive: '未运行', unknown: '运行状态未知' }
  const lines = [en
    ? 'Work not confirmed complete (ID ← parent; old IDs are references only). Activity can change; verify before reassigning:'
    : '未确认完成的任务（ID ← 父会话；旧 ID 仅供追溯）。活动可能变化，派工前先核实：']
  for (const item of report.index) {
    const status = [states[item.activity]]
    if (item.diagnostic) status.push(en ? 'branch incomplete' : '分支信息不全')
    if (item.added) status.push(en ? 'first seen after snapshot' : '快照后首次发现')
    if (item.interruptError !== undefined) status.push(en ? 'interrupt request failed' : '打断请求失败')
    if (item.interruptRequested) status.push(en ? 'interrupt requested' : '已请求打断')
    if (item.interruptConfirmed) status.push(en ? 'confirmed inactive at recheck' : '复查时确认停止')
    else if (item.latestActivity && (item.interruptRequested || item.latestActivity !== item.activity)) {
      status.push(`${en ? 'recheck: ' : '复查：'}${states[item.latestActivity]}`)
    }
    const label = excerpt(item.label || item.path, 40)
    const summary = item.shortTask || label || (en ? 'task unknown' : '任务未知')
    const task = label && label !== summary ? `${label} — ${summary}` : summary
    lines.push(`- ${item.id} ← ${item.parentId || '?'}: ${task} [${status.join(en ? '; ' : '；')}]`)
  }
  return lines.join('\n')
}
