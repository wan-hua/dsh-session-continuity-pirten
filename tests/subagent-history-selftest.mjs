import assert from 'node:assert/strict'
import { installFreshSubagentPolicy } from '../lib/subagent-history.js'

function fixture({ enabled = true, providers = [], present = true } = {}) {
  const registry = new Map(providers.map(provider => [provider.name, provider]))
  const listeners = new Map()
  const calls = []
  const service = {
    getProvider: name => registry.get(name),
    async startActivation(spec, extra) {
      calls.push({ spec, extra, receiver: this })
      return { childId: `child-${calls.length}`, provider: spec.provider, prompt: spec.prompt }
    },
  }
  const ctx = {
    get(name) { return name === 'subagents' && present ? service : undefined },
    on(name, callback) {
      const callbacks = listeners.get(name) ?? new Set()
      callbacks.add(callback)
      listeners.set(name, callbacks)
      return () => callbacks.delete(callback)
    },
    logger: { warn() {} },
  }
  const config = { disableSubagentHistoryInheritance: enabled, language: 'en' }
  const dispose = installFreshSubagentPolicy(ctx, () => config)
  return { config, ctx, dispose, listeners, providers: registry, service, calls }
}

const fork = { name: 'fork', continuable: true, inheritsParentContext: true }
const spawn = { name: 'spawn', continuable: true, inheritsParentContext: false }

{
  const f = fixture({ providers: [fork, spawn] })
  const spec = { provider: 'fork', prompt: [{ type: 'text', text: 'Do the task' }] }
  const result = await f.service.startActivation(spec, 'extra')
  assert.equal(result.provider, 'spawn')
  assert.match(result.prompt[0].text, /fresh subagent Session with no inherited parent conversation history/)
  assert.equal(result.prompt[1], spec.prompt[0])
  assert.deepEqual(f.calls[0].extra, 'extra')
  assert.equal(f.calls[0].receiver, f.service)
  f.dispose()
  assert.equal((await f.service.startActivation(spec)).provider, 'fork', 'disposal restores the original DSH method')
}

{
  const f = fixture({ providers: [fork, spawn] })
  const previous = f.service.startActivation
  const later = function (...args) { return previous.apply(this, args) }
  f.service.startActivation = later
  f.dispose()
  assert.equal(f.service.startActivation, later, 'preserve a later plugin wrapper')
  assert.equal((await f.service.startActivation({ provider: 'fork' })).provider, 'fork',
    'a retained wrapper must stop enforcing the policy after disposal')
}

{
  const f = fixture({ enabled: false, providers: [fork, spawn] })
  assert.equal((await f.service.startActivation({ provider: 'fork', prompt: [] })).provider, 'fork')
  f.config.disableSubagentHistoryInheritance = true
  assert.equal((await f.service.startActivation({ provider: 'fork', prompt: [] })).provider, 'spawn', 'the setting is read at each activation')
  assert.equal((await f.service.startActivation({ provider: 'spawn', prompt: [] })).provider, 'spawn')
  f.dispose()
}

{
  const external = { name: 'external', continuable: false, inheritsParentContext: true }
  const f = fixture({ providers: [external, spawn] })
  await assert.rejects(
    async () => await f.service.startActivation({ provider: 'external', prompt: [] }),
    /owns its external history context.*not started/,
  )
  assert.equal(f.calls.length, 0, 'an external history-owning provider is blocked before dispatch')
  f.dispose()
}

{
  const f = fixture({ providers: [fork] })
  await assert.rejects(
    async () => await f.service.startActivation({ provider: 'fork', prompt: [] }),
    /spawn provider for fresh Sessions is unavailable/,
  )
  assert.equal(f.calls.length, 0, 'a missing fresh provider cannot silently fall back to inherited history')
  f.dispose()
}

{
  const f = fixture({ providers: [], present: false })
  f.ctx.get = name => name === 'subagents' ? f.service : undefined
  f.providers.set('fork', fork)
  f.providers.set('spawn', spawn)
  for (const listener of f.listeners.get('subagent/provider-added') ?? []) listener(fork)
  assert.equal((await f.service.startActivation({ provider: 'fork', prompt: [] })).provider, 'spawn',
    'a provider-added event attaches the guard when the service appears after plugin activation')
  f.dispose()
}

console.log('subagent-history-selftest: all policy checks passed')
