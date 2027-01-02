import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const tmp = join(root, '.tmp')
mkdirSync(tmp, { recursive: true })
const env = { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp }
let node = process.execPath

function run(...args) {
  const result = spawnSync(node, args, { cwd: root, env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

function files(dir, suffix) {
  return readdirSync(join(root, dir)).filter(name => name.endsWith(suffix)).sort().map(name => join(dir, name))
}

const mode = process.argv[2]
if (mode === 'check') {
  for (const dir of ['.', 'lib', 'market', 'scripts', 'tests', 'tests/host']) {
    for (const file of files(dir, dir === '.' || dir === 'lib' ? '.js' : '.mjs')) run('--check', file)
  }
} else if (mode === 'test' || mode === 'host') {
  const host = mode === 'host'
  if (host) {
    if (!env.DSH_INSTALL_DIR) throw new Error('Set DSH_INSTALL_DIR to run the Host tests')
    if (env.DSH_INSTALL_DIR.includes('app.asar')) {
      if (!env.DSH_NODE_EXECUTABLE) throw new Error('Set DSH_NODE_EXECUTABLE to the Desktop executable')
      node = env.DSH_NODE_EXECUTABLE
      env.ELECTRON_RUN_AS_NODE = '1'
    }
  }
  const tests = files(host ? 'tests/host' : 'tests', 'selftest.mjs')
  if (!tests.length) throw new Error('No selftests found')
  for (const test of tests) run(test)
  if (host) run('tests/timeline-selftest.mjs', '--host')
} else {
  throw new Error('Usage: node scripts/verify.mjs check|test|host')
}
