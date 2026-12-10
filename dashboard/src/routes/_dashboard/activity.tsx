import { createFileRoute, Link, useLocation, useNavigate } from '@tanstack/react-router'
import { useEffect, useState, useCallback, useRef, useMemo, type ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  Activity as ActivityIcon,
  Play,
  Zap,
  Cable,
  Server,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Clock,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  CreditCard,
  Sparkles,
  Code2,
  Search,
  Terminal,
  AlertTriangle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Input } from '@/components/ui/input'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { PageHeader } from '@/components/page-header'
import { EmptyState } from '@/components/empty-state'
import { api, type ActivityEvent, type IntegrationSummary } from '@/lib/api'
import { cn, formatRelativeDate } from '@/lib/utils'
import { toast } from 'sonner'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'
import { useDashboardExperience } from '@/lib/dashboard-experience'

export const Route = createFileRoute('/_dashboard/activity')({
  component: ActivityPage,
})

type ActivityCategory =
  | 'all'
  | 'executions'
  | 'mcp'
  | 'triggers'
  | 'human-gates'
  | 'connections'
  | 'partials'
  | 'identity'
  | 'billing'
  | 'setup'

type ActivityMetadata = Record<string, unknown>

interface ActivityRouteSnapshot {
  events: ActivityEvent[]
  integrations: IntegrationSummary[]
}

interface ActivityDescriptor {
  category: ActivityCategory
  icon: LucideIcon
  title: string
  detail: string
  chips: Array<{ label: string; tone?: 'default' | 'muted' | 'success' | 'warning' | 'danger' }>
  sections?: ReactNode
}

interface CodeAction {
  integrationName: string
  integrationAlias?: string | null
  actionName: string
  duration?: number
  status?: string
  error?: string
}

const EVENT_GROUPS: Array<{ value: ActivityCategory; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'executions', label: 'Executions' },
  { value: 'mcp', label: 'MCP' },
  { value: 'triggers', label: 'Triggers' },
  { value: 'human-gates', label: 'Human Gates' },
  { value: 'connections', label: 'Connections' },
  { value: 'partials', label: 'Partials' },
  { value: 'identity', label: 'End users' },
  { value: 'billing', label: 'Billing' },
  { value: 'setup', label: 'Setup' },
]
const PERSONAL_GROUP_LABELS: Record<ActivityCategory, string> = {
  all: 'All', executions: 'Actions', mcp: 'AI activity', triggers: 'Automations',
  'human-gates': 'Approvals', connections: 'Accounts', partials: 'Saved inputs',
  identity: 'User records', billing: 'Billing', setup: 'Setup',
}

const EVENT_TYPES = [
  { value: 'all', label: 'All event types' },
  { value: 'action.executed', label: 'Action executed' },
  { value: 'mcp.tool_called', label: 'MCP tool called' },
  { value: 'mcp.code_executed', label: 'MCP Code Mode executed' },
  { value: 'mcp.server_created', label: 'MCP server created' },
  { value: 'trigger.enabled', label: 'Trigger enabled' },
  { value: 'trigger.disabled', label: 'Trigger disabled' },
  { value: 'trigger.lifecycle', label: 'Trigger lifecycle hook' },
  { value: 'trigger.fired', label: 'Webhook trigger fired' },
  { value: 'trigger.polled', label: 'Polling trigger ran' },
  { value: 'trigger.renewed', label: 'Webhook trigger renewed' },
  { value: 'approval.requested', label: 'Human Gate requested' },
  { value: 'approval.consumed', label: 'Human Gate receipt consumed' },
  { value: 'approval.approved', label: 'Human Gate approved' },
  { value: 'approval.rejected', label: 'Human Gate rejected' },
  { value: 'approval.canceled', label: 'Human Gate canceled' },
  { value: 'approval.expired', label: 'Human Gate expired' },
  { value: 'approval.policy.created', label: 'Human Gate policy created' },
  { value: 'approval.policy.updated', label: 'Human Gate policy updated' },
  { value: 'approval.policy.deleted', label: 'Human Gate policy deleted' },
  { value: 'connection.created', label: 'Connection created' },
  { value: 'connection.deleted', label: 'Connection deleted' },
  { value: 'partial.created', label: 'Partial created' },
  { value: 'partial.updated', label: 'Partial updated' },
  { value: 'partial.deleted', label: 'Partial deleted' },
  { value: 'partial.set_default', label: 'Partial default changed' },
  { value: 'end_user.created', label: 'End user created' },
  { value: 'end_user.deleted', label: 'End user deleted' },
  { value: 'addon.purchased', label: 'Add-on purchased' },
  { value: 'addon.canceled_scheduled', label: 'Add-on cancellation scheduled' },
  { value: 'addon.reactivated', label: 'Add-on reactivated' },
  { value: 'subscription.canceled_scheduled', label: 'Subscription cancellation scheduled' },
  { value: 'subscription.reactivated', label: 'Subscription reactivated' },
  { value: 'setup.template_applied', label: 'Template applied' },
]

const SOURCE_FILTERS = [
  { value: 'all', label: 'All sources' },
  { value: 'dashboard', label: 'Dashboard' },
  { value: 'api', label: 'API' },
  { value: 'sdk', label: 'SDK' },
  { value: 'playground', label: 'Playground' },
  { value: 'mcp', label: 'MCP client' },
  { value: 'trigger', label: 'Trigger runtime' },
  { value: 'connect', label: 'Hosted Connect' },
  { value: 'service_key', label: 'Service key' },
  { value: 'system', label: 'System' },
]

