import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import type { IntegrationSummary, PersonalApp } from '../../../dashboard/src/lib/api'

class PersonalConnectionError extends Error {}

function actualCallback(name: string, context: Record<string, unknown>) {
  const source = readFileSync(new URL('../../../dashboard/src/components/personal-apps.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('personal-apps.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let callback: ts.Node | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) callback = node
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!callback) throw new Error(`Missing PersonalApps callback: ${name}`)
  const compiled = ts.transpileModule(`(${callback.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.trim().replace(/;$/, '')
  const dependencies = { navigate: vi.fn(), setTab: vi.fn(), setShowClientHandoff: vi.fn(), PersonalConnectionError, ...context }
  return new Function(...Object.keys(dependencies), `return ${compiled}`)(...Object.values(dependencies)) as (...args: any[]) => unknown
}

async function renderConnectionDetails(app: PersonalApp) {
  const source = readFileSync(new URL('../../../dashboard/src/components/personal-apps.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('personal-apps.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let component: ts.Node | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'PersonalAppConnectionDetails') component = node
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!component) throw new Error('Missing PersonalAppConnectionDetails presenter')
  const dashboard = new URL('../../../dashboard/', import.meta.url).pathname
  const output = await build({
    stdin: {
      contents: `import { createElement } from 'react'; import { renderToStaticMarkup } from 'react-dom/server'; import { Check } from 'lucide-react'; function Badge({ children }) { return createElement('span', null, children); } ${component.getText(ast)} export function render(app) { return renderToStaticMarkup(createElement(PersonalAppConnectionDetails, { app })); }`,
      resolveDir: dashboard,
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    packages: 'external',
    jsx: 'automatic',
    logLevel: 'silent',
  })
  const fixture = { exports: {} as { render: (app: PersonalApp) => string } }
  new Function('require', 'exports', 'module', output.outputFiles[0].text)(createRequire(`${dashboard}package.json`), fixture.exports, fixture)
  return fixture.exports.render(app)
}

const summary = (overrides: Partial<IntegrationSummary> = {}): IntegrationSummary => ({
  name: 'google-mail', displayName: 'Google Mail', description: 'Read and send mail.', logoUrl: '',
  auth: { type: 'OAUTH2' }, authOptions: [{ key: 'google', type: 'OAUTH2', displayName: 'Google' }],
  categories: ['PRODUCTIVITY'], actionCount: 12, triggerCount: 2, ...overrides,
})

const app = (overrides: Partial<PersonalApp> = {}): PersonalApp => ({
  available: true, advanced: false, workspaceIntegrationId: 'integration-1', alias: 'google_mail',
  integrationName: 'google-mail', displayName: 'Google Mail', logoUrl: null,
  connectionStrategy: 'per_user', requiresConnection: true,
  connection: { id: 'connection-1', displayName: 'Primary Google account', status: 'ACTIVE' },
  connected: true, shared: false, ...overrides,
})

describe('My apps connection ownership flow', () => {
  it('finishes a disconnect even if the app list refreshes during the request', async () => {
    let resolve!: () => void
    const pending = new Promise<void>((done) => { resolve = done })
    const setDisconnecting = vi.fn(), setTarget = vi.fn(), setReload = vi.fn(), toastSuccess = vi.fn()
    const generation = { current: 1 }
    const run = actualCallback('disconnect', {
      disconnectTarget: app(), workspaceId: 'workspace-1', workspaceIdRef: { current: 'workspace-1' },
      disconnectGeneration: { current: 0 }, generation, setDisconnecting, setDisconnectTarget: setTarget,
      setReload, setWorkspaceAppsReload: vi.fn(), toast: { success: toastSuccess }, toastApiError: vi.fn(),
      api: { personal: { disconnect: vi.fn(() => pending) } },
    })
    const result = run()
    generation.current++
    resolve()
    await result
    expect(setTarget).toHaveBeenCalledWith(null)
    expect(setDisconnecting).toHaveBeenLastCalledWith(false)
    expect(toastSuccess).toHaveBeenCalledOnce()
  })

  it('does not apply an old workspace disconnect response to the new workspace', async () => {
    let resolve!: () => void
    const pending = new Promise<void>((done) => { resolve = done })
    const workspaceIdRef = { current: 'workspace-1' }, setDisconnecting = vi.fn(), setTarget = vi.fn()
    const toastSuccess = vi.fn(), setReload = vi.fn()
    const run = actualCallback('disconnect', {
      disconnectTarget: app(), workspaceId: 'workspace-1', workspaceIdRef,
      disconnectGeneration: { current: 0 }, setDisconnecting, setDisconnectTarget: setTarget,
      setReload, setWorkspaceAppsReload: vi.fn(), toast: { success: toastSuccess }, toastApiError: vi.fn(),
      api: { personal: { disconnect: vi.fn(() => pending) } },
    })
    const result = run()
    workspaceIdRef.current = 'workspace-2'
    resolve()
    await result
    expect(setTarget).not.toHaveBeenCalled()
    expect(setReload).not.toHaveBeenCalled()
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(setDisconnecting).toHaveBeenCalledTimes(1)
  })

  it('selecting an app records the choice but does not open a connection', () => {
    const setAudience = vi.fn(), setSelectedApp = vi.fn(), setConnectionError = vi.fn(), setMethod = vi.fn()
    const select = actualCallback('selectApp', {
      busy: false, setAudience, setSelectedApp, setConnectionError, setSelectedAuthMethodKey: setMethod,
      pickerGeneration: { current: 0 }, setSelectedWorkspaceIntegrationId: vi.fn(), setAuthMethodChoiceRequired: vi.fn(),
      findWorkspaceApp: () => undefined,
    })
    const selected = summary({ authOptions: [
      { key: 'google', type: 'OAUTH2', displayName: 'Google' },
      { key: 'microsoft', type: 'OAUTH2', displayName: 'Microsoft' },
    ] })
    select(selected)
    expect(setAudience).toHaveBeenCalledExactlyOnceWith('per_user')
    expect(setSelectedApp).toHaveBeenCalledExactlyOnceWith(selected)
    expect(setMethod).toHaveBeenCalledExactlyOnceWith('')
    expect(setConnectionError).toHaveBeenCalledExactlyOnceWith('')
  })

  it('keeps an existing shared account read-only for a non-manager', () => {
    const connect = vi.fn(), setError = vi.fn()
    const start = actualCallback('startSelectedConnection', {
      selectedApp: summary(), workspaceAppsReady: true, workspaceId: 'workspace-1', audience: 'fixed',
      mayManageTeam: false, selectedAuthMethodKey: '', authMethodChoiceRequired: false, selectedWorkspaceIntegrationId: 'shared-1', setConnectionError: setError, connect,
      matchingWorkspaceApps: () => [app({ workspaceIntegrationId: 'shared-1', shared: true, connectionStrategy: 'fixed' })],
      findWorkspaceApp: () => app({ shared: true, connectionStrategy: 'fixed' }),
    })
    start()
    expect(connect).not.toHaveBeenCalled()
    expect(setError).not.toHaveBeenCalled()
  })

  it('does not start a connection when the existing app cannot be verified', () => {
    const connect = vi.fn(), setError = vi.fn()
    const start = actualCallback('startSelectedConnection', {
      selectedApp: summary(), workspaceAppsReady: true, workspaceId: 'workspace-1', audience: 'per_user',
      mayManageTeam: true, selectedAuthMethodKey: '', authMethodChoiceRequired: false,
      selectedWorkspaceIntegrationId: 'integration-1', setConnectionError: setError, connect,
      matchingWorkspaceApps: () => [app({ available: false, requiresConnection: false, connected: false })],
      findWorkspaceApp: () => undefined,
    })
    start()
    expect(connect).not.toHaveBeenCalled()
    expect(setError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('could not be verified'))
  })

  it('routes an existing account to full-page review with its exact alias before reconnecting', async () => {
    const navigate = vi.fn(), connect = vi.fn()
    const openExisting = actualCallback('openExistingApp', { busy: false, navigate, connect })
    await openExisting(app({ shared: true, connectionStrategy: 'fixed', workspaceIntegrationId: 'shared-google-alias' }))
    expect(navigate).toHaveBeenCalledExactlyOnceWith({
      to: '/apps/$integrationName', params: { integrationName: 'google-mail' }, search: { account: 'shared-google-alias' },
    })
    expect(connect).not.toHaveBeenCalled()
    const pendingConnectionNavigation = vi.fn()
    actualCallback('openExistingApp', { busy: true, navigate: pendingConnectionNavigation })(app())
    expect(pendingConnectionNavigation).not.toHaveBeenCalled()
  })

  it('preserves an existing alias method and exact selected alias target by default', () => {
    const connect = vi.fn(), setError = vi.fn()
    const existing = app({ connection: null, connected: false })
    const start = actualCallback('startSelectedConnection', {
      selectedApp: summary({ authOptions: [
        { key: 'google', type: 'OAUTH2', displayName: 'Google' },
        { key: 'microsoft', type: 'OAUTH2', displayName: 'Microsoft' },
      ] }), workspaceAppsReady: true, workspaceId: 'workspace-1', audience: 'per_user',
      mayManageTeam: true, selectedAuthMethodKey: 'microsoft', authMethodChoiceRequired: false,
      selectedWorkspaceIntegrationId: 'integration-2', setConnectionError: setError, connect,
      matchingWorkspaceApps: () => [
        app({ workspaceIntegrationId: 'integration-1', alias: 'gmail_primary' }),
        app({ workspaceIntegrationId: 'integration-2', alias: 'gmail_backup', connection: null, connected: false }),
      ],
      findWorkspaceApp: () => undefined,
    })
    start()
    expect(connect).toHaveBeenCalledExactlyOnceWith(
      { workspaceIntegrationId: 'integration-2' }, 'per_user', true,
    )
    expect(setError).toHaveBeenCalledExactlyOnceWith('')
  })

  it.each([
    { selectedId: 'removed-alias', candidates: [app({ workspaceIntegrationId: 'other-alias' })], message: 'no longer available' },
    { selectedId: '', candidates: [app({ workspaceIntegrationId: 'first-alias' }), app({ workspaceIntegrationId: 'second-alias' })], message: 'Choose the existing app account' },
  ])('never substitutes another alias when the intended account is missing or ambiguous: $selectedId', ({ selectedId, candidates, message }) => {
    const connect = vi.fn(), setError = vi.fn()
    const start = actualCallback('startSelectedConnection', {
      selectedApp: summary(), workspaceAppsReady: true, workspaceId: 'workspace-1', audience: 'per_user',
      mayManageTeam: true, selectedAuthMethodKey: '', authMethodChoiceRequired: false,
      selectedWorkspaceIntegrationId: selectedId, setConnectionError: setError, connect,
      matchingWorkspaceApps: () => candidates, findWorkspaceApp: () => undefined,
    })
    start()
    expect(connect).not.toHaveBeenCalled()
    expect(setError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(message))
  })

  it('clears a previous alias method-recovery choice when the user selects a different existing account', () => {
    const setSelectedWorkspaceIntegrationId = vi.fn(), setSelectedAuthMethodKey = vi.fn()
    const setAuthMethodChoiceRequired = vi.fn(), setConnectionError = vi.fn()
    const select = actualCallback('selectExistingAccount', {
      busy: false, setSelectedWorkspaceIntegrationId, setSelectedAuthMethodKey, setAuthMethodChoiceRequired, setConnectionError,
    })
    select('second-alias')
    expect(setSelectedWorkspaceIntegrationId).toHaveBeenCalledExactlyOnceWith('second-alias')
    expect(setSelectedAuthMethodKey).toHaveBeenCalledExactlyOnceWith('')
    expect(setAuthMethodChoiceRequired).toHaveBeenCalledExactlyOnceWith(false)
    expect(setConnectionError).toHaveBeenCalledExactlyOnceWith('')
  })

  it('ignores an existing-account selection while its connection is in progress', () => {
    const setSelectedWorkspaceIntegrationId = vi.fn()
    const select = actualCallback('selectExistingAccount', { busy: true, setSelectedWorkspaceIntegrationId })
    select('second-alias')
    expect(setSelectedWorkspaceIntegrationId).not.toHaveBeenCalled()
  })

  it('leaving full-page app setup cancels pending connection work and clears its alias target', () => {
    const pickerGeneration = { current: 0 }, cancelConnection = vi.fn(), navigate = vi.fn()
    const setSelectedApp = vi.fn(), setSelectedWorkspaceIntegrationId = vi.fn(), setWorkspaceAppsRequested = vi.fn()
    const close = actualCallback('closePicker', {
      pickerGeneration, cancelConnection, navigate, setPicker: vi.fn(), setSelectedApp,
      setSelectedWorkspaceIntegrationId, setWorkspaceAppsRequested,
    })
    close()
    expect(cancelConnection).toHaveBeenCalledOnce()
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: '/apps' })
    expect(setSelectedApp).toHaveBeenCalledExactlyOnceWith(null)
    expect(setSelectedWorkspaceIntegrationId).toHaveBeenCalledExactlyOnceWith('')
    expect(setWorkspaceAppsRequested).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('adds an authless app without opening a popup', async () => {
    const popupOpen = vi.fn(), apiConnect = vi.fn().mockResolvedValue({ ready: true })
    const setBusy = vi.fn(), setPicker = vi.fn(), setError = vi.fn(), setReload = vi.fn(), success = vi.fn()
    const navigate = vi.fn(), setTab = vi.fn(), setShowClientHandoff = vi.fn()
    const connect = actualCallback('connect', {
      connectGeneration: { current: 0 }, operation: { current: null }, popupRef: { current: null },
      window: { open: popupOpen }, api: { personal: { connect: apiConnect } }, workspaceId: 'workspace-1',
      setBusy, setConnectionError: setError, setPicker, setReload, setWorkspaceAppsReload: vi.fn(), toast: { success, error: vi.fn() },
      onConnected: undefined, navigate, setTab, setShowClientHandoff,
    })
    await connect({ integrationName: 'calendar' }, 'per_user', false)
    expect(popupOpen).not.toHaveBeenCalled()
    expect(apiConnect).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace-1', integrationName: 'calendar', connectionStrategy: 'per_user' })
    expect(setPicker).toHaveBeenCalledExactlyOnceWith(false)
    expect(success).toHaveBeenCalledExactlyOnceWith('App added')
    expect(setTab).toHaveBeenCalledExactlyOnceWith('connected')
    expect(setShowClientHandoff).toHaveBeenCalledExactlyOnceWith(true)
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: '/apps', search: { view: 'connected', next: 'client' } })
    expect(setError).toHaveBeenLastCalledWith('')
  })

  it('does not claim an account connected when the server reports an account-free app', async () => {
    const popup = { close: vi.fn(), location: { assign: vi.fn() }, closed: false }
    const success = vi.fn(), onConnected = vi.fn(), setConnectionError = vi.fn(), setShowClientHandoff = vi.fn()
    const connect = actualCallback('connect', {
      ApiError: class extends Error {}, connectGeneration: { current: 0 }, operation: { current: null }, popupRef: { current: null },
      window: { open: vi.fn(() => popup) }, api: { personal: { connect: vi.fn().mockResolvedValue({ ready: true }) } }, workspaceId: 'workspace-1',
      setBusy: vi.fn(), setConnectionError, toast: { success, error: vi.fn() }, onConnected, setShowClientHandoff,
    })
    await connect({ integrationName: 'fixture-app' }, 'per_user', true)
    expect(popup.close).toHaveBeenCalledOnce()
    expect(success).not.toHaveBeenCalled()
    expect(onConnected).not.toHaveBeenCalled()
    expect(setShowClientHandoff).not.toHaveBeenCalled()
    expect(setConnectionError).toHaveBeenLastCalledWith(expect.stringContaining('account requirements may have changed'))
  })

  it('does not display an unexpected exception from connection setup', async () => {
    const popup = { close: vi.fn(), location: { assign: vi.fn() }, closed: false }
    const setConnectionError = vi.fn(), setBusy = vi.fn()
    const connect = actualCallback('connect', {
      ApiError: class extends Error {}, connectGeneration: { current: 0 }, operation: { current: null }, popupRef: { current: null },
      window: { open: vi.fn(() => popup) }, api: { personal: { connect: vi.fn().mockRejectedValue(new Error('fixture-sensitive-internal-detail')) } },
      workspaceId: 'workspace-1', setBusy, setConnectionError, toast: { success: vi.fn(), error: vi.fn() },
    })
    await connect({ integrationName: 'fixture-app' }, 'per_user', true)
    expect(popup.close).toHaveBeenCalledOnce()
    expect(setBusy).toHaveBeenLastCalledWith(false)
    expect(setConnectionError).toHaveBeenLastCalledWith('Could not connect this app. Review the account owner and try again.')
    expect(JSON.stringify(setConnectionError.mock.calls)).not.toContain('fixture-sensitive-internal-detail')
  })

  it.each([
    { auth: { type: 'NONE' }, authOptions: [{ key: 'none', type: 'NONE', displayName: 'None' }] },
    { auth: null, authOptions: [] },
  ])('starts setup without a connection for a no-auth catalog summary: $auth', ({ auth, authOptions }) => {
    const connect = vi.fn()
    const start = actualCallback('startSelectedConnection', {
      selectedApp: summary({ name: 'storage', auth, authOptions }), workspaceAppsReady: true,
      workspaceId: 'workspace-1', audience: 'per_user', mayManageTeam: true,
      selectedAuthMethodKey: '', authMethodChoiceRequired: false, selectedWorkspaceIntegrationId: '',
      setConnectionError: vi.fn(), connect, matchingWorkspaceApps: () => [], findWorkspaceApp: () => undefined,
    })
    start()
    expect(connect).toHaveBeenCalledExactlyOnceWith({ integrationName: 'storage' }, 'per_user', false)
  })

  it('closes and fences a pending popup flow when the user cancels', async () => {
    let resolveRequest!: (value: { connectUrl: string; token: string }) => void
    let popup: { close: ReturnType<typeof vi.fn>; location: { assign: ReturnType<typeof vi.fn> }; closed: boolean }
    popup = { close: vi.fn(() => { popup.closed = true }), location: { assign: vi.fn() }, closed: false }
    const apiConnect = vi.fn(() => new Promise((resolve) => { resolveRequest = resolve }))
    const window = { open: vi.fn(() => popup), addEventListener: vi.fn(), setTimeout: vi.fn() }
    const connectGeneration = { current: 0 }, operation = { current: null as AbortController | null }, popupRef = { current: null as Window | null }
    const setBusy = vi.fn(), setError = vi.fn()
    const context = {
      connectGeneration, operation, popupRef, window, apiOrigin: 'https://api.example.test',
      api: { personal: { connect: apiConnect } }, workspaceId: 'workspace-1',
      setBusy, setConnectionError: setError, setPicker: vi.fn(), setReload: vi.fn(),
      setWorkspaceAppsReload: vi.fn(), toast: { success: vi.fn(), error: vi.fn() }, onConnected: undefined,
    }
    const connect = actualCallback('connect', context)
    const cancel = actualCallback('cancelConnection', { pickerGeneration: { current: 0 }, connectGeneration, operation, popupRef, setBusy })
    const pending = connect({ integrationName: 'google-mail' }, 'per_user', true) as Promise<void>
    expect(apiConnect).toHaveBeenCalledOnce()
    cancel()
    resolveRequest({ connectUrl: 'https://api.example.test/connect/fixture', token: 'synthetic' })
    await pending
    expect(popup.close).toHaveBeenCalledExactlyOnceWith()
    expect(popup.location.assign).not.toHaveBeenCalled()
    expect(window.setTimeout).not.toHaveBeenCalled()
    expect(setBusy).toHaveBeenNthCalledWith(1, true)
    expect(setBusy).toHaveBeenNthCalledWith(2, false)
    expect(setError).toHaveBeenLastCalledWith('')
  })

  it('does not call the API when the browser blocks the explicit OAuth popup', async () => {
    const apiConnect = vi.fn(), popupOpen = vi.fn(() => null), toastError = vi.fn()
    const connect = actualCallback('connect', {
      connectGeneration: { current: 0 }, operation: { current: null }, popupRef: { current: null },
      window: { open: popupOpen }, api: { personal: { connect: apiConnect } }, workspaceId: 'workspace-1',
      setBusy: vi.fn(), setConnectionError: vi.fn(), toast: { success: vi.fn(), error: toastError },
    })
    await connect({ integrationName: 'google-mail' }, 'per_user', true)
    expect(popupOpen).toHaveBeenCalledOnce()
    expect(apiConnect).not.toHaveBeenCalled()
    expect(toastError).toHaveBeenCalledExactlyOnceWith('Allow popups to securely connect your account.')
  })

  it('ignores untrusted popup messages and completes once after the server confirms the session', async () => {
    const popup = { close: vi.fn(), location: { assign: vi.fn() }, closed: false }
    const timers: Array<() => Promise<void>> = []
    let receive!: (event: { source: unknown; origin: string; data: unknown }) => void
    const success = vi.fn(), onConnected = vi.fn(), setReload = vi.fn(), setBusy = vi.fn(), setPicker = vi.fn()
    const navigate = vi.fn(), setTab = vi.fn(), setShowClientHandoff = vi.fn()
    const pollSession = vi.fn().mockResolvedValueOnce({ status: 'PENDING' }).mockResolvedValue({ status: 'COMPLETED', connectionId: 'fixture-connection' })
    const connect = actualCallback('connect', {
      connectGeneration: { current: 0 }, operation: { current: null }, popupRef: { current: null },
      apiOrigin: 'https://api.example.test', workspaceId: 'workspace-1',
      window: {
        open: vi.fn(() => popup),
        addEventListener: (_type: string, callback: typeof receive) => { receive = callback },
        setTimeout: (callback: () => Promise<void>) => { timers.push(callback) },
      },
      api: { personal: { connect: vi.fn().mockResolvedValue({ connectUrl: 'https://api.example.test/connect/synthetic', token: 'synthetic' }) }, connect: { pollSession } },
      setBusy, setPicker, setReload, setConnectionError: vi.fn(), toast: { success, error: vi.fn() }, onConnected, navigate, setTab, setShowClientHandoff,
    })
    await connect({ workspaceIntegrationId: 'shared-1' }, 'fixed', true)
    expect(popup.location.assign).toHaveBeenCalledExactlyOnceWith('https://api.example.test/connect/synthetic')
    const completed = { type: 'weavz-connect-result', status: 'success' }
    receive({ source: popup, origin: 'https://other.example.test', data: completed })
    receive({ source: {}, origin: 'https://api.example.test', data: completed })
    receive({ source: popup, origin: 'https://api.example.test', data: { type: 'weavz-connect-result', status: 'unknown' } })
    expect(success).not.toHaveBeenCalled()
    expect(onConnected).not.toHaveBeenCalled()
    expect(setShowClientHandoff).not.toHaveBeenCalled()
    // Even a trusted popup success is only a hint until the server confirms it.
    receive({ source: popup, origin: 'https://api.example.test', data: completed })
    expect(success).not.toHaveBeenCalled()
    expect(onConnected).not.toHaveBeenCalled()
    popup.closed = true
    await timers[0]()
    expect(success).not.toHaveBeenCalled()
    await timers[1]()
    receive({ source: popup, origin: 'https://api.example.test', data: completed })
    expect(pollSession).toHaveBeenCalledTimes(2)
    expect(pollSession).toHaveBeenLastCalledWith('synthetic')
    expect(success).toHaveBeenCalledExactlyOnceWith('Shared account connected')
    expect(onConnected).toHaveBeenCalledOnce()
    expect(setShowClientHandoff).toHaveBeenCalledExactlyOnceWith(true)
    expect(setTab).toHaveBeenCalledExactlyOnceWith('connected')
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: '/apps', search: { view: 'connected', next: 'client' } })
    expect(setReload).toHaveBeenCalledOnce()
    expect(setPicker).toHaveBeenCalledExactlyOnceWith(false)
    expect(setBusy).toHaveBeenLastCalledWith(false)
  })

  it('does not claim connection success when a completed session has no account ID', async () => {
    const popup = { close: vi.fn(), location: { assign: vi.fn() }, closed: false }
    const timers: Array<() => Promise<void>> = []
    const success = vi.fn(), onConnected = vi.fn(), setConnectionError = vi.fn(), setShowClientHandoff = vi.fn()
    const connect = actualCallback('connect', {
      connectGeneration: { current: 0 }, operation: { current: null }, popupRef: { current: null },
      apiOrigin: 'https://api.example.test', workspaceId: 'workspace-1',
      window: { open: vi.fn(() => popup), addEventListener: vi.fn(), setTimeout: (callback: () => Promise<void>) => { timers.push(callback) } },
      api: { personal: { connect: vi.fn().mockResolvedValue({ connectUrl: 'https://api.example.test/connect/synthetic', token: 'synthetic' }) }, connect: { pollSession: vi.fn().mockResolvedValue({ status: 'COMPLETED', connectionId: null }) } },
      setBusy: vi.fn(), setPicker: vi.fn(), setReload: vi.fn(), setConnectionError, toast: { success, error: vi.fn() }, onConnected, setShowClientHandoff,
    })
    await connect({ workspaceIntegrationId: 'fixture' }, 'per_user', true)
    await timers[0]()
    expect(success).not.toHaveBeenCalled()
    expect(onConnected).not.toHaveBeenCalled()
    expect(setShowClientHandoff).not.toHaveBeenCalled()
    expect(setConnectionError).toHaveBeenCalledWith(expect.stringContaining('could not confirm'))
  })

  it('offers a method choice only after the existing alias reports that its method is missing', async () => {
    class FakeApiError extends Error { code = 'AUTH_METHOD_REQUIRED' }
    const popup = { close: vi.fn(), location: { assign: vi.fn() }, closed: false }
    const setAuthMethodChoiceRequired = vi.fn(), setSelectedAuthMethodKey = vi.fn(), setConnectionError = vi.fn()
    const connect = actualCallback('connect', {
      ApiError: FakeApiError,
      connectGeneration: { current: 0 }, operation: { current: null }, popupRef: { current: null },
      window: { open: vi.fn(() => popup) }, apiOrigin: 'https://api.example.test',
      api: { personal: { connect: vi.fn().mockRejectedValue(new FakeApiError('Choose a method')) } },
      workspaceId: 'workspace-1', setBusy: vi.fn(), setConnectionError, setPicker: vi.fn(), setReload: vi.fn(),
      setWorkspaceAppsReload: vi.fn(), setAuthMethodChoiceRequired, setSelectedAuthMethodKey,
      toast: { success: vi.fn(), error: vi.fn() }, onConnected: undefined,
    })
    await connect({ workspaceIntegrationId: 'legacy-alias' }, 'per_user', true)
    expect(setAuthMethodChoiceRequired).toHaveBeenCalledExactlyOnceWith(true)
    expect(setSelectedAuthMethodKey).toHaveBeenCalledExactlyOnceWith('')
    expect(setConnectionError).toHaveBeenLastCalledWith(expect.stringContaining('configured for this existing app'))
    expect(popup.close).toHaveBeenCalledOnce()
  })

  it('shows the actual owner, account name, and status without inventing an identity', async () => {
    const personalMarkup = await renderConnectionDetails(app())
    expect(personalMarkup).toContain('My account')
    expect(personalMarkup).toContain('Primary Google account')
    expect(personalMarkup).toContain('Connected')
    expect(personalMarkup).not.toContain('ACTIVE')
    expect(personalMarkup).not.toContain('@example')

    const sharedMarkup = await renderConnectionDetails(app({
      shared: true, connectionStrategy: 'fixed',
      connection: { id: 'connection-2', displayName: 'Operations account', status: 'ACTIVE' },
    }))
    expect(sharedMarkup).toContain('Shared account')
    expect(sharedMarkup).toContain('Operations account')
    expect(sharedMarkup).toContain('Already available to authorized AI in this workspace')

    const authlessMarkup = await renderConnectionDetails(app({
      shared: false, requiresConnection: false, connected: true, connection: null,
    }))
    expect(authlessMarkup).toContain('No account required')
    expect(authlessMarkup).toContain('For you')
    expect(authlessMarkup).not.toContain('My account')
    expect(authlessMarkup).not.toContain('Ready')

    const unavailableMarkup = await renderConnectionDetails(app({ available: false, requiresConnection: false, connected: false, connection: null }))
    expect(unavailableMarkup).toContain('App status unavailable')
    expect(unavailableMarkup).not.toContain('No account required')
    expect(unavailableMarkup).not.toContain('Ready')
  })
})
