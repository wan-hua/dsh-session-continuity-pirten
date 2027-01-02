import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const tmp = fileURLToPath(new URL('../.tmp', import.meta.url))

export function createTestDir(prefix) {
  mkdirSync(tmp, { recursive: true })
  const cwd = mkdtempSync(join(tmp, prefix))
  function cleanupTemp() {
    rmSync(cwd, { recursive: true, force: true })
    process.off('exit', cleanupTemp)
  }
  // Also clean up if a setup assertion fails or a host timeout calls process.exit().
  process.once('exit', cleanupTemp)
  return { cwd, cleanupTemp }
}
