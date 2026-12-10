import {
  AlertTriangle,
  Braces,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  Database,
  Globe2,
  KeyRound,
  ShieldAlert,
  Webhook,
  XCircle,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { ApprovalCodeRunPreview, ApprovalRequest, ApprovalWebhookDelivery, Integration, Workspace } from '@/lib/api'
import { cn, copyToClipboard, formatRelativeDate } from '@/lib/utils'
import { toast } from 'sonner'

type ApprovalIntegration = Pick<Integration, 'name' | 'displayName' | 'logoUrl'>

const STATUS_LABELS: Record<ApprovalRequest['status'], string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  expired: 'Expired',
  canceled: 'Canceled',
  consumed: 'Consumed',
}

const STATUS_STYLES: Record<ApprovalRequest['status'], string> = {
  pending: 'border-amber-500/40 text-amber-600 bg-amber-500/10',
  approved: 'border-emerald-500/40 text-emerald-600 bg-emerald-500/10',
  rejected: 'border-red-500/40 text-red-600 bg-red-500/10',
  expired: 'border-muted-foreground/30 text-muted-foreground bg-muted',
  canceled: 'border-muted-foreground/30 text-muted-foreground bg-muted',
  consumed: 'border-primary/30 text-primary bg-primary/10',
}

const REDACTED = '[REDACTED]'
const SENSITIVE_KEY_RE = /(^|[_-])(password|passcode|secret|token|authorization|cookie|credential|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|oauth[_-]?token|session[_-]?token|id[_-]?token|private[_-]?key|client[_-]?secret|bearer)($|[_-])/i
const SENSITIVE_STRING_PATTERNS: RegExp[] = [
  /(authorization\s*:\s*(?:bearer|basic)\s+)[a-z0-9._~+/=-]{8,}/gi,
  /(\bbearer\s+)[a-z0-9._~+/=-]{12,}/gi,
  /([?&](?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|token|secret|client_secret|password)=)[^&\s]+/gi,
  /((?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|secret|client_secret|password)\s*[:=]\s*)["']?[^"',&\s;}]+/gi,
]

export function ApprovalStatusBadge({ status }: { status: ApprovalRequest['status'] }) {
  return (
    <Badge variant="outline" className={cn('text-xs', STATUS_STYLES[status])}>
      {STATUS_LABELS[status]}
    </Badge>
  )
}

export function sourceLabel(source: ApprovalRequest['source']) {
  const labels: Record<ApprovalRequest['source'], string> = {
    rest: 'REST API',
    sdk: 'SDK',
    mcp_tools: 'MCP tools',
    mcp_code: 'MCP Code Mode',
    playground: 'Playground',
    trigger: 'Trigger',
  }
  return labels[source]
}

export function approvalTitle(approval: ApprovalRequest, integration?: ApprovalIntegration) {
  const codeRunPreview = getCodeRunPreview(approval)
  if (codeRunPreview) return `${codeRunPreview.serverName || 'Code Mode'} · batch run`
  const integrationName = integration?.displayName || approval.integrationAlias || approval.integrationName
  return `${integrationName} · ${approval.actionName}`
}

export function ApprovalDetailPanel({
  approval,
  integration,
  workspace,
  reason,
  deciding,
  onReasonChange,
  onApprove,
  onReject,
  onCancel,
}: {
  approval: ApprovalRequest
  integration?: ApprovalIntegration
  workspace?: Workspace
  reason: string
  deciding?: boolean
  onReasonChange: (value: string) => void
  onApprove?: () => void
  onReject?: () => void
  onCancel?: () => void
}) {
  const expiresAt = new Date(approval.expiresAt)
  const expired = expiresAt.getTime() <= Date.now()
  const canDecide = approval.status === 'pending' && !expired && approval.reviewAccess?.canDecide === true
  const displayPreview = redactPreviewForDisplay(getPreviewValue(approval))
  const codeRunPreview = getCodeRunPreview(approval)
  const redactedPaths = mergeRedactedPaths(
    approval.redactedPaths?.length
      ? approval.redactedPaths
      : getPreviewRedactedPaths(approval),
    displayPreview.redactedPaths,
  )

  return (
    <div className="space-y-5">
      <div className="rounded-lg border p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <ApprovalStatusBadge status={approval.status} />
              <Badge variant="secondary" className="text-xs">{sourceLabel(approval.source)}</Badge>
              {approval.mcpMode && (
                <Badge variant="outline" className="text-xs">
                  {approval.mcpMode === 'CODE' ? 'MCP Code Mode' : 'MCP Tool Mode'}
                </Badge>
              )}
            </div>
            <h2 className="truncate text-base font-semibold">{approvalTitle(approval, integration)}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {workspace?.name || 'Project-wide'} · requested {formatRelativeDate(approval.createdAt)}
            </p>
          </div>
          <div className="text-left sm:text-right">
            <p className="text-xs text-muted-foreground">Expires</p>
            <p className={cn('text-sm font-medium', expired && approval.status === 'pending' && 'text-amber-600')}>
              {formatRelativeDate(approval.expiresAt)}
            </p>
          </div>
        </div>
      </div>

      {approval.status === 'pending' && !canDecide && (
        <div role="status" className="rounded-lg border p-4 text-sm text-muted-foreground">
          {expired ? 'The review window ended. Refresh this request to confirm its final status.' : approval.reviewAccess?.reason || 'Checking reviewer access before a decision is available...'}
        </div>
      )}
      {approval.status !== 'pending' && (
        <div role="status" className="rounded-lg border p-4">
          <p className="text-sm font-medium">{approval.status === 'approved' ? 'Approved, awaiting execution' : approval.status === 'consumed' ? 'Approval used' : approval.status === 'expired' ? 'Approval expired' : approval.status === 'canceled' ? 'Request canceled' : 'Request rejected'}</p>
          <p className="mt-1 text-sm text-muted-foreground">{approval.status === 'approved'
            ? 'Return to your AI client or application to resume this exact request. Approving here does not execute the action.'
            : approval.status === 'consumed' ? 'This permission was used. Check the execution result in your client or Activity before retrying.'
              : approval.status === 'expired' ? 'This permission is no longer valid. Your client can create a new request if the action is still needed.'
                : 'This request does not authorize execution. Review the reason or approval rule before asking again.'}</p>
        </div>
      )}

      {canDecide && (
        <div className="rounded-lg border bg-card p-4">
          <div className="mb-3 flex items-center gap-2">
            <ShieldAlert className="size-4 text-primary" />
            <h3 className="text-sm font-semibold">Decision</h3>
          </div>
          <Textarea
            value={reason}
            onChange={event => onReasonChange(event.target.value)}
            placeholder="Add a short approval note or rejection reason"
            className="min-h-20"
          />
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:justify-end">
            {onCancel && (
              <Button variant="outline" onClick={onCancel} disabled={deciding}>
                Cancel request
              </Button>
            )}
            {onReject && (
              <Button variant="destructive" onClick={onReject} disabled={deciding}>
                <XCircle className="mr-2 size-4" />
                Reject
              </Button>
            )}
            {onApprove && (
              <Button onClick={onApprove} disabled={deciding || expired}>
                <CheckCircle2 className="mr-2 size-4" />
                Approve
              </Button>
            )}
          </div>
          {expired && (
            <p className="mt-2 text-xs text-amber-600">This request is past its expiry and cannot be approved.</p>
          )}
        </div>
      )}

      <section className="rounded-lg border">
        <div className="border-b px-4 py-3">
          <h3 className="text-sm font-semibold">Execution context</h3>
        </div>
        <dl className="grid gap-px bg-border text-sm sm:grid-cols-2">
          <ContextItem label="App" value={integration?.displayName || approval.integrationName} />
          <ContextItem label="Alias" value={approval.integrationAlias || 'Default'} />
          <ContextItem label="Action" value={approval.actionName} />
          <ContextItem label="Connection" value={approval.connectionScopeSummary || approval.connectionStrategy || 'Not specified'} />
          <ContextItem label="End user" value={approval.endUserId || 'Not bound'} />
          <ContextItem label="Requester" value={approval.requestedByType || 'Unknown'} />
          <ContextItem label="Idempotency key" value={approval.idempotencyKey || 'Not provided'} copyable={!!approval.idempotencyKey} />
          <ContextItem label="Approval ID" value={approval.id} copyable />
        </dl>
      </section>

      {codeRunPreview && (
        <CodeRunApprovalSection preview={codeRunPreview} />
      )}

      {(approval.riskReasons?.length > 0 || approval.riskCategory || approval.riskScore != null) && (
        <section className="rounded-lg border">
          <div className="flex items-center gap-2 border-b px-4 py-3">
            <AlertTriangle className="size-4 text-amber-600" />
            <h3 className="text-sm font-semibold">Risk signal</h3>
          </div>
          <div className="space-y-3 p-4">
            <div className="flex flex-wrap gap-2">
              {approval.riskCategory && <Badge variant="secondary">{approval.riskCategory}</Badge>}
              {approval.riskScore != null && <Badge variant="outline">Score {approval.riskScore}</Badge>}
              {approval.partialIds.length > 0 && <Badge variant="outline">{approval.partialIds.length} saved input set{approval.partialIds.length === 1 ? '' : 's'} applied</Badge>}
              {approval.enforcedKeys.length > 0 && <Badge variant="outline">{approval.enforcedKeys.length} enforced keys</Badge>}
            </div>
            {approval.riskReasons.length > 0 && (
              <ul className="space-y-1 text-sm text-muted-foreground">
                {approval.riskReasons.map(reasonItem => (
                  <li key={reasonItem} className="flex gap-2">
                    <span className="mt-2 size-1 rounded-full bg-muted-foreground/60" />
                    <span>{reasonItem}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      <section className="rounded-lg border">
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold">Redacted input preview</h3>
            <p className="text-xs text-muted-foreground">Secrets and locked saved input values stay out of the review UI.</p>
          </div>
          {redactedPaths.length > 0 && (
            <Badge variant="outline" className="text-xs">{redactedPaths.length} redacted</Badge>
          )}
        </div>
        <div className="p-4">
          <pre className="max-h-80 overflow-auto rounded-md bg-muted/50 p-3 text-xs">
            {JSON.stringify(displayPreview.value ?? {}, null, 2)}
          </pre>
          {redactedPaths.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {redactedPaths.map(path => (
                <Badge key={path} variant="secondary" className="text-[11px]">{path}</Badge>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="rounded-lg border p-4">
        <div className="mb-3 flex items-center gap-2">
          <Clock className="size-4 text-muted-foreground" />
          <h3 className="text-sm font-semibold">Retry contract</h3>
        </div>
        <div className="space-y-2 text-sm text-muted-foreground">
          {codeRunPreview ? (
            <p>After approval, the agent should call <code className="rounded bg-muted px-1 py-0.5">weavz_execute</code> with only this approval ID. The stored code is resumed once and later reads return the cached result.</p>
          ) : (
            <p>After approval, retry the same request with the same input and idempotency key.</p>
          )}
          <div className="flex flex-wrap gap-2">
            {codeRunPreview && (
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  const copied = await copyToClipboard(JSON.stringify({ approvalId: approval.id }))
                  toast[copied ? 'success' : 'error'](copied ? 'Approval argument copied' : 'Copy failed')
                }}
              >
                <Code2 className="mr-2 size-3.5" />
                Copy approval arg
              </Button>
            )}
            {approval.idempotencyKey && (
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  const copied = await copyToClipboard(approval.idempotencyKey || '')
                  toast[copied ? 'success' : 'error'](copied ? 'Idempotency key copied' : 'Copy failed')
                }}
              >
                <KeyRound className="mr-2 size-3.5" />
                Copy key
              </Button>
            )}
            {approval.approvalUrl && (
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  const copied = await copyToClipboard(approval.approvalUrl || '')
                  toast[copied ? 'success' : 'error'](copied ? 'Approval link copied' : 'Copy failed')
                }}
              >
                <Copy className="mr-2 size-3.5" />
                Copy link
              </Button>
            )}
          </div>
        </div>
      </section>

      <ApprovalWebhookSection deliveries={approval.webhookDeliveries} approverSpec={approval.approverSpec} />
    </div>
  )
}

function CodeRunApprovalSection({ preview }: { preview: ApprovalCodeRunPreview }) {
  const predictedTools = Array.isArray(preview.predictedTools) ? preview.predictedTools : []
  const approvalRequiredTools = Array.isArray(preview.approvalRequiredTools) ? preview.approvalRequiredTools : []
  const approvalGroups = Array.isArray(preview.approvalGroups) ? preview.approvalGroups : []
  const availableApps = Array.isArray(preview.availableApps) ? preview.availableApps : []
  const externalDomains = Array.isArray(preview.externalDomains) ? preview.externalDomains : []
  const storageIndicators = Array.isArray(preview.storageIndicators) ? preview.storageIndicators : []
  const impactSummary = Array.isArray(preview.impactSummary) ? preview.impactSummary : []
  const dynamicSignals = Array.isArray(preview.dynamicSignals) ? preview.dynamicSignals : []
  const limitations = Array.isArray(preview.limitations) ? preview.limitations : []

  return (
    <section className="rounded-lg border">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <Braces className="size-4 text-primary" />
        <div>
          <h3 className="text-sm font-semibold">Code Mode batch approval</h3>
          <p className="text-xs text-muted-foreground">One human decision covers this exact stored run and its enabled tool surface.</p>
        </div>
      </div>
      <div className="space-y-4 p-4">
        <div className="rounded-md bg-muted/45 p-3 text-sm">
          <p className="font-medium">{preview.intentSummary || 'Review one MCP Code Mode run.'}</p>
          {impactSummary.length > 0 && (
            <ul className="mt-2 space-y-1 text-muted-foreground">
              {impactSummary.map(item => (
                <li key={item} className="flex gap-2">
                  <span className="mt-2 size-1 rounded-full bg-muted-foreground/60" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <CodeRunMetric icon={Code2} label="Predicted calls" value={`${predictedTools.length || 'Dynamic'}`} />
          <CodeRunMetric icon={Database} label="Approval decisions" value={`${approvalGroups.length || (approvalRequiredTools.length ? 1 : 'Rule review')}`} />
          <CodeRunMetric icon={Globe2} label="External domains" value={`${externalDomains.length}`} />
        </div>

        {approvalGroups.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Approval decisions</p>
            <div className="space-y-2">
              {approvalGroups.map(group => (
                <div key={group.approvalPolicyId} className="rounded-md border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="text-[11px]">{approvalAccessModeLabel(group.approvalAccessMode)}</Badge>
                    <span className="text-sm font-medium">{group.approvalPolicyName}</span>
                    <span className="text-xs text-muted-foreground">{group.tools.length} gated call{group.tools.length === 1 ? '' : 's'}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {group.tools.map(tool => (
                      <Badge key={`${group.approvalPolicyId}.${tool.integrationAlias}.${tool.actionName}`} variant="secondary" className="font-mono text-[11px]">
                        {tool.integrationAlias}.{tool.actionName}
                      </Badge>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {approvalRequiredTools.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Approval covers</p>
            <div className="flex flex-wrap gap-2">
              {approvalRequiredTools.map(tool => (
                <Badge key={`${tool.integrationAlias}.${tool.actionName}.${tool.approvalPolicyId || ''}`} variant="default" className="font-mono text-[11px]">
                  {tool.integrationAlias}.{tool.actionName}
                  {tool.approvalPolicyName ? ` · ${tool.approvalPolicyName}` : ''}
                </Badge>
              ))}
            </div>
          </div>
        )}

        {dynamicSignals.length > 0 && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
            <div className="mb-2 flex items-center gap-2">
              <ShieldAlert className="size-3.5 text-amber-600" />
              <p className="text-xs font-medium uppercase tracking-wide text-amber-700 dark:text-amber-300">Dynamic tool access</p>
            </div>
            <ul className="space-y-1 text-sm text-amber-800 dark:text-amber-200">
              {dynamicSignals.map(signal => <li key={signal}>{signal}</li>)}
            </ul>
          </div>
        )}

        {predictedTools.length > 0 ? (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Likely action sequence</p>
            <div className="flex flex-wrap gap-2">
              {predictedTools.map(tool => (
                <Badge key={`${tool.integrationAlias}.${tool.actionName}`} variant="secondary" className="font-mono text-[11px]">
                  {tool.integrationAlias}.{tool.actionName}
                </Badge>
              ))}
            </div>
          </div>
        ) : availableApps.length > 0 && (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Callable app surface</p>
            <div className="flex flex-wrap gap-2">
              {availableApps.slice(0, 12).map(app => (
                <Badge key={app.integrationAlias} variant="outline" className="text-[11px]">
                  {app.integrationAlias} · {app.actionCount} tools
                </Badge>
              ))}
              {availableApps.length > 12 && <Badge variant="outline" className="text-[11px]">+{availableApps.length - 12} more</Badge>}
            </div>
          </div>
        )}

        {(externalDomains.length > 0 || storageIndicators.length > 0) && (
          <div className="grid gap-3 md:grid-cols-2">
            {externalDomains.length > 0 && (
              <div className="rounded-md border p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">External domains</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {externalDomains.map(domain => <Badge key={domain} variant="outline" className="text-[11px]">{domain}</Badge>)}
                </div>
              </div>
            )}
            {storageIndicators.length > 0 && (
              <div className="rounded-md border p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Persistence signals</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {storageIndicators.map(indicator => <Badge key={indicator} variant="outline" className="text-[11px]">{indicator}</Badge>)}
                </div>
              </div>
            )}
          </div>
        )}

        {(preview.codeHash || preview.toolSurfaceHash || limitations.length > 0) && (
          <div className="space-y-2 rounded-md border p-3 text-xs text-muted-foreground">
            {preview.codeHash && <p><span className="font-medium text-foreground">Code hash:</span> <code className="break-all">{preview.codeHash}</code></p>}
            {preview.toolSurfaceHash && <p><span className="font-medium text-foreground">Tool surface:</span> <code className="break-all">{preview.toolSurfaceHash}</code></p>}
            {limitations.map(item => <p key={item}>{item}</p>)}
          </div>
        )}
      </div>
    </section>
  )
}

function approvalAccessModeLabel(value: unknown): string {
  switch (value) {
    case 'dashboard_only':
      return 'Dashboard only'
    case 'hosted_link_only':
      return 'Hosted link only'
    default:
      return 'Dashboard + hosted link'
  }
}

function CodeRunMetric({ icon: Icon, label, value }: { icon: typeof Code2; label: string; value: string }) {
  return (
    <div className="rounded-md border p-3">
      <div className="mb-2 flex items-center gap-2 text-muted-foreground">
        <Icon className="size-3.5" />
        <span className="text-xs">{label}</span>
      </div>
      <p className="text-lg font-semibold">{value}</p>
    </div>
  )
}

function ApprovalWebhookSection({
  deliveries,
  approverSpec,
}: {
  deliveries?: ApprovalWebhookDelivery[]
  approverSpec: ApprovalRequest['approverSpec']
}) {
  const webhookApprovers = Array.isArray(approverSpec)
    ? approverSpec.filter(approver => approver.type === 'webhook')
    : []
  const hasDeliveries = Array.isArray(deliveries) && deliveries.length > 0

  if (!hasDeliveries && webhookApprovers.length === 0) {
    return (
      <section className="rounded-lg border p-4">
        <div className="flex items-center gap-2">
          <Webhook className="size-4 text-muted-foreground" />
          <div>
            <h3 className="text-sm font-semibold">Notifications</h3>
            <p className="text-sm text-muted-foreground">No webhook approver is configured for this rule. Reviewers use the dashboard inbox or approval link.</p>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className="rounded-lg border">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <Webhook className="size-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold">Notification delivery</h3>
      </div>
      <div className="space-y-2 p-4">
        {hasDeliveries ? deliveries.map(delivery => (
          <div key={delivery.id} className="flex flex-col gap-2 rounded-md border p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-medium">{delivery.eventType}</p>
              <p className="truncate text-xs text-muted-foreground">{delivery.callbackUrl}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={delivery.status === 'success' ? 'secondary' : 'outline'} className="text-xs">{delivery.status}</Badge>
              {delivery.httpStatus && <Badge variant="outline" className="text-xs">HTTP {delivery.httpStatus}</Badge>}
              <span className="text-xs text-muted-foreground">{delivery.deliveredAt ? formatRelativeDate(delivery.deliveredAt) : formatRelativeDate(delivery.createdAt)}</span>
            </div>
          </div>
        )) : (
          <p className="text-sm text-muted-foreground">Webhook approvers are configured. Delivery records will appear after the lifecycle event is sent.</p>
        )}
      </div>
    </section>
  )
}

function ContextItem({ label, value, copyable }: { label: string; value: string; copyable?: boolean }) {
  return (
    <div className="bg-background p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 flex items-center gap-2 break-all font-medium">
        <span>{value}</span>
        {copyable && value && (
          <button
            type="button"
            className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            onClick={async () => {
              const copied = await copyToClipboard(value)
              toast[copied ? 'success' : 'error'](copied ? 'Copied' : 'Copy failed')
            }}
            aria-label={`Copy ${label}`}
          >
            <Copy className="size-3.5" />
          </button>
        )}
      </dd>
    </div>
  )
}

function getPreviewValue(approval: ApprovalRequest) {
  const preview = approval.inputPreview
  if (!preview || typeof preview !== 'object' || Array.isArray(preview)) return preview
  if ('json' in preview) return (preview as { json?: unknown }).json
  return preview
}

function getCodeRunPreview(approval: ApprovalRequest): ApprovalCodeRunPreview | null {
  const value = getPreviewValue(approval)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (record.type !== 'mcp_code_batch_run') return null
  return record as unknown as ApprovalCodeRunPreview
}

function getPreviewRedactedPaths(approval: ApprovalRequest) {
  const preview = approval.inputPreview
  if (!preview || typeof preview !== 'object' || Array.isArray(preview)) return []
  const paths = (preview as { redactedPaths?: unknown }).redactedPaths
  return Array.isArray(paths) ? paths.filter((path): path is string => typeof path === 'string') : []
}

function normalizeSensitiveKey(key: string) {
  return key
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s.]+/g, '_')
    .replace(/-+/g, '_')
    .toLowerCase()
}

function shouldRedactDisplayKey(key: string) {
  return SENSITIVE_KEY_RE.test(normalizeSensitiveKey(key))
}

function redactDisplayString(value: string) {
  let redacted = false
  let result = value
  for (const pattern of SENSITIVE_STRING_PATTERNS) {
    result = result.replace(pattern, (_match, prefix: string) => {
      redacted = true
      return `${prefix}${REDACTED}`
    })
  }
  return { value: result, redacted }
}

function redactPreviewForDisplay(value: unknown, path = ''): { value: unknown; redactedPaths: string[] } {
  const redactedPaths = new Set<string>()

  function visit(current: unknown, currentPath: string): unknown {
    if (current === null || typeof current === 'number' || typeof current === 'boolean') return current
    if (current === undefined) return null
    if (typeof current === 'string') {
      const redacted = redactDisplayString(current)
      if (redacted.redacted && currentPath) redactedPaths.add(currentPath)
      return redacted.value
    }
    if (Array.isArray(current)) {
      return current.map((item, index) => visit(item, `${currentPath}[${index}]`))
    }
    if (typeof current === 'object') {
      const output: Record<string, unknown> = {}
      for (const [key, child] of Object.entries(current as Record<string, unknown>)) {
        const childPath = currentPath ? `${currentPath}.${key}` : key
        if (shouldRedactDisplayKey(key)) {
          output[key] = REDACTED
          redactedPaths.add(childPath)
        } else {
          output[key] = visit(child, childPath)
        }
      }
      return output
    }
    return String(current)
  }

  return { value: visit(value, path), redactedPaths: [...redactedPaths].sort() }
}

function mergeRedactedPaths(primary: string[], defensive: string[]) {
  return [...new Set([...primary, ...defensive])].sort()
}
