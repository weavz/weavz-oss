import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useState, useCallback, useRef } from 'react'
import {
  Plus, Trash2, Radio, Play, Loader2, Zap, Cable,
  FolderKanban, ChevronDown,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
import { PageHeader } from '@/components/page-header'
import { EmptyState } from '@/components/empty-state'
import { CreateWorkspaceDialog } from '@/components/create-workspace-dialog'
import { StatusDot } from '@/components/status-dot'
import { CopyButton } from '@/components/copy-button'
import {
  ConnectionSelectItemLabel,
  ConnectionSelectValue,
  connectionTextValue,
} from '@/components/connection-identity'
import { TriggerPicker } from '@/components/trigger-picker'
import { PropertyRenderer } from '@/components/property-renderer'
import { EndUserExternalIdSelector } from '@/components/end-user-external-id-selector'
import {
  api, type TriggerSource, type Integration, type IntegrationTrigger,
  type Connection, type Workspace, type WorkspaceIntegration, type IntegrationProperty, ApiError,
} from '@/lib/api'
import { WorkspaceSelector } from '@/components/workspace-selector'
import { mergePartialValues, getEnforcedKeys } from '@/lib/partial-utils'
import { getPropertyDefaultValues } from '@/lib/property-defaults'
import { toast } from 'sonner'
import { cn, formatRelativeDate } from '@/lib/utils'
import { getWorkspaceIdFromUrl, setWorkspaceIdInUrl, subscribeWorkspaceScopeChange, workspaceSearch } from '@/lib/workspace-url'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'
import { integrationUsesConnections } from '@/lib/workspace-integration-settings'

export const Route = createFileRoute('/_dashboard/triggers')({
  component: TriggersPage,
})

const TRIGGERS_ROUTE_CACHE_KEY = 'triggers:index'

interface TriggersRouteSnapshot {
  triggers: TriggerSource[]
  integrationList: Integration[]
  connections: Connection[]
  workspaces: Workspace[]
  workspaceIntegrations: WorkspaceIntegration[]
}

function isMissingRequiredValue(prop: IntegrationProperty, value: unknown): boolean {
  if (!prop.required) return false
  if (prop.type === 'CHECKBOX') return value === undefined || value === null
  if (value === undefined || value === null) return true
  if (typeof value === 'string') return value.trim().length === 0
  if (Array.isArray(value)) return value.length === 0
  if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length === 0
  return false
}

function getMissingRequiredProperties(
  properties: Record<string, IntegrationProperty>,
  values: Record<string, unknown>,
): string[] {
  return Object.entries(properties)
    .filter(([, prop]) => prop.type !== 'MARKDOWN')
    .flatMap(([key, prop]) => {
      const value = values[key]
      const nestedMissing = prop.properties && value && typeof value === 'object' && !Array.isArray(value)
        ? getMissingRequiredProperties(prop.properties, value as Record<string, unknown>)
        : []
      if (isMissingRequiredValue(prop, value)) return [prop.displayName || key]
      return nestedMissing
    })
}

function TriggersPage() {
  const cachedSnapshot = useRef(readDashboardRouteCache<TriggersRouteSnapshot>(TRIGGERS_ROUTE_CACHE_KEY)).current
  const [triggers, setTriggers] = useState<TriggerSource[]>(() => cachedSnapshot?.triggers ?? [])
  const [integrationList, setIntegrationList] = useState<Integration[]>(() => cachedSnapshot?.integrationList ?? [])
  const [connections, setConnections] = useState<Connection[]>(() => cachedSnapshot?.connections ?? [])
  const [workspaces, setWorkspaces] = useState<Workspace[]>(() => cachedSnapshot?.workspaces ?? [])
  const [workspaceIntegrations, setWorkspaceIntegrations] = useState<WorkspaceIntegration[]>(() => cachedSnapshot?.workspaceIntegrations ?? [])
  const [workspaceFilter, setWorkspaceFilter] = useState<string>(() => getWorkspaceIdFromUrl() || 'all')
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [newOpen, setNewOpen] = useState(false)
  const [requestedWorkspaceIntegrationId, setRequestedWorkspaceIntegrationId] = useState('')
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false)
  const [disableId, setDisableId] = useState<string | null>(null)
  const [disabling, setDisabling] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<unknown>(null)

  const integrationMap = new Map(integrationList.map(p => [p.name, p]))
  const filteredTriggers = workspaceFilter === 'all'
    ? triggers
    : triggers.filter(trigger => trigger.workspaceId === workspaceFilter)

  const load = useCallback(() => {
    if (!readDashboardRouteCache<TriggersRouteSnapshot>(TRIGGERS_ROUTE_CACHE_KEY)) {
      setLoading(true)
    }
    Promise.all([
      api.triggers.list(),
      api.integrations.list(),
      api.connections.list(),
      api.workspaces.list(),
    ])
      .then(async ([triggerData, integrationData, connData, wsData]) => {
        const integrationSets = await Promise.all(
          wsData.workspaces.map(workspace => api.workspaceIntegrations.list(workspace.id).catch(() => ({ integrations: [] }))),
        )
        const snapshot: TriggersRouteSnapshot = {
          triggers: triggerData.triggers,
          integrationList: integrationData.integrations,
          connections: connData.connections,
          workspaces: wsData.workspaces,
          workspaceIntegrations: integrationSets.flatMap(data => data.integrations),
        }
        writeDashboardRouteCache(TRIGGERS_ROUTE_CACHE_KEY, snapshot)
        setTriggers(snapshot.triggers)
        setIntegrationList(snapshot.integrationList)
        setConnections(snapshot.connections)
        setWorkspaces(snapshot.workspaces)
        setWorkspaceIntegrations(snapshot.workspaceIntegrations)
        setWorkspaceFilter(prev =>
          prev !== 'all' && !snapshot.workspaces.some(workspace => workspace.id === prev) ? 'all' : prev,
        )
      })
      .catch(() => toast.error('Failed to load triggers'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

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
    if (loading || newOpen || workspaces.length === 0 || typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (url.searchParams.get('newTrigger') !== '1') return
    setRequestedWorkspaceIntegrationId(url.searchParams.get('workspaceIntegrationId') || '')
    setNewOpen(true)
    url.searchParams.delete('newTrigger')
    url.searchParams.delete('workspaceIntegrationId')
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [loading, newOpen, workspaces.length])

  const handleNewOpenChange = useCallback((open: boolean) => {
    setNewOpen(open)
    if (!open) setRequestedWorkspaceIntegrationId('')
  }, [])

  const handleDisable = async () => {
    if (!disableId) return
    setDisabling(true)
    try {
      await api.triggers.disable(disableId)
      setTriggers(prev => {
        const nextTriggers = prev.filter(t => t.id !== disableId)
        const cached = readDashboardRouteCache<TriggersRouteSnapshot>(TRIGGERS_ROUTE_CACHE_KEY)
        if (cached) writeDashboardRouteCache(TRIGGERS_ROUTE_CACHE_KEY, { ...cached, triggers: nextTriggers })
        return nextTriggers
      })
      toast.success('Trigger disabled')
    } catch {
      toast.error('Failed to disable trigger')
    } finally {
      setDisabling(false)
      setDisableId(null)
    }
  }

  const handleTest = async (trigger: TriggerSource) => {
    setTestingId(trigger.id)
    setTestResult(null)
    try {
      const result = await api.triggers.test({
        integrationName: trigger.integrationName,
        triggerName: trigger.triggerName,
      })
      setTestResult(result.sampleData)
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Sample payload unavailable')
    } finally {
      setTestingId(null)
    }
  }

  return (
    <div>
      <PageHeader title="Triggers" description="Manage webhook and polling triggers" icon={Zap}>
        {workspaces.length > 0 && (
          <WorkspaceSelector
            workspaces={workspaces}
            value={workspaceFilter}
            onValueChange={setWorkspaceFilter}
            mode="filter"
          />
        )}
        {workspaces.length > 0 ? (
          <NewTriggerDialog
            integrations={integrationList}
            connections={connections}
            workspaces={workspaces}
            workspaceIntegrations={workspaceIntegrations}
            defaultWorkspaceId={workspaceFilter !== 'all' ? workspaceFilter : undefined}
            defaultWorkspaceIntegrationId={requestedWorkspaceIntegrationId}
            open={newOpen}
            onOpenChange={handleNewOpenChange}
            onCreated={load}
          />
        ) : !loading ? (
          <CreateWorkspaceDialog
            open={createWorkspaceOpen}
            onOpenChange={setCreateWorkspaceOpen}
            onCreated={load}
          />
        ) : null}
      </PageHeader>

      {!loading && workspaces.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="Create a workspace first"
          description="Triggers need a workspace context so callback setup, partials, and connection resolution stay scoped."
          action={{ label: 'New Workspace', onClick: () => setCreateWorkspaceOpen(true) }}
        />
      ) : loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Card key={i}><CardContent className="py-4"><Skeleton className="h-12 w-full" /></CardContent></Card>
          ))}
        </div>
      ) : filteredTriggers.length === 0 ? (
        <EmptyState
          icon={Radio}
          title="No active triggers"
          description={workspaceFilter === 'all'
            ? 'Create triggers to receive real-time events from your integrations.'
            : 'No triggers are active in this workspace yet.'}
          action={{ label: 'New Trigger', onClick: () => setNewOpen(true) }}
        />
      ) : (
        <div className="space-y-3">
          {filteredTriggers.map(trigger => {
            const integ = integrationMap.get(trigger.integrationName)
            const triggerMeta = integ?.triggers[trigger.triggerName]

            const triggerConnection = connections.find(c =>
              c.integrationName === trigger.integrationName &&
              c.status === 'ACTIVE' &&
              (c.workspaceId === trigger.workspaceId || c.scope === 'ORGANIZATION')
            )

            return (
              <Card key={trigger.id}>
                <CardContent className="flex items-center justify-between py-4 px-4">
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    {integ?.logoUrl ? (
                      <img
                        src={integ.logoUrl}
                        alt=""
                        className="size-8 rounded-lg object-contain bg-background border border-border/50 p-0.5 shrink-0"
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                      />
                    ) : (
                      <div className="size-8 rounded-lg bg-muted flex items-center justify-center shrink-0">
                        <Radio className="size-3.5 text-muted-foreground" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <StatusDot status="active" pulse />
                        <p className="font-medium text-sm">
                          {triggerMeta?.displayName || trigger.triggerName}
                        </p>
                        <Badge variant="outline" className="text-xs">{trigger.triggerType}</Badge>
                        {trigger.simulate && <Badge variant="secondary" className="text-xs">Simulate</Badge>}
                        {trigger.lastDelivery ? (
                          <Badge
                            variant={trigger.lastDelivery.status === 'success' ? 'default' : trigger.lastDelivery.status === 'failed' ? 'destructive' : 'secondary'}
                            className="text-xs"
                          >
                            {trigger.lastDelivery.status === 'success' ? 'Delivered' : trigger.lastDelivery.status}
                            {trigger.lastDelivery.httpStatus ? ` ${trigger.lastDelivery.httpStatus}` : ''}
                          </Badge>
                        ) : (
                          <Badge variant="secondary" className="text-xs">No deliveries yet</Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <p className="text-xs text-muted-foreground">
                          {integ?.displayName || trigger.integrationName}
                        </p>
                        {triggerConnection && (
                          <Link to="/connections" search={workspaceSearch(trigger.workspaceId)} className="inline-flex">
                            <Badge variant="secondary" className="text-[10px] gap-1 cursor-pointer hover:bg-accent">
                              <Cable className="size-2.5" />
                              {triggerConnection.displayName}
                            </Badge>
                          </Link>
                        )}
                      </div>
                      {trigger.webhookUrl && (
                        <div className="flex items-center gap-1 mt-1">
                          <code className="text-xs text-muted-foreground truncate max-w-[300px]">
                            {trigger.webhookUrl}
                          </code>
                          <CopyButton value={trigger.webhookUrl} className="size-5" />
                        </div>
                      )}
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Created {formatRelativeDate(trigger.createdAt)}
                        {trigger.lastDelivery && (
                          <> · Last delivery {formatRelativeDate(trigger.lastDelivery.deliveredAt || trigger.lastDelivery.createdAt)}</>
                        )}
                      </p>
                      {trigger.lastDelivery?.errorMessage && (
                        <p className="mt-1 max-w-[520px] truncate text-xs text-destructive">
                          {trigger.lastDelivery.errorMessage}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => handleTest(trigger)}
                      disabled={testingId === trigger.id}
                    >
                      {testingId === trigger.id ? (
                        <><Loader2 className="size-3 mr-1 animate-spin" /> Loading...</>
                      ) : (
                        <><Play className="size-3 mr-1" /> Sample</>
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDisableId(trigger.id)}
                    >
                      <Trash2 className="size-3 mr-1" /> Disable
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Disable Confirmation */}
      <Dialog open={!!disableId} onOpenChange={() => setDisableId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disable Trigger</DialogTitle>
            <DialogDescription>
              This will disable the trigger and stop receiving events.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDisableId(null)} disabled={disabling}>Cancel</Button>
            <Button variant="destructive" onClick={handleDisable} disabled={disabling}>
              {disabling ? 'Disabling...' : 'Disable'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Test Result */}
      <Dialog open={testResult !== null} onOpenChange={() => setTestResult(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Sample Data</DialogTitle>
            <DialogDescription>Sample event data from this trigger.</DialogDescription>
          </DialogHeader>
          <pre className="text-xs font-mono bg-muted/50 rounded-lg p-3 overflow-auto max-h-[50vh] border border-border/50 whitespace-pre-wrap break-all">
            {JSON.stringify(testResult, null, 2)}
          </pre>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ── New Trigger Dialog (4-step wizard) ────────────────────────────────

type TriggerStep = 'integration' | 'trigger' | 'configure' | 'result'

function NewTriggerDialog({
  integrations, connections, workspaces, workspaceIntegrations, defaultWorkspaceId,
  defaultWorkspaceIntegrationId, open, onOpenChange, onCreated,
}: {
  integrations: Integration[]
  connections: Connection[]
  workspaces: Workspace[]
  workspaceIntegrations: WorkspaceIntegration[]
  defaultWorkspaceId?: string
  defaultWorkspaceIntegrationId?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}) {
  const [step, setStep] = useState<TriggerStep>('integration')
  const [integrationSearch, setIntegrationSearch] = useState('')
  const [selectedWorkspaceIntegration, setSelectedWorkspaceIntegration] = useState<WorkspaceIntegration | null>(null)
  const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null)
  const [selectedTrigger, setSelectedTrigger] = useState<IntegrationTrigger | null>(null)
  const [connectionExternalId, setConnectionExternalId] = useState('')
  const [endUserExternalId, setEndUserExternalId] = useState('')
  const [callbackUrl, setCallbackUrl] = useState('')
  const [callbackHeaders, setCallbackHeaders] = useState<Array<[string, string]>>([])
  const [triggerProps, setTriggerProps] = useState<Record<string, unknown>>({})
  const [triggerEnforcedKeys, setTriggerEnforcedKeys] = useState<string[]>([])
  const [triggerDefaultsApplied, setTriggerDefaultsApplied] = useState(false)
  const [workspaceId, setWorkspaceId] = useState('')
  const [advancedDeliveryOpen, setAdvancedDeliveryOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [createdTrigger, setCreatedTrigger] = useState<TriggerSource | null>(null)
  const preselectionAppliedRef = useRef('')
  const wasOpenRef = useRef(false)

  useEffect(() => {
    if (!open) {
      preselectionAppliedRef.current = ''
      wasOpenRef.current = false
      return
    }

    if (wasOpenRef.current) return
    wasOpenRef.current = true

    setStep('integration')
    setSelectedWorkspaceIntegration(null)
    setSelectedIntegration(null)
    setSelectedTrigger(null)
    setConnectionExternalId('')
    setEndUserExternalId('')
    setCallbackUrl('')
    setCallbackHeaders([])
    setTriggerProps({})
    setTriggerEnforcedKeys([])
    setTriggerDefaultsApplied(false)
    setIntegrationSearch('')
    setCreatedTrigger(null)
    setWorkspaceId(defaultWorkspaceId || (workspaces.length === 1 ? workspaces[0].id : ''))
    setAdvancedDeliveryOpen(false)
  }, [open, defaultWorkspaceId, workspaces])

  const integrationMap = new Map(integrations.map(item => [item.name, item]))
  const selectedWorkspace = workspaces.find(item => item.id === workspaceId)
  const scopedWorkspaceIntegrations = workspaceIntegrations
    .filter(item => item.workspaceId === workspaceId)
    .map(item => ({ workspaceIntegration: item, integration: integrationMap.get(item.integrationName) }))
    .filter((item): item is { workspaceIntegration: WorkspaceIntegration; integration: Integration } =>
      Boolean(item.integration && Object.keys(item.integration.triggers).length > 0),
    )
  const filteredWorkspaceIntegrations = scopedWorkspaceIntegrations.filter(item => {
    const q = integrationSearch.trim().toLowerCase()
    if (!q) return true
    const label = `${item.workspaceIntegration.alias} ${item.workspaceIntegration.displayName || ''} ${item.integration.displayName} ${item.integration.name}`.toLowerCase()
    return label.includes(q)
  })
  const workspaceConnection = selectedWorkspaceIntegration?.connectionId
    ? connections.find(c => c.id === selectedWorkspaceIntegration.connectionId && c.status === 'ACTIVE')
    : null
  const selectedTriggerRequiresConnection = Boolean(selectedTrigger?.requireAuth && integrationUsesConnections(selectedIntegration))
  const usesWorkspaceConnection = Boolean(
    selectedTriggerRequiresConnection &&
    selectedWorkspaceIntegration &&
    selectedWorkspaceIntegration.connectionStrategy !== 'per_user' &&
    workspaceConnection,
  )

  useEffect(() => {
    if (!open) return
    if (defaultWorkspaceIntegrationId) return
    setSelectedWorkspaceIntegration(null)
    setSelectedIntegration(null)
    setSelectedTrigger(null)
    setConnectionExternalId('')
    setEndUserExternalId('')
    setTriggerProps({})
    setTriggerEnforcedKeys([])
    setTriggerDefaultsApplied(false)
    setStep('integration')
  }, [defaultWorkspaceIntegrationId, open, workspaceId])

  useEffect(() => {
    if (!open || !defaultWorkspaceIntegrationId) return
    if (preselectionAppliedRef.current === defaultWorkspaceIntegrationId) return
    const workspaceIntegration = workspaceIntegrations.find(item => item.id === defaultWorkspaceIntegrationId)
    if (!workspaceIntegration) return
    const integration = integrations.find(item => item.name === workspaceIntegration.integrationName)
    if (!integration || Object.keys(integration.triggers).length === 0) return
    setWorkspaceId(workspaceIntegration.workspaceId)
    setSelectedWorkspaceIntegration(workspaceIntegration)
    setSelectedIntegration(integration)
    const connection = workspaceIntegration.connectionId
      ? connections.find(c => c.id === workspaceIntegration.connectionId && c.status === 'ACTIVE')
      : null
    setConnectionExternalId(connection?.externalId || workspaceIntegration.connectionExternalId || '')
    setEndUserExternalId('')
    setTriggerEnforcedKeys([])
    setTriggerDefaultsApplied(false)
    setStep('trigger')
    preselectionAppliedRef.current = defaultWorkspaceIntegrationId
  }, [connections, defaultWorkspaceIntegrationId, integrations, open, workspaceIntegrations])

  const selectWorkspaceIntegration = (workspaceIntegration: WorkspaceIntegration, integration: Integration) => {
    setSelectedWorkspaceIntegration(workspaceIntegration)
    setSelectedIntegration(integration)
    const connection = workspaceIntegration.connectionId
      ? connections.find(c => c.id === workspaceIntegration.connectionId && c.status === 'ACTIVE')
      : null
    setConnectionExternalId(connection?.externalId || workspaceIntegration.connectionExternalId || '')
    setEndUserExternalId('')
    setTriggerProps({})
    setTriggerEnforcedKeys([])
    setTriggerDefaultsApplied(false)
    setStep('trigger')
  }

  const initializeTriggerProps = async (
    integration: Integration,
    trigger: IntegrationTrigger,
    workspaceIntegration: WorkspaceIntegration | null = selectedWorkspaceIntegration,
  ) => {
    const inputDefaults = getPropertyDefaultValues(trigger.props)
    setTriggerProps(inputDefaults)
    setTriggerEnforcedKeys([])
    setTriggerDefaultsApplied(false)

    try {
      const { partials } = await api.partials.list({
        workspaceId,
        integrationName: integration.name,
        integrationAlias: workspaceIntegration?.alias,
      })
      const defaults = partials.filter(partial =>
        partial.isDefault && !partial.actionName && (!partial.triggerName || partial.triggerName === trigger.name)
      )
      if (defaults.length === 0) return

      setTriggerProps(mergePartialValues(inputDefaults, defaults, {}))
      setTriggerEnforcedKeys(Array.from(getEnforcedKeys(defaults)))
      setTriggerDefaultsApplied(true)
    } catch {
      setTriggerDefaultsApplied(false)
    }
  }

  const selectTrigger = (trigger: IntegrationTrigger) => {
    setSelectedTrigger(trigger)
    setTriggerProps(getPropertyDefaultValues(trigger.props))
    setTriggerEnforcedKeys([])
    setTriggerDefaultsApplied(false)
    setStep('configure')
    if (selectedIntegration) {
      void initializeTriggerProps(selectedIntegration, trigger, selectedWorkspaceIntegration)
    }
  }

  const integrationConnections = connections.filter(c =>
    selectedIntegration &&
    c.integrationName === selectedIntegration.name &&
    c.status === 'ACTIVE' &&
    (!workspaceId || c.workspaceId === workspaceId || c.scope === 'ORGANIZATION')
  )
  const selectedConnection = integrationConnections.find(conn => conn.externalId === connectionExternalId)

  const handleCreate = async () => {
    if (!selectedIntegration || !selectedTrigger) return
    const missingProperties = getMissingRequiredProperties(selectedTrigger.props, triggerProps)
    if (missingProperties.length > 0) {
      toast.error(`Complete required trigger setting${missingProperties.length === 1 ? '' : 's'}: ${missingProperties.join(', ')}`)
      return
    }
    setSubmitting(true)
    const effectiveConnectionExternalId = selectedTriggerRequiresConnection && !selectedWorkspaceIntegration ? connectionExternalId || undefined : undefined

    try {
      const headers: Record<string, string> = {}
      for (const [k, v] of callbackHeaders) {
        if (k.trim()) headers[k.trim()] = v
      }

      const result = await api.triggers.enable({
        integrationName: selectedIntegration.name,
        triggerName: selectedTrigger.name,
        callbackUrl,
        callbackHeaders: Object.keys(headers).length > 0 ? headers : undefined,
        connectionExternalId: effectiveConnectionExternalId,
        workspaceIntegrationId: selectedWorkspaceIntegration?.id,
        integrationAlias: selectedWorkspaceIntegration?.alias,
        endUserId: endUserExternalId.trim() || undefined,
        workspaceId,
        input: Object.keys(triggerProps).length > 0 ? triggerProps : undefined,
      })
      setCreatedTrigger(result.triggerSource)
      setStep('result')
      onCreated()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to enable trigger')
    } finally {
      setSubmitting(false)
    }
  }

  const stepTitle = step === 'integration'
    ? 'Select Workspace Integration'
    : step === 'trigger'
      ? `${selectedIntegration?.displayName} — Select Trigger`
      : step === 'configure'
        ? 'Configure Trigger'
        : 'Trigger Created'

  const stepDescription = step === 'integration'
    ? 'Choose one of the integrations configured in this workspace'
    : step === 'trigger'
      ? 'Select the event you want to listen for'
      : step === 'configure'
        ? 'Set up the connection, callback URL, and trigger options'
        : 'Your trigger is active and ready to receive events'
  const strategyUsesEndUser =
    selectedTriggerRequiresConnection && (
      selectedWorkspaceIntegration?.connectionStrategy === 'per_user' ||
      selectedWorkspaceIntegration?.connectionStrategy === 'per_user_with_fallback'
    )
  const missingRequiredConnection = Boolean(
    selectedTriggerRequiresConnection &&
    (selectedWorkspaceIntegration?.connectionStrategy === 'per_user'
      ? !endUserExternalId.trim()
      : selectedWorkspaceIntegration?.connectionStrategy === 'per_user_with_fallback'
        ? !endUserExternalId.trim() && !workspaceConnection
        : selectedWorkspaceIntegration?.connectionStrategy === 'fixed'
          ? !workspaceConnection
          : !connectionExternalId),
  )
  const propertyConnectionExternalId = selectedTriggerRequiresConnection && !selectedWorkspaceIntegration ? connectionExternalId || undefined : undefined
  const missingTriggerProperties = selectedTrigger
    ? getMissingRequiredProperties(selectedTrigger.props, triggerProps)
    : []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button>
          <Plus className="mr-2 size-4" /> New Trigger
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{stepTitle}</DialogTitle>
          <DialogDescription>{stepDescription}</DialogDescription>
        </DialogHeader>

        {step === 'integration' && (
          <WorkspaceTriggerIntegrationPicker
            workspaces={workspaces}
            workspaceId={workspaceId}
            onWorkspaceChange={setWorkspaceId}
            search={integrationSearch}
            onSearchChange={setIntegrationSearch}
            options={filteredWorkspaceIntegrations}
            onSelect={selectWorkspaceIntegration}
          />
        )}

        {step === 'trigger' && selectedIntegration && (
          <>
            <TriggerPicker integration={selectedIntegration} onSelect={selectTrigger} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStep('integration')}>
                Back
              </Button>
            </DialogFooter>
          </>
        )}

        {step === 'configure' && selectedIntegration && selectedTrigger && (
          <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1">
            {/* Workspace selector (shown when no default was provided) */}
            {selectedWorkspace && (
              <div className="rounded-md border bg-muted/20 p-3">
                <p className="text-xs font-medium text-muted-foreground">Workspace integration</p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{selectedWorkspaceIntegration?.displayName || selectedIntegration.displayName}</span>
                  <Badge variant="secondary" className="text-xs">{selectedWorkspaceIntegration?.alias}</Badge>
                  <span className="text-xs text-muted-foreground">{selectedWorkspace.name}</span>
                </div>
              </div>
            )}
            {/* Connection */}
            {selectedTriggerRequiresConnection && (
              <div className="space-y-2">
                <Label>Connection</Label>
                {usesWorkspaceConnection && workspaceConnection ? (
                  <div className="rounded-md border bg-muted/20 p-3">
                    <p className="text-xs text-muted-foreground">Using workspace connection</p>
                    <p className="mt-1 text-sm font-medium">{workspaceConnection.displayName}</p>
                    {selectedWorkspaceIntegration?.connectionStrategy === 'per_user_with_fallback' && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Optionally test a specific end user below; otherwise this fallback is used.
                      </p>
                    )}
                  </div>
                ) : strategyUsesEndUser ? (
                  <div className="rounded-md border bg-muted/20 p-3">
                    <p className="text-xs font-medium">Per-user connection</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      The selected end user determines which credential is used for this trigger.
                    </p>
                  </div>
                ) : integrationConnections.length === 0 ? (
                  <div className="rounded-md border border-dashed bg-muted/20 p-3">
                    <p className="text-xs text-muted-foreground">
                      No active connections for {selectedIntegration.displayName}.
                    </p>
                    <Button asChild variant="outline" size="sm" className="mt-2 h-7 text-xs">
                      <Link to="/connections" search={workspaceSearch(workspaceId)}>
                        <Cable className="size-3" /> New Connection
                      </Link>
                    </Button>
                  </div>
                ) : (
                  <Select value={connectionExternalId} onValueChange={setConnectionExternalId}>
                    <SelectTrigger className="min-w-0">
                      <SelectValue placeholder="Select a connection">
                        {selectedConnection ? <ConnectionSelectValue connection={selectedConnection} /> : null}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent className="w-[var(--radix-select-trigger-width)]">
                      {integrationConnections.map(c => (
                        <SelectItem key={c.id} value={c.externalId} textValue={connectionTextValue(c)} className="items-start">
                          <ConnectionSelectItemLabel connection={c} />
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {strategyUsesEndUser && (
                  <div className="mt-2 space-y-1.5">
                    <EndUserExternalIdSelector
                      workspaceId={workspaceId}
                      value={endUserExternalId}
                      onChange={setEndUserExternalId}
                      description="Use the same end-user identity your app sends when resolving per-user connections."
                    />
                  </div>
                )}
              </div>
            )}

            {/* Callback URL */}
            <div className="space-y-2">
              <Label htmlFor="trigger-callback">Callback URL</Label>
              <Input
                id="trigger-callback"
                value={callbackUrl}
                onChange={e => setCallbackUrl(e.target.value)}
                placeholder="https://your-app.com/webhooks/..."
                required
              />
              <p className="text-xs text-muted-foreground">
                Weavz will forward trigger events to this URL via POST.
              </p>
            </div>

            <div className="rounded-md border bg-muted/20">
              <button
                type="button"
                onClick={() => setAdvancedDeliveryOpen(prev => !prev)}
                className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
              >
                <span>
                  <span className="block text-sm font-medium">Advanced delivery settings</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    Add custom headers only when your webhook receiver requires them.
                  </span>
                </span>
                <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', advancedDeliveryOpen && 'rotate-180')} />
              </button>
              {advancedDeliveryOpen && (
                <div className="space-y-2 border-t p-3">
                  <Label>Callback headers</Label>
                  <div className="space-y-2">
                    {callbackHeaders.map(([k, v], i) => (
                      <div key={i} className="flex gap-2">
                        <Input
                          placeholder="Header name"
                          value={k}
                          onChange={e => {
                            const next = [...callbackHeaders]
                            next[i] = [e.target.value, v]
                            setCallbackHeaders(next)
                          }}
                          className="flex-1"
                        />
                        <Input
                          placeholder="Value"
                          value={v}
                          onChange={e => {
                            const next = [...callbackHeaders]
                            next[i] = [k, e.target.value]
                            setCallbackHeaders(next)
                          }}
                          className="flex-1"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="shrink-0"
                          onClick={() => setCallbackHeaders(callbackHeaders.filter((_, j) => j !== i))}
                          aria-label="Remove"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setCallbackHeaders([...callbackHeaders, ['', '']])}
                    >
                      <Plus className="size-3 mr-1" /> Add header
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {/* Trigger-specific properties */}
            {Object.keys(selectedTrigger.props).length > 0 && (
              <div className="space-y-2">
                <Label className="text-sm">Trigger Settings</Label>
                <div className="border rounded-lg p-3 bg-muted/20">
                  <PropertyRenderer
                    properties={selectedTrigger.props}
                    values={triggerProps}
                    onChange={(key, val) => {
                      if (triggerEnforcedKeys.includes(key)) return
                      setTriggerProps(prev => ({ ...prev, [key]: val }))
                    }}
                    mode="required"
                    integrationName={selectedIntegration.name}
                    triggerName={selectedTrigger.name}
                    connectionExternalId={propertyConnectionExternalId}
                    workspaceId={workspaceId}
                    workspaceIntegrationId={selectedWorkspaceIntegration?.id}
                    integrationAlias={selectedWorkspaceIntegration?.alias}
                    endUserId={endUserExternalId.trim() || undefined}
                    disabledKeys={triggerEnforcedKeys}
                  />
                </div>
                {triggerDefaultsApplied && (
                  <p className="rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
                    Default partial values were applied to this trigger.
                  </p>
                )}
              </div>
            )}

            {missingTriggerProperties.length > 0 && (
              <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                Complete required trigger setting{missingTriggerProperties.length === 1 ? '' : 's'}: {missingTriggerProperties.join(', ')}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStep('trigger')}>
                Back
              </Button>
              <Button onClick={handleCreate} disabled={submitting || !callbackUrl || !workspaceId || missingRequiredConnection || missingTriggerProperties.length > 0}>
                {submitting ? (
                  <><Loader2 className="size-3.5 mr-1.5 animate-spin" /> Enabling...</>
                ) : (
                  'Enable Trigger'
                )}
              </Button>
            </DialogFooter>
          </div>
        )}

        {step === 'result' && createdTrigger && (
          <div className="space-y-4">
            <div className="rounded-lg border border-green-500/30 bg-green-500/5 p-4">
              <p className="text-sm font-medium text-green-600 dark:text-green-400 mb-1">
                Trigger enabled successfully
              </p>
              <p className="text-xs text-muted-foreground">
                {selectedTrigger?.type === 'POLLING'
                  ? 'Weavz will poll for new events periodically.'
                  : 'Your trigger is active and listening for events.'}
              </p>
            </div>

            {createdTrigger.webhookUrl && (
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Weavz Webhook URL</Label>
                <div className="flex items-center gap-2">
                  <code className="text-xs bg-muted/50 rounded px-2 py-1.5 flex-1 truncate border">
                    {createdTrigger.webhookUrl}
                  </code>
                  <CopyButton value={createdTrigger.webhookUrl} />
                </div>
                <p className="text-xs text-muted-foreground">
                  Register this URL with your integration provider to receive events.
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Trigger ID</Label>
              <div className="flex items-center gap-2">
                <code className="text-xs bg-muted/50 rounded px-2 py-1.5 flex-1 truncate border">
                  {createdTrigger.id}
                </code>
                <CopyButton value={createdTrigger.id} />
              </div>
            </div>

            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function WorkspaceTriggerIntegrationPicker({
  workspaces,
  workspaceId,
  onWorkspaceChange,
  search,
  onSearchChange,
  options,
  onSelect,
}: {
  workspaces: Workspace[]
  workspaceId: string
  onWorkspaceChange: (workspaceId: string) => void
  search: string
  onSearchChange: (search: string) => void
  options: Array<{ workspaceIntegration: WorkspaceIntegration; integration: Integration }>
  onSelect: (workspaceIntegration: WorkspaceIntegration, integration: Integration) => void
}) {
  return (
    <div className="space-y-3">
      {workspaces.length > 1 && (
        <div className="space-y-2">
          <Label>Workspace</Label>
          <WorkspaceSelector
            workspaces={workspaces}
            value={workspaceId}
            onValueChange={onWorkspaceChange}
            mode="required"
            className="w-full h-9 text-sm"
          />
        </div>
      )}

      <Input
        value={search}
        onChange={e => onSearchChange(e.target.value)}
        placeholder="Search workspace integrations..."
      />

      <div className="max-h-[320px] overflow-y-auto rounded-lg border">
        {!workspaceId ? (
          <div className="p-4 text-center text-sm text-muted-foreground">Select a workspace first.</div>
        ) : options.length === 0 ? (
          <div className="space-y-3 p-4 text-center text-sm text-muted-foreground">
            <p>No configured workspace integrations with triggers.</p>
            <Button asChild variant="outline" size="sm">
              <Link
                to="/workspaces/$workspaceId"
                params={{ workspaceId }}
                search={{ tab: 'integrations', newIntegration: '1' }}
              >
                <Plus className="mr-2 size-3.5" /> Add Integration
              </Link>
            </Button>
          </div>
        ) : (
          options.map(({ workspaceIntegration, integration }) => {
            const triggerCount = Object.keys(integration.triggers).length
            return (
              <button
                key={workspaceIntegration.id}
                type="button"
                className="flex w-full items-center gap-3 border-b p-3 text-left transition-colors last:border-b-0 hover:bg-muted/50"
                onClick={() => onSelect(workspaceIntegration, integration)}
              >
                {integration.logoUrl ? (
                  <img
                    src={integration.logoUrl}
                    alt=""
                    className="size-8 rounded-md border bg-background object-contain p-0.5"
                    onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                  />
                ) : (
                  <div className="flex size-8 items-center justify-center rounded-md bg-muted">
                    <Radio className="size-3.5 text-muted-foreground" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">
                      {workspaceIntegration.displayName || integration.displayName}
                    </span>
                    <Badge variant="secondary" className="text-[10px]">{workspaceIntegration.alias}</Badge>
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {integration.displayName} · {triggerCount} trigger{triggerCount === 1 ? '' : 's'}
                  </p>
                </div>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
