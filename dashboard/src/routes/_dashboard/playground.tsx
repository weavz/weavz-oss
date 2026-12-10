import { awaitingRequestedTestingUser, dashboardActionIdentityBlocked, delegatedActionExample, resolveTestingWorkspace, selectedTestingUser, testingUserExternalId } from '@/lib/playground-context'
import { lookupTestingUserConnection, testingConnectionBlocked, type TestingUserConnection } from '@/lib/testing-user-connection'
import { createTestingResultScope } from '@/lib/testing-result-scope'
import { mcpTestingSucceeded } from '@/lib/mcp-testing-result'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useState, useCallback, useRef, type ReactNode } from 'react'
import {
  Terminal, Play, Zap, Server, Code2, Loader2,
  CheckCircle2, XCircle, ArrowLeft, ArrowRight, Clock,
  ChevronRight, Send,
  RotateCcw, Sparkles, CircleDot,
  Save, Lock, Layers, Star,
  FolderKanban, Cable,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { PageHeader } from '@/components/page-header'
import { EmptyState } from '@/components/empty-state'
import { CopyButton } from '@/components/copy-button'
import {
  ConnectionSelectItemLabel,
  ConnectionSelectValue,
  connectionTextValue,
} from '@/components/connection-identity'
import { CreateWorkspaceDialog } from '@/components/create-workspace-dialog'
import { WorkspaceSelector } from '@/components/workspace-selector'
import { InfoHint } from '@/components/info-hint'
import { ActionPicker } from '@/components/action-picker'
import { TriggerPicker } from '@/components/trigger-picker'
import { PropertyRenderer } from '@/components/property-renderer'
import { EndUserExternalIdSelector } from '@/components/end-user-external-id-selector'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Popover, PopoverContent, PopoverTrigger,
} from '@/components/ui/popover'
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/ui/command'
import {
  api, type Integration, type IntegrationAction, type IntegrationTrigger,
  type Connection, type McpServer, type Workspace, type InputPartial,
  type WorkspaceIntegration, type McpServerTool, type IntegrationProperty,
  type EndUser, ApiError,
} from '@/lib/api'
import { mergePartialValues, getEnforcedKeys, isPartialDirty, selectDefaultPartials } from '@/lib/partial-utils'
import { applyPropertyDefaults, getPropertyDefaultValues } from '@/lib/property-defaults'
import { integrationUsesConnections, workspaceIntegrationRequiresEndUserState } from '@/lib/workspace-integration-settings'
import { toast } from 'sonner'
import { toastApiError } from '@/lib/errors'
import { getWorkspaceIdFromUrl, setWorkspaceIdInUrl, subscribeWorkspaceScopeChange, workspaceSearch } from '@/lib/workspace-url'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'
import { DynamicDashboardPreview, extractDynamicDashboardEnvelope } from '@/components/dynamic-dashboard-preview'

export const Route = createFileRoute('/_dashboard/playground')({
  component: PlaygroundPage,
})

// ── Types ───────────────────────────────────────────────────────────────

interface SharedData {
  integrations: Integration[]
  workspaceIntegrations: WorkspaceIntegration[]
  connections: Connection[]
  connectionsComplete: boolean
  mcpServers: McpServer[]
  workspaces: Workspace[]
  endUsers: EndUser[]
}

const PLAYGROUND_ROUTE_CACHE_KEY = 'playground:index'

function playgroundWorkspaceCacheKey(workspaceId: string) {
  return `playground:workspace:${workspaceId}`
}

interface PlaygroundRouteSnapshot {
  integrations: Integration[]
  connections: Connection[]
  connectionsComplete?: boolean
  mcpServers: McpServer[]
  workspaces: Workspace[]
}

interface PlaygroundWorkspaceSnapshot {
  workspaceIntegrations: WorkspaceIntegration[]
  endUsers: EndUser[]
}

interface ExecutionResult {
  success: boolean
  data: unknown
  error?: string
  duration?: number
  requestId?: string
}

type ResultHandler = (result: ExecutionResult | null, running?: boolean, ticket?: number) => number
type SetupTarget = 'workspace' | 'integration' | 'connection' | 'mcp'
type PlaygroundTab = 'actions' | 'triggers' | 'mcp'
type ReadinessStep = {
  label: string
  description: string
  icon: LucideIcon
  complete: boolean
  target: SetupTarget
  actionLabel: string
}

function getInitialPlaygroundTab(): PlaygroundTab {
  if (typeof window === 'undefined') return 'actions'
  const tab = new URLSearchParams(window.location.search).get('playgroundTab')
  if (tab === 'code') return 'mcp'
  return tab === 'actions' || tab === 'triggers' || tab === 'mcp' ? tab : 'actions'
}

function getInitialMcpServerId() {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('mcpServerId') || ''
}

function getInitialWorkspaceIntegrationId() {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('workspaceIntegrationId') || ''
}

function getInitialEndUserId() {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('endUserId') || ''
}

function getInitialActionName() {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('actionName') || ''
}

function getInitialIntegrationName() {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('integrationName') || ''
}

function getInitialTriggerName() {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('triggerName') || ''
}

function getInitialPartialId() {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('partialId') || ''
}

function getEnabledActionEntries(
  integration: Integration,
  workspaceIntegration: WorkspaceIntegration,
): Array<[string, IntegrationAction]> {
  return Object.entries(integration.actions)
    .filter(([actionName]) => !workspaceIntegration.enabledActions || workspaceIntegration.enabledActions.includes(actionName))
}

function getMcpToolName(tool: McpServerTool) {
  return tool.displayName || `${tool.integrationAlias}__${tool.actionName}`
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

function isFilledPartialValue(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length > 0
  return true
}

function cleanPlaygroundPartialValues(values: Record<string, unknown>) {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (isFilledPartialValue(value)) cleaned[key] = value
  }
  return cleaned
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

function buildMcpRequest(method: string, toolName = '') {
  const templates: Record<string, unknown> = {
    initialize: {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'weavz-playground', version: '1.0.0' },
      },
    },
    'tools/list': { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    'tools/call': {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: toolName || 'tool_name_here', arguments: {} },
    },
  }
  return JSON.stringify(templates[method], null, 2)
}

function SetupReadinessPanel({ data, workspaceId, activeTab }: { data: SharedData; workspaceId: string; activeTab: PlaygroundTab }) {
  const workspaceMcpServers = data.mcpServers.filter(server => server.workspaceId === workspaceId).length
  const workspaceIntegrationCount = data.workspaceIntegrations.length
  const steps: ReadinessStep[] = [
    {
      label: 'Workspace',
      description: 'Required context for every playground run',
      icon: FolderKanban,
      complete: data.workspaces.length > 0,
      target: 'workspace',
      actionLabel: 'Workspace',
    },
    {
      label: 'Integration',
      description: 'Action and trigger surface to test',
      icon: Layers,
      complete: workspaceIntegrationCount > 0,
      target: 'integration',
      actionLabel: 'Add integration',
    },

  ]
  if (activeTab === 'mcp') {
    steps.push({
      label: 'MCP server',
      description: 'Needed to test hosted agent tool endpoints',
      icon: Server,
      complete: workspaceMcpServers > 0,
      target: 'mcp',
      actionLabel: 'MCP server',
    })
  }
  const incomplete = steps.filter(step => !step.complete)
  if (incomplete.length === 0) return null
  const next = incomplete[0]
  const setupLink = (target: SetupTarget, children: ReactNode, key?: string) => {
    if (target === 'integration') {
      return (
        <Link
          key={key}
          to="/workspaces/$workspaceId"
          params={{ workspaceId }}
          search={{ tab: 'integrations', newIntegration: '1' }}
        >
          {children}
        </Link>
      )
    }
    if (target === 'connection') {
      return (
        <Link key={key} to="/connections" search={{ workspaceId, newConnection: '1' }}>
          {children}
        </Link>
      )
    }
    if (target === 'mcp') {
      return (
        <Link key={key} to="/workspaces/$workspaceId" params={{ workspaceId }} search={{ tab: 'mcp' }}>
          {children}
        </Link>
      )
    }
    return (
      <Link key={key} to="/workspaces" search={workspaceSearch(workspaceId)}>
        {children}
      </Link>
    )
  }

  return (
    <div className="mb-4 rounded-lg border bg-muted/20 p-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Terminal className="size-4 text-primary" />
            <h2 className="text-sm font-semibold">Testing readiness</h2>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Complete the workspace setup below. Connection status is checked for the app and user you select.
          </p>
        </div>
        <Button asChild size="sm" className="shrink-0">
          {setupLink(next.target, <>
            {next.actionLabel}
            <ArrowRight className="size-3.5" />
          </>)}
        </Button>
      </div>
      <div className="mt-3 grid gap-2 md:grid-cols-3">
        {steps.map(step => {
          const StepIcon = step.icon
          return setupLink(step.target, (
            <div className="flex h-full items-center gap-2 rounded-md border bg-background px-3 py-2 hover:bg-accent/40">
              {step.complete ? (
                <CheckCircle2 className="size-4 shrink-0 text-success" />
              ) : (
                <StepIcon className="size-4 shrink-0 text-muted-foreground" />
              )}
              <div className="min-w-0">
                <p className="text-xs font-medium">{step.label}</p>
                <p className="truncate text-[11px] text-muted-foreground">{step.description}</p>
              </div>
            </div>
          ), step.label)
        })}
      </div>
    </div>
  )
}

// ── Breadcrumb ──────────────────────────────────────────────────────────

function Breadcrumb({ items }: { items: Array<{ label: string; onClick?: () => void; active?: boolean }> }) {
  return (
    <div className="flex items-center gap-1 text-xs text-muted-foreground min-h-[20px]">
      {items.map((item, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 && <ChevronRight className="size-3 shrink-0" />}
          {item.onClick && !item.active ? (
            <button
              type="button"
              className="hover:text-foreground transition-colors"
              onClick={item.onClick}
            >
              {item.label}
            </button>
          ) : (
            <span className={item.active ? 'text-foreground font-medium' : ''}>{item.label}</span>
          )}
        </span>
      ))}
    </div>
  )
}

// ── Connection Selector ─────────────────────────────────────────────────

