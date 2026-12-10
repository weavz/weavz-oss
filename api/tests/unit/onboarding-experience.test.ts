import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import ts from 'typescript'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyDashboardExperienceIntent, dashboardExperienceIntent, dashboardExperienceKey, onboardingEntry, readDashboardExperience, withDashboardExperienceIntent, writeDashboardExperience } from '../../../dashboard/src/lib/dashboard-experience'
import { billingPathForIntent, consumePendingBillingIntent, getDashboardCallbackURL, getLoginErrorCallbackURL, getNewUserPostAuthPath, getPendingBillingIntent, getPostAuthPath, persistBillingIntent } from '../../../dashboard/src/lib/auth-redirects'
function browser(href = 'https://dashboard.example.test/login?experience=platform') {
  let url = new URL(href)
  const data = new Map<string, string>(); const session = new Map<string, string>()
  const storage = (values: Map<string, string>) => ({ getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) })
  const localStorage = storage(data); const sessionStorage = storage(session)
  vi.stubGlobal('localStorage', localStorage); vi.stubGlobal('sessionStorage', sessionStorage)
  vi.stubGlobal('window', { localStorage, sessionStorage, location: { get href() { return url.href }, get origin() { return url.origin }, get search() { return url.search } }, history: { replaceState: (_state: unknown, _title: string, path: string) => { url = new URL(path, url) } }, dispatchEvent: vi.fn() })
  return { data, url: () => url, navigate: (next: string) => { url = new URL(next, url) } }
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
function actualOnboardingCallback(name: string, context: Record<string, unknown>) {
  const source = readFileSync(new URL('../../../dashboard/src/routes/_auth/onboarding.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('onboarding.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let callback: ts.Node | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) callback = node
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name && node.initializer) callback = node.initializer
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!callback) throw new Error(`Missing onboarding callback: ${name}`)
  const compiled = ts.transpileModule(`(${callback.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.trim().replace(/;$/, '')
  return new Function(...Object.keys(context), `return ${compiled}`)(...Object.values(context)) as (...args: any[]) => unknown
}
function actualOnboardingAccountEffect(context: Record<string, unknown>) {
  const source = readFileSync(new URL('../../../dashboard/src/routes/_auth/onboarding.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('onboarding.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let effect: ts.Node | undefined
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('loadAccount')) effect = node.arguments[0]
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!effect) throw new Error('Missing initial account loading effect')
  const compiled = ts.transpileModule(`(${effect.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.trim().replace(/;$/, '')
  return new Function(...Object.keys(context), `return ${compiled}`)(...Object.values(context)) as () => () => void
}
function actualDashboardIdentityEffect(context: Record<string, unknown>) {
  const source = readFileSync(new URL('../../../dashboard/src/routes/_dashboard.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('_dashboard.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let effect: ts.Node | undefined
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('captureBillingIntentFromLocation()')) effect = node.arguments[0]
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!effect) throw new Error('Missing dashboard identity-loading effect')
  const compiled = ts.transpileModule(`(${effect.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.trim().replace(/;$/, '')
  return new Function(...Object.keys(context), `return ${compiled}`)(...Object.values(context)) as () => void
}
function actualDeveloperDialogEffect(mode: string, organizationId: string | null, setOpen: (open: boolean) => void) {
  const source = readFileSync(new URL('../../../dashboard/src/routes/_auth/onboarding.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('onboarding.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let effect: ts.Node | undefined
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('setDeveloperOpen')) effect = node.arguments[0]
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!effect) throw new Error('Missing developer dialog effect')
  const compiled = ts.transpileModule(`(${effect.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.trim().replace(/;$/, '')
  const run = new Function('mode', 'organizationId', 'setDeveloperOpen', `return ${compiled}`)(mode, organizationId, setOpen) as () => void
  run()
}
function actualLoginCallback(name: string, context: Record<string, unknown>) {
  const source = readFileSync(new URL('../../../dashboard/src/routes/_auth/login.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('login.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let callback: ts.Node | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) callback = node
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name && node.initializer) callback = node.initializer
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!callback) throw new Error(`Missing login callback: ${name}`)
  const compiled = ts.transpileModule(`(${callback.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.trim().replace(/;$/, '')
  const dependencies = { diagnostics: { current: { record: vi.fn(), flush: vi.fn() } }, ...context }
  return new Function(...Object.keys(dependencies), `return ${compiled}`)(...Object.values(dependencies)) as (...args: any[]) => unknown
}
function actualSidebarCallback(name: string, context: Record<string, unknown>) {
  const source = readFileSync(new URL('../../../dashboard/src/components/app-sidebar.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('app-sidebar.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let callback: ts.Node | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) callback = node
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!callback) throw new Error(`Missing sidebar callback: ${name}`)
  const compiled = ts.transpileModule(`(${callback.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.trim().replace(/;$/, '')
  return new Function(...Object.keys(context), `return ${compiled}`)(...Object.values(context)) as (...args: any[]) => unknown
}
async function actualOnboardingErrorMarkup() {
  const source = readFileSync(new URL('../../../dashboard/src/routes/_auth/onboarding.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('onboarding.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let component: ts.Node | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'OnboardingAccountLoadError') component = node
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!component) throw new Error('Missing account verification error component')
  const dashboard = new URL('../../../dashboard/', import.meta.url).pathname
  const output = await build({
    stdin: { contents: `import { createElement } from 'react'; import { renderToStaticMarkup } from 'react-dom/server'; ${component.getText(ast)} export function renderError() { return renderToStaticMarkup(createElement(OnboardingAccountLoadError, { onRetry() {} })); }`, resolveDir: dashboard, loader: 'tsx' },
    bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic', logLevel: 'silent',
  })
  const fixture = { exports: {} as { renderError: () => string } }
  new Function('require', 'exports', 'module', output.outputFiles[0].text)(createRequire(`${dashboard}package.json`), fixture.exports, fixture)
  return fixture.exports.renderError()
}
describe('two-audience entry and onboarding intent', () => {
  it.each([0, 1, 2])('routes an account with %i organizations and no active organization through explicit onboarding choice', async (organizationCount) => {
    const organizations = Array.from({ length: organizationCount }, (_, index) => ({ id: `organization-${index + 1}` }))
    const target = 'https://dashboard.example.test/api-keys?workspaceId=workspace-7&newApiKey=1'
    const location = { href: target, origin: 'https://dashboard.example.test', assign: vi.fn() }
    const setActiveOrg = vi.fn()
    const clearDashboardClientState = vi.fn()
    const load = actualDashboardIdentityEffect({
      api: { auth: { me: vi.fn().mockResolvedValue({ activeOrg: null, orgs: organizations }), setActiveOrg } },
      window: { location }, captureBillingIntentFromLocation: vi.fn(), clearDashboardClientState,
      applyDashboardExperienceIntent: vi.fn(), setDashboardRouteCacheScope: vi.fn(), setMe: vi.fn(), setLoading: vi.fn(),
    })
    load()
    await vi.waitFor(() => expect(location.assign).toHaveBeenCalledOnce())
    const onboarding = new URL(location.assign.mock.calls[0][0])
    expect(onboarding.pathname).toBe('/onboarding')
    expect(onboarding.searchParams.get('callbackURL')).toBe(target)
    expect(setActiveOrg).not.toHaveBeenCalled()
    expect(clearDashboardClientState).toHaveBeenCalledTimes(organizationCount > 0 ? 1 : 0)
  })

  it.each([
    'https://dashboard.example.test/billing?plan=team&interval=annual&trial=1&checkout=1&voucher=SPRING',
    'https://dashboard.example.test/invite/invitation-42?source=email',
    'https://dashboard.example.test/overview?callbackURL=https%3A%2F%2Fapi.example.test%2Foauth%2Fauthorize%3Fstate%3Dopaque%252Bstate',
  ])('preserves the exact dashboard return target through onboarding: %s', async (target) => {
    const location = { href: target, origin: 'https://dashboard.example.test', assign: vi.fn() }
    const load = actualDashboardIdentityEffect({
      api: { auth: { me: vi.fn().mockResolvedValue({ activeOrg: null, orgs: [{ id: 'organization-1' }, { id: 'organization-2' }] }), setActiveOrg: vi.fn() } },
      window: { location }, captureBillingIntentFromLocation: vi.fn(), clearDashboardClientState: vi.fn(),
      applyDashboardExperienceIntent: vi.fn(), setDashboardRouteCacheScope: vi.fn(), setMe: vi.fn(), setLoading: vi.fn(),
    })
    load()
    await vi.waitFor(() => expect(location.assign).toHaveBeenCalledOnce())
    expect(new URL(location.assign.mock.calls[0][0]).searchParams.get('callbackURL')).toBe(target)
  })

  it('does not reopen onboarding or change organizations after an active membership is selected', async () => {
    const location = { href: 'https://dashboard.example.test/overview?experience=platform', origin: 'https://dashboard.example.test', assign: vi.fn() }
    const setActiveOrg = vi.fn()
    const setMe = vi.fn()
    const setLoading = vi.fn()
    const applyDashboardExperienceIntent = vi.fn()
    const setDashboardRouteCacheScope = vi.fn()
    const load = actualDashboardIdentityEffect({
      api: { auth: { me: vi.fn().mockResolvedValue({ activeOrg: { id: 'selected-org' }, orgs: [{ id: 'selected-org' }, { id: 'other-org' }], user: { id: 'user-1' } }), setActiveOrg } },
      window: { location }, captureBillingIntentFromLocation: vi.fn(), clearDashboardClientState: vi.fn(),
      applyDashboardExperienceIntent, setDashboardRouteCacheScope, setMe, setLoading,
    })
    load()
    await vi.waitFor(() => expect(setMe).toHaveBeenCalledOnce())
    expect(location.assign).not.toHaveBeenCalled()
    expect(setActiveOrg).not.toHaveBeenCalled()
    expect(applyDashboardExperienceIntent).toHaveBeenCalledExactlyOnceWith('user-1', 'selected-org')
    expect(setDashboardRouteCacheScope).toHaveBeenCalledExactlyOnceWith('selected-org')
    expect(setLoading).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('shows a purpose choice for an existing active organization until a view is saved', () => {
    expect(onboardingEntry({ activeOrganization: true, organizationCount: 3, savedPreference: false })).toBe('choose-purpose')
    expect(onboardingEntry({ activeOrganization: true, organizationCount: 1, savedPreference: true })).toBe('resume')
  })
  it('requires explicit organization selection before setup when no active tenant is selected', () => {
    expect(onboardingEntry({ activeOrganization: false, organizationCount: 2, savedPreference: false })).toBe('choose-organization')
    expect(onboardingEntry({ activeOrganization: false, organizationCount: 0, savedPreference: false })).toBe('create-space')
  })
  it('gates setup after auth.me fails, then retries identity classification without creating anything', async () => {
    const me = vi.fn()
      .mockRejectedValueOnce(new Error('network reset with internal details'))
      .mockResolvedValueOnce({ activeOrg: { id: 'existing-org' }, orgs: [{ id: 'existing-org' }], user: { id: 'user' } })
    const setup = vi.fn(), createOrg = vi.fn(), setMode = vi.fn(), setOrganizations = vi.fn(), setOrganizationId = vi.fn()
    const setChecking = vi.fn(), setAccountError = vi.fn()
    const context = {
      api: { auth: { me, createOrg }, personal: { setup } },
      onboardingEntry,
      storedDashboardExperience: vi.fn(() => undefined),
      dashboardExperienceKey: vi.fn(() => 'user:existing-org'),
      dashboardExperienceIntent: vi.fn(() => 'platform'),
      setChecking, setAccountError, setMode, setOrganizations, setOrganizationId,
      getPostAuthPath: vi.fn((path: string) => path), window: { location: { assign: vi.fn() } },
    }
    const loadEffect = actualOnboardingAccountEffect(context)
    const cancelFirstAttempt = loadEffect()
    await vi.waitFor(() => expect(setAccountError).toHaveBeenLastCalledWith(true))
    expect(me).toHaveBeenCalledTimes(1)
    expect(setChecking).toHaveBeenLastCalledWith(false)
    expect(setMode).not.toHaveBeenCalled()
    expect(setOrganizations).not.toHaveBeenCalled()
    expect(setup).not.toHaveBeenCalled()
    expect(createOrg).not.toHaveBeenCalled()

    let attempt = 0
    const retry = actualOnboardingCallback('retryAccountLoad', {
      setAccountError, setChecking, setAccountLoadAttempt: (update: (value: number) => number) => { attempt = update(attempt) },
    })
    retry()
    expect(setAccountError).toHaveBeenLastCalledWith(false)
    expect(setChecking).toHaveBeenLastCalledWith(true)
    expect(attempt).toBe(1)
    cancelFirstAttempt()

    const retryEffect = actualOnboardingAccountEffect(context)
    const cancelRetry = retryEffect()
    await vi.waitFor(() => expect(setOrganizationId).toHaveBeenLastCalledWith('existing-org'))
    expect(me).toHaveBeenCalledTimes(2)
    expect(setMode).toHaveBeenLastCalledWith(null)
    expect(setChecking).toHaveBeenLastCalledWith(false)
    expect(setup).not.toHaveBeenCalled()
    expect(createOrg).not.toHaveBeenCalled()
    cancelRetry()

    const source = readFileSync(new URL('../../../dashboard/src/routes/_auth/onboarding.tsx', import.meta.url), 'utf8')
    const ast = ts.createSourceFile('onboarding.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    let dependencyList: string | undefined
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('loadAccount')) dependencyList = node.arguments[1]?.getText(ast)
      ts.forEachChild(node, visit)
    }
    visit(ast)
    expect(dependencyList).toBe('[accountLoadAttempt]')
  })
  it('renders only identity recovery controls while setup is gated', async () => {
    const markup = await actualOnboardingErrorMarkup()
    expect(markup).toContain('We couldn’t verify your account')
    expect(markup).toContain('Try again')
    expect(markup).not.toContain('Create organization')
    expect(markup).not.toContain('Prepare my space')

    const source = readFileSync(new URL('../../../dashboard/src/routes/_auth/onboarding.tsx', import.meta.url), 'utf8')
    const ast = ts.createSourceFile('onboarding.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    let page: ts.FunctionDeclaration | undefined
    function visit(node: ts.Node) {
      if (ts.isFunctionDeclaration(node) && node.name?.text === 'OnboardingPage') page = node
      ts.forEachChild(node, visit)
    }
    visit(ast)
    expect(page).toBeDefined()
    const body = page!.body!.getText(ast)
    expect(body.indexOf('if (accountError) return <OnboardingAccountLoadError')).toBeGreaterThan(-1)
    expect(body.indexOf('if (accountError) return <OnboardingAccountLoadError')).toBeLessThan(body.indexOf('<CreateOrganizationDialog'))
  })
  it('ignores a late identity failure after the onboarding effect is cancelled', async () => {
    const setChecking = vi.fn(), setAccountError = vi.fn()
    const loadAccount = actualOnboardingCallback('loadAccount', {
      api: { auth: { me: vi.fn().mockRejectedValue(new Error('offline')) } }, cancelled: true,
      setChecking, setAccountError, setMode: vi.fn(), setOrganizations: vi.fn(),
    })
    await loadAccount()
    expect(setChecking).not.toHaveBeenCalled()
    expect(setAccountError).not.toHaveBeenCalled()
  })
  it('keeps the create-organization dialog closed for a pre-provisioned organization', () => {
    const setOpen = vi.fn()
    actualDeveloperDialogEffect('platform', 'existing-org', setOpen)
    expect(setOpen).toHaveBeenCalledExactlyOnceWith(false)
  })
  it('handles the actual developer-purpose callback without opening org creation for a selected org', async () => {
    const finish = vi.fn().mockRejectedValue(new Error('active organization changed'))
    const setBusy = vi.fn(), setError = vi.fn(), setMode = vi.fn()
    const chooseMode = actualOnboardingCallback('chooseMode', { organizationId: 'existing-org', finish, setBusy, setError, setMode })
    await chooseMode('platform')
    expect(finish).toHaveBeenCalledExactlyOnceWith('platform', 'existing-org')
    expect(setBusy).toHaveBeenNthCalledWith(1, true)
    expect(setBusy).toHaveBeenLastCalledWith(false)
    expect(setError).toHaveBeenCalledWith('active organization changed')
    expect(setMode).not.toHaveBeenCalled()
  })
  it('does not save onboarding state if the active organization changed before finish', async () => {
    const write = vi.fn(), setActiveWorkspaceId = vi.fn(), clearDashboardClientState = vi.fn(), consumePendingBillingIntent = vi.fn()
    const finish = actualOnboardingCallback('finish', {
      api: { auth: { me: async () => ({ activeOrg: { id: 'different-org' }, user: { id: 'user' } }) } },
      writeDashboardExperience: write, dashboardExperienceKey: vi.fn(), setActiveWorkspaceId, clearDashboardClientState,
      consumePendingBillingIntent, billingPathForIntent: vi.fn(), getPostAuthPath: vi.fn(),
    })
    await expect(finish('platform', 'expected-org')).rejects.toThrow('active project changed')
    expect(write).not.toHaveBeenCalled()
    expect(setActiveWorkspaceId).not.toHaveBeenCalled()
    expect(clearDashboardClientState).not.toHaveBeenCalled()
  })
  it.each([
    { name: 'OAuth authorization', callback: 'https://api.example.test/oauth/authorize?client_id=fixture&state=opaque%2Bvalue', invitation: false },
    { name: 'invitation', callback: 'https://api.example.test/oauth/authorize?state=opaque', invitation: true },
    { name: 'developer deep link', callback: 'https://dashboard.example.test/api-keys?workspaceId=workspace-7&newApiKey=1', invitation: false },
  ])('finishing onboarding preserves $name ahead of an unrelated saved billing intent', async ({ callback, invitation }) => {
    browser('https://dashboard.example.test/onboarding?callbackURL=' + encodeURIComponent(callback))
    vi.stubEnv('VITE_API_URL', 'https://api.example.test')
    persistBillingIntent({ plan: 'team', interval: 'annual', checkout: true })
    if (invitation) sessionStorage.setItem('weavz-pending-invitation', 'invitation-7')
    const assign = vi.fn()
    window.location.assign = assign
    const consume = vi.fn(consumePendingBillingIntent)
    const finish = actualOnboardingCallback('finish', {
      api: { auth: { me: async () => ({ activeOrg: { id: 'expected-org' }, user: { id: 'user' } }) } },
      writeDashboardExperience: vi.fn(), dashboardExperienceKey, setActiveWorkspaceId: vi.fn(), clearDashboardClientState: vi.fn(),
      consumePendingBillingIntent: consume, billingPathForIntent, getPostAuthPath,
    })
    await finish('platform', 'expected-org')
    const destination = new URL(assign.mock.calls[0][0], window.location.origin)
    if (invitation) expect(destination.pathname).toBe('/invite/invitation-7')
    else if (callback.startsWith('https://api.')) expect(destination.toString()).toBe(callback)
    else {
      expect(destination.pathname).toBe('/api-keys')
      expect(destination.searchParams.get('workspaceId')).toBe('workspace-7')
      expect(destination.searchParams.get('newApiKey')).toBe('1')
    }
    expect(consume).not.toHaveBeenCalled()
    expect(getPendingBillingIntent()?.plan).toBe('team')
  })
  it('consumes a saved billing intent only when onboarding actually returns to billing', async () => {
    browser('https://dashboard.example.test/onboarding')
    persistBillingIntent({ plan: 'pro', interval: 'monthly', checkout: true, voucher: 'EXAMPLE' })
    const assign = vi.fn()
    window.location.assign = assign
    const consume = vi.fn(consumePendingBillingIntent)
    const finish = actualOnboardingCallback('finish', {
      api: { auth: { me: async () => ({ activeOrg: { id: 'expected-org' }, user: { id: 'user' } }) } },
      writeDashboardExperience: vi.fn(), dashboardExperienceKey, setActiveWorkspaceId: vi.fn(), clearDashboardClientState: vi.fn(),
      consumePendingBillingIntent: consume, billingPathForIntent, getPostAuthPath,
    })
    await finish('my-ai', 'expected-org')
    const destination = new URL(assign.mock.calls[0][0], window.location.origin)
    expect(destination.pathname).toBe('/billing')
    expect(destination.searchParams.get('plan')).toBe('pro')
    expect(destination.searchParams.get('checkout')).toBe('1')
    expect(destination.searchParams.get('voucher')).toBe('EXAMPLE')
    expect(consume).toHaveBeenCalledOnce()
    expect(getPendingBillingIntent()).toBeNull()
  })
  it('keeps the organization choice pending if the server reports a different active tenant', async () => {
    const setActiveOrg = vi.fn().mockResolvedValue({ success: true, orgId: 'selected-org' })
    const setOrganizationId = vi.fn(), setOrganizations = vi.fn(), setMode = vi.fn(), setError = vi.fn()
    const chooseOrganization = actualOnboardingCallback('chooseOrganization', {
      api: { auth: { setActiveOrg, me: async () => ({ user: { id: 'user' }, activeOrg: { id: 'other-org' } }) } },
      clearDashboardClientState: vi.fn(), storedDashboardExperience: vi.fn(), dashboardExperienceKey: vi.fn(),
      getPostAuthPath: vi.fn(), setBusy: vi.fn(), setError, setOrganizationId, setOrganizations, setMode,
    })
    await chooseOrganization('selected-org')
    expect(setActiveOrg).toHaveBeenCalledExactlyOnceWith('selected-org')
    expect(setOrganizationId).not.toHaveBeenCalled()
    expect(setMode).not.toHaveBeenCalled()
    expect(setError).toHaveBeenCalledWith('That project is not active yet. Refresh and try again.')
  })
  it('sends a selected purpose only for signup social callbacks, not an ordinary sign-in', async () => {
    for (const mode of ['login', 'signup'] as const) {
      const social = vi.fn().mockResolvedValue({})
      const getDashboardCallbackURL = vi.fn((path?: string, intent?: string) => `${path ?? '/overview'}${intent ? `?experience=${intent}` : ''}`)
      const getLoginErrorCallbackURL = vi.fn(() => '/login')
      const handleSocial = actualLoginCallback('handleSocial', {
        mode, signupExperience: 'platform', dashboardExperienceIntent: () => null,
        getDashboardCallbackURL, getNewUserPostAuthPath: () => '/onboarding', getLoginErrorCallbackURL,
        setSocialLoading: vi.fn(), setAuthNotice: vi.fn(), setRetryProvider: vi.fn(), setLastMethod: vi.fn(), clearDashboardClientState: vi.fn(),
        signIn: { social },
      })
      await handleSocial('google')
      const args = social.mock.calls[0][0]
      expect(args.callbackURL).toBe('/overview')
      expect(args.newUserCallbackURL).toBe(mode === 'signup' ? '/onboarding?experience=platform' : '/onboarding')
      expect(getDashboardCallbackURL.mock.calls[1]?.[1]).toBe(mode === 'signup' ? 'platform' : undefined)
      expect(getLoginErrorCallbackURL).toHaveBeenCalledExactlyOnceWith(mode === 'signup' ? 'platform' : undefined, mode)
    }
  })
  it.each([
    { callback: null, expected: 'https://dashboard.example.test/onboarding?experience=platform' },
    { callback: 'https://api.example.test/oauth/authorize?state=opaque%2Bstate', expected: 'https://api.example.test/oauth/authorize?state=opaque%2Bstate' },
  ])('routes email signup to onboarding while preserving an explicit callback: $callback', async ({ callback, expected }) => {
    browser('https://dashboard.example.test/login?mode=signup' + (callback ? '&callbackURL=' + encodeURIComponent(callback) : ''))
    vi.stubEnv('VITE_API_URL', 'https://api.example.test')
    const signup = vi.fn(async (_input, callbacks) => { callbacks.onSuccess() })
    const handleSubmit = actualLoginCallback('handleSubmit', {
      mode: 'signup', email: 'fixture@example.test', password: 'fixture-password', name: 'Fixture', signupExperience: 'platform',
      signUp: { email: signup }, signIn: { email: vi.fn() }, getDashboardCallbackURL, getNewUserPostAuthPath,
      setLoading: vi.fn(), setAuthNotice: vi.fn(), setRetryProvider: vi.fn(), setLastMethod: vi.fn(), setVerificationSent: vi.fn(), toast: { error: vi.fn() },
      clearDashboardClientState: vi.fn(), consumePendingInvitation: vi.fn(), getPostAuthPath: vi.fn(), api: { auth: { me: vi.fn() } },
      navigate: vi.fn(), window: {},
    })
    await handleSubmit({ preventDefault: vi.fn() })
    expect(signup).toHaveBeenCalledWith(expect.objectContaining({ callbackURL: expected }), expect.anything())
  })
  it.each(['signup', 'login'] as const)('keeps verification resends on the first-run path for %s', async mode => {
    browser('https://dashboard.example.test/login?mode=' + mode)
    const sendVerificationEmail = vi.fn(async () => {})
    const resend = actualLoginCallback('handleResendVerification', {
      email: 'fixture@example.test', mode, signupExperience: 'platform',
      authClient: { sendVerificationEmail }, getDashboardCallbackURL, getNewUserPostAuthPath,
      setResending: vi.fn(), toast: { success: vi.fn(), error: vi.fn() },
    })
    await resend()
    expect(sendVerificationEmail).toHaveBeenCalledExactlyOnceWith({
      email: 'fixture@example.test',
      callbackURL: 'https://dashboard.example.test/onboarding' + (mode === 'signup' ? '?experience=platform' : ''),
    })
  })
  it('shows a safe signup error without exposing the provider message', async () => {
    const setAuthNotice = vi.fn()
    const handleSubmit = actualLoginCallback('handleSubmit', {
      mode: 'signup', email: 'fixture@example.test', password: 'fixture-password', name: 'Fixture', signupExperience: 'platform',
      signUp: { email: vi.fn(async (_input, callbacks) => callbacks.onError({ error: { message: 'sensitive-provider-detail' } })) },
      getDashboardCallbackURL: () => '/onboarding', getNewUserPostAuthPath: () => '/onboarding',
      setLoading: vi.fn(), setAuthNotice, setRetryProvider: vi.fn(),
    })
    await handleSubmit({ preventDefault: vi.fn() })
    expect(setAuthNotice).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'We could not create your account' }))
    expect(JSON.stringify(setAuthNotice.mock.calls)).not.toContain('sensitive-provider-detail')
  })
  it('records only the coarse email client category for a transport-style signup failure', async () => {
    const record = vi.fn(), setAuthNotice = vi.fn()
    const handleSubmit = actualLoginCallback('handleSubmit', {
      mode: 'signup', email: 'fixture@example.test', password: 'fixture-password', name: 'Fixture', signupExperience: 'platform',
      signUp: { email: vi.fn(async (_input, callbacks) => callbacks.onError({ error: { status: 0, message: 'private-provider-detail' } })) },
      getDashboardCallbackURL: () => '/onboarding', getNewUserPostAuthPath: () => '/onboarding',
      setLoading: vi.fn(), setAuthNotice, setRetryProvider: vi.fn(), diagnostics: { current: { record } },
    })
    await handleSubmit({ preventDefault: vi.fn() })
    expect(record).toHaveBeenCalledExactlyOnceWith('email_client_error')
    expect(JSON.stringify(record.mock.calls)).not.toContain('fixture@example.test')
    expect(JSON.stringify(record.mock.calls)).not.toContain('private-provider-detail')
  })
  it.each([0, 429, 503])('reports a verification resend service failure for status %s', async status => {
    const success = vi.fn(), error = vi.fn()
    const resend = actualLoginCallback('handleResendVerification', {
      email: 'fixture@example.test', mode: 'login', signupExperience: 'platform',
      authClient: { sendVerificationEmail: vi.fn().mockResolvedValue({ error: { status, message: 'sensitive-provider-detail' } }) },
      getDashboardCallbackURL: () => '/onboarding', getNewUserPostAuthPath: () => '/onboarding',
      setResending: vi.fn(), toast: { success, error },
    })
    await resend()
    expect(success).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledExactlyOnceWith('Failed to resend verification email')
    expect(JSON.stringify(error.mock.calls)).not.toContain('sensitive-provider-detail')
  })
  it.each([200, 400, 404])('uses the same non-enumerating verification response for status %s', async status => {
    const success = vi.fn(), error = vi.fn()
    const resend = actualLoginCallback('handleResendVerification', {
      email: 'fixture@example.test', mode: 'login', signupExperience: 'platform',
      authClient: { sendVerificationEmail: vi.fn().mockResolvedValue(status === 200 ? { data: {} } : { error: { status } }) },
      getDashboardCallbackURL: () => '/onboarding', getNewUserPostAuthPath: () => '/onboarding',
      setResending: vi.fn(), toast: { success, error },
    })
    await resend()
    expect(success).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('If verification is needed'))
    expect(error).not.toHaveBeenCalled()
  })
  it('navigates to Overview only when the user explicitly changes dashboard view', () => {
    const setMode = vi.fn(), navigate = vi.fn()
    const selectView = actualSidebarCallback('selectDashboardView', { mode: 'my-ai', setMode, navigate, isMobile: false })
    selectView('platform')
    expect(setMode).toHaveBeenCalledExactlyOnceWith('platform')
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: '/overview' })
    const resetMode = vi.fn(), resetNavigate = vi.fn()
    actualSidebarCallback('selectDashboardView', { mode: 'platform', setMode: resetMode, navigate: resetNavigate, isMobile: false })('platform')
    expect(resetMode).not.toHaveBeenCalled()
    expect(resetNavigate).not.toHaveBeenCalled()
    const closeMobile = vi.fn()
    actualSidebarCallback('selectDashboardView', { mode: 'my-ai', setMode: vi.fn(), navigate: vi.fn(), isMobile: true, setOpenMobile: closeMobile })('platform')
    expect(closeMobile).toHaveBeenCalledExactlyOnceWith(false)
  })
  it('carries platform entry through default, verification, social-new-user and error callbacks', () => {
    browser()
    expect(getPostAuthPath()).toBe('/overview?experience=platform')
    expect(getDashboardCallbackURL()).toBe('https://dashboard.example.test/overview?experience=platform')
    expect(getDashboardCallbackURL(getNewUserPostAuthPath())).toBe('https://dashboard.example.test/onboarding?experience=platform')
    expect(getLoginErrorCallbackURL()).toBe('https://dashboard.example.test/login?experience=platform')
  })
  it('carries a signup choice only to a safe dashboard callback', () => {
    browser('https://dashboard.example.test/login?experience=my-ai')
    expect(getDashboardCallbackURL('/onboarding', 'platform')).toBe('https://dashboard.example.test/onboarding?experience=platform')
    expect(getDashboardCallbackURL('https://api.example.test/oauth/authorize?state=opaque', 'platform')).toBe('https://api.example.test/oauth/authorize?state=opaque')
  })
  it('retains the chosen signup view and exact OAuth return target after a social sign-in error', () => {
    const target = 'https://api.example.test/oauth/authorize?client_id=fixture&state=opaque%2Bstate'
    const state = browser('https://dashboard.example.test/login?experience=my-ai&callbackURL=' + encodeURIComponent(target))
    vi.stubEnv('VITE_API_URL', 'https://api.example.test')
    const recovery = new URL(getLoginErrorCallbackURL('platform', 'signup'))
    expect(recovery.searchParams.get('experience')).toBe('platform')
    expect(recovery.searchParams.get('mode')).toBe('signup')
    expect(recovery.searchParams.get('callbackURL')).toBe(target)
    state.navigate(recovery.toString())
    expect(getPostAuthPath()).toBe(target)
  })
  it('keeps first-user onboarding after a normal sign-in error without inventing a return target', () => {
    const state = browser('https://dashboard.example.test/login')
    const recovery = new URL(getLoginErrorCallbackURL(undefined, 'login'))
    expect(recovery.searchParams.has('callbackURL')).toBe(false)
    expect(recovery.searchParams.has('experience')).toBe(false)
    state.navigate(recovery.toString())
    expect(getNewUserPostAuthPath()).toBe('/onboarding')
  })
  it('drops an unsafe return target from error recovery while preserving the signup choice', () => {
    browser('https://dashboard.example.test/login?callbackURL=' + encodeURIComponent('https://other.example.test/private'))
    const recovery = new URL(getLoginErrorCallbackURL('platform', 'signup'))
    expect(recovery.origin).toBe('https://dashboard.example.test')
    expect(recovery.searchParams.has('callbackURL')).toBe(false)
    expect(recovery.searchParams.get('experience')).toBe('platform')
  })
  it('preserves developer deep links and their existing workspace/search state', () => {
    browser('https://dashboard.example.test/login?experience=platform&callbackURL=' + encodeURIComponent('/api-keys?workspaceId=workspace-51&newApiKey=1'))
    const target = new URL(getPostAuthPath())
    expect(target.pathname).toBe('/api-keys')
    expect(target.searchParams.get('workspaceId')).toBe('workspace-51')
    expect(target.searchParams.get('newApiKey')).toBe('1')
    expect(target.searchParams.get('experience')).toBe('platform')
  })
  it('leaves API/OAuth callback parameters unchanged', () => {
    const target = 'https://api.example.test/oauth/authorize?client_id=fixture&state=opaque%2Bstate'
    browser('https://dashboard.example.test/login?experience=my-ai&callbackURL=' + encodeURIComponent(target))
    vi.stubEnv('VITE_API_URL', 'https://api.example.test')
    expect(getPostAuthPath()).toBe(target)
    expect(withDashboardExperienceIntent('/oauth/authorize?state=opaque')).toBe('/oauth/authorize?state=opaque')
  })
  it('keeps intent pending until both user and active organization are known', () => {
    const state = browser()
    expect(applyDashboardExperienceIntent('user-a')).toBeNull()
    expect(state.data.size).toBe(0)
    expect(state.url().searchParams.get('experience')).toBe('platform')
    expect(applyDashboardExperienceIntent('user-a', 'org-a')).toBe('platform')
    expect(state.url().searchParams.has('experience')).toBe(false)
    expect(readDashboardExperience(dashboardExperienceKey('user-a', 'org-a'))).toBe('platform')
  })
  it('never replaces a later deliberate choice when an entry URL is replayed', () => {
    const state = browser(); applyDashboardExperienceIntent('user-a', 'org-a')
    writeDashboardExperience(dashboardExperienceKey('user-a', 'org-a'), 'my-ai')
    state.navigate('/overview?experience=platform')
    expect(applyDashboardExperienceIntent('user-a', 'org-a')).toBe('my-ai')
    expect(state.url().searchParams.has('experience')).toBe(false)
  })
  it('does not replay a consumed hint after refresh, sign-out, another user or an organization switch', () => {
    const state = browser(); applyDashboardExperienceIntent('user-a', 'org-a')
    expect(applyDashboardExperienceIntent('user-a', 'org-a')).toBeNull()
    expect(applyDashboardExperienceIntent('user-b', 'org-a')).toBeNull()
    expect(applyDashboardExperienceIntent('user-a', 'org-b')).toBeNull()
    expect(readDashboardExperience(dashboardExperienceKey('user-b', 'org-a'))).toBe('my-ai')
    expect(readDashboardExperience(dashboardExperienceKey('user-a', 'org-b'))).toBe('my-ai')
    expect(state.data.size).toBe(1)
  })
  it('consumes a same-origin nested callback hint without replaying it into another organization', () => {
    const state = browser('https://dashboard.example.test/overview?callbackURL=' + encodeURIComponent('/overview?experience=platform&workspaceId=one'))
    expect(dashboardExperienceIntent()).toBe('platform')
    applyDashboardExperienceIntent('user-a', 'org-a')
    expect(dashboardExperienceIntent()).toBeNull()
    expect(new URL(state.url().searchParams.get('callbackURL')!).searchParams.get('workspaceId')).toBe('one')
  })
  it('ignores invalid and cross-origin audience hints', () => {
    browser('https://dashboard.example.test/login?experience=unknown&callbackURL=' + encodeURIComponent('https://other.example.test/overview?experience=platform'))
    expect(dashboardExperienceIntent()).toBeNull()
  })
})
