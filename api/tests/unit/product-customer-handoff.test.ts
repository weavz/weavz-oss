import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'

function issueLinkCallback(context: Record<string, unknown>) {
  const source = readFileSync(new URL('../../../dashboard/src/components/product-project-pages.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('product-project-pages.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let target: ts.FunctionDeclaration | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'CustomerUserDetail') {
      target = node.body?.statements.find((part): part is ts.FunctionDeclaration => ts.isFunctionDeclaration(part) && part.name?.text === 'issueLink')
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!target) throw new Error('Missing customer connection callback')
  const compiled = ts.transpileModule(`(${target.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText.trim().replace(/;$/, '')
  return new Function(...Object.keys(context), `return ${compiled}`)(...Object.values(context)) as () => Promise<void>
}

describe('customer connection link handoff', () => {
  it('shows the returned link for the same user and workspace', async () => {
    const scope = JSON.stringify(['user-1', 'workspace-1']), setLink = vi.fn(), setBusy = vi.fn()
    const issueLink = issueLinkCallback({ user: { id: 'user-1', workspaceId: 'workspace-1' }, userId: 'user-1', apps: { workspaceId: 'workspace-1' }, configId: 'app-1', busy: false, connectableConfigs: [{ id: 'app-1' }], linkGeneration: { current: 0 }, linkScope: scope, currentLinkScope: { current: scope }, setBusy, setError: vi.fn(), setLink, setCopied: vi.fn(), setCopyError: vi.fn(), api: { endUsers: { createConnectToken: vi.fn().mockResolvedValue({ connectUrl: 'https://example.test/fixture-link' }) } } })
    await issueLink()
    expect(setLink).toHaveBeenLastCalledWith('https://example.test/fixture-link')
    expect(setBusy).toHaveBeenLastCalledWith(false)
  })
  it.each([false, true])('does not show a delayed link after switching user or workspace (switch workspace: %s)', async switchWorkspace => {
    let resolve!: (value: { connectUrl: string }) => void
    const create = vi.fn(() => new Promise<{ connectUrl: string }>(done => { resolve = done }))
    const scope = JSON.stringify(['user-1', 'workspace-1'])
    const currentLinkScope = { current: scope }, linkGeneration = { current: 0 }
    const setLink = vi.fn(), setBusy = vi.fn()
    const issueLink = issueLinkCallback({ user: { id: 'user-1', workspaceId: 'workspace-1' }, userId: 'user-1', apps: { workspaceId: 'workspace-1' }, configId: 'app-1', busy: false, connectableConfigs: [{ id: 'app-1' }], linkGeneration, linkScope: scope, currentLinkScope, setBusy, setError: vi.fn(), setLink, setCopied: vi.fn(), setCopyError: vi.fn(), api: { endUsers: { createConnectToken: create } } })
    const pending = issueLink()
    currentLinkScope.current = JSON.stringify(switchWorkspace ? ['user-1', 'workspace-2'] : ['user-2', 'workspace-1'])
    resolve({ connectUrl: 'https://example.test/private-fixture-link' })
    await pending
    expect(setLink).not.toHaveBeenCalledWith('https://example.test/private-fixture-link')
    expect(setBusy).not.toHaveBeenCalledWith(false)
  })
})
