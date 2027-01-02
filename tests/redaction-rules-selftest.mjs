import assert from 'node:assert/strict'
import { isSecretKey, redactText } from '../lib/redaction-rules.js'

for (const key of ['apiKey', 'OPENAI_API_KEY', 'AUTH_TOKEN', 'refreshToken', 'AWS_SECRET_ACCESS_KEY',
  'password', 'clientSecret', 'private-key', 'Authorization', '密码', '密钥', 'databasePassword', 'smtpPassword']) assert.ok(isSecretKey(key), key)
for (const key of ['max_tokens', 'tokenCount', 'passwordHint', 'key', 'monkey', 'publicKey']) assert.ok(!isSecretKey(key), key)
assert.equal(isSecretKey('nonsecret'), false)

for (const [raw, expected] of [
  ['nonsecret="smtpPassword=fixture-value"', 'nonsecret="smtpPassword=[REDACTED]"'],
  ['{"databasePassword":"fixture-value","unfinished":', '{"databasePassword":"[REDACTED]","unfinished":'],
  ['smtpPassword=fixture-value nonsecret=visible', 'smtpPassword=[REDACTED] nonsecret=visible'],
  ['OPENAI_API_KEY=only-for-tests', 'OPENAI_API_KEY=[REDACTED]'],
  ['密码：假密码，密钥=临时值', '密码：[REDACTED]'],
  ['tool --api-key "test key" --password=xyz', 'tool --api-key "[REDACTED]" --password=[REDACTED]'],
  ['{"password":"test,\\"only","accessToken":"abc"}', '{"password":"[REDACTED]","accessToken":"[REDACTED]"}'],
  ['Authorization: Bearer fake.jwt.token', 'Authorization: [REDACTED]'],
  ['bearer fakestring==', 'bearer [REDACTED]'],
  ['https://user:dummy@demo.invalid/?token=abc&ok=1', 'https://user:[REDACTED]@demo.invalid/?token=[REDACTED]&ok=1'],
  ['sk-proj-fake_1234567890 ghp_fake0123456789 github_pat_dummy0123456789', '[REDACTED] [REDACTED] [REDACTED]'],
  ['eyJfake.eyJexample.signature', '[REDACTED]'],
  ['a -----BEGIN RSA PRIVATE KEY-----\nfake\nkey\n-----END RSA PRIVATE KEY----- b', 'a [REDACTED] b'],
  ['-----BEGIN PRIVATE KEY-----\ntruncated', '[REDACTED]'],
  ['示例:abc+sample@test.example，+86 138-0000-0000 / 13900000000', '示例:[EMAIL]，[PHONE] / [PHONE]'],
  ['示例 11010119990101001X 和 110101200012310010', '示例 [ID_CARD] 和 [ID_CARD]'],
  ['token count: 42; sk-test; 113800000000; version 2.0; @scope/name', 'token count: 42; sk-test; 113800000000; version 2.0; @scope/name'],
  ['malformed password="keep, but mask"', 'malformed password="[REDACTED]"'],
]) {
  assert.equal(redactText(raw), expected)
  assert.equal(redactText(expected), expected)
}
const long = 'A'.repeat(200_000) + 'a.'.repeat(100_000)
assert.equal(redactText(long), long)
console.log('redaction rules selftest: ok')
