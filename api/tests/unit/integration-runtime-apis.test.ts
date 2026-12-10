import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const scriptPath = resolve(process.cwd(), '../scripts/check-integration-runtime-apis.mjs')

describe('integration runtime API guardrail', () => {
  it('passes on the current exposed integration surface', () => {
    const output = execFileSync('node', [scriptPath], {
      cwd: resolve(process.cwd(), '..'),
      encoding: 'utf-8',
    })

    expect(output).toContain('Integration runtime API check passed')
  })

  it('fails when a source file uses unsupported pause or waitpoint APIs', () => {
    const dir = mkdtempSync(resolve(tmpdir(), 'weavz-runtime-api-fixture-'))
    mkdirSync(resolve(dir, 'bad-integration'), { recursive: true })
    writeFileSync(resolve(dir, 'bad-integration/index.ts'), [
      'export async function run(ctx: any) {',
      '  ctx.run.pause({ pauseMetadata: {} })',
      '  ctx.generateResumeUrl({ queryParams: {} })',
      '  return ctx.createWaitpoint({})',
      '}',
      '',
    ].join('\n'))

    let stderr = ''
    try {
      execFileSync('node', [scriptPath, '--scan-dir', dir, '--no-registry'], {
        cwd: resolve(process.cwd(), '..'),
        encoding: 'utf-8',
        stdio: 'pipe',
      })
      throw new Error('Expected guardrail script to fail')
    } catch (error) {
      stderr = String((error as { stderr?: string }).stderr || '')
    }

    expect(stderr).toContain('Unsupported ActivePieces runtime APIs')
    expect(stderr).toContain('run.pause')
    expect(stderr).toContain('generateResumeUrl')
    expect(stderr).toContain('createWaitpoint')
  })
})
