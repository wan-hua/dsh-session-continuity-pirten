/**
 * Redirect subagent starts away from providers that inherit parent history.
 *
 * DSH currently exposes inheritance on the provider descriptor and does not
 * provide a per-activation history policy. This narrow service wrapper keeps
 * the policy at the shared subagent start boundary. It is opt-in and can be
 * removed with the plugin fiber.
 */

function serviceOf(ctx, name) {
  if (ctx === undefined || ctx === null) return undefined
  try {
    if (typeof ctx.get === 'function') return ctx.get(name)
  } catch {}
  try {
    return ctx[name]
  } catch {
    return undefined
  }
}

function failureMessage(language, message) {
  return language === 'en' ? message.en : message.zh
}

/**
 * Install an opt-in guard on DSH subagent creation.
 *
 * Local continuable providers that inherit history are routed to the fresh
 * `spawn` provider. External providers that own their history are rejected
 * while the policy is enabled, because this plugin cannot strip their context.
 *
 * @param {object} ctx - Host context.
 * @param {() => { language?: string, disableSubagentHistoryInheritance?: boolean }} getConfig - Live plugin config.
 * @returns {() => void} Remove the wrapper and restore the prior method when still owned by this plugin.
 */
export function installFreshSubagentPolicy(ctx, getConfig) {
  let active = true
  let attached
  let warned = false

  const warn = (detail) => {
    if (warned) return
    warned = true
    ctx.logger?.warn?.(`session-handoff: fresh subagent history policy could not be installed (${detail})`)
  }

  const attach = () => {
    if (!active) return
    const service = serviceOf(ctx, 'subagents')
    if (service === undefined || typeof service.startActivation !== 'function') return
    if (typeof service.getProvider !== 'function') {
      warn('the DSH subagents service does not expose getProvider')
      return
    }
    if (attached?.service === service && service.startActivation === attached.wrapper) return
    if (attached && attached.service.startActivation === attached.wrapper) {
      attached.service.startActivation = attached.original
    }

    const original = service.startActivation
    const wrapper = async function (spec, ...rest) {
      const config = active ? getConfig() : undefined
      if (config?.disableSubagentHistoryInheritance !== true || !spec || typeof spec.provider !== 'string') {
        return Reflect.apply(original, this, [spec, ...rest])
      }

      const provider = service.getProvider(spec.provider)
      if (provider?.inheritsParentContext !== true) {
        return Reflect.apply(original, this, [spec, ...rest])
      }

      const language = config.language === 'en' ? 'en' : 'zh'
      if (provider.continuable !== true) {
        throw new Error(failureMessage(language, {
          zh: `已启用“阻止子代理继承父会话历史”，但提供方 ${JSON.stringify(provider.name)} 由外部后端管理历史上下文，插件无法安全移除。此次子代理未启动。`,
          en: `"Prevent subagents inheriting parent history" is enabled, but provider ${JSON.stringify(provider.name)} owns its external history context and the plugin cannot safely strip it. The subagent was not started.`,
        }))
      }

      const freshProvider = service.getProvider('spawn')
      if (freshProvider?.continuable !== true || freshProvider.inheritsParentContext !== false || freshProvider.name === provider.name) {
        throw new Error(failureMessage(language, {
          zh: `已启用“阻止子代理继承父会话历史”，但 DSH 的 spawn 新会话提供方不可用。此次子代理未启动。`,
          en: '"Prevent subagents inheriting parent history" is enabled, but the DSH spawn provider for fresh Sessions is unavailable. The subagent was not started.',
        }))
      }

      const note = language === 'en'
        ? 'This is a fresh subagent Session with no inherited parent conversation history. Treat the supplied task as self-contained and ask the parent for any missing context.'
        : '这是一个全新的子代理会话，不包含父会话历史。请依据本次提供的任务独立工作，缺少上下文时向父代理询问。'
      const prompt = Array.isArray(spec.prompt)
        ? [{ type: 'text', text: note }, ...spec.prompt]
        : spec.prompt
      return Reflect.apply(original, this, [{ ...spec, provider: freshProvider.name, prompt }, ...rest])
    }

    try {
      service.startActivation = wrapper
      if (service.startActivation !== wrapper) throw new Error('the startActivation method is not writable')
      attached = { service, original, wrapper }
    } catch (error) {
      warn(String(error?.message ?? error))
    }
  }

  const removeProviderListener = typeof ctx.on === 'function'
    ? ctx.on('subagent/provider-added', attach)
    : undefined
  attach()

  return () => {
    if (!active) return
    active = false
    removeProviderListener?.()
    if (attached && attached.service.startActivation === attached.wrapper) {
      attached.service.startActivation = attached.original
    }
    attached = undefined
  }
}
