import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import type { IntegrationSummary } from '../../../dashboard/src/lib/api'
import { integrationAuthRequirement, integrationAuthMethods } from '../../../dashboard/src/lib/integration-auth'

const app = (overrides: Partial<IntegrationSummary> = {}): IntegrationSummary => ({
  name: 'storage', displayName: 'Storage', description: '', logoUrl: '', auth: { type: 'NONE' },
  authOptions: [{ key: 'none', type: 'NONE', displayName: 'None' }], categories: [], actionCount: 1, triggerCount: 0,
  ...overrides,
})

function createCallback(context: Record<string, unknown>) {
  const source = readFileSync(new URL('../../../dashboard/src/components/product-project-pages.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('product-project-pages.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let target: ts.FunctionDeclaration | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'ProductAppSetup') {
      target = node.body?.statements.find((part): part is ts.FunctionDeclaration => ts.isFunctionDeclaration(part) && part.name?.text === 'create')
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!target) throw new Error('Missing app setup create callback')
  const compiled = ts.transpileModule(`(${target.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.trim().replace(/;$/, '')
  const deps = { integrationAuthMethods, ApiError: class extends Error {}, createScopeGeneration: { current: 0 }, toast: { success: vi.fn(), error: vi.fn() }, ...context }
  return new Function(...Object.keys(deps), `return ${compiled}`)(...Object.values(deps)) as () => Promise<void>
}

describe('builder app authentication', () => {
  it('distinguishes missing metadata from both supported no-auth representations', () => {
    expect(integrationAuthRequirement(undefined)).toBe('unknown')
    expect(integrationAuthRequirement(app())).toBe('none')
    expect(integrationAuthRequirement(app({ auth: null, authOptions: [] }))).toBe('none')
    expect(integrationAuthRequirement(app({ auth: { type: 'OAUTH2' }, authOptions: [] }))).toBe('required')
  })
  it('excludes NONE from selectable account methods', () => {
    expect(integrationAuthMethods(app())).toEqual([])
    expect(integrationAuthMethods(app({ authOptions: [{ key: 'none', type: 'NONE', displayName: 'None' }, { key: 'oauth', type: 'OAUTH2', displayName: 'OAuth' }] }))).toEqual([{ key: 'oauth', type: 'OAUTH2', displayName: 'OAuth' }])
  })
  it('creates an account-free configuration without sending an auth method, even if stale selection exists', async () => {
    const add = vi.fn().mockResolvedValue({ integration: { id: 'config-1' } }), navigate = vi.fn()
    const create = createCallback({ apps: { workspaceId: 'workspace-1' }, app: app(), canManage: true, busy: false, alias: 'storage', authMethodKey: 'none', setBusy: vi.fn(), setError: vi.fn(), api: { workspaceIntegrations: { add } }, navigate })
    await create()
    expect(add).toHaveBeenCalledExactlyOnceWith('workspace-1', { integrationName: 'storage', alias: 'storage', connectionStrategy: 'per_user' })
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: '/auth-configs/$configId', params: { configId: 'config-1' } })
  })
  it('requires a valid selection for multiple account methods', async () => {
    const add = vi.fn(), methods = [{ key: 'a', type: 'OAUTH2', displayName: 'A' }, { key: 'b', type: 'SECRET_TEXT', displayName: 'B' }]
    const create = createCallback({ apps: { workspaceId: 'workspace-1' }, app: app({ auth: { type: 'OAUTH2' }, authOptions: methods }), canManage: true, busy: false, alias: 'service', authMethodKey: 'none', setBusy: vi.fn(), setError: vi.fn(), api: { workspaceIntegrations: { add } }, navigate: vi.fn() })
    await create()
    expect(add).not.toHaveBeenCalled()
  })
  it.each([{ loading: true, error: '' }, { loading: false, error: 'Could not load configurations' }])('does not create while app configuration state is uncertain', async status => {
    const add = vi.fn()
    const create = createCallback({ apps: { workspaceId: 'workspace-1', ...status }, app: app(), canManage: true, busy: false, alias: 'storage', authMethodKey: '', setBusy: vi.fn(), setError: vi.fn(), api: { workspaceIntegrations: { add } }, navigate: vi.fn() })
    await create()
    expect(add).not.toHaveBeenCalled()
  })
  it('does not expose unexpected configuration errors', async () => {
    const setError = vi.fn()
    const create = createCallback({ apps: { workspaceId: 'workspace-1', loading: false, error: '' }, app: app(), canManage: true, busy: false, alias: 'storage', authMethodKey: '', setBusy: vi.fn(), setError, api: { workspaceIntegrations: { add: vi.fn().mockRejectedValue(new Error('synthetic-sensitive-detail')) } }, navigate: vi.fn() })
    await create()
    expect(setError).toHaveBeenLastCalledWith('Your app configuration could not be created. Try again.')
    expect(JSON.stringify(setError.mock.calls)).not.toContain('synthetic-sensitive-detail')
  })
  it.each(['success', 'failure'] as const)('does not navigate or set old form state after scope change on %s', async outcome => {
    let resolve!: (value: unknown) => void
    let reject!: (reason: unknown) => void
    const pending = new Promise((res, rej) => { resolve = res; reject = rej })
    const createScopeGeneration = { current: 0 }, navigate = vi.fn(), setBusy = vi.fn(), setError = vi.fn()
    const toast = { success: vi.fn(), error: vi.fn() }
    const create = createCallback({ apps: { workspaceId: 'workspace-1', loading: false, error: '' }, app: app(), canManage: true, busy: false, alias: 'storage', authMethodKey: '', setBusy, setError, api: { workspaceIntegrations: { add: vi.fn().mockReturnValue(pending) } }, navigate, createScopeGeneration, toast })
    const result = create()
    createScopeGeneration.current += 1
    if (outcome === 'success') resolve({ integration: { id: 'config-1' } })
    else reject(new Error('synthetic-sensitive-detail'))
    await result
    expect(navigate).not.toHaveBeenCalled()
    expect(setBusy).toHaveBeenCalledTimes(1)
    expect(setError).toHaveBeenCalledExactlyOnceWith('')
    expect(outcome === 'success' ? toast.success : toast.error).toHaveBeenCalledOnce()
    expect(JSON.stringify(toast.error.mock.calls)).not.toContain('synthetic-sensitive-detail')
  })
})
