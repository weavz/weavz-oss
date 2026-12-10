import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'

function regenerateCallback(context: Record<string, unknown>) {
  const source = readFileSync(new URL('../../../dashboard/src/routes/_dashboard/mcp-servers_.$serverId.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('mcp-server.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let callback: ts.Expression | undefined
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'handleRegenerateToken') callback = node.initializer
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!callback) throw new Error('Missing token regeneration callback')
  const compiled = ts.transpileModule(`(${callback.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.trim().replace(/;$/, '')
  return new Function(...Object.keys(context), `return ${compiled}`)(...Object.values(context)) as () => Promise<void>
}

describe('bearer token copy recovery', () => {
  it.each([false, true])('keeps the returned token available and reports clipboard result %s', async copied => {
    const setRegeneratedToken = vi.fn(), setRegeneratingToken = vi.fn(), success = vi.fn(), error = vi.fn()
    const setConfirmRegeneration = vi.fn()
    const callback = regenerateCallback({ regeneratingToken: false, serverId: 'fixture-server', setRegeneratedToken, setRegeneratingToken, setConfirmRegeneration, api: { mcpServers: { regenerateToken: vi.fn().mockResolvedValue({ bearerToken: 'synthetic-token' }) } }, copyToClipboard: vi.fn().mockResolvedValue(copied), toast: { success, error }, ApiError: class extends Error {} })
    await callback()
    expect(setRegeneratedToken).toHaveBeenCalledWith({ serverId: 'fixture-server', token: 'synthetic-token' })
    expect(setConfirmRegeneration).toHaveBeenCalledWith(false)
    expect(success).toHaveBeenCalledTimes(copied ? 1 : 0)
    expect(error).toHaveBeenCalledTimes(copied ? 0 : 1)
    if (!copied) expect(error).toHaveBeenCalledWith(expect.stringContaining('could not be copied'))
    expect(setRegeneratingToken).toHaveBeenLastCalledWith(false)
  })
})
