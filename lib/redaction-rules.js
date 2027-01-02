const secret = '[REDACTED]'
const field = /(?:api[ _-]?key|(?:access|refresh|auth|id|session|bearer|private)[ _-]?token|token|password|passphrase|passwd|pwd|credential(?:s)?|(?:(?:api|auth|client)[ _-]?)?secret|secret[ _-]?(?:access[ _-]?)?key|access[ _-]?key[ _-]?id|(?:access|private|signing|encryption|subscription|app)[ _-]?key|(?:activation|redeem|recharge|(?:gift[ _-]?)?card)[ _-]?(?:code|pin|password|secret|key)|authorization|cookie|密码|密钥|口令|令牌|卡密|充值卡密|激活码|兑换码|礼品卡密码)/
const key = new RegExp(`(?:^|[_-])${field.source}$`, 'i')

export function isSecretKey(name) {
  return key.test(name) || key.test(name.replace(/([a-z0-9])([A-Z])/g, '$1_$2'))
}

const credentialPlaceholder = /^(?:api[_ -]?key|(?:access|refresh|auth|id|session|bearer|private)[_ -]?token|key|token|secret|password|passphrase|passwd|pwd|credential|authorization|cookie|(?:(?:api|auth|client)[_ -]?)?secret|secret[_ -]?(?:access[_ -]?)?key|access[_ -]?key[_ -]?id|(?:access|private|signing|encryption|subscription|app)[_ -]?key|(?:activation|redeem|recharge|(?:gift[_ -]?)?card)[_ -]?(?:code|pin|password|secret|key))$/i

export function isCredentialPlaceholder(value) {
  if (typeof value !== 'string') return false
  let candidate = value.trim()
  const wrapped = candidate.match(/^\{\{([\s\S]*)\}\}$|^\$\{([\s\S]*)\}$|^<([\s\S]*)>$|^\[([\s\S]*)\]$/)
  if (wrapped) candidate = wrapped.slice(1).find(part => part !== undefined).trim()
  const prefixed = candidate.match(/^(?:your|replace[_ -]?with|change[_ -]?to)[_ -]+(.+)$/i)
  if (prefixed) candidate = prefixed[1]
  if (!wrapped && !prefixed) return false
  candidate = candidate.replace(/[_ -]here$/i, '')
  return credentialPlaceholder.test(candidate)
}

// Keep delimiters and escaped quotes intact in logs, JSON snippets and shell flags.
const name = `([a-z0-9]*?${field.source})`
const assignment = new RegExp(String.raw`(?<![a-z0-9])${name}["']?\s*[:：=]\s*|--${name}[ \t]+`, 'gi')
const assignedValue = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:Bearer|Basic)[ \t]+[^\s,"';&}\]]+|[^\s"',;{}\[\]&]+/iy
const placeholderValue = /\{\{[^{}\r\n]{1,100}\}\}|\$\{[^{}\r\n]{1,100}\}|<[^<>\r\n]{1,100}>|\[[^\[\]\r\n]{1,100}\]/y
const cookieHeader = /(^|[\r\n])([ \t]*(?:set-cookie|cookie)[ \t]*:[ \t]*)([^\r\n]*)/gi

function redactAssignments(text, replace) {
  let result = '', offset = 0
  for (const match of text.matchAll(assignment)) {
    if (match.index < offset || !isSecretKey(match[1] ?? match[2])) continue
    const lineStart = text.lastIndexOf('\n', match.index - 1) + 1
    const headerPrefix = text.slice(lineStart, match.index + match[0].length)
    if (/^[ \t]*(?:set-)?cookie[ \t]*:[ \t]*$/i.test(headerPrefix)) continue
    const start = match.index + match[0].length
    placeholderValue.lastIndex = start
    const explicitPlaceholder = placeholderValue.exec(text)?.[0]
    assignedValue.lastIndex = start
    const value = explicitPlaceholder && isCredentialPlaceholder(explicitPlaceholder)
      ? explicitPlaceholder
      : assignedValue.exec(text)?.[0]
    if (!value) continue
    const quote = value[0] === '"' || value[0] === "'" ? value[0] : ''
    const raw = quote ? value.slice(1, -1) : value
    result += text.slice(offset, start) + quote + (isCredentialPlaceholder(raw) ? '[REDACTED]' : replace(raw)) + quote
    offset = start + value.length
  }
  return result + text.slice(offset)
}

export function redactText(text, replace = (_value, kind) => ({ email: '[EMAIL]', 'id-card': '[ID_CARD]', phone: '[PHONE]' }[kind] ?? secret)) {
  const masked = text.replace(/-----BEGIN ((?:[A-Z0-9]+ )?PRIVATE KEY)-----[\s\S]*?(?:-----END \1-----|$)/g, value => replace(value))
  const cookiesRedacted = masked.replace(cookieHeader, (_, line, prefix, value) =>
    line + prefix + (isCredentialPlaceholder(value) ? '[REDACTED]' : (value ? replace(value) : value)))
  return redactAssignments(cookiesRedacted, replace)
    .replace(/\b(Bearer[ \t]+)([\w.+/~=-]+)/gi, (_, prefix, value) => prefix + replace(value))
    .replace(/(\b[a-z][a-z\d+.-]*:\/\/[^\s/:@]+:)([^\s/@]+)(@)/gi, (_, prefix, value, suffix) => prefix + replace(value) + suffix)
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AIza)[\w-]{12,}/g, value => replace(value))
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, value => replace(value))
    .replace(/(?<![\w.%+-])[\w.%+-]{1,64}@(?:[\w-]{1,63}\.)+[a-z]{2,63}\b/gi, value => replace(value, 'email'))
    .replace(/(?<!\d)[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g, value => replace(value, 'id-card'))
    .replace(/(?<!\d)(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?!\d)/g, value => replace(value, 'phone'))
}