const STATUS_FILTERS = [
  { value: 'all', label: 'All statuses' },
  { value: 'success', label: 'Success' },
  { value: 'error', label: 'Error' },
]

function activityRouteCacheKey(eventId: string, requestId: string, typeFilter: string) {
  return `activity:index:${JSON.stringify([eventId, requestId, typeFilter])}`
}

function metadataFor(event: ActivityEvent): ActivityMetadata {
  return event.metadata && typeof event.metadata === 'object' && !Array.isArray(event.metadata)
    ? event.metadata
    : {}
}

function stringMeta(meta: ActivityMetadata, key: string): string | null {
  const value = meta[key]
  return typeof value === 'string' && value.trim() ? value : null
}

function numberMeta(meta: ActivityMetadata, key: string): number | null {
  const value = meta[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function boolMeta(meta: ActivityMetadata, key: string): boolean | null {
  return typeof meta[key] === 'boolean' ? meta[key] : null
}

function arrayMeta(meta: ActivityMetadata, key: string): unknown[] {
  const value = meta[key]
  return Array.isArray(value) ? value : []
}

function humanize(value: string | null | undefined): string {
  if (!value) return 'Unknown'
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\./g, ' ')
    .replace(/\b\w/g, char => char.toUpperCase())
}

function mcpModeLabel(mode: string | null | undefined): string {
  if (mode === 'CODE') return 'Code Mode'
  if (mode === 'TOOLS') return 'Tool Mode'
  return mode ? humanize(mode) : 'Tool Mode'
}

function compactId(value: string | null | undefined): string | null {
  if (!value) return null
  if (value.length <= 14) return value
  return `${value.slice(0, 8)}...${value.slice(-4)}`
}

function plural(count: number, singular: string, pluralLabel = `${singular}s`) {
  return `${count.toLocaleString()} ${count === 1 ? singular : pluralLabel}`
}

function operationName(integrationName: string | null, actionName: string | null, integrationMap: Map<string, IntegrationSummary>) {
  if (!integrationName && !actionName) return 'operation'
  const integration = integrationName ? integrationMap.get(integrationName) : null
  const display = integration?.displayName || integrationName
  if (display && actionName) return `${display}.${actionName}`
  return actionName || display || 'operation'
}

function categoryForType(type: string): ActivityCategory {
  if (type === 'action.executed') return 'executions'
  if (type.startsWith('mcp.')) return 'mcp'
  if (type.startsWith('trigger.')) return 'triggers'
  if (type.startsWith('approval.')) return 'human-gates'
  if (type.startsWith('connection.')) return 'connections'
  if (type.startsWith('partial.')) return 'partials'
  if (type.startsWith('end_user.')) return 'identity'
  if (type.startsWith('addon.') || type.startsWith('subscription.') || type.startsWith('voucher.') || type.startsWith('admin.voucher_') || type.startsWith('admin.entitlement_')) return 'billing'
  if (type.startsWith('setup.')) return 'setup'
  return 'all'
}

function iconForCategory(category: ActivityCategory): LucideIcon {
  switch (category) {
    case 'executions': return Play
    case 'mcp': return Server
    case 'triggers': return Zap
    case 'human-gates': return ShieldCheck
    case 'connections': return Cable
    case 'partials': return SlidersHorizontal
    case 'identity': return Users
    case 'billing': return CreditCard
    case 'setup': return Sparkles
    default: return ActivityIcon
  }
}

function normalizeSource(event: ActivityEvent): string {
  const meta = metadataFor(event)
  const explicit = stringMeta(meta, 'requestedFrom')
    || stringMeta(meta, 'decidedFrom')
    || stringMeta(meta, 'source')

  if (explicit === 'rest') return 'api'
  if (explicit === 'mcp_tools' || explicit === 'mcp_code') return 'mcp'
  if (explicit === 'approval_link') return 'system'
  if (explicit) return explicit

  if (event.type === 'trigger.fired' || event.type === 'trigger.polled' || event.type === 'trigger.renewed' || event.type === 'trigger.lifecycle') {
    return 'trigger'
  }
  if (event.type.startsWith('mcp.')) return 'mcp'
  if (event.type.startsWith('addon.') || event.type.startsWith('subscription.') || event.type.startsWith('voucher.') || event.type.startsWith('admin.voucher_') || event.type.startsWith('admin.entitlement_')) return 'dashboard'
  if (event.type.startsWith('setup.')) return 'dashboard'
  if (event.userId) return 'dashboard'
  return 'api'
}

function sourceLabel(source: string): string {
  const labels: Record<string, string> = {
    dashboard: 'Dashboard',
    api: 'API',
    sdk: 'SDK',
    playground: 'Playground',
    mcp: 'MCP client',
    trigger: 'Trigger runtime',
    connect: 'Hosted Connect',
    service_key: 'Service key',
    system: 'System',
  }
  return labels[source] || humanize(source)
}

function sourceFilterValue(event: ActivityEvent) {
  const source = normalizeSource(event)
  if (source === 'rest') return 'api'
  if (source === 'mcp_tools' || source === 'mcp_code') return 'mcp'
  return source
}

function statusTone(status: string): 'success' | 'danger' | 'warning' {
  if (status === 'success') return 'success'
  if (status === 'error') return 'danger'
  return 'warning'
}

function chipClass(tone: ActivityDescriptor['chips'][number]['tone']) {
  switch (tone) {
    case 'success': return 'border-green-500/25 bg-green-500/10 text-green-700 dark:text-green-300'
    case 'warning': return 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
    case 'danger': return 'border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-300'
    case 'muted': return 'border-border bg-muted/50 text-muted-foreground'
    default: return 'border-border bg-background text-foreground'
  }
}

function codeActions(meta: ActivityMetadata): CodeAction[] {
  return arrayMeta(meta, 'actionsExecuted')
    .filter((value): value is ActivityMetadata => !!value && typeof value === 'object' && !Array.isArray(value))
    .map(action => ({
      integrationName: stringMeta(action, 'integrationName') || stringMeta(action, 'integration') || 'unknown',
      integrationAlias: stringMeta(action, 'integrationAlias'),
      actionName: stringMeta(action, 'actionName') || stringMeta(action, 'action') || 'unknown',
      duration: numberMeta(action, 'duration') || undefined,
      status: stringMeta(action, 'status') || (action.success === true ? 'success' : action.success === false ? 'error' : undefined),
      error: stringMeta(action, 'error') || undefined,
    }))
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'number') return value.toLocaleString()
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.length === 0 ? 'None' : value.map(item => typeof item === 'string' ? item : JSON.stringify(item)).join(', ')
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function detailRows(meta: ActivityMetadata) {
  const hidden = new Set(['actionsExecuted'])
  return Object.entries(meta)
    .filter(([key]) => !hidden.has(key))
    .filter(([, value]) => value !== undefined)
}

function actionListSection(actions: CodeAction[], integrationMap: Map<string, IntegrationSummary>) {
  if (actions.length === 0) return null
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Actions called</p>
      <div className="divide-y rounded-md border">
        {actions.map((action, index) => {
          const integration = integrationMap.get(action.integrationName)
          const label = operationName(action.integrationName, action.actionName, integrationMap)
          return (
            <div key={`${action.integrationName}:${action.actionName}:${index}`} className="flex items-start gap-3 px-3 py-2">
              {integration?.logoUrl ? (
                <img src={integration.logoUrl} alt="" className="mt-0.5 size-6 rounded-md border bg-background object-contain p-0.5" />
              ) : (
                <div className="mt-0.5 flex size-6 items-center justify-center rounded-md bg-muted">
                  <Play className="size-3 text-muted-foreground" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{label}</span>
                  {action.integrationAlias && action.integrationAlias !== action.integrationName && (
                    <span className="rounded border bg-muted/50 px-1.5 py-0.5 text-[11px] text-muted-foreground">{action.integrationAlias}</span>
                  )}
                  {action.duration != null && (
                    <span className="text-xs text-muted-foreground">{action.duration}ms</span>
                  )}
                </div>
                {action.error && <p className="mt-1 text-xs text-destructive">{action.error}</p>}
              </div>
              <StatusBadge status={action.status || 'success'} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

function metadataSection(meta: ActivityMetadata) {
  const rows = detailRows(meta)
  if (rows.length === 0) return null
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Event data</p>
      <dl className="grid gap-2 sm:grid-cols-2">
        {rows.map(([key, value]) => (
          <div key={key} className="min-w-0 rounded-md border bg-background px-3 py-2">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{humanize(key)}</dt>
            <dd className="mt-1 break-words text-xs text-foreground">{formatValue(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function eventDescriptor(event: ActivityEvent, integrationMap: Map<string, IntegrationSummary>): ActivityDescriptor {
  const meta = metadataFor(event)
  const category = categoryForType(event.type)
  const icon = event.type === 'mcp.code_executed' ? Code2 : iconForCategory(category)
  const source = normalizeSource(event)
  const integration = event.integrationName ? integrationMap.get(event.integrationName) : null
  const integrationName = integration?.displayName || event.integrationName
  const actionName = event.actionName || stringMeta(meta, 'actionName')
  const triggerName = event.triggerName || stringMeta(meta, 'triggerName')
  const baseChips: ActivityDescriptor['chips'] = [
    { label: sourceLabel(source), tone: source === 'sdk' ? 'success' : source === 'playground' ? 'warning' : 'muted' },
  ]

  const eventEndUser = stringMeta(meta, 'endUserId')
  if (eventEndUser) baseChips.push({ label: `User ${compactId(eventEndUser)}`, tone: 'muted' })
  else if (event.userId) baseChips.push({ label: `Actor ${compactId(event.userId)}`, tone: 'muted' })
  else baseChips.push({ label: 'User not recorded', tone: 'muted' })
  if (event.duration != null) baseChips.push({ label: `${event.duration}ms`, tone: 'muted' })
  if (event.workspaceId) baseChips.push({ label: `Workspace ${compactId(event.workspaceId)}`, tone: 'muted' })
  if (event.resourceId) baseChips.push({ label: compactId(event.resourceId) || event.resourceId, tone: 'muted' })

  switch (event.type) {
    case 'mcp.code_executed': {
      const actions = codeActions(meta)
      const actionCount = numberMeta(meta, 'actionCount') ?? actions.length
      const status = stringMeta(meta, 'executionStatus')
      const sandboxRan = boolMeta(meta, 'sandboxRan')
      const actionSummary = actions.slice(0, 3).map(action => operationName(action.integrationName, action.actionName, integrationMap)).join(', ')
      return {
        category,
        icon,
        title: event.status === 'error' ? 'AI request failed' : actionCount > 0 ? `Code Mode ran ${plural(actionCount, 'action')}` : status === 'not_executed' ? 'Code Mode waited before execution' : 'Code Mode executed',
        detail: actionCount > 0
          ? `weavz_execute called ${actionSummary}${actionCount > 3 ? ` and ${actionCount - 3} more` : ''}.`
          : `${stringMeta(meta, 'tool') || 'weavz_execute'} ${sandboxRan ? 'ran in the sandbox' : 'completed without a sandbox run'}.`,
        chips: [
          ...baseChips,
          { label: 'Code Mode', tone: 'default' },
          ...(status ? [{ label: humanize(status), tone: status === 'executed' ? 'success' as const : 'warning' as const }] : []),
        ],
        sections: (
          <div className="space-y-4">
            {actionListSection(actions, integrationMap)}
            {metadataSection(meta)}
          </div>
        ),
      }
    }
    case 'mcp.tool_called': {
      const toolName = stringMeta(meta, 'toolName') || stringMeta(meta, 'tool') || actionName
      return {
        category,
        icon: Server,
        title: event.status === 'error' ? 'MCP tool call failed' : 'MCP tool called',
        detail: `${toolName || 'Tool'} called ${operationName(event.integrationName, actionName, integrationMap)}.`,
        chips: [...baseChips, { label: mcpModeLabel(stringMeta(meta, 'mode')), tone: 'default' }],
        sections: metadataSection(meta),
      }
    }
    case 'mcp.server_created': {
      const mode = stringMeta(meta, 'mode')
      return {
        category,
        icon: Server,
        title: 'MCP server created',
        detail: `${stringMeta(meta, 'name') || 'Server'} was created${mode ? ` as a ${mcpModeLabel(mode)} server` : ''}.`,
        chips: [...baseChips, ...(stringMeta(meta, 'authMode') ? [{ label: humanize(stringMeta(meta, 'authMode')), tone: 'muted' as const }] : [])],
        sections: metadataSection(meta),
      }
    }
    case 'action.executed':
      return {
        category,
        icon: Play,
        title: `${actionName ? humanize(actionName) : 'Action'} ${event.status === 'error' ? 'failed' : 'executed'}`,
        detail: `Called ${operationName(event.integrationName, actionName, integrationMap)}${stringMeta(meta, 'integrationAlias') ? ` through ${stringMeta(meta, 'integrationAlias')}` : ''}.`,
        chips: [...baseChips, ...(stringMeta(meta, 'executionRuntime') ? [{ label: humanize(stringMeta(meta, 'executionRuntime')), tone: 'muted' as const }] : [])],
        sections: metadataSection(meta),
      }
    case 'approval.requested':
      return {
        category,
        icon: ShieldCheck,
        title: 'Human Gate requested',
        detail: `${stringMeta(meta, 'policyName') || 'A policy'} paused ${operationName(event.integrationName, actionName, integrationMap)} for review.`,
        chips: [...baseChips, { label: stringMeta(meta, 'source') ? sourceLabel(normalizeSource({ ...event, metadata: { source: stringMeta(meta, 'source') } })) : 'Guarded', tone: 'warning' }],
        sections: metadataSection(meta),
      }
    case 'approval.consumed':
      return {
        category,
        icon: ShieldCheck,
        title: 'Human Gate receipt consumed',
        detail: `${operationName(event.integrationName, actionName, integrationMap)} resumed with a valid approval receipt.`,
        chips: baseChips,
        sections: metadataSection(meta),
      }
    case 'approval.approved':
    case 'approval.rejected':
    case 'approval.canceled':
    case 'approval.expired':
      return {
        category,
        icon: event.type === 'approval.rejected' || event.type === 'approval.expired' ? AlertTriangle : ShieldCheck,
        title: `Human Gate ${event.type.split('.')[1]}`,
        detail: `${operationName(event.integrationName, actionName, integrationMap)} was ${event.type.split('.')[1]}.`,
        chips: baseChips,
        sections: metadataSection(meta),
      }
    case 'approval.policy.created':
    case 'approval.policy.updated':
    case 'approval.policy.deleted':
      return {
        category,
        icon: ShieldCheck,
        title: `Human Gate policy ${event.type.split('.')[2]}`,
        detail: `${stringMeta(meta, 'name') || 'Policy'} ${event.type.split('.')[2]}.`,
        chips: [...baseChips, ...(stringMeta(meta, 'decision') ? [{ label: humanize(stringMeta(meta, 'decision')), tone: 'muted' as const }] : [])],
        sections: metadataSection(meta),
      }
    case 'trigger.enabled':
    case 'trigger.disabled':
      return {
        category,
        icon: Zap,
        title: `Trigger ${event.type.split('.')[1]}`,
        detail: `${triggerName || 'Trigger'} on ${integrationName || event.integrationName || 'integration'} was ${event.type.split('.')[1]}.`,
        chips: [...baseChips, ...(stringMeta(meta, 'triggerType') ? [{ label: stringMeta(meta, 'triggerType')!, tone: 'muted' as const }] : [])],
        sections: metadataSection(meta),
      }
    case 'trigger.lifecycle': {
      const hookType = stringMeta(meta, 'hookType')
      return {
        category,
        icon: Zap,
        title: `Trigger ${hookType ? humanize(hookType).toLowerCase() : 'lifecycle'} hook`,
        detail: `${triggerName || 'Trigger'} ${event.status === 'error' ? 'failed' : 'completed'}${stringMeta(meta, 'via') ? ` via ${stringMeta(meta, 'via')}` : ''}.`,
        chips: [...baseChips, ...(hookType ? [{ label: hookType, tone: 'default' as const }] : [])],
        sections: metadataSection(meta),
      }
    }
    case 'trigger.fired':
    case 'trigger.polled': {
      const delivered = numberMeta(meta, 'deliveredCount')
      const received = numberMeta(meta, 'receivedCount')
      return {
        category,
        icon: Zap,
        title: event.type === 'trigger.polled' ? 'Polling trigger ran' : 'Webhook trigger fired',
        detail: `${triggerName || 'Trigger'} received ${plural(received ?? delivered ?? 0, 'item')} and delivered ${plural(delivered ?? 0, 'event')}.`,
        chips: [...baseChips, ...(numberMeta(meta, 'dedupedCount') ? [{ label: `${numberMeta(meta, 'dedupedCount')} deduped`, tone: 'muted' as const }] : [])],
        sections: metadataSection(meta),
      }
    }
    case 'trigger.renewed':
      return {
        category,
        icon: RefreshCw,
        title: 'Trigger renewed',
        detail: `${triggerName || 'Webhook trigger'} renewal ${event.status === 'error' ? 'failed' : 'completed'}.`,
        chips: baseChips,
        sections: metadataSection(meta),
      }
    case 'partial.created':
    case 'partial.updated':
    case 'partial.deleted':
    case 'partial.set_default': {
      const action = event.type === 'partial.set_default' ? 'default changed' : event.type.split('.')[1]
      return {
        category,
        icon: SlidersHorizontal,
        title: `Partial ${action}`,
        detail: `${stringMeta(meta, 'name') || 'Partial'} for ${operationName(event.integrationName, actionName || triggerName, integrationMap)}.`,
        chips: [...baseChips, ...(stringMeta(meta, 'scope') ? [{ label: humanize(stringMeta(meta, 'scope')), tone: 'muted' as const }] : [])],
        sections: metadataSection(meta),
      }
    }
    case 'connection.created':
    case 'connection.deleted':
      return {
        category,
        icon: Cable,
        title: `Connection ${event.type.split('.')[1]}`,
        detail: `${stringMeta(meta, 'displayName') || stringMeta(meta, 'externalId') || integrationName || 'Connection'} ${event.type.split('.')[1]}.`,
        chips: [...baseChips, ...(stringMeta(meta, 'scope') ? [{ label: humanize(stringMeta(meta, 'scope')), tone: 'muted' as const }] : [])],
        sections: metadataSection(meta),
      }
    case 'end_user.created':
    case 'end_user.deleted':
      return {
        category,
        icon: Users,
        title: `End user ${event.type.split('.')[1]}`,
        detail: `${stringMeta(meta, 'displayName') || stringMeta(meta, 'externalId') || 'End user'} ${event.type.split('.')[1]}.`,
        chips: baseChips,
        sections: metadataSection(meta),
      }
    case 'addon.purchased':
    case 'addon.canceled_scheduled':
    case 'addon.reactivated':
      return {
        category,
        icon: CreditCard,
        title: humanize(event.type),
        detail: `${stringMeta(meta, 'addonName') || stringMeta(meta, 'addonId') || 'Add-on'} updated for billing.`,
        chips: baseChips,
        sections: metadataSection(meta),
      }
    case 'subscription.canceled_scheduled':
    case 'subscription.reactivated':
      return {
        category,
        icon: CreditCard,
        title: humanize(event.type),
        detail: event.type.endsWith('reactivated') ? 'Subscription renewal was reactivated.' : 'Subscription cancellation was scheduled.',
        chips: baseChips,
        sections: metadataSection(meta),
      }
    case 'setup.template_applied':
      return {
        category,
        icon: Sparkles,
        title: 'Template applied',
        detail: `${stringMeta(meta, 'templateId') || 'Template'} created a workspace setup.`,
        chips: [...baseChips, ...(numberMeta(meta, 'toolCount') != null ? [{ label: `${numberMeta(meta, 'toolCount')} tools`, tone: 'muted' as const }] : [])],
        sections: metadataSection(meta),
      }
    default:
      return {
        category,
        icon,
        title: humanize(event.type),
        detail: event.integrationName ? `Event from ${integrationName || event.integrationName}.` : 'Platform event recorded.',
        chips: baseChips,
        sections: metadataSection(meta),
      }
  }
}

function StatusBadge({ status }: { status: string }) {
  const tone = statusTone(status)
  const isSuccess = tone === 'success'
  return (
    <Badge
      variant="outline"
      className={cn(
        'shrink-0 gap-1 text-[10px]',
        isSuccess
          ? 'border-green-500/30 text-green-600 dark:text-green-300'
          : tone === 'danger'
            ? 'border-red-500/30 text-red-600 dark:text-red-300'
            : 'border-amber-500/30 text-amber-600 dark:text-amber-300',
      )}
    >
      {isSuccess ? <CheckCircle2 className="size-3" /> : tone === 'danger' ? <XCircle className="size-3" /> : <AlertTriangle className="size-3" />}
      {isSuccess ? 'Succeeded' : tone === 'danger' ? 'Failed' : humanize(status)}
    </Badge>
  )
}

function ActivityPage() {
  const { mode } = useDashboardExperience()
  useLocation()
  const navigate = useNavigate()
  const searchParams = new URLSearchParams(window.location.search)
  const eventId = searchParams.get('eventId') || ''
  const requestId = searchParams.get('requestId') || ''
  const [typeFilter, setTypeFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState<ActivityCategory>('all')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [search, setSearch] = useState('')
  const activityScope = activityRouteCacheKey(eventId, requestId, typeFilter)
  const cachedSnapshot = useRef(readDashboardRouteCache<ActivityRouteSnapshot>(activityScope)).current
  const [loadedEvents, setEvents] = useState<ActivityEvent[]>(() => cachedSnapshot?.events ?? [])
  const [eventsScope, setEventsScope] = useState(activityScope)
  const [loadScope, setLoadScope] = useState(activityScope)
  const [integrationMap, setIntegrationMap] = useState<Map<string, IntegrationSummary>>(
    () => new Map((cachedSnapshot?.integrations ?? []).map(p => [p.name, p])),
  )
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [appDetailsError, setAppDetailsError] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const requestGeneration = useRef(0)
  const retryPending = useRef(false)
  const retryStatusRef = useRef<HTMLParagraphElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [retryStatus, setRetryStatus] = useState('')
  const events = eventsScope === activityScope ? loadedEvents : []
  const currentLoadError = loadScope === activityScope && loadError
  const currentAppDetailsError = loadScope === activityScope && appDetailsError
  const currentLoading = loadScope !== activityScope || loading
  const summaryUnavailable = events.length === 0 && (currentLoading || currentLoadError)

  const load = useCallback(() => {
    const request = ++requestGeneration.current
    setLoadError(false)
    setAppDetailsError(false)
    const cacheKey = activityRouteCacheKey(eventId, requestId, typeFilter)
    setLoadScope(cacheKey)
    const cached = readDashboardRouteCache<ActivityRouteSnapshot>(cacheKey)
    if (cached) {
      setEvents(cached.events)
      setEventsScope(cacheKey)
      setIntegrationMap(new Map(cached.integrations.map(p => [p.name, p])))
    } else {
      setLoading(true)
    }

    const params: Record<string, string | number> = { limit: 200 }
    if (eventId) params.eventId = eventId
    if (requestId) params.requestId = requestId
    if (typeFilter !== 'all') params.type = typeFilter

    Promise.allSettled([
      api.activity.list(params as any),
      api.integrations.summaries(),
    ])
      .then(([activityResult, integrationResult]) => {
        if (request !== requestGeneration.current) return
        if (activityResult.status === 'rejected') throw activityResult.reason
        if (integrationResult.status === 'rejected') setAppDetailsError(true)
        const snapshot: ActivityRouteSnapshot = {
          events: activityResult.value.events,
          integrations: integrationResult.status === 'fulfilled' ? integrationResult.value.integrations : cached?.integrations ?? [],
        }
        writeDashboardRouteCache(cacheKey, snapshot)
        setEvents(snapshot.events)
        setEventsScope(cacheKey)
        setIntegrationMap(new Map(snapshot.integrations.map(p => [p.name, p])))
        if (retryPending.current) { retryPending.current = false; setRetryStatus('Activity refreshed.') }
      })
      .catch(() => { if (request === requestGeneration.current) { setLoadError(true); if (retryPending.current) { retryPending.current = false; setRetryStatus('Activity could not refresh. Try again.') }; toast.error('Failed to load activity') } })
      .finally(() => { if (request === requestGeneration.current) setLoading(false) })
  }, [eventId, requestId, typeFilter])

  useEffect(() => { load(); return () => { requestGeneration.current += 1 } }, [load])

  useEffect(() => {
    if (!autoRefresh) return
    const interval = setInterval(load, 10000)
    return () => clearInterval(interval)
  }, [autoRefresh, load])

  const describedEvents = useMemo(() => events.map(event => ({
    event,
    descriptor: eventDescriptor(event, integrationMap),
    source: sourceFilterValue(event),
  })), [events, integrationMap])

  const groupCounts = useMemo(() => {
    const counts = new Map<ActivityCategory, number>()
    describedEvents.forEach(({ descriptor }) => {
      counts.set(descriptor.category, (counts.get(descriptor.category) || 0) + 1)
    })
    return counts
  }, [describedEvents])

  const filteredEvents = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return describedEvents.filter(({ event, descriptor, source }) => {
      if (categoryFilter !== 'all' && descriptor.category !== categoryFilter) return false
      if (sourceFilter !== 'all' && source !== sourceFilter) return false
      if (statusFilter !== 'all' && event.status !== statusFilter) return false
      if (!needle) return true
      const blob = [
        event.type,
        event.integrationName,
        event.actionName,
        event.triggerName,
        descriptor.title,
        descriptor.detail,
        JSON.stringify(event.metadata || {}),
      ].join(' ').toLowerCase()
      return blob.includes(needle)
    })
  }, [categoryFilter, describedEvents, search, sourceFilter, statusFilter])

  function showAllActivity() {
    retryPending.current = false; setRetryStatus('')
    setTypeFilter('all'); setCategoryFilter('all'); setSourceFilter('all'); setStatusFilter('all'); setSearch('')
    const params = new URLSearchParams(window.location.search)
    params.delete('eventId')
    params.delete('requestId')
    void navigate({ to: '/activity', search: params, replace: true })
    searchRef.current?.focus()
  }

  function retryActivity() {
    retryPending.current = true
    setRetryStatus('Checking activity…')
    retryStatusRef.current?.focus()
    load()
  }

  const errorCount = describedEvents.filter(({ event }) => event.status === 'error').length
  const mcpCodeActions = describedEvents.reduce((count, { event }) => {
    if (event.type !== 'mcp.code_executed') return count
    const meta = metadataFor(event)
    return count + (numberMeta(meta, 'actionCount') ?? codeActions(meta).length)
  }, 0)
  const approvalCount = describedEvents.filter(({ descriptor }) => descriptor.category === 'human-gates').length
  const searchControl = <div className="relative">
    <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
    <Input ref={searchRef} value={search} onChange={event => setSearch(event.target.value)} placeholder="Search activity" className="pl-9" aria-label="Search activity" />
  </div>
  const typeControl = <Select value={typeFilter} onValueChange={setTypeFilter}>
    <SelectTrigger aria-label="Event type"><SelectValue placeholder="Event type" /></SelectTrigger>
    <SelectContent>{EVENT_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
  </Select>
  const sourceControl = <Select value={sourceFilter} onValueChange={setSourceFilter}>
    <SelectTrigger aria-label="Source"><SelectValue placeholder="Source" /></SelectTrigger>
    <SelectContent>{SOURCE_FILTERS.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
  </Select>
  const statusControl = <Select value={statusFilter} onValueChange={setStatusFilter}>
    <SelectTrigger aria-label="Status"><SelectValue placeholder="Status" /></SelectTrigger>
    <SelectContent>{STATUS_FILTERS.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
  </Select>

  return (
    <div>
      <PageHeader title={mode === 'my-ai' ? 'Activity' : 'Logs & activity'} description={mode === 'my-ai' ? 'See app and AI tool activity across this Project.' : 'Review tool calls, connections, approvals, and other project events.'} icon={ActivityIcon}>
        <Button
          variant={autoRefresh ? 'default' : 'outline'}
          size="sm"
          onClick={() => setAutoRefresh(!autoRefresh)}
        >
          <RefreshCw className={cn('mr-1.5 size-3.5', autoRefresh && 'animate-spin')} />
          {autoRefresh ? 'Live' : 'Auto-refresh'}
        </Button>
      </PageHeader>

      {mode === 'platform' && <div className="mb-4 space-y-2">
        <div className="grid gap-3 sm:grid-cols-3">
          <SummaryMetric icon={ActivityIcon} label="Events" value={summaryUnavailable ? '—' : describedEvents.length.toLocaleString()} />
          <SummaryMetric icon={Code2} label="Code actions" value={summaryUnavailable ? '—' : mcpCodeActions.toLocaleString()} />
          <SummaryMetric icon={ShieldCheck} label="Human Gates" value={summaryUnavailable ? '—' : approvalCount.toLocaleString()} detail={errorCount ? `${errorCount} errors` : undefined} />
        </div>
        <p className="text-xs text-muted-foreground">Counts include up to 200 loaded events, before search, category, source, and status filters.</p>
      </div>}

      {(eventId || requestId) && <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm"><p>{eventId ? 'Showing the selected event.' : 'Showing activity for the selected test. An event may take a moment to appear.'}</p><Button variant="outline" size="sm" onClick={showAllActivity}>Show all activity</Button></div>}
      <p ref={retryStatusRef} tabIndex={-1} role="status" aria-label="Activity refresh status" aria-atomic="true" className="rounded text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{retryStatus}</p>
      {currentAppDetailsError && !currentLoadError && <p role="status" className="mb-4 text-sm text-muted-foreground">Some app names and logos could not refresh. Activity is still available. <button type="button" className="text-primary underline underline-offset-4" onClick={retryActivity}>Try again</button></p>}
      {currentLoadError && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm"><p>{events.length ? 'Activity could not refresh. Previously loaded results may be out of date.' : 'Activity could not load. Try again.'}</p><Button variant="outline" size="sm" onClick={retryActivity}>Try again</Button></div>}
      <div className="mb-4 space-y-3">
        <div className="flex flex-wrap gap-1 rounded-md border bg-muted/30 p-1">
          {EVENT_GROUPS.map(group => (
            <button
              key={group.value}
              type="button"
              aria-pressed={categoryFilter === group.value}
              onClick={() => setCategoryFilter(group.value)}
              className={cn(
                'rounded px-2.5 py-1.5 text-xs font-medium transition-colors',
                categoryFilter === group.value
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-background/70 hover:text-foreground',
              )}
            >
              {mode === 'my-ai' ? PERSONAL_GROUP_LABELS[group.value] : group.label}
              {group.value !== 'all' && groupCounts.get(group.value) ? (
                <span className="ml-1 text-[10px] text-muted-foreground">{groupCounts.get(group.value)}</span>
              ) : null}
            </button>
          ))}
        </div>

        {mode === 'my-ai' ? <>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px]">{searchControl}{statusControl}</div>
          <details className="text-sm">
            <summary className="w-fit cursor-pointer rounded py-1 text-muted-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">More filters{typeFilter !== 'all' || sourceFilter !== 'all' ? ' (active)' : ''}</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">{typeControl}{sourceControl}</div>
          </details>
        </> : <div className="grid gap-2 md:grid-cols-[minmax(220px,1fr)_180px_180px_180px]">{searchControl}{typeControl}{sourceControl}{statusControl}</div>}
      </div>

      {currentLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 9 }).map((_, i) => (
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      ) : currentLoadError && events.length === 0 ? (
        <EmptyState icon={ActivityIcon} title="Activity is unavailable" description="Try refreshing to see your recent events." />
      ) : events.length === 0 && (typeFilter !== 'all' || eventId || requestId) ? (
        <div className="space-y-3 text-center"><EmptyState icon={Search} title="No matching activity" description={eventId || requestId ? 'The event may not have been recorded, may have expired, or may take a moment to appear.' : 'Try a different event type.'} /><div className="flex flex-wrap justify-center gap-2">{(eventId || requestId) && <Button variant="outline" onClick={retryActivity}>Try again</Button>}<Button variant="outline" onClick={showAllActivity}>Show all activity</Button></div></div>
      ) : events.length === 0 ? (
        <div className="space-y-3 text-center"><EmptyState
          icon={ActivityIcon}
          title="No activity yet"
          description={mode === 'my-ai' ? 'App and AI tool activity in this Project will appear here after use.' : 'Project events appear here after tool calls, connections, and other activity.'}
        /><Button asChild variant="outline"><Link to={mode === 'my-ai' ? '/apps' : '/playground'}>{mode === 'my-ai' ? 'Browse apps' : 'Open Testing'}</Link></Button></div>
      ) : filteredEvents.length === 0 ? (
        <div className="space-y-3 text-center"><EmptyState
          icon={Search}
          title="No matching activity"
          description="Adjust the filters or search query to widen the activity feed."
        /><Button variant="outline" onClick={showAllActivity}>Clear filters</Button></div>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-background">
          {filteredEvents.map(({ event, descriptor }) => {
            const integ = event.integrationName ? integrationMap.get(event.integrationName) : null
            const isExpanded = expandedId === event.id
            const hasDetails = !!descriptor.sections
            const Icon = descriptor.icon
            const isAction = event.type === 'action.executed' || (event.type === 'mcp.tool_called' && Boolean(event.actionName))
            const isAiRequest = event.type === 'mcp.code_executed'
            const personalTitle = isAction ? humanize(event.actionName) : isAiRequest ? 'AI tool request' : descriptor.title.replace(/Human Gate/g, 'Approval')
            const personalDetail = isAction
              ? `${integ?.displayName || event.integrationName || 'App'} · ${event.status === 'error' ? 'The request did not complete. Review details before retrying.' : event.status === 'success' ? 'The request completed.' : 'Review the status and details.'}`
              : isAiRequest
                ? `${event.status === 'error' ? 'The request did not complete. Review details before retrying.' : event.status === 'success' ? 'The request completed.' : 'Review the status and details.'} ${codeActions(metadataFor(event)).length ? `${plural(codeActions(metadataFor(event)).length, 'tool action')} recorded.` : ''}`
                : descriptor.detail

            return (
              <div key={event.id} className="border-b last:border-b-0">
                <button
                  type="button"
                  className="w-full px-4 py-3 text-left transition-colors hover:bg-muted/30"
                  aria-expanded={hasDetails ? isExpanded : undefined}
                  disabled={!hasDetails}
                  onClick={() => hasDetails && setExpandedId(isExpanded ? null : event.id)}
                >
                  <div className="flex flex-wrap items-start gap-3">
                    {integ?.logoUrl ? (
                      <img
                        src={integ.logoUrl}
                        alt=""
                        className="mt-0.5 size-8 rounded-md border border-border/60 bg-background object-contain p-0.5"
                      />
                    ) : (
                      <div className="mt-0.5 flex size-8 items-center justify-center rounded-md bg-muted">
                        <Icon className="size-4 text-muted-foreground" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{mode === 'my-ai' ? personalTitle : descriptor.title}</span>
                        {mode === 'platform' && <span className="text-xs text-muted-foreground">{EVENT_TYPES.find(type => type.value === event.type)?.label || event.type}</span>}
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">{mode === 'my-ai' ? personalDetail : descriptor.detail}</p>
                      {mode === 'platform' && <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {descriptor.chips.map((chip, index) => (
                          <span key={`${chip.label}:${index}`} className={cn('rounded-md border px-2 py-0.5 text-[11px] font-medium', chipClass(chip.tone))}>
                            {chip.label}
                          </span>
                        ))}
                      </div>}
                    </div>
                    <div className="flex w-full shrink-0 items-center gap-2 pl-11 sm:w-auto sm:pl-0">
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock className="size-3" />
                        {formatRelativeDate(event.createdAt)}
                      </span>
                      <StatusBadge status={event.status} />
                      {hasDetails && (
                        isExpanded
                          ? <ChevronDown className="size-4 text-muted-foreground" />
                          : <ChevronRight className="size-4 text-muted-foreground" />
                      )}
                    </div>
                  </div>
                </button>
                {isExpanded && descriptor.sections && (
                  <div className="border-t bg-muted/20 px-4 py-4">
                    {descriptor.sections}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function SummaryMetric({ icon: Icon, label, value, detail }: { icon: LucideIcon; label: string; value: string; detail?: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-background px-4 py-3">
      <div className="flex size-9 items-center justify-center rounded-md bg-muted">
        <Icon className="size-4 text-muted-foreground" />
      </div>
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <div className="flex items-baseline gap-2">
          <p className="text-lg font-semibold leading-none">{value}</p>
          {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
        </div>
      </div>
    </div>
  )
}
