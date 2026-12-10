import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'

function saveCallback(context: Record<string, unknown>) {
  const source = readFileSync(new URL('../../../dashboard/src/components/product-project-pages.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('product-project-pages.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let target: ts.FunctionDeclaration | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'AuthConfigurationDetail') {
      target = node.body?.statements.find((part): part is ts.FunctionDeclaration => ts.isFunctionDeclaration(part) && part.name?.text === 'save')
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!target) throw new Error('Missing configuration save callback')
  const compiled = ts.transpileModule(`(${target.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.trim().replace(/;$/, '')
  const deps = { ApiError: class extends Error {}, ...context }
  return new Function(...Object.keys(deps), `return ${compiled}`)(...Object.values(deps)) as () => Promise<void>
}

describe('builder configuration save', () => {
  it('refreshes and marks the current configuration saved', async () => {
    const refresh = vi.fn(), setSaved = vi.fn(), update = vi.fn().mockResolvedValue({})
    const save = saveCallback({ config: { id: 'config-1' }, apps: { workspaceId: 'workspace-1', refresh }, canManage: true, saving: false, alias: 'example', name: '', saveGeneration: { current: 0 }, setSaving: vi.fn(), setError: vi.fn(), setSaved, api: { workspaceIntegrations: { update } }, toast: { success: vi.fn(), error: vi.fn() } })
    await save()
    expect(update).toHaveBeenCalledExactlyOnceWith('workspace-1', 'config-1', { alias: 'example', displayName: null })
    expect(refresh).toHaveBeenCalledOnce()
    expect(setSaved).toHaveBeenLastCalledWith(true)
  })
  it.each(['success', 'failure'] as const)('does not update another editor after a late %s', async outcome => {
    let resolve!: (value: unknown) => void, reject!: (reason: unknown) => void
    const pending = new Promise((res, rej) => { resolve = res; reject = rej })
    const saveGeneration = { current: 0 }, refresh = vi.fn(), setSaving = vi.fn(), setError = vi.fn(), setSaved = vi.fn()
    const toast = { success: vi.fn(), error: vi.fn() }
    const save = saveCallback({ config: { id: 'config-1' }, apps: { workspaceId: 'workspace-1', refresh }, canManage: true, saving: false, alias: 'example', name: '', saveGeneration, setSaving, setError, setSaved, api: { workspaceIntegrations: { update: vi.fn().mockReturnValue(pending) } }, toast })
    const result = save()
    saveGeneration.current += 1
    if (outcome === 'success') resolve({})
    else reject(new Error('synthetic-private-detail'))
    await result
    expect(refresh).not.toHaveBeenCalled()
    expect(setSaving).toHaveBeenCalledExactlyOnceWith(true)
    expect(setError).toHaveBeenCalledExactlyOnceWith('')
    expect(setSaved).toHaveBeenCalledExactlyOnceWith(false)
    expect(outcome === 'success' ? toast.success : toast.error).toHaveBeenCalledOnce()
    expect(JSON.stringify(toast.error.mock.calls)).not.toContain('synthetic-private-detail')
  })
})
