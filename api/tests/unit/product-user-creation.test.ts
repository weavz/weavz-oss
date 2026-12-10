import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'

function createCallback(context: Record<string, unknown>) {
  const source = readFileSync(new URL('../../../dashboard/src/components/product-project-pages.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('product-project-pages.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let target: ts.FunctionDeclaration | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'CustomerUsers') {
      target = node.body?.statements.find((part): part is ts.FunctionDeclaration => ts.isFunctionDeclaration(part) && part.name?.text === 'create')
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!target) throw new Error('Missing customer creation callback')
  const compiled = ts.transpileModule(`(${target.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.trim().replace(/;$/, '')
  const deps = { ApiError: class extends Error {}, email: '', setEmail: vi.fn(), ...context }
  return new Function(...Object.keys(deps), `return ${compiled}`)(...Object.values(deps)) as () => Promise<void>
}

describe('builder customer creation', () => {
  it('navigates to the created user when the original scope remains active', async () => {
    const navigate = vi.fn(), createUser = vi.fn().mockResolvedValue({ endUser: { id: 'user-1' } })
    const create = createCallback({ canManage: true, saving: false, workspaceId: 'workspace-1', externalId: 'test-user', name: '', createGeneration: { current: 0 }, navigate, setSaving: vi.fn(), setCreateError: vi.fn(), setAdding: vi.fn(), setExternalId: vi.fn(), setName: vi.fn(), setRefresh: vi.fn(), api: { endUsers: { create: createUser } }, toast: { success: vi.fn(), error: vi.fn() } })
    await create()
    expect(createUser).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace-1', externalId: 'test-user' })
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: '/users/$userId', params: { userId: 'user-1' } })
  })
  it('sends an optional trimmed email when provided', async () => {
    const createUser = vi.fn().mockResolvedValue({ endUser: { id: 'user-1' } }), setEmail = vi.fn()
    const create = createCallback({ canManage: true, saving: false, workspaceId: 'workspace-1', externalId: 'test-user', name: '', email: '  test@example.test  ', createGeneration: { current: 0 }, navigate: vi.fn(), setSaving: vi.fn(), setCreateError: vi.fn(), setAdding: vi.fn(), setExternalId: vi.fn(), setName: vi.fn(), setEmail, setRefresh: vi.fn(), api: { endUsers: { create: createUser } }, toast: { success: vi.fn(), error: vi.fn() } })
    await create()
    expect(createUser).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace-1', externalId: 'test-user', email: 'test@example.test' })
    expect(setEmail).toHaveBeenCalledExactlyOnceWith('')
  })
  it.each(['success', 'failure', 'malformed'] as const)('does not navigate into a new scope after a late %s response', async outcome => {
    let resolve!: (value: unknown) => void, reject!: (reason: unknown) => void
    const pending = new Promise((res, rej) => { resolve = res; reject = rej })
    const createGeneration = { current: 0 }, navigate = vi.fn(), setSaving = vi.fn(), setCreateError = vi.fn()
    const toast = { success: vi.fn(), error: vi.fn() }
    const create = createCallback({ canManage: true, saving: false, workspaceId: 'workspace-1', externalId: 'test-user', name: '', createGeneration, navigate, setSaving, setCreateError, setAdding: vi.fn(), setExternalId: vi.fn(), setName: vi.fn(), setRefresh: vi.fn(), api: { endUsers: { create: vi.fn().mockReturnValue(pending) } }, toast })
    const result = create()
    createGeneration.current += 1
    if (outcome === 'failure') reject(new Error('synthetic-private-detail'))
    else resolve(outcome === 'success' ? { endUser: { id: 'user-1' } } : {})
    await result
    expect(navigate).not.toHaveBeenCalled()
    expect(setSaving).toHaveBeenCalledTimes(1)
    expect(setCreateError).toHaveBeenCalledExactlyOnceWith('')
    expect(outcome === 'success' ? toast.success : toast.error).toHaveBeenCalledOnce()
    expect(JSON.stringify(toast.error.mock.calls)).not.toContain('synthetic-private-detail')
  })
})
