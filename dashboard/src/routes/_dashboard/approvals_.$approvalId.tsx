import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { ApprovalDetailPanel } from '@/components/approvals/approval-detail-panel'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  api,
  ApiError,
  type ApprovalRequest,
  type IntegrationSummary,
  type Workspace,
} from '@/lib/api'
import { workspaceSearch } from '@/lib/workspace-url'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'

export const Route = createFileRoute('/_dashboard/approvals_/$approvalId')({
  component: ApprovalDetailPage,
})

interface ApprovalDetailSnapshot {
  approval: ApprovalRequest
  workspaces: Workspace[]
  integrations: IntegrationSummary[]
}

function approvalDetailCacheKey(approvalId: string) {
  return `approvals:detail:${approvalId}`
}

function ApprovalDetailPage() {
  const { approvalId } = Route.useParams()
  const [approval, setApproval] = useState<ApprovalRequest | null>(null)
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [integrations, setIntegrations] = useState<IntegrationSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [confirmedId, setConfirmedId] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [deciding, setDeciding] = useState(false)
  const requestId = useRef(0)
  const routeId = useRef(approvalId)
  routeId.current = approvalId

  const refresh = useCallback(async () => {
    const generation = ++requestId.current
    try {
      const data = await api.approvals.get(approvalId)
      if (generation !== requestId.current || routeId.current !== approvalId) return
      setApproval(data.approval)
      setConfirmedId(approvalId)
      setLoadError(null)
    } catch (error) {
      if (generation !== requestId.current || routeId.current !== approvalId) return
      setConfirmedId(null)
      setLoadError(error instanceof ApiError ? error.message : 'Failed to load approval')
    } finally {
      if (generation === requestId.current && routeId.current === approvalId) setLoading(false)
    }
  }, [approvalId])

  useEffect(() => {
    let cancelled = false
    setApproval(null)
    setConfirmedId(null)
    setReason('')
    setLoading(true)
    setLoadError(null)
    void refresh()
    Promise.allSettled([api.workspaces.list(), api.integrations.summaries()]).then(([workspaceData, integrationData]) => {
      if (cancelled) return
      if (workspaceData.status === 'fulfilled') setWorkspaces(workspaceData.value.workspaces)
      if (integrationData.status === 'fulfilled') setIntegrations(integrationData.value.integrations)
    })
    return () => { cancelled = true; requestId.current += 1 }
  }, [refresh])

  useEffect(() => {
    if (!approval || approval.id !== approvalId || deciding || !['pending', 'approved'].includes(approval.status)) return
    const interval = window.setInterval(() => { if (!document.hidden) void refresh() }, 12_000)
    return () => window.clearInterval(interval)
  }, [approvalId, approval?.id, approval?.status, deciding, refresh])

  const integrationMap = useMemo(() => new Map(integrations.map(integration => [integration.name, integration])), [integrations])
  const workspaceMap = useMemo(() => new Map(workspaces.map(workspace => [workspace.id, workspace])), [workspaces])

  const decide = async (decision: 'approve' | 'reject' | 'cancel') => {
    if (!approval || confirmedId !== approvalId || approval.id !== approvalId || deciding) return
    const id = approval.id
    setDeciding(true)
    try {
      const result = decision === 'approve'
        ? await api.approvals.approve(id, { reason: reason || undefined })
        : decision === 'reject'
          ? await api.approvals.reject(id, { reason: reason || undefined })
          : await api.approvals.cancel(id, { reason: reason || undefined })
      if (routeId.current !== id) return
      requestId.current += 1
      setApproval(result.approval)
      toast.success(decision === 'approve' ? 'Approval granted' : decision === 'reject' ? 'Approval rejected' : 'Approval canceled')
    } catch (error) {
      if (routeId.current !== id) return
      toast.error(error instanceof ApiError ? error.message : 'Failed to decide approval')
      await refresh()
    } finally {
      if (routeId.current === id) setDeciding(false)
    }
  }

  if (loading) {
    return (
      <div>
        <Skeleton className="mb-2 h-8 w-48" />
        <Skeleton className="mb-6 h-4 w-72" />
        <Skeleton className="h-96 w-full" />
      </div>
    )
  }

  if (!approval || approval.id !== approvalId) {
    return (
      <div>
        <PageHeader title="Approval not available" description={loadError || "This request may have been removed or belongs to another project."} icon={ShieldCheck}>
          <Button asChild variant="outline" size="sm">
            <Link to="/approvals"><ArrowLeft className="mr-2 size-4" /> Back to approvals</Link>
          </Button>
        </PageHeader>
        <Button variant="outline" onClick={() => void refresh()}>Try again</Button>
      </div>
    )
  }

  return (
    <div>
      <PageHeader
        title="Approval request"
        description={approval.id}
        icon={ShieldCheck}
        breadcrumbs={[
          { label: 'Approvals', to: '/approvals' },
          { label: approval.id },
        ]}
      >
        <Button asChild variant="outline" size="sm">
          <Link to="/approvals" search={workspaceSearch(approval.workspaceId)}>
            <ArrowLeft className="mr-2 size-4" />
            Inbox
          </Link>
        </Button>
      </PageHeader>

      <div className="mx-auto max-w-3xl">
        {loadError && <div role="alert" className="mb-4 rounded-lg border border-destructive/40 p-4 text-sm"><p>{loadError}</p><Button variant="outline" className="mt-3" onClick={() => void refresh()}>Refresh request</Button></div>}
        <ApprovalDetailPanel
          approval={approval}
          integration={integrationMap.get(approval.integrationName)}
          workspace={approval.workspaceId ? workspaceMap.get(approval.workspaceId) : undefined}
          reason={reason}
          deciding={deciding || confirmedId !== approvalId || !!loadError}
          onReasonChange={setReason}
          onApprove={() => decide('approve')}
          onReject={() => decide('reject')}
          onCancel={() => decide('cancel')}
        />
      </div>
    </div>
  )
}
