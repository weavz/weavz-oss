import { useContext, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowRight, Check, Copy, Loader2, Plus, RefreshCw, Users } from 'lucide-react'
import { api, ApiError, type IntegrationSummary, type WorkspaceIntegration, type EndUser } from '@/lib/api'
import { ProjectSetupBoundary, useProjectSetup } from '@/lib/project-context'
import { DashboardIdentityContext, useCanManageOrganization } from '@/lib/dashboard-authority'
import { toast } from 'sonner'
import { AppCatalog } from '@/components/app-catalog'
import { AppToolsPreview } from '@/components/app-tools-preview'
import { IntegrationLogo } from '@/components/integration-logo'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { copyToClipboard } from '@/lib/utils'
import { integrationAuthRequirement, integrationAuthMethods } from '@/lib/integration-auth'
import { supportsPersistenceSettings, workspaceIntegrationRequiresEndUserState } from '@/lib/workspace-integration-settings'
import { customerConnectConfigs } from '@/lib/customer-connect-configs'

function useProjectApps() {
  const { data } = useProjectSetup()
  const workspaceId = data?.workspace?.id
  const [catalog, setCatalog] = useState<IntegrationSummary[]>([])
  const [configs, setConfigs] = useState<WorkspaceIntegration[]>([])
  const [dataWorkspaceId, setDataWorkspaceId] = useState(workspaceId)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let current = true
    setDataWorkspaceId(workspaceId); setLoading(true); setError(''); setConfigs([])
    Promise.all([api.integrations.summaries(retry ? { cache: 'no-store' } : undefined), workspaceId ? api.workspaceIntegrations.list(workspaceId, retry ? { cache: 'no-store' } : undefined) : Promise.resolve({ integrations: [] })]).then(([apps, configured]) => {
      if (current) { setCatalog(apps.integrations); setConfigs(configured.integrations) }
    }).catch(error => { if (current) setError(error instanceof Error ? error.message : 'Apps could not load.') }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [workspaceId, retry])
  const currentScope = dataWorkspaceId === workspaceId
  return { workspaceId, catalog, configs: currentScope ? configs : [], loading: !currentScope || loading, error: currentScope ? error : '', refresh: () => setRetry(value => value + 1) }
}
function LoadError({ message, retry }: { message: string; retry: () => void }) { return <div role="alert" className="rounded-lg border border-destructive/40 p-4"><p className="text-sm text-destructive">{message}</p><Button variant="outline" className="mt-3" onClick={retry}><RefreshCw className="size-4" />Try again</Button></div> }
export function ProductAppsPage() {
  const apps = useProjectApps()
  const navigate = useNavigate()
  return <div className="mx-auto max-w-6xl space-y-7"><header><h1 className="text-3xl font-semibold tracking-tight">Apps for your product</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">Find an app and create a configuration. If the app requires an account, choose how your customers sign in.</p></header>{apps.error && <LoadError message={apps.error} retry={apps.refresh} />}<AppCatalog integrations={apps.catalog} loading={apps.loading} unavailable={Boolean(apps.error)} configured={new Set(apps.configs.map(config => config.integrationName))} onSelect={app => void navigate({ to: '/apps/$integrationName', params: { integrationName: app.name } })} /></div>
}
export function ProductAppDetail({ integrationName }: { integrationName: string }) {
  return <ProjectSetupBoundary><ProductAppSetup integrationName={integrationName} /></ProjectSetupBoundary>
}
function ProductAppSetup({ integrationName }: { integrationName: string }) {
  const apps = useProjectApps()
  const identity = useContext(DashboardIdentityContext)
  const canManage = useCanManageOrganization()
  const navigate = useNavigate()
  const app = apps.catalog.find(item => item.name === integrationName)
  const existing = apps.configs.filter(config => config.integrationName === integrationName)
  const [alias, setAlias] = useState('')
  const [authMethodKey, setAuthMethodKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const statusRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const unavailableRef = useRef<HTMLParagraphElement>(null)
  const focusAfterRetry = useRef(false)
  const createScopeGeneration = useRef(0)
  useEffect(() => {
    createScopeGeneration.current += 1
    setBusy(false)
    setError('')
    return () => { createScopeGeneration.current += 1 }
  }, [identity?.userId, identity?.orgId, apps.workspaceId, integrationName])
  useEffect(() => { focusAfterRetry.current = false }, [integrationName])
  useEffect(() => {
    if (focusAfterRetry.current && !apps.loading && !apps.error) {
      focusAfterRetry.current = false
      const target = app ? headingRef.current : unavailableRef.current
      target?.focus()
    }
  }, [apps.loading, apps.error, app])
  useEffect(() => {
    if (!app) return
    let candidate = app.name.replace(/[^a-z0-9_-]/g, '_').slice(0, 58)
    if (!/^[a-z]/.test(candidate)) candidate = `app_${candidate}`
    const base = candidate
    for (let index = 2; apps.configs.some(config => config.alias === candidate); index += 1) candidate = `${base}_${index}`
    setAlias(candidate)
    const methods = integrationAuthMethods(app)
    setAuthMethodKey(methods.length === 1 ? methods[0].key : '')
  }, [app, apps.configs])
  async function create() {
    if (!apps.workspaceId || !app || !canManage || busy || apps.loading || apps.error) return
    const methods = integrationAuthMethods(app)
    if (methods.length > 1 && !methods.some(method => method.key === authMethodKey)) return
    const generation = createScopeGeneration.current
    setBusy(true); setError('')
    try {
      const result = await api.workspaceIntegrations.add(apps.workspaceId, { integrationName: app.name, alias, connectionStrategy: 'per_user', ...(methods.some(method => method.key === authMethodKey) ? { authMethodKey } : {}) })
      if (generation !== createScopeGeneration.current) { toast.success('App configuration created in its original workspace.'); return }
      await navigate({ to: '/auth-configs/$configId', params: { configId: result.integration.id } })
    } catch (error) {
      if (generation !== createScopeGeneration.current) { toast.error('The app configuration could not be confirmed. Check the original workspace before retrying.'); return }
      setError(error instanceof ApiError ? error.message : 'Your app configuration could not be created. Try again.')
    } finally { if (generation === createScopeGeneration.current) setBusy(false) }
  }
  if (apps.loading || apps.error) return <div ref={statusRef} tabIndex={-1} className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{apps.loading ? <p role="status" className="py-10 text-sm text-muted-foreground">Loading app and existing configurations…</p> : <LoadError message={apps.error} retry={() => { focusAfterRetry.current = true; statusRef.current?.focus(); apps.refresh() }} />}</div>
  if (!app) return <p ref={unavailableRef} tabIndex={-1} role="status" className="rounded py-10 text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">This app is unavailable. Return to Apps and choose another.</p>
  const methods = integrationAuthMethods(app)
  const needsMethod = methods.length > 1
  const noAuth = integrationAuthRequirement(app) === 'none'
  return <div className="mx-auto max-w-5xl space-y-8"><header><Button asChild variant="ghost"><Link to="/apps"><ArrowRight className="size-4 rotate-180" />All apps</Link></Button><div className="mt-5 flex items-center gap-4"><IntegrationLogo integration={app} className="size-14 border-zinc-200 bg-white text-zinc-800" imageClassName="size-9" /><div><h1 ref={headingRef} tabIndex={-1} className="rounded text-3xl font-semibold tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{app.displayName}</h1><p className="mt-2 text-sm leading-6 text-muted-foreground">{app.description}</p></div></div></header>
    <section className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_17rem]"><div className="space-y-5 rounded-xl border p-6"><h2 className="text-lg font-semibold">{noAuth ? 'Set up this app' : 'Set up customer access'}</h2><p className="text-sm leading-6 text-muted-foreground">{noAuth ? 'This app does not require customer account authorization. Create a configuration to make its tools available in this workspace.' : 'Each customer connects their own account. Your product uses that customer’s permissions when calling tools.'}</p>
      {existing.length > 0 && <div className="rounded-lg bg-muted/40 p-4"><p className="text-sm font-medium">{existing.length} existing {existing.length === 1 ? 'configuration' : 'configurations'}</p><div className="mt-2 flex flex-wrap gap-2">{existing.map(config => <Badge key={config.id} variant="outline">{config.alias}</Badge>)}</div><Button variant="link" asChild className="px-0"><Link to="/auth-configs">Manage configurations<ArrowRight className="size-4" /></Link></Button></div>}
      <form className="space-y-5" onSubmit={event => { event.preventDefault(); void create() }}>
        <div className="space-y-2"><Label htmlFor="config-alias">Configuration name</Label><Input id="config-alias" value={alias} onChange={event => setAlias(event.target.value)} required maxLength={64} pattern="^[a-z](?:[a-z0-9_]|-)*$" disabled={busy || !canManage} /><p className="text-xs leading-5 text-muted-foreground">Your agent uses this name to identify this app configuration.</p></div>
        {needsMethod && <div className="space-y-2"><Label htmlFor="config-auth-method">Sign-in method</Label><select id="config-auth-method" required value={authMethodKey} onChange={event => setAuthMethodKey(event.target.value)} disabled={busy || !canManage} className="min-h-11 w-full rounded-md border bg-background px-3 text-sm"><option value="">Choose a sign-in method</option>{methods.map(method => <option key={method.key} value={method.key}>{method.displayName}</option>)}</select></div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {canManage ? <Button disabled={busy || !alias || (needsMethod && !authMethodKey)}>{busy && <Loader2 className="size-4 animate-spin" />}{busy ? 'Creating…' : existing.length ? 'Create another configuration' : noAuth ? 'Create app configuration' : 'Create auth configuration'}<ArrowRight className="size-4" /></Button> : <p className="text-sm text-muted-foreground">A Project owner or admin can configure apps. You can browse the available tools.</p>}
      </form></div><aside className="space-y-3 text-sm leading-6 text-muted-foreground"><h2 className="font-semibold text-foreground">What happens next</h2>{noAuth ? <><p>Choose a tool and test it. No customer sign-in link is needed for this app.</p>{supportsPersistenceSettings(app.name) && <p>Saved data is scoped to an end user by default. In dashboard Testing, use your own user ID. To run for a customer, use your backend. Review the data scope in advanced app settings.</p>}</> : <><p>Add your customer’s user ID, start a secure connection flow, then test a tool call.</p><p>Use Auth configurations to find the configuration ID your backend needs.</p><a href="https://weavz.io/docs/guides/managing-end-users" target="_blank" rel="noopener noreferrer" className="inline-block min-h-10 text-primary underline underline-offset-4">Read the connection guide</a></>}</aside></section>
    <details className="rounded-lg border p-5"><summary className="cursor-pointer text-sm font-medium">Advanced: OAuth clients, shared service accounts and tool access</summary><p className="mt-3 text-sm leading-6 text-muted-foreground">Use advanced app settings for a custom OAuth client, shared account or a smaller set of tools. Existing account settings stay explicit.</p><Button asChild variant="outline" className="mt-4"><Link to="/workspaces/$workspaceId" params={{ workspaceId: apps.workspaceId! }} search={{ tab: 'integrations' }}>Open advanced app settings</Link></Button></details>
    <AppToolsPreview name={integrationName} noAuth={noAuth} workspaceId={apps.workspaceId} /></div>
}
export function AuthConfigurationsPage() { return <ProjectSetupBoundary><AuthConfigurations /></ProjectSetupBoundary> }
function AuthConfigurations() {
  const apps = useProjectApps()
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState('')
  const [copyError, setCopyError] = useState('')
  const names = new Map(apps.catalog.map(app => [app.name, app]))
  const configs = apps.configs.filter(config => `${config.alias} ${config.integrationName} ${config.displayName}`.toLowerCase().includes(query.toLowerCase()))
  return <div className="mx-auto max-w-6xl space-y-6"><header className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="text-3xl font-semibold tracking-tight">Auth configurations</h1><p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">Manage app configurations and how customers connect when an account is required. Shared accounts are configured explicitly.</p></div><Button asChild><Link to="/apps"><Plus className="size-4" />Add app</Link></Button></header><Input ref={searchRef} aria-label="Search auth configurations" placeholder="Find an app or configuration…" value={query} onChange={event => setQuery(event.target.value)} />{apps.error && <LoadError message={apps.error} retry={() => { searchRef.current?.focus(); apps.refresh() }} />}{copyError && <p role="alert" className="text-sm text-destructive">{copyError}</p>}
    {apps.loading ? <p role="status" className="py-8 text-sm text-muted-foreground">Loading configurations…</p> : apps.error ? null : configs.length ? <div className="divide-y rounded-xl border">{configs.map(config => <div key={config.id} className="flex flex-wrap items-center justify-between gap-4 p-5"><div className="flex min-w-0 items-center gap-3"><IntegrationLogo integration={names.get(config.integrationName) || { name: config.integrationName }} className="size-10 border-zinc-200 bg-white text-zinc-800" imageClassName="size-7" /><div className="min-w-0"><Link to="/auth-configs/$configId" params={{ configId: config.id }} className="break-words font-semibold hover:underline">{config.alias}</Link><p className="mt-1 text-sm text-muted-foreground">{names.get(config.integrationName)?.displayName || config.integrationName} · {integrationAuthRequirement(names.get(config.integrationName)) === 'none' ? 'No account required' : integrationAuthRequirement(names.get(config.integrationName)) === 'unknown' ? 'Account requirements unavailable' : config.connectionStrategy === 'per_user' ? 'Customer accounts' : config.connectionStrategy === 'fixed' ? 'Shared service account' : 'Advanced account routing'}</p></div></div><div className="flex flex-wrap items-center gap-2"><Button variant="outline" size="sm" onClick={() => void copyToClipboard(config.id).then(ok => { setCopied(ok ? config.id : ''); setCopyError(ok ? '' : 'Clipboard access is unavailable. Select the configuration ID below to copy it.') })}>{copied === config.id ? <Check className="size-4" /> : <Copy className="size-4" />}{copied === config.id ? 'Copied' : 'Copy ID'}</Button><Button asChild variant="ghost" size="sm"><Link to="/auth-configs/$configId" params={{ configId: config.id }}>Settings</Link></Button></div><code className="w-full select-all break-all text-xs text-muted-foreground">{config.id}</code></div>)}</div> : <section className="rounded-xl border border-dashed px-6 py-12 text-center"><h2 className="font-semibold">{query ? 'No matching configurations' : 'Choose your first app'}</h2><p className="mt-2 text-sm text-muted-foreground">{query ? 'Try another search or clear it to see all configurations.' : 'Create an app configuration; connect customer accounts when the app requires one.'}</p>{query ? <Button variant="outline" className="mt-5" onClick={() => { setQuery(''); searchRef.current?.focus() }}>Clear search</Button> : <Button asChild className="mt-5"><Link to="/apps">Browse apps<ArrowRight className="size-4" /></Link></Button>}</section>}
  </div>
}
export function CustomerUsersPage() { return <ProjectSetupBoundary><ScopedCustomerUsers /></ProjectSetupBoundary> }
function ScopedCustomerUsers() {
  const { data } = useProjectSetup()
  const identity = useContext(DashboardIdentityContext)
  const scope = JSON.stringify([identity?.userId ?? null, identity?.orgId ?? null, data?.workspace?.id ?? null])
  return <CustomerUsers key={scope} />
}
function CustomerUsers() {
  const { data } = useProjectSetup()
  const workspaceId = data!.workspace!.id
  const canManage = useCanManageOrganization()
  const [users, setUsers] = useState<EndUser[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [createError, setCreateError] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const addUserButtonRef = useRef<HTMLButtonElement>(null)
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [total, setTotal] = useState(0)
  const [refresh, setRefresh] = useState(0)
  const [adding, setAdding] = useState(false)
  const [externalId, setExternalId] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [saving, setSaving] = useState(false)
  const createGeneration = useRef(0)
  useEffect(() => () => { createGeneration.current += 1 }, [])
  useEffect(() => { const timer = window.setTimeout(() => { setSearchQuery(query); setOffset(0) }, 250); return () => window.clearTimeout(timer) }, [query])
  useEffect(() => { let current = true; setUsers([]); setLoading(true); setLoadError(''); api.endUsers.list(workspaceId, { limit: 50, offset, search: searchQuery }).then(result => { if (current) { setUsers(result.endUsers); setTotal(result.total); if (offset > 0 && offset >= result.total) setOffset(result.total ? Math.floor((result.total - 1) / 50) * 50 : 0) } }).catch(error => { if (current) setLoadError(error instanceof Error ? error.message : 'Users could not load.') }).finally(() => { if (current) setLoading(false) }); return () => { current = false } }, [workspaceId, refresh, offset, searchQuery])
  async function create() {
    if (!canManage || saving) return
    const generation = createGeneration.current
    setSaving(true); setCreateError('')
    try {
      const trimmedEmail = email.trim()
      const created = await api.endUsers.create({ workspaceId, externalId, ...(name ? { displayName: name } : {}), ...(trimmedEmail ? { email: trimmedEmail } : {}) })
      if (!created.endUser?.id) throw new Error('User creation response was incomplete')
      if (generation !== createGeneration.current) { toast.success('User created in the original workspace.'); return }
      void navigate({ to: '/users/$userId', params: { userId: created.endUser.id } })
      setAdding(false); setExternalId(''); setName(''); setEmail(''); setRefresh(value => value + 1)
    } catch (error) {
      if (generation !== createGeneration.current) { toast.error('User creation could not be confirmed. Check the original workspace before retrying.'); return }
      setCreateError(error instanceof ApiError ? error.message : 'We could not confirm whether the user was created. Refresh the list before trying again.')
    } finally { if (generation === createGeneration.current) setSaving(false) }
  }
  const filtered = users
  return <div className="mx-auto max-w-6xl space-y-6"><header className="flex flex-wrap justify-between gap-4"><div><h1 className="text-3xl font-semibold tracking-tight">Users</h1><p className="mt-3 max-w-xl text-sm leading-6 text-muted-foreground">The people your product connects for. Use the same user ID from your application to keep their accounts separate.</p></div>{canManage && <Button ref={addUserButtonRef} disabled={saving} aria-expanded={adding} aria-controls={adding ? 'customer-create-form' : undefined} onClick={() => { setCreateError(''); setAdding(value => !value) }}><Plus className="size-4" />Add user</Button>}</header>
    {adding && <form id="customer-create-form" onSubmit={event => { event.preventDefault(); void create() }} className="space-y-4 rounded-xl border p-5"><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="customer-id">User ID from your application</Label><Input id="customer-id" required autoFocus value={externalId} onChange={event => setExternalId(event.target.value)} placeholder="customer_123" disabled={saving} /></div><div className="space-y-2"><Label htmlFor="customer-name">Display name (optional)</Label><Input id="customer-name" value={name} onChange={event => setName(event.target.value)} disabled={saving} /></div><div className="space-y-2"><Label htmlFor="customer-email">Email address (optional)</Label><Input id="customer-email" type="email" autoComplete="off" value={email} onChange={event => setEmail(event.target.value)} disabled={saving} /></div></div>{createError && <div role="alert" className="space-y-2"><p className="text-sm text-destructive">{createError}</p><Button type="button" variant="outline" size="sm" onClick={() => setRefresh(value => value + 1)}>Refresh users</Button></div>}<div className="flex gap-2"><Button disabled={saving}>{saving ? 'Adding…' : 'Add user'}</Button><Button type="button" variant="ghost" disabled={saving} onClick={() => { setAdding(false); setCreateError(''); addUserButtonRef.current?.focus() }}>Cancel</Button></div></form>}
    <Input ref={searchRef} aria-label="Search users" maxLength={200} placeholder="Search user IDs, names or email…" value={query} onChange={event => setQuery(event.target.value)} />{loadError && <LoadError message={loadError} retry={() => { searchRef.current?.focus(); setRefresh(value => value + 1) }} />}{loading ? <p role="status" className="py-8 text-sm text-muted-foreground">Loading users…</p> : loadError ? null : filtered.length ? <div className="divide-y rounded-xl border">{filtered.map(user => <div key={user.id} className="flex flex-wrap items-center justify-between gap-4 p-5"><div className="flex min-w-0 items-center gap-3"><Users className="size-5 shrink-0 text-muted-foreground" /><div className="min-w-0"><p className="break-words font-medium">{user.displayName || user.externalId}</p><p className="mt-1 break-all text-sm text-muted-foreground">{user.externalId}</p>{user.email && <p className="mt-1 break-all text-sm text-muted-foreground">{user.email}</p>}</div></div><div className="flex items-center gap-3"><Badge variant="outline">{user.type === 'member' ? 'Project member' : 'Customer'}</Badge><span className="text-sm text-muted-foreground">{typeof user.connectionCount === 'number' ? `${user.connectionCount} connections` : 'Connections'}</span><Button asChild variant="outline" size="sm"><Link to="/users/$userId" params={{ userId: user.id }}>Manage</Link></Button></div></div>)}</div> : <section className="rounded-xl border border-dashed p-10 text-center"><h2 className="font-semibold">{query ? 'No matching users' : 'Connect your first customer'}</h2><p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-muted-foreground">{query ? 'Try another search or clear it to see all users.' : 'Add a user ID here or create one from your backend with the SDK. Project members are your teammates, managed separately.'}</p>{query ? <Button variant="outline" className="mt-5" onClick={() => { setQuery(''); searchRef.current?.focus() }}>Clear search</Button> : <Button asChild variant="outline" className="mt-5"><Link to="/api-keys">Open API & SDK setup<ArrowRight className="size-4" /></Link></Button>}</section>}
    {!loadError && !loading && total > 50 && <nav aria-label="Users pagination" className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">{offset + 1}–{Math.min(offset + 50, total)} of {total} users</p><div className="flex gap-2"><Button variant="outline" disabled={loading || offset === 0} onClick={() => setOffset(value => Math.max(0, value - 50))}>Previous</Button><Button variant="outline" disabled={loading || offset + 50 >= total} onClick={() => setOffset(value => value + 50)}>Next</Button></div></nav>}
  </div>
}

export function AuthConfigurationDetailPage({ configId }: { configId: string }) { return <ProjectSetupBoundary><ScopedAuthConfigurationDetail configId={configId} /></ProjectSetupBoundary> }
function ScopedAuthConfigurationDetail({ configId }: { configId: string }) {
  const { data } = useProjectSetup()
  const identity = useContext(DashboardIdentityContext)
  const scope = JSON.stringify([identity?.userId ?? null, identity?.orgId ?? null, data?.workspace?.id ?? null, configId])
  return <AuthConfigurationDetail key={scope} configId={configId} />
}
function AuthConfigurationDetail({ configId }: { configId: string }) {
  const apps = useProjectApps()
  const canManage = useCanManageOrganization()
  const config = apps.configs.find(item => item.id === configId)
  const [alias, setAlias] = useState('')
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const saveGeneration = useRef(0)
  useEffect(() => () => { saveGeneration.current += 1 }, [])
  useEffect(() => { if (config) { setAlias(config.alias); setName(config.displayName || '') } }, [config])
  async function save() {
    if (!config || !apps.workspaceId || !canManage || saving) return
    const generation = saveGeneration.current
    setSaving(true); setError(''); setSaved(false)
    try {
      await api.workspaceIntegrations.update(apps.workspaceId, config.id, { alias, displayName: name || null })
      if (generation !== saveGeneration.current) { toast.success('Configuration saved in the original workspace.'); return }
      apps.refresh(); setSaved(true)
    } catch (error) {
      if (generation !== saveGeneration.current) { toast.error('The configuration save could not be confirmed. Check the original workspace before retrying.'); return }
      setError(error instanceof ApiError ? error.message : 'The configuration save could not be confirmed. Refresh before trying again.')
    } finally { if (generation === saveGeneration.current) setSaving(false) }
  }
  if (apps.error) return <LoadError message={apps.error} retry={apps.refresh} />
  if (!config) return <div className="space-y-4"><Button asChild variant="ghost"><Link to="/auth-configs">All configurations</Link></Button><p role="status" className="text-sm text-muted-foreground">{apps.loading ? 'Loading configuration…' : 'This configuration is not available in the current Project setup.'}</p></div>
  const authState = integrationAuthRequirement(apps.catalog.find(app => app.name === config.integrationName))
  return <div className="mx-auto max-w-4xl space-y-7"><header><Button asChild variant="ghost"><Link to="/auth-configs"><ArrowRight className="size-4 rotate-180" />Auth configurations</Link></Button><h1 className="mt-4 break-words text-3xl font-semibold tracking-tight">{config.alias}</h1><p className="mt-3 text-sm text-muted-foreground">{config.integrationName} · {authState === 'none' ? 'No account required' : authState === 'unknown' ? 'Account requirements unavailable' : config.connectionStrategy === 'per_user' ? 'Each customer connects their own account' : config.connectionStrategy === 'fixed' ? 'Explicit shared service account' : 'Advanced account routing'}</p>{authState === 'none' && workspaceIntegrationRequiresEndUserState(config) && <p className="mt-2 text-sm leading-6 text-muted-foreground">This configuration uses end-user data scope. Use your own user ID in dashboard Testing, or use your backend to run for a customer. No account connection is needed.</p>}</header><section className="space-y-3 rounded-xl border p-5"><h2 className="font-semibold">Configuration ID</h2><p className="text-sm leading-6 text-muted-foreground">{authState === 'none' ? 'This identifies the app configuration in your workspace.' : authState === 'unknown' ? 'Account requirements could not be verified. Check the app settings before starting a connection.' : 'Use this ID in your backend when starting a customer connection.'}</p><Input aria-label="Auth configuration ID" readOnly value={config.id} onFocus={event => event.currentTarget.select()} className="font-mono text-xs" /></section><form onSubmit={event => { event.preventDefault(); void save() }} className="space-y-5 rounded-xl border p-6"><div className="space-y-2"><Label htmlFor="edit-config-alias">Configuration name</Label><Input id="edit-config-alias" value={alias} onChange={event => { setAlias(event.target.value); setSaved(false) }} required pattern="^[a-z](?:[a-z0-9_]|-)*$" maxLength={64} disabled={!canManage || saving} /><p className="text-xs leading-5 text-muted-foreground">Changing this name changes tool names. Refresh tools in connected agents after saving.</p></div><div className="space-y-2"><Label htmlFor="edit-config-label">Display label (optional)</Label><Input id="edit-config-label" value={name} onChange={event => { setName(event.target.value); setSaved(false) }} disabled={!canManage || saving} /></div>{error && <p role="alert" className="text-sm text-destructive">{error}</p>}{saved && <p role="status" className="text-sm">Configuration saved.</p>}{canManage ? <Button disabled={saving || !alias || (alias === config.alias && name === (config.displayName || ''))}>{saving ? 'Saving…' : 'Save configuration'}</Button> : <p className="text-sm text-muted-foreground">A Project owner or admin can change this configuration.</p>}</form><details className="rounded-lg border p-5"><summary className="cursor-pointer text-sm font-medium">Advanced settings</summary><p className="mt-3 text-sm leading-6 text-muted-foreground">Manage OAuth clients, shared service accounts and tool restrictions.</p><Button asChild variant="outline" className="mt-4"><Link to="/workspaces/$workspaceId" params={{ workspaceId: apps.workspaceId! }} search={{ tab: 'integrations' }}>Advanced app settings</Link></Button></details><div className="flex flex-wrap gap-3">{authState === 'required' && <Button asChild variant="outline"><Link to="/users">Connect a customer<ArrowRight className="size-4" /></Link></Button>}<Button asChild variant="outline"><Link to="/playground" search={{ workspaceId: apps.workspaceId!, workspaceIntegrationId: config.id, ...(config.integrationName === 'gmail' && (!config.enabledActions || config.enabledActions.includes('list_labels')) ? { actionName: 'list_labels' } : {}) }}>Test this app<ArrowRight className="size-4" /></Link></Button></div></div>
}
export function CustomerUserDetailPage({ userId }: { userId: string }) { return <ProjectSetupBoundary><CustomerUserDetail userId={userId} /></ProjectSetupBoundary> }
function CustomerUserDetail({ userId }: { userId: string }) {
  const apps = useProjectApps()
  const canManage = useCanManageOrganization()
  const [user, setUser] = useState<EndUser | null>(null)
  const [connections, setConnections] = useState<Array<{ id: string; displayName: string; integrationName: string; status: string }>>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  const [configId, setConfigId] = useState('')
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const linkGeneration = useRef(0)
  const connectHeadingRef = useRef<HTMLHeadingElement>(null)
  const linkScope = JSON.stringify([userId, apps.workspaceId ?? ''])
  const currentLinkScope = useRef(linkScope)
  currentLinkScope.current = linkScope
  const { connectable: connectableConfigs, unknown: unknownConfigs, accountFree: accountFreeConfigs } = customerConnectConfigs(apps.configs, apps.catalog)
  const selectedConnectable = connectableConfigs.some(config => config.id === configId)
  useEffect(() => { linkGeneration.current += 1; setBusy(false); setLink(''); setConfigId(''); setCopied(false); setCopyError(false); return () => { linkGeneration.current += 1 } }, [userId, apps.workspaceId])
  useEffect(() => { let current = true; setUser(null); setConnections([]); setLoading(true); setError(''); api.endUsers.get(userId).then(result => { if (!current) return; if (result.endUser.workspaceId !== apps.workspaceId) throw new Error('This user is not available in the current Project setup.'); setUser(result.endUser); setConnections(result.connections) }).catch(error => { if (current) setError(error instanceof Error ? error.message : 'User could not load.') }).finally(() => { if (current) setLoading(false) }); return () => { current = false } }, [userId, apps.workspaceId, retry])
  async function issueLink() {
    if (!user || user.id !== userId || user.workspaceId !== apps.workspaceId || !configId || busy || !connectableConfigs.some(config => config.id === configId)) return
    const request = ++linkGeneration.current
    const scope = linkScope
    const isCurrent = () => request === linkGeneration.current && scope === currentLinkScope.current
    setBusy(true); setError(''); setLink(''); setCopied(false); setCopyError(false)
    try { const result = await api.endUsers.createConnectToken(user.id, { workspaceIntegrationId: configId }); if (isCurrent()) setLink(result.connectUrl) }
    catch (error) { if (isCurrent()) setError(error instanceof Error ? error.message : 'The connection link could not be created. Try again.') }
    finally { if (isCurrent()) setBusy(false) }
  }
  return <div className="mx-auto max-w-4xl space-y-7"><header><Button asChild variant="ghost"><Link to="/users"><ArrowRight className="size-4 rotate-180" />All users</Link></Button><h1 className="mt-4 break-words text-3xl font-semibold tracking-tight">{user?.id === userId && user.workspaceId === apps.workspaceId ? (user.displayName || user.externalId || 'User') : 'User'}</h1>{user?.id === userId && user.workspaceId === apps.workspaceId && <p className="mt-3 break-all text-sm text-muted-foreground">{user.externalId} · {user.type === 'member' ? 'Project member' : 'Customer'}{user.email ? ` · ${user.email}` : ''}</p>}</header>{error && <LoadError message={error} retry={() => setRetry(value => value + 1)} />}{loading ? <p role="status" className="py-6 text-sm text-muted-foreground">Loading user…</p> : user && user.id === userId && user.workspaceId === apps.workspaceId && <><section className="space-y-4 rounded-xl border p-6"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Connected accounts</h2><Button variant="outline" size="sm" onClick={() => setRetry(value => value + 1)}><RefreshCw className="size-4" />Refresh connections</Button></div>{connections.length ? <div className="divide-y">{connections.map(connection => <div key={connection.id} className="flex flex-wrap justify-between gap-3 py-4"><div><p className="font-medium">{connection.displayName}</p><p className="mt-1 text-sm text-muted-foreground">{connection.integrationName}</p></div><Badge variant="outline">{connection.status}</Badge></div>)}</div> : <p className="text-sm text-muted-foreground">This user has not connected an account yet.</p>}</section>
    {canManage && user.type === 'external' ? <section className="space-y-4 rounded-xl border p-6"><h2 ref={connectHeadingRef} tabIndex={-1} className="rounded text-lg font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Customer account connections</h2><p className="text-sm leading-6 text-muted-foreground">For apps that need an account, create a temporary sign-in link for this user and app. Share it only with the intended customer. After they finish sign-in, refresh connections and test the app. Your backend can create the same flow through the SDK.</p><div className="space-y-2">{connectableConfigs.length > 0 && <Label htmlFor="customer-connect-app">Auth configuration</Label>}{apps.error && <LoadError message={apps.error} retry={apps.refresh} />}{apps.loading && <p role="status" className="text-sm text-muted-foreground">Loading app configurations…</p>}{!apps.loading && !apps.error && unknownConfigs.length > 0 && <div role="status" className="space-y-2 text-sm text-muted-foreground"><p>Account requirements could not be checked for these configurations. Refresh before creating a link for them.</p><ul className="list-inside list-disc break-words">{unknownConfigs.map(config => <li key={config.id}>{config.alias}</li>)}</ul><Button type="button" size="sm" variant="outline" onClick={() => { connectHeadingRef.current?.focus(); apps.refresh() }}>Refresh app requirements</Button></div>}{!apps.loading && !apps.error && !connectableConfigs.length && !unknownConfigs.length && <p className="text-sm text-muted-foreground">{accountFreeConfigs.length ? 'No customer sign-in is needed for the account-free apps below.' : 'No app configurations require a customer connection. Add an app that requires an account to create a connection link.'}</p>}{connectableConfigs.length > 0 && <select id="customer-connect-app" value={configId} onChange={event => { setConfigId(event.target.value); setLink(''); setCopied(false); setCopyError(false) }} disabled={busy || apps.loading || Boolean(apps.error)} className="min-h-11 w-full rounded-md border bg-background px-3 text-sm"><option value="">Choose an app configuration</option>{connectableConfigs.map(config => <option key={config.id} value={config.id}>{config.alias}</option>)}</select>}</div>{connectableConfigs.length > 0 && <div className="flex flex-wrap gap-3"><Button disabled={busy || !selectedConnectable || apps.loading || Boolean(apps.error)} onClick={() => void issueLink()}>{busy ? 'Creating link…' : 'Create connection link'}</Button>{selectedConnectable && apps.workspaceId && <Button variant="outline" asChild><Link to="/playground" search={{ workspaceId: apps.workspaceId, workspaceIntegrationId: configId, endUserId: user.id, ...(apps.configs.some(config => config.id === configId && config.integrationName === 'gmail' && (!config.enabledActions || config.enabledActions.includes('list_labels'))) ? { actionName: 'list_labels' } : {}) }}>Review in Testing<ArrowRight className="size-4" /></Link></Button>}</div>}{link && selectedConnectable && <div className="space-y-3"><Input aria-label="Temporary customer connection link" readOnly value={link} onFocus={event => event.currentTarget.select()} /><Button variant="outline" onClick={() => void copyToClipboard(link).then(ok => { setCopied(ok); setCopyError(!ok) })}>{copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? 'Copied' : 'Copy link'}</Button>{copyError && <p role="status" className="text-sm text-muted-foreground">Clipboard access is unavailable. Select and copy the link above.</p>}</div>}</section> : user.type === 'member' ? <p className="text-sm leading-6 text-muted-foreground">Project members connect their own accounts in For your AI. Another person cannot connect on their behalf.</p> : null}
    {canManage && user.type === 'external' && !apps.loading && !apps.error && apps.workspaceId && accountFreeConfigs.length > 0 && <section className="space-y-4 rounded-xl border p-6"><h2 className="text-lg font-semibold">Apps that need no account</h2><p className="text-sm leading-6 text-muted-foreground">These apps do not need a customer sign-in link. Data scope depends on the configuration. Review the app and customer in Testing; running for a customer requires your backend.</p><ul className="divide-y">{accountFreeConfigs.map(config => <li key={config.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><span className="min-w-0 break-words text-sm font-medium">{config.alias}</span><Button asChild variant="outline" size="sm"><Link to="/playground" search={{ workspaceId: apps.workspaceId!, workspaceIntegrationId: config.id, endUserId: user.id }} aria-label={`Review ${config.alias} in Testing`}>Review in Testing<ArrowRight className="size-4" /></Link></Button></li>)}</ul></section>}
  </>}</div>
}
