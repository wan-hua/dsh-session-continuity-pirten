#!/usr/bin/env node
/**
 * 生成自托管市场索引。默认使用 package.json 的包名、版本、仓库与兼容范围。
 *   node market/build-index.mjs                         # npm 实际发布时间
 *   node market/build-index.mjs --timestamp <unix 秒> --out <file>  # 离线生成
 *   node market/build-index.mjs --source git [--url <https url>] [--commit <sha>]
 *   node market/build-index.mjs --check [--validator <模块名或路径>]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = dirname(here)
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`)
    const key = arg.slice(2)
    if (key === 'check') { out.check = true; continue }
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`--${key} needs a value`)
    out[key] = value
    i += 1
  }
  return out
}

/** 本地时间戳（秒），给没有 registry 可查的 git 来源兜底。 */
function nowSeconds() {
  return Math.floor(Date.now() / 1000)
}

/** `git@github.com:o/r.git`、`https://github.com/o/r/` 一律归一到 https 且无 `.git` 后缀。 */
function normalizeGitUrl(raw) {
  let url = String(raw).trim()
  const scp = /^git@([^:]+):(.+)$/.exec(url)
  if (scp) url = `https://${scp[1]}/${scp[2]}`
  url = url.replace(/^ssh:\/\/git@/, 'https://').replace(/\.git$/, '').replace(/\/+$/, '')
  if (!/^https:\/\//.test(url)) throw new Error(`--url 必须是 https 地址（或 git@host:path 形式）：${raw}`)
  return url
}

function gitHeadCommit() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    throw new Error('当前目录不是 git 仓库（或没有提交）：git 模式必须给出 --commit。先 git init/push，或改用 --source npm')
  }
}

/** 查 npm registry 上这个版本的真实发布时间（Unix 秒）。查不到返回 null。 */
async function npmPublishTime(name, version, registry = 'https://registry.npmjs.org') {
  const url = `${registry.replace(/\/+$/, '')}/${name.replace('/', '%2f')}`
  const response = await fetch(url, { headers: { accept: 'application/json' } }).catch(() => null)
  if (!response || !response.ok) return null
  const body = await response.json().catch(() => null)
  const stamp = body?.time?.[version]
  if (!stamp) return null
  const seconds = Math.floor(Date.parse(stamp) / 1000)
  return Number.isFinite(seconds) ? seconds : null
}

function localizedText(en, zh) {
  return zh ? { en, zh } : { en }
}

const opts = parseArgs(process.argv.slice(2))

for (const [key, value] of Object.entries(opts)) {
  if (typeof value === 'string' && value.includes('[object ')) {
    throw new Error(`--${key} 必须是文本，不能传入对象。`)
  }
}

const sourceType = opts.source ?? 'npm'
if (sourceType !== 'npm' && sourceType !== 'git') throw new Error(`--source 只能是 npm 或 git：${sourceType}`)

const name = opts.name ?? pkg.name
const version = opts.version ?? pkg.version
const category = opts.category ?? 'session'
const repositoryUrl = normalizeGitUrl(opts.url ?? pkg.repository.url.replace(/^git\+/, ''))
const outFile = resolve(root, opts.out ?? 'market/index.json')
const warnings = []

if (opts.name && opts.name !== pkg.name) {
  warnings.push(`索引里的包名是 ${opts.name}，但 package.json 里是 ${pkg.name}。发布前必须把 package.json.name 与 cordis.patch.yml 里的 name 一起改成 ${opts.name}，否则市场装上去会和包名对不上。`)
}
if (sourceType === 'npm') {
  if (pkg.private === true) warnings.push('package.json 还是 "private": true，npm 会拒绝发布。发之前删掉这一行。')
  if (name.startsWith('@local/') || name.startsWith('@local-')) warnings.push(`包名 ${name} 是本地占位名，npm 不接受，先改成可发布的正式名（例如 dsh-handoff）。`)
}

let publishTimestamp = opts.timestamp ? Number(opts.timestamp) : undefined
let source
if (sourceType === 'npm') {
  source = opts.registry ? { type: 'npm', registry: opts.registry } : { type: 'npm' }
  if (publishTimestamp === undefined) {
    const looked = await npmPublishTime(name, version, opts.registry ?? 'https://registry.npmjs.org')
    if (looked === null) {
      warnings.push(`npm 上查不到 ${name}@${version}：索引可以生成，但用户点安装会失败。真正发布之后重新跑一次本脚本，用它查到的发布时间。`)
      publishTimestamp = nowSeconds()
    } else {
      publishTimestamp = looked
    }
  }
} else {
  const url = repositoryUrl
  if (!/^https:\/\/[^/]+\/[^/]+/.test(url)) throw new Error('git 模式必须给 --url https://github.com/<owner>/<repo>')
  const commit = opts.commit ?? gitHeadCommit()
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`--commit 必须是 40 位小写 hex：${commit}`)
  source = { type: 'git', url, commit }
  if (publishTimestamp === undefined) publishTimestamp = nowSeconds()
}

