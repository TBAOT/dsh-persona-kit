import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { auditPersona } from '../lib/audit.js'
import { compatFile, resetCompat } from '../lib/compat.js'

async function withTempHome(fn) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-persona-kit-audit-compat-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await mkdir(path.join(home, 'personas', '角色'), { recursive: true })
    await mkdir(path.join(home, 'storages'), { recursive: true })
    await fn(home)
  } finally {
    resetCompat()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}

test('a recorded runtime error from the last start is reported by audit', async () => {
  await withTempHome(async () => {
    resetCompat()
    await writeFile(
      compatFile(process.env),
      JSON.stringify({
        at: new Date().toISOString(),
        ok: true,
        package: '0.0.0',
        lastError: 'tool "memory_lookup" must declare output { schema, render, presentationMeta? }',
      }),
      'utf8',
    )
    const { findings } = auditPersona('角色')
    const hit = findings.find((item) => item.kind === 'runtime-last-error')
    assert.ok(hit, `应当报出 runtime-last-error，实际 ${JSON.stringify(findings.map((f) => f.kind))}`)
    assert.equal(hit.level, 'error')
    assert.match(hit.detail, /memory_lookup/)
  })
})

test('no recorded error means no finding', async () => {
  await withTempHome(async () => {
    resetCompat()
    await writeFile(compatFile(process.env), JSON.stringify({ at: new Date().toISOString(), ok: true, package: '0.0.0' }), 'utf8')
    const { findings } = auditPersona('角色')
    assert.equal(findings.some((item) => item.kind === 'runtime-last-error'), false)
  })
})
