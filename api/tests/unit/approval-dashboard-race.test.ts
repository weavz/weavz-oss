import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import ts from 'typescript'
import { beforeAll, describe, expect, it, vi } from 'vitest'
function callback(file: string, name: string, context: Record<string, unknown>) {
  const source = readFileSync(new URL(`../../../dashboard/src/routes/_dashboard/${file}.tsx`, import.meta.url), 'utf8')
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let expression: ts.Expression | undefined
  function visit(node: ts.Node) {
    if (ts.isFunctionExpression(node) && node.name?.text === name) { expression = node; return }
    if (name === 'initializePolicyDraft' && ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('setBroadScopeConfirmation(false)')) { expression = node.arguments[0]; return }
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name && node.initializer) {
      expression = ts.isCallExpression(node.initializer) && node.initializer.expression.getText(ast) === 'useCallback' ? node.initializer.arguments[0] : node.initializer
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!expression) throw new Error(`Missing ${name}`)
  const compiled = ts.transpileModule(`(${expression.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.trim().replace(/;$/, '')
  return new Function(...Object.keys(context), `return ${compiled}`)(...Object.values(context)) as (...args: any[]) => any
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }
const flushEffects = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve() }
class ApiError extends Error {}
const setters = () => Object.fromEntries(['setDataScope', 'setLoadingMore', 'setDataError', 'setPolicies', 'setPendingCursor', 'setHistoryCursor', 'setDataLoading', 'setPolicyError'].map(name => [name, vi.fn()]))
describe('approval dashboard actual asynchronous callbacks', () => {
  it('does not replace a newly selected workspace with a late prior workspace response', async () => {
    const old = deferred<any>(); let visible: unknown[] = []
    const state = { current: 0 }
    const base = { ...setters(), authorityKey: 'fixture-user:fixture-org', dataRequestId: state, hasLoadedMore: { current: false }, ALL_WORKSPACES: 'all', readDashboardRouteCache: () => null, writeDashboardRouteCache: vi.fn(), approvalsDataCacheKey: (id: string) => id, setApprovals: (rows: unknown[]) => { visible = rows }, ApiError, toast: { error: vi.fn() } }
    const oldApi = { approvals: { list: () => old.promise }, approvalPolicies: { list: async () => ({ policies: [] }) } }
    const newApi = { approvals: { list: async ({ status }: any) => ({ approvals: [{ id: `new-${status}` }], nextCursor: null }) }, approvalPolicies: { list: async () => ({ policies: [] }) } }
    const pendingOld = callback('approvals', 'loadData', { ...base, api: oldApi, selectedWorkspaceId: 'old' })()
    await callback('approvals', 'loadData', { ...base, api: newApi, selectedWorkspaceId: 'new' })()
    old.resolve({ approvals: [{ id: 'old' }], nextCursor: 'old-cursor' }); await pendingOld
    expect(visible).toEqual([{ id: 'new-pending' }, { id: 'new-history' }])
  })
  it('ignores a late detail response after another request was opened', async () => {
    const old = deferred<any>(); const detailRequestId = { current: 0 }; let visible: any
    const refresh = callback('approvals', 'refreshApproval', { detailRequestId, setDetailError: vi.fn(), setDetailLoading: vi.fn(), setSelectedApproval: (row: any) => { visible = row }, api: { approvals: { get: (id: string) => id === 'old' ? old.promise : Promise.resolve({ approval: { id } }) } } })
    const pendingOld = refresh('old'); await refresh('new'); old.resolve({ approval: { id: 'old' } }); await pendingOld
    expect(visible.id).toBe('new')
  })
  it('does not apply a decision completion to a changed review scope', async () => {
    const request = deferred<any>(); const detailRequestId = { current: 1 }; const selected = vi.fn(); const loadData = vi.fn()
    const decide = callback('approvals', 'decide', { selectedApproval: { id: 'old', reviewAccess: { canDecide: true } }, deciding: false, detailLoading: false, detailError: null, detailRequestId, dataRequestId: { current: 1 }, setDeciding: vi.fn(), decisionReason: '', api: { approvals: { approve: () => request.promise } }, setSelectedApproval: selected, setApprovals: vi.fn(), loadData, ApiError, toast: { success: vi.fn(), error: vi.fn() }, refreshApproval: vi.fn() })
    const pending = decide('approve'); detailRequestId.current += 1; request.resolve({ approval: { id: 'old', status: 'approved' } }); await pending
    expect(selected).not.toHaveBeenCalled(); expect(loadData).not.toHaveBeenCalled()
  })
  it('does not issue a decision before reviewer authority is confirmed', async () => {
    const approve = vi.fn()
    const decide = callback('approvals', 'decide', { selectedApproval: { id: 'old' }, deciding: false, detailLoading: false, detailError: null, api: { approvals: { approve } } })
    await decide('approve'); expect(approve).not.toHaveBeenCalled()
  })
  it.each([['amount', 'abc'], ['amount', ''], ['', '500']])('does not silently remove an invalid amount condition: %s / %s', async (amountThresholdPath, amountThresholdValue) => {
    const error = vi.fn()
    const save = callback('approvals', 'save', { canManage: true, saving: false, policy: {}, advancedOpen: true, amountThresholdPath, amountThresholdValue, toast: { error } })
    await save()
    expect(error).toHaveBeenCalledWith('Enter a field path and numeric amount, or clear both threshold fields.')
  })
  it('does not restore saved inputs from a previous workspace', async () => {
    const old = deferred<any>(); const listRequestId = { current: 0 }; let visible: unknown[] = []
    const base = { authorityKey: 'fixture-user:fixture-org', listRequestId, readDashboardRouteCache: () => null, writeDashboardRouteCache: vi.fn(), partialsCacheKey: (id: string) => id, setPartials: (rows: unknown[]) => { visible = rows }, setPartialsLoading: vi.fn(), setPartialsError: vi.fn(), setPartialsWorkspaceId: vi.fn(), toast: { error: vi.fn() } }
    const pending = callback('partials', 'loadPartials', { ...base, selectedWorkspaceId: 'old', api: { partials: { list: () => old.promise } } })()
    await callback('partials', 'loadPartials', { ...base, selectedWorkspaceId: 'new', api: { partials: { list: async () => ({ partials: ['new'] }) } } })()
    old.resolve({ partials: ['old'] }); await pending
    // loadPartials starts an asynchronous chain and intentionally returns void.
    await Promise.resolve(); await Promise.resolve()
    expect(visible).toEqual(['new'])
  })
})

function setupContext() {
  return {
    setupCacheKey: 'org:setup', requestedWorkspaceId: 'requested', ALL_WORKSPACES: 'all', ApiError,
    workspaceScopeInitialized: { current: false },
    writeDashboardRouteCache: vi.fn(), setWorkspaces: vi.fn(), setSetupError: vi.fn(), setSetupLoading: vi.fn(),
    setSelectedWorkspaceId: vi.fn(), selectAvailableWorkspace: vi.fn(), toast: { error: vi.fn() },
  }
}

describe('approval setup and selected metadata recovery', () => {
  it('loads workspace setup while optional summary labels fail, without requesting full metadata', async () => {
    const workspace = deferred<any>()
    const setup = setupContext()
    const api = { workspaces: { list: vi.fn(() => workspace.promise) }, integrations: { summaries: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')), list: vi.fn() } }
    const setCatalogError = vi.fn(), setIntegrations = vi.fn()
    const stopSetup = callback('approvals', 'loadApprovalSetup', { ...setup, api })()
    const stopCatalog = callback('approvals', 'loadIntegrationCatalog', { api, setCatalogError, setIntegrations })()
    await flushEffects()
    expect(setCatalogError).toHaveBeenLastCalledWith(true)
    expect(setup.setSetupError).toHaveBeenCalledExactlyOnceWith(null)
    workspace.resolve({ workspaces: [{ id: 'workspace' }] })
    await flushEffects()
    expect(setup.setWorkspaces).toHaveBeenCalledExactlyOnceWith([{ id: 'workspace' }])
    expect(setup.setSetupLoading).toHaveBeenLastCalledWith(false)
    expect(api.integrations.list).not.toHaveBeenCalled()
    expect(api.workspaces.list.mock.calls[0][0]).toMatchObject({ cache: 'no-store', signal: expect.any(AbortSignal) })
    stopSetup(); stopCatalog()
  })

  it('retries failed setup in place and ignores a late previous organization response/cache write', async () => {
    const old = deferred<any>()
    const previous = setupContext(), current = setupContext()
    const oldStop = callback('approvals', 'loadApprovalSetup', { ...previous, api: { workspaces: { list: () => old.promise } } })()
    oldStop()
    const failedStop = callback('approvals', 'loadApprovalSetup', { ...current, api: { workspaces: { list: () => Promise.reject(new TypeError('Failed to fetch')) } } })()
    await flushEffects()
    expect(current.setSetupError).toHaveBeenLastCalledWith('Workspaces could not load. Try again.')
    failedStop()
    const stopRetry = callback('approvals', 'loadApprovalSetup', { ...current, api: { workspaces: { list: async () => ({ workspaces: ['new-org'] }) } } })()
    old.resolve({ workspaces: ['old-org'] })
    await flushEffects()
    expect(current.setWorkspaces).toHaveBeenCalledExactlyOnceWith(['new-org'])
    expect(current.setSetupError).toHaveBeenLastCalledWith(null)
    expect(previous.setWorkspaces).not.toHaveBeenCalled()
    expect(previous.writeDashboardRouteCache).not.toHaveBeenCalled()
    expect(previous.setSetupLoading).toHaveBeenCalledExactlyOnceWith(true)
    stopRetry()
  })

  it('preserves an explicit All selection when setup resolves or retries', async () => {
    let selected = 'all'
    const context = { ...setupContext(), requestedWorkspaceId: 'original-url-workspace', workspaceScopeInitialized: { current: true } }
    const stop = callback('approvals', 'loadApprovalSetup', {
      ...context, api: { workspaces: { list: async () => ({ workspaces: [{ id: 'original-url-workspace' }] }) } },
      selectAvailableWorkspace: (_rows: unknown, requested: string, fallback: string) => requested || fallback,
      setSelectedWorkspaceId: (update: (previous: string) => string) => { selected = update(selected) },
    })()
    await flushEffects()
    expect(selected).toBe('all')
    stop()
  })

  it('applies an initial requested workspace once, then preserves the current scope on refresh', async () => {
    let selected = 'all'
    const context = {
      ...setupContext(), api: { workspaces: { list: async () => ({ workspaces: [{ id: 'requested' }] }) } },
      selectAvailableWorkspace: (_rows: unknown, requested: string, fallback: string) => requested || fallback,
      setSelectedWorkspaceId: (update: (previous: string) => string) => { selected = update(selected) },
    }
    const stopFirst = callback('approvals', 'loadApprovalSetup', context)()
    await flushEffects()
    expect(selected).toBe('requested')
    stopFirst()
    selected = 'all'
    const stopRefresh = callback('approvals', 'loadApprovalSetup', context)()
    await flushEffects()
    expect(selected).toBe('all')
    stopRefresh()
  })

  it('cancels old workspace app choices before applying a delayed response', async () => {
    const old = deferred<any>(), visible = vi.fn(), errors = vi.fn()
    const context = { open: true, ALL_WORKSPACES: 'all', setDialogIntegrations: visible, setIntegrationChoicesError: errors }
    const stopOld = callback('approvals', 'loadIntegrationChoices', { ...context, workspaceId: 'old', api: { workspaceIntegrations: { list: () => old.promise } } })()
    stopOld()
    const stopNew = callback('approvals', 'loadIntegrationChoices', { ...context, workspaceId: 'new', api: { workspaceIntegrations: { list: async () => ({ integrations: [{ id: 'new-app' }] }) } } })()
    old.resolve({ integrations: [{ id: 'old-app' }] })
    await flushEffects()
    expect(visible).toHaveBeenLastCalledWith({ workspaceId: 'new', integrations: [{ id: 'new-app' }] })
    expect(visible.mock.calls.some(([value]) => value?.workspaceId === 'old')).toBe(false)
    stopNew()
  })

  it('fetches only selected app detail, ignores delayed prior selections, and retries without changing the draft', async () => {
    const old = deferred<any>(), visible = vi.fn()
    const api = { integrations: { get: vi.fn((name: string) => name === 'old' ? old.promise : Promise.resolve({ integration: { name, actions: { send: { displayName: 'Send' } } } })) } }
    const context = { open: true, api, setActionMetadata: visible }
    const stopOld = callback('approvals', 'loadActionMetadata', { ...context, actionMetadataKey: 'old-scope', selectedIntegrationInstance: { integrationName: 'old' } })()
    stopOld()
    const stopNew = callback('approvals', 'loadActionMetadata', { ...context, actionMetadataKey: 'new-scope', selectedIntegrationInstance: { integrationName: 'new' } })()
    old.resolve({ integration: { name: 'old', actions: { delete: {} } } })
    await flushEffects()
    expect(visible).toHaveBeenLastCalledWith({ key: 'new-scope', integration: { name: 'new', actions: { send: { displayName: 'Send' } } } })
    expect(visible.mock.calls.some(([value]) => value?.key === 'old-scope')).toBe(false)
    expect(api.integrations.get.mock.calls.map(([name]) => name)).toEqual(['old', 'new'])
    expect(api.integrations.get.mock.calls[0][1].signal.aborted).toBe(true)
    stopNew()

    const failed = callback('approvals', 'loadActionMetadata', { ...context, api: { integrations: { get: () => Promise.reject(new Error('offline')) } }, actionMetadataKey: 'retry', selectedIntegrationInstance: { integrationName: 'new' } })()
    await flushEffects()
    expect(visible).toHaveBeenLastCalledWith({ key: 'retry', error: true })
    failed()
    const stopRetry = callback('approvals', 'loadActionMetadata', { ...context, actionMetadataKey: 'retry', selectedIntegrationInstance: { integrationName: 'new' } })()
    await flushEffects()
    expect(visible).toHaveBeenLastCalledWith(expect.objectContaining({ key: 'retry', integration: expect.objectContaining({ name: 'new' }) }))
    stopRetry()
  })

  it('does not apply metadata after the dialog closes or request detail before an alias is selected', async () => {
    const pending = deferred<any>(), visible = vi.fn(), get = vi.fn(() => pending.promise)
    const context = { api: { integrations: { get } }, setActionMetadata: visible, actionMetadataKey: 'scope', selectedIntegrationInstance: { integrationName: 'app' } }
    const stop = callback('approvals', 'loadActionMetadata', { ...context, open: true })()
    stop()
    callback('approvals', 'loadActionMetadata', { ...context, open: false })()
    callback('approvals', 'loadActionMetadata', { ...context, open: true, selectedIntegrationInstance: undefined })()
    pending.resolve({ integration: { name: 'app' } })
    await flushEffects()
    expect(get).toHaveBeenCalledTimes(1)
    expect(visible.mock.calls.every(([value]) => value === null)).toBe(true)
  })

  it('hides prior workspace aliases and action metadata in the render before cleanup runs', () => {
    const available = callback('approvals', 'availableWorkspaceIntegrations', { workspaceId: 'new', ALL_WORKSPACES: 'all', dialogIntegrations: { workspaceId: 'old', integrations: [{ id: 'old-alias' }] } })
    expect(available).toEqual([])
    const detail = callback('approvals', 'selectedIntegration', { actionMetadataKey: 'new-scope', actionMetadata: { key: 'old-scope', integration: { actions: { remove: {} } } } })
    expect(detail).toBeUndefined()
  })
})

describe('approval detail actual React markup with summary metadata', () => {
  let renderPanel: (integration?: { name: string; displayName: string; logoUrl: string }) => string
  beforeAll(async () => {
    const dashboard = new URL('../../../dashboard/', import.meta.url).pathname
    const output = await build({
      stdin: { contents: `import { createElement } from 'react'; import { renderToStaticMarkup } from 'react-dom/server'; import { ApprovalDetailPanel } from './src/components/approvals/approval-detail-panel'; export function renderPanel(approval, integration) { return renderToStaticMarkup(createElement(ApprovalDetailPanel, { approval, integration, reason: '', onReasonChange() {}, onApprove() {} })); }`, resolveDir: dashboard, loader: 'tsx' },
      alias: { '@': `${dashboard}src` }, bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic', logLevel: 'silent',
    })
    const fixture = { exports: {} as { renderPanel: (approval: unknown, integration: unknown) => string } }
    new Function('require', 'exports', 'module', output.outputFiles[0].text)(createRequire(`${dashboard}package.json`), fixture.exports, fixture)
    const approval = { id: 'approval-fixture', status: 'pending', source: 'rest', integrationName: 'mail', integrationAlias: 'support_mail', actionName: 'send', createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(), riskReasons: [], partialIds: [], enforcedKeys: [], approverSpec: [], inputPreview: { json: { subject: 'Fixture', access_token: 'fixture-secret' } } }
    renderPanel = integration => fixture.exports.renderPanel(approval, integration)
  })

  it('renders the summary label without full action/auth metadata and preserves redaction and review authority', () => {
    const markup = renderPanel({ name: 'mail', displayName: 'Mail fixture', logoUrl: '' })
    expect(markup).toContain('Mail fixture · send')
    expect(markup).toContain('[REDACTED]')
    expect(markup).not.toContain('fixture-secret')
    expect(markup).toContain('Checking reviewer access')
    expect(markup).not.toMatch(/>Approve<\/button>/)
  })

  it('renders alias and action fallback while optional catalog labels are unavailable', () => {
    expect(renderPanel()).toContain('support_mail · send')
  })
})

function editorInitialization() {
 const values:Record<string,unknown>={}
 const names=['TemplateId','Name','Description','WorkspaceId','Sources','SelectedWorkspaceIntegrationId','SelectedActionName','ApproverRoles','Decision','TimeoutSeconds','DefaultOnTimeout','ApprovalAccessMode','Enabled','ConnectionStrategies','EndUserMode','RiskMode','Priority','ActionCategories','AmountThresholdPath','AmountThresholdValue','RecipientAllowlist','RecipientDenylist','DomainAllowlist','DomainDenylist','StoragePathPrefixes','WebhookApproverUrl','AdvancedOpen','BroadScopeConfirmation']
 const context:Record<string,unknown>={open:true,policy:null,selectedWorkspaceId:'all',ALL_WORKSPACES:'all',ANY_INTEGRATION:'any',ANY_ACTION:'any',SOURCE_OPTIONS:[],editorInitialization:{current:null},scopeChosen:{current:false}}
 for(const name of names)context['set'+name]=(value:unknown)=>{values[name]=value}
 return{values,context}
}
describe('Approval editor lifecycle and fresh authority',()=>{
 it('does not reset a typed draft when late parent workspace selection arrives',async()=>{
  const fixture=editorInitialization();await callback('approvals','initializePolicyDraft',fixture.context)()
  Object.assign(fixture.values,{Name:'Keep this draft',Description:'Keep this description',AdvancedOpen:true,AmountThresholdPath:'amount',AmountThresholdValue:'500'})
  await callback('approvals','initializePolicyDraft',{...fixture.context,selectedWorkspaceId:'late-workspace'})()
  expect(fixture.values).toMatchObject({Name:'Keep this draft',Description:'Keep this description',AdvancedOpen:true,AmountThresholdPath:'amount',AmountThresholdValue:'500',WorkspaceId:'late-workspace'})
 })
 it('does not replace an explicit user scope with a late parent selection',async()=>{
  const fixture=editorInitialization();await callback('approvals','initializePolicyDraft',fixture.context)()
  ;(fixture.context.scopeChosen as {current:boolean}).current=true
  Object.assign(fixture.values,{WorkspaceId:'chosen-workspace',SelectedWorkspaceIntegrationId:'chosen-app',SelectedActionName:'put',AdvancedOpen:true,Name:'Chosen scope'})
  await callback('approvals','initializePolicyDraft',{...fixture.context,selectedWorkspaceId:'late-workspace'})()
  expect(fixture.values).toMatchObject({WorkspaceId:'chosen-workspace',SelectedWorkspaceIntegrationId:'chosen-app',SelectedActionName:'put',AdvancedOpen:true,Name:'Chosen scope'})
 })
 it('reinitializes on an explicit reopen or a new server policy revision',async()=>{
  const fixture=editorInitialization();await callback('approvals','initializePolicyDraft',fixture.context)()
  fixture.values.Name='Previous open draft'
  await callback('approvals','initializePolicyDraft',{...fixture.context,open:false})()
  await callback('approvals','initializePolicyDraft',fixture.context)()
  expect(fixture.values.Name).toBe('')
  const policy={id:'rule',updatedAt:'old-revision',name:'Server rule',description:'Server description',workspaceId:'server-workspace',sources:[],workspaceIntegrationIds:[],actionNames:[],approvers:[],decision:'require_approval',timeoutSeconds:3600,defaultOnTimeout:'reject',approvalAccessMode:'dashboard_only',enabled:true,connectionStrategies:[],endUserMode:'any',riskMode:'always',priority:100,rules:{}}
  const context={...fixture.context,policy,hasRules:()=>false}
  await callback('approvals','initializePolicyDraft',context)();fixture.values.Name='Local policy draft'
  await callback('approvals','initializePolicyDraft',{...context,policy:{...policy},selectedWorkspaceId:'late-parent'})()
  expect(fixture.values.Name).toBe('Local policy draft')
  await callback('approvals','initializePolicyDraft',{...context,policy:{...policy,name:'Revised server rule',updatedAt:'new-revision'}})()
  expect(fixture.values.Name).toBe('Revised server rule')
 })
 it.each([{canManage:false,saving:false},{canManage:true,saving:true}])('does not submit without current edit authority or during a pending save: %o',async state=>{
  const create=vi.fn(),update=vi.fn()
  const save=callback('approvals','save',{...state,api:{approvalPolicies:{create,update}}})
  await save();expect(create).not.toHaveBeenCalled();expect(update).not.toHaveBeenCalled()
 })
})
