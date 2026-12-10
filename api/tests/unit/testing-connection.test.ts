import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'

function fixture(options: { popupBlocked?: boolean; createToken?: ReturnType<typeof vi.fn> } = {}) {
  const source = readFileSync(new URL('../../../dashboard/src/routes/_dashboard/playground.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('playground.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let hook: ts.FunctionDeclaration | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'usePlaygroundEndUserConnect') hook = node
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!hook) throw new Error('Missing customer connection hook')
  const js = ts.transpileModule(`(${hook.getText(ast).replace('import.meta.env.VITE_API_URL', 'undefined')})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText.trim().replace(/;$/, '')
  const popup = { close: vi.fn(), location: { assign: vi.fn() }, closed: false }
  const timers: Array<() => Promise<void>> = []
  let receive: ((event: unknown) => void) | undefined
  let cleanup: (() => void) | undefined
  const createToken = options.createToken ?? vi.fn().mockResolvedValue({ token: 'fixture-token', connectUrl: 'https://dashboard.example.test/connect' })
  const pollSession = vi.fn().mockResolvedValue({ status: 'COMPLETED', connectionId: 'fixture-connection' })
  const success = vi.fn(), error = vi.fn(), onConnectionsChanged = vi.fn(), setConnectingKey = vi.fn()
  const deps = {
    useState: () => ['', setConnectingKey], useRef: () => ({ current: null }), useCallback: (fn: unknown) => fn,
    useEffect: (effect: () => () => void) => { cleanup = effect() },
    window: {
      location: { origin: 'https://dashboard.example.test' }, open: vi.fn(() => options.popupBlocked ? null : popup),
      addEventListener: (_type: string, callback: typeof receive) => { receive = callback },
      setTimeout: (callback: () => Promise<void>) => { timers.push(callback) }, setInterval: vi.fn(() => 1), clearInterval: vi.fn(),
    },
    crypto: { randomUUID: () => 'fixture-random-id' },
    api: { connect: { createToken, pollSession } }, toast: { success, error }, toastApiError: vi.fn(),
    endUserConnectionKey: (integrationId: string, userId: string) => `${integrationId}:${userId}`,
    endUserConnectionExternalId: (integration: { id: string }, user: { id: string }) => `eu:${user.id}:wi:${integration.id}`,
    endUserLabel: () => 'Test customer', AbortController, URL,
  }
  const makeHook = new Function(...Object.keys(deps), `return ${js}`)(...Object.values(deps))
  const hookValue = makeHook(onConnectionsChanged)
  const input = {
    integration: { name: 'gmail', displayName: 'Gmail' }, workspaceIntegration: { id: 'selected-alias-id', displayName: 'Support Gmail' },
    workspaceId: 'workspace-id', endUser: { id: 'customer-id', externalId: 'customer-external' },
  }
  return { ...deps, ...hookValue, popup, timers, createToken, pollSession, success, error, onConnectionsChanged, input,
    receive: (event: unknown) => receive?.(event), cleanup: () => cleanup?.() }
}

describe('Testing customer connection', () => {
  it('opens synchronously, keeps the selected alias, and waits for server-confirmed success', async () => {
    const f = fixture()
    const pending = f.startConnect(f.input)
    expect(f.window.open).toHaveBeenCalledOnce()
    expect(f.createToken).toHaveBeenCalledWith(expect.objectContaining({ workspaceIntegrationId: 'selected-alias-id', externalId: 'eu:customer-id:wi:selected-alias-id' }))
    await pending
    expect(f.popup.location.assign).toHaveBeenCalledWith('https://dashboard.example.test/connect')
    f.receive({ origin: 'https://dashboard.example.test', source: f.popup, data: { type: 'weavz-connect-result', status: 'success' } })
    expect(f.success).not.toHaveBeenCalled()
    await f.timers[0]()
    expect(f.success).toHaveBeenCalledExactlyOnceWith('Gmail connected for Test customer')
    expect(f.onConnectionsChanged).toHaveBeenCalledOnce()
  })
  it('does not create a connection session when popups are blocked', async () => {
    const f = fixture({ popupBlocked: true })
    await f.startConnect(f.input)
    expect(f.createToken).not.toHaveBeenCalled()
    expect(f.error).toHaveBeenCalledOnce()
  })
  it('ignores other windows and cancels an in-flight token request on unmount', async () => {
    let resolve!: (result: { token: string; connectUrl: string }) => void
    const f = fixture({ createToken: vi.fn(() => new Promise(done => { resolve = done })) })
    const pending = f.startConnect(f.input)
    f.cleanup()
    resolve({ token: 'fixture-token', connectUrl: 'https://dashboard.example.test/connect' })
    await pending
    expect(f.popup.close).toHaveBeenCalledOnce()
    expect(f.popup.location.assign).not.toHaveBeenCalled()
    expect(f.success).not.toHaveBeenCalled()
    const g = fixture()
    await g.startConnect(g.input)
    g.receive({ origin: 'https://dashboard.example.test', source: {}, data: { type: 'weavz-connect-result', status: 'error', error: 'fixture' } })
    expect(g.error).not.toHaveBeenCalled()
    expect(g.success).not.toHaveBeenCalled()
  })
})