/**
 * 图标默认内联成 data URL：format 1 里相对路径按「索引 URL 的 origin」解析，
 * 索引还没托管到 https 时相对路径过不了校验，data URL 则到哪儿都能显示。
 * 想换成 GitHub 托管的 PNG，用 --icon https://.../icon.png 覆盖。
 */
function resolveIcon() {
  if (opts.icon) return opts.icon
  const file = join(root, 'icon.svg')
  if (!existsSync(file)) return undefined
  const bytes = readFileSync(file)
  if (bytes.byteLength > 32 * 1024) throw new Error('icon.svg 超过 32KiB，format 1 的 data URL 有上限；改用 --icon https://.../icon.png')
  return `data:image/svg+xml;base64,${bytes.toString('base64')}`
}
const icon = resolveIcon()

const plugin = {
  name,
  title: localizedText(opts['title-en'] ?? 'Session Continuity', opts['title-zh'] ?? '会话连续性'),
  description: localizedText(
    opts['description-en'] ?? 'Maintain work across DeepSeek Harness sessions with recoverable handoff, verified background worker delivery, searchable source transcripts, optional document filling, and content redaction.',
    opts['description-zh'] ?? '通过可恢复的会话交接、经核验的后台子代理回传、可检索转录、可选文档填充与内容脱敏，在 DeepSeek Harness 会话间延续工作。',
  ),
  ...(icon ? { icon } : {}),
  homepage: opts.homepage ?? repositoryUrl,
  repository: { url: repositoryUrl },
  metadata: {
    category,
    keywords: ['dsh-plugin', 'handoff', 'session', 'context-pressure', 'continuity'],
    labels: [],
    sortKeys: {},
  },
  versions: [
    {
      version,
      publishTimestamp,
      source,
      engines: { dsh: opts['dsh-range'] ?? pkg.engines.dsh },
    },
  ],
}

const index = {
  format: 1,
  title: localizedText(opts['index-title'] ?? 'Santuo plugins', opts['index-title-zh'] ?? 'Santuo 插件'),
  metadata: {
    categories: {
      session: { title: localizedText('Sessions & Messages', '会话与消息') },
      ui: { title: localizedText('Interface', '界面') },
      tools: { title: localizedText('Tools & Integrations', '工具与集成') },
    },
    labels: {},
    sortKeys: {},
  },
  plugins: [plugin],
}

mkdirSync(dirname(outFile), { recursive: true })
writeFileSync(outFile, `${JSON.stringify(index, null, 2)}\n`, 'utf8')

const installed = sourceType === 'npm'
  ? `${name}@${version}`
  : `git+${source.url}.git#${source.commit}`
console.log(`wrote ${outFile}`)
console.log(`entry: ${name} ${version} (${sourceType}) → marketInstallTarget: ${installed}`)
console.log(`publishTimestamp: ${publishTimestamp} (${new Date(publishTimestamp * 1000).toISOString()})`)

if (opts.check) {
  const spec = opts.validator ?? process.env.DSH_MARKET_VALIDATOR ?? '@deepseek-ai/dsh-plugin-market-index'
  const looksLikePath = isAbsolute(spec) || spec.startsWith('.') || /^[A-Za-z]:[\\/]/.test(spec)
  const target = looksLikePath ? pathToFileURL(resolve(spec)).href : spec
  const module = await import(target).catch((error) => {
    console.error(`\n✗ 无法加载校验器 ${spec}：${error.message}`)
    console.error('  安装它：npm i -D @deepseek-ai/dsh-plugin-market-index')
    process.exit(1)
  })
  const parse = module.parseMarketIndex ?? module.default?.parseMarketIndex
  if (typeof parse !== 'function') throw new Error(`校验器 ${spec} 没有导出 parseMarketIndex`)
  const parsed = parse(index, `file://${outFile.replace(/\\/g, '/')}`)
  console.log(`✓ 校验通过：${parsed.plugins.length} 个插件`)
}

for (const warning of warnings) console.warn(`\n! ${warning}`)
