const secret = '[REDACTED]'
const field = /(?:api[ _-]?key|(?:access|refresh|auth|id|session|bearer|private)[ _-]?token|token|password|passwd|pwd|(?:client[ _-]?)?secret|(?:secret[ _-]?(?:access[ _-]?)?|private[ _-]?)key|authorization|密码|密钥|口令|令牌)/
const key = new RegExp(`(?:^|[_-])${field.source}$`, 'i')

export function isSecretKey(name) {
  return key.test(name) || key.test(name.replace(/([a-z0-9])([A-Z])/g, '$1_$2'))
}

// Keep delimiters and escaped quotes intact in logs, JSON snippets and shell flags.
const name = `([a-z0-9]*?${field.source})`
const assignment = new RegExp(String.raw`(?<![a-z0-9])${name}["']?\s*[:：=]\s*|--${name}[ \t]+`, 'gi')
const assignedValue = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:Bearer|Basic)[ \t]+[^\s,"';&}\]]+|[^\s"',;{}\[\]&]+/iy

function redactAssignments(text, replace) {
  let result = '', offset = 0
  for (const match of text.matchAll(assignment)) {
    if (match.index < offset || !isSecretKey(match[1] ?? match[2])) continue
    const start = match.index + match[0].length
    assignedValue.lastIndex = start
    const value = assignedValue.exec(text)?.[0]
    if (!value) continue
    const quote = value[0] === '"' || value[0] === "'" ? value[0] : ''
    const raw = quote ? value.slice(1, -1) : value
    result += text.slice(offset, start) + quote + replace(raw) + quote
    offset = start + value.length
  }
  return result + text.slice(offset)
}

export function redactText(text, replace = (_value, kind) => ({ email: '[EMAIL]', 'id-card': '[ID_CARD]', phone: '[PHONE]' }[kind] ?? secret)) {
  const masked = text.replace(/-----BEGIN ((?:[A-Z0-9]+ )?PRIVATE KEY)-----[\s\S]*?(?:-----END \1-----|$)/g, value => replace(value))
  return redactAssignments(masked, replace)
    .replace(/\b(Bearer[ \t]+)([\w.+/~=-]+)/gi, (_, prefix, value) => prefix + replace(value))
    .replace(/(\b[a-z][a-z\d+.-]*:\/\/[^\s/:@]+:)([^\s/@]+)(@)/gi, (_, prefix, value, suffix) => prefix + replace(value) + suffix)
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AIza)[\w-]{12,}/g, value => replace(value))
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, value => replace(value))
    .replace(/(?<![\w.%+-])[\w.%+-]{1,64}@(?:[\w-]{1,63}\.)+[a-z]{2,63}\b/gi, value => replace(value, 'email'))
    .replace(/(?<!\d)[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g, value => replace(value, 'id-card'))
    .replace(/(?<!\d)(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)/g, value => replace(value, 'phone'))
}
