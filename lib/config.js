import { MAX_FILL_STEPS } from './session-fill.js'

const DEFAULTS = Object.freeze({
  sessionFillEnabled: false,
  sessionFillThreshold: 20,
  // Client-owned per-session opt-out. An empty list keeps the plugin enabled.
  disabledSessionIds: [],
  contentRedactionEnabled: false,
  handoffDir: '.dsh/handoffs',
  language: 'zh',
  // Manual requests remain available when automatic server-limit handoff is off.
  autoHandoff: true,
  autoOpenNewSession: true,
  autoArchiveOldSession: true,
  limitWorkerMode: 'wait',
  transcript: true,
  transcriptRedactionEnabled: true,
  transcriptMaxChars: 120000,
  transcriptReasoning: false,
  transcriptToolOutput: true,
  subagents: 'interrupt',
  subagentTakeover: true,
  disableSubagentHistoryInheritance: false,
  subagentMaxItems: 8,
  subagentChars: 900,
})

const SUBAGENT_MODES = new Set(['off', 'keep', 'interrupt'])

/** Older Hosts without the optional schema peer or volatile fields still pass plain patch values. */
async function loadConfigSchema() {
  let Schema
  try {
    Schema = (await import('@deepseek-ai/schemastery')).default
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes("Cannot find package '@deepseek-ai/schemastery'")) return undefined
    throw error
  }
  if (typeof Schema.prototype.volatile !== 'function') return undefined

  const fields = {
    sessionFillEnabled: Schema.boolean(),
    sessionFillThreshold: Schema.natural().min(1).max(MAX_FILL_STEPS),
    disabledSessionIds: Schema.array(Schema.string()).hidden(),
    contentRedactionEnabled: Schema.boolean(),
    handoffDir: Schema.string().pattern(/^(?=.*\S)[^\0\r\n]+$/),
    language: Schema.union(['zh', 'en']),
    autoHandoff: Schema.boolean(),
    autoOpenNewSession: Schema.boolean(),
    autoArchiveOldSession: Schema.boolean(),
    limitWorkerMode: Schema.union(['wait', 'background']),
    transcript: Schema.boolean(),
    transcriptRedactionEnabled: Schema.boolean(),
    transcriptMaxChars: Schema.natural().min(10000).max(2000000),
    transcriptReasoning: Schema.boolean(),
    transcriptToolOutput: Schema.boolean(),
    subagents: Schema.union([...SUBAGENT_MODES]),
    subagentTakeover: Schema.boolean(),
    disableSubagentHistoryInheritance: Schema.boolean(),
    subagentMaxItems: Schema.natural().max(50),
    subagentChars: Schema.natural().min(200).max(8000),
  }
  for (const [key, field] of Object.entries(fields)) fields[key] = field.default(DEFAULTS[key]).volatile()
  return Schema.object(fields)
}

export const Config = await loadConfigSchema()

/** Coerce a config value to a finite number, falling back when unusable. */
export function finite(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

/** Clamp a value into an inclusive range. */
export function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value))
}

/** Snapshot each live field once per operation; plain, partial patch rows also work. */
export function normalizeConfig(raw) {
  const input = {}
  for (const key of Object.keys(DEFAULTS)) {
    const value = raw?.[key]
    input[key] = typeof value?.get === 'function' ? value.get() : value
  }
  const target = input.sessionFillThreshold ?? DEFAULTS.sessionFillThreshold
  const validTarget = Number.isSafeInteger(target) && target >= 1 && target <= MAX_FILL_STEPS
  const disabledSessionIds = Array.isArray(input.disabledSessionIds)
    ? [...new Set(input.disabledSessionIds.filter(id => typeof id === 'string' && id !== ''))]
    : []
  const subagentMode = SUBAGENT_MODES.has(String(input.subagents ?? '').toLowerCase())
    ? String(input.subagents).toLowerCase()
    : DEFAULTS.subagents
  return {
    sessionFillEnabled: input.sessionFillEnabled === true && validTarget,
    sessionFillThreshold: validTarget ? target : DEFAULTS.sessionFillThreshold,
    disabledSessionIds,
    contentRedactionEnabled: input.contentRedactionEnabled === true,
    handoffDir: typeof input.handoffDir === 'string' && input.handoffDir.trim() !== '' ? input.handoffDir.trim() : DEFAULTS.handoffDir,
    language: String(input.language ?? DEFAULTS.language).toLowerCase().startsWith('en') ? 'en' : 'zh',
    autoHandoff: input.autoHandoff !== false,
    autoOpenNewSession: input.autoOpenNewSession !== false,
    autoArchiveOldSession: input.autoArchiveOldSession !== false,
    limitWorkerMode: input.limitWorkerMode === 'background' ? 'background' : 'wait',
    transcript: input.transcript !== false,
    transcriptRedactionEnabled: input.transcriptRedactionEnabled !== false,
    transcriptMaxChars: clamp(finite(input.transcriptMaxChars, DEFAULTS.transcriptMaxChars), 10000, 2000000),
    transcriptReasoning: input.transcriptReasoning === true,
    transcriptToolOutput: input.transcriptToolOutput !== false,
    subagents: subagentMode,
    subagentTakeover: input.subagentTakeover !== false,
    disableSubagentHistoryInheritance: input.disableSubagentHistoryInheritance === true,
    subagentMaxItems: Math.round(clamp(finite(input.subagentMaxItems, DEFAULTS.subagentMaxItems), 0, 50)),
    subagentChars: Math.round(clamp(finite(input.subagentChars, DEFAULTS.subagentChars), 200, 8000)),
  }
}

export function sessionEnabled(config, session) {
  const id = typeof session?.id === 'string' ? session.id : ''
  return id === '' || !config.disabledSessionIds.includes(id)
}
