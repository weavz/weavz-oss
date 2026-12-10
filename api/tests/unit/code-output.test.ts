import { describe, expect, it } from 'vitest'
import { captureLastExpressionReturn } from '../../src/lib/mcp/code-output'

async function runSnippet(code: string): Promise<unknown> {
  const executable = captureLastExpressionReturn(code)
  const fn = new Function(`
    return (async () => {
${executable}
    })()
  `)
  return fn()
}

describe('captureLastExpressionReturn', () => {
  it('supports a top-level return with an object literal on the next line', async () => {
    await expect(runSnippet(`
const value = await Promise.resolve(42)
return
{
  ok: true,
  value,
  nested: {
    label: 'done',
  },
}
    `)).resolves.toEqual({
      ok: true,
      value: 42,
      nested: { label: 'done' },
    })
  })

  it('keeps normal multi-line return objects working', async () => {
    await expect(runSnippet(`
const value = await Promise.resolve(42)
return {
  ok: true,
  value,
}
    `)).resolves.toEqual({ ok: true, value: 42 })
  })

  it('supports a top-level return with inline parentheses', async () => {
    await expect(runSnippet(`
const value = await Promise.resolve(42)
return ({ ok: true, value })
    `)).resolves.toEqual({ ok: true, value: 42 })
  })

  it('captures a final parenthesized object expression', async () => {
    await expect(runSnippet(`
const value = await Promise.resolve(42)
({
  ok: true,
  value,
})
    `)).resolves.toEqual({ ok: true, value: 42 })
  })

  it('captures a bare async IIFE task followed by helper declarations', async () => {
    await expect(runSnippet(`
(async () => {
  const value = await Promise.resolve(42)
  return buildReceipt(value)
})();

function buildReceipt(value) {
  return { ok: true, value }
}
    `)).resolves.toEqual({ ok: true, value: 42 })
  })

  it('captures a bare async IIFE task surrounded by top-level helpers', async () => {
    await expect(runSnippet(`
function label() {
  return 'done'
}

(async () => {
  const value = await Promise.resolve(42)
  return { label: label(), value: await suffix() }
})();

async function suffix() {
  return 7
}
    `)).resolves.toEqual({ label: 'done', value: 7 })
  })

  it('does not capture a bare async IIFE when other top-level work follows', async () => {
    await expect(runSnippet(`
(async () => {
  await Promise.resolve()
  return { ok: false }
})();

const otherTopLevelWork = true
otherTopLevelWork
    `)).resolves.toBe(true)
  })

  it('does not treat a parenthesized async identifier as an async IIFE task', () => {
    const executable = captureLastExpressionReturn(`
(async)();

function helper() {
  return true
}
    `)

    expect(executable).not.toContain('__weavzCapturedAsyncIife')
  })
})
