import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import ts from 'typescript'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { savedInputEditorPatch } from '../../../dashboard/src/lib/saved-input-editor'
import { selectAvailableWorkspace } from '../../../dashboard/src/lib/dashboard-workspaces'

function actual(name: string, context: Record<string, unknown> = {}) {
  const source = readFileSync(new URL('../../../dashboard/src/routes/_dashboard/partials.tsx', import.meta.url), 'utf8')
  const ast = ts.createSourceFile('partials.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let expression: ts.Node | undefined
  function visit(node: ts.Node) {
    if ((ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) && node.name?.text === name) { expression = node; return }
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name && node.initializer) {
      expression = ts.isCallExpression(node.initializer) && node.initializer.expression.getText(ast) === 'useCallback' ? node.initializer.arguments[0] : node.initializer
      return
    }
    // Also exercise the original all-or-nothing setup before the recovery change.
    if (name === 'loadSavedInputSetup' && ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('Failed to load saved input setup')) expression = node.arguments[0]
    ts.forEachChild(node, visit)
  }
  visit(ast)
  if (!expression) throw new Error(`Missing actual partials callback/expression: ${name}`)
  const compiled = ts.transpileModule(`(${expression.getText(ast)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText.trim().replace(/;$/, '')
  return new Function(...Object.keys(context), `return ${compiled}`)(...Object.values(context)) as any
}
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (reason: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const flush = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve() }
const alias = (id = 'support-mail', integrationName = 'mail', workspaceId = 'workspace') => ({ id, workspaceId, integrationName, alias: id, displayName: '', enabledActions: null, connectionStrategy: 'fixed', connectionExternalId: 'connection-fixture', connectionStatus: 'ACTIVE' })
const summary = { name: 'mail', displayName: 'Mail', actionCount: 2, triggerCount: 1 }
const schema = { name: 'mail', displayName: 'Mail', auth: { type: 'API_KEY', props: { token: { type: 'SECRET_TEXT' } } }, actions: { send: { name: 'send', displayName: 'Send', props: { recipient: { type: 'SHORT_TEXT', displayName: 'Recipient' } } }, remove: { name: 'remove', displayName: 'Remove', props: { destructive: { type: 'CHECKBOX' } } } }, triggers: { inbox: { name: 'inbox', displayName: 'Inbox', props: { cursor: { type: 'SHORT_TEXT', displayName: 'Cursor' } } } } }
const operationHelpers = () => ({ getEnabledActions: actual('getEnabledActions', { sortActions: actual('sortActions') }), sortActions: actual('sortActions'), sortTriggers: actual('sortTriggers') })
const setupContext = () => ({ setupCacheKey: 'org:setup', setWorkspaces: vi.fn(), setLoading: vi.fn(), setSetupError: vi.fn(), writeDashboardRouteCache: vi.fn(), setSelectedWorkspaceId: vi.fn(), getWorkspaceIdFromUrl: () => '', selectAvailableWorkspace })
const listContext = () => ({ authorityKey: 'org', selectedWorkspaceId: 'workspace', listRequestId: { current: 0 }, readDashboardRouteCache: () => null, writeDashboardRouteCache: vi.fn(), partialsCacheKey: (id: string) => id, setPartials: vi.fn(), setPartialsLoading: vi.fn(), setPartialsWorkspaceId: vi.fn(), setPartialsError: vi.fn() })
const appsContext = () => ({ authorityKey: 'org', selectedWorkspaceId: 'workspace', appsWorkspaceId: 'workspace', readDashboardRouteCache: () => null, writeDashboardRouteCache: vi.fn(), partialsWorkspaceIntegrationsCacheKey: (id: string) => id, setAppsWorkspaceId: vi.fn(), setAppsError: vi.fn(), setWorkspaceIntegrations: vi.fn(), setWorkspaceIntegrationsLoading: vi.fn() })

describe('saved input summary setup', () => {
  it('keeps configured aliases selectable when the catalog contains summaries or omits a retired app', () => {
    const options = actual('getPartialTargetOptions', operationHelpers())([alias(), alias('legacy', 'retired-mail')], new Map([['mail', summary]]))
    expect(options.map((option: any) => option.id).sort()).toEqual(['legacy', 'support-mail'])
    expect(options.find((option: any) => option.id === 'support-mail').displayName).toBe('Mail')
    expect(options.find((option: any) => option.id === 'legacy').workspaceIntegration.integrationName).toBe('retired-mail')
  })

  it('does not wait for optional labels and ignores catalog results after an organization unmount', async () => {
    const pending = deferred<any>(), setIntegrations = vi.fn(), setCatalogError = vi.fn()
    const summaries = vi.fn(() => pending.promise), list = vi.fn()
    const stop = actual('loadSavedInputCatalog', { api: { integrations: { summaries, list } }, setIntegrations, setCatalogError })()
    stop()
    pending.resolve({ integrations: [summary] })
    await flush()
    expect(setIntegrations).not.toHaveBeenCalled()
    expect(setCatalogError).toHaveBeenCalledExactlyOnceWith(false)
    expect(list).not.toHaveBeenCalled()
    expect(summaries.mock.calls[0][0].signal.aborted).toBe(true)
  })

  it('preserves the current workspace on setup retry and ignores a canceled prior organization response', async () => {
    const old = deferred<any>(), previous = setupContext(), current = setupContext()
    const stopOld = actual('loadSavedInputSetup', { ...previous, api: { workspaces: { list: () => old.promise } } })()
    stopOld()
    let selected = 'chosen'
    const stopCurrent = actual('loadSavedInputSetup', {
      ...current, getWorkspaceIdFromUrl: () => 'old-url', setSelectedWorkspaceId: (update: (value: string) => string) => { selected = update(selected) },
      api: { workspaces: { list: async () => ({ workspaces: [{ id: 'old-url' }, { id: 'chosen' }] }) } },
    })()
    old.resolve({ workspaces: [{ id: 'previous-org' }] })
    await flush()
    expect(selected).toBe('chosen')
    expect(previous.writeDashboardRouteCache).not.toHaveBeenCalled()
    expect(previous.setWorkspaces).not.toHaveBeenCalled()
    stopCurrent()
  })

  it('loads workspaces independently when optional catalog metadata fails', async () => {
    const setWorkspaces = vi.fn(), setLoading = vi.fn()
    const api = { workspaces: { list: async () => ({ workspaces: [{ id: 'workspace' }] }) }, integrations: { list: () => Promise.reject(new Error('catalog unavailable')) } }
    const stop = actual('loadSavedInputSetup', { api, setupCacheKey: 'org:setup', writeDashboardRouteCache: vi.fn(), setWorkspaces, setIntegrations: vi.fn(), setSelectedWorkspaceId: vi.fn(), setLoading, setSetupError: vi.fn(), getWorkspaceIdFromUrl: () => '', selectAvailableWorkspace: vi.fn(), toast: { error: vi.fn() } })()
    await flush()
    expect(setWorkspaces).toHaveBeenCalledExactlyOnceWith([{ id: 'workspace' }])
    expect(setLoading).toHaveBeenLastCalledWith(false)
    stop()
  })

  it('does not present a failed saved-input list as an empty successful list', async () => {
    const setPartialsError = vi.fn()
    actual('loadPartials', { authorityKey: 'org', selectedWorkspaceId: 'workspace', listRequestId: { current: 0 }, readDashboardRouteCache: () => null, partialsCacheKey: () => 'list', setPartials: vi.fn(), setPartialsLoading: vi.fn(), setPartialsWorkspaceId: vi.fn(), setPartialsError, api: { partials: { list: () => Promise.reject(new Error('offline')) } }, toast: { error: vi.fn() } })()
    await flush()
    expect(setPartialsError).toHaveBeenLastCalledWith(expect.objectContaining({ workspaceId: 'workspace' }))
  })

  it('keeps loaded rows when an explicit list retry fails and uses the selected scope', async () => {
    const context = listContext(), list = vi.fn().mockRejectedValue(new Error('offline'))
    actual('loadPartials', { ...context, api: { partials: { list } } })({ force: true })
    await flush()
    expect(context.setPartials).not.toHaveBeenCalled()
    expect(list).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'workspace' })
    expect(context.setPartialsError).toHaveBeenLastCalledWith({ workspaceId: 'workspace', message: 'Saved inputs could not load. Try again.' })
  })

  it('ignores delayed list rows/errors/cache writes after the selected workspace changes', async () => {
    const old = deferred<any>(), context = listContext()
    actual('loadPartials', { ...context, selectedWorkspaceId: 'old', api: { partials: { list: () => old.promise } } })()
    actual('loadPartials', { ...context, selectedWorkspaceId: 'new', api: { partials: { list: async () => ({ partials: ['new'] }) } } })()
    await flush()
    old.resolve({ partials: ['old'] })
    await flush()
    expect(context.setPartials).toHaveBeenLastCalledWith(['new'])
    expect(context.writeDashboardRouteCache).toHaveBeenCalledExactlyOnceWith('new', { partials: ['new'] })
  })

  it('retains current aliases during failed app retry, while canceling old workspace writes', async () => {
    const old = deferred<any>(), previous = appsContext(), current = appsContext()
    const stopOld = actual('loadWorkspaceApps', { ...previous, api: { workspaceIntegrations: { list: () => old.promise } } })()
    stopOld()
    const stopCurrent = actual('loadWorkspaceApps', { ...current, api: { workspaceIntegrations: { list: () => Promise.reject(new Error('offline')) } } })()
    old.resolve({ integrations: [alias('old')] })
    await flush()
    expect(current.setWorkspaceIntegrations).not.toHaveBeenCalled()
    expect(current.setAppsError).toHaveBeenLastCalledWith(expect.objectContaining({ workspaceId: 'workspace' }))
    expect(previous.writeDashboardRouteCache).not.toHaveBeenCalled()
    expect(previous.setWorkspaceIntegrations).not.toHaveBeenCalled()
    stopCurrent()
  })

  it('hides old aliases and list rows before the workspace effects run', () => {
    expect(actual('currentWorkspaceIntegrations', { appsWorkspaceId: 'old', selectedWorkspaceId: 'new', workspaceIntegrations: [alias('old')] })).toEqual([])
    expect(actual('filtered', { partialsWorkspaceId: 'old', selectedWorkspaceId: 'new', partials: [{ integrationName: 'mail' }], integrationMap: new Map(), integrationFilter: '', defaultsOnly: false })).toEqual([])
  })
})

describe('saved input selected integration schemas', () => {
  it('loads just the selected retired app and cancels stale detail before it can replace a new alias', async () => {
    const old = deferred<any>(), setMetadata = vi.fn()
    const get = vi.fn((name: string) => name === 'retired-mail' ? old.promise : Promise.resolve({ integration: { name: 'mail', actions: {}, triggers: {} } }))
    const base = { open: true, draftReady: true, api: { integrations: { get } }, setMetadata }
    const stopOld = actual('loadSelectedMetadata', { ...base, integrationName: 'retired-mail', metadataKey: 'old-org:old-alias' })()
    stopOld()
    const stopNew = actual('loadSelectedMetadata', { ...base, integrationName: 'mail', metadataKey: 'new-org:new-alias' })()
    old.resolve({ integration: { name: 'retired-mail' } })
    await flush()
    expect(setMetadata).toHaveBeenLastCalledWith({ key: 'new-org:new-alias', integration: { name: 'mail', actions: {}, triggers: {} } })
    expect(get.mock.calls.map(([name]) => name)).toEqual(['retired-mail', 'mail'])
    expect(get.mock.calls[0][1].signal.aborted).toBe(true)
    stopNew()
  })

  it('hides metadata for a previous alias before effect cleanup', () => {
    expect(actual('selectedIntegration', { metadataKey: 'new-alias', metadata: { key: 'old-alias', integration: { name: 'mail' } } })).toBeUndefined()
  })

  it('uses a key containing identity, workspace, alias and saved-item identity, and waits for initialized matching scope', () => {
    const base = { authorityKey: 'user:org', workspaceId: 'workspace', selectedTarget: { id: 'alias', workspaceIntegration: { alias: 'support-mail' } }, partial: { id: 'partial' }, selectedWorkspaceIntegrationId: 'alias', integrationName: 'mail', draftReady: true }
    const key = actual('metadataKey', base)
    for (const change of [{ authorityKey: 'other:org' }, { workspaceId: 'other' }, { selectedTarget: { id: 'other', workspaceIntegration: { alias: 'support-mail' } } }, { selectedTarget: { id: 'alias', workspaceIntegration: { alias: 'renamed-mail' } } }, { partial: { id: 'other' } }, { integrationName: 'other' }, { draftReady: false }]) expect(actual('metadataKey', { ...base, ...change })).not.toBe(key)
    expect(actual('draftReady', { open: true, editorInitialization: { current: null }, partial: undefined, workspaceId: 'workspace', defaultWorkspaceId: 'workspace' })).toBe(false)
    expect(actual('draftReady', { open: true, editorInitialization: { current: 'new' }, partial: undefined, workspaceId: 'old', defaultWorkspaceId: 'new' })).toBe(false)
  })

  it.each([{ open: false, draftReady: true, integrationName: 'mail' }, { open: true, draftReady: false, integrationName: 'mail' }, { open: true, draftReady: true, integrationName: '' }])('does not fetch unselected, uninitialized or closed app details: %o', state => {
    const get = vi.fn()
    actual('loadSelectedMetadata', { ...state, setMetadata: vi.fn(), api: { integrations: { get } } })()
    expect(get).not.toHaveBeenCalled()
  })

  it('keeps metadata failure scoped and retries only that app without accessing authored draft setters', async () => {
    const setMetadata = vi.fn(), get = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ integration: schema })
    const context = { open: true, draftReady: true, integrationName: 'mail', metadataKey: 'scope', api: { integrations: { get } }, setMetadata }
    const stopFailure = actual('loadSelectedMetadata', context)()
    await flush()
    expect(setMetadata).toHaveBeenLastCalledWith({ key: 'scope', error: true })
    stopFailure()
    const stopRetry = actual('loadSelectedMetadata', context)()
    await flush()
    expect(setMetadata).toHaveBeenLastCalledWith({ key: 'scope', integration: schema })
    expect(get.mock.calls.map(([name]) => name)).toEqual(['mail', 'mail'])
    stopRetry()
  })

  it('keeps enabled action, trigger, shared-field and authentication props from the selected schema only', () => {
    const context = { ...operationHelpers(), selectedIntegration: schema, selectedTarget: { workspaceIntegration: { ...alias(), enabledActions: ['send'] } } }
    const actions = actual('availableActions', context), triggers = actual('availableTriggers', context)
    expect(actions.map(([name]: any) => name)).toEqual(['send'])
    expect(triggers.map(([name]: any) => name)).toEqual(['inbox'])
    expect(actual('getSharedPropertyOptions')(actions, triggers).map((field: any) => field.key).sort()).toEqual(['cursor', 'recipient'])
    expect(actual('integrationRequiresAuth', { selectedIntegration: schema })).toBe(true)
    expect(actual('integrationRequiresAuth', { selectedIntegration: undefined })).toBe(false)
    expect(actual('availableActions', { ...context, selectedIntegration: undefined })).toEqual([])
  })

  it('keeps unknown values, locks, default flag and immutable bindings on an edit without metadata', async () => {
    const partial = { id: 'saved', workspaceId: 'workspace', workspaceIntegrationId: 'retired-alias', integrationAlias: 'retired', integrationName: 'retired-mail', actionName: 'legacy-send', name: 'Before', description: null, values: { retired: null, empty: [], zero: 0, enabled: false, secret: 'fixture' }, enforcedKeys: ['retired', 'secret'], isDefault: true }
    const update = vi.fn(async () => ({ partial })), close = vi.fn()
    await actual('handleSubmit', { canManage: true, canSubmit: true, saving: false, draftGeneration: { current: 1 }, isEdit: true, partial, name: 'After', description: '', values: { ...partial.values }, enforcedKeys: new Set(partial.enforcedKeys), isDefault: true, savedInputEditorPatch, setSaving: vi.fn(), api: { partials: { update } }, toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() }, onOpenChange: close, onSaved: vi.fn() })({ preventDefault() {} })
    expect(update).toHaveBeenCalledExactlyOnceWith('saved', { name: 'After' })
    expect(close).toHaveBeenCalledWith(false)
  })

  it.each([{ canManage: false, saving: false, canSubmit: true }, { canManage: true, saving: true, canSubmit: true }, { canManage: true, saving: false, canSubmit: false }])('does not submit without fresh manager authority or valid ready scope: %o', async state => {
    const update = vi.fn(), create = vi.fn()
    await actual('handleSubmit', { ...state, api: { partials: { update, create } } })({ preventDefault() {} })
    expect(update).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled()
  })

  it('blocks a newly opened edit before initialization while permitting an initialized metadata-unavailable edit', () => {
    const context = { canManage: true, name: 'Draft', integrationName: 'retired-app', workspaceId: 'workspace', hasConfiguredTarget: true, hasOperationScope: true, isEdit: true }
    expect(actual('canSubmit', { ...context, draftReady: false })).toBe(false)
    expect(actual('canSubmit', { ...context, draftReady: true })).toBe(true)
  })

  it.each(['resolve', 'reject'])('does not close a new draft or reload the old workspace after an obsolete save %s', async outcome => {
    const pending = deferred<any>(), draftGeneration = { current: 0 }, onSaved = vi.fn(), onOpenChange = vi.fn(), setSaving = vi.fn()
    const stopOldScope = actual('trackPartialDraftScope', { draftGeneration, setSaving })()
    const toast = { success: vi.fn(), error: vi.fn() }
    const partial = { id: 'old', name: 'Before', description: null, values: { kept: 0 }, enforcedKeys: [], isDefault: false }
    const save = actual('handleSubmit', { canManage: true, canSubmit: true, saving: false, draftGeneration, isEdit: true, partial, name: 'After', description: '', values: { kept: 0 }, enforcedKeys: new Set(), isDefault: false, savedInputEditorPatch, setSaving, api: { partials: { update: () => pending.promise } }, toast, onSaved, onOpenChange })({ preventDefault() {} })
    stopOldScope()
    const stopNewScope = actual('trackPartialDraftScope', { draftGeneration, setSaving })()
    setSaving.mockClear()
    if (outcome === 'resolve') pending.resolve({ partial })
    else pending.reject(new Error('stale failure'))
    await save
    expect(onSaved).not.toHaveBeenCalled(); expect(onOpenChange).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled(); expect(toast.error).not.toHaveBeenCalled()
    expect(setSaving).not.toHaveBeenCalled()
    stopNewScope()
  })
})

function draftFixture(partial?: Record<string, unknown>) {
  const values: Record<string, any> = {}
  const context: Record<string, any> = { open: true, partial, editorInitialization: { current: null }, targetChosen: { current: false }, operationChosen: { current: false }, defaultWorkspaceId: 'workspace', defaultWorkspaceIntegrationId: '', workspaceIntegrations: [], targetOptions: [], integrationMap: new Map() }
  for (const name of ['WorkspaceId', 'SelectedWorkspaceIntegrationId', 'ScopeType', 'ActionName', 'TriggerName', 'Name', 'NameManuallyEdited', 'Description', 'IsDefault', 'Values', 'EnforcedKeys', 'AdvancedOpen']) context[`set${name}`] = (value: any) => { values[name] = typeof value === 'function' ? value(values[name]) : value }
  return { values, context }
}
describe('saved input editor initialization', () => {
  it('preserves a typed draft, values, locks and opt-in flag across late labels/workspace metadata', () => {
    const fixture = draftFixture()
    actual('initializePartialDraft', fixture.context)()
    Object.assign(fixture.values, { Name: 'Authored name', Description: 'Authored description', Values: { custom: 0 }, EnforcedKeys: new Set(['custom']), IsDefault: true, ActionName: 'chosen', ScopeType: 'action' })
    actual('initializePartialDraft', { ...fixture.context, defaultWorkspaceId: 'late-workspace', targetOptions: [{ workspaceIntegration: alias() }], integrationMap: new Map([['mail', summary]]) })()
    expect(fixture.values).toMatchObject({ Name: 'Authored name', Description: 'Authored description', Values: { custom: 0 }, IsDefault: true, ActionName: 'chosen', ScopeType: 'action', WorkspaceId: 'workspace' })
    expect([...fixture.values.EnforcedKeys]).toEqual(['custom'])
  })

  it('initializes retired bindings and unknown values exactly, then resets only on an explicit reopen', () => {
    const partial = { id: 'legacy', workspaceId: 'workspace', workspaceIntegrationId: 'retired-id', integrationName: 'retired-app', integrationAlias: 'retired-alias', actionName: 'legacy-action', name: 'Stored', values: { custom: null, zero: 0, empty: [] }, enforcedKeys: ['custom'], isDefault: true }
    const fixture = draftFixture(partial)
    actual('initializePartialDraft', fixture.context)()
    expect(fixture.values).toMatchObject({ SelectedWorkspaceIntegrationId: 'retired-id', ActionName: 'legacy-action', Values: partial.values, IsDefault: true })
    fixture.values.Name = 'Local edit'
    actual('initializePartialDraft', fixture.context)()
    expect(fixture.values.Name).toBe('Local edit')
    actual('initializePartialDraft', { ...fixture.context, open: false })()
    actual('initializePartialDraft', fixture.context)()
    expect(fixture.values.Name).toBe('Stored')
  })

  it('initializes a sole trigger once while preserving authored name, values, locks and defaults on retry', () => {
    const fixture = draftFixture()
    const context = { ...fixture.context, isEdit: false, selectedIntegration: schema, selectedTarget: { id: 'alias' }, availableActions: [], availableTriggers: Object.entries(schema.triggers), nameManuallyEdited: true, getDefaultPartialName: actual('getDefaultPartialName') }
    Object.assign(fixture.values, { Name: 'Keep name', Values: { custom: false }, EnforcedKeys: new Set(['custom']), IsDefault: false })
    actual('initializeTargetOperation', context)()
    expect(fixture.values).toMatchObject({ ScopeType: 'trigger', TriggerName: 'inbox', Name: 'Keep name', Values: { custom: false }, IsDefault: false })
    fixture.values.TriggerName = 'chosen-trigger'
    actual('initializeTargetOperation', { ...context, availableActions: Object.entries(schema.actions), availableTriggers: [] })()
    expect(fixture.values.TriggerName).toBe('chosen-trigger')
    expect([...fixture.values.EnforcedKeys]).toEqual(['custom'])
  })

  it('never enables automatic application or seeds saved values for a new draft', () => {
    const fixture = draftFixture()
    actual('initializePartialDraft', fixture.context)()
    expect(fixture.values.IsDefault).toBe(false)
    expect(fixture.values.Values).toEqual({})
    expect([...fixture.values.EnforcedKeys]).toEqual([])
  })
})

describe('saved input actual React markup', () => {
  let renderPage: (role: string) => string
  let renderNotice: () => string
  let renderTargets: () => string
  let renderShared: () => string
  beforeAll(async () => {
    const dashboard = new URL('../../../dashboard/', import.meta.url).pathname
    const routeFile = `${dashboard}src/routes/_dashboard/partials.tsx`
    const output = await build({
      stdin: { contents: `
        import { createElement } from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import { ScopedPartialsPage, SavedInputLoadNotice, PartialTargetCombobox, SharedFieldsBuilder, getPartialTargetOptions } from './src/routes/_dashboard/partials';
        import { DashboardAuthorityContext } from './src/lib/dashboard-authority';
        import { RouterProvider, createRouter, createRootRoute, createFileRoute, Outlet } from './src/lib/router-shim';
        import { setDashboardRouteCacheScope, clearDashboardRouteCache, writeDashboardRouteCache } from './src/lib/dashboard-route-cache';
        export function renderPage(role) {
          setDashboardRouteCacheScope('fixture'); clearDashboardRouteCache();
          writeDashboardRouteCache(JSON.stringify(['partials:setup:v2', 'authority']), { workspaces: [{ id: 'workspace', name: 'Fixture workspace' }] });
          writeDashboardRouteCache(JSON.stringify(['partials:list', 'authority', 'workspace']), { partials: [{ id: 'saved', workspaceId: 'workspace', name: 'Stored preset', integrationName: 'retired-mail', integrationAlias: 'legacy-alias', actionName: 'legacy-send', isDefault: true, enforcedKeys: ['unknown'], createdAt: new Date().toISOString() }] });
          writeDashboardRouteCache(JSON.stringify(['partials:workspace-integrations', 'authority', 'workspace']), { workspaceIntegrations: [{ id: 'legacy-id', workspaceId: 'workspace', integrationName: 'retired-mail', alias: 'legacy-alias' }] });
          const page = createFileRoute('/')({ component: () => createElement(DashboardAuthorityContext.Provider, { value: role }, createElement(ScopedPartialsPage, { authorityKey: 'authority' })) }).update({ path: '/' });
          const root = createRootRoute({ component: Outlet })._addFileChildren({ page });
          return renderToStaticMarkup(createElement(RouterProvider, { router: createRouter({ routeTree: root }) }));
        }
        export function renderNotice() { return renderToStaticMarkup(createElement(SavedInputLoadNotice, { message: 'Saved inputs could not load. Try again.', onRetry() {} })); }
        export function renderTargets() { return renderToStaticMarkup(createElement(PartialTargetCombobox, { value: 'legacy', options: getPartialTargetOptions([{ id: 'legacy', integrationName: 'retired-mail', alias: 'legacy-alias' }], new Map()), placeholder: 'Choose', onChange() {} })); }
        export function renderShared() { return renderToStaticMarkup(createElement(SharedFieldsBuilder, { fields: [{ key: 'channel', prop: { type: 'SHORT_TEXT', displayName: 'Channel' }, operations: [{ type: 'action', name: 'send' }] }], values: { channel: 'support' }, integrationName: 'mail', workspaceId: 'workspace', workspaceIntegrationId: 'support-mail', integrationAlias: 'support_mail', applyDefaultPartials: false, onAdd() {}, onRemove() {}, onChange() {} })); }
      `, resolveDir: dashboard, loader: 'tsx' },
      alias: { '@': `${dashboard}src`, '@tanstack/react-router': `${dashboard}src/lib/router-shim.tsx` },
      plugins: [{ name: 'expose-actual-local-components', setup(plugin) { plugin.onLoad({ filter: /routes\/_dashboard\/partials\.tsx$/ }, () => ({ contents: `${readFileSync(routeFile, 'utf8')}\nexport { ScopedPartialsPage, SavedInputLoadNotice, PartialTargetCombobox, SharedFieldsBuilder, getPartialTargetOptions };`, loader: 'tsx', resolveDir: `${dashboard}src/routes/_dashboard` })) } }],
      bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', jsx: 'automatic', define: { 'import.meta.env': '{}' }, logLevel: 'silent',
    })
    const fixture = { exports: {} as any }
    new Function('require', 'exports', 'module', output.outputFiles[0].text)(createRequire(`${dashboard}package.json`), fixture.exports, fixture)
    ;({ renderPage, renderNotice, renderTargets, renderShared } = fixture.exports)
  })
  afterEach(() => vi.unstubAllGlobals())
  const windowFixture = () => vi.stubGlobal('window', { location: { pathname: '/', search: '?workspaceId=workspace', href: 'https://dashboard.fixture/?workspaceId=workspace' } })

  it('renders stored rows and legacy binding labels without catalog schemas or network requests', () => {
    windowFixture()
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch)
    const markup = renderPage('owner')
    expect(markup).toContain('Stored preset')
    expect(markup).toContain('legacy-alias')
    expect(markup).toContain('legacy-send')
    expect(markup).not.toContain('No saved inputs yet')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('renders current read-only authority with stored inputs available and create disabled', () => {
    windowFixture()
    const markup = renderPage('member')
    expect(markup).toContain('Stored preset')
    expect(markup).toContain('A project owner or admin')
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*?Save inputs<\/button>/)
  })

  it('renders honest retry and retired alias controls from the actual local components', () => {
    expect(renderNotice()).toContain('role="alert"')
    expect(renderNotice()).toContain('>Retry</button>')
    expect(renderTargets()).toContain('legacy-alias')
    expect(renderTargets()).toContain('retired-mail')
  })

  it('renders selected shared fields without fetching or applying default saved inputs', () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch)
    expect(renderShared()).toContain('value="support"')
    expect(fetch).not.toHaveBeenCalled()
    const source = readFileSync(new URL('../../../dashboard/src/routes/_dashboard/partials.tsx', import.meta.url), 'utf8')
    const ast = ts.createSourceFile('partials.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const defaultFlags: string[] = []
    function visit(node: ts.Node) {
      if (ts.isJsxSelfClosingElement(node) && ['PropertyRenderer', 'SharedFieldsBuilder'].includes(node.tagName.getText(ast))) {
        const flag = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(ast) === 'applyDefaultPartials') as ts.JsxAttribute | undefined
        if (flag?.initializer) defaultFlags.push(flag.initializer.getText(ast))
      }
      ts.forEachChild(node, visit)
    }
    visit(ast)
    expect(defaultFlags.filter(value => value === '{false}')).toHaveLength(2)
  })
})
