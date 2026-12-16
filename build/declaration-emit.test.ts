import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const compiler = createRequire(import.meta.url).resolve('typescript/bin/tsc')
const packageRoot = fileURLToPath(new URL('..', import.meta.url))

const compileFixture = (name: string) => {
  // The fixture must live outside this package: inside it, tsc can always reach
  // `dist/*` with a relative path, so it never sees the package as a consumer does.
  const project = mkdtempSync(join(tmpdir(), `hono-${name}-`))
  try {
    cpSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), project, {
      recursive: true,
    })
    mkdirSync(join(project, 'node_modules'))
    symlinkSync(packageRoot, join(project, 'node_modules', 'hono'), 'dir')
    writeFileSync(join(project, 'package.json'), '{ "type": "module" }\n')

    return spawnSync(
      process.execPath,
      [compiler, '--project', project, '--outDir', join(project, 'out')],
      { encoding: 'utf8' }
    )
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
}

describe('published declarations', () => {
  it('let consumers emit declarations for types inferred from hono', { timeout: 30_000 }, () => {
    const result = compileFixture('declaration-emit')
    // Without `export {}` in the bundled `.d.ts`, tsc fails with TS2883 here:
    // internal aliases such as the return type of `c.json()` look exported from
    // `hono/dist/...`, which is not reachable through the package exports.
    expect(result.stdout + result.stderr).toBe('')
    expect(result.status).toBe(0)
  })

  it('apply the module augmentation of middleware under NodeNext', { timeout: 30_000 }, () => {
    const result = compileFixture('module-augmentation')
    // Under NodeNext, `declare module '../../context'` does not resolve in an ESM package,
    // so `c.get('requestId')` and the others fail with TS2769.
    expect(result.stdout + result.stderr).toBe('')
    expect(result.status).toBe(0)
  })

  it('apply the module augmentation of hono/jwk without hono/jwt', { timeout: 30_000 }, () => {
    const result = compileFixture('jwk-augmentation')
    expect(result.stdout + result.stderr).toBe('')
    expect(result.status).toBe(0)
  })

  it(
    'apply the module augmentation of middleware with hono/tiny and hono/quick',
    { timeout: 30_000 },
    () => {
      const result = compileFixture('preset-augmentation')
      expect(result.stdout + result.stderr).toBe('')
      expect(result.status).toBe(0)
    }
  )
})
