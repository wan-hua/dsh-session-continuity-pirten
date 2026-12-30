const secret = '[REDACTED]'
const field = /(?:api[ _-]?key|(?:access|refresh|auth|id|session|bearer|private)[ _-]?token|token|password|passwd|pwd|(?:client[ _-]?)?secret|(?:secret[ _-]?(?:access[ _-]?)?|private[ _-]?)key|authorization|密码|密钥|口令|令牌)/
const key = new RegExp(`(?:^|[_-])${field.source}$`, 'i')

export function isSecretKey(name) {
  return key.test(name)
}

// Keep delimiters and escaped quotes intact in logs, JSON snippets and shell flags.
const assignment = new RegExp(
  String.raw`((?<![a-z0-9])${field.source}["']?\s*[:：=]\s*|--${field.source}[ \t]+)` +
  String.raw`("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:Bearer|Basic)[ \t]+[^\s,"';&}\]]+|[^\s"',;{}\[\]&]+)`, 'gi')

export function redactText(text, replace = (_value, kind) => ({ email: '[EMAIL]', 'id-card': '[ID_CARD]', phone: '[PHONE]' }[kind] ?? secret)) {
  return text
    .replace(/-----BEGIN ((?:[A-Z0-9]+ )?PRIVATE KEY)-----[\s\S]*?(?:-----END \1-----|$)/g, value => replace(value))
    .replace(assignment, (_, prefix, value) => {
      const quote = value[0] === '"' || value[0] === "'" ? value[0] : ''
      const raw = quote ? value.slice(1, -1) : value
      return prefix + quote + replace(raw) + quote
    })
    .replace(/\b(Bearer[ \t]+)([\w.+/~=-]+)/gi, (_, prefix, value) => prefix + replace(value))
    .replace(/(\b[a-z][a-z\d+.-]*:\/\/[^\s/:@]+:)([^\s/@]+)(@)/gi, (_, prefix, value, suffix) => prefix + replace(value) + suffix)
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AIza)[\w-]{12,}/g, value => replace(value))
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, value => replace(value))
    .replace(/(?<![\w.%+-])[\w.%+-]{1,64}@(?:[\w-]{1,63}\.)+[a-z]{2,63}\b/gi, value => replace(value, 'email'))
    .replace(/(?<!\d)[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g, value => replace(value, 'id-card'))
    .replace(/(?<!\d)(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)/g, value => replace(value, 'phone'))
}
