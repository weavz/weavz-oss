import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useState, useCallback, useRef, type ComponentType, type ReactNode } from 'react'
import {
  Plus, Trash2, Cable, Settings, Blocks, Pencil,
  Users, MoreHorizontal, Link2, Mail,
  Server, Zap, Layers, Terminal, ArrowRight, CheckCircle2,
  AlertTriangle, Wrench, Code2, Radio, ChevronDown, ShieldCheck, Clock,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { McpModeControl } from '@/components/mcp-mode-control'
import { WeavzClientSetup } from '@/components/weavz-client-setup'
import { AccountStrategyChoice } from '@/components/account-strategy-choice'
import { PageHeader } from '@/components/page-header'
import { IntegrationPicker } from '@/components/integration-picker'
import { InfoHint } from '@/components/info-hint'
import { CopyableValue } from '@/components/copyable-value'
import {
  ConnectionInlineIdentity,
  ConnectionSelectItemLabel,
  ConnectionSelectValue,
  connectionTextValue,
} from '@/components/connection-identity'
import { ApprovalStatusBadge, sourceLabel } from '@/components/approvals/approval-detail-panel'
import {
  api, type Workspace, type Connection, type WorkspaceIntegration,
  type Integration, type EndUser, type McpServer, type TriggerSource,
  type InputPartial, type ApprovalRequest, type ApprovalPolicy,
  type AdvancedCodeSettings, type AdvancedCodeStorageMountScope,
  type PersistenceScope, type PersistenceSettings, type LocalBrowserRuntime,
  type LocalBrowserSettings, type IntegrationAuthOption, ApiError,
} from '@/lib/api'
import { toast } from 'sonner'
import { formatDate, formatRelativeDate, copyToClipboard } from '@/lib/utils'
import { useDashboardExperience } from '@/lib/dashboard-experience'
import { useCanManageOrganization } from '@/lib/dashboard-authority'
import { cn } from '@/lib/utils'
import { setActiveWorkspaceId } from '@/lib/workspace-url'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'
import {
  ADVANCED_CODE_DEFAULT_TIMEOUT_SECONDS,
  ADVANCED_CODE_MAX_TIMEOUT_SECONDS,
  ADVANCED_CODE_MIN_TIMEOUT_SECONDS,
  integrationUsesConnections,
  supportsLocalBrowserSettings,
  supportsPersistenceSettings,
} from '@/lib/workspace-integration-settings'

export const Route = createFileRoute('/_dashboard/workspaces_/$workspaceId')({
  component: WorkspaceDetailPage,
})

type Tab = 'overview' | 'integrations' | 'connections' | 'mcp' | 'triggers' | 'partials' | 'approvals' | 'users' | 'settings'
const WORKSPACE_TABS: Tab[] = ['overview', 'integrations', 'connections', 'mcp', 'triggers', 'partials', 'approvals', 'users', 'settings']

const SUPPORTING_SECTIONS = {
  connections: 'Connections', catalog: 'App catalog', users: 'Users', mcp: 'MCP servers',
  triggers: 'Triggers', inputs: 'Saved inputs', approvals: 'Approvals', rules: 'Approval rules', keys: 'API keys',
} as const
type SupportingSection = keyof typeof SUPPORTING_SECTIONS
type SectionStatus = 'loading' | 'ready' | 'error'
const sectionKeys = Object.keys(SUPPORTING_SECTIONS) as SupportingSection[]
function sectionStatuses(snapshot?: WorkspaceDetailSnapshot | null): Record<SupportingSection, SectionStatus> {
  const loaded = snapshot ? snapshot.loadedSections ?? sectionKeys : []
  return Object.fromEntries(sectionKeys.map(key => [key, loaded.includes(key) ? 'ready' : 'loading'])) as Record<SupportingSection, SectionStatus>
}

interface WorkspaceDetailSnapshot {
  workspace: Workspace
  workspaceIntegrations: WorkspaceIntegration[]
  connections: Connection[]
  integrationList: Integration[]
  endUsers: EndUser[]
  mcpServers: McpServer[]
  triggers: TriggerSource[]
  partials: InputPartial[]
  approvals: ApprovalRequest[]
  approvalPolicies: ApprovalPolicy[]
  apiKeyCount: number
  loadedSections?: SupportingSection[]
}

function workspaceDetailCacheKey(workspaceId: string) {
  return `workspaces:detail:${workspaceId}`
}

function isWorkspaceTab(value: string | null): value is Tab {
  return Boolean(value && WORKSPACE_TABS.includes(value as Tab))
}

function getInitialWorkspaceTab(): Tab {
  if (typeof window === 'undefined') return 'overview'
  const tab = new URLSearchParams(window.location.search).get('tab')
  return isWorkspaceTab(tab) ? tab : 'overview'
}

function WorkspaceDetailPage() {
  const canManage = useCanManageOrganization()
  const { mode } = useDashboardExperience()
  const { workspaceId } = Route.useParams()
  const cachedSnapshot = useRef(readDashboardRouteCache<WorkspaceDetailSnapshot>(workspaceDetailCacheKey(workspaceId))).current
  const [workspace, setWorkspace] = useState<Workspace | null>(() => cachedSnapshot?.workspace ?? null)
  const [workspaceIntegrations, setWorkspaceIntegrations] = useState<WorkspaceIntegration[]>(() => cachedSnapshot?.workspaceIntegrations ?? [])
  const [connections, setConnections] = useState<Connection[]>(() => cachedSnapshot?.connections ?? [])
  const [integrationList, setIntegrationList] = useState<Integration[]>(() => cachedSnapshot?.integrationList ?? [])
  const [endUsers, setEndUsers] = useState<EndUser[]>(() => cachedSnapshot?.endUsers ?? [])
  const [mcpServers, setMcpServers] = useState<McpServer[]>(() => cachedSnapshot?.mcpServers ?? [])
  const [triggers, setTriggers] = useState<TriggerSource[]>(() => cachedSnapshot?.triggers ?? [])
  const [partials, setPartials] = useState<InputPartial[]>(() => cachedSnapshot?.partials ?? [])
  const [approvals, setApprovals] = useState<ApprovalRequest[]>(() => cachedSnapshot?.approvals ?? [])
  const [approvalPolicies, setApprovalPolicies] = useState<ApprovalPolicy[]>(() => cachedSnapshot?.approvalPolicies ?? [])
  const [apiKeyCount, setApiKeyCount] = useState(() => cachedSnapshot?.apiKeyCount ?? 0)
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [sectionStatus, setSectionStatus] = useState(() => sectionStatuses(cachedSnapshot))
  const snapshotRef = useRef<WorkspaceDetailSnapshot | null>(cachedSnapshot)
  const loadRequestId = useRef(0)
  const displayedWorkspaceId = useRef(workspaceId)
  const [tab, setTab] = useState<Tab>(getInitialWorkspaceTab)
  const [addIntegrationOpen, setAddIntegrationOpen] = useState(false)

  const integrationMap = new Map(integrationList.map(p => [p.name, p]))

  const applySnapshot = useCallback((snapshot: WorkspaceDetailSnapshot | null) => {
    setWorkspace(snapshot?.workspace ?? null)
    setWorkspaceIntegrations(snapshot?.workspaceIntegrations ?? [])
    setConnections(snapshot?.connections ?? [])
    setIntegrationList(snapshot?.integrationList ?? [])
    setEndUsers(snapshot?.endUsers ?? [])
    setMcpServers(snapshot?.mcpServers ?? [])
    setTriggers(snapshot?.triggers ?? [])
    setPartials(snapshot?.partials ?? [])
    setApprovals(snapshot?.approvals ?? [])
    setApprovalPolicies(snapshot?.approvalPolicies ?? [])
    setApiKeyCount(snapshot?.apiKeyCount ?? 0)
  }, [])

  const loadSupporting = useCallback(async (requestId: number, only: SupportingSection[] = sectionKeys) => {
    setSectionStatus(current => ({ ...current, ...Object.fromEntries(only.map(key => [key, 'loading'])) }))
    const read = async <T,>(key: SupportingSection, fetch: () => Promise<T>, patch: (data: T) => Partial<WorkspaceDetailSnapshot>) => {
      if (!only.includes(key)) return
      try {
        const data = await fetch()
        if (requestId !== loadRequestId.current || snapshotRef.current?.workspace.id !== workspaceId) return
        const current = snapshotRef.current
        const next = { ...current, ...patch(data), loadedSections: [...new Set([...(current.loadedSections ?? []), key])] }
        snapshotRef.current = next
        applySnapshot(next)
        writeDashboardRouteCache(workspaceDetailCacheKey(workspaceId), next)
        setSectionStatus(current => ({ ...current, [key]: 'ready' }))
      } catch {
        if (requestId === loadRequestId.current) setSectionStatus(current => ({ ...current, [key]: 'error' }))
      }
    }
    await Promise.all([
      read('connections', api.connections.list, data => ({ connections: data.connections })),
      read('catalog', api.integrations.list, data => ({ integrationList: data.integrations })),
      read('users', () => api.endUsers.list(workspaceId), data => ({ endUsers: data.endUsers })),
      read('mcp', api.mcpServers.list, data => ({ mcpServers: data.servers })),
      read('triggers', () => api.triggers.list({ workspaceId }), data => ({ triggers: data.triggers })),
      read('inputs', () => api.partials.list({ workspaceId }), data => ({ partials: data.partials })),
      read('approvals', () => api.approvals.list({ workspaceId, status: 'pending', limit: 20 }), data => ({ approvals: data.approvals })),
      read('rules', api.approvalPolicies.list, data => ({ approvalPolicies: data.policies.filter(policy => !policy.workspaceId || policy.workspaceId === workspaceId) })),
      read('keys', api.apiKeys.list, data => ({ apiKeyCount: data.total })),
    ])
  }, [workspaceId, applySnapshot])

  const load = useCallback(() => {
    const requestId = ++loadRequestId.current
    setRefreshing(true)
    setLoadError(null)
    const cached = readDashboardRouteCache<WorkspaceDetailSnapshot>(workspaceDetailCacheKey(workspaceId))
    const previous = displayedWorkspaceId.current === workspaceId ? snapshotRef.current ?? cached : cached
    if (displayedWorkspaceId.current !== workspaceId) setAddIntegrationOpen(false)
    snapshotRef.current = previous
    applySnapshot(previous)
    setSectionStatus(sectionStatuses(previous))
    if (!previous) setLoading(true)
    displayedWorkspaceId.current = workspaceId
    Promise.all([api.workspaces.get(workspaceId), api.workspaceIntegrations.list(workspaceId)])
      .then(async ([workspaceData, integrationData]) => {
        if (requestId !== loadRequestId.current) return
        const snapshot: WorkspaceDetailSnapshot = {
          connections: [], integrationList: [], endUsers: [], mcpServers: [], triggers: [],
          partials: [], approvals: [], approvalPolicies: [], apiKeyCount: 0, loadedSections: [],
          ...previous, workspace: workspaceData.workspace, workspaceIntegrations: integrationData.integrations,
        }
        snapshotRef.current = snapshot
        applySnapshot(snapshot)
        writeDashboardRouteCache(workspaceDetailCacheKey(workspaceId), snapshot)
        setLoading(false)
        // Supporting reads settle independently after the workspace is visible.
        await loadSupporting(requestId)
      })
      .catch((error: unknown) => {
        if (requestId !== loadRequestId.current) return
        const unavailable = error instanceof ApiError && (error.status === 403 || error.status === 404)
        if (unavailable) { snapshotRef.current = null; applySnapshot(null) }
        setLoadError(unavailable ? 'The workspace is unavailable or you do not have access.' : 'Workspace data could not be loaded. Try again.')
      })
      .finally(() => {
        if (requestId !== loadRequestId.current) return
        setLoading(false)
        setRefreshing(false)
      })
  }, [workspaceId, applySnapshot, loadSupporting])

  const retrySupporting = useCallback(() => {
    const failed = sectionKeys.filter(key => sectionStatus[key] === 'error')
    const requestId = loadRequestId.current
    setRefreshing(true)
    void loadSupporting(requestId, failed).finally(() => {
      if (requestId === loadRequestId.current) setRefreshing(false)
    })
  }, [sectionStatus, loadSupporting])

  useEffect(() => {
    load()
    return () => { loadRequestId.current++ }
  }, [load])

  useEffect(() => {
    setActiveWorkspaceId(workspaceId)
  }, [workspaceId])

  useEffect(() => {
    if (loading || typeof window === 'undefined') return
    const url = new URL(window.location.href)
    const requestedTab = url.searchParams.get('tab')
    if (isWorkspaceTab(requestedTab) && requestedTab !== tab) setTab(requestedTab)

    if (url.searchParams.get('newIntegration') === '1') {
      setTab('integrations')
      setAddIntegrationOpen(true)
      url.searchParams.set('tab', 'integrations')
      url.searchParams.delete('newIntegration')
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }, [loading])

  const setActiveTab = useCallback((nextTab: Tab) => {
    setTab(nextTab)
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (nextTab === 'overview') url.searchParams.delete('tab')
    else url.searchParams.set('tab', nextTab)
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])

  if (loading || (workspace && workspace.id !== workspaceId)) {
    return (
      <div>
        <Skeleton className="h-8 w-48 mb-2" />
        <Skeleton className="h-4 w-32 mb-6" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }

  if (!workspace) {
    return (
      <Alert variant="destructive" className="text-foreground">
        <AlertTriangle className="size-4" />
        <AlertTitle>Workspace could not be loaded</AlertTitle>
        <AlertDescription className="text-muted-foreground">
          <p>{loadError || 'Try loading the workspace again.'}</p>
          <Button variant="outline" size="sm" className="mt-3 w-fit" onClick={load} disabled={refreshing}>Retry</Button>
        </AlertDescription>
      </Alert>
    )
  }

  const workspaceConnections = connections.filter(c =>
    c.scope === 'WORKSPACE' && c.workspaceId === workspaceId
  )
  const workspaceServers = mcpServers.filter(server => server.workspaceId === workspaceId)
  const workspaceTriggers = triggers.filter(trigger => trigger.workspaceId === workspaceId)
  const pendingApprovals = approvals.filter(approval => approval.status === 'pending')

  const ready = (key: SupportingSection) => sectionStatus[key] === 'ready'
  const configurationReady = ready('catalog') && ready('connections') && ready('mcp')
  const failedSections = sectionKeys.filter(key => sectionStatus[key] === 'error')
  const supportingReady = sectionKeys.every(ready)
  const tabSections: Partial<Record<Tab, SupportingSection[]>> = {
    connections: ['connections'], mcp: ['mcp'], triggers: ['triggers'], partials: ['inputs'],
    approvals: ['approvals'], users: ['users'],
  }
  const selectedSections = tabSections[tab] ?? []
  const selectedReady = selectedSections.every(ready)
  const countLabel = (label: string, key: SupportingSection, count: number) => ready(key) ? `${label} (${count})` : label

  const tabs: { value: Tab; label: string }[] = [
    { value: 'overview', label: 'Overview' },
    { value: 'integrations', label: `Apps (${workspaceIntegrations.length})` },
    { value: 'connections', label: countLabel('Connections', 'connections', workspaceConnections.length) },
    { value: 'mcp', label: 'Connect your AI' },
    { value: 'triggers', label: countLabel('Triggers', 'triggers', workspaceTriggers.length) },
    { value: 'approvals', label: ready('approvals') ? `Approvals (${pendingApprovals.length}${pendingApprovals.length === 20 ? '+' : ''})` : 'Approvals' },
    { value: 'users', label: countLabel('Users', 'users', endUsers.length) },
    { value: 'settings', label: 'Settings' },
  ]

  return (
    <div>
      <PageHeader
        title={workspace.name}
        description="MCP Workspace · Your apps and accounts, available through one endpoint"
        icon={Blocks}
        breadcrumbs={[
          { label: 'MCP Workspaces', to: '/workspaces' },
          { label: workspace.name },
        ]}
      >
        <Button asChild variant="outline" size="sm">
          <Link to="/playground" search={{ workspaceId, playgroundTab: 'actions' }}>
            <Terminal className="mr-2 size-4" /> Playground
          </Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link to="/connections" search={{ workspaceId, newConnection: '1' }}>
            <Cable className="mr-2 size-4" /> Connect Account
          </Link>
        </Button>
        {configurationReady ? <AddWorkspaceIntegrationDialog
          key={workspaceId}
          workspaceId={workspaceId}
          integrations={integrationList}
          existingIntegrations={workspaceIntegrations}
          connections={connections}
          mcpServers={workspaceServers}
          open={addIntegrationOpen}
          onOpenChange={setAddIntegrationOpen}
          onCreated={load}
        /> : <Button size="sm" disabled>Add Integration</Button>}
      </PageHeader>
      {!canManage && <p className="mb-5 text-sm text-muted-foreground">An owner or admin manages app configuration and shared accounts. You can connect your own account to apps already enabled for you.</p>}

      {loadError && (
        <Alert variant="destructive" className="mb-6 text-foreground">
          <AlertTriangle className="size-4" />
          <AlertTitle>Workspace refresh failed</AlertTitle>
          <AlertDescription className="text-muted-foreground">
            <p>Showing the last loaded workspace data. Try refreshing it.</p>
            <Button variant="outline" size="sm" className="mt-3 w-fit" onClick={load} disabled={refreshing}>Retry</Button>
          </AlertDescription>
        </Alert>
      )}

      {failedSections.length > 0 && <Alert className="mb-6">
        <AlertTriangle className="size-4" />
        <AlertTitle>Some workspace details could not be refreshed</AlertTitle>
        <AlertDescription>
          <p>{failedSections.map(key => SUPPORTING_SECTIONS[key]).join(', ')}. Your workspace and configured apps are still available.</p>
          <Button variant="outline" size="sm" className="mt-3" disabled={refreshing} onClick={retrySupporting}>Retry supporting data</Button>
        </AlertDescription>
      </Alert>}

      <div className="flex gap-1 border-b mb-6 overflow-x-auto">
        {tabs.filter(item => ['overview', 'integrations', 'mcp'].includes(item.value) || item.value === tab).map(t => (
          <button
            key={t.value}
            onClick={() => setActiveTab(t.value)}
            className={cn(
              'px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap',
              tab === t.value
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground hover:border-border',
            )}
          >
            {t.label}
          </button>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="ghost" className="ml-auto shrink-0 rounded-none">Advanced <ChevronDown className="size-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild><Link to="/approvals" search={{ workspaceId, view: 'policies' }}>Approval rules</Link></DropdownMenuItem>
            <DropdownMenuItem asChild><Link to="/partials" search={{ workspaceId }}>Saved inputs</Link></DropdownMenuItem>
            <DropdownMenuSeparator />
            {tabs.filter(item => !['overview', 'integrations', 'mcp'].includes(item.value)).map(item => <DropdownMenuItem key={item.value} onClick={() => setActiveTab(item.value)}>{item.label}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {tab === 'overview' && !supportingReady && <section className="rounded-lg border p-5">
        <h2 className="font-semibold">Configured apps ({workspaceIntegrations.length})</h2>
        <p role="status" className="mt-2 text-sm text-muted-foreground">{failedSections.length ? 'Supporting details are unavailable. You can review your configured apps or retry above.' : 'Loading supporting workspace details…'}</p>
        <ul className="mt-4 divide-y">{workspaceIntegrations.map(item => <li key={item.id} className="flex flex-wrap justify-between gap-2 py-3"><span>{item.displayName || item.integrationName}</span><code className="text-sm text-muted-foreground">{item.alias}</code></li>)}</ul>
        <Button variant="outline" size="sm" className="mt-4" onClick={() => setActiveTab('integrations')}>Review apps</Button>
      </section>}
      {tab === 'overview' && supportingReady && (
        <WorkspaceOverviewTab
          workspace={workspace}
          integrations={workspaceIntegrations}
          connections={workspaceConnections}
          mcpServers={workspaceServers}
          triggers={workspaceTriggers}
          partials={partials}
          pendingApprovals={pendingApprovals}
          approvalPolicies={approvalPolicies}
          endUsers={endUsers}
          apiKeyCount={apiKeyCount}
          integrationMap={integrationMap}
          onTabChange={setActiveTab}
        />
      )}
      {tab === 'integrations' && (
        <IntegrationsTab
          key={workspaceId}
          workspaceId={workspaceId}
          integrations={workspaceIntegrations}
          integrationList={integrationList}
          integrationMap={integrationMap}
          connections={connections}
          mcpServers={workspaceServers}
          onUpdated={load}
          configurationReady={configurationReady}
          metadataStatus={sectionStatus.catalog}
        />
      )}
      {!selectedReady && <p role="status" className="rounded-lg border p-5 text-sm text-muted-foreground">{selectedSections.some(key => sectionStatus[key] === 'error') ? 'This section could not be loaded. Retry supporting data above.' : 'Loading this section…'}</p>}
      {tab === 'connections' && selectedReady && (
        <ConnectionsTab workspaceId={workspaceId} connections={workspaceConnections} integrationMap={integrationMap} />
      )}
      {tab === 'mcp' && selectedReady && (
        <McpServersTab workspaceId={workspaceId} workspaceName={workspace.name} servers={workspaceServers} />
      )}
      {tab === 'triggers' && selectedReady && (
        <TriggersTab workspaceId={workspaceId} triggers={workspaceTriggers} integrationMap={integrationMap} />
      )}
      {tab === 'partials' && selectedReady && (
        <PartialsTab workspaceId={workspaceId} partials={partials} integrationMap={integrationMap} />
      )}
      {tab === 'approvals' && selectedReady && (
        <ApprovalsTab
          workspaceId={workspaceId}
          approvals={approvals}
          policies={approvalPolicies}
          integrationMap={integrationMap}
        />
      )}
      {tab === 'users' && selectedReady && (
        <EndUsersTab
          key={workspaceId}
          workspaceId={workspaceId}
          endUsers={endUsers}
          workspaceIntegrations={workspaceIntegrations}
          integrationMap={integrationMap}
          onUpdated={load}
        />
      )}
      {tab === 'settings' && (
        <SettingsTab key={workspaceId} workspace={workspace} />
      )}
    </div>
  )
}

// ── Workspace Overview ────────────────────────────────────────────────

type TabChange = (tab: Tab) => void
type IconComponent = ComponentType<{ className?: string }>

function WorkspaceOverviewTab({
  workspace, integrations, connections, mcpServers, triggers, partials,
  pendingApprovals, approvalPolicies, endUsers, apiKeyCount, integrationMap, onTabChange,
}: {
  workspace: Workspace
  integrations: WorkspaceIntegration[]
  connections: Connection[]
  mcpServers: McpServer[]
  triggers: TriggerSource[]
  partials: InputPartial[]
  pendingApprovals: ApprovalRequest[]
  approvalPolicies: ApprovalPolicy[]
  endUsers: EndUser[]
  apiKeyCount: number
  integrationMap: Map<string, Integration>
  onTabChange: TabChange
}) {
  const connectionAwareIntegrations = integrations.filter(item =>
    integrationUsesConnections(integrationMap.get(item.integrationName))
  )
  const connectionRequired = connectionAwareIntegrations.filter(item =>
    item.connectionStrategy === 'fixed' || item.connectionStrategy === 'per_user_with_fallback'
  )
  const integrationsNeedingConnection = connectionRequired.filter(item =>
    !item.connectionId || (item.connectionStatus ? item.connectionStatus !== 'ACTIVE' : false)
  )
  const readyIntegrationCount = Math.max(0, integrations.length - integrationsNeedingConnection.length)
  const totalActionCount = integrations.reduce((count, item) => {
    const integration = integrationMap.get(item.integrationName)
    return count + (item.enabledActions?.length ?? (integration ? Object.keys(integration.actions).length : 0))
  }, 0)
  const hasRunnableSurface = mcpServers.length > 0 || triggers.length > 0

  return (
    <div className="space-y-6">
      <section className="rounded-lg border bg-card p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <Badge variant="outline" className="font-mono text-xs">{workspace.slug}</Badge>
              {integrationsNeedingConnection.length > 0 ? (
                <Badge variant="destructive" className="text-xs">{integrationsNeedingConnection.length} needs connection</Badge>
              ) : integrations.length > 0 ? (
                <Badge variant="default" className="text-xs">Ready to test</Badge>
              ) : (
                <Badge variant="secondary" className="text-xs">Setup pending</Badge>
              )}
            </div>
            <h2 className="text-lg font-semibold tracking-tight">Your MCP Workspace</h2>
            <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
              Add the apps you need, choose whose accounts they use, then connect your AI. Your MCP endpoint is already prepared.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:min-w-[420px]">
            <WorkspaceStat label="Actions" value={totalActionCount} />
            <WorkspaceStat label="Apps" value={integrations.length} />
            <WorkspaceStat label="Triggers" value={triggers.length} />
            <WorkspaceStat label="Users" value={endUsers.length} />
          </div>
        </div>
      </section>

      <section className="grid gap-3 md:grid-cols-3">
        <SetupStepCard
          step="01"
          icon={Blocks}
          title="Add integration"
          detail={`${readyIntegrationCount}/${integrations.length} ready`}
          complete={integrations.length > 0 && integrationsNeedingConnection.length === 0}
          onClick={() => onTabChange('integrations')}
        />
        <SetupStepCard
          step="02"
          icon={Cable}
          title="Connect account"
          detail={`${connections.length} workspace connection${connections.length === 1 ? '' : 's'}`}
          complete={integrations.length > 0 && (connectionAwareIntegrations.length === 0 || connections.length > 0 || connectionAwareIntegrations.every(item => item.connectionStrategy === 'per_user'))}
          onClick={() => onTabChange('connections')}
        />
        <SetupStepCard
          step="03"
          icon={Server}
          title="Connect your AI"
          detail="Choose Claude, ChatGPT, Codex or another client"
          complete={false}
          onClick={() => onTabChange('mcp')}
        />
      </section>

      {integrationsNeedingConnection.length > 0 && (
        <section className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-4 text-amber-600" />
            <div className="min-w-0">
              <h3 className="text-sm font-medium">Some shared accounts need attention</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Add or repair the selected connection for {integrationsNeedingConnection.map(item => item.alias).slice(0, 3).join(', ')}
                {integrationsNeedingConnection.length > 3 ? ` and ${integrationsNeedingConnection.length - 3} more` : ''}.
              </p>
            </div>
            <Button variant="outline" size="sm" className="ml-auto shrink-0" onClick={() => onTabChange('integrations')}>
              Review
            </Button>
          </div>
        </section>
      )}

      <section className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="rounded-lg border">
          <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold">Your apps</h3>
              <p className="text-xs text-muted-foreground">Apps and the accounts your AI can use.</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => onTabChange('integrations')}>
              Manage
            </Button>
          </div>
          {integrations.length === 0 ? (
            <EmptyWorkspaceResource
              icon={Blocks}
              title="No apps yet"
              description="Add an app, then connect a private account or choose one shared team account."
              actionLabel="Add integrations"
              onAction={() => onTabChange('integrations')}
            />
          ) : (
            <div className="divide-y">
              {integrations.slice(0, 5).map(item => {
                const integration = integrationMap.get(item.integrationName)
                const usesConnections = integrationUsesConnections(integration)
                const actionCount = item.enabledActions?.length ?? (integration ? Object.keys(integration.actions).length : 0)
                const needsConnection =
                  usesConnections &&
                  (item.connectionStrategy === 'fixed' || item.connectionStrategy === 'per_user_with_fallback') &&
                  (!item.connectionId || (item.connectionStatus ? item.connectionStatus !== 'ACTIVE' : false))
                return (
                  <div key={item.id} className="flex items-center gap-3 px-4 py-3">
                    {integration?.logoUrl ? (
                      <img
                        src={integration.logoUrl}
                        alt=""
                        className="size-8 rounded border border-border/50 bg-background object-contain p-1"
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                      />
                    ) : (
                      <div className="flex size-8 items-center justify-center rounded bg-muted">
                        <Blocks className="size-4 text-muted-foreground" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-medium">{item.displayName || integration?.displayName || item.integrationName}</p>
                        <code className="rounded bg-muted px-1.5 py-0.5 text-[11px]">{item.alias}</code>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {usesConnections ? STRATEGY_LABELS[item.connectionStrategy] || item.connectionStrategy : 'No connection required'} · {actionCount} action{actionCount === 1 ? '' : 's'}
                      </p>
                    </div>
                    <Badge variant={needsConnection ? 'destructive' : 'secondary'} className="text-xs">
                      {needsConnection ? 'Needs connection' : 'Ready'}
                    </Badge>
                  </div>
                )
              })}
              {integrations.length > 5 && (
                <button
                  type="button"
                  onClick={() => onTabChange('integrations')}
                  className="flex w-full items-center justify-center gap-2 px-4 py-3 text-sm text-muted-foreground transition-colors hover:text-foreground"
                >
                  View {integrations.length - 5} more <ArrowRight className="size-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <WorkspaceSurfaceCard
            icon={Server}
            title="MCP servers"
            value={mcpServers.length}
            description="Agent-facing tool endpoints"
            onClick={() => onTabChange('mcp')}
          />
          <WorkspaceSurfaceCard
            icon={Zap}
            title="Triggers"
            value={triggers.length}
            description="Event-driven execution"
            onClick={() => onTabChange('triggers')}
          />
        <WorkspaceSurfaceCard
          icon={ShieldCheck}
          title="Approvals"
          value={pendingApprovals.length}
          description="Requests needing a decision"
          onClick={() => onTabChange('approvals')}
        />
        <WorkspaceSurfaceCard
          icon={Terminal}
          title="Playground"
            value={hasRunnableSurface ? 'Ready' : 'Setup'}
            description="Actions, triggers, MCP, code"
            to="/playground"
            search={{ workspaceId: workspace.id, playgroundTab: 'actions' }}
          />
        </div>
      </section>
    </div>
  )
}

function WorkspaceStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border bg-background px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  )
}

function SetupStepCard({
  step, icon: Icon, title, detail, complete, onClick, to, search,
}: {
  step: string
  icon: IconComponent
  title: string
  detail: string
  complete: boolean
  onClick?: () => void
  to?: string
  search?: Record<string, string>
}) {
  const content = (
    <>
      <div className="mb-3 flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">{step}</span>
        {complete ? (
          <CheckCircle2 className="size-4 text-emerald-600" />
        ) : (
          <Icon className="size-4 text-muted-foreground" />
        )}
      </div>
      <p className="text-sm font-medium">{title}</p>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </>
  )
  const className = cn(
    'block min-h-[112px] rounded-lg border bg-card p-4 text-left transition-colors hover:border-primary/40 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    complete && 'border-primary/20',
  )

  if (to) {
    return <Link to={to} search={search} className={className}>{content}</Link>
  }

  return (
    <button type="button" onClick={onClick} className={className}>
      {content}
    </button>
  )
}

function WorkspaceSurfaceCard({
  icon: Icon, title, value, description, onClick, to, search,
}: {
  icon: IconComponent
  title: string
  value: number | string
  description: string
  onClick?: () => void
  to?: string
  search?: Record<string, string>
}) {
  const content = (
    <>
      <div className="flex items-center gap-3">
        <div className="flex size-8 items-center justify-center rounded-md bg-muted">
          <Icon className="size-4 text-muted-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        <span className="text-sm font-semibold tabular-nums">{value}</span>
      </div>
    </>
  )
  const className = 'block w-full rounded-lg border bg-card p-3 text-left transition-colors hover:border-primary/40 hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
  if (to) return <Link to={to} search={search} className={className}>{content}</Link>
  return <button type="button" onClick={onClick} className={className}>{content}</button>
}

function EmptyWorkspaceResource({
  icon: Icon, title, description, actionLabel, onAction, to, search,
}: {
  icon: IconComponent
  title: string
  description: string
  actionLabel: string
  onAction?: () => void
  to?: string
  search?: Record<string, string>
}) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <Icon className="mb-3 size-9 text-muted-foreground/40" />
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
      {to ? (
        <Button asChild variant="outline" size="sm" className="mt-4">
          <Link to={to} search={search}>{actionLabel}</Link>
        </Button>
      ) : (
        <Button variant="outline" size="sm" className="mt-4" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  )
}

function McpServersTab({ workspaceId, workspaceName, servers }: { workspaceId: string; workspaceName: string; servers: McpServer[] }) {
  const initialPrimary = servers.find(server => server.isCanonical)
  const [updatedPrimary, setUpdatedPrimary] = useState<McpServer | null>(null)
  const primary = updatedPrimary?.id === initialPrimary?.id ? updatedPrimary : initialPrimary
  const legacy = servers.filter(server => !server.isCanonical)
  if (!primary) return <Alert><AlertTitle>MCP endpoint unavailable</AlertTitle><AlertDescription>Refresh this MCP Workspace to try again. An endpoint is created with every new MCP Workspace.</AlertDescription></Alert>
  return <div className="max-w-4xl space-y-5">
    {primary.authMode === 'bearer' ? <Alert><AlertTitle>This MCP Workspace uses access tokens</AlertTitle><AlertDescription>Manage its tokens or enable OAuth in access settings to connect an interactive AI client.</AlertDescription></Alert> : <WeavzClientSetup endpoint={primary.mcpEndpoint} workspaceName={workspaceName} />}
    <div className="rounded-xl border p-5"><McpModeControl key={primary.id} server={primary} onUpdated={setUpdatedPrimary} /></div>
    <details className="rounded-lg border p-5">
      <summary className="cursor-pointer text-sm font-medium">Advanced access and compatibility</summary>
      <div className="mt-4 space-y-3"><p className="text-sm text-muted-foreground">Change tool mode, authentication or tool restrictions. Existing permissions and client URLs remain in place.</p><Button asChild variant="outline"><Link to="/mcp-servers/$serverId" params={{ serverId: primary.id }}>Endpoint settings</Link></Button>
      {legacy.length > 0 && <div className="space-y-2 border-t pt-4"><h3 className="text-sm font-medium">Legacy connections</h3><p className="text-xs leading-5 text-muted-foreground">These older endpoint configurations keep their own URLs, tools and permissions. Existing clients can continue using them.</p>{legacy.map(server => <div key={server.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-3"><span className="text-sm">{server.name}</span><Button asChild variant="outline" size="sm"><Link to="/mcp-servers/$serverId" params={{ serverId: server.id }}>Manage</Link></Button></div>)}</div>}
      </div>
    </details>
  </div>
}

function TriggersTab({
  workspaceId, triggers, integrationMap,
}: {
  workspaceId: string
  triggers: TriggerSource[]
  integrationMap: Map<string, Integration>
}) {
  if (triggers.length === 0) {
    return (
      <EmptyWorkspaceResource
        icon={Zap}
        title="No triggers in this workspace"
        description="Add event triggers for integrations that need webhook or polling callbacks."
        actionLabel="Open triggers"
        to="/triggers"
        search={{ workspaceId, newTrigger: '1' }}
      />
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Event subscriptions scoped to this workspace.</p>
        <Button asChild size="sm">
          <Link to="/triggers" search={{ workspaceId, newTrigger: '1' }}><Plus className="mr-2 size-4" /> New Trigger</Link>
        </Button>
      </div>
      <div className="border rounded-lg overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Trigger</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Callback</TableHead>
              <TableHead>Created</TableHead>
              <TableHead className="w-20"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {triggers.map(trigger => {
              const integration = integrationMap.get(trigger.integrationName)
              const triggerMeta = integration?.triggers[trigger.triggerName]
              return (
                <TableRow key={trigger.id}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {integration?.logoUrl ? (
                        <img
                          src={integration.logoUrl}
                          alt=""
                          className="size-7 rounded border border-border/50 bg-background object-contain p-0.5"
                          onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                        />
                      ) : (
                        <div className="flex size-7 items-center justify-center rounded bg-muted">
                          <Radio className="size-3.5 text-muted-foreground" />
                        </div>
                      )}
                      <div>
                        <p className="font-medium text-sm">{triggerMeta?.displayName || trigger.triggerName}</p>
                        <p className="text-xs text-muted-foreground">{integration?.displayName || trigger.integrationName}</p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className="text-xs">{trigger.triggerType}</Badge>
                  </TableCell>
                  <TableCell>
                    <code className="block max-w-[360px] truncate text-xs text-muted-foreground">{trigger.callbackUrl}</code>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{formatRelativeDate(trigger.createdAt)}</TableCell>
                  <TableCell>
                    <Button asChild variant="ghost" size="sm">
                      <Link
                        to="/playground"
                        search={{
                          workspaceId,
                          playgroundTab: 'triggers',
                          workspaceIntegrationId: trigger.workspaceIntegrationId || undefined,
                          integrationName: trigger.integrationName,
                          triggerName: trigger.triggerName,
                        }}
                      >
                        Test
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

function PartialsTab({
  workspaceId, partials, integrationMap,
}: {
  workspaceId: string
  partials: InputPartial[]
  integrationMap: Map<string, Integration>
}) {
  if (partials.length === 0) {
    return (
      <EmptyWorkspaceResource
        icon={Layers}
        title="No saved inputs in this workspace"
        description="Save repeated values for an action when useful. Your tools work without saved inputs."
        actionLabel="Open saved inputs"
        to="/partials"
        search={{ workspaceId, newPartial: '1' }}
      />
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Repeated values you can choose when running an action. Automatic application is optional.</p>
        <Button asChild size="sm">
          <Link to="/partials" search={{ workspaceId, newPartial: '1' }}><Plus className="mr-2 size-4" /> Save inputs</Link>
        </Button>
      </div>
      <div className="border rounded-lg overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Integration</TableHead>
              <TableHead>Scope</TableHead>
              <TableHead>Default</TableHead>
              <TableHead>Enforced</TableHead>
              <TableHead>Created</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {partials.map(partial => {
              const integration = integrationMap.get(partial.integrationName)
              return (
                <TableRow key={partial.id}>
                  <TableCell>
                    <div>
                      <p className="font-medium text-sm">{partial.name}</p>
                      {partial.description && <p className="text-xs text-muted-foreground line-clamp-1">{partial.description}</p>}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {integration?.logoUrl ? (
                        <img
                          src={integration.logoUrl}
                          alt=""
                          className="size-6 rounded border border-border/50 bg-background object-contain p-0.5"
                          onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                        />
                      ) : null}
                      <span className="text-sm">{integration?.displayName || partial.integrationName}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {partial.actionName || partial.triggerName || 'All operations'}
                  </TableCell>
                  <TableCell>
                    <Badge variant={partial.isDefault ? 'default' : 'outline'} className="text-xs">
                      {partial.isDefault ? 'Default' : 'Manual'}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{partial.enforcedKeys.length}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{formatRelativeDate(partial.createdAt)}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

function ApprovalsTab({
  workspaceId, approvals, policies, integrationMap,
}: {
  workspaceId: string
  approvals: ApprovalRequest[]
  policies: ApprovalPolicy[]
  integrationMap: Map<string, Integration>
}) {
  const pending = approvals.filter(approval => approval.status === 'pending')

  if (approvals.length === 0 && policies.length === 0) {
    return (
      <EmptyWorkspaceResource
        icon={ShieldCheck}
        title="No requests need a decision"
        description="Connected tools run normally. Optional approval rules can ask you before a specific action."
        actionLabel="Open approvals"
        to="/approvals"
        search={{ workspaceId }}
      />
    )
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <WorkspaceSurfaceCard
          icon={ShieldCheck}
          title="Pending"
          value={`${pending.length}${pending.length === 20 ? '+' : ''}`}
          description="Awaiting decision"
          to="/approvals"
          search={{ workspaceId }}
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Pending requests for this workspace. Open the inbox to see all requests and history.</p>
        <Button asChild size="sm">
          <Link to="/approvals" search={{ workspaceId }}>
            <ShieldCheck className="mr-2 size-4" />
            Review approvals
          </Link>
        </Button>
      </div>

      {approvals.length > 0 ? (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Request</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="w-20"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {approvals.slice(0, 8).map(approval => {
                const integration = integrationMap.get(approval.integrationName)
                return (
                  <TableRow key={approval.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {integration?.logoUrl ? (
                          <img
                            src={integration.logoUrl}
                            alt=""
                            className="size-7 rounded border border-border/50 bg-background object-contain p-0.5"
                            onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                          />
                        ) : (
                          <div className="flex size-7 items-center justify-center rounded bg-muted">
                            <ShieldCheck className="size-3.5 text-muted-foreground" />
                          </div>
                        )}
                        <div>
                          <p className="text-sm font-medium">{integration?.displayName || approval.integrationAlias || approval.integrationName}</p>
                          <p className="text-xs text-muted-foreground">{approval.actionName}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell><Badge variant="secondary" className="text-xs">{sourceLabel(approval.source)}</Badge></TableCell>
                    <TableCell><ApprovalStatusBadge status={approval.status} /></TableCell>
                    <TableCell className="text-sm text-muted-foreground">{formatRelativeDate(approval.createdAt)}</TableCell>
                    <TableCell>
                      <Button asChild variant="ghost" size="sm">
                        <Link to="/approvals/$approvalId" params={{ approvalId: approval.id }}>Open</Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      ) : (
        <EmptyWorkspaceResource
          icon={ShieldCheck}
          title="No approval requests yet"
          description="Matching execution requests will appear here when a policy pauses them."
          actionLabel="Open approvals"
          to="/approvals"
          search={{ workspaceId }}
        />
      )}
    </div>
  )
}

// ── Integrations Tab ──────────────────────────────────────────────────

const STRATEGY_LABELS: Record<string, string> = {
  fixed: 'Shared team account',
  per_user: 'Each person’s own account',
  per_user_with_fallback: 'Own account, with shared fallback',
}

type ConnectionStrategy = 'fixed' | 'per_user' | 'per_user_with_fallback'
const DEFAULT_ADVANCED_CODE_SETTINGS: AdvancedCodeSettings = {
  timeoutSeconds: ADVANCED_CODE_DEFAULT_TIMEOUT_SECONDS,
  sandboxPersistence: 'ephemeral',
  storageMountScope: 'none',
}
const DEFAULT_PERSISTENCE_SETTINGS: PersistenceSettings = {
  scope: 'end_user',
}
const DEFAULT_LOCAL_BROWSER_SETTINGS: LocalBrowserSettings = {
  runtime: 'chrome_extension',
}

const CONNECTION_STRATEGY_HINT = [
  'Connection Strategy chooses which credentials calls use.',
  'Workspace credential uses one selected account, End-user credential resolves the current end user,',
  'and End-user + workspace fallback uses an end-user account when present or the selected workspace fallback when needed.',
].join(' ')
const ALIAS_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/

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

function normalizeAdvancedCodeSettings(settings?: Partial<AdvancedCodeSettings> | null): AdvancedCodeSettings {
  const storageMountScope = settings?.storageMountScope || 'none'
  const timeoutSeconds = typeof settings?.timeoutSeconds === 'number' && Number.isFinite(settings.timeoutSeconds)
    ? Math.max(ADVANCED_CODE_MIN_TIMEOUT_SECONDS, Math.min(ADVANCED_CODE_MAX_TIMEOUT_SECONDS, Math.floor(settings.timeoutSeconds)))
    : DEFAULT_ADVANCED_CODE_SETTINGS.timeoutSeconds
  return {
    timeoutSeconds,
    sandboxPersistence: settings?.sandboxPersistence === 'persistent' ? 'persistent' : 'ephemeral',
    storageMountScope,
    ...(storageMountScope === 'external' && settings?.storageExternalId ? { storageExternalId: settings.storageExternalId } : {}),
  }
}

function advancedCodeSettingsPayload(settings: AdvancedCodeSettings): AdvancedCodeSettings {
  const normalized = normalizeAdvancedCodeSettings(settings)
  if (normalized.storageMountScope !== 'external') {
    return {
      timeoutSeconds: normalized.timeoutSeconds,
      sandboxPersistence: normalized.sandboxPersistence,
      storageMountScope: normalized.storageMountScope,
    }
  }
  const storageExternalId = normalized.storageExternalId?.trim()
  return storageExternalId ? { ...normalized, storageExternalId } : normalized
}

function advancedCodeSettingsError(settings: AdvancedCodeSettings) {
  if (settings.storageMountScope === 'external' && !settings.storageExternalId?.trim()) {
    return 'Custom namespace requires a storage namespace key.'
  }
  return ''
}

function advancedCodePolicyLabel(settings?: Partial<AdvancedCodeSettings> | null) {
  const normalized = normalizeAdvancedCodeSettings(settings)
  const persistence = normalized.sandboxPersistence === 'persistent' ? 'Persistent' : 'Ephemeral'
  const storage = {
    none: 'no storage',
    end_user: 'end-user storage',
    workspace: 'workspace storage',
    external: 'custom storage',
  }[normalized.storageMountScope]
  return `${persistence}, ${normalized.timeoutSeconds}s, ${storage}`
}

function normalizePersistenceSettings(settings?: Partial<PersistenceSettings> | null): PersistenceSettings {
  const scope = settings?.scope === 'workspace' || settings?.scope === 'external' ? settings.scope : 'end_user'
  return {
    scope,
    ...(scope === 'external' && settings?.externalId ? { externalId: settings.externalId } : {}),
  }
}

function persistenceSettingsPayload(settings: PersistenceSettings): PersistenceSettings {
  const normalized = normalizePersistenceSettings(settings)
  if (normalized.scope !== 'external') return { scope: normalized.scope }
  const externalId = normalized.externalId?.trim()
  return externalId ? { ...normalized, externalId } : normalized
}

function persistenceSettingsError(settings: PersistenceSettings) {
  if (settings.scope === 'external' && !settings.externalId?.trim()) {
    return 'Custom namespace requires a namespace key.'
  }
  return ''
}

function persistencePolicyLabel(settings?: Partial<PersistenceSettings> | null) {
  const normalized = normalizePersistenceSettings(settings)
  return {
    end_user: 'Current end user state',
    workspace: 'Shared workspace state',
    external: 'Custom namespace state',
  }[normalized.scope]
}

function normalizeLocalBrowserSettings(settings?: Partial<LocalBrowserSettings> | null): LocalBrowserSettings {
  return {
    runtime: settings?.runtime === 'managed_profile' ? 'managed_profile' : 'chrome_extension',
  }
}

function localBrowserSettingsPayload(settings: LocalBrowserSettings): LocalBrowserSettings {
  return normalizeLocalBrowserSettings(settings)
}

function localBrowserRuntimeLabel(settings?: Partial<LocalBrowserSettings> | null) {
  const normalized = normalizeLocalBrowserSettings(settings)
  return normalized.runtime === 'managed_profile' ? 'Managed profile CLI' : 'Chrome extension'
}

function makeUniqueAlias(baseAlias: string, integrations: WorkspaceIntegration[], currentId?: string) {
  const existing = new Set(integrations.filter(item => item.id !== currentId).map(item => item.alias))
  if (!existing.has(baseAlias)) return baseAlias

  const base = baseAlias.slice(0, 58)
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${base}-${index}`
    if (!existing.has(candidate)) return candidate
  }
  return `${base}-${Date.now().toString(36).slice(-4)}`
}

function getAliasError(alias: string, integrations: WorkspaceIntegration[], currentId?: string) {
  const trimmed = alias.trim()
  if (!trimmed) return 'Alias is required.'
  if (!ALIAS_PATTERN.test(trimmed)) {
    return 'Use 1-64 characters, start with a lowercase letter, and use only lowercase letters, numbers, hyphens, or underscores.'
  }
  if (integrations.some(item => item.id !== currentId && item.alias === trimmed)) {
    return 'This alias is already used in this workspace.'
  }
  return ''
}

function getAliasWarning(alias: string, integrationName?: string | null) {
  const trimmed = alias.trim().toLowerCase()
  if (!trimmed) return ''
  const vagueAliases = new Set(['default', 'main', 'primary', 'prod', 'production', 'staging', 'test'])
  if (vagueAliases.has(trimmed) || /(^|[_-])\d+$/.test(trimmed) || /^[a-z]+2$/.test(trimmed)) {
    return 'Use a purpose-readable alias such as office_slack, support_slack_bot, customer_gmail, or billing_stripe so agents know which configured account to use.'
  }
  const appToken = integrationName?.split('-')[0]?.toLowerCase()
  if (appToken && trimmed !== integrationName && !trimmed.includes(appToken) && !['files', 'state', 'web', 'hash', 'datetime'].includes(trimmed)) {
    return `Consider including the app or purpose in the alias, for example ${appToken}_support or office_${appToken}.`
  }
  return ''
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

function getScopedActiveConnections(connections: Connection[], integrationName: string, workspaceId: string, authMethodKey?: string | null) {
  return connections.filter(c =>
    c.integrationName === integrationName &&
    c.status === 'ACTIVE' &&
    (!authMethodKey || c.authMethodKey === authMethodKey) &&
    (c.workspaceId === workspaceId || c.scope === 'ORGANIZATION')
  )
}

function connectionStrategyDescription(strategy: ConnectionStrategy) {
  if (strategy === 'fixed') return 'Every authorized caller uses the same selected account and its permissions. An owner or admin manages that account.'
  if (strategy === 'per_user_with_fallback') return 'Each person uses their own account when connected. Otherwise, calls use the shared fallback account and its permissions.'
  return 'Each person connects a private account. Calls use that person’s account; credentials are not shared.'
}

function staticBearerBlockMessage(servers: McpServer[], strategy: ConnectionStrategy) {
  const names = servers.slice(0, 3).map(server => server.name).join(', ')
  const suffix = servers.length > 3 ? ` and ${servers.length - 3} more` : ''
  const target = servers.length <= 1 ? (servers[0]?.name || 'this MCP server') : 'those MCP servers'
  const credentialPath = strategy === 'per_user_with_fallback'
    ? 'Select a workspace fallback connection, or disable static bearer before saving this integration.'
    : 'Disable static bearer before using an end-user-only credential strategy.'
  return `Static bearer is enabled on ${names}${suffix}. Static bearer is one shared MCP credential, so Weavz cannot safely add user-owned OAuth credentials while this setup has no workspace fallback. ${credentialPath} Open ${target} to change Advanced auth.`
}

function StaticBearerBlockNotice({
  servers,
  strategy,
}: {
  servers: McpServer[]
  strategy: ConnectionStrategy
}) {
  if (servers.length === 0) return null
  const primaryServer = servers.length === 1 ? servers[0] : null
  const workspaceId = servers[0]?.workspaceId || undefined
  return (
    <div className="rounded-md border border-destructive/25 bg-destructive/5 p-3 text-xs text-destructive">
      <p>{staticBearerBlockMessage(servers, strategy)}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {primaryServer ? (
          <Button asChild variant="outline" size="sm" className="h-7 px-2 text-xs">
            <Link to="/mcp-servers/$serverId" params={{ serverId: primaryServer.id }}>
              <Settings className="size-3" /> Open MCP settings
            </Link>
          </Button>
        ) : (
          <Button asChild variant="outline" size="sm" className="h-7 px-2 text-xs">
            <Link to="/mcp-servers" search={workspaceId ? { workspaceId } : {}}>
              <Settings className="size-3" /> Open MCP servers
            </Link>
          </Button>
        )}
        <Button asChild variant="link" size="sm" className="h-7 px-0 text-xs text-destructive">
          <a href="https://weavz.io/docs/guides/weavz-mcp-app#troubleshooting" target="_blank" rel="noreferrer">
            Read docs
          </a>
        </Button>
      </div>
    </div>
  )
}

function IntegrationsTab({
  workspaceId, integrations, integrationList, integrationMap, connections, mcpServers, onUpdated, configurationReady, metadataStatus,
}: {
  workspaceId: string
  integrations: WorkspaceIntegration[]
  integrationList: Integration[]
  integrationMap: Map<string, Integration>
  connections: Connection[]
  mcpServers: McpServer[]
  onUpdated: () => void
  configurationReady: boolean
  metadataStatus: SectionStatus
}) {
  const canManage = useCanManageOrganization()
  const [addOpen, setAddOpen] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [editItem, setEditItem] = useState<WorkspaceIntegration | null>(null)

  const handleDelete = async () => {
    if (!deleteId || !canManage) return
    try {
      await api.workspaceIntegrations.remove(workspaceId, deleteId)
      toast.success('Integration removed')
      onUpdated()
    } catch {
      toast.error('Failed to remove integration')
    }
    setDeleteId(null)
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm text-muted-foreground">
          Integration instances configured on this workspace.
        </p>
        {configurationReady ? <AddWorkspaceIntegrationDialog
          workspaceId={workspaceId}
          integrations={integrationList}
          existingIntegrations={integrations}
          connections={connections}
          mcpServers={mcpServers}
          open={addOpen}
          onOpenChange={setAddOpen}
          onCreated={onUpdated}
        /> : <Button disabled size="sm">Add Integration</Button>}
      </div>

      {integrations.length === 0 ? (
        <div className="flex flex-col items-center py-12 text-center">
          <Blocks className="size-10 text-muted-foreground/40 mb-3" />
          <h3 className="text-sm font-medium mb-1">No integrations added</h3>
          <p className="text-muted-foreground text-sm max-w-xs">
            Add integrations to this workspace. They become accessible via API and MCP servers.
          </p>
        </div>
      ) : (
        <div className="border rounded-lg overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Integration</TableHead>
                <TableHead>Alias</TableHead>
                <TableHead>Strategy</TableHead>
                <TableHead>Connection</TableHead>
                <TableHead>Actions</TableHead>
                <TableHead className="w-36"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {integrations.map(pi => {
                const integ = integrationMap.get(pi.integrationName)
                const usesConnections = integ ? integrationUsesConnections(integ) : null
                const actionCount = pi.enabledActions ? pi.enabledActions.length : (integ ? Object.keys(integ.actions).length : 0)
                const triggerCount = integ ? Object.keys(integ.triggers).length : 0
                return (
                  <TableRow key={pi.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {integ?.logoUrl ? (
                          <img
                            src={integ.logoUrl}
                            alt=""
                            className="size-6 rounded object-contain border border-border/50 p-0.5"
                            onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                          />
                        ) : null}
                      <div>
                        <p className="font-medium text-sm">{pi.displayName || integ?.displayName || pi.integrationName}</p>
                        <p className="text-xs text-muted-foreground">{pi.integrationName}</p>
                        {pi.integrationName === 'advanced-code' && (
                          <p className="text-xs text-muted-foreground">{advancedCodePolicyLabel(pi.settings?.advancedCode)}</p>
                        )}
                        {supportsPersistenceSettings(pi.integrationName) && (
                          <p className="text-xs text-muted-foreground">{persistencePolicyLabel(pi.settings?.persistence)}</p>
                        )}
                        {supportsLocalBrowserSettings(pi.integrationName) && (
                          <p className="text-xs text-muted-foreground">{localBrowserRuntimeLabel(pi.settings?.localBrowser)}</p>
                        )}
                      </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <code className="text-xs bg-muted px-1.5 py-0.5 rounded">{pi.alias}</code>
                    </TableCell>
                    <TableCell>
                      <Badge variant={usesConnections ? 'outline' : 'secondary'} className="text-xs">
                        {usesConnections === false ? 'No connection required' : STRATEGY_LABELS[pi.connectionStrategy] || pi.connectionStrategy}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {usesConnections === null ? (
                        <Badge variant="secondary" className="text-xs">{metadataStatus === 'loading' ? 'Loading app details' : 'App details unavailable'}</Badge>
                      ) : !usesConnections ? (
                        <Badge variant="secondary" className="text-xs">Not applicable</Badge>
                      ) : pi.connectionStrategy === 'per_user' ? (
                        <Badge variant="secondary" className="text-xs">End-user supplied</Badge>
                      ) : pi.connectionId ? (
                        <Badge
                          variant={pi.connectionStatus === 'ACTIVE' ? 'default' : 'destructive'}
                          className="text-xs"
                        >
                          {pi.connectionDisplayName || 'Connected'}
                        </Badge>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="destructive" className="text-xs">Missing</Badge>
                          <Button asChild variant="outline" size="sm" className="h-7 px-2 text-xs">
                            <Link to="/connections" search={{ workspaceId, newConnection: '1', workspaceIntegrationId: pi.id }}>
                              Connect
                            </Link>
                          </Button>
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className="text-sm text-muted-foreground">
                        {pi.enabledActions ? `${actionCount} selected` : 'All'}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-7"
                              aria-label="Open setup actions"
                            >
                              <MoreHorizontal className="size-3.5" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-52">
                            {usesConnections && pi.connectionStrategy !== 'per_user' && !pi.connectionId && (
                              <>
                                <DropdownMenuItem asChild>
                                  <Link to="/connections" search={{ workspaceId, newConnection: '1', workspaceIntegrationId: pi.id }}>
                                    <Cable className="mr-2 size-4" />
                                    Connect account
                                  </Link>
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                              </>
                            )}
                            {actionCount > 0 && (
                              <>
                                <DropdownMenuItem asChild>
                                  <Link
                                    to="/playground"
                                    search={{ workspaceId, playgroundTab: 'actions', workspaceIntegrationId: pi.id }}
                                  >
                                    <Terminal className="mr-2 size-4" />
                                    Test in playground
                                  </Link>
                                </DropdownMenuItem>
                                <DropdownMenuItem asChild>
                                  <Link to="/partials" search={{ workspaceId, newPartial: '1', workspaceIntegrationId: pi.id }}>
                                    <Layers className="mr-2 size-4" />
                                    Create partial
                                  </Link>
                                </DropdownMenuItem>
                              </>
                            )}
                            {triggerCount > 0 && (
                              <>
                                <DropdownMenuItem asChild>
                                  <Link
                                    to="/playground"
                                    search={{ workspaceId, playgroundTab: 'triggers', workspaceIntegrationId: pi.id }}
                                  >
                                    <Terminal className="mr-2 size-4" />
                                    Test trigger
                                  </Link>
                                </DropdownMenuItem>
                                <DropdownMenuItem asChild>
                                  <Link to="/triggers" search={{ workspaceId, newTrigger: '1', workspaceIntegrationId: pi.id }}>
                                    <Radio className="mr-2 size-4" />
                                    Wire trigger
                                  </Link>
                                </DropdownMenuItem>
                              </>
                            )}
                            {(actionCount > 0 || triggerCount > 0) && <DropdownMenuSeparator />}
                            <DropdownMenuItem asChild>
                              <Link to="/workspaces/$workspaceId" params={{ workspaceId }} search={{ tab: 'mcp' }}>
                                <Server className="mr-2 size-4" />
                                Connect your AI
                              </Link>
                            </DropdownMenuItem>
                            <DropdownMenuItem asChild>
                              <Link to="/api-keys" search={{ workspaceId, newApiKey: '1' }}>
                                <Code2 className="mr-2 size-4" />
                                Create API key
                              </Link>
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7"
                          disabled={!canManage || !configurationReady}
                          onClick={() => setEditItem(pi)}
                          aria-label="Edit"
                        >
                          <Pencil className="size-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7 text-destructive hover:text-destructive"
                          disabled={!canManage}
                          onClick={() => setDeleteId(pi.id)}
                          aria-label="Delete"
                        >
                          <Trash2 className="size-3" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Delete confirmation */}
      <Dialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove Integration</DialogTitle>
            <DialogDescription>
              This will remove alias <code>{integrations.find(item => item.id === deleteId)?.alias || 'this integration'}</code> from this workspace and clean up any synced MCP tools for that alias.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteId(null)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={!canManage}>Remove</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit dialog */}
      {editItem && (
        <EditWorkspaceIntegrationDialog
          workspaceId={workspaceId}
          item={editItem}
          existingIntegrations={integrations}
          connections={connections}
          mcpServers={mcpServers}
          integration={integrationMap.get(editItem.integrationName)}
          open={!!editItem}
          onOpenChange={(open) => { if (!open) setEditItem(null) }}
          onUpdated={() => { setEditItem(null); onUpdated() }}
        />
      )}
    </div>
  )
}

// ── Add Workspace Integration Dialog ────────────────────────────────────

type AddStep = 'integration' | 'configure'

function AddWorkspaceIntegrationDialog({
  workspaceId, integrations, existingIntegrations, connections, mcpServers, open, onOpenChange, onCreated,
}: {
  workspaceId: string
  integrations: Integration[]
  existingIntegrations: WorkspaceIntegration[]
  connections: Connection[]
  mcpServers: McpServer[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}) {
  const canManage = useCanManageOrganization()
  const [step, setStep] = useState<AddStep>('integration')
  const [integrationSearch, setIntegrationSearch] = useState('')
  const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null)
  const [authMethodKey, setAuthMethodKey] = useState('')
  const [oauthAppMode, setOauthAppMode] = useState<'weavz_managed' | 'custom'>('weavz_managed')
  const [oauthAppId, setOauthAppId] = useState('')
  const [oauthApps, setOauthApps] = useState<OAuthAppOption[]>([])
  const [oauthPolicy, setOauthPolicy] = useState<OAuthAppAvailability | null>(null)
  const [oauthAppsLoading, setOauthAppsLoading] = useState(false)
  const [alias, setAlias] = useState('')
  const [strategy, setStrategy] = useState<ConnectionStrategy>('per_user')
  const [connectionId, setConnectionId] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [selectedActions, setSelectedActions] = useState<string[] | null>(null)
  const [advancedCodeSettings, setAdvancedCodeSettings] = useState<AdvancedCodeSettings>(DEFAULT_ADVANCED_CODE_SETTINGS)
  const [persistenceSettings, setPersistenceSettings] = useState<PersistenceSettings>(DEFAULT_PERSISTENCE_SETTINGS)
  const [localBrowserSettings, setLocalBrowserSettings] = useState<LocalBrowserSettings>(DEFAULT_LOCAL_BROWSER_SETTINGS)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) {
      setStep('integration')
      setSelectedIntegration(null)
      setAuthMethodKey('')
      setOauthAppMode('weavz_managed')
      setOauthAppId('')
      setOauthApps([])
      setOauthPolicy(null)
      setOauthAppsLoading(false)
      setAlias('')
      setStrategy('per_user')
      setConnectionId('')
      setDisplayName('')
      setSelectedActions(null)
      setAdvancedCodeSettings(DEFAULT_ADVANCED_CODE_SETTINGS)
      setPersistenceSettings(DEFAULT_PERSISTENCE_SETTINGS)
      setLocalBrowserSettings(DEFAULT_LOCAL_BROWSER_SETTINGS)
      setAdvancedOpen(false)
      setIntegrationSearch('')
    }
  }, [open])

  const selectIntegration = (integ: Integration) => {
    const authOptions = getIntegrationAuthOptions(integ)
    const selectedAuth = authOptions[0] || null
    const activeConnections = getScopedActiveConnections(connections, integ.name, workspaceId, selectedAuth?.key)
    const nextStrategy: ConnectionStrategy = !integrationUsesConnections(integ)
      ? 'fixed'
      : activeConnections.length > 0
        ? 'fixed'
        : 'per_user_with_fallback'
    setSelectedIntegration(integ)
    setAuthMethodKey(selectedAuth?.key || '')
    setOauthAppMode('weavz_managed')
    setOauthAppId('')
    setOauthApps([])
    setOauthPolicy(null)
    setAlias(makeUniqueAlias(integ.name, existingIntegrations))
    setStrategy(nextStrategy)
    setConnectionId(activeConnections[0]?.id || '')
    setSelectedActions(null)
    setAdvancedCodeSettings(DEFAULT_ADVANCED_CODE_SETTINGS)
    setPersistenceSettings(DEFAULT_PERSISTENCE_SETTINGS)
    setLocalBrowserSettings(DEFAULT_LOCAL_BROWSER_SETTINGS)
    setAdvancedOpen(false)
    setStep('configure')
  }

  const isAdvancedCode = selectedIntegration?.name === 'advanced-code'
  const isPersistenceAware = supportsPersistenceSettings(selectedIntegration?.name)
  const isLocalBrowser = supportsLocalBrowserSettings(selectedIntegration?.name)
  const authOptions = getIntegrationAuthOptions(selectedIntegration)
  const selectedAuthOption = getSelectedAuthOption(selectedIntegration, authMethodKey)
  const usesConnections = Boolean(selectedAuthOption)
  const usesOAuth = isOAuthAuthOption(selectedAuthOption)
  const showConnectionPicker = usesConnections && (strategy === 'fixed' || strategy === 'per_user_with_fallback')
  const integrationConnections = selectedIntegration
    ? getScopedActiveConnections(connections, selectedIntegration.name, workspaceId, selectedAuthOption?.key)
    : []
  const selectedConnection = integrationConnections.find(conn => conn.id === connectionId)
  const fixedMissingConnection = usesConnections && strategy === 'fixed' && !connectionId
  const emptyActionSurface = selectedActions !== null && selectedActions.length === 0
  const aliasError = getAliasError(alias, existingIntegrations)
  const aliasWarning = !aliasError ? getAliasWarning(alias, selectedIntegration?.name) : ''
  const codeSettingsError = isAdvancedCode ? advancedCodeSettingsError(advancedCodeSettings) : ''
  const stateSettingsError = isPersistenceAware ? persistenceSettingsError(persistenceSettings) : ''
  const actionSurface = selectedIntegration ? actionSurfaceLabel(selectedIntegration, selectedActions) : ''
  const bearerServers = mcpServers.filter(server => server.auth?.bearerEnabled)
  const bearerBlocksStrategy = usesConnections && bearerServers.length > 0 && (strategy === 'per_user' || (strategy === 'per_user_with_fallback' && !connectionId))
  const customOAuthApps = oauthApps.filter(app => !app.isPlatform)
  const oauthAppSelectionValue = oauthAppMode === 'custom' && oauthAppId ? `custom:${oauthAppId}` : 'weavz_managed'
  const missingCustomOAuthApp = usesOAuth && oauthAppMode === 'custom' && !oauthAppId
  const requiresCustomOAuthApp = usesOAuth && oauthPolicy?.requiresCustomOAuthApp === true
  const customOAuthLocked = oauthPolicy?.tenantOAuthAppsAllowed === false
  const oauthSetupBlocked = requiresCustomOAuthApp && customOAuthApps.length === 0

  useEffect(() => {
    setConnectionId(current => {
      if (!showConnectionPicker) return ''
      if (current && integrationConnections.some(conn => conn.id === current)) return current
      return integrationConnections[0]?.id || ''
    })
  }, [showConnectionPicker, integrationConnections])

  useEffect(() => {
    setOauthApps([])
    setOauthPolicy(null)
    setOauthAppId('')
    setOauthAppMode('weavz_managed')
    if (!selectedIntegration || !usesOAuth) return

    setOauthAppsLoading(true)
    api.connect.availableOAuthApps(selectedIntegration.name)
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
          setOauthAppMode('custom')
          setOauthAppId(nextCustomApps[0].id)
        }
      })
      .catch(() => {
        setOauthApps([])
        setOauthPolicy(null)
      })
      .finally(() => setOauthAppsLoading(false))
  }, [selectedIntegration?.name, usesOAuth, selectedAuthOption?.key])

  const handleStrategyChange = (value: string) => {
    const nextStrategy = value as ConnectionStrategy
    setStrategy(nextStrategy)
    if (nextStrategy === 'per_user') {
      setConnectionId('')
      return
    }
    setConnectionId(integrationConnections[0]?.id || '')
  }

  const handleAuthMethodChange = (value: string) => {
    const nextOption = authOptions.find(option => option.key === value)
    setAuthMethodKey(value)
    setOauthAppMode('weavz_managed')
    setOauthAppId('')
    const nextConnections = selectedIntegration
      ? getScopedActiveConnections(connections, selectedIntegration.name, workspaceId, nextOption?.key)
      : []
    if (strategy !== 'per_user') setConnectionId(nextConnections[0]?.id || '')
  }

  const handleOAuthAppSelection = (value: string) => {
    if (value === 'weavz_managed') {
      setOauthAppMode('weavz_managed')
      setOauthAppId('')
      return
    }
    const id = value.startsWith('custom:') ? value.slice('custom:'.length) : value
    setOauthAppMode('custom')
    setOauthAppId(id)
  }

  const handleSubmit = async () => {
    if (!canManage) return
    if (!selectedIntegration) return
    if (aliasError) {
      setAdvancedOpen(true)
      return
    }
    if (codeSettingsError) {
      setAdvancedOpen(true)
      return
    }
    if (stateSettingsError) {
      setAdvancedOpen(true)
      return
    }
    if (usesConnections && !selectedAuthOption) return
    if (missingCustomOAuthApp || oauthSetupBlocked) return
    setSubmitting(true)
    try {
      await api.workspaceIntegrations.add(workspaceId, {
        integrationName: selectedIntegration.name,
        alias: alias.trim() || undefined,
        authMethodKey: usesConnections ? selectedAuthOption?.key : undefined,
        oauthAppMode: usesOAuth ? oauthAppMode : undefined,
        oauthAppId: usesOAuth && oauthAppMode === 'custom' ? oauthAppId : undefined,
        connectionStrategy: usesConnections ? strategy : 'fixed',
        connectionId: showConnectionPicker && connectionId ? connectionId : undefined,
        displayName: displayName || undefined,
        enabledActions: selectedActions ?? undefined,
        settings: isAdvancedCode
          ? { advancedCode: advancedCodeSettingsPayload(advancedCodeSettings) }
          : isLocalBrowser
            ? {
                persistence: persistenceSettingsPayload(persistenceSettings),
                localBrowser: localBrowserSettingsPayload(localBrowserSettings),
              }
            : isPersistenceAware
              ? { persistence: persistenceSettingsPayload(persistenceSettings) }
              : undefined,
      })
      toast.success('Integration added')
      onOpenChange(false)
      onCreated()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to add integration')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" disabled={!canManage} title={!canManage ? 'An owner or admin must add apps' : undefined}><Plus className="mr-2 size-4" /> Add Integration</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {step === 'integration' ? 'Select Integration' : `Configure ${selectedIntegration?.displayName}`}
          </DialogTitle>
          <DialogDescription>
            {step === 'integration'
              ? 'Choose an integration to add to this workspace'
              : 'Add it with recommended defaults, or adjust advanced setup when needed'}
          </DialogDescription>
        </DialogHeader>

        {step === 'integration' ? (
          <IntegrationPicker
            integrations={integrations}
            search={integrationSearch}
            onSearchChange={setIntegrationSearch}
            onSelect={selectIntegration}
          />
        ) : (
          <div className="space-y-4">
            <div className="rounded-md border bg-muted/20 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium">{selectedIntegration?.displayName}</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    Alias <code>{alias}</code> · {usesConnections ? connectionStrategyTitle(strategy) : 'No connection required'} · {actionSurface}
                    {isAdvancedCode ? ` · ${advancedCodePolicyLabel(advancedCodeSettings)}` : ''}
                    {isPersistenceAware ? ` · ${persistencePolicyLabel(persistenceSettings)}` : ''}
                    {isLocalBrowser ? ` · ${localBrowserRuntimeLabel(localBrowserSettings)}` : ''}
                  </div>
                  {aliasError && <div className="mt-2 text-xs text-destructive">{aliasError}</div>}
                  {aliasWarning && <div className="mt-2 text-xs text-amber-600 dark:text-amber-400">{aliasWarning}</div>}
                </div>
                <Badge variant="secondary" className="shrink-0">Recommended</Badge>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {usesConnections
                  ? connectionStrategyDescription(strategy)
                  : 'This integration does not use Weavz connections. Configure its alias, action surface, and state policy only.'}
              </p>
            </div>

            {usesConnections && authOptions.length > 1 && (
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

            {usesOAuth && (
              <div className="space-y-2">
                <Label>OAuth App</Label>
                {oauthAppsLoading ? (
                  <p className="text-xs text-muted-foreground">Loading OAuth app choices...</p>
                ) : (
                  <Select value={oauthAppSelectionValue} onValueChange={handleOAuthAppSelection}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {oauthPolicy?.platformOAuthAvailable !== false && (
                        <SelectItem value="weavz_managed">Weavz managed</SelectItem>
                      )}
                      {customOAuthApps.map(app => (
                        <SelectItem key={app.id} value={`custom:${app.id}`}>
                          {app.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {requiresCustomOAuthApp && (
                  <div className={cn(
                    'rounded-lg border p-3 text-xs leading-relaxed',
                    customOAuthLocked
                      ? 'border-muted bg-muted/40 text-muted-foreground'
                      : 'border-amber-500/30 bg-amber-500/10 text-muted-foreground',
                  )}>
                    <p className="font-medium text-foreground">
                      {customOAuthLocked ? 'Team plan required for this provider' : 'Use your own OAuth app for this provider'}
                    </p>
                    <p className="mt-1">
                      {customOAuthLocked
                        ? `Weavz does not provide managed OAuth for this integration yet. Upgrade to Team, then register your OAuth app in Settings. Current plan: ${oauthPolicy?.plan || 'free'}.`
                        : customOAuthApps.length > 0
                          ? 'Weavz does not provide managed OAuth for this integration yet. Select one of your registered OAuth apps before users connect it.'
                          : 'Weavz does not provide managed OAuth for this integration yet. Register your provider OAuth credentials, then return here and select that app.'}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {customOAuthLocked ? (
                        <Button asChild size="sm" variant="outline">
                          <Link to="/billing">Upgrade to Team</Link>
                        </Button>
                      ) : (
                        <Button asChild size="sm" variant="outline">
                          <Link
                            to="/settings"
                            search={{
                              tab: 'oauth-apps',
                              oauthIntegration: selectedIntegration?.name || '',
                              returnTo: `/workspaces/${workspaceId}`,
                            }}
                          >
                            Register OAuth app
                          </Link>
                        </Button>
                      )}
                    </div>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  {requiresCustomOAuthApp
                    ? 'This workspace integration will use tenant-owned OAuth credentials.'
                    : customOAuthApps.length > 0
                      ? 'Choose Weavz managed by default, or use a custom OAuth app registered in settings.'
                      : 'Weavz managed OAuth is used by default.'}
                </p>
              </div>
            )}

            {usesConnections && <AccountStrategyChoice value={strategy} onChange={handleStrategyChange} disabled={!canManage || submitting} />}
            {bearerBlocksStrategy && <StaticBearerBlockNotice servers={bearerServers} strategy={strategy} />}

            <AdvancedDisclosure
              open={advancedOpen}
              onOpenChange={setAdvancedOpen}
              title="Advanced setup"
              description={usesConnections
                ? 'Rename the alias, choose a credential strategy, curate actions, or set state policy.'
                : 'Rename the alias, curate actions, or set state policy.'}
            >
              <div className="space-y-2">
                <Label>Alias</Label>
                <Input
                  value={alias}
                  onChange={e => setAlias(e.target.value)}
                  placeholder={selectedIntegration?.name || 'alias'}
                  className="font-mono text-sm"
                />
                <p className="text-xs text-muted-foreground">
                  Agents call this alias as <code>weavz.{alias || 'office_slack'}</code> in Code Mode and <code>{alias || 'office_slack'}__action</code> in Tool Mode. Prefer purpose-readable names with underscores.
                </p>
                {aliasError && <p className="text-xs text-destructive">{aliasError}</p>}
                {aliasWarning && <p className="text-xs text-amber-600 dark:text-amber-400">{aliasWarning}</p>}
              </div>

              <div className="space-y-2">
                <Label>Display Name</Label>
                <Input
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                  placeholder={selectedIntegration?.displayName || ''}
                />
              </div>



              <ActionAccessSelector
                integration={selectedIntegration}
                selectedActions={selectedActions}
                onChange={setSelectedActions}
              />

              {isAdvancedCode && (
                <AdvancedCodeSettingsPanel
                  settings={advancedCodeSettings}
                  onChange={setAdvancedCodeSettings}
                />
              )}
              {isPersistenceAware && (
                <PersistenceSettingsPanel
                  settings={persistenceSettings}
                  onChange={setPersistenceSettings}
                />
              )}
              {isLocalBrowser && (
                <LocalBrowserSettingsPanel
                  settings={localBrowserSettings}
                  onChange={setLocalBrowserSettings}
                />
              )}
            </AdvancedDisclosure>

            {showConnectionPicker && (
              <div className="space-y-2">
                <Label>{strategy === 'fixed' ? 'Connection' : 'Fallback Connection'}</Label>
                {integrationConnections.length === 0 ? (
                  <div className="rounded-md border border-dashed bg-muted/20 p-3">
                    <p className="text-xs text-muted-foreground">
                      {strategy === 'fixed'
                        ? `Fixed strategy needs an active ${selectedIntegration?.displayName} connection before this can be added.`
                        : `No fallback connection for ${selectedIntegration?.displayName} yet. You can add this integration now and connect a fallback account next.`}
                    </p>
                    <Button asChild variant="outline" size="sm" className="mt-2 h-7 text-xs">
                      <Link to="/connections" search={{ workspaceId, newConnection: '1' }}>
                        <Cable className="size-3" /> New Connection
                      </Link>
                    </Button>
                  </div>
                ) : (
                  <Select value={connectionId} onValueChange={setConnectionId}>
                    <SelectTrigger className="min-w-0">
                      <SelectValue placeholder="Select a connection">
                        {selectedConnection ? <ConnectionSelectValue connection={selectedConnection} /> : null}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent className="w-[var(--radix-select-trigger-width)]">
                      {integrationConnections.map(c => (
                        <SelectItem key={c.id} value={c.id} textValue={connectionTextValue(c)} className="items-start">
                          <ConnectionSelectItemLabel connection={c} />
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStep('integration')}>
                Back
              </Button>
              <Button onClick={handleSubmit} disabled={!canManage || submitting || emptyActionSurface || fixedMissingConnection || bearerBlocksStrategy || missingCustomOAuthApp || oauthSetupBlocked || (usesConnections && !selectedAuthOption) || Boolean(aliasError) || Boolean(codeSettingsError) || Boolean(stateSettingsError)}>
                {submitting ? 'Adding...' : 'Add Integration'}
              </Button>
            </DialogFooter>
            {codeSettingsError && (
              <p className="text-right text-xs text-destructive">{codeSettingsError}</p>
            )}
            {stateSettingsError && (
              <p className="text-right text-xs text-destructive">{stateSettingsError}</p>
            )}
            {fixedMissingConnection && (
              <p className="text-right text-xs text-destructive">
                Select an active connection or choose End-user + workspace fallback to add this integration before connecting the fallback.
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function ActionAccessSelector({
  integration,
  selectedActions,
  onChange,
}: {
  integration?: Integration | null
  selectedActions: string[] | null
  onChange: (actions: string[] | null) => void
}) {
  const actions = integration ? Object.entries(integration.actions) : []
  if (actions.length === 0) return null

  const curated = selectedActions !== null
  const selectedSet = new Set(selectedActions ?? [])
  const allActionNames = actions.map(([name]) => name)
  const selectedActionCount = selectedActions?.length ?? actions.length

  const toggleAction = (actionName: string, checked: boolean) => {
    const next = new Set(selectedActions ?? allActionNames)
    if (checked) next.add(actionName)
    else next.delete(actionName)
    onChange(Array.from(next))
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Label>Action Surface</Label>
          <InfoHint label="This controls which actions downstream API calls, playground tests, and MCP tools can use for this workspace integration alias." />
        </div>
        <span className="text-xs text-muted-foreground">
          {curated ? `${selectedActionCount}/${actions.length} selected` : `${actions.length} actions`}
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onChange(null)}
          className={cn(
            'rounded-md border px-3 py-2 text-left text-sm transition-colors',
            !curated ? 'border-primary bg-primary/5 text-foreground' : 'hover:bg-accent/40',
          )}
        >
          <span className="font-medium">All actions</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">Expose the full integration surface.</span>
        </button>
        <button
          type="button"
          onClick={() => onChange(selectedActions ?? allActionNames)}
          className={cn(
            'rounded-md border px-3 py-2 text-left text-sm transition-colors',
            curated ? 'border-primary bg-primary/5 text-foreground' : 'hover:bg-accent/40',
          )}
        >
          <span className="font-medium">Curated actions</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">Choose what API and MCP users can run.</span>
        </button>
      </div>
      {curated && (
        <div className="max-h-56 overflow-y-auto rounded-md border">
          {actions.map(([actionName, action]) => (
            <label
              key={actionName}
              className="flex cursor-pointer items-start gap-3 border-b px-3 py-2 last:border-b-0 hover:bg-accent/30"
            >
              <Checkbox
                checked={selectedSet.has(actionName)}
                onCheckedChange={(checked) => toggleAction(actionName, checked === true)}
                className="mt-0.5"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{action.displayName || actionName}</span>
                <code className="block truncate text-[11px] text-muted-foreground">{actionName}</code>
              </span>
            </label>
          ))}
        </div>
      )}
      {curated && selectedActionCount === 0 && (
        <p className="text-xs text-destructive">Select at least one action or switch back to all actions.</p>
      )}
    </div>
  )
}

function AdvancedCodeSettingsPanel({
  settings,
  onChange,
}: {
  settings: AdvancedCodeSettings
  onChange: (settings: AdvancedCodeSettings) => void
}) {
  const update = (patch: Partial<AdvancedCodeSettings>) => {
    onChange(normalizeAdvancedCodeSettings({ ...settings, ...patch }))
  }

  const handleStorageMountChange = (value: string) => {
    const storageMountScope = value as AdvancedCodeStorageMountScope
    if (storageMountScope === 'external') {
      update({ storageMountScope })
      return
    }
    onChange(normalizeAdvancedCodeSettings({
      timeoutSeconds: settings.timeoutSeconds,
      sandboxPersistence: settings.sandboxPersistence,
      storageMountScope,
    }))
  }

  const error = advancedCodeSettingsError(settings)

  return (
    <div className="space-y-3 rounded-md border bg-background p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Label>Sandbox Policy</Label>
          <InfoHint label="Applied by the workspace integration, not supplied by the action caller." />
        </div>
        <Badge variant="outline" className="text-xs">{advancedCodePolicyLabel(settings)}</Badge>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label>Timeout Seconds</Label>
          <Input
            type="number"
            min={ADVANCED_CODE_MIN_TIMEOUT_SECONDS}
            max={ADVANCED_CODE_MAX_TIMEOUT_SECONDS}
            value={settings.timeoutSeconds}
            onChange={event => update({ timeoutSeconds: Number(event.target.value) })}
          />
        </div>
        <div className="space-y-2">
          <Label>Sandbox Persistence</Label>
          <Select
            value={settings.sandboxPersistence}
            onValueChange={value => update({ sandboxPersistence: value === 'persistent' ? 'persistent' : 'ephemeral' })}
          >
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="ephemeral">Destroy after each run</SelectItem>
              <SelectItem value="persistent">Reuse between runs</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label>Storage Mount</Label>
          <Select value={settings.storageMountScope} onValueChange={handleStorageMountChange}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">None</SelectItem>
              <SelectItem value="end_user">Current end user</SelectItem>
              <SelectItem value="workspace">Shared workspace</SelectItem>
              <SelectItem value="external">Custom namespace</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {settings.storageMountScope === 'external' && (
          <div className="space-y-2">
            <Label>Storage Namespace Key</Label>
            <Input
              value={settings.storageExternalId || ''}
              onChange={event => update({ storageExternalId: event.target.value })}
              placeholder="customer-123"
              className="font-mono text-sm"
            />
          </div>
        )}
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

function PersistenceSettingsPanel({
  settings,
  onChange,
}: {
  settings: PersistenceSettings
  onChange: (settings: PersistenceSettings) => void
}) {
  const update = (patch: Partial<PersistenceSettings>) => {
    onChange(normalizePersistenceSettings({ ...settings, ...patch }))
  }

  const handleScopeChange = (value: string) => {
    const scope = value as PersistenceScope
    if (scope === 'external') {
      update({ scope })
      return
    }
    onChange(normalizePersistenceSettings({ scope }))
  }

  const error = persistenceSettingsError(settings)

  return (
    <div className="space-y-3 rounded-md border bg-background p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Label>Persistence Policy</Label>
          <InfoHint label="Applied by the workspace integration, not supplied by the action caller." />
        </div>
        <Badge variant="outline" className="text-xs">{persistencePolicyLabel(settings)}</Badge>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label>State Scope</Label>
          <Select value={settings.scope} onValueChange={handleScopeChange}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="end_user">Current end user</SelectItem>
              <SelectItem value="workspace">Shared workspace</SelectItem>
              <SelectItem value="external">Custom namespace</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {settings.scope === 'external' && (
          <div className="space-y-2">
            <Label>Namespace Key</Label>
            <Input
              value={settings.externalId || ''}
              onChange={event => update({ externalId: event.target.value })}
              placeholder="customer-123"
              className="font-mono text-sm"
            />
          </div>
        )}
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

function LocalBrowserSettingsPanel({
  settings,
  onChange,
}: {
  settings: LocalBrowserSettings
  onChange: (settings: LocalBrowserSettings) => void
}) {
  const updateRuntime = (value: string) => {
    onChange(normalizeLocalBrowserSettings({ runtime: value as LocalBrowserRuntime }))
  }

  return (
    <div className="space-y-3 rounded-md border bg-background p-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Label>Browser Runtime</Label>
          <InfoHint label="Chrome extension uses the user's signed-in Chrome profile. Managed profile CLI keeps the existing local companion fallback." />
        </div>
        <Badge variant="outline" className="text-xs">{localBrowserRuntimeLabel(settings)}</Badge>
      </div>
      <Select value={settings.runtime} onValueChange={updateRuntime}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="chrome_extension">Chrome extension</SelectItem>
          <SelectItem value="managed_profile">Managed profile CLI</SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}

function AdvancedDisclosure({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <div className="rounded-md border bg-muted/20">
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
      >
        <span>
          <span className="block text-sm font-medium">{title}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{description}</span>
        </span>
        <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="space-y-4 border-t p-3">
          {children}
        </div>
      )}
    </div>
  )
}

function actionSurfaceLabel(integration: Integration, selectedActions: string[] | null) {
  const total = Object.keys(integration.actions).length
  if (total === 0) return 'No actions'
  if (selectedActions === null) return `${total} actions`
  return `${selectedActions.length}/${total} actions`
}

function connectionStrategyTitle(strategy: ConnectionStrategy) {
  switch (strategy) {
    case 'fixed':
      return 'Workspace credential'
    case 'per_user_with_fallback':
      return 'End-user + workspace fallback'
    default:
      return 'End-user credential'
  }
}

// ── Edit Workspace Integration Dialog ───────────────────────────────────

function EditWorkspaceIntegrationDialog({
  workspaceId, item, existingIntegrations, connections, mcpServers, integration, open, onOpenChange, onUpdated,
}: {
  workspaceId: string
  item: WorkspaceIntegration
  existingIntegrations: WorkspaceIntegration[]
  connections: Connection[]
  mcpServers: McpServer[]
  integration?: Integration
  open: boolean
  onOpenChange: (open: boolean) => void
  onUpdated: () => void
}) {
  const canManage = useCanManageOrganization()
  const [alias, setAlias] = useState(item.alias)
  const [strategy, setStrategy] = useState(item.connectionStrategy)
  const [connectionId, setConnectionId] = useState(item.connectionId || '')
  const [authMethodKey, setAuthMethodKey] = useState(item.authMethodKey || '')
  const [oauthAppMode, setOauthAppMode] = useState<'weavz_managed' | 'custom'>(
    item.oauthAppMode === 'custom' || item.oauthAppId ? 'custom' : 'weavz_managed',
  )
  const [oauthAppId, setOauthAppId] = useState(item.oauthAppId || '')
  const [oauthApps, setOauthApps] = useState<OAuthAppOption[]>([])
  const [oauthPolicy, setOauthPolicy] = useState<OAuthAppAvailability | null>(null)
  const [oauthAppsLoading, setOauthAppsLoading] = useState(false)
  const [displayName, setDisplayName] = useState(item.displayName || '')
  const [selectedActions, setSelectedActions] = useState<string[] | null>(item.enabledActions ? [...item.enabledActions] : null)
  const [advancedCodeSettings, setAdvancedCodeSettings] = useState<AdvancedCodeSettings>(normalizeAdvancedCodeSettings(item.settings?.advancedCode))
  const [persistenceSettings, setPersistenceSettings] = useState<PersistenceSettings>(normalizePersistenceSettings(item.settings?.persistence))
  const [localBrowserSettings, setLocalBrowserSettings] = useState<LocalBrowserSettings>(normalizeLocalBrowserSettings(item.settings?.localBrowser))
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const isAdvancedCode = item.integrationName === 'advanced-code'
  const isPersistenceAware = supportsPersistenceSettings(item.integrationName)
  const isLocalBrowser = supportsLocalBrowserSettings(item.integrationName)
  const authOptions = getIntegrationAuthOptions(integration)
  const selectedAuthOption = getSelectedAuthOption(integration, authMethodKey)
  const usesConnections = Boolean(selectedAuthOption)
  const usesOAuth = isOAuthAuthOption(selectedAuthOption)
  const showConnectionPicker = usesConnections && (strategy === 'fixed' || strategy === 'per_user_with_fallback')
  const integrationConnections = getScopedActiveConnections(connections, item.integrationName, workspaceId, selectedAuthOption?.key || authMethodKey || item.authMethodKey)
  const selectedConnection = integrationConnections.find(conn => conn.id === connectionId)
  const fixedMissingConnection = usesConnections && strategy === 'fixed' && !connectionId
  const emptyActionSurface = selectedActions !== null && selectedActions.length === 0
  const aliasError = getAliasError(alias, existingIntegrations, item.id)
  const aliasWarning = !aliasError ? getAliasWarning(alias, item.integrationName) : ''
  const codeSettingsError = isAdvancedCode ? advancedCodeSettingsError(advancedCodeSettings) : ''
  const stateSettingsError = isPersistenceAware ? persistenceSettingsError(persistenceSettings) : ''
  const actionSurface = integration ? actionSurfaceLabel(integration, selectedActions) : ''
  const bearerServers = mcpServers.filter(server => server.auth?.bearerEnabled)
  const bearerBlocksStrategy = usesConnections && bearerServers.length > 0 && (strategy === 'per_user' || (strategy === 'per_user_with_fallback' && !connectionId))
  const customOAuthApps = oauthApps.filter(app => !app.isPlatform)
  const oauthAppSelectionValue = oauthAppMode === 'custom' && oauthAppId ? `custom:${oauthAppId}` : 'weavz_managed'
  const missingCustomOAuthApp = usesOAuth && oauthAppMode === 'custom' && !oauthAppId
  const requiresCustomOAuthApp = usesOAuth && oauthPolicy?.requiresCustomOAuthApp === true
  const customOAuthLocked = oauthPolicy?.tenantOAuthAppsAllowed === false
  const oauthSetupBlocked = requiresCustomOAuthApp && customOAuthApps.length === 0

  useEffect(() => {
    if (!open) return
    setAlias(item.alias)
    setStrategy(item.connectionStrategy)
    setConnectionId(item.connectionId || '')
    setAuthMethodKey(item.authMethodKey || getIntegrationAuthOptions(integration)[0]?.key || '')
    setOauthAppMode(item.oauthAppMode === 'custom' || item.oauthAppId ? 'custom' : 'weavz_managed')
    setOauthAppId(item.oauthAppId || '')
    setOauthApps([])
    setOauthPolicy(null)
    setOauthAppsLoading(false)
    setDisplayName(item.displayName || '')
    setSelectedActions(item.enabledActions ? [...item.enabledActions] : null)
    setAdvancedCodeSettings(normalizeAdvancedCodeSettings(item.settings?.advancedCode))
    setPersistenceSettings(normalizePersistenceSettings(item.settings?.persistence))
    setLocalBrowserSettings(normalizeLocalBrowserSettings(item.settings?.localBrowser))
    setAdvancedOpen(false)
  }, [item, integration, open])

  useEffect(() => {
    setConnectionId(current => {
      if (!showConnectionPicker) return ''
      if (current && integrationConnections.some(conn => conn.id === current)) return current
      return integrationConnections[0]?.id || ''
    })
  }, [showConnectionPicker, integrationConnections])

  useEffect(() => {
    setOauthApps([])
    setOauthPolicy(null)
    if (!integration || !usesOAuth) return

    setOauthAppsLoading(true)
    api.connect.availableOAuthApps(integration.name)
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
        if (data.platformOAuthAvailable === false && nextCustomApps[0] && !item.oauthAppId) {
          setOauthAppMode('custom')
          setOauthAppId(nextCustomApps[0].id)
        }
      })
      .catch(() => {
        setOauthApps([])
        setOauthPolicy(null)
      })
      .finally(() => setOauthAppsLoading(false))
  }, [integration?.name, usesOAuth, selectedAuthOption?.key])

  const handleStrategyChange = (value: string) => {
    const nextStrategy = value as ConnectionStrategy
    setStrategy(nextStrategy)
    if (nextStrategy === 'per_user') {
      setConnectionId('')
      return
    }
    setConnectionId(integrationConnections[0]?.id || '')
  }

  const handleAuthMethodChange = (value: string) => {
    const nextOption = authOptions.find(option => option.key === value)
    setAuthMethodKey(value)
    setOauthAppMode('weavz_managed')
    setOauthAppId('')
    const nextConnections = getScopedActiveConnections(connections, item.integrationName, workspaceId, nextOption?.key)
    if (strategy !== 'per_user') setConnectionId(nextConnections[0]?.id || '')
  }

  const handleOAuthAppSelection = (value: string) => {
    if (value === 'weavz_managed') {
      setOauthAppMode('weavz_managed')
      setOauthAppId('')
      return
    }
    const id = value.startsWith('custom:') ? value.slice('custom:'.length) : value
    setOauthAppMode('custom')
    setOauthAppId(id)
  }

  const handleSubmit = async () => {
    if (!canManage) return
    if (aliasError) {
      setAdvancedOpen(true)
      return
    }
    if (codeSettingsError) {
      setAdvancedOpen(true)
      return
    }
    if (stateSettingsError) {
      setAdvancedOpen(true)
      return
    }
    if (usesConnections && !selectedAuthOption) return
    if (missingCustomOAuthApp || oauthSetupBlocked) return
    setSubmitting(true)
    try {
      const updates: Parameters<typeof api.workspaceIntegrations.update>[2] = {}
      if (alias.trim() !== item.alias) updates.alias = alias.trim()
      if ((selectedAuthOption?.key || null) !== item.authMethodKey) updates.authMethodKey = selectedAuthOption?.key
      if (usesOAuth) {
        if (oauthAppMode !== item.oauthAppMode) updates.oauthAppMode = oauthAppMode
        const nextOAuthAppId = oauthAppMode === 'custom' ? oauthAppId : null
        if (nextOAuthAppId !== item.oauthAppId) updates.oauthAppId = nextOAuthAppId
      } else if (item.oauthAppMode || item.oauthAppId) {
        updates.oauthAppMode = null
        updates.oauthAppId = null
      }
      if (usesConnections) {
        if (strategy !== item.connectionStrategy) updates.connectionStrategy = strategy
        if ((connectionId || null) !== item.connectionId) updates.connectionId = connectionId || null
      } else {
        if (item.connectionStrategy !== 'fixed') updates.connectionStrategy = 'fixed'
        if (item.connectionId !== null) updates.connectionId = null
      }
      if ((displayName || null) !== item.displayName) updates.displayName = displayName || null
      const originalActions = item.enabledActions ? [...item.enabledActions].sort() : null
      const nextActions = selectedActions ? [...selectedActions].sort() : null
      if (JSON.stringify(originalActions) !== JSON.stringify(nextActions)) updates.enabledActions = selectedActions
      if (isAdvancedCode) {
        const originalSettings = advancedCodeSettingsPayload(normalizeAdvancedCodeSettings(item.settings?.advancedCode))
        const nextSettings = advancedCodeSettingsPayload(advancedCodeSettings)
        if (JSON.stringify(originalSettings) !== JSON.stringify(nextSettings)) updates.settings = { advancedCode: nextSettings }
      } else if (isLocalBrowser) {
        const originalSettings = {
          persistence: persistenceSettingsPayload(normalizePersistenceSettings(item.settings?.persistence)),
          localBrowser: localBrowserSettingsPayload(normalizeLocalBrowserSettings(item.settings?.localBrowser)),
        }
        const nextSettings = {
          persistence: persistenceSettingsPayload(persistenceSettings),
          localBrowser: localBrowserSettingsPayload(localBrowserSettings),
        }
        if (JSON.stringify(originalSettings) !== JSON.stringify(nextSettings)) updates.settings = nextSettings
      } else if (isPersistenceAware) {
        const originalSettings = persistenceSettingsPayload(normalizePersistenceSettings(item.settings?.persistence))
        const nextSettings = persistenceSettingsPayload(persistenceSettings)
        if (JSON.stringify(originalSettings) !== JSON.stringify(nextSettings)) updates.settings = { persistence: nextSettings }
      }

      await api.workspaceIntegrations.update(workspaceId, item.id, updates)
      toast.success('Integration updated')
      onUpdated()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to update')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit {integration?.displayName || item.integrationName}</DialogTitle>
          <DialogDescription>
            Review the current setup, then open advanced settings only when you need to change routing, action access, or state policy.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="rounded-md border bg-muted/20 p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium">{displayName || integration?.displayName || item.integrationName}</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  Alias <code>{alias}</code> · {usesConnections ? connectionStrategyTitle(strategy) : 'No connection required'}
                  {actionSurface ? ` · ${actionSurface}` : ''}
                  {isAdvancedCode ? ` · ${advancedCodePolicyLabel(advancedCodeSettings)}` : ''}
                  {isPersistenceAware ? ` · ${persistencePolicyLabel(persistenceSettings)}` : ''}
                  {isLocalBrowser ? ` · ${localBrowserRuntimeLabel(localBrowserSettings)}` : ''}
                </div>
                {aliasError && <div className="mt-2 text-xs text-destructive">{aliasError}</div>}
                {aliasWarning && <div className="mt-2 text-xs text-amber-600 dark:text-amber-400">{aliasWarning}</div>}
              </div>
              <Badge variant="secondary" className="shrink-0">Active</Badge>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {usesConnections
                ? connectionStrategyDescription(strategy)
                : 'This integration does not use Weavz connections. Configure its alias, action surface, and state policy only.'}
            </p>
          </div>

          {usesConnections && authOptions.length > 1 && (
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

          {usesOAuth && (
            <div className="space-y-2">
              <Label>OAuth App</Label>
              {oauthAppsLoading ? (
                <p className="text-xs text-muted-foreground">Loading OAuth app choices...</p>
              ) : (
                <Select value={oauthAppSelectionValue} onValueChange={handleOAuthAppSelection}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {oauthPolicy?.platformOAuthAvailable !== false && (
                      <SelectItem value="weavz_managed">Weavz managed</SelectItem>
                    )}
                    {customOAuthApps.map(app => (
                      <SelectItem key={app.id} value={`custom:${app.id}`}>
                        {app.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {requiresCustomOAuthApp && (
                <div className={cn(
                  'rounded-lg border p-3 text-xs leading-relaxed',
                  customOAuthLocked
                    ? 'border-muted bg-muted/40 text-muted-foreground'
                    : 'border-amber-500/30 bg-amber-500/10 text-muted-foreground',
                )}>
                  <p className="font-medium text-foreground">
                    {customOAuthLocked ? 'Team plan required for this provider' : 'Use your own OAuth app for this provider'}
                  </p>
                  <p className="mt-1">
                    {customOAuthLocked
                      ? `Weavz does not provide managed OAuth for this integration yet. Upgrade to Team, then register your OAuth app in Settings. Current plan: ${oauthPolicy?.plan || 'free'}.`
                      : customOAuthApps.length > 0
                        ? 'Weavz does not provide managed OAuth for this integration yet. Select one of your registered OAuth apps before users connect it.'
                        : 'Weavz does not provide managed OAuth for this integration yet. Register your provider OAuth credentials, then return here and select that app.'}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {customOAuthLocked ? (
                      <Button asChild size="sm" variant="outline">
                        <Link to="/billing">Upgrade to Team</Link>
                      </Button>
                    ) : (
                      <Button asChild size="sm" variant="outline">
                        <Link
                          to="/settings"
                          search={{
                            tab: 'oauth-apps',
                            oauthIntegration: item.integrationName,
                            returnTo: `/workspaces/${workspaceId}`,
                          }}
                        >
                          Register OAuth app
                        </Link>
                      </Button>
                    )}
                  </div>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {requiresCustomOAuthApp
                  ? 'This workspace integration will use tenant-owned OAuth credentials.'
                  : customOAuthApps.length > 0
                    ? 'Choose Weavz managed by default, or use a custom OAuth app registered in settings.'
                    : 'Weavz managed OAuth is used by default.'}
              </p>
            </div>
          )}

          {usesConnections && <AccountStrategyChoice value={strategy} onChange={handleStrategyChange} disabled={!canManage || submitting} />}
            {bearerBlocksStrategy && <StaticBearerBlockNotice servers={bearerServers} strategy={strategy} />}

          <AdvancedDisclosure
            open={advancedOpen}
            onOpenChange={setAdvancedOpen}
            title="Advanced setup"
            description={usesConnections
              ? 'Rename the alias, change credential strategy, curate actions, or set state policy.'
              : 'Rename the alias, curate actions, or set state policy.'}
          >
            <div className="space-y-2">
              <Label>Alias</Label>
              <Input value={alias} onChange={e => setAlias(e.target.value)} className="font-mono text-sm" />
              <p className="text-xs text-muted-foreground">
                Agents call this alias as <code>weavz.{alias || 'office_slack'}</code> in Code Mode and <code>{alias || 'office_slack'}__action</code> in Tool Mode. Prefer purpose-readable names with underscores.
              </p>
              {aliasError && <p className="text-xs text-destructive">{aliasError}</p>}
              {aliasWarning && <p className="text-xs text-amber-600 dark:text-amber-400">{aliasWarning}</p>}
            </div>
            <div className="space-y-2">
              <Label>Display Name</Label>
              <Input value={displayName} onChange={e => setDisplayName(e.target.value)} />
            </div>

            <ActionAccessSelector
              integration={integration}
              selectedActions={selectedActions}
              onChange={setSelectedActions}
            />
            {isAdvancedCode && (
              <AdvancedCodeSettingsPanel
                settings={advancedCodeSettings}
                onChange={setAdvancedCodeSettings}
              />
            )}
            {isPersistenceAware && (
              <PersistenceSettingsPanel
                settings={persistenceSettings}
                onChange={setPersistenceSettings}
              />
            )}
            {isLocalBrowser && (
              <LocalBrowserSettingsPanel
                settings={localBrowserSettings}
                onChange={setLocalBrowserSettings}
              />
            )}
          </AdvancedDisclosure>

          {showConnectionPicker && (
            <div className="space-y-2">
              <Label>{strategy === 'fixed' ? 'Connection' : 'Fallback Connection'}</Label>
              {integrationConnections.length === 0 ? (
                <div className="rounded-md border border-dashed bg-muted/20 p-3">
                  <p className="text-xs text-muted-foreground">
                    {strategy === 'fixed'
                      ? `Fixed strategy needs an active ${integration?.displayName || item.integrationName} connection.`
                      : `No fallback connection yet. This integration can stay configured while you connect one later.`}
                  </p>
                  <Button asChild variant="outline" size="sm" className="mt-2 h-7 text-xs">
                    <Link to="/connections" search={{ workspaceId, newConnection: '1' }}>
                      <Cable className="size-3" /> New Connection
                    </Link>
                  </Button>
                </div>
              ) : (
                <Select value={connectionId} onValueChange={setConnectionId}>
                  <SelectTrigger className="min-w-0">
                    <SelectValue placeholder="Select">
                      {selectedConnection ? <ConnectionSelectValue connection={selectedConnection} /> : null}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent className="w-[var(--radix-select-trigger-width)]">
                    {integrationConnections.map(c => (
                      <SelectItem key={c.id} value={c.id} textValue={connectionTextValue(c)} className="items-start">
                        <ConnectionSelectItemLabel connection={c} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button onClick={handleSubmit} disabled={!canManage || submitting || emptyActionSurface || fixedMissingConnection || bearerBlocksStrategy || missingCustomOAuthApp || oauthSetupBlocked || (usesConnections && !selectedAuthOption) || Boolean(aliasError) || Boolean(codeSettingsError) || Boolean(stateSettingsError)}>
              {submitting ? 'Saving...' : 'Save'}
            </Button>
          </DialogFooter>
          {codeSettingsError && (
            <p className="text-right text-xs text-destructive">{codeSettingsError}</p>
          )}
          {stateSettingsError && (
            <p className="text-right text-xs text-destructive">{stateSettingsError}</p>
          )}
          {fixedMissingConnection && (
            <p className="text-right text-xs text-destructive">
              Select an active connection or choose End-user + workspace fallback before saving.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ── Connections Tab ───────────────────────────────────────────────────

function ConnectionsTab({
  workspaceId, connections, integrationMap,
}: {
  workspaceId: string
  connections: Connection[]
  integrationMap: Map<string, Integration>
}) {
  if (connections.length === 0) {
    return (
      <EmptyWorkspaceResource
        icon={Cable}
        title="No workspace connections"
        description="Connect an account for fixed or fallback integration instances in this workspace."
        actionLabel="Connect account"
        to="/connections"
        search={{ workspaceId, newConnection: '1' }}
      />
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Accounts available to fixed and fallback integration instances in this workspace.</p>
        <Button asChild size="sm">
          <Link to="/connections" search={{ workspaceId, newConnection: '1' }}><Plus className="mr-2 size-4" /> Connect Account</Link>
        </Button>
      </div>
      <div className="border rounded-lg overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Connection</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Created</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {connections.map(conn => {
              const integ = integrationMap.get(conn.integrationName)
              return (
                <TableRow key={conn.id}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {integ?.logoUrl ? (
                        <img
                          src={integ.logoUrl}
                          alt=""
                          className="size-6 rounded object-contain border border-border/50 p-0.5"
                          onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                        />
                      ) : null}
                      <div className="min-w-0 max-w-[420px]">
                        <ConnectionInlineIdentity connection={conn} />
                      </div>
                    </div>
                  </TableCell>
                  <TableCell><Badge variant="outline" className="text-xs">{conn.type}</Badge></TableCell>
                  <TableCell><Badge variant={conn.status === 'ACTIVE' ? 'default' : 'destructive'} className="text-xs">{conn.status}</Badge></TableCell>
                  <TableCell className="text-sm text-muted-foreground">{formatRelativeDate(conn.createdAt)}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

// ── End Users Tab ────────────────────────────────────────────────────

function EndUsersTab({
  workspaceId, endUsers, workspaceIntegrations, integrationMap, onUpdated,
}: {
  workspaceId: string
  endUsers: EndUser[]
  workspaceIntegrations: WorkspaceIntegration[]
  integrationMap: Map<string, Integration>
  onUpdated: () => void
}) {
  const canManage = useCanManageOrganization()
  const [addOpen, setAddOpen] = useState(false)
  const [deleteUser, setDeleteUser] = useState<EndUser | null>(null)
  const [detailUser, setDetailUser] = useState<EndUser | null>(null)
  const [generatingToken, setGeneratingToken] = useState<string | null>(null)
  const [inviteDialogUser, setInviteDialogUser] = useState<EndUser | null>(null)

  const handleDelete = async () => {
    if (!deleteUser) return
    try {
      await api.endUsers.delete(deleteUser.id)
      toast.success('End user deleted')
      onUpdated()
    } catch {
      toast.error('Failed to delete end user')
    }
    setDeleteUser(null)
  }

  const handleGenerateLink = async (user: EndUser) => {
    setGeneratingToken(user.id)
    try {
      const result = await api.endUsers.createConnectToken(user.id)
      const copied = await copyToClipboard(result.connectUrl)
      if (copied) {
        toast.success('Connect link copied to clipboard')
      } else {
        toast.success('Connect link generated', { description: result.connectUrl })
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to generate connect link')
    } finally {
      setGeneratingToken(null)
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm text-muted-foreground">
          End users who interact with integrations in this workspace.
        </p>
        <AddEndUserDialog
          workspaceId={workspaceId}
          open={addOpen}
          onOpenChange={setAddOpen}
          onCreated={onUpdated}
        />
      </div>

      {endUsers.length === 0 ? (
        <div className="flex flex-col items-center py-12 text-center">
          <Users className="size-10 text-muted-foreground/40 mb-3" />
          <h3 className="text-sm font-medium mb-1">No end users yet</h3>
          <p className="text-muted-foreground text-sm max-w-xs">
            End users represent the people using your integrations. Add them manually or they'll be created automatically when connecting.
          </p>
          <Button size="sm" className="mt-4" onClick={() => setAddOpen(true)}>
            <Plus className="mr-2 size-4" /> Add End User
          </Button>
        </div>
      ) : (
        <div className="border rounded-lg overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead>External ID / Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Connections</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="w-12"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {endUsers.map(user => (
                <TableRow
                  key={user.id}
                  className="cursor-pointer"
                  onClick={() => setDetailUser(user)}
                >
                  <TableCell>
                    <Badge
                      variant={user.type === 'member' ? 'default' : 'secondary'}
                      className="text-xs"
                    >
                      {user.type}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="min-w-0 max-w-[360px]">
                      {user.displayName ? (
                        <>
                          <p className="truncate text-sm font-medium">{user.displayName}</p>
                          <p className="break-all font-mono text-xs leading-snug text-muted-foreground">{user.externalId}</p>
                        </>
                      ) : (
                        <p className="break-all font-mono text-sm leading-snug">{user.externalId}</p>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <span className="text-sm text-muted-foreground">
                      {user.email || '—'}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="text-sm tabular-nums">
                      {user.connectionCount ?? 0}
                    </span>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {formatRelativeDate(user.createdAt)}
                  </TableCell>
                  <TableCell onClick={e => e.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-7" aria-label="More options">
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onClick={() => handleGenerateLink(user)}
                          disabled={generatingToken === user.id}
                        >
                          <Link2 className="size-4 mr-2" />
                          {generatingToken === user.id ? 'Generating...' : 'Generate Connect Link'}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => setInviteDialogUser(user)}
                        >
                          <Mail className="size-4 mr-2" />
                          Send Invite
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onClick={() => setDeleteUser(user)}
                        >
                          <Trash2 className="size-4 mr-2" />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Delete confirmation */}
      <Dialog open={!!deleteUser} onOpenChange={() => setDeleteUser(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete End User</DialogTitle>
            <DialogDescription>
              This will permanently delete the end user
              {deleteUser?.displayName ? ` "${deleteUser.displayName}"` : ''} and
              all their connections. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteUser(null)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete}>Delete</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail dialog */}
      {detailUser && (
        <EndUserDetailDialog
          user={detailUser}
          open={!!detailUser}
          onOpenChange={(open) => { if (!open) setDetailUser(null) }}
        />
      )}

      {/* Send invite dialog */}
      {inviteDialogUser && (
        <SendInviteDialog
          user={inviteDialogUser}
          workspaceIntegrations={workspaceIntegrations}
          integrationMap={integrationMap}
          open={!!inviteDialogUser}
          onOpenChange={(open) => { if (!open) setInviteDialogUser(null) }}
          onSent={onUpdated}
        />
      )}
    </div>
  )
}

// ── Add End User Dialog ──────────────────────────────────────────────

function AddEndUserDialog({
  workspaceId, open, onOpenChange, onCreated,
}: {
  workspaceId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}) {
  const [externalId, setExternalId] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) {
      setExternalId('')
      setDisplayName('')
      setEmail('')
    }
  }, [open])

  const handleSubmit = async () => {
    if (!externalId.trim()) return
    setSubmitting(true)
    try {
      await api.endUsers.create({
        workspaceId,
        externalId: externalId.trim(),
        displayName: displayName.trim() || undefined,
        email: email.trim() || undefined,
      })
      toast.success('End user created')
      onOpenChange(false)
      onCreated()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to create end user')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm"><Plus className="mr-2 size-4" /> Add End User</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add End User</DialogTitle>
          <DialogDescription>
            Create an end user to manage their connections and access.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>External ID <span className="text-destructive">*</span></Label>
            <Input
              value={externalId}
              onChange={e => setExternalId(e.target.value)}
              placeholder="user_123"
              className="font-mono text-sm"
            />
            <p className="text-xs text-muted-foreground">
              Your application's unique identifier for this user.
            </p>
          </div>
          <div className="space-y-2">
            <Label>Display Name</Label>
            <Input
              value={displayName}
              onChange={e => setDisplayName(e.target.value)}
              placeholder="Jane Doe"
            />
          </div>
          <div className="space-y-2">
            <Label>Email</Label>
            <Input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="jane@example.com"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button onClick={handleSubmit} disabled={submitting || !externalId.trim()}>
              {submitting ? 'Creating...' : 'Create'}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ── End User Detail Dialog ───────────────────────────────────────────

function EndUserDetailDialog({
  user, open, onOpenChange,
}: {
  user: EndUser
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [connections, setConnections] = useState<Connection[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!open) return
    setLoading(true)
    api.endUsers.get(user.id)
      .then(data => {
        setConnections(data.connections)
      })
      .catch(() => toast.error('Failed to load connections'))
      .finally(() => setLoading(false))
  }, [open, user.id])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="break-words pr-8">{user.displayName || user.externalId}</DialogTitle>
          <DialogDescription>
            End user details and connections
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <div className="min-w-0">
              <p className="text-muted-foreground text-xs mb-0.5">External ID</p>
              <CopyableValue value={user.externalId} label="external ID" className="mt-1" />
            </div>
            <div>
              <p className="text-muted-foreground text-xs mb-0.5">Type</p>
              <Badge variant={user.type === 'member' ? 'default' : 'secondary'} className="text-xs">
                {user.type}
              </Badge>
            </div>
            {user.email && (
              <div className="min-w-0">
                <p className="text-muted-foreground text-xs mb-0.5">Email</p>
                <CopyableValue value={user.email} label="email" mono={false} wrap="truncate" className="mt-1" />
              </div>
            )}
            <div>
              <p className="text-muted-foreground text-xs mb-0.5">Created</p>
              <p className="text-sm">{formatDate(user.createdAt)}</p>
            </div>
          </div>

          <div>
            <h4 className="text-sm font-medium mb-2">Connections ({connections.length})</h4>
            {loading ? (
              <div className="space-y-2">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : connections.length === 0 ? (
              <p className="text-sm text-muted-foreground py-3 text-center">
                No connections yet.
              </p>
            ) : (
              <div className="overflow-hidden rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Integration</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Created</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {connections.map(conn => (
                      <TableRow key={conn.id}>
                        <TableCell className="min-w-0 max-w-[320px]">
                          <ConnectionInlineIdentity connection={conn} />
                          <p className="mt-0.5 text-xs text-muted-foreground">{conn.integrationName}</p>
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={conn.status === 'ACTIVE' ? 'default' : 'destructive'}
                            className="text-xs"
                          >
                            {conn.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {formatRelativeDate(conn.createdAt)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ── Send Invite Dialog ───────────────────────────────────────────────

function SendInviteDialog({
  user, workspaceIntegrations, integrationMap, open, onOpenChange, onSent,
}: {
  user: EndUser
  workspaceIntegrations: WorkspaceIntegration[]
  integrationMap: Map<string, Integration>
  open: boolean
  onOpenChange: (open: boolean) => void
  onSent: () => void
}) {
  const allIntegrationsValue = '__all__'
  const [email, setEmail] = useState(user.email || '')
  const [workspaceIntegrationId, setWorkspaceIntegrationId] = useState(allIntegrationsValue)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    if (!open) return
    setEmail(user.email || '')
    setWorkspaceIntegrationId(allIntegrationsValue)
  }, [open, user.email])

  const connectableIntegrations = workspaceIntegrations
    .map(wi => ({ workspaceIntegration: wi, integration: integrationMap.get(wi.integrationName) }))
    .filter(item => item.workspaceIntegration.connectionStrategy !== 'fixed' && integrationUsesConnections(item.integration))

  const emailValue = email.trim()
  const canSend = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)

  const handleSend = async () => {
    if (!canSend) return
    setSending(true)
    try {
      const selectedWorkspaceIntegrationId = workspaceIntegrationId === allIntegrationsValue ? undefined : workspaceIntegrationId
      const result = await api.endUsers.invite(user.id, {
        email: emailValue,
        ...(selectedWorkspaceIntegrationId ? { workspaceIntegrationId: selectedWorkspaceIntegrationId } : {}),
      })

      if (result.emailSent) {
        toast.success(`Invite sent to ${emailValue}`)
      } else {
        const copied = await copyToClipboard(result.connectUrl)
        toast.warning('Invite link created, but email was not sent', {
          description: copied
            ? 'Email delivery failed, so the secure connect link was copied to your clipboard.'
            : result.connectUrl,
        })
      }
      onSent()
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to send invite')
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send Invite</DialogTitle>
          <DialogDescription>
            Send a secure connect invitation for this workspace.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Email</Label>
            <Input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="user@example.com"
            />
          </div>
          <div className="space-y-2">
            <Label>Integration</Label>
            <Select value={workspaceIntegrationId} onValueChange={setWorkspaceIntegrationId}>
              <SelectTrigger>
                <SelectValue placeholder="Select integration" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={allIntegrationsValue}>
                  All workspace integrations
                </SelectItem>
                {connectableIntegrations.map(({ workspaceIntegration, integration }) => (
                  <SelectItem key={workspaceIntegration.id} value={workspaceIntegration.id}>
                    {workspaceIntegration.displayName || integration?.displayName || workspaceIntegration.integrationName}
                    {workspaceIntegration.alias !== workspaceIntegration.integrationName ? ` (${workspaceIntegration.alias})` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {connectableIntegrations.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Add a per-user integration before sending a connection invite.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button onClick={handleSend} disabled={sending || !canSend || connectableIntegrations.length === 0}>
              {sending ? 'Sending...' : 'Send Invite'}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ── Settings Tab ─────────────────────────────────────────────────────

function SettingsTab({ workspace }: { workspace: Workspace }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">Name</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-lg font-semibold">{workspace.name}</p>
          <p className="text-xs text-muted-foreground font-mono mt-1">{workspace.slug}</p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">Created</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm">{formatDate(workspace.createdAt)}</p>
          <p className="text-xs text-muted-foreground mt-1">{formatRelativeDate(workspace.createdAt)}</p>
        </CardContent>
      </Card>
    </div>
  )
}
