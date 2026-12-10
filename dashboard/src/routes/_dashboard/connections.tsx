import { createFileRoute, Link, useLocation } from '@tanstack/react-router'
import { useEffect, useState, useCallback, useRef } from 'react'
import { Plus, Search, Trash2, RefreshCw, Cable, ExternalLink, Zap, Server, Check, Loader2, FolderKanban, Blocks, Link2, ArrowRight, ChevronDown, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { PageHeader } from '@/components/page-header'
import { EmptyState } from '@/components/empty-state'
import { CreateWorkspaceDialog } from '@/components/create-workspace-dialog'
import { StatusDot } from '@/components/status-dot'
import { IntegrationPicker } from '@/components/integration-picker'
import { api, type Connection, type Integration, type IntegrationAuthOption, type TriggerSource, type McpServer, type McpServerTool, type Workspace, type WorkspaceIntegration } from '@/lib/api'
import { toastApiError } from '@/lib/errors'
import { WorkspaceSelector } from '@/components/workspace-selector'
import { EndUserExternalIdSelector } from '@/components/end-user-external-id-selector'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { getWorkspaceIdFromUrl, setWorkspaceIdInUrl, subscribeWorkspaceScopeChange, workspaceSearch } from '@/lib/workspace-url'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'
import { integrationUsesConnections } from '@/lib/workspace-integration-settings'
import { useDashboardExperience } from '@/lib/dashboard-experience'
import { PersonalApps } from '@/components/personal-apps'
import { ProjectSetupBoundary, useProjectSetup } from '@/lib/project-context'

export const Route = createFileRoute('/_dashboard/connections')({
  component: ConnectionsPage,
})

const CONNECTIONS_ROUTE_CACHE_KEY = 'connections:index'

interface ConnectionsRouteSnapshot {
  connections: Connection[]
  integrationList: Integration[]
  triggers: TriggerSource[]
  mcpServers: McpServer[]
  mcpTools: McpServerTool[]
  workspaces: Workspace[]
  workspaceIntegrations: WorkspaceIntegration[]
}

function ConnectionsPage() {
  const { mode } = useDashboardExperience()
  return mode === 'my-ai' ? <ProjectSetupBoundary><PersonalConnectionsPage /></ProjectSetupBoundary> : <DeveloperConnectionsPage />
}

function PersonalConnectionsPage() {
  useLocation()
  const { data } = useProjectSetup()
  const { setMode } = useDashboardExperience()
  const search = new URLSearchParams(window.location.search)
  const requestedId = search.get('workspaceId')
  const targetedSetup = search.get('newConnection') === '1' || search.has('workspaceIntegrationId')
  const conflictingSetup = Boolean(requestedId && requestedId !== data?.workspace?.id)
  if (!targetedSetup && !conflictingSetup) return <PersonalApps onboarding={search.get('onboarding') === 'personal'} />
  const targetId = requestedId || data?.workspace?.id
  const target = targetId === data?.workspace?.id ? data?.workspace : data?.candidates.find(candidate => candidate.id === targetId)
  return <section className="mx-auto max-w-2xl space-y-5 rounded-xl border p-6 sm:p-8">
    <h1 className="text-2xl font-semibold tracking-tight">{target ? 'Open advanced account setup' : 'This setup is unavailable'}</h1>
    <p className="text-sm leading-6 text-muted-foreground">{target ? `This link is for ${target.name}. Continue in For your product to manage that exact setup, or open your Project’s Apps. Your default setup and existing accounts will stay in place.` : 'This link does not match an available setup in this Project. Choose the correct Project or open your current Apps.'}</p>
    <div className="flex flex-wrap gap-3">
      {target && <Button onClick={() => { setWorkspaceIdInUrl(target.id); setMode('platform') }}>Continue to advanced setup<ArrowRight className="size-4" /></Button>}
      <Button asChild variant="outline"><Link to="/apps">Open Project Apps</Link></Button>
    </div>
  </section>
}

function DeveloperConnectionsPage() {
  const cachedSnapshot = useRef(readDashboardRouteCache<ConnectionsRouteSnapshot>(CONNECTIONS_ROUTE_CACHE_KEY)).current
  const [connections, setConnections] = useState<Connection[]>(() => cachedSnapshot?.connections ?? [])
  const [integrationList, setIntegrationList] = useState<Integration[]>(() => cachedSnapshot?.integrationList ?? [])
  const [triggers, setTriggers] = useState<TriggerSource[]>(() => cachedSnapshot?.triggers ?? [])
  const [mcpServers, setMcpServers] = useState<McpServer[]>(() => cachedSnapshot?.mcpServers ?? [])
  const [mcpTools, setMcpTools] = useState<McpServerTool[]>(() => cachedSnapshot?.mcpTools ?? [])
  const [workspaces, setWorkspaces] = useState<Workspace[]>(() => cachedSnapshot?.workspaces ?? [])
  const [workspaceIntegrations, setWorkspaceIntegrations] = useState<WorkspaceIntegration[]>(() => cachedSnapshot?.workspaceIntegrations ?? [])
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const loadRequestId = useRef(0)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [workspaceFilter, setWorkspaceFilter] = useState<string>(() => getWorkspaceIdFromUrl() || 'all')
  const [newOpen, setNewOpen] = useState(false)
  const [requestedWorkspaceIntegrationId, setRequestedWorkspaceIntegrationId] = useState('')
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async () => {
    const requestId = ++loadRequestId.current
    if (!readDashboardRouteCache<ConnectionsRouteSnapshot>(CONNECTIONS_ROUTE_CACHE_KEY)) {
      setLoading(true)
    }
    try {
      const [connData, integrationData, triggerData, mcpData, wsData] = await Promise.all([
        api.connections.list(),
        api.integrations.list(),
        api.triggers.list(),
        api.mcpServers.list(),
        api.workspaces.list(),
      ])

      const [workspaceIntegrationData, serverDetails] = await Promise.all([
        Promise.all(wsData.workspaces.map(workspace =>
          api.workspaceIntegrations.list(workspace.id).catch(() => ({ integrations: [] })),
        )),
        Promise.all(mcpData.servers.map(s => api.mcpServers.get(s.id))),
      ])
      if (requestId !== loadRequestId.current) return

      const snapshot: ConnectionsRouteSnapshot = {
        connections: connData.connections,
        integrationList: integrationData.integrations,
        triggers: triggerData.triggers,
        mcpServers: mcpData.servers,
        mcpTools: serverDetails.flatMap(d => d.tools),
        workspaces: wsData.workspaces,
        workspaceIntegrations: workspaceIntegrationData.flatMap(item => item.integrations),
      }
      writeDashboardRouteCache(CONNECTIONS_ROUTE_CACHE_KEY, snapshot)
      setConnections(snapshot.connections)
      setWorkspaces(snapshot.workspaces)
      setWorkspaceFilter(prev =>
        prev !== 'all' && !snapshot.workspaces.some(workspace => workspace.id === prev) ? 'all' : prev,
      )
      setIntegrationList(snapshot.integrationList)
      setTriggers(snapshot.triggers)
      setMcpServers(snapshot.mcpServers)
      setWorkspaceIntegrations(snapshot.workspaceIntegrations)
      setMcpTools(snapshot.mcpTools)
    } catch {
      if (requestId === loadRequestId.current) toast.error('Failed to load connections')
    } finally {
      if (requestId === loadRequestId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
    return () => { loadRequestId.current += 1 }
  }, [load])

  useEffect(() => {
    if (!loading) setWorkspaceIdInUrl(workspaceFilter)
  }, [loading, workspaceFilter])

  useEffect(() => subscribeWorkspaceScopeChange((workspaceId) => {
    setWorkspaceFilter(prev => {
      const next = workspaceId || 'all'
      return prev === next ? prev : next
    })
  }), [])

  useEffect(() => {
    if (loading || workspaces.length === 0 || newOpen) return
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (url.searchParams.get('newConnection') !== '1') return
    setRequestedWorkspaceIntegrationId(url.searchParams.get('workspaceIntegrationId') || '')
    setNewOpen(true)
    url.searchParams.delete('newConnection')
    url.searchParams.delete('workspaceIntegrationId')
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [loading, newOpen, workspaces.length])

  const handleDelete = async () => {
    if (!deleteId) return
    setDeleting(true)
    try {
      await api.connections.delete(deleteId)
      loadRequestId.current += 1
      setLoading(false)
      setConnections(prev => {
        const nextConnections = prev.filter(c => c.id !== deleteId)
        const cached = readDashboardRouteCache<ConnectionsRouteSnapshot>(CONNECTIONS_ROUTE_CACHE_KEY)
        if (cached) writeDashboardRouteCache(CONNECTIONS_ROUTE_CACHE_KEY, { ...cached, connections: nextConnections })
        return nextConnections
      })
      toast.success('Connection deleted')
    } catch {
      toast.error('Failed to delete connection')
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  const handleRefresh = async (externalId: string) => {
    try {
      await api.oauth.refresh(externalId)
      toast.success('Token refreshed')
      load()
    } catch {
      toast.error('Failed to refresh token')
    }
  }

  const integrationMap = new Map(integrationList.map(p => [p.name, p]))
  const workspaceMap = new Map(workspaces.map(workspace => [workspace.id, workspace]))

  const filtered = connections.filter(c => {
    const matchesSearch = !search ||
      c.displayName.toLowerCase().includes(search.toLowerCase()) ||
      c.integrationName.toLowerCase().includes(search.toLowerCase()) ||
      c.externalId.toLowerCase().includes(search.toLowerCase())
    const matchesStatus = statusFilter === 'all' || c.status === statusFilter
    const matchesWorkspace = workspaceFilter === 'all' || c.workspaceId === workspaceFilter
    return matchesSearch && matchesStatus && matchesWorkspace
  })

  return (
    <div>
      <PageHeader title="Connections" description="Manage your integration connections" icon={Cable}>
        {workspaces.length > 0 && (
          <WorkspaceSelector
            workspaces={workspaces}
            value={workspaceFilter}
            onValueChange={setWorkspaceFilter}
            mode="filter"
          />
        )}
        {workspaces.length > 0 ? (
          <NewConnectionDialog
            open={newOpen}
            onOpenChange={(open) => {
              setNewOpen(open)
              if (!open) setRequestedWorkspaceIntegrationId('')
            }}
            onCreated={load}
            workspaces={workspaces}
            integrations={integrationList}
            workspaceIntegrations={workspaceIntegrations}
            defaultWorkspaceId={workspaceFilter !== 'all' ? workspaceFilter : undefined}
            defaultWorkspaceIntegrationId={requestedWorkspaceIntegrationId}
          />
        ) : !loading ? (
          <CreateWorkspaceDialog
            open={createWorkspaceOpen}
            onOpenChange={setCreateWorkspaceOpen}
            onCreated={load}
          />
        ) : null}
      </PageHeader>

      {(loading || workspaces.length > 0) && (
        <div className="flex items-center gap-3 mb-4">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              placeholder="Search connections..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="pl-9"
              aria-label="Search connections"
            />
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[140px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Statuses</SelectItem>
              <SelectItem value="ACTIVE">Active</SelectItem>
              <SelectItem value="ERROR">Error</SelectItem>
              <SelectItem value="EXPIRED">Expired</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {!loading && workspaces.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="Create a workspace first"
          description="Connections are attached to a workspace so they can be resolved correctly in actions, triggers, MCP tools, and the playground."
          action={{ label: 'New Workspace', onClick: () => setCreateWorkspaceOpen(true) }}
        />
      ) : loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="pt-6">
                <Skeleton className="h-5 w-32 mb-2" />
                <Skeleton className="h-4 w-48 mb-1" />
                <Skeleton className="h-4 w-24" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Cable}
          title="No connections yet"
          description="Connect a third-party service to start using integrations."
          action={{ label: 'New Connection', onClick: () => setNewOpen(true) }}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map(conn => {
            const integ = integrationMap.get(conn.integrationName)
            // Count resources that use this connection
            const triggerCount = triggers.filter(t =>
              t.integrationName === conn.integrationName &&
              (conn.scope === 'ORGANIZATION' || t.workspaceId === conn.workspaceId)
            ).length
            const toolCount = mcpTools.filter(t => t.connectionId === conn.id).length
            const attachedWorkspaceIntegrations = workspaceIntegrations
              .filter(item => item.connectionId === conn.id)
              .sort((a, b) => a.alias.localeCompare(b.alias))
            return (
              <Card key={conn.id}>
                <CardContent className="pt-6">
                  <div className="flex items-start justify-between mb-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {integ?.logoUrl ? (
                        <img
                          src={integ.logoUrl}
                          alt=""
                          className="size-8 rounded-lg object-contain bg-background border border-border/50 p-0.5 shrink-0"
                          onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                        />
                      ) : (
                        <div className="size-8 rounded-lg bg-muted flex items-center justify-center text-xs font-bold text-muted-foreground shrink-0">
                          {conn.integrationName[0]?.toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{conn.displayName}</p>
                        <p className="truncate text-sm text-muted-foreground">{integ?.displayName || conn.integrationName}</p>
                      </div>
                    </div>
                    <ConnectionStatus status={conn.status} />
                  </div>
                  <p className="mb-1 break-all font-mono text-xs leading-snug text-muted-foreground">{conn.externalId}</p>
                  <div className="flex items-center gap-1 mt-1">
                    <Badge variant="outline" className="text-xs">{conn.type}</Badge>
                    <Badge variant="outline" className="text-xs">{conn.scope}</Badge>
                  </div>
                  {attachedWorkspaceIntegrations.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                        Attached aliases
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {attachedWorkspaceIntegrations.slice(0, 3).map(item => {
                          const workspace = workspaceMap.get(item.workspaceId)
                          return (
                            <Link
                              key={item.id}
                              to="/workspaces/$workspaceId"
                              params={{ workspaceId: item.workspaceId }}
                              search={{ tab: 'integrations' }}
                            >
                              <Badge variant="secondary" className="max-w-[190px] cursor-pointer gap-1 truncate text-[10px] hover:bg-accent">
                                <Link2 className="size-2.5 shrink-0" />
                                <span className="truncate">
                                  {item.alias}
                                  {workspaceFilter === 'all' && workspace ? ` · ${workspace.name}` : ''}
                                </span>
                              </Badge>
                            </Link>
                          )
                        })}
                        {attachedWorkspaceIntegrations.length > 3 && (
                          <Badge variant="outline" className="text-[10px]">
                            +{attachedWorkspaceIntegrations.length - 3}
                          </Badge>
                        )}
                      </div>
                    </div>
                  )}
                  {/* Used by chips */}
                  {(triggerCount > 0 || toolCount > 0) && (
                    <div className="flex items-center gap-1.5 mt-2">
                      {triggerCount > 0 && (
                        <Link to="/triggers" search={workspaceSearch(conn.workspaceId)}>
                          <Badge variant="secondary" className="text-[10px] gap-1 cursor-pointer hover:bg-accent">
                            <Zap className="size-2.5" />
                            {triggerCount} trigger{triggerCount !== 1 ? 's' : ''}
                          </Badge>
                        </Link>
                      )}
                      {toolCount > 0 && (
                        <Link to="/mcp-servers" search={workspaceSearch(conn.workspaceId)}>
                          <Badge variant="secondary" className="text-[10px] gap-1 cursor-pointer hover:bg-accent">
                            <Server className="size-2.5" />
                            {toolCount} MCP tool{toolCount !== 1 ? 's' : ''}
                          </Badge>
                        </Link>
                      )}
                    </div>
                  )}
                  <div className="flex items-center gap-1 mt-3">
                    {(conn.type === 'OAUTH2' || conn.type === 'PLATFORM_OAUTH2') && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleRefresh(conn.externalId)}
                      >
                        <RefreshCw className="size-3 mr-1" /> Refresh
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeleteId(conn.id)}
                    >
                      <Trash2 className="size-3 mr-1" /> Delete
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      <Dialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Connection</DialogTitle>
            <DialogDescription>
              This will permanently delete this connection. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteId(null)} disabled={deleting}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function ConnectionStatus({ status }: { status: string }) {
  const dotStatus = status === 'ACTIVE' ? 'active'
    : status === 'ERROR' ? 'error'
    : status === 'EXPIRED' ? 'warning'
    : 'inactive'
  return <StatusDot status={dotStatus} label={status} pulse={status === 'ACTIVE'} />
}

// ── New Connection Dialog ──────────────────────────────────────────────
// Unified flow: all auth types (OAuth, API key, basic, custom) go through
// the hosted connect page. The dialog only collects display name + external ID.

type Step = 'integration' | 'details'

type OAuthAppOption = { id: string; label: string; isPlatform: boolean; clientId?: string; isDefault?: boolean }
type OAuthAppAvailability = {
  tenantOAuthAppsAllowed?: boolean
  platformOAuthAvailable?: boolean
  requiresCustomOAuthApp?: boolean
  upgradeRequired?: boolean
  plan?: string
  limit?: number | null
  tenantAppCount?: number
  platformAppCount?: number
  setupPath?: string
  requiredPlan?: string
}
type WorkspaceIntegrationConnectionOption = {
  item: WorkspaceIntegration
  integration: Integration
}

function getIntegrationAuthOptions(integration?: Pick<Integration, 'auth' | 'authOptions'> | null): IntegrationAuthOption[] {
  if (!integration) return []
  if (integration.authOptions?.length) return integration.authOptions.filter(option => option.type !== 'NONE')
  if (integration.auth && integration.auth.type !== 'NONE') {
    return [{ ...integration.auth, key: integration.auth.key || integration.auth.type.toLowerCase() }]
  }
  return []
}

function getSelectedAuthOption(integration: Pick<Integration, 'auth' | 'authOptions'> | null | undefined, authMethodKey: string): IntegrationAuthOption | null {
  const options = getIntegrationAuthOptions(integration)
  if (options.length === 0) return null
  if (authMethodKey) return options.find(option => option.key === authMethodKey) || null
  return options[0]
}

function authOptionLabel(option: Pick<IntegrationAuthOption, 'displayName' | 'type' | 'key'>) {
  if (option.displayName && option.displayName !== option.key) return option.displayName
  if (option.type.includes('OAUTH2')) return 'OAuth'
  if (option.type === 'SECRET_TEXT') return 'API key'
  if (option.type === 'BASIC_AUTH') return 'Basic auth'
  if (option.type === 'CUSTOM_AUTH') return 'Custom auth'
  return option.key
}

function isOAuthAuthOption(option?: Pick<IntegrationAuthOption, 'type'> | null) {
  return Boolean(option?.type.includes('OAUTH2'))
}

function defaultConnectionExternalId(alias: string, endUserExternalId?: string) {
  const suffix = endUserExternalId?.trim()
    ? endUserExternalId.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
    : 'default'
  return `${alias}-${suffix || 'user'}`
}

function NewConnectionDialog({
  open, onOpenChange, onCreated, workspaces, integrations, workspaceIntegrations, defaultWorkspaceId, defaultWorkspaceIntegrationId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void | Promise<void>
  workspaces: Workspace[]
  integrations: Integration[]
  workspaceIntegrations: WorkspaceIntegration[]
  defaultWorkspaceId?: string
  defaultWorkspaceIntegrationId?: string
}) {
  const [step, setStep] = useState<Step>('integration')
  const [integrationSearch, setIntegrationSearch] = useState('')
  const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null)
  const [selectedWorkspaceIntegration, setSelectedWorkspaceIntegration] = useState<WorkspaceIntegration | null>(null)
  const [authMethodKey, setAuthMethodKey] = useState('')
  const [showAllIntegrations, setShowAllIntegrations] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [workspaceId, setWorkspaceId] = useState('')
  const [pendingWorkspaceIntegrationId, setPendingWorkspaceIntegrationId] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)

  const [externalId, setExternalId] = useState('')
  const [externalIdTouched, setExternalIdTouched] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [endUserExternalId, setEndUserExternalId] = useState('')

  // OAuth app selection
  const [oauthApps, setOauthApps] = useState<OAuthAppOption[]>([])
  const [oauthPolicy, setOauthPolicy] = useState<OAuthAppAvailability | null>(null)
  const [oauthAppsLoading, setOauthAppsLoading] = useState(false)
  const [selectedOauthAppId, setSelectedOauthAppId] = useState<string | undefined>(undefined)

  const connectAbortRef = useRef<AbortController | null>(null)
  const completedRef = useRef(false)

  useEffect(() => {
    if (open) {
      const handoffWorkspaceIntegration = defaultWorkspaceIntegrationId
        ? workspaceIntegrations.find(item => item.id === defaultWorkspaceIntegrationId)
        : null
      setStep('integration')
      setSelectedIntegration(null)
      setSelectedWorkspaceIntegration(null)
      setAuthMethodKey('')
      setShowAllIntegrations(false)
      setExternalId('')
      setExternalIdTouched(false)
      setDisplayName('')
      setEndUserExternalId('')
      setIntegrationSearch('')
      setOauthApps([])
      setOauthPolicy(null)
      setOauthAppsLoading(false)
      setSelectedOauthAppId(undefined)
      setAdvancedOpen(false)
      setPendingWorkspaceIntegrationId(defaultWorkspaceIntegrationId || '')
      setWorkspaceId(handoffWorkspaceIntegration?.workspaceId || defaultWorkspaceId || (workspaces.length === 1 ? workspaces[0].id : ''))
      completedRef.current = false
    } else {
      // Dialog closed — abort any in-flight connect listener
      connectAbortRef.current?.abort()
      connectAbortRef.current = null
    }
  }, [open, defaultWorkspaceId, defaultWorkspaceIntegrationId, workspaces])

  const integrationMap = new Map(integrations.map(integration => [integration.name, integration]))
  const connectableIntegrations = integrations.filter(integrationUsesConnections)
  const authOptions = getIntegrationAuthOptions(selectedIntegration)
  const selectedAuthOption = getSelectedAuthOption(
    selectedIntegration,
    selectedWorkspaceIntegration?.authMethodKey || authMethodKey,
  )
  const usesOAuth = isOAuthAuthOption(selectedAuthOption)
  const workspaceIntegrationOptionsBase = workspaceIntegrations
    .filter(item => item.workspaceId === workspaceId)
    .map(item => ({ item, integration: integrationMap.get(item.integrationName) }))
    .filter((option): option is WorkspaceIntegrationConnectionOption => integrationUsesConnections(option.integration))
  const workspaceIntegrationOptions = workspaceIntegrationOptionsBase
    .filter(({ item, integration }) => {
      const needle = integrationSearch.trim().toLowerCase()
      if (!needle) return true
      return [
        item.displayName,
        item.alias,
        item.integrationName,
        integration.displayName,
      ].some(value => value?.toLowerCase().includes(needle))
    })
  const directOAuthRequiresCustomApp = usesOAuth && !selectedWorkspaceIntegration && oauthPolicy?.requiresCustomOAuthApp === true
  const directOAuthSetupBlocked = directOAuthRequiresCustomApp && !selectedOauthAppId

  const loadOAuthApps = (integrationName: string, authType?: string) => {
    setOauthApps([])
    setOauthPolicy(null)
    setSelectedOauthAppId(undefined)
    if (!integrationName || !authType?.includes('OAUTH2')) return

    setOauthAppsLoading(true)
    api.connect.availableOAuthApps(integrationName)
      .then(data => {
        const nextCustomApps = data.apps.filter(app => !app.isPlatform)
        setOauthApps(data.apps)
        setOauthPolicy({
          tenantOAuthAppsAllowed: data.tenantOAuthAppsAllowed,
          platformOAuthAvailable: data.platformOAuthAvailable,
          requiresCustomOAuthApp: data.requiresCustomOAuthApp,
          upgradeRequired: data.upgradeRequired,
          plan: data.plan,
          limit: data.limit,
          tenantAppCount: data.tenantAppCount,
          platformAppCount: data.platformAppCount,
          setupPath: data.setupPath,
          requiredPlan: data.requiredPlan,
        })
        if (data.platformOAuthAvailable === false && nextCustomApps[0]) {
          setSelectedOauthAppId(nextCustomApps[0].id)
        }
      })
      .catch(() => {
        setOauthApps([])
        setOauthPolicy(null)
      })
      .finally(() => setOauthAppsLoading(false))
  }

  const oauthSetupReturnTo = selectedIntegration
    ? `/connections?workspaceId=${encodeURIComponent(workspaceId)}&newConnection=1${
      selectedWorkspaceIntegration ? `&workspaceIntegrationId=${encodeURIComponent(selectedWorkspaceIntegration.id)}` : ''
    }`
    : '/connections'

  const selectIntegration = (integ: Integration) => {
    const defaultAuth = getIntegrationAuthOptions(integ)[0] || null
    setSelectedWorkspaceIntegration(null)
    setSelectedIntegration(integ)
    setAuthMethodKey(defaultAuth?.key || '')
    setDisplayName(integ.displayName)
    setExternalId(`${integ.name}-default`)
    setExternalIdTouched(false)
    setEndUserExternalId('')
    setStep('details')
    loadOAuthApps(integ.name, defaultAuth?.type)
  }

  const selectWorkspaceIntegration = ({ item, integration }: WorkspaceIntegrationConnectionOption) => {
    setSelectedWorkspaceIntegration(item)
    setSelectedIntegration(integration)
    setAuthMethodKey(item.authMethodKey || getIntegrationAuthOptions(integration)[0]?.key || '')
    setDisplayName(item.displayName || integration.displayName)
    setExternalId(defaultConnectionExternalId(item.alias))
    setExternalIdTouched(false)
    setEndUserExternalId('')
    setStep('details')
    setOauthApps([])
    setOauthPolicy(null)
    setSelectedOauthAppId(undefined)
  }

  const handleAuthMethodChange = (value: string) => {
    const nextOption = authOptions.find(option => option.key === value)
    setAuthMethodKey(value)
    setSelectedOauthAppId(undefined)
    loadOAuthApps(selectedIntegration?.name || '', nextOption?.type)
  }

  const handleEndUserChange = (value: string) => {
    setEndUserExternalId(value)
    if (selectedWorkspaceIntegration?.connectionStrategy === 'per_user' && !externalIdTouched) {
      setExternalId(defaultConnectionExternalId(selectedWorkspaceIntegration.alias, value))
    }
  }

  useEffect(() => {
    if (!open || !pendingWorkspaceIntegrationId || !workspaceId) return
    const option = workspaceIntegrationOptionsBase.find(({ item }) => item.id === pendingWorkspaceIntegrationId)
    if (!option) return

    selectWorkspaceIntegration(option)
    setPendingWorkspaceIntegrationId('')

    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      url.searchParams.delete('workspaceIntegrationId')
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }, [open, pendingWorkspaceIntegrationId, workspaceId, workspaceIntegrationOptionsBase])

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedIntegration) return
    if (!selectedAuthOption) return
    const isPerUserConnection = selectedWorkspaceIntegration?.connectionStrategy === 'per_user'
    if (isPerUserConnection && !endUserExternalId.trim()) {
      toast.error('Choose the end user this connection belongs to')
      return
    }
    if (directOAuthSetupBlocked) {
      toast.error(oauthPolicy?.tenantOAuthAppsAllowed === false
        ? 'Upgrade to Team to register your OAuth app for this provider.'
        : 'Register and select your OAuth app for this provider first.')
      return
    }
    setConnecting(true)

    try {
      // Create a connect session — works for ALL auth types
      const { token, connectUrl } = await api.connect.createToken({
        integrationName: selectedIntegration.name,
        workspaceIntegrationId: selectedWorkspaceIntegration?.id,
        authMethodKey: selectedWorkspaceIntegration ? selectedWorkspaceIntegration.authMethodKey || undefined : selectedAuthOption.key,
        connectionName: displayName.trim(),
        externalId: externalId.trim(),
        endUserId: isPerUserConnection ? endUserExternalId.trim() : undefined,
        workspaceId,
        scope: isPerUserConnection ? 'USER' : 'WORKSPACE',
        oauthAppMode: usesOAuth && selectedOauthAppId ? 'custom' : undefined,
        oauthAppId: usesOAuth && selectedOauthAppId ? selectedOauthAppId : undefined,
      })

      // Always open the hosted connect page — it handles init, sets CSRF cookie,
      // and redirects to OAuth provider internally. This prevents session fixation attacks.
      const popup = window.open(connectUrl, 'weavz-connect', 'width=500,height=650,popup=yes')

      if (!popup) {
        toast.error('Please allow popups for this site to connect your account.')
        setConnecting(false)
        return
      }

      // Abort any previous connect listener before starting a new one
      connectAbortRef.current?.abort()
      const controller = new AbortController()
      connectAbortRef.current = controller
      completedRef.current = false
      const shouldAttachToWorkspaceIntegration = Boolean(
        selectedWorkspaceIntegration &&
        selectedWorkspaceIntegration.connectionStrategy !== 'per_user',
      )

      const apiUrl = import.meta.env.VITE_API_URL || window.location.origin
      const expectedOrigin = new URL(apiUrl).origin
      const finishConnection = async (connectionId?: string | null) => {
        if (completedRef.current) return
        completedRef.current = true
        controller.abort()

        let attached = false
        try {
          if (connectionId && selectedWorkspaceIntegration && selectedWorkspaceIntegration.connectionStrategy !== 'per_user') {
            await api.workspaceIntegrations.update(workspaceId, selectedWorkspaceIntegration.id, { connectionId })
            attached = true
          }
        } catch (err) {
          toastApiError(err, 'Connection created, but the workspace integration was not updated')
          await onCreated()
          setConnecting(false)
          return
        } finally {
          if (attached || !shouldAttachToWorkspaceIntegration) setConnecting(false)
        }

        toast.success(isPerUserConnection ? 'End-user connection created' : attached ? 'Connection created and attached' : 'Connection created')
        onOpenChange(false)
        await onCreated()
        setConnecting(false)
      }

      const pollCompletion = () => {
        let attempts = 0
        const poll = async () => {
          if (controller.signal.aborted || completedRef.current) return
          attempts += 1
          try {
            const session = await api.connect.pollSession(token)
            if (controller.signal.aborted || completedRef.current) return
            if (session.status === 'COMPLETED' && session.connectionId) {
              await finishConnection(session.connectionId)
              return
            }
            if (session.status === 'FAILED') {
              completedRef.current = true
              controller.abort()
              toast.error(`Connection failed: ${session.error || 'Unknown error'}`)
              setConnecting(false)
              return
            }
          } catch {
            // The popup postMessage path will still complete if polling has a transient issue.
          }
          if (attempts < 120) window.setTimeout(poll, 1500)
        }
        window.setTimeout(poll, 1500)
      }

      const handler = (event: MessageEvent) => {
        if (completedRef.current) return
        if (event.origin !== expectedOrigin && event.origin !== window.location.origin) return
        if (event.data?.type !== 'weavz-connect-result') return

        if (event.data.status === 'error') {
          completedRef.current = true
          controller.abort()
          toast.error(`Connection failed: ${event.data.error}`)
          setConnecting(false)
          return
        }

        const connectionId = event.data.connectionId || null
        if (connectionId || !shouldAttachToWorkspaceIntegration) {
          void finishConnection(connectionId)
        }
      }

      window.addEventListener('message', handler, { signal: controller.signal })
      pollCompletion()

      // Fallback: poll for popup close
      let closedChecks = 0
      const interval = setInterval(() => {
        if (controller.signal.aborted) {
          clearInterval(interval)
          return
        }
        if (popup.closed) {
          closedChecks += 1
          if (closedChecks > 8 && !completedRef.current) {
            clearInterval(interval)
            controller.abort()
            setConnecting(false)
          }
        }
      }, 500)
    } catch (err) {
      toastApiError(err, 'Failed to start connection flow')
      setConnecting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button>
          <Plus className="mr-2 size-4" /> New Connection
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {step === 'integration' ? 'Choose what to connect' : `Connect ${selectedIntegration?.displayName}`}
          </DialogTitle>
          <DialogDescription>
            {step === 'integration'
              ? 'Start from a configured workspace integration so this connection can be used immediately.'
              : 'Name your connection and open the secure connect page'}
          </DialogDescription>
        </DialogHeader>

        {step === 'integration' ? (
          <div className="min-w-0 space-y-4">
            {workspaces.length > 1 && (
              <div className="space-y-2">
                <Label>Workspace</Label>
                <WorkspaceSelector
                  workspaces={workspaces}
                  value={workspaceId}
                  onValueChange={(value) => {
                    setWorkspaceId(value)
                    setSelectedWorkspaceIntegration(null)
                    setSelectedIntegration(null)
                    setShowAllIntegrations(false)
                  }}
                  mode="required"
                  className="w-full h-9 text-sm"
                />
              </div>
            )}

            {!workspaceId ? (
              <div className="rounded-lg border border-dashed p-6 text-center">
                <FolderKanban className="mx-auto mb-3 size-8 text-muted-foreground/40" />
                <p className="text-sm font-medium">Select a workspace first</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Connections are scoped to the workspace where they will be resolved.
                </p>
              </div>
            ) : workspaceIntegrationOptionsBase.length > 0 && !showAllIntegrations ? (
              <WorkspaceIntegrationConnectionPicker
                options={workspaceIntegrationOptions}
                search={integrationSearch}
                onSearchChange={setIntegrationSearch}
                onSelect={selectWorkspaceIntegration}
                onShowAll={() => setShowAllIntegrations(true)}
              />
            ) : (
              <div className="min-w-0 space-y-3">
                {workspaceIntegrationOptions.length === 0 && !showAllIntegrations && (
                  <div className="rounded-lg border bg-muted/30 p-3 text-sm">
                    <div className="flex gap-2">
                      <Blocks className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0">
                        <p className="font-medium">No connectable workspace integrations yet</p>
                        <p className="mt-1 break-words text-xs leading-relaxed text-muted-foreground">
                          Add an integration to the workspace first when you want MCP tools, triggers, partials, and the playground to stay in sync.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
                {showAllIntegrations && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowAllIntegrations(false)}
                  >
                    Back to workspace integrations
                  </Button>
                )}
                <IntegrationPicker
                  integrations={connectableIntegrations}
                  loading={false}
                  search={integrationSearch}
                  onSearchChange={setIntegrationSearch}
                  onSelect={selectIntegration}
                />
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleConnect} className="space-y-4">
            {/* Workspace selector (shown when no default was provided) */}
            {!defaultWorkspaceId && workspaces.length > 1 && !selectedWorkspaceIntegration && (
              <div className="space-y-2">
                <Label>Workspace</Label>
                <WorkspaceSelector
                  workspaces={workspaces}
                  value={workspaceId}
                  onValueChange={setWorkspaceId}
                  mode="required"
                  className="w-full h-9 text-sm"
                />
              </div>
            )}
            {selectedWorkspaceIntegration && (
              <div className="rounded-lg border bg-muted/30 p-3">
                <div className="flex items-start gap-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-background">
                    <Link2 className="size-4 text-muted-foreground" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium">
                        {selectedWorkspaceIntegration.displayName || selectedIntegration?.displayName}
                      </p>
                      <Badge variant="outline" className="text-[10px]">
                        {selectedWorkspaceIntegration.alias}
                      </Badge>
                      <ConnectionStrategyBadge strategy={selectedWorkspaceIntegration.connectionStrategy} />
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {selectedWorkspaceIntegration.connectionStrategy === 'per_user'
                        ? 'Choose an end user below. This creates a user-scoped connection that the per-user integration can resolve at runtime.'
                        : 'After the secure connect flow completes, this connection will be attached to the workspace integration.'}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {!selectedWorkspaceIntegration && authOptions.length > 1 && (
              <div className="space-y-2">
                <Label>Auth Method</Label>
                <Select value={authMethodKey} onValueChange={handleAuthMethodChange}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose auth method" />
                  </SelectTrigger>
                  <SelectContent>
                    {authOptions.map(option => (
                      <SelectItem key={option.key} value={option.key}>
                        {authOptionLabel(option)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* OAuth app selection for OAuth2 integrations */}
            {usesOAuth && !selectedWorkspaceIntegration && oauthAppsLoading && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground py-1">
                <Loader2 className="size-3.5 animate-spin" />
                Loading OAuth apps...
              </div>
            )}
            {usesOAuth && !selectedWorkspaceIntegration && !oauthAppsLoading && oauthApps.length === 0 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
                <div className="flex gap-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-amber-500/30 bg-background">
                    <KeyRound className="size-4 text-amber-600 dark:text-amber-400" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      {oauthPolicy?.tenantOAuthAppsAllowed === false ? 'Team plan required for this provider' : 'Register your OAuth app'}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {oauthPolicy?.tenantOAuthAppsAllowed === false
                        ? `Weavz does not provide managed OAuth for this integration yet. Upgrade to Team, then register your provider OAuth credentials. Current plan: ${oauthPolicy.plan || 'free'}.`
                        : 'Weavz does not provide managed OAuth for this integration yet. Register your provider OAuth credentials, then select them here.'}
                    </p>
                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      className="mt-3"
                    >
                      {oauthPolicy?.tenantOAuthAppsAllowed === false ? (
                        <Link to="/billing">View plans</Link>
                      ) : (
                        <Link
                          to="/settings"
                          search={{
                            tab: 'oauth-apps',
                            oauthIntegration: selectedIntegration?.name || '',
                            returnTo: oauthSetupReturnTo,
                          }}
                        >
                          Open OAuth Apps
                        </Link>
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            )}
            {usesOAuth && !selectedWorkspaceIntegration && !oauthAppsLoading && oauthApps.some(app => !app.isPlatform) && (
              <div className="space-y-2">
                <Label>Custom OAuth App</Label>
                <div className="grid gap-2">
                  {oauthPolicy?.platformOAuthAvailable !== false && (
                    <button
                      type="button"
                      onClick={() => setSelectedOauthAppId(undefined)}
                      className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                        !selectedOauthAppId
                          ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                          : 'border-border hover:border-muted-foreground/30 hover:bg-muted/50'
                      }`}
                    >
                      <div className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${
                        !selectedOauthAppId ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/30'
                      }`}>
                        {!selectedOauthAppId && <Check className="size-2.5" />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="min-w-0 truncate text-sm font-medium">Weavz managed</p>
                        <p className="text-xs text-muted-foreground">Default platform OAuth app</p>
                      </div>
                    </button>
                  )}
                  {oauthApps.filter(app => !app.isPlatform).map(app => {
                    const isSelected = selectedOauthAppId === app.id
                    return (
                      <button
                        key={app.id}
                        type="button"
                        onClick={() => setSelectedOauthAppId(app.id)}
                        className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                          isSelected
                            ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                            : 'border-border hover:border-muted-foreground/30 hover:bg-muted/50'
                        }`}
                      >
                        <div className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${
                          isSelected ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/30'
                        }`}>
                          {isSelected && <Check className="size-2.5" />}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <p className="min-w-0 truncate text-sm font-medium">{app.label}</p>
                            {app.isDefault && <Badge variant="outline" className="text-[10px]">Default</Badge>}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            Tenant-owned credentials
                            {app.clientId ? ` · ${app.clientId.slice(0, 10)}...` : ''}
                          </p>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
            {selectedWorkspaceIntegration?.connectionStrategy === 'per_user' && (
              <EndUserExternalIdSelector
                workspaceId={workspaceId}
                value={endUserExternalId}
                onChange={handleEndUserChange}
                label="Connection owner"
                description="This account will only be used when requests run for the selected end user."
              />
            )}
            <div className="rounded-md border bg-muted/20">
              <button
                type="button"
                onClick={() => setAdvancedOpen(prev => !prev)}
                className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
              >
                <span>
                  <span className="block text-sm font-medium">Advanced details</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    Rename the connection or customize the API external ID.
                  </span>
                </span>
                <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', advancedOpen && 'rotate-180')} />
              </button>
              {advancedOpen && (
                <div className="space-y-3 border-t p-3">
                  <div className="space-y-2">
                    <Label htmlFor="conn-name">Display Name</Label>
                    <Input
                      id="conn-name"
                      value={displayName}
                      onChange={e => setDisplayName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="conn-ext-id">External ID</Label>
                    <Input
                      id="conn-ext-id"
                      value={externalId}
                      onChange={e => {
                        setExternalId(e.target.value)
                        setExternalIdTouched(true)
                      }}
                      required
                    />
                    <p className="text-xs text-muted-foreground">
                      Unique identifier for resolving this connection via API.
                    </p>
                  </div>
                </div>
              )}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStep('integration')}>
                Back
              </Button>
              <Button
                type="submit"
                disabled={
                  connecting ||
                  !workspaceId ||
                  !displayName.trim() ||
                  !externalId.trim() ||
                  oauthAppsLoading ||
                  directOAuthSetupBlocked ||
                  (selectedWorkspaceIntegration?.connectionStrategy === 'per_user' && !endUserExternalId.trim()) ||
                  !selectedAuthOption
                }
              >
                {connecting ? 'Connecting...' : (
                  <>
                    Connect
                    <ExternalLink className="ml-1.5 size-3.5" />
                  </>
                )}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function WorkspaceIntegrationConnectionPicker({
  options,
  search,
  onSearchChange,
  onSelect,
  onShowAll,
}: {
  options: WorkspaceIntegrationConnectionOption[]
  search: string
  onSearchChange: (value: string) => void
  onSelect: (option: WorkspaceIntegrationConnectionOption) => void
  onShowAll: () => void
}) {
  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={e => onSearchChange(e.target.value)}
          placeholder="Search configured integrations..."
          className="pl-9"
        />
      </div>
      <div className="max-h-[330px] overflow-y-auto rounded-lg border">
        {options.length === 0 ? (
          <div className="p-6 text-center text-sm text-muted-foreground">
            No configured integrations match that search.
          </div>
        ) : options.map(option => {
          const displayName = option.item.displayName || option.integration.displayName
          return (
            <button
              key={option.item.id}
              type="button"
              onClick={() => onSelect(option)}
              className="flex w-full items-center gap-3 border-b p-3 text-left transition-colors last:border-b-0 hover:bg-muted/50"
            >
              {option.integration.logoUrl ? (
                <img
                  src={option.integration.logoUrl}
                  alt=""
                  className="size-9 shrink-0 rounded-lg border bg-background object-contain p-1"
                  onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                />
              ) : (
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted text-sm font-semibold text-muted-foreground">
                  {displayName[0]?.toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-sm font-medium">{displayName}</span>
                  <Badge variant="outline" className="text-[10px]">{option.item.alias}</Badge>
                  <ConnectionStrategyBadge strategy={option.item.connectionStrategy} />
                </div>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {option.integration.displayName} connection for this workspace
                </p>
              </div>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
            </button>
          )
        })}
      </div>
      <Button type="button" variant="outline" size="sm" onClick={onShowAll} className="w-full">
        Connect a different integration
      </Button>
    </div>
  )
}

function ConnectionStrategyBadge({ strategy }: { strategy: WorkspaceIntegration['connectionStrategy'] }) {
  const label = strategy === 'fixed'
    ? 'Fixed'
    : strategy === 'per_user_with_fallback'
      ? 'Fallback'
      : 'Per user'
  return <Badge variant="secondary" className="text-[10px]">{label}</Badge>
}