function ConnectionSelector({
  connections,
  integrationName,
  workspaceId,
  workspaceIntegrationId,
  value,
  onChange,
}: {
  connections: Connection[]
  integrationName: string
  workspaceId: string
  workspaceIntegrationId?: string
  value: string
  onChange: (v: string) => void
}) {
  const filtered = connections.filter(c =>
    c.integrationName === integrationName &&
    c.status === 'ACTIVE' &&
    (c.workspaceId === workspaceId || c.scope === 'ORGANIZATION')
  )
  const selectedConnection = filtered.find(connection => connection.externalId === value)

  if (filtered.length === 0) {
    return (
      <div className="rounded-md border border-dashed bg-muted/20 p-3">
        <p className="text-xs text-muted-foreground">
          No active connections for this integration.
        </p>
        <Button asChild variant="outline" size="sm" className="mt-2 h-7 text-xs">
          <Link to="/connections" search={workspaceId ? { workspaceId, newConnection: '1', workspaceIntegrationId } : { newConnection: '1' }}>
            <Cable className="size-3" /> New Connection
          </Link>
        </Button>
      </div>
    )
  }

  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-8 min-w-0 text-xs">
        <SelectValue placeholder="Select connection">
          {selectedConnection ? <ConnectionSelectValue connection={selectedConnection} /> : null}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className="w-[var(--radix-select-trigger-width)]">
        {filtered.map(c => (
          <SelectItem key={c.id} value={c.externalId} textValue={connectionTextValue(c)} className="items-start">
            <ConnectionSelectItemLabel connection={c} />
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function endUserLabel(user: EndUser): string {
  return user.displayName || user.email || user.externalId
}

function endUserConnectionKey(workspaceIntegrationId: string, endUserId: string) {
  return `${workspaceIntegrationId}:${endUserId}`
}

function endUserConnectionExternalId(workspaceIntegration: WorkspaceIntegration, endUser: EndUser) {
  return `eu:${endUser.id}:wi:${workspaceIntegration.id}`
}

function useTestingUserConnection(user: EndUser | null, workspaceId: string, integrationName: string, integration: WorkspaceIntegration | null, enabled: boolean, connections: Connection[]) {
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ key: string; value: TestingUserConnection }>({ key: '', value: { state: 'unknown' } })
  const key = enabled && user && integration ? JSON.stringify([workspaceId, user.id, user.externalId, integrationName, integration.id, integration.authMethodKey]) : ''
  useEffect(() => {
    if (!key || !user || !integration) return
    let cancelled = false
    setResult({ key: '', value: { state: 'unknown' } })
    void lookupTestingUserConnection({ user: id => api.endUsers.get(id, { cache: 'no-store' }), connection: id => api.connections.get(id, { cache: 'no-store' }) }, user, workspaceId, integrationName, integration)
      .then(value => { if (!cancelled) setResult({ key, value }) })
      .catch(() => { if (!cancelled) setResult({ key, value: { state: 'unknown' } }) })
    return () => { cancelled = true }
  }, [key, connections, retry])
  return { value: !key ? null : result.key === key ? result.value : null, refresh: () => setRetry(value => value + 1) }
}

function usePlaygroundEndUserConnect(onConnectionsChanged: () => void | Promise<void>) {
  const [connectingKey, setConnectingKey] = useState('')
  const activeConnection = useRef<{ controller: AbortController; popup: Window } | null>(null)

  useEffect(() => () => {
    activeConnection.current?.controller.abort()
    activeConnection.current?.popup.close()
    activeConnection.current = null
  }, [])

  const startConnect = useCallback(async ({
    integration,
    workspaceIntegration,
    workspaceId,
    endUser,
  }: {
    integration: Integration
    workspaceIntegration: WorkspaceIntegration
    workspaceId: string
    endUser: EndUser
  }) => {
    activeConnection.current?.controller.abort()
    activeConnection.current?.popup.close()
    activeConnection.current = null
    // Open during the user's click, before the token request yields control.
    const popup = window.open('', `weavz-testing-connect-${crypto.randomUUID()}`, 'width=500,height=700,scrollbars=yes')
    if (!popup) {
      setConnectingKey('')
      toast.error('Please allow popups for this site to connect the end-user account.')
      return
    }
    const controller = new AbortController()
    activeConnection.current = { controller, popup }
    setConnectingKey(endUserConnectionKey(workspaceIntegration.id, endUser.id))

    try {
      const { token, connectUrl } = await api.connect.createToken({
        integrationName: integration.name,
        workspaceIntegrationId: workspaceIntegration.id,
        connectionName: `${workspaceIntegration.displayName || integration.displayName} (${endUserLabel(endUser)})`,
        externalId: endUserConnectionExternalId(workspaceIntegration, endUser),
        endUserId: endUser.externalId,
        workspaceId,
        scope: 'USER',
      })

      if (controller.signal.aborted) return
      let completed = false
      const apiUrl = import.meta.env.VITE_API_URL || window.location.origin
      const expectedOrigin = new URL(apiUrl, window.location.origin).origin
      if (new URL(connectUrl).origin !== expectedOrigin) throw new Error('Unexpected connection URL')
      popup.location.assign(connectUrl)

      const finish = (success: boolean, error?: string) => {
        if (completed || controller.signal.aborted) return
        completed = true
        controller.abort()
        popup.close()
        if (activeConnection.current?.controller === controller) activeConnection.current = null
        setConnectingKey('')

        if (success) {
          toast.success(`${integration.displayName} connected for ${endUserLabel(endUser)}`)
          void onConnectionsChanged()
        } else if (error) {
          toast.error(error)
        }
      }

      const handler = (event: MessageEvent) => {
        if (completed) return
        if (event.source !== popup || event.origin !== expectedOrigin) return
        if (event.data?.type !== 'weavz-connect-result') return

        // A popup success is only a hint; the session endpoint confirms it.
        if (event.data.status === 'error') {
          finish(false, `Connection failed: ${event.data.error || 'Unknown error'}`)
        }
      }

      window.addEventListener('message', handler, { signal: controller.signal })

      let attempts = 0
      const poll = async () => {
        if (controller.signal.aborted || completed) return
        attempts += 1
        try {
          const session = await api.connect.pollSession(token)
          if (controller.signal.aborted || completed) return
          if (session.status === 'COMPLETED' && session.connectionId) {
            finish(true)
            return
          }
          if (session.status === 'FAILED') {
            finish(false, `Connection failed: ${session.error || 'Unknown error'}`)
            return
          }
        } catch {
          // A transient polling failure does not establish success or failure.
        }
        if (attempts < 120) window.setTimeout(poll, 1500)
        else finish(false, 'We could not confirm the connection in time. Refresh the account status before trying again.')
      }
      window.setTimeout(poll, 1500)

      let closedChecks = 0
      const closePoll = window.setInterval(() => {
        if (controller.signal.aborted) {
          window.clearInterval(closePoll)
          return
        }
        if (popup.closed) {
          closedChecks += 1
          if (closedChecks > 8) {
            window.clearInterval(closePoll)
            finish(false, 'Connection was not completed.')
          }
        }
      }, 500)
    } catch (err) {
      if (controller.signal.aborted) return
      controller.abort()
      popup.close()
      if (activeConnection.current?.controller === controller) activeConnection.current = null
      toastApiError(err, 'Failed to start connection flow')
      setConnectingKey('')
    }
  }, [onConnectionsChanged])

  return { connectingKey, startConnect }
}

function EndUserConnectionStatus({
  integration,
  workspaceIntegration,
  endUser,
  userConnection,
  workspaceConnection,
  connecting,
  onConnect,
  onRefresh,
  connectionState,
}: {
  integration: Integration
  workspaceIntegration: WorkspaceIntegration
  endUser: EndUser | null
  userConnection: Connection | null
  workspaceConnection: Connection | null
  connecting: boolean
  onConnect: () => void
  onRefresh: () => void | Promise<void>
  connectionState: TestingUserConnection | null
}) {
  const statusRef = useRef<HTMLDivElement>(null)
  const focusAfterRetry = useRef(false)
  useEffect(() => { focusAfterRetry.current = false }, [endUser?.id])
  useEffect(() => {
    if (connectionState && focusAfterRetry.current) {
      focusAfterRetry.current = false
      statusRef.current?.focus()
    }
  }, [connectionState])
  if (!endUser) return null

  if (!connectionState) return <p role="status" className="text-xs text-muted-foreground">Checking this user's connection…</p>
  if (connectionState.state === 'ambiguous') return <div ref={statusRef} tabIndex={-1} role="alert" className="rounded-md border p-3 text-xs">Multiple accounts match this user and app. Review the app's workspace settings before testing. <Button variant="link" asChild className="h-auto p-0"><Link to="/workspaces/$workspaceId" params={{ workspaceId: endUser.workspaceId }}>Open settings</Link></Button></div>

  const hasFallback = workspaceIntegration.connectionStrategy === 'per_user_with_fallback' && Boolean(workspaceConnection)
  const fallbackUnverified = workspaceIntegration.connectionStrategy === 'per_user_with_fallback' && Boolean(workspaceIntegration.connectionId) && !workspaceConnection
  if (userConnection) {
    return (
      <div ref={statusRef} tabIndex={-1} className="rounded-md border border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
        <div className="flex items-start gap-2">
          <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
          <div className="min-w-0">
            <p className="text-xs font-medium">{endUserLabel(endUser)} is connected to {integration.displayName}</p>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {userConnection.displayName} ({userConnection.externalId})
            </p>
          </div>
        </div>
      </div>
    )
  }

  if (connectionState.state === 'unknown') {
    return <div ref={statusRef} tabIndex={-1} className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs" role="status">
      <p>Connection status could not be confirmed. Testing checks the account when it runs.</p>
      <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => { focusAfterRetry.current = true; void onRefresh() }}>Retry connection check</Button>
    </div>
  }

  return (
    <div ref={statusRef} tabIndex={-1} className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 gap-2">
          <XCircle className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="min-w-0">
            <p className="text-xs font-medium">{endUserLabel(endUser)} is not connected to {integration.displayName}</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
              {hasFallback
                ? `Runs can use ${workspaceConnection?.displayName || 'the workspace fallback'} until this user connects.`
                : fallbackUnverified ? 'A configured workspace fallback could not be verified here. Testing checks it when it runs.'
                : 'Connect this user before their account can be used.'}
            </p>
          </div>
        </div>
        <Button type="button" size="sm" variant={hasFallback ? 'outline' : 'default'} className="h-7 shrink-0 text-xs" onClick={onConnect} disabled={connecting}>
          {connecting ? (
            <><Loader2 className="size-3 animate-spin" /> Connecting...</>
          ) : (
            <><Cable className="size-3" /> Connect {integration.displayName}</>
          )}
        </Button>
      </div>
    </div>
  )
}

// ── Partial Picker Popover ──────────────────────────────────────────────

function PartialPickerPopover({
  workspaceId,
  integrationName,
  integrationAlias,
  actionName,
  triggerName,
  onSelect,
}: {
  workspaceId: string
  integrationName: string
  integrationAlias?: string
  actionName?: string
  triggerName?: string
  onSelect: (partial: InputPartial) => void
}) {
  const [open, setOpen] = useState(false)
  const [partials, setPartials] = useState<InputPartial[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    if (!open || !workspaceId) return
    let cancelled = false
    setPartials([])
    setLoading(true)
    api.partials.list({ workspaceId, integrationName, integrationAlias }, { cache: 'no-store' })
      .then(data => { if (!cancelled) { setPartials(data.partials); setLoadError(false) } })
      .catch(() => { if (!cancelled) { setPartials([]); setLoadError(true) } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [open, workspaceId, integrationName, integrationAlias, retryCount])

  const scopedPartials = partials.filter(p => (p.integrationAlias ?? null) === (integrationAlias ?? null))
  const operationPartials = scopedPartials.filter(p =>
    actionName ? p.actionName === actionName : triggerName ? p.triggerName === triggerName : false,
  )
  const integrationPartials = scopedPartials.filter(p => !p.actionName && !p.triggerName)
  const operationLabel = actionName || triggerName

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-7 text-xs gap-1.5">
          <Layers className="size-3" /> Load Partial
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[280px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search partials..." className="h-8 text-xs" />
          <CommandList>
            <CommandEmpty className="py-3 text-xs text-center text-muted-foreground">
              {loading && !loadError ? 'Loading...' : !loadError ? 'No partials found' : null}
            </CommandEmpty>
            {operationPartials.length > 0 && (
              <CommandGroup heading={`For ${operationLabel}`}>
                {operationPartials.map(p => (
                  <CommandItem
                    key={p.id}
                    onSelect={() => { onSelect(p); setOpen(false) }}
                    className="text-xs"
                  >
                    <div className="flex items-center gap-2 flex-1">
                      <span className="truncate">{p.name}</span>
                      {p.isDefault && <Star className="size-3 text-amber-500 fill-amber-500 shrink-0" />}
                      {(p.enforcedKeys?.length ?? 0) > 0 && (
                        <Badge variant="outline" className="text-[9px] h-4 px-1 shrink-0">
                          <Lock className="size-2.5 mr-0.5" />{p.enforcedKeys.length}
                        </Badge>
                      )}
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {integrationPartials.length > 0 && (
              <CommandGroup heading={`All ${integrationAlias || integrationName} operations`}>
                {integrationPartials.map(p => (
                  <CommandItem
                    key={p.id}
                    onSelect={() => { onSelect(p); setOpen(false) }}
                    className="text-xs"
                  >
                    <div className="flex items-center gap-2 flex-1">
                      <span className="truncate">{p.name}</span>
                      {p.isDefault && <Star className="size-3 text-amber-500 fill-amber-500 shrink-0" />}
                      {(p.enforcedKeys?.length ?? 0) > 0 && (
                        <Badge variant="outline" className="text-[9px] h-4 px-1 shrink-0">
                          <Lock className="size-2.5 mr-0.5" />{p.enforcedKeys.length}
                        </Badge>
                      )}
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
        {loadError && (
          <div role="alert" className="space-y-2 px-3 pb-3 text-xs text-muted-foreground">
            <p>Saved inputs could not be loaded. Try again.</p>
            <Button variant="outline" size="sm" disabled={loading} onClick={() => setRetryCount(count => count + 1)}>
              {loading ? 'Retrying…' : 'Retry'}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

// ── Save Partial Dialog ────────────────────────────────────────────────

function SavePartialDialog({
  open,
  onOpenChange,
  workspaceId,
  integrationName,
  workspaceIntegrationId,
  integrationAlias,
  actionName,
  triggerName,
  values,
  enforcedKeys,
  existingPartial,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  integrationName: string
  workspaceIntegrationId?: string
  integrationAlias?: string
  actionName?: string
  triggerName?: string
  values: Record<string, unknown>
  enforcedKeys: string[]
  existingPartial?: InputPartial | null
  onSaved: (partial: InputPartial) => void
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [isDefault, setIsDefault] = useState(false)
  const [lockedKeys, setLockedKeys] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [mode, setMode] = useState<'create' | 'update'>('create')
  const saveGeneration = useRef(0)
  useEffect(() => () => { saveGeneration.current += 1 }, [])
  const cleanValues = cleanPlaygroundPartialValues(values)
  const cleanValuesJson = JSON.stringify(cleanValues)
  const valueKeys = Object.keys(cleanValues)

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      saveGeneration.current += 1
      if (saving) toast.info('Saving continues after you close this window. Check saved inputs before trying again.')
      setSaving(false)
    }
    onOpenChange(nextOpen)
  }

  useEffect(() => {
    if (open) {
      if (existingPartial) {
        setName(existingPartial.name)
        setDescription(existingPartial.description ?? '')
        setIsDefault(existingPartial.isDefault)
        setLockedKeys(existingPartial.enforcedKeys ?? [])
        setMode('update')
      } else {
        const operationName = actionName || triggerName || integrationAlias || integrationName
        setName(`${operationName} test partial`)
        setDescription('')
        setIsDefault(false)
        setLockedKeys(enforcedKeys.filter(key => Object.prototype.hasOwnProperty.call(cleanValues, key)))
        setMode('create')
      }
    }
  }, [actionName, cleanValuesJson, enforcedKeys, existingPartial, integrationAlias, integrationName, open, triggerName])

  const handleSave = async () => {
    if (!name.trim()) return
    const generation = ++saveGeneration.current
    setSaving(true)
    try {
      if (mode === 'update' && existingPartial) {
        const updated = await api.partials.update(existingPartial.id, {
          values: cleanValues,
          enforcedKeys: lockedKeys.filter(key => Object.prototype.hasOwnProperty.call(cleanValues, key)),
          name: name.trim(),
          description: description.trim() || undefined,
          isDefault,
        })
        if (generation !== saveGeneration.current) { toast.success('Saved input updated for its original selection'); return }
        toast.success('Partial updated')
        onSaved(updated.partial)
      } else {
        const created = await api.partials.create({
          workspaceId,
          integrationName,
          workspaceIntegrationId,
          integrationAlias,
          actionName,
          triggerName,
          name: name.trim(),
          description: description.trim() || undefined,
          values: cleanValues,
          enforcedKeys: lockedKeys.filter(key => Object.prototype.hasOwnProperty.call(cleanValues, key)),
          isDefault,
        })
        if (generation !== saveGeneration.current) { toast.success('Saved input created for its original selection'); return }
        toast.success('Partial saved')
        onSaved(created.partial)
      }
      onOpenChange(false)
    } catch (err) {
      if (generation === saveGeneration.current) toast.error(err instanceof ApiError ? err.message : 'Failed to save partial')
      else toast.error('The saved input could not be confirmed. Check its original workspace before retrying.')
    } finally {
      if (generation === saveGeneration.current) setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{mode === 'update' ? 'Update Partial' : 'Save as Partial'}</DialogTitle>
          <DialogDescription>
            Save current parameter values as a reusable preset.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Name</Label>
            <Input
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="e.g. support-channel-defaults"
              className="h-8 text-sm"
              maxLength={100}
            />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Description</Label>
            <Textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Optional description"
              rows={2}
              className="text-sm"
              maxLength={500}
            />
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="partial-default"
              checked={isDefault}
              onCheckedChange={(v) => setIsDefault(!!v)}
            />
            <Label htmlFor="partial-default" className="text-sm cursor-pointer">
              Set as default for this scope
            </Label>
          </div>

          {valueKeys.length > 0 && (
            <div className="space-y-2 rounded-md border bg-muted/20 p-2.5">
              <div>
                <p className="text-xs font-medium">Locked values</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Locked fields cannot be changed when this partial is applied.
                </p>
              </div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {valueKeys.map(key => (
                  <label key={key} className="flex min-w-0 items-center gap-2 rounded-md border bg-background px-2 py-1.5 text-xs">
                    <Checkbox
                      checked={lockedKeys.includes(key)}
                      onCheckedChange={(checked) => {
                        setLockedKeys(prev => checked
                          ? Array.from(new Set([...prev, key]))
                          : prev.filter(item => item !== key))
                      }}
                    />
                    <span className="truncate font-mono">{key}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {valueKeys.length === 0 && (
            <div className="rounded-md border border-dashed bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
              Enter at least one parameter value before saving a partial.
            </div>
          )}

          <div className="text-xs text-muted-foreground space-y-1 bg-muted/30 rounded-md p-2.5">
            <p>
              <strong>Scope:</strong> {integrationAlias || integrationName}
              {actionName ? ` -> ${actionName}` : triggerName ? ` -> ${triggerName}` : ' (all operations)'}
            </p>
            <p><strong>Values:</strong> {valueKeys.length} parameters</p>
            <p><strong>Locked:</strong> {lockedKeys.filter(key => Object.prototype.hasOwnProperty.call(cleanValues, key)).length} fields</p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => handleDialogOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || !name.trim() || valueKeys.length === 0}>
            {saving ? <Loader2 className="size-3.5 mr-1.5 animate-spin" /> : <Save className="size-3.5 mr-1.5" />}
            {mode === 'update' ? 'Update' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ── Partial Bar ─────────────────────────────────────────────────────────

function PartialBar({
  workspaceId,
  integrationName,
  integrationAlias,
  actionName,
  triggerName,
  values,
  enforcedKeys,
  loadedPartial,
  isDirty,
  onLoadPartial,
  onEnforcedKeysChange,
  onSaveNew,
  onUpdate,
}: {
  workspaceId: string
  integrationName: string
  integrationAlias?: string
  actionName?: string
  triggerName?: string
  values: Record<string, unknown>
  enforcedKeys: string[]
  loadedPartial: InputPartial | null
  isDirty: boolean
  onLoadPartial: (partial: InputPartial) => void
  onEnforcedKeysChange: (keys: string[]) => void
  onSaveNew: () => void
  onUpdate: () => void
}) {
  return (
    <div className="flex items-center gap-2 flex-wrap py-2 px-3 rounded-lg bg-muted/30 border border-border/50">
      <PartialPickerPopover
        key={JSON.stringify([workspaceId, integrationName, integrationAlias, actionName, triggerName])}
        workspaceId={workspaceId}
        integrationName={integrationName}
        integrationAlias={integrationAlias}
        actionName={actionName}
        triggerName={triggerName}
        onSelect={onLoadPartial}
      />

      {loadedPartial && (
        <>
          <Badge variant="secondary" className="text-xs gap-1">
            <Layers className="size-3" />
            {loadedPartial.name}
          </Badge>
          {isDirty ? (
            <Badge variant="outline" className="text-[10px] text-amber-600 border-amber-300">Modified</Badge>
          ) : (
            <Badge variant="outline" className="text-[10px] text-green-600 border-green-300">Saved</Badge>
          )}
        </>
      )}

      <div className="flex items-center gap-1.5 ml-auto">
        {loadedPartial && isDirty && (
          <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onUpdate}>
            <Save className="size-3 mr-1" /> Save
          </Button>
        )}
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onSaveNew}>
          <Save className="size-3 mr-1" /> Save as Partial
        </Button>
      </div>
    </div>
  )
}

function IntegrationLogo({ integration }: { integration?: Integration }) {
  if (integration?.logoUrl) {
    return (
      <img
        src={integration.logoUrl}
        alt=""
        className="size-8 shrink-0 rounded-lg border border-border/50 bg-background object-contain p-0.5"
        onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
      />
    )
  }
  return (
    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
      <Cable className="size-3.5 text-muted-foreground" />
    </div>
  )
}

function WorkspaceIntegrationPicker({
  workspaceIntegrations,
  integrationMap,
  search,
  onSearchChange,
  onSelect,
  filterFn,
}: {
  workspaceIntegrations: WorkspaceIntegration[]
  integrationMap: Map<string, Integration>
  search: string
  onSearchChange: (s: string) => void
  onSelect: (workspaceIntegration: WorkspaceIntegration) => void
  filterFn?: (workspaceIntegration: WorkspaceIntegration, integration?: Integration) => boolean
}) {
  const filtered = workspaceIntegrations
    .filter(item => filterFn ? filterFn(item, integrationMap.get(item.integrationName)) : true)
    .filter(item => {
      const integration = integrationMap.get(item.integrationName)
      const label = `${item.displayName || ''} ${item.alias} ${integration?.displayName || ''} ${item.integrationName}`
      return !search || label.toLowerCase().includes(search.toLowerCase())
    })

  return (
    <div className="min-w-0 space-y-3">
      <div className="relative">
        <Terminal className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder="Search workspace integrations..."
          value={search}
          onChange={e => onSearchChange(e.target.value)}
          className="pl-9"
          autoFocus
          aria-label="Search workspace integrations"
        />
      </div>

      <div className="max-h-72 overflow-y-auto -mx-1 px-1">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center py-8 text-center">
            <Cable className="mb-2 size-8 text-muted-foreground/40" />
            <p className="text-sm text-muted-foreground">No configured integrations found</p>
          </div>
        ) : (
          <div className="space-y-0.5">
            {filtered.map(item => {
              const integration = integrationMap.get(item.integrationName)
              const actionCount = item.enabledActions?.length ?? (integration ? Object.keys(integration.actions).length : 0)
              return (
                <button
                  key={item.id}
                  type="button"
                  className="group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-accent/70 active:bg-accent"
                  onClick={() => onSelect(item)}
                >
                  <IntegrationLogo integration={integration} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">
                        {item.displayName || integration?.displayName || item.integrationName}
                      </span>
                      <Badge variant="outline" className="shrink-0 px-1.5 py-0 font-mono text-[10px] font-normal">
                        {item.alias}
                      </Badge>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {integration?.displayName || item.integrationName} · {actionCount} action{actionCount === 1 ? '' : 's'}
                    </p>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Actions Tab ─────────────────────────────────────────────────────────

type ActionStep = 'integration' | 'action' | 'configure'

function ActionsTab({
  data, workspaceId, initialWorkspaceIntegrationId, initialEndUserId, initialActionName, initialPartialId, onResult, onConnectionsChanged,
}: {
  data: SharedData
  workspaceId: string
  initialWorkspaceIntegrationId?: string
  initialEndUserId?: string
  initialActionName?: string
  initialPartialId?: string
  onResult: ResultHandler
  onConnectionsChanged: () => void | Promise<void>
}) {
  const [step, setStep] = useState<ActionStep>('integration')
  const [pieceSearch, setPieceSearch] = useState('')
  const [selectedWorkspaceIntegration, setSelectedWorkspaceIntegration] = useState<WorkspaceIntegration | null>(null)
  const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null)
  const [selectedAction, setSelectedAction] = useState<IntegrationAction | null>(null)
  const [connectionExternalId, setConnectionExternalId] = useState('')
  const [endUserExternalId, setEndUserExternalId] = useState('')
  const [searchedEndUser, setSearchedEndUser] = useState<EndUser | null>(null)
  const [actionProps, setActionProps] = useState<Record<string, unknown>>({})
  const [executing, setExecuting] = useState(false)
  const partialScope = useRef(createTestingResultScope()).current
  const [partialStatus, setPartialStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')

  // Partial state
  const [loadedPartial, setLoadedPartial] = useState<InputPartial | null>(null)
  const [enforcedKeys, setEnforcedKeys] = useState<string[]>([])
  const [originalValues, setOriginalValues] = useState<Record<string, unknown>>({})
  const [saveDialogOpen, setSaveDialogOpen] = useState(false)
  const [saveMode, setSaveMode] = useState<'create' | 'update'>('create')
  const [defaultsApplied, setDefaultsApplied] = useState(false)
  const preselectionAppliedRef = useRef('')
  const endUserPreselectionAppliedRef = useRef(false)
  const { connectingKey, startConnect } = usePlaygroundEndUserConnect(onConnectionsChanged)

  const isDirty = loadedPartial ? isPartialDirty(actionProps, originalValues) : false

  const resetWizard = () => {
    partialScope.invalidate()
    setStep('integration')
    setSelectedWorkspaceIntegration(null)
    setSelectedIntegration(null)
    setSelectedAction(null)
    setConnectionExternalId('')
    setActionProps({})
    setPieceSearch('')
    setLoadedPartial(null)
    setEnforcedKeys([])
    setOriginalValues({})
    setDefaultsApplied(false)
    onResult(null)
  }

  const selectIntegration = (workspaceIntegration: WorkspaceIntegration) => {
    const integration = data.integrations.find(item => item.name === workspaceIntegration.integrationName)
    if (!integration) {
      toast.error('Integration metadata is not available yet')
      return
    }
    partialScope.invalidate()
    const connection = workspaceIntegration.connectionId
      ? data.connections.find(item => item.id === workspaceIntegration.connectionId && item.status === 'ACTIVE')
      : null
    setSelectedWorkspaceIntegration(workspaceIntegration)
    setSelectedIntegration(integration)
    setSelectedAction(null)
    setConnectionExternalId(connection?.externalId || '')
    setActionProps({})
    setLoadedPartial(null)
    setEnforcedKeys([])
    setDefaultsApplied(false)
    onResult(null)
    setStep('action')
  }

  const initializeActionProps = async (
    integration: Integration,
    action: IntegrationAction,
    workspaceIntegration: WorkspaceIntegration | null = selectedWorkspaceIntegration,
    existingTicket?: number,
  ) => {
    const ticket = existingTicket ?? partialScope.begin()
    if (!partialScope.isCurrent(ticket)) return
    setPartialStatus('loading')
    const inputDefaults = getPropertyDefaultValues(action.props)
    setActionProps(inputDefaults)
    setOriginalValues(inputDefaults)

    try {
      const { partials } = await api.partials.list({
        workspaceId,
        integrationName: integration.name,
        integrationAlias: workspaceIntegration?.alias,
      }, { cache: 'no-store' })
      if (!partialScope.isCurrent(ticket)) return
      const defaults = selectDefaultPartials(partials, 'action', action.name, workspaceIntegration?.alias ?? null)
      if (defaults.length === 0) {
        setDefaultsApplied(false)
        setPartialStatus('ready')
        return
      }
      const merged = mergePartialValues(inputDefaults, defaults, {})
      setActionProps(merged)
      setOriginalValues(merged)
      setEnforcedKeys(Array.from(getEnforcedKeys(defaults)))
      setDefaultsApplied(true)
      setPartialStatus('ready')
    } catch {
      if (partialScope.isCurrent(ticket)) { setDefaultsApplied(false); setPartialStatus('error') }
    }
  }

  const selectAction = (action: IntegrationAction) => {
    partialScope.invalidate()
    setSelectedAction(action)
    setActionProps(getPropertyDefaultValues(action.props))
    setLoadedPartial(null)
    setEnforcedKeys([])
    setOriginalValues({})
    setDefaultsApplied(false)
    onResult(null)
    setStep('configure')
    if (selectedIntegration) {
      if (!loadInitialActionPartialFor(selectedIntegration, action, selectedWorkspaceIntegration)) {
        void initializeActionProps(selectedIntegration, action, selectedWorkspaceIntegration)
      }
    }
  }

  const applyActionPartial = (partial: InputPartial, action: IntegrationAction | null = selectedAction) => {
    const vals = (partial.values ?? {}) as Record<string, unknown>
    const mergedValues = applyPropertyDefaults(action?.props, vals)
    setActionProps(mergedValues)
    setOriginalValues(mergedValues)
    setEnforcedKeys(partial.enforcedKeys ?? [])
    setLoadedPartial(partial)
  }

  const loadInitialActionPartialFor = (
    integration: Integration,
    action: IntegrationAction,
    workspaceIntegration: WorkspaceIntegration | null,
  ) => {
    if (!initialPartialId || !workspaceIntegration) return false
    const ticket = partialScope.begin()
    setPartialStatus('loading')
    api.partials.get(initialPartialId, { cache: 'no-store' })
      .then(({ partial }) => {
        if (!partialScope.isCurrent(ticket)) return
        if (
          partial.workspaceId === workspaceId &&
          partial.integrationName === integration.name &&
          partial.integrationAlias === workspaceIntegration.alias &&
          !partial.triggerName &&
          (!partial.actionName || partial.actionName === action.name)
        ) {
          applyActionPartial(partial, action)
          setDefaultsApplied(false)
          setPartialStatus('ready')
        } else {
          void initializeActionProps(integration, action, workspaceIntegration, ticket)
        }
      })
      .catch(() => {
        if (partialScope.isCurrent(ticket)) setPartialStatus('error')
      })
    return true
  }

  useEffect(() => {
    if (!initialWorkspaceIntegrationId) return
    const key = `${workspaceId}:${initialWorkspaceIntegrationId}:${initialActionName || ''}:${initialPartialId || ''}`
    if (preselectionAppliedRef.current === key) return

    const workspaceIntegration = data.workspaceIntegrations.find(item => item.id === initialWorkspaceIntegrationId && item.workspaceId === workspaceId)
    if (!workspaceIntegration) return

    const integration = data.integrations.find(item => item.name === workspaceIntegration.integrationName)
    if (!integration) return

    const enabledActionEntries = getEnabledActionEntries(integration, workspaceIntegration)
    const selectedActionCandidate = initialActionName
      ? integration.actions[initialActionName]
      : enabledActionEntries.length === 1
        ? enabledActionEntries[0][1]
        : undefined
    const actionAllowed = !workspaceIntegration.enabledActions || !initialActionName || workspaceIntegration.enabledActions.includes(initialActionName)
    const connection = workspaceIntegration.connectionId
      ? data.connections.find(item => item.id === workspaceIntegration.connectionId && item.status === 'ACTIVE')
      : null

    setSelectedWorkspaceIntegration(workspaceIntegration)
    setSelectedIntegration(integration)
    setConnectionExternalId(connection?.externalId || '')
    setEndUserExternalId('')
    setActionProps(selectedActionCandidate && actionAllowed ? getPropertyDefaultValues(selectedActionCandidate.props) : {})
    setLoadedPartial(null)
    setEnforcedKeys([])
    setOriginalValues({})
    setDefaultsApplied(false)
    onResult(null)

    if (selectedActionCandidate && actionAllowed) {
      setSelectedAction(selectedActionCandidate)
      setStep('configure')
      if (!loadInitialActionPartialFor(integration, selectedActionCandidate, workspaceIntegration)) {
        void initializeActionProps(integration, selectedActionCandidate, workspaceIntegration)
      }
    } else {
      setSelectedAction(null)
      setStep('action')
    }

    preselectionAppliedRef.current = key
  }, [data.connections, data.integrations, data.workspaceIntegrations, initialActionName, initialPartialId, initialWorkspaceIntegrationId, onResult, workspaceId])

  useEffect(() => {
    if (!initialEndUserId || endUserPreselectionAppliedRef.current || selectedWorkspaceIntegration?.id !== initialWorkspaceIntegrationId) return
    const externalId = testingUserExternalId(initialEndUserId, workspaceId, data.endUsers)
    if (!externalId) return
    setEndUserExternalId(externalId)
    endUserPreselectionAppliedRef.current = true
  }, [data.endUsers, initialEndUserId, initialWorkspaceIntegrationId, selectedWorkspaceIntegration, workspaceId])

  const handleLoadPartial = (partial: InputPartial) => {
    partialScope.invalidate()
    onResult(null)
    applyActionPartial(partial)
  }

  const handlePartialSaved = (partial: InputPartial) => {
    partialScope.invalidate()
    onResult(null)
    const mergedValues = applyPropertyDefaults(selectedAction?.props, (partial.values ?? {}) as Record<string, unknown>)
    setLoadedPartial(partial)
    setOriginalValues(mergedValues)
    setEnforcedKeys(partial.enforcedKeys ?? [])
  }

  const handleExecute = async () => {
    if (!selectedIntegration || !selectedAction || awaitingHandoffCustomer || dashboardActionIdentityBlocked(selectedEndUser)) return
    setExecuting(true)
    const ticket = onResult(null, true)
    const start = Date.now()
    const requestId = crypto.randomUUID()
    const effectiveConnectionExternalId = selectedWorkspaceIntegration ? undefined : connectionExternalId || undefined

    try {
      const res = await api.actions.execute({
        integrationName: selectedIntegration.name,
        integrationAlias: selectedWorkspaceIntegration?.alias,
        actionName: selectedAction.name,
        input: actionProps,
        connectionExternalId: effectiveConnectionExternalId,
        workspaceIntegrationId: selectedWorkspaceIntegration?.id,
        endUserId: endUserExternalId.trim() || undefined,
        workspaceId,
        partialIds: loadedPartial ? [loadedPartial.id] : undefined,
      }, {
        headers: { 'x-source': 'playground', 'x-request-id': requestId },
      })
      onResult({ success: true, data: res, duration: Date.now() - start, requestId }, false, ticket)
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Action execution failed'
      onResult({ success: false, data: null, error: message, duration: Date.now() - start, requestId }, false, ticket)
    } finally {
      setExecuting(false)
    }
  }

  const integrationMap = new Map(data.integrations.map(integration => [integration.name, integration]))
  const workspaceIntegrationsWithActions = data.workspaceIntegrations.filter(item => {
    const integration = integrationMap.get(item.integrationName)
    if (!integration || Object.keys(integration.actions).length === 0) return false
    if (!item.enabledActions) return true
    return item.enabledActions.some(actionName => Boolean(integration.actions[actionName]))
  })
  const workspaceConnection = selectedWorkspaceIntegration?.connectionId
    ? data.connections.find(item => item.id === selectedWorkspaceIntegration.connectionId && item.status === 'ACTIVE') || null
    : null
  const actionRequiresConnection = Boolean(selectedAction?.requireAuth && integrationUsesConnections(selectedIntegration))
  const strategyHasResolvedConnection = Boolean(
    actionRequiresConnection &&
    selectedWorkspaceIntegration &&
    selectedWorkspaceIntegration.connectionStrategy !== 'per_user' &&
    workspaceConnection,
  )
  const strategyUsesEndUser =
    actionRequiresConnection && (
      selectedWorkspaceIntegration?.connectionStrategy === 'per_user' ||
      selectedWorkspaceIntegration?.connectionStrategy === 'per_user_with_fallback'
    )
  const actionRequiresStateEndUser = workspaceIntegrationRequiresEndUserState(selectedWorkspaceIntegration)
  const selectedEndUser = selectedTestingUser(endUserExternalId, workspaceId, data.endUsers, searchedEndUser)
  const awaitingHandoffCustomer = awaitingRequestedTestingUser(initialEndUserId, endUserPreselectionAppliedRef.current, endUserExternalId)
  const customerExecutionBlocked = dashboardActionIdentityBlocked(selectedEndUser)
  const delegatedExample = customerExecutionBlocked && selectedIntegration && selectedAction && selectedEndUser
    ? delegatedActionExample({ apiOrigin: new URL(import.meta.env.VITE_API_URL || window.location.origin).origin, dashboardOrigin: window.location.origin, workspaceId, workspaceIntegrationId: selectedWorkspaceIntegration?.id, integrationName: selectedIntegration.name, actionName: selectedAction.name, endUserId: selectedEndUser.externalId })
    : ''
  const selectedConnectionCheck = useTestingUserConnection(selectedEndUser, workspaceId, selectedIntegration?.name || '', selectedWorkspaceIntegration, strategyUsesEndUser, data.connections)
  const selectedEndUserConnection = selectedConnectionCheck.value?.state === 'connected' ? selectedConnectionCheck.value.connection : null
  const selectedEndUserConnectKey = selectedWorkspaceIntegration && selectedEndUser
    ? endUserConnectionKey(selectedWorkspaceIntegration.id, selectedEndUser.id)
    : ''
  const missingStateEndUser = actionRequiresStateEndUser && !endUserExternalId.trim()
  const missingRequiredConnection = testingConnectionBlocked({ requires: actionRequiresConnection, strategy: selectedWorkspaceIntegration?.connectionStrategy, hasUser: Boolean(selectedEndUser), userState: selectedConnectionCheck.value?.state ?? 'checking', hasWorkspaceConnection: Boolean(workspaceConnection), hasConfiguredWorkspaceConnection: Boolean(selectedWorkspaceIntegration?.connectionId), connectionsComplete: data.connectionsComplete, hasExplicitConnection: Boolean(connectionExternalId) })
  const propertyConnectionExternalId = actionRequiresConnection && !selectedWorkspaceIntegration ? connectionExternalId || undefined : undefined
  const missingActionProperties = selectedAction
    ? getMissingRequiredProperties(selectedAction.props, actionProps)
    : []
  const actionEndUserPurpose = strategyUsesEndUser && actionRequiresStateEndUser
    ? 'Used for both per-user credential resolution and workspace integration state.'
    : strategyUsesEndUser
      ? 'Use this to test per-user auth resolution. Leave empty only when a fallback workspace connection is configured.'
      : actionRequiresStateEndUser
        ? 'This workspace integration stores state under the current end user.'
        : 'Choose the customer you want to review.'
  const actionEndUserDescription = `${actionEndUserPurpose} Dashboard action tests can use only your own end-user identity. To test another user, run the action from a trusted backend using an API key.`

  const handleConnectSelectedEndUser = () => {
    if (!selectedIntegration || !selectedWorkspaceIntegration || !selectedEndUser) return
    void startConnect({
      integration: selectedIntegration,
      workspaceIntegration: selectedWorkspaceIntegration,
      workspaceId,
      endUser: selectedEndUser,
    })
  }

  const breadcrumbItems = [
    { label: 'Integration', onClick: resetWizard, active: step === 'integration' },
    ...(selectedIntegration ? [{
      label: selectedWorkspaceIntegration?.alias || selectedIntegration.displayName,
      onClick: () => { partialScope.invalidate(); setStep('action'); setSelectedAction(null); onResult(null) },
      active: step === 'action',
    }] : []),
    ...(selectedAction ? [{ label: selectedAction.displayName, active: true }] : []),
  ]

  return (
    <div className="space-y-3">
      <Breadcrumb items={breadcrumbItems} />

      {step === 'integration' && (
        workspaceIntegrationsWithActions.length === 0 ? (
          <EmptyState
            icon={Play}
            title="No workspace actions"
            description="Add an integration to this workspace before testing actions."
          >
            <Button asChild>
              <Link
                to="/workspaces/$workspaceId"
                params={{ workspaceId }}
                search={{ tab: 'integrations', newIntegration: '1' }}
              >
                Add Integration
              </Link>
            </Button>
          </EmptyState>
        ) : (
          <WorkspaceIntegrationPicker
            workspaceIntegrations={data.workspaceIntegrations}
            integrationMap={integrationMap}
            search={pieceSearch}
            onSearchChange={setPieceSearch}
            onSelect={selectIntegration}
            filterFn={(item, integration) => {
              if (!integration || Object.keys(integration.actions).length === 0) return false
              if (!item.enabledActions) return true
              return item.enabledActions.some(actionName => Boolean(integration.actions[actionName]))
            }}
          />
        )
      )}

      {step === 'action' && selectedIntegration && (
        <div>
          <Button variant="ghost" size="sm" onClick={() => { partialScope.invalidate(); setStep('integration') }} className="mb-2 -ml-2 h-7 text-xs">
            <ArrowLeft className="size-3 mr-1" /> Back
          </Button>
          <ActionPicker
            integration={selectedIntegration}
            enabledActionNames={selectedWorkspaceIntegration?.enabledActions}
            onSelect={selectAction}
          />
        </div>
      )}

      {step === 'configure' && selectedIntegration && selectedAction && (
        <div className="space-y-4">
          <Button variant="ghost" size="sm" onClick={() => { partialScope.invalidate(); setStep('action'); onResult(null) }} className="-ml-2 h-7 text-xs">
            <ArrowLeft className="size-3 mr-1" /> Back
          </Button>

          {selectedAction.description && (
            <p className="text-xs text-muted-foreground leading-relaxed">{selectedAction.description}</p>
          )}

          {/* Partial bar */}
          {workspaceId && (
            <fieldset disabled={partialStatus !== 'ready'}>
            <PartialBar
              workspaceId={workspaceId}
              integrationName={selectedIntegration.name}
              integrationAlias={selectedWorkspaceIntegration?.alias}
              actionName={selectedAction.name}
              values={actionProps}
              enforcedKeys={enforcedKeys}
              loadedPartial={loadedPartial}
              isDirty={isDirty}
              onLoadPartial={handleLoadPartial}
              onEnforcedKeysChange={setEnforcedKeys}
              onSaveNew={() => { setSaveMode('create'); setSaveDialogOpen(true) }}
              onUpdate={() => { setSaveMode('update'); setSaveDialogOpen(true) }}
            />
            </fieldset>
          )}

          {partialStatus === 'loading' && <p role="status" className="text-xs text-muted-foreground">Checking saved input defaults…</p>}
          {partialStatus === 'error' && <div role="alert" className="space-y-2 text-xs text-muted-foreground"><p>Saved inputs could not be checked. Retry before running this action.</p><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" onClick={() => { if (!loadInitialActionPartialFor(selectedIntegration, selectedAction, selectedWorkspaceIntegration)) void initializeActionProps(selectedIntegration, selectedAction, selectedWorkspaceIntegration) }}>Retry saved inputs</Button>{initialPartialId && <Button type="button" variant="ghost" size="sm" onClick={() => void initializeActionProps(selectedIntegration, selectedAction, selectedWorkspaceIntegration)}>Use default inputs instead</Button>}</div></div>}

          {actionRequiresConnection && (
            <FieldGroup label="Connection">
              {strategyHasResolvedConnection ? (
                <div className="rounded-md border bg-muted/20 p-3">
                  <p className="text-xs font-medium">
                    {selectedWorkspaceIntegration?.connectionStrategy === 'fixed' ? 'Workspace credential' : 'End-user + workspace fallback'}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    The workspace integration strategy will resolve the connection during execution.
                  </p>
                </div>
              ) : strategyUsesEndUser ? (
                <div className="rounded-md border bg-muted/20 p-3">
                  <p className="text-xs font-medium">End-user credential</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    The selected end user determines which credential is used for this app.
                  </p>
                </div>
              ) : (
                <ConnectionSelector
                  connections={data.connections}
                  integrationName={selectedIntegration.name}
                  workspaceId={workspaceId}
                  workspaceIntegrationId={selectedWorkspaceIntegration?.id}
                  value={connectionExternalId}
                  onChange={value => { onResult(null); setConnectionExternalId(value) }}
                />
              )}
              {(strategyUsesEndUser || actionRequiresStateEndUser || initialEndUserId) && (
                <div className="mt-2 space-y-1.5">
                  <EndUserExternalIdSelector
                    workspaceId={workspaceId}
                    value={endUserExternalId}
                    onChange={value => { endUserPreselectionAppliedRef.current = true; onResult(null); setEndUserExternalId(value) }}
                    onUserSelect={setSearchedEndUser}
                    description={actionEndUserDescription}
                    connectionStatus={strategyUsesEndUser ? {
                      integrationName: selectedIntegration.name,
                      workspaceId,
                      authMethodKey: selectedWorkspaceIntegration?.authMethodKey,
                      complete: data.connectionsComplete,
                      connections: data.connections,
                    } : undefined}
                  />
                  {strategyUsesEndUser && selectedWorkspaceIntegration && (
                    <EndUserConnectionStatus
                      integration={selectedIntegration}
                      workspaceIntegration={selectedWorkspaceIntegration}
                      endUser={selectedEndUser}
                      userConnection={selectedEndUserConnection}
                      workspaceConnection={workspaceConnection}
                      connecting={connectingKey === selectedEndUserConnectKey}
                      onConnect={handleConnectSelectedEndUser}
                      connectionState={selectedConnectionCheck.value}
                      onRefresh={selectedConnectionCheck.refresh}
                    />
                  )}
                </div>
              )}
            </FieldGroup>
          )}

          {!actionRequiresConnection && (actionRequiresStateEndUser || initialEndUserId) && (
            <FieldGroup label={actionRequiresStateEndUser ? 'State namespace' : 'Customer'}>
              <EndUserExternalIdSelector
                workspaceId={workspaceId}
                value={endUserExternalId}
                onChange={value => { endUserPreselectionAppliedRef.current = true; onResult(null); setEndUserExternalId(value) }}
                onUserSelect={setSearchedEndUser}
                description={actionEndUserDescription}
              />
            </FieldGroup>
          )}

          {defaultsApplied && (
            <div className="rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
              Default partial values were applied to this test request.
            </div>
          )}

          {Object.keys(selectedAction.props).length > 0 && (
            <FieldGroup label="Parameters">
              <div className="border rounded-md p-3 bg-muted/20">
                <PropertyRenderer
                  properties={selectedAction.props}
                  values={actionProps}
                  onChange={(key, val) => {
                    if (enforcedKeys.includes(key)) return // enforced fields are read-only
                    partialScope.invalidate()
                    onResult(null)
                    setActionProps(prev => ({ ...prev, [key]: val }))
                  }}
                  mode="required"
                  integrationName={selectedIntegration.name}
                  actionName={selectedAction.name}
                  connectionExternalId={propertyConnectionExternalId}
                  workspaceId={workspaceId}
                  workspaceIntegrationId={selectedWorkspaceIntegration?.id}
                  integrationAlias={selectedWorkspaceIntegration?.alias}
                  partialIds={loadedPartial ? [loadedPartial.id] : undefined}
                  endUserId={endUserExternalId.trim() || undefined}
                  disabledKeys={partialStatus === 'ready' ? enforcedKeys : Object.keys(selectedAction.props)}
                />
              </div>
            </FieldGroup>
          )}

          {missingActionProperties.length > 0 && (
            <div className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              Complete required parameter{missingActionProperties.length === 1 ? '' : 's'}: {missingActionProperties.join(', ')}
            </div>
          )}

          {missingStateEndUser && (
            <div className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              This workspace integration stores state under Current end user. Select an end user above or change its state policy in workspace settings.
            </div>
          )}

          {awaitingHandoffCustomer && (
            <div role="status" className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              The requested customer is not loaded. Retry the customer lookup or choose a user before running this action.
            </div>
          )}

          {customerExecutionBlocked && (
            <div role="status" className="rounded-md border bg-muted/30 px-3 py-2 text-xs leading-5 text-muted-foreground">
              You can review this customer’s setup here. Dashboard action tests can only use your own end-user identity. To run as this customer, use a trusted backend with an API key.{' '}
              <Link to="/api-keys" className="text-primary underline underline-offset-4">API &amp; SDK setup</Link>
              {delegatedExample && <details className="mt-3"><summary className="cursor-pointer font-medium text-foreground">Show backend example</summary><p className="mt-2">Add required parameters and review what the action does before running it. The example includes this customer’s ID, but no API key or action inputs. An Activity entry may take a moment to appear; requests rejected before execution may not have one.</p><div className="relative mt-2 rounded-md border bg-background p-3"><CopyButton value={delegatedExample} className="absolute right-2 top-2" label="Copy backend example" /><pre className="overflow-x-auto whitespace-pre text-xs leading-5"><code>{delegatedExample}</code></pre></div></details>}
            </div>
          )}

          <Button
            onClick={handleExecute}
            disabled={partialStatus !== 'ready' || executing || awaitingHandoffCustomer || customerExecutionBlocked || missingRequiredConnection || missingStateEndUser || missingActionProperties.length > 0}
            className="w-full"
            size="sm"
          >
            {executing ? (
              <><Loader2 className="size-3.5 mr-1.5 animate-spin" /> Executing...</>
            ) : (
              <><Play className="size-3.5 mr-1.5" /> Execute</>
            )}
          </Button>

          {/* Save partial dialog */}
          <SavePartialDialog
            key={JSON.stringify([workspaceId, selectedWorkspaceIntegration?.id, selectedAction.name])}
            open={saveDialogOpen}
            onOpenChange={setSaveDialogOpen}
            workspaceId={workspaceId}
            integrationName={selectedIntegration.name}
            workspaceIntegrationId={selectedWorkspaceIntegration?.id}
            integrationAlias={selectedWorkspaceIntegration?.alias}
            actionName={selectedAction.name}
            values={actionProps}
            enforcedKeys={enforcedKeys}
            existingPartial={saveMode === 'update' ? loadedPartial : null}
            onSaved={handlePartialSaved}
          />
        </div>
      )}
    </div>
  )
}

// ── Triggers Tab ────────────────────────────────────────────────────────

type TriggerStep = 'integration' | 'trigger' | 'configure'

function TriggersTab({
  data, workspaceId, initialWorkspaceIntegrationId, initialIntegrationName, initialTriggerName, initialPartialId, onResult, onConnectionsChanged,
}: {
  data: SharedData
  workspaceId: string
  initialWorkspaceIntegrationId?: string
  initialIntegrationName?: string
  initialTriggerName?: string
  initialPartialId?: string
  onResult: ResultHandler
  onConnectionsChanged: () => void | Promise<void>
}) {
  const [step, setStep] = useState<TriggerStep>('integration')
  const [pieceSearch, setPieceSearch] = useState('')
  const [selectedWorkspaceIntegration, setSelectedWorkspaceIntegration] = useState<WorkspaceIntegration | null>(null)
  const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null)
  const [selectedTrigger, setSelectedTrigger] = useState<IntegrationTrigger | null>(null)
  const [connectionExternalId, setConnectionExternalId] = useState('')
  const [endUserExternalId, setEndUserExternalId] = useState('')
  const [searchedEndUser, setSearchedEndUser] = useState<EndUser | null>(null)
  const [triggerProps, setTriggerProps] = useState<Record<string, unknown>>({})
  const [triggerEnforcedKeys, setTriggerEnforcedKeys] = useState<string[]>([])
  const [triggerDefaultsApplied, setTriggerDefaultsApplied] = useState(false)
  const [loadedTriggerPartial, setLoadedTriggerPartial] = useState<InputPartial | null>(null)
  const [triggerOriginalValues, setTriggerOriginalValues] = useState<Record<string, unknown>>({})
  const [triggerSaveDialogOpen, setTriggerSaveDialogOpen] = useState(false)
  const [triggerSaveMode, setTriggerSaveMode] = useState<'create' | 'update'>('create')
  const [callbackUrl, setCallbackUrl] = useState('https://example.com/webhook')
  const [testing, setTesting] = useState(false)
  const [enabling, setEnabling] = useState(false)
  const partialScope = useRef(createTestingResultScope()).current
  const [partialStatus, setPartialStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const preselectionAppliedRef = useRef('')
  const { connectingKey, startConnect } = usePlaygroundEndUserConnect(onConnectionsChanged)
  const triggerIsDirty = loadedTriggerPartial ? isPartialDirty(triggerProps, triggerOriginalValues) : false

  const resetWizard = () => {
    partialScope.invalidate()
    setStep('integration')
    setSelectedWorkspaceIntegration(null)
    setSelectedIntegration(null)
    setSelectedTrigger(null)
    setConnectionExternalId('')
    setEndUserExternalId('')
    setTriggerProps({})
    setTriggerEnforcedKeys([])
    setTriggerDefaultsApplied(false)
    setLoadedTriggerPartial(null)
    setTriggerOriginalValues({})
    onResult(null)
  }

  const selectIntegration = (workspaceIntegration: WorkspaceIntegration) => {
    const integration = data.integrations.find(item => item.name === workspaceIntegration.integrationName)
    if (!integration) {
      toast.error('Integration metadata is not available yet')
      return
    }
    partialScope.invalidate()
    const connection = workspaceIntegration.connectionId
      ? data.connections.find(item => item.id === workspaceIntegration.connectionId && item.status === 'ACTIVE')
      : null
    setSelectedWorkspaceIntegration(workspaceIntegration)
    setSelectedIntegration(integration)
    setSelectedTrigger(null)
    setConnectionExternalId(connection?.externalId || '')
    setEndUserExternalId('')
    setTriggerProps({})
    setTriggerEnforcedKeys([])
    setTriggerDefaultsApplied(false)
    setLoadedTriggerPartial(null)
    setTriggerOriginalValues({})
    onResult(null)
    setStep('trigger')
  }

  const initializeTriggerProps = async (
    integration: Integration,
    trigger: IntegrationTrigger,
    workspaceIntegration: WorkspaceIntegration | null = selectedWorkspaceIntegration,
    existingTicket?: number,
  ) => {
    const ticket = existingTicket ?? partialScope.begin()
    if (!partialScope.isCurrent(ticket)) return
    setPartialStatus('loading')
    const inputDefaults = getPropertyDefaultValues(trigger.props)
    setTriggerProps(inputDefaults)
    setTriggerOriginalValues(inputDefaults)
    setTriggerEnforcedKeys([])
    setTriggerDefaultsApplied(false)

    try {
      const { partials } = await api.partials.list({
        workspaceId,
        integrationName: integration.name,
        integrationAlias: workspaceIntegration?.alias,
      }, { cache: 'no-store' })
      if (!partialScope.isCurrent(ticket)) return
      const defaults = selectDefaultPartials(partials, 'trigger', trigger.name, workspaceIntegration?.alias ?? null)
      if (defaults.length === 0) { setPartialStatus('ready'); return }

      const merged = mergePartialValues(inputDefaults, defaults, {})
      setTriggerProps(merged)
      setTriggerOriginalValues(merged)
      setTriggerEnforcedKeys(Array.from(getEnforcedKeys(defaults)))
      setTriggerDefaultsApplied(true)
      setPartialStatus('ready')
    } catch {
      if (partialScope.isCurrent(ticket)) { setTriggerDefaultsApplied(false); setPartialStatus('error') }
    }
  }

  const selectTrigger = (trigger: IntegrationTrigger) => {
    partialScope.invalidate()
    setSelectedTrigger(trigger)
    setTriggerProps(getPropertyDefaultValues(trigger.props))
    setTriggerEnforcedKeys([])
    setTriggerDefaultsApplied(false)
    setLoadedTriggerPartial(null)
    setTriggerOriginalValues({})
    onResult(null)
    setStep('configure')
    if (selectedIntegration) {
      if (!loadInitialTriggerPartialFor(selectedIntegration, trigger, selectedWorkspaceIntegration)) {
        void initializeTriggerProps(selectedIntegration, trigger, selectedWorkspaceIntegration)
      }
    }
  }

  const applyTriggerPartial = (partial: InputPartial, trigger: IntegrationTrigger | null = selectedTrigger) => {
    const vals = (partial.values ?? {}) as Record<string, unknown>
    const mergedValues = applyPropertyDefaults(trigger?.props, vals)
    setTriggerProps(mergedValues)
    setTriggerOriginalValues(mergedValues)
    setTriggerEnforcedKeys(partial.enforcedKeys ?? [])
    setLoadedTriggerPartial(partial)
  }

  const loadInitialTriggerPartialFor = (
    integration: Integration,
    trigger: IntegrationTrigger,
    workspaceIntegration: WorkspaceIntegration | null,
  ) => {
    if (!initialPartialId || !workspaceIntegration) return false
    const ticket = partialScope.begin()
    setPartialStatus('loading')
    api.partials.get(initialPartialId, { cache: 'no-store' })
      .then(({ partial }) => {
        if (!partialScope.isCurrent(ticket)) return
        if (
          partial.workspaceId === workspaceId &&
          partial.integrationName === integration.name &&
          partial.integrationAlias === workspaceIntegration.alias &&
          !partial.actionName &&
          (!partial.triggerName || partial.triggerName === trigger.name)
        ) {
          applyTriggerPartial(partial, trigger)
          setTriggerDefaultsApplied(false)
          setPartialStatus('ready')
        } else {
          void initializeTriggerProps(integration, trigger, workspaceIntegration, ticket)
        }
      })
      .catch(() => {
        if (partialScope.isCurrent(ticket)) setPartialStatus('error')
      })
    return true
  }

  useEffect(() => {
    if (!initialWorkspaceIntegrationId && !initialIntegrationName) return
    const key = `${workspaceId}:${initialWorkspaceIntegrationId || ''}:${initialIntegrationName || ''}:${initialTriggerName || ''}:${initialPartialId || ''}`
    if (preselectionAppliedRef.current === key) return

    const workspaceIntegration = initialWorkspaceIntegrationId
      ? data.workspaceIntegrations.find(item => item.id === initialWorkspaceIntegrationId)
      : data.workspaceIntegrations.find(item => item.integrationName === initialIntegrationName)
    if (!workspaceIntegration) return

    const integration = data.integrations.find(item => item.name === workspaceIntegration.integrationName)
    if (!integration || Object.keys(integration.triggers).length === 0) return

    const connection = workspaceIntegration.connectionId
      ? data.connections.find(item => item.id === workspaceIntegration.connectionId && item.status === 'ACTIVE')
      : null
    const selectedTriggerCandidate = initialTriggerName
      ? integration.triggers[initialTriggerName]
      : Object.values(integration.triggers).length === 1
        ? Object.values(integration.triggers)[0]
        : undefined

    setSelectedWorkspaceIntegration(workspaceIntegration)
    setSelectedIntegration(integration)
    setConnectionExternalId(connection?.externalId || '')
    setEndUserExternalId('')
    setTriggerProps(selectedTriggerCandidate ? getPropertyDefaultValues(selectedTriggerCandidate.props) : {})
    setTriggerEnforcedKeys([])
    setTriggerDefaultsApplied(false)
    setLoadedTriggerPartial(null)
    setTriggerOriginalValues({})
    onResult(null)

    if (selectedTriggerCandidate) {
      setSelectedTrigger(selectedTriggerCandidate)
      setStep('configure')
      if (!loadInitialTriggerPartialFor(integration, selectedTriggerCandidate, workspaceIntegration)) {
        void initializeTriggerProps(integration, selectedTriggerCandidate, workspaceIntegration)
      }
    } else {
      setSelectedTrigger(null)
      setStep('trigger')
    }

    preselectionAppliedRef.current = key
  }, [
    data.connections,
    data.integrations,
    data.workspaceIntegrations,
    initialIntegrationName,
    initialPartialId,
    initialTriggerName,
    initialWorkspaceIntegrationId,
    onResult,
    workspaceId,
  ])

  const handleLoadTriggerPartial = (partial: InputPartial) => {
    partialScope.invalidate()
    onResult(null)
    applyTriggerPartial(partial)
  }

  const handleTriggerPartialSaved = (partial: InputPartial) => {
    partialScope.invalidate()
    onResult(null)
    const mergedValues = applyPropertyDefaults(selectedTrigger?.props, (partial.values ?? {}) as Record<string, unknown>)
    setLoadedTriggerPartial(partial)
    setTriggerOriginalValues(mergedValues)
    setTriggerEnforcedKeys(partial.enforcedKeys ?? [])
  }

  const handleTest = async () => {
    if (!selectedIntegration || !selectedTrigger) return
    setTesting(true)
    const ticket = onResult(null, true)
    try {
      const res = await api.triggers.test({
        integrationName: selectedIntegration.name,
        triggerName: selectedTrigger.name,
      })
      onResult({ success: true, data: res }, false, ticket)
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Sample payload unavailable'
      onResult({ success: false, data: null, error: message }, false, ticket)
    } finally {
      setTesting(false)
    }
  }

  const handleEnable = async () => {
    if (!selectedIntegration || !selectedTrigger) return
    setEnabling(true)
    const ticket = onResult(null, true)
    const effectiveConnectionExternalId = selectedWorkspaceIntegration ? undefined : connectionExternalId || undefined
    try {
      const res = await api.triggers.enable({
        integrationName: selectedIntegration.name,
        triggerName: selectedTrigger.name,
        callbackUrl,
        connectionExternalId: effectiveConnectionExternalId,
        workspaceIntegrationId: selectedWorkspaceIntegration?.id,
        integrationAlias: selectedWorkspaceIntegration?.alias,
        endUserId: endUserExternalId.trim() || undefined,
        workspaceId,
        simulate: true,
        input: Object.keys(triggerProps).length > 0 ? triggerProps : undefined,
        partialIds: loadedTriggerPartial ? [loadedTriggerPartial.id] : undefined,
      })
      if (onResult({ success: true, data: res }, false, ticket) === ticket) toast.success('Trigger enabled')
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Failed to enable trigger'
      onResult({ success: false, data: null, error: message }, false, ticket)
    } finally {
      setEnabling(false)
    }
  }

  const integrationMap = new Map(data.integrations.map(integration => [integration.name, integration]))
  const workspaceIntegrationsWithTriggers = data.workspaceIntegrations.filter(item => {
    const integration = integrationMap.get(item.integrationName)
    return Boolean(integration && Object.keys(integration.triggers).length > 0)
  })
  const workspaceConnection = selectedWorkspaceIntegration?.connectionId
    ? data.connections.find(item => item.id === selectedWorkspaceIntegration.connectionId && item.status === 'ACTIVE') || null
    : null
  const triggerRequiresConnection = Boolean(selectedTrigger?.requireAuth && integrationUsesConnections(selectedIntegration))
  const strategyHasResolvedConnection = Boolean(
    triggerRequiresConnection &&
    selectedWorkspaceIntegration &&
    selectedWorkspaceIntegration.connectionStrategy !== 'per_user' &&
    workspaceConnection,
  )
  const strategyUsesEndUser =
    triggerRequiresConnection && (
      selectedWorkspaceIntegration?.connectionStrategy === 'per_user' ||
      selectedWorkspaceIntegration?.connectionStrategy === 'per_user_with_fallback'
    )
  const triggerRequiresStateEndUser = workspaceIntegrationRequiresEndUserState(selectedWorkspaceIntegration)
  const selectedEndUser = selectedTestingUser(endUserExternalId, workspaceId, data.endUsers, searchedEndUser)
  const selectedConnectionCheck = useTestingUserConnection(selectedEndUser, workspaceId, selectedIntegration?.name || '', selectedWorkspaceIntegration, strategyUsesEndUser, data.connections)
  const selectedEndUserConnection = selectedConnectionCheck.value?.state === 'connected' ? selectedConnectionCheck.value.connection : null
  const selectedEndUserConnectKey = selectedWorkspaceIntegration && selectedEndUser
    ? endUserConnectionKey(selectedWorkspaceIntegration.id, selectedEndUser.id)
    : ''
  const missingTriggerStateEndUser = triggerRequiresStateEndUser && !endUserExternalId.trim()
  const missingRequiredConnection = testingConnectionBlocked({ requires: triggerRequiresConnection, strategy: selectedWorkspaceIntegration?.connectionStrategy, hasUser: Boolean(selectedEndUser), userState: selectedConnectionCheck.value?.state ?? 'checking', hasWorkspaceConnection: Boolean(workspaceConnection), hasConfiguredWorkspaceConnection: Boolean(selectedWorkspaceIntegration?.connectionId), connectionsComplete: data.connectionsComplete, hasExplicitConnection: Boolean(connectionExternalId) })
  const propertyConnectionExternalId = triggerRequiresConnection && !selectedWorkspaceIntegration ? connectionExternalId || undefined : undefined
  const missingTriggerProperties = selectedTrigger
    ? getMissingRequiredProperties(selectedTrigger.props, triggerProps)
    : []
  const triggerEndUserDescription = strategyUsesEndUser && triggerRequiresStateEndUser
    ? 'Used for both per-user trigger auth and workspace integration state.'
    : strategyUsesEndUser
      ? 'Use this to test per-user trigger auth resolution. The end user must already exist in this workspace.'
      : 'This workspace integration stores state under the current end user.'

  const handleConnectSelectedEndUser = () => {
    if (!selectedIntegration || !selectedWorkspaceIntegration || !selectedEndUser) return
    void startConnect({
      integration: selectedIntegration,
      workspaceIntegration: selectedWorkspaceIntegration,
      workspaceId,
      endUser: selectedEndUser,
    })
  }

  const breadcrumbItems = [
    { label: 'Integration', onClick: resetWizard, active: step === 'integration' },
    ...(selectedIntegration ? [{
      label: selectedWorkspaceIntegration?.alias || selectedIntegration.displayName,
      onClick: () => { partialScope.invalidate(); setStep('trigger'); setSelectedTrigger(null); onResult(null) },
      active: step === 'trigger',
    }] : []),
    ...(selectedTrigger ? [{ label: selectedTrigger.displayName, active: true }] : []),
  ]

  return (
    <div className="space-y-3">
      <Breadcrumb items={breadcrumbItems} />

      {step === 'integration' && (
        workspaceIntegrationsWithTriggers.length === 0 ? (
          <EmptyState
            icon={Zap}
            title="No workspace triggers"
            description="Add an integration with triggers to this workspace before testing event setup."
          >
            <Button asChild>
              <Link
                to="/workspaces/$workspaceId"
                params={{ workspaceId }}
                search={{ tab: 'integrations', newIntegration: '1' }}
              >
                Add Integration
              </Link>
            </Button>
          </EmptyState>
        ) : (
          <WorkspaceIntegrationPicker
            workspaceIntegrations={data.workspaceIntegrations}
            integrationMap={integrationMap}
            search={pieceSearch}
            onSearchChange={setPieceSearch}
            onSelect={selectIntegration}
            filterFn={(item, integration) => Boolean(integration && Object.keys(integration.triggers).length > 0)}
          />
        )
      )}

      {step === 'trigger' && selectedIntegration && (
        <div>
          <Button variant="ghost" size="sm" onClick={() => { partialScope.invalidate(); setStep('integration') }} className="mb-2 -ml-2 h-7 text-xs">
            <ArrowLeft className="size-3 mr-1" /> Back
          </Button>
          <TriggerPicker integration={selectedIntegration} onSelect={selectTrigger} />
        </div>
      )}

      {step === 'configure' && selectedIntegration && selectedTrigger && (
        <div className="space-y-4">
          <Button variant="ghost" size="sm" onClick={() => { partialScope.invalidate(); setStep('trigger'); onResult(null) }} className="-ml-2 h-7 text-xs">
            <ArrowLeft className="size-3 mr-1" /> Back
          </Button>

          {selectedTrigger.description && (
            <p className="text-xs text-muted-foreground leading-relaxed">{selectedTrigger.description}</p>
          )}

          {workspaceId && (
            <fieldset disabled={partialStatus !== 'ready'}>
            <PartialBar
              workspaceId={workspaceId}
              integrationName={selectedIntegration.name}
              integrationAlias={selectedWorkspaceIntegration?.alias}
              triggerName={selectedTrigger.name}
              values={triggerProps}
              enforcedKeys={triggerEnforcedKeys}
              loadedPartial={loadedTriggerPartial}
              isDirty={triggerIsDirty}
              onLoadPartial={handleLoadTriggerPartial}
              onEnforcedKeysChange={setTriggerEnforcedKeys}
              onSaveNew={() => { setTriggerSaveMode('create'); setTriggerSaveDialogOpen(true) }}
              onUpdate={() => { setTriggerSaveMode('update'); setTriggerSaveDialogOpen(true) }}
            />
            </fieldset>
          )}

          {partialStatus === 'loading' && <p role="status" className="text-xs text-muted-foreground">Checking saved input defaults…</p>}
          {partialStatus === 'error' && <div role="alert" className="space-y-2 text-xs text-muted-foreground"><p>Saved inputs could not be checked. Retry before enabling this trigger.</p><div className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" onClick={() => { if (!loadInitialTriggerPartialFor(selectedIntegration, selectedTrigger, selectedWorkspaceIntegration)) void initializeTriggerProps(selectedIntegration, selectedTrigger, selectedWorkspaceIntegration) }}>Retry saved inputs</Button>{initialPartialId && <Button type="button" variant="ghost" size="sm" onClick={() => void initializeTriggerProps(selectedIntegration, selectedTrigger, selectedWorkspaceIntegration)}>Use default inputs instead</Button>}</div></div>}

          <div className="flex items-center gap-1.5">
            <Badge variant="outline" className="text-[10px] font-normal">
              {selectedTrigger.type === 'WEBHOOK' ? 'Webhook' : selectedTrigger.type === 'POLLING' ? 'Polling' : selectedTrigger.type}
            </Badge>
            {triggerRequiresConnection && (
              <Badge variant="outline" className="text-[10px] font-normal">Auth</Badge>
            )}
          </div>

          {triggerRequiresConnection && (
            <FieldGroup label="Connection">
              {strategyHasResolvedConnection ? (
                <div className="rounded-md border bg-muted/20 p-3">
                  <p className="text-xs font-medium">
                    {selectedWorkspaceIntegration?.connectionStrategy === 'fixed' ? 'Workspace credential' : 'End-user + workspace fallback'}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    The workspace integration strategy will resolve {workspaceConnection?.displayName || 'the selected connection'} during trigger setup.
                  </p>
                </div>
              ) : strategyUsesEndUser ? (
                <div className="rounded-md border bg-muted/20 p-3">
                  <p className="text-xs font-medium">End-user credential</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    The selected end user determines which credential is used for this trigger setup.
                  </p>
                </div>
              ) : (
                <ConnectionSelector
                  connections={data.connections}
                  integrationName={selectedIntegration.name}
                  workspaceId={workspaceId}
                  workspaceIntegrationId={selectedWorkspaceIntegration?.id}
                  value={connectionExternalId}
                  onChange={value => { onResult(null); setConnectionExternalId(value) }}
                />
              )}
              {(strategyUsesEndUser || triggerRequiresStateEndUser) && (
                <div className="mt-2 space-y-1.5">
                  <EndUserExternalIdSelector
                    workspaceId={workspaceId}
                    value={endUserExternalId}
                    onChange={value => { onResult(null); setEndUserExternalId(value) }}
                    onUserSelect={setSearchedEndUser}
                    description={triggerEndUserDescription}
                    connectionStatus={strategyUsesEndUser ? {
                      integrationName: selectedIntegration.name,
                      workspaceId,
                      authMethodKey: selectedWorkspaceIntegration?.authMethodKey,
                      complete: data.connectionsComplete,
                      connections: data.connections,
                    } : undefined}
                  />
                  {strategyUsesEndUser && selectedWorkspaceIntegration && (
                    <EndUserConnectionStatus
                      integration={selectedIntegration}
                      workspaceIntegration={selectedWorkspaceIntegration}
                      endUser={selectedEndUser}
                      userConnection={selectedEndUserConnection}
                      workspaceConnection={workspaceConnection}
                      connecting={connectingKey === selectedEndUserConnectKey}
                      onConnect={handleConnectSelectedEndUser}
                      connectionState={selectedConnectionCheck.value}
                      onRefresh={selectedConnectionCheck.refresh}
                    />
                  )}
                </div>
              )}
            </FieldGroup>
          )}

          {!triggerRequiresConnection && triggerRequiresStateEndUser && (
            <FieldGroup label="State namespace">
              <EndUserExternalIdSelector
                workspaceId={workspaceId}
                value={endUserExternalId}
                onChange={value => { onResult(null); setEndUserExternalId(value) }}
                onUserSelect={setSearchedEndUser}
                description={triggerEndUserDescription}
              />
            </FieldGroup>
          )}

          {Object.keys(selectedTrigger.props).length > 0 && (
            <FieldGroup label="Parameters">
              <div className="border rounded-md p-3 bg-muted/20">
                <PropertyRenderer
                  properties={selectedTrigger.props}
                  values={triggerProps}
                  onChange={(key, val) => {
                    if (triggerEnforcedKeys.includes(key)) return
                    partialScope.invalidate()
                    onResult(null)
                    setTriggerProps(prev => ({ ...prev, [key]: val }))
                  }}
                  mode="required"
                  integrationName={selectedIntegration.name}
                  triggerName={selectedTrigger.name}
                  connectionExternalId={propertyConnectionExternalId}
                  workspaceId={workspaceId}
                  workspaceIntegrationId={selectedWorkspaceIntegration?.id}
                  integrationAlias={selectedWorkspaceIntegration?.alias}
                  partialIds={loadedTriggerPartial ? [loadedTriggerPartial.id] : undefined}
                  endUserId={endUserExternalId.trim() || undefined}
                  disabledKeys={partialStatus === 'ready' ? triggerEnforcedKeys : Object.keys(selectedTrigger.props)}
                />
              </div>
            </FieldGroup>
          )}

          {triggerDefaultsApplied && (
            <div className="rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-muted-foreground">
              Default partial values were applied to this trigger test.
            </div>
          )}

          {missingTriggerProperties.length > 0 && (
            <div className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              Complete required parameter{missingTriggerProperties.length === 1 ? '' : 's'}: {missingTriggerProperties.join(', ')}
            </div>
          )}

          {missingTriggerStateEndUser && (
            <div className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              This workspace integration stores state under Current end user. Select an end user above or change its state policy in workspace settings.
            </div>
          )}

          <FieldGroup label="Callback URL">
            <Textarea
              value={callbackUrl}
              onChange={e => { onResult(null); setCallbackUrl(e.target.value) }}
              rows={1}
              className="font-mono text-xs resize-none"
              placeholder="https://your-app.com/webhook"
            />
          </FieldGroup>

          <div className="flex gap-2">
            <Button onClick={handleTest} disabled={testing} variant="outline" size="sm" className="flex-1">
              {testing ? <Loader2 className="size-3.5 mr-1.5 animate-spin" /> : <Sparkles className="size-3.5 mr-1.5" />}
              Sample
            </Button>
            <Button
              onClick={handleEnable}
              disabled={partialStatus !== 'ready' || enabling || missingRequiredConnection || missingTriggerStateEndUser || missingTriggerProperties.length > 0}
              size="sm"
              className="flex-1"
            >
              {enabling ? <Loader2 className="size-3.5 mr-1.5 animate-spin" /> : <Zap className="size-3.5 mr-1.5" />}
              Enable
            </Button>
          </div>

          <SavePartialDialog
            key={JSON.stringify([workspaceId, selectedWorkspaceIntegration?.id, selectedTrigger.name])}
            open={triggerSaveDialogOpen}
            onOpenChange={setTriggerSaveDialogOpen}
            workspaceId={workspaceId}
            integrationName={selectedIntegration.name}
            workspaceIntegrationId={selectedWorkspaceIntegration?.id}
            integrationAlias={selectedWorkspaceIntegration?.alias}
            triggerName={selectedTrigger.name}
            values={triggerProps}
            enforcedKeys={triggerEnforcedKeys}
            existingPartial={triggerSaveMode === 'update' ? loadedTriggerPartial : null}
            onSaved={handleTriggerPartialSaved}
          />
        </div>
      )}
    </div>
  )
}

// ── MCP Tab ─────────────────────────────────────────────────────────────

const MCP_METHODS = [
  { value: 'initialize', label: 'initialize' },
  { value: 'tools/list', label: 'tools/list' },
  { value: 'tools/call', label: 'tools/call' },
] as const

function McpTab({
  data,
  workspaceId,
  initialServerId,
  onResult,
}: {
  data: SharedData
  workspaceId: string
  initialServerId?: string
  onResult: ResultHandler
}) {
  const [selectedServerId, setSelectedServerId] = useState(initialServerId || '')
  const [method, setMethod] = useState('tools/list')
  const [serverTools, setServerTools] = useState<McpServerTool[]>([])
  const [selectedToolName, setSelectedToolName] = useState('')
  const [toolsLoading, setToolsLoading] = useState(false)
  const [toolsUnavailable, setToolsUnavailable] = useState(false)
  const [toolsRetry, setToolsRetry] = useState(0)
  const [requestBody, setRequestBody] = useState('')
  const [code, setCode] = useState('// Run against this MCP Code Mode server\nreturn Object.keys(weavz);')
  const [sending, setSending] = useState(false)
  const codeTextareaRef = useRef<HTMLTextAreaElement>(null)
  const toolsStatusRef = useRef<HTMLDivElement>(null)

  const workspaceServers = data.mcpServers.filter(s => s.workspaceId === workspaceId)
  const selectedServer = workspaceServers.find(s => s.id === selectedServerId)

  useEffect(() => {
    if (!selectedServerId && workspaceServers.length === 1) {
      setSelectedServerId(workspaceServers[0].id)
    }
  }, [selectedServerId, workspaceServers])

  useEffect(() => {
    if (initialServerId && workspaceServers.some(server => server.id === initialServerId)) {
      setSelectedServerId(initialServerId)
    }
  }, [initialServerId, workspaceServers])

  useEffect(() => {
    if (selectedServerId && !workspaceServers.some(server => server.id === selectedServerId)) {
      setSelectedServerId('')
    }
  }, [selectedServerId, workspaceServers])

  useEffect(() => {
    setRequestBody(buildMcpRequest(method, selectedToolName))
  }, [method, selectedToolName])

  useEffect(() => {
    if (!selectedServerId) {
      setServerTools([])
      setSelectedToolName('')
      setToolsUnavailable(false)
      return
    }
    let cancelled = false
    setToolsLoading(true)
    setToolsUnavailable(false)
    setServerTools([])
    api.mcpServers.get(selectedServerId, { cache: 'no-store' })
      .then(({ tools }) => {
        if (cancelled) return
        setServerTools(tools)
        setSelectedToolName(prev => {
          if (prev && tools.some(tool => getMcpToolName(tool) === prev)) return prev
          return tools[0] ? getMcpToolName(tools[0]) : ''
        })
      })
      .catch(() => {
        if (!cancelled) {
          setServerTools([])
          setToolsUnavailable(true)
        }
      })
      .finally(() => {
        if (!cancelled) setToolsLoading(false)
      })
    return () => { cancelled = true }
  }, [selectedServerId, toolsRetry])

  if (workspaceServers.length === 0) {
    return (
      <EmptyState
        icon={Server}
        title="MCP Workspace endpoint unavailable"
        description="Each MCP Workspace includes an endpoint. Open its connection settings or refresh this page to try again."
      >
        <Button asChild>
          <Link to="/workspaces/$workspaceId" params={{ workspaceId }} search={{ tab: 'mcp' }}>
            Open MCP Workspace
          </Link>
        </Button>
      </EmptyState>
    )
  }

  const handleSend = async () => {
    if (!selectedServerId) return
    setSending(true)
    const ticket = onResult(null, true)
    const start = Date.now()

    try {
      let body: unknown
      try {
        body = JSON.parse(requestBody)
      } catch {
        onResult({ success: false, data: null, error: 'Invalid JSON in request body' }, false, ticket)
        setSending(false)
        return
      }

      const res = await api.mcpServers.protocol(selectedServerId, body, {
        headers: { 'x-source': 'playground' },
      })
      onResult({ success: mcpTestingSucceeded(res), data: res, duration: Date.now() - start }, false, ticket)
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'MCP request failed'
      onResult({ success: false, data: null, error: message, duration: Date.now() - start }, false, ticket)
    } finally {
      setSending(false)
    }
  }

  const handleRunCode = async () => {
    if (!selectedServerId) return
    setSending(true)
    const ticket = onResult(null, true)
    const start = Date.now()

    try {
      const res = await api.mcpServers.executeCode(selectedServerId, { code }, {
        headers: { 'x-source': 'playground' },
      })
      const isError = res && typeof res === 'object' && 'isError' in res ? (res as Record<string, unknown>).isError : false
      onResult({
        success: !isError,
        data: res,
        error: isError ? 'Code execution returned an error' : undefined,
        duration: Date.now() - start,
      }, false, ticket)
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Code execution failed'
      onResult({ success: false, data: null, error: message, duration: Date.now() - start }, false, ticket)
    } finally {
      setSending(false)
    }
  }

  const handleCodeKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      if (!sending) void handleRunCode()
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      const ta = codeTextareaRef.current
      if (ta) {
        const start = ta.selectionStart
        const end = ta.selectionEnd
        const nextCode = code.substring(0, start) + '  ' + code.substring(end)
        onResult(null)
        setCode(nextCode)
        requestAnimationFrame(() => {
          ta.selectionStart = ta.selectionEnd = start + 2
        })
      }
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <FieldGroup label="MCP Server">
          <Select value={selectedServerId} onValueChange={value => { onResult(null); setSelectedServerId(value) }}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue placeholder="Select server" />
            </SelectTrigger>
            <SelectContent>
              {workspaceServers.map(s => (
                <SelectItem key={s.id} value={s.id}>
                  <span className="flex items-center gap-1.5">
                    {s.name}
                    <Badge variant="outline" className="text-[10px] px-1 py-0 font-normal">{s.mode === 'CODE' ? 'Code Mode' : 'Tools'}</Badge>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldGroup>

        {selectedServer?.mode === 'CODE' ? (
          <FieldGroup label="Mode">
            <div className="flex h-8 items-center gap-2 rounded-md border bg-muted/20 px-3 text-xs">
              <Code2 className="size-3.5 text-primary" />
              <span>Code Mode</span>
            </div>
          </FieldGroup>
        ) : (
          <FieldGroup label="Method">
            <Select value={method} onValueChange={value => { onResult(null); setMethod(value) }}>
              <SelectTrigger className="h-8 text-xs font-mono">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MCP_METHODS.map(m => (
                  <SelectItem key={m.value} value={m.value}>
                    <span className="font-mono">{m.label}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldGroup>
        )}
      </div>

      {selectedServer && (
        <div className="flex items-center gap-2 text-xs">
          <Badge variant={selectedServer.mode === 'CODE' ? 'default' : 'secondary'} className="text-[10px] font-normal">
            {selectedServer.mode === 'CODE' ? 'Code Mode' : 'Tools'}
          </Badge>
          <span className="text-muted-foreground font-mono text-[11px] truncate">{selectedServer.mcpEndpoint}</span>
        </div>
      )}

      {selectedServer?.mode === 'CODE' ? (
        <>
          <FieldGroup label="Code">
            <Textarea
              ref={codeTextareaRef}
              value={code}
              onChange={e => { onResult(null); setCode(e.target.value) }}
              onKeyDown={handleCodeKeyDown}
              rows={14}
              className="font-mono text-xs resize-none bg-muted/30 leading-5"
              spellCheck={false}
            />
          </FieldGroup>
          <p className="text-[11px] text-muted-foreground">
            Runs through this MCP Code Mode server with the same workspace integrations, aliases, connection strategy, partials, and approval gates that agents use. Press {'\u2318'}+Enter to run.
          </p>
          <Button onClick={handleRunCode} disabled={sending || !selectedServerId} className="w-full" size="sm">
            {sending ? (
              <><Loader2 className="size-3.5 mr-1.5 animate-spin" /> Running...</>
            ) : (
              <><Play className="size-3.5 mr-1.5" /> Run Code Mode</>
            )}
          </Button>
        </>
      ) : (
        <>
      {method === 'tools/call' && selectedServer?.mode === 'TOOLS' && (
        <FieldGroup label="Tool">
          <Select value={selectedToolName} onValueChange={value => { onResult(null); setSelectedToolName(value) }} disabled={toolsLoading || serverTools.length === 0}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue placeholder={toolsLoading ? 'Loading tools...' : 'Select tool'} />
            </SelectTrigger>
            <SelectContent>
              {serverTools.map(tool => {
                const toolName = getMcpToolName(tool)
                return (
                  <SelectItem key={tool.id} value={toolName}>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-mono">{toolName}</span>
                      <Badge variant="outline" className="shrink-0 text-[10px] px-1 py-0 font-normal">
                        {tool.integrationAlias}
                      </Badge>
                    </span>
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
          <div ref={toolsStatusRef} tabIndex={-1} role="status" aria-live="polite" className="text-xs text-muted-foreground">
            {toolsLoading ? 'Loading tools…' : toolsUnavailable ? 'Could not load tools for this endpoint.' : serverTools.length === 0 ? 'No tools are configured for this endpoint. Add an app to the MCP Workspace, then reload this page.' : 'Tools loaded.'}
          </div>
          {toolsUnavailable && <Button type="button" variant="outline" size="sm" onClick={() => { toolsStatusRef.current?.focus(); setToolsRetry(value => value + 1) }}>Retry</Button>}
        </FieldGroup>
      )}

      <FieldGroup label="Request">
        <Textarea
          value={requestBody}
          onChange={e => { onResult(null); setRequestBody(e.target.value) }}
          rows={10}
          className="font-mono text-xs resize-none bg-muted/30"
          spellCheck={false}
        />
      </FieldGroup>

      <Button onClick={handleSend} disabled={sending || !selectedServerId} className="w-full" size="sm">
        {sending ? (
          <><Loader2 className="size-3.5 mr-1.5 animate-spin" /> Sending...</>
        ) : (
          <><Send className="size-3.5 mr-1.5" /> Send Request</>
        )}
      </Button>
        </>
      )}
    </div>
  )
}

// ── Field Group ─────────────────────────────────────────────────────────

function FieldGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  )
}

// ── Output Panel ────────────────────────────────────────────────────────

function OutputPanel({ result, executing }: { result: ExecutionResult | null; executing?: boolean }) {
  if (!result && !executing) {
    return (
      <div className="border rounded-lg h-full min-h-[280px] flex flex-col">
        {/* Terminal-style header */}
        <div className="flex items-center gap-2 px-3 py-2 border-b bg-muted/30 rounded-t-lg">
          <CircleDot className="size-3 text-muted-foreground/40" />
          <span className="text-[11px] text-muted-foreground font-medium tracking-wide">OUTPUT</span>
        </div>
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <Terminal className="size-8 text-muted-foreground/20 mx-auto mb-2" />
            <p className="text-xs text-muted-foreground/60">Results appear here</p>
          </div>
        </div>
      </div>
    )
  }

  if (executing) {
    return (
      <div className="border rounded-lg h-full min-h-[280px] flex flex-col">
        <div className="flex items-center gap-2 px-3 py-2 border-b bg-muted/30 rounded-t-lg">
          <Loader2 className="size-3 text-primary animate-spin" />
          <span className="text-[11px] text-muted-foreground font-medium tracking-wide">RUNNING</span>
        </div>
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="size-6 text-primary/40 animate-spin" />
        </div>
      </div>
    )
  }

  const formatted = result!.data != null ? JSON.stringify(result!.data, null, 2) : null
  const dashboard = extractDynamicDashboardEnvelope(result!.data)
  const statusColor = result!.success ? 'text-green-500' : 'text-destructive'
  const borderColor = result!.success ? 'border-l-green-500/60' : 'border-l-destructive/60'

  return (
    <div className={`border rounded-lg h-full min-h-[280px] flex flex-col border-l-2 ${borderColor}`}>
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b bg-muted/30 rounded-t-lg">
        <div className="flex items-center gap-2">
          {result!.success ? (
            <CheckCircle2 className="size-3.5 text-green-500" />
          ) : (
            <XCircle className="size-3.5 text-destructive" />
          )}
          <span className={`text-[11px] font-medium tracking-wide ${statusColor}`}>
            {result!.success ? 'SUCCESS' : 'ERROR'}
          </span>
          {result!.duration != null && (
            <span className="text-[10px] text-muted-foreground flex items-center gap-0.5">
              <Clock className="size-2.5" /> {result!.duration}ms
            </span>
          )}
        </div>
        {formatted && <CopyButton value={formatted} size="sm" />}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-auto p-3">
        {result!.error ? (
          <pre className="text-xs font-mono text-destructive whitespace-pre-wrap break-all">{result!.error}</pre>
        ) : dashboard ? (
          <DynamicDashboardPreview dashboard={dashboard} />
        ) : formatted ? (
          <pre className="text-xs font-mono whitespace-pre-wrap break-all text-foreground/80 leading-5 tabular-nums">{formatted}</pre>
        ) : (
          <p className="text-xs text-muted-foreground">No output</p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-3"><p className="text-xs text-muted-foreground">Recent events may take a moment to appear.</p><Link to="/activity" search={result?.requestId ? { requestId: result.requestId } : undefined} className="text-xs text-primary underline underline-offset-4">{result?.requestId ? 'Find this call in activity' : 'View project activity'}</Link></div>
    </div>
  )
}

// ── Main Page ───────────────────────────────────────────────────────────

function PlaygroundPage() {
  const cachedSnapshot = useRef(readDashboardRouteCache<PlaygroundRouteSnapshot>(PLAYGROUND_ROUTE_CACHE_KEY)).current
  const initialWorkspaceId = useRef(getWorkspaceIdFromUrl() || (cachedSnapshot?.workspaces.length === 1 ? cachedSnapshot.workspaces[0].id : '')).current
  const cachedWorkspaceSnapshot = useRef(
    initialWorkspaceId ? readDashboardRouteCache<PlaygroundWorkspaceSnapshot>(playgroundWorkspaceCacheKey(initialWorkspaceId)) : null,
  ).current
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [data, setData] = useState<SharedData>(() => ({
    integrations: cachedSnapshot?.integrations ?? [],
    workspaceIntegrations: cachedWorkspaceSnapshot?.workspaceIntegrations ?? [],
    connections: cachedSnapshot?.connections ?? [],
    connectionsComplete: cachedSnapshot?.connectionsComplete ?? false,
    mcpServers: cachedSnapshot?.mcpServers ?? [],
    workspaces: cachedSnapshot?.workspaces ?? [],
    endUsers: cachedWorkspaceSnapshot?.endUsers ?? [],
  }))
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId)
  const [activeTab, setActiveTab] = useState<PlaygroundTab>(getInitialPlaygroundTab)
  const [initialWorkspaceIntegrationId] = useState(getInitialWorkspaceIntegrationId)
  const [initialIntegrationName] = useState(getInitialIntegrationName)
  const [initialActionName] = useState(getInitialActionName)
  const [initialEndUserId] = useState(getInitialEndUserId)
  const [initialTriggerName] = useState(getInitialTriggerName)
  const [initialPartialId] = useState(getInitialPartialId)
  const [initialMcpServerId] = useState(getInitialMcpServerId)
  const [result, setResult] = useState<ExecutionResult | null>(null)
  const [executing, setExecuting] = useState(false)
  const resultScope = useRef(createTestingResultScope()).current
  const pendingResults = useRef(new Set<number>()).current
  const [resultNotice, setResultNotice] = useState('')
  const resultWorkspace = useRef(workspaceId)
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [workspaceLoadError, setWorkspaceLoadError] = useState(false)
  const [workspaceLoading, setWorkspaceLoading] = useState(false)
  const [workspaceRetry, setWorkspaceRetry] = useState(0)

  const load = useCallback(() => {
    setLoadError(false)
    if (!readDashboardRouteCache<PlaygroundRouteSnapshot>(PLAYGROUND_ROUTE_CACHE_KEY)) {
      setLoading(true)
    }
    Promise.all([
      api.integrations.list(),
      api.connections.list(),
      api.mcpServers.list(),
      api.workspaces.list(),
    ])
      .then(([integrationData, connData, mcpData, wsData]) => {
        const snapshot: PlaygroundRouteSnapshot = {
          integrations: integrationData.integrations,
          connections: connData.connections,
          connectionsComplete: connData.total === connData.connections.length,
          mcpServers: mcpData.servers,
          workspaces: wsData.workspaces,
        }
        writeDashboardRouteCache(PLAYGROUND_ROUTE_CACHE_KEY, snapshot)
        setData(prev => ({
          integrations: snapshot.integrations,
          workspaceIntegrations: prev.workspaceIntegrations,
          connections: snapshot.connections,
          connectionsComplete: snapshot.connectionsComplete ?? false,
          mcpServers: snapshot.mcpServers,
          workspaces: snapshot.workspaces,
          endUsers: prev.endUsers,
        }))
        setWorkspaceId(prev =>
          resolveTestingWorkspace(prev, snapshot.workspaces),
        )
      })
      .catch(() => { setLoadError(true); toast.error('Testing data could not load') })
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (!workspaceId) {
      setData(prev => ({ ...prev, workspaceIntegrations: [], endUsers: [] }))
      return
    }
    let cancelled = false
    setWorkspaceLoading(true)
    setWorkspaceLoadError(false)
    const cached = readDashboardRouteCache<PlaygroundWorkspaceSnapshot>(playgroundWorkspaceCacheKey(workspaceId))
    if (cached) {
      setData(prev => ({
        ...prev,
        workspaceIntegrations: cached.workspaceIntegrations,
        endUsers: cached.endUsers,
      }))
    } else {
      setData(prev => ({ ...prev, workspaceIntegrations: [], endUsers: [] }))
    }
    Promise.all([
      api.workspaceIntegrations.list(workspaceId),
      api.endUsers.list(workspaceId).catch(() => ({ endUsers: [] })),
      initialEndUserId ? api.endUsers.get(initialEndUserId).catch(() => null) : Promise.resolve(null),
    ])
      .then(([workspaceIntegrationData, endUserData, requestedUser]) => {
        if (!cancelled) {
          const snapshot: PlaygroundWorkspaceSnapshot = {
            workspaceIntegrations: workspaceIntegrationData.integrations,
            endUsers: requestedUser?.endUser.workspaceId === workspaceId && !endUserData.endUsers.some(user => user.id === requestedUser.endUser.id)
              ? [...endUserData.endUsers, requestedUser.endUser]
              : endUserData.endUsers,
          }
          writeDashboardRouteCache(playgroundWorkspaceCacheKey(workspaceId), snapshot)
          setData(prev => ({
            ...prev,
            workspaceIntegrations: snapshot.workspaceIntegrations,
            endUsers: snapshot.endUsers,
          }))
        }
      })
      .catch(() => {
        if (!cancelled) { setWorkspaceLoadError(true); setData(prev => ({ ...prev, workspaceIntegrations: [], endUsers: [] })) }
      })
      .finally(() => { if (!cancelled) setWorkspaceLoading(false) })
    return () => { cancelled = true }
  }, [workspaceId, initialEndUserId, workspaceRetry])

  useEffect(() => {
    if (!loading) setWorkspaceIdInUrl(workspaceId)
  }, [loading, workspaceId])

  const clearResultForContextChange = useCallback(() => {
    resultScope.invalidate()
    setResult(null)
    setExecuting(false)
    setResultNotice(pendingResults.size ? 'An earlier request is still running. Changing your selection does not cancel it.' : '')
  }, [pendingResults, resultScope])

  useLayoutEffect(() => {
    if (resultWorkspace.current !== workspaceId) {
      resultWorkspace.current = workspaceId
      clearResultForContextChange()
    }
  }, [workspaceId, clearResultForContextChange])

  useEffect(() => subscribeWorkspaceScopeChange((nextWorkspaceId) => {
    if (!nextWorkspaceId) return
    clearResultForContextChange()
    if (nextWorkspaceId !== workspaceId) setWorkspaceLoading(true)
    setWorkspaceId(prev => prev === nextWorkspaceId ? prev : nextWorkspaceId)
  }), [workspaceId, clearResultForContextChange])

  const setPlaygroundTab = useCallback((nextTab: PlaygroundTab) => {
    clearResultForContextChange()
    setActiveTab(nextTab)
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (nextTab === 'actions') url.searchParams.delete('playgroundTab')
    else url.searchParams.set('playgroundTab', nextTab)
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [clearResultForContextChange])

  const handleResult = useCallback((r: ExecutionResult | null, running = false, ticket?: number) => {
    const currentTicket = ticket ?? resultScope.begin()
    if (ticket !== undefined) pendingResults.delete(ticket)
    if (!resultScope.isCurrent(currentTicket)) {
      setResultNotice(pendingResults.size ? 'An earlier request is still running. Changing your selection does not cancel it.' : 'The earlier request returned or could not be confirmed. Check Activity if an event was recorded.')
      return -1
    }
    if (running) pendingResults.add(currentTicket)
    else if (ticket === undefined && pendingResults.size) setResultNotice('An earlier request is still running. Changing your selection does not cancel it.')
    else if (!pendingResults.size) setResultNotice('')
    setResult(r)
    setExecuting(running)
    return currentTicket
  }, [pendingResults, resultScope])

  const handleWorkspaceChange = useCallback((nextWorkspaceId: string) => {
    clearResultForContextChange()
    if (nextWorkspaceId !== workspaceId) setWorkspaceLoading(true)
    setWorkspaceId(nextWorkspaceId)
  }, [workspaceId, clearResultForContextChange])

  if (loading) {
    return (
      <div>
        <PageHeader title="Testing" description="Run actions, test triggers, and inspect MCP tools" icon={Terminal} />
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 mt-4">
          <div className="lg:col-span-2 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
          <div className="lg:col-span-3">
            <Skeleton className="h-[280px] w-full" />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div>
      <PageHeader title="Testing" description="Run actions, test triggers, and inspect MCP tools" icon={Terminal}>
        <div className="flex items-center gap-2">
          <InfoHint
            side="bottom"
            label="Testing runs against one workspace so actions, trigger setup, MCP calls, connections, and partials resolve the same way they will in production."
          />
          {data.workspaces.length > 0 && (
            <WorkspaceSelector
              workspaces={data.workspaces}
              value={workspaceId}
              onValueChange={handleWorkspaceChange}
              mode="required"
            />
          )}
          {data.workspaces.length === 0 && (
            <CreateWorkspaceDialog
              open={createWorkspaceOpen}
              onOpenChange={setCreateWorkspaceOpen}
              onCreated={load}
            />
          )}
          <Button variant="outline" size="sm" onClick={load} className="h-8">
            <RotateCcw className="size-3.5" />
          </Button>
        </div>
      </PageHeader>

      {loadError && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm"><p>Testing data could not refresh. Previously loaded data may be out of date.</p><Button variant="outline" onClick={load}>Try again</Button></div>}
      {loadError && data.workspaces.length === 0 ? (
        <EmptyState icon={Terminal} title="Testing is unavailable" description="Try again to load your workspace and apps." />
      ) : data.workspaces.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="Create a workspace first"
          description="Testing needs a workspace. Create one to get started."
          action={{ label: 'New Workspace', onClick: () => setCreateWorkspaceOpen(true) }}
        />
      ) : !workspaceId ? (
        <EmptyState
          icon={FolderKanban}
          title="Select a workspace"
          description="Choose a workspace above to start testing."
        />
      ) : workspaceLoading ? (
        <div role="status" className="py-8 text-sm text-muted-foreground">Loading apps and users for this workspace…</div>
      ) : workspaceLoadError ? (
        <div role="alert" className="space-y-3 rounded-lg border p-5"><p className="text-sm">Apps for this workspace could not load.</p><Button variant="outline" onClick={() => setWorkspaceRetry(value => value + 1)}>Try again</Button></div>
      ) : (
      <>
      <SetupReadinessPanel data={data} workspaceId={workspaceId} activeTab={activeTab} />
      {activeTab === 'actions' && initialEndUserId && !data.endUsers.some(user => user.id === initialEndUserId && user.workspaceId === workspaceId) && <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border p-4 text-sm text-muted-foreground"><p>The customer from the previous page could not be loaded in this workspace. Retry or choose a customer in Testing.</p><Button variant="outline" size="sm" onClick={() => setWorkspaceRetry(value => value + 1)}>Retry customer lookup</Button></div>}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* Left: Input panel */}
        <div className="lg:col-span-2">
          <Tabs value={activeTab} onValueChange={(v) => setPlaygroundTab(v as PlaygroundTab)}>
            <TabsList className="w-full mb-3">
              <TabsTrigger value="actions" className="flex-1 gap-1 text-xs">
                <Play className="size-3" /> Actions
              </TabsTrigger>
              <TabsTrigger value="triggers" className="flex-1 gap-1 text-xs">
                <Zap className="size-3" /> Triggers
              </TabsTrigger>
              <TabsTrigger value="mcp" className="flex-1 gap-1 text-xs">
                <Server className="size-3" /> MCP
              </TabsTrigger>
            </TabsList>

            <TabsContent value="actions">
              <ActionsTab
                key={`actions:${workspaceId}`}
                data={data}
                workspaceId={workspaceId}
                initialWorkspaceIntegrationId={initialWorkspaceIntegrationId}
                initialEndUserId={initialEndUserId}
                initialActionName={initialActionName}
                initialPartialId={initialPartialId}
                onResult={handleResult}
                onConnectionsChanged={load}
              />
            </TabsContent>
            <TabsContent value="triggers">
              <TriggersTab
                key={`triggers:${workspaceId}`}
                data={data}
                workspaceId={workspaceId}
                initialWorkspaceIntegrationId={initialWorkspaceIntegrationId}
                initialIntegrationName={initialIntegrationName}
                initialTriggerName={initialTriggerName}
                initialPartialId={initialPartialId}
                onResult={handleResult}
                onConnectionsChanged={load}
              />
            </TabsContent>
            <TabsContent value="mcp">
              <McpTab data={data} workspaceId={workspaceId} initialServerId={initialMcpServerId} onResult={handleResult} />
            </TabsContent>
          </Tabs>
        </div>

        {/* Right: Output panel (sticky on desktop) */}
        <div className="lg:col-span-3 lg:sticky lg:top-4 lg:self-start">
          {resultNotice && <p role="status" className="mb-3 text-sm text-muted-foreground">{resultNotice} <Link to="/activity" className="text-primary underline underline-offset-4">View activity</Link></p>}
          <OutputPanel result={result} executing={executing} />
        </div>
      </div>
      </>
      )}
    </div>
  )
}
