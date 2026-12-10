import { createFileRoute, useLocation, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useContext } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Edit3,
  Filter,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { ApprovalDetailPanel, ApprovalStatusBadge, approvalTitle, sourceLabel } from '@/components/approvals/approval-detail-panel'
import { EmptyState } from '@/components/empty-state'
import { PageHeader } from '@/components/page-header'
import { WorkspaceSelector } from '@/components/workspace-selector'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  api,
  ApiError,
  type ApprovalAccessMode,
  type ApprovalPolicy,
  type ApprovalPolicyDecision,
  type ApprovalPolicyInput,
  type ApprovalRiskMode,
  type ApprovalRequest,
  type ApprovalRequestStatus,
  type ApprovalSource,
  type Integration,
  type IntegrationSummary,
  type Workspace,
  type WorkspaceIntegration,
} from '@/lib/api'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'
import { cn, formatRelativeDate } from '@/lib/utils'
import { selectAvailableWorkspace } from '@/lib/dashboard-workspaces'
import { DashboardIdentityContext, useCanManageOrganization } from '@/lib/dashboard-authority'
import { approvalPolicyEditorPatch, approvalRuleNeedsScopeConfirmation } from '@/lib/approval-policy-editor'
import {
  getWorkspaceIdFromUrl,
  setWorkspaceIdInUrl,
  subscribeWorkspaceScopeChange,
} from '@/lib/workspace-url'

export const Route = createFileRoute('/_dashboard/approvals')({
  component: ApprovalsPage,
})

const APPROVALS_SETUP_CACHE_KEY = 'approvals:setup:v2'
const ALL_WORKSPACES = 'all'
const ANY_INTEGRATION = 'any'
const ANY_ACTION = 'any'
const APPROVALS_AUTO_REFRESH_INTERVAL_MS = 12000

const SOURCE_OPTIONS: Array<{ value: ApprovalSource; label: string }> = [
  { value: 'rest', label: 'REST API' },
  { value: 'sdk', label: 'SDK' },
  { value: 'mcp_tools', label: 'MCP tools' },
  { value: 'mcp_code', label: 'MCP code' },
  { value: 'playground', label: 'Playground' },
  { value: 'trigger', label: 'Trigger' },
]

const STATUS_OPTIONS: Array<{ value: ApprovalRequestStatus | 'all'; label: string }> = [
  { value: 'all', label: 'All states' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'expired', label: 'Expired' },
  { value: 'canceled', label: 'Canceled' },
  { value: 'consumed', label: 'Consumed' },
]

const STRATEGY_OPTIONS = [
  { value: 'fixed', label: 'Fixed connection' },
  { value: 'per_user', label: 'Per user' },
  { value: 'per_user_with_fallback', label: 'Per user + fallback' },
] as const

const ACCESS_MODE_OPTIONS: Array<{ value: ApprovalAccessMode; label: string; description: string }> = [
  {
    value: 'dashboard_and_hosted_link',
    label: 'Dashboard + hosted link',
    description: 'Return a hosted approval link to MCP/API clients and keep dashboard review available.',
  },
  {
    value: 'dashboard_only',
    label: 'Dashboard only',
    description: 'Keep approvals inside the dashboard or approval API; do not mint bearer approval links.',
  },
  {
    value: 'hosted_link_only',
    label: 'Hosted link only',
    description: 'Return only a bearer hosted approval link for external clients to route themselves.',
  },
] as const

interface ApprovalsSetupSnapshot {
  workspaces: Workspace[]
}

interface ApprovalsDataSnapshot {
  approvals: ApprovalRequest[]
  policies: ApprovalPolicy[]
  workspaceIntegrations: WorkspaceIntegration[]
  pendingCursor: string | null
  historyCursor: string | null
}

function approvalsDataCacheKey(workspaceId: string, authorityKey: string) {
  return JSON.stringify(['approvals:data:v2', authorityKey, workspaceId || ALL_WORKSPACES])
}

function ApprovalsPage() {
  const identity = useContext(DashboardIdentityContext)
  const authorityKey = JSON.stringify(identity ? [identity.userId, identity.orgId] : null)
  return <ScopedApprovalsPage key={authorityKey} authorityKey={authorityKey} />
}

function ScopedApprovalsPage({ authorityKey }: { authorityKey: string }) {
  const setupCacheKey = JSON.stringify([APPROVALS_SETUP_CACHE_KEY, authorityKey])
  const canManage = useCanManageOrganization()
  const location = useLocation()
  const navigate = useNavigate()
  const cachedSetup = useRef(readDashboardRouteCache<ApprovalsSetupSnapshot>(setupCacheKey)).current
  const requestedWorkspaceId = useRef(getWorkspaceIdFromUrl()).current
  const initialWorkspaceId = useRef(cachedSetup ? selectAvailableWorkspace(cachedSetup.workspaces, requestedWorkspaceId, ALL_WORKSPACES) : ALL_WORKSPACES).current
  const workspaceScopeInitialized = useRef(Boolean(cachedSetup))
  const cachedData = useRef(readDashboardRouteCache<ApprovalsDataSnapshot>(approvalsDataCacheKey(initialWorkspaceId, authorityKey))).current
  const [workspaces, setWorkspaces] = useState<Workspace[]>(() => cachedSetup?.workspaces ?? [])
  const [integrations, setIntegrations] = useState<IntegrationSummary[]>([])
  const [workspaceIntegrations, setWorkspaceIntegrations] = useState<WorkspaceIntegration[]>(() => cachedData?.workspaceIntegrations ?? [])
  const [approvals, setApprovals] = useState<ApprovalRequest[]>(() => cachedData?.approvals ?? [])
  const [policies, setPolicies] = useState<ApprovalPolicy[]>(() => cachedData?.policies ?? [])
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(initialWorkspaceId)
  const currentWorkspace = useRef(initialWorkspaceId)
  useLayoutEffect(() => { currentWorkspace.current = selectedWorkspaceId }, [selectedWorkspaceId])
  const [dataScope, setDataScope] = useState(initialWorkspaceId)
  const [setupLoading, setSetupLoading] = useState(() => !cachedSetup)
  const [dataLoading, setDataLoading] = useState(() => !cachedData)
  const [setupError, setSetupError] = useState<string | null>(null)
  const [setupAttempt, setSetupAttempt] = useState(0)
  const [catalogError, setCatalogError] = useState(false)
  const [catalogAttempt, setCatalogAttempt] = useState(0)
  const [dataError, setDataError] = useState<string | null>(null)
  const [tab, setTab] = useState<'pending' | 'history' | 'policies'>(() => new URLSearchParams(window.location.search).get('view') === 'policies' ? 'policies' : 'pending')
  const policiesView = new URLSearchParams(location.search).get('view') === 'policies'
  useEffect(() => { setTab(previous => policiesView ? 'policies' : previous === 'policies' ? 'pending' : previous) }, [policiesView])
  const [sourceFilter, setSourceFilter] = useState<ApprovalSource | 'all'>('all')
  const [historyStatusFilter, setHistoryStatusFilter] = useState<ApprovalRequestStatus | 'all'>('all')
  const [search, setSearch] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const [selectedApproval, setSelectedApproval] = useState<ApprovalRequest | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [decisionReason, setDecisionReason] = useState('')
  const [deciding, setDeciding] = useState(false)
  const [policyDialogOpen, setPolicyDialogOpen] = useState(false)
  const [policyError, setPolicyError] = useState<string | null>(null)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [pendingCursor, setPendingCursor] = useState<string | null>(cachedData?.pendingCursor ?? null)
  const [historyCursor, setHistoryCursor] = useState<string | null>(cachedData?.historyCursor ?? null)
  const [loadingMore, setLoadingMore] = useState(false)
  const dataRequestId = useRef(0)
  const detailRequestId = useRef(0)
  const hasLoadedMore = useRef(false)
  const [editingPolicy, setEditingPolicy] = useState<ApprovalPolicy | null>(null)
  const [deletePolicy, setDeletePolicy] = useState<ApprovalPolicy | null>(null)

  const integrationMap = useMemo(() => new Map(integrations.map(integration => [integration.name, integration])), [integrations])
  const workspaceMap = useMemo(() => new Map(workspaces.map(workspace => [workspace.id, workspace])), [workspaces])
  const pendingApprovals = approvals.filter(approval => approval.status === 'pending')
  const historyApprovals = approvals.filter(approval => approval.status !== 'pending')

  useEffect(function loadApprovalSetup() {
    const controller = new AbortController()
    setSetupError(null)
    setSetupLoading(true)
    api.workspaces.list({ cache: 'no-store', signal: controller.signal })
      .then(workspaceData => {
        if (controller.signal.aborted) return
        const snapshot = { workspaces: workspaceData.workspaces }
        writeDashboardRouteCache(setupCacheKey, snapshot)
        setWorkspaces(snapshot.workspaces)
        const preferredWorkspaceId = workspaceScopeInitialized.current ? undefined : requestedWorkspaceId
        workspaceScopeInitialized.current = true
        setSelectedWorkspaceId(prev => selectAvailableWorkspace(snapshot.workspaces, preferredWorkspaceId || prev, ALL_WORKSPACES))
      })
      .catch(error => {
        if (controller.signal.aborted) return
        const message = error instanceof ApiError ? error.message : 'Workspaces could not load. Try again.'
        setSetupError(message)
        toast.error(message)
      })
      .finally(() => { if (!controller.signal.aborted) setSetupLoading(false) })
    return () => controller.abort()
  }, [setupCacheKey, setupAttempt])

  useEffect(function loadIntegrationCatalog() {
    const controller = new AbortController()
    setCatalogError(false)
    api.integrations.summaries({ signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setIntegrations(data.integrations)
    }).catch(() => { if (!controller.signal.aborted) setCatalogError(true) })
    return () => controller.abort()
  }, [catalogAttempt])

  const loadData = useCallback((options?: { force?: boolean; silent?: boolean }) => {
    const requestId = ++dataRequestId.current
    setDataScope(selectedWorkspaceId)
    const cacheKey = approvalsDataCacheKey(selectedWorkspaceId, authorityKey)
    const cached = options?.force ? null : readDashboardRouteCache<ApprovalsDataSnapshot>(cacheKey)
    if (!options?.silent) {
      hasLoadedMore.current = false
      setLoadingMore(false)
      setDataError(null)
      setApprovals(cached?.approvals ?? [])
      setPolicies(cached?.policies ?? [])
      setPendingCursor(cached?.pendingCursor ?? null)
      setHistoryCursor(cached?.historyCursor ?? null)
      setDataLoading(!cached)
    }
    const scopedWorkspaceId = selectedWorkspaceId === ALL_WORKSPACES ? undefined : selectedWorkspaceId
    return Promise.allSettled([
      api.approvals.list({ workspaceId: scopedWorkspaceId, status: 'pending', limit: 100 }),
      api.approvals.list({ workspaceId: scopedWorkspaceId, status: 'history', limit: 100 }),
      api.approvalPolicies.list(),
    ]).then(([pending, history, policyData]) => {
      if (requestId !== dataRequestId.current) return
      if (policyData.status === 'fulfilled') {
        const scoped = scopedWorkspaceId ? policyData.value.policies.filter(policy => !policy.workspaceId || policy.workspaceId === scopedWorkspaceId) : policyData.value.policies
        setPolicies(scoped)
        setPolicyError(null)
      } else setPolicyError('Approval rules could not load. Your existing rules have not changed.')
      if (pending.status === 'rejected' || history.status === 'rejected') {
        throw pending.status === 'rejected' ? pending.reason : history.status === 'rejected' ? history.reason : new Error('Approval requests could not load')
      }
      setDataError(null)
      const snapshot: ApprovalsDataSnapshot = {
        approvals: [...pending.value.approvals, ...history.value.approvals],
        policies: policyData.status === 'fulfilled' ? policyData.value.policies.filter(policy => !scopedWorkspaceId || !policy.workspaceId || policy.workspaceId === scopedWorkspaceId) : cached?.policies ?? [],
        workspaceIntegrations: [], pendingCursor: pending.value.nextCursor, historyCursor: history.value.nextCursor,
      }
      writeDashboardRouteCache(cacheKey, snapshot)
      setApprovals(snapshot.approvals)
      setPendingCursor(snapshot.pendingCursor)
      setHistoryCursor(snapshot.historyCursor)
    }).catch(error => {
      if (requestId !== dataRequestId.current) return
      const message = error instanceof ApiError ? error.message : 'Approval requests could not refresh. Try again.'
      setDataError(message)
      if (!options?.silent) toast.error(message)
    }).finally(() => { if (requestId === dataRequestId.current) setDataLoading(false) })
  }, [selectedWorkspaceId])

  const loadMore = async (kind: 'pending' | 'history') => {
    const cursor = kind === 'pending' ? pendingCursor : historyCursor
    if (!cursor || loadingMore) return
    const requestId = dataRequestId.current
    setLoadingMore(true)
    try {
      const page = await api.approvals.list({ workspaceId: selectedWorkspaceId === ALL_WORKSPACES ? undefined : selectedWorkspaceId, status: kind, cursor, limit: 100 })
      if (requestId !== dataRequestId.current) return
      hasLoadedMore.current = true
      setApprovals(previous => [...new Map([...previous, ...page.approvals].map(row => [row.id, row])).values()])
      if (kind === 'pending') setPendingCursor(page.nextCursor)
      else setHistoryCursor(page.nextCursor)
    } catch (error) { if (requestId === dataRequestId.current) toast.error(error instanceof ApiError ? error.message : 'More requests could not load. Try again.') }
    finally { if (requestId === dataRequestId.current) setLoadingMore(false) }
  }

  useEffect(() => {
    detailRequestId.current += 1
    setDetailOpen(false)
    setDeciding(false)
    setSelectedApproval(null)
    setDetailError(null)
    setDetailLoading(false)
    setPolicyDialogOpen(false)
    setDeletePolicy(null)
    loadData()
    return () => { dataRequestId.current += 1 }
  }, [loadData])

  useEffect(() => {
    let cancelled = false
    let timeoutId: number | undefined

    const refreshIfVisible = () => {
      if (cancelled) return
      if (document.visibilityState === 'visible' && !hasLoadedMore.current) {
        loadData({ force: true, silent: true })
      }
    }

    const schedule = () => {
      timeoutId = window.setTimeout(() => {
        refreshIfVisible()
        if (!cancelled) schedule()
      }, APPROVALS_AUTO_REFRESH_INTERVAL_MS)
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshIfVisible()
    }

    window.addEventListener('weavz:approval-notifications-polled', refreshIfVisible)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    schedule()

    return () => {
      cancelled = true
      if (timeoutId !== undefined) window.clearTimeout(timeoutId)
      window.removeEventListener('weavz:approval-notifications-polled', refreshIfVisible)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [loadData])

  useEffect(() => {
    if (!setupLoading) setWorkspaceIdInUrl(selectedWorkspaceId)
  }, [setupLoading, selectedWorkspaceId])

  useEffect(() => subscribeWorkspaceScopeChange((workspaceId) => {
    workspaceScopeInitialized.current = true
    setSelectedWorkspaceId(workspaceId || ALL_WORKSPACES)
  }), [])

  const refreshApproval = useCallback((id: string) => {
    const requestId = ++detailRequestId.current
    setDetailError(null)
    setDetailLoading(true)
    return api.approvals.get(id).then(data => {
      if (requestId !== detailRequestId.current) return
      setSelectedApproval(data.approval)
    }).catch(() => {
      if (requestId === detailRequestId.current) setDetailError('This request could not refresh. Retry before making a decision.')
    }).finally(() => { if (requestId === detailRequestId.current) setDetailLoading(false) })
  }, [])

  const openApproval = useCallback((approval: ApprovalRequest) => {
    setSelectedApproval({ ...approval, reviewAccess: undefined })
    setDecisionReason('')
    setDetailOpen(true)
    void refreshApproval(approval.id)
  }, [refreshApproval])

  useEffect(() => {
    if (!detailOpen || !selectedApproval || deciding || detailLoading || !['pending', 'approved'].includes(selectedApproval.status)) return
    const timer = window.setInterval(() => { void refreshApproval(selectedApproval.id) }, APPROVALS_AUTO_REFRESH_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [detailOpen, selectedApproval?.id, selectedApproval?.status, deciding, detailLoading, refreshApproval])

  const decide = useCallback(async (decision: 'approve' | 'reject' | 'cancel') => {
    if (!selectedApproval || deciding || detailLoading || detailError || !selectedApproval.reviewAccess?.canDecide) return
    const generation = detailRequestId.current
    setDeciding(true)
    try {
      const result = decision === 'approve'
        ? await api.approvals.approve(selectedApproval.id, { reason: decisionReason || undefined })
        : decision === 'reject'
          ? await api.approvals.reject(selectedApproval.id, { reason: decisionReason || undefined })
          : await api.approvals.cancel(selectedApproval.id, { reason: decisionReason || undefined })
      if (generation !== detailRequestId.current) return
      dataRequestId.current += 1
      detailRequestId.current += 1
      setSelectedApproval(result.approval)
      setApprovals(prev => prev.map(item => item.id === result.approval.id ? result.approval : item))
      toast.success(decision === 'approve' ? 'Approval granted' : decision === 'reject' ? 'Approval rejected' : 'Approval canceled')
      loadData({ force: true })
    } catch (error) {
      if (generation !== detailRequestId.current) return
      toast.error(error instanceof ApiError ? error.message : 'The decision could not be confirmed. Refresh this request before trying again.')
      void refreshApproval(selectedApproval.id)
    } finally {
      setDeciding(false)
    }
  }, [decisionReason, loadData, selectedApproval, refreshApproval, deciding, detailLoading, detailError])

  const updatePolicyEnabled = async (policy: ApprovalPolicy, enabled: boolean) => {
    if (!canManage) return
    const workspaceAtStart = selectedWorkspaceId
    try {
      const result = await api.approvalPolicies.update(policy.id, { enabled })
      if (workspaceAtStart !== currentWorkspace.current) { toast.success('Rule updated. Refresh its workspace to see the change.'); return }
      dataRequestId.current += 1
      setPolicies(prev => prev.map(item => item.id === policy.id ? result.policy : item))
      toast.success(enabled ? 'Rule enabled' : 'Rule disabled')
      loadData({ force: true })
    } catch (error) {
      if (workspaceAtStart !== currentWorkspace.current) { toast.error('The rule update could not be confirmed. Check its workspace before retrying.'); return }
      toast.error(error instanceof ApiError ? error.message : 'Failed to update approval rule')
    }
  }

  const handleDeletePolicy = async () => {
    if (!deletePolicy || !canManage) return
    const workspaceAtStart = selectedWorkspaceId
    try {
      await api.approvalPolicies.delete(deletePolicy.id)
      if (workspaceAtStart !== currentWorkspace.current) { toast.success('Rule deleted. Refresh its workspace to see the change.'); return }
      dataRequestId.current += 1
      setPolicies(prev => prev.filter(policy => policy.id !== deletePolicy.id))
      toast.success('Rule deleted')
      setDeletePolicy(null)
      loadData({ force: true })
    } catch (error) {
      if (workspaceAtStart !== currentWorkspace.current) { toast.error('The rule deletion could not be confirmed. Check its workspace before retrying.'); return }
      toast.error(error instanceof ApiError ? error.message : 'Failed to delete approval rule')
    }
  }

  const filteredPending = filterApprovals(pendingApprovals, {
    source: sourceFilter,
    status: 'all',
    query: search,
    integrationMap,
    workspaceMap,
  })
  const filteredHistory = filterApprovals(historyApprovals, {
    source: sourceFilter,
    status: historyStatusFilter,
    query: search,
    integrationMap,
    workspaceMap,
  })

  const scopeReady = dataScope === selectedWorkspaceId
  const loading = setupLoading || dataLoading || !scopeReady

  return (
    <div>
      <PageHeader
        title={tab === 'policies' ? 'Approval rules' : 'Approvals'}
        description={tab === 'policies' ? 'Optional rules for connected tools. Without a matching rule, tools run normally.' : 'Review pending requests. Open a request to see if you can decide, then return to your AI to continue.'}
        icon={ShieldCheck}
      >
        <WorkspaceSelector
          workspaces={workspaces}
          value={selectedWorkspaceId}
          onValueChange={value => { workspaceScopeInitialized.current = true; setSelectedWorkspaceId(value) }}
          mode="filter"
          className="h-9 w-[190px]"
        />
        <Button variant="outline" size="sm" onClick={() => loadData({ force: true })}>
          <RefreshCw className="mr-2 size-4" />
          Refresh
        </Button>
        {tab === 'policies' && canManage && <Button size="sm" onClick={() => { setEditingPolicy(null); setPolicyDialogOpen(true) }}>
          <Plus className="mr-2 size-4" />
          New approval rule
        </Button>}
      </PageHeader>

      {(setupError || (scopeReady && dataError)) && (
        <ErrorPanel
          title={setupError ? 'Approval setup did not load' : 'Approval data did not load'}
          description={setupError || (scopeReady && dataError) || 'Try again.'}
          onRetry={() => {
            if (setupError) setSetupAttempt(attempt => attempt + 1)
            if (dataError) loadData({ force: true })
          }}
        />
      )}
      {scopeReady && dataError && approvals.length > 0 && <p role="status" className="mb-4 text-sm text-muted-foreground">Previously loaded requests may be out of date.</p>}
      {catalogError && <ErrorPanel title="App names could not load" description="Approval rules and requests are still available. App aliases and action names are shown instead." onRetry={() => setCatalogAttempt(attempt => attempt + 1)} />}

      <Tabs value={tab} onValueChange={value => {
        setTab(value as typeof tab)
        const url = new URL(window.location.href)
        if (value === 'policies') url.searchParams.set('view', 'policies')
        else url.searchParams.delete('view')
        navigate({ to: '/approvals', search: url.searchParams, replace: true })
      }}>
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <TabsList>
            <TabsTrigger value="pending">Inbox</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
            {tab === 'policies' && <TabsTrigger value="policies">Approval rules</TabsTrigger>}
          </TabsList>
          <div className={cn("flex flex-col gap-2 sm:flex-row", tab === "policies" && "hidden")}>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchRef}
                value={search}
                onChange={event => setSearch(event.target.value)}
                aria-label="Search approvals"
                placeholder="Search approvals"
                className="h-9 w-full pl-8 sm:w-[220px]"
              />
            </div>
            <Select value={sourceFilter} onValueChange={value => setSourceFilter(value as ApprovalSource | 'all')}>
              <SelectTrigger className="h-9 w-full sm:w-[150px]">
                <Filter className="mr-2 size-3.5" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All sources</SelectItem>
                {SOURCE_OPTIONS.map(option => (
                  <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {tab === 'history' && (
              <Select value={historyStatusFilter} onValueChange={value => setHistoryStatusFilter(value as ApprovalRequestStatus | 'all')}>
                <SelectTrigger className="h-9 w-full sm:w-[150px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUS_OPTIONS.map(option => (
                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        {hasLoadedMore.current && <p className="mb-4 text-sm text-muted-foreground">Live refresh is paused while viewing more results. Refresh to return to the newest requests.</p>}
        <TabsContent value="pending">
          <ApprovalsTable
            approvals={filteredPending}
            loading={loading}
            unavailable={Boolean(setupError || dataError) && pendingApprovals.length === 0}
            onClearFilters={search.trim() || sourceFilter !== 'all' ? () => { setSearch(''); setSourceFilter('all'); searchRef.current?.focus() } : undefined}
            emptyTitle="No pending approvals"
            emptyDescription="Connected tools run normally unless an approval rule requires a decision. Requests needing review appear here."
            integrationMap={integrationMap}
            workspaceMap={workspaceMap}
            onOpen={openApproval}
          />
          {scopeReady && pendingCursor && <Button variant="outline" className="mt-4" disabled={loadingMore || dataLoading} onClick={() => void loadMore('pending')}>{loadingMore ? 'Loading...' : 'Load more pending requests'}</Button>}
        </TabsContent>

        <TabsContent value="history">
          <ApprovalsTable
            approvals={filteredHistory}
            loading={loading}
            unavailable={Boolean(setupError || dataError) && historyApprovals.length === 0}
            onClearFilters={search.trim() || sourceFilter !== 'all' || historyStatusFilter !== 'all' ? () => { setSearch(''); setSourceFilter('all'); setHistoryStatusFilter('all'); searchRef.current?.focus() } : undefined}
            emptyTitle="No approval history"
            emptyDescription="Approved, rejected, expired, canceled, and consumed requests will appear here."
            integrationMap={integrationMap}
            workspaceMap={workspaceMap}
            onOpen={openApproval}
          />
          {scopeReady && historyCursor && <Button variant="outline" className="mt-4" disabled={loadingMore || dataLoading} onClick={() => void loadMore('history')}>{loadingMore ? 'Loading...' : 'Load more history'}</Button>}
        </TabsContent>

        <TabsContent value="policies">
          {!canManage && <p className="mb-4 rounded-lg border p-4 text-sm text-muted-foreground">A project owner or admin can add or change approval rules. Your ability to review a request depends on its configured reviewers.</p>}
          {scopeReady && policyError && <ErrorPanel title="Approval rules not loaded" description={policyError} onRetry={() => void loadData({ force: true })} />}
          <PoliciesTable
            policies={policies}
            loading={loading || !!policyError}
            workspaceMap={workspaceMap}
            onToggle={updatePolicyEnabled}
            onCreate={() => { setEditingPolicy(null); setPolicyDialogOpen(true) }}
            onEdit={policy => { setEditingPolicy(policy); setPolicyDialogOpen(true) }}
            onDelete={setDeletePolicy}
          />
        </TabsContent>
      </Tabs>

      <Sheet open={detailOpen && scopeReady} onOpenChange={open => { setDetailOpen(open); if (!open) { detailRequestId.current += 1; setDetailLoading(false) } }}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
          <SheetHeader className="mb-5 pr-8">
            <SheetTitle>Approval review</SheetTitle>
            <SheetDescription>Review the request and whether you can decide it.</SheetDescription>
          </SheetHeader>
          {detailError && <ErrorPanel title="Request not refreshed" description={detailError} onRetry={() => selectedApproval && void refreshApproval(selectedApproval.id)} />}
          {detailLoading && <p role="status" className="mb-4 text-sm text-muted-foreground">Checking this request and your reviewer access…</p>}
          {selectedApproval && (
            <ApprovalDetailPanel
              approval={selectedApproval}
              integration={integrationMap.get(selectedApproval.integrationName)}
              workspace={selectedApproval.workspaceId ? workspaceMap.get(selectedApproval.workspaceId) : undefined}
              reason={decisionReason}
              deciding={deciding || detailLoading || !!detailError}
              onReasonChange={setDecisionReason}
              onApprove={() => decide('approve')}
              onReject={() => decide('reject')}
              onCancel={() => decide('cancel')}
            />
          )}
        </SheetContent>
      </Sheet>

      <PolicyBuilderDialog
        key={selectedWorkspaceId}
        open={policyDialogOpen}
        onOpenChange={setPolicyDialogOpen}
        policy={editingPolicy}
        workspaces={workspaces}
        selectedWorkspaceId={selectedWorkspaceId}
        workspaceIntegrations={workspaceIntegrations}
        integrationMap={integrationMap}
        onSaved={(policy) => {
          if (selectedWorkspaceId !== currentWorkspace.current) return
          setPolicies(prev => {
            const exists = prev.some(item => item.id === policy.id)
            return exists ? prev.map(item => item.id === policy.id ? policy : item) : [policy, ...prev]
          })
          loadData({ force: true })
        }}
      />

      <Dialog open={!!deletePolicy && canManage} onOpenChange={open => !open && setDeletePolicy(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete approval rule?</DialogTitle>
            <DialogDescription>
              Existing approval requests remain in history, but this rule will stop creating new approval requests.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeletePolicy(null)}>Cancel</Button>
            <Button variant="destructive" onClick={handleDeletePolicy}>
              <Trash2 className="mr-2 size-4" />
              Delete rule
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function MetricPanel({ label, value, detail, tone }: { label: string; value: string | number; detail: string; tone: 'neutral' | 'amber' | 'green' }) {
  return (
    <div className={cn(
      'rounded-lg border bg-card p-4',
      tone === 'amber' && 'border-amber-500/30 bg-amber-500/5',
      tone === 'green' && 'border-emerald-500/30 bg-emerald-500/5',
    )}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 truncate text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </div>
  )
}

function ErrorPanel({ title, description, onRetry }: { title: string; description: string; onRetry: () => void }) {
  return (
    <div className="mb-4 flex flex-col gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex gap-3">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div>
          <p className="text-sm font-medium">{title}</p>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
      </div>
      <Button variant="outline" size="sm" onClick={onRetry}>
        <RefreshCw className="mr-2 size-4" />
        Retry
      </Button>
    </div>
  )
}

function ApprovalsTable({
  approvals,
  loading,
  unavailable,
  onClearFilters,
  emptyTitle,
  emptyDescription,
  integrationMap,
  workspaceMap,
  onOpen,
}: {
  approvals: ApprovalRequest[]
  loading: boolean
  unavailable: boolean
  onClearFilters?: () => void
  emptyTitle: string
  emptyDescription: string
  integrationMap: Map<string, IntegrationSummary>
  workspaceMap: Map<string, Workspace>
  onOpen: (approval: ApprovalRequest) => void
}) {
  if (loading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="h-16 w-full" />
        ))}
      </div>
    )
  }

  if (unavailable) return null

  if (approvals.length === 0) {
    return (
      <div className="space-y-3 text-center">
        <EmptyState icon={ShieldCheck} title={onClearFilters ? 'No matching requests' : emptyTitle} description={onClearFilters ? 'Try clearing your search and filters. More requests may be available on later pages.' : emptyDescription} />
        {onClearFilters && <Button variant="outline" onClick={onClearFilters}>Clear filters</Button>}
      </div>
    )
  }

  return (
    <>
      <div className="space-y-3 sm:hidden">
        {approvals.map(approval => (
          <ApprovalMobileCard
            key={approval.id}
            approval={approval}
            integration={integrationMap.get(approval.integrationName)}
            workspace={approval.workspaceId ? workspaceMap.get(approval.workspaceId) : undefined}
            onOpen={() => onOpen(approval)}
          />
        ))}
      </div>
      <div className="hidden overflow-x-auto rounded-lg border sm:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Request</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Workspace</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Expiry</TableHead>
              <TableHead className="w-24"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {approvals.map(approval => {
              const integration = integrationMap.get(approval.integrationName)
              const workspace = approval.workspaceId ? workspaceMap.get(approval.workspaceId) : undefined
              return (
                <TableRow key={approval.id} className="cursor-pointer" onClick={() => onOpen(approval)}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <IntegrationGlyph integration={integration} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{approvalTitle(approval, integration)}</p>
                        <p className="text-xs text-muted-foreground">
                          {approval.integrationAlias || approval.integrationName}
                          {approval.idempotencyKey ? ' · retry key ready' : ''}
                        </p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="text-xs">{sourceLabel(approval.source)}</Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{workspace?.name || 'Org-wide'}</TableCell>
                  <TableCell><ApprovalStatusBadge status={approval.status} /></TableCell>
                  <TableCell className="text-sm text-muted-foreground">{formatRelativeDate(approval.expiresAt)}</TableCell>
                  <TableCell>
                    <Button variant="ghost" size="sm" onClick={(event) => { event.stopPropagation(); onOpen(approval) }}>
                      Review
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </>
  )
}

function IntegrationGlyph({ integration }: { integration?: IntegrationSummary }) {
  if (integration?.logoUrl) {
    return (
      <img
        src={integration.logoUrl}
        alt=""
        className="size-8 rounded-md border border-border/50 bg-background object-contain p-1"
        onError={event => { (event.currentTarget as HTMLImageElement).style.display = 'none' }}
      />
    )
  }
  return (
    <div className="flex size-8 items-center justify-center rounded-md bg-muted">
      <ShieldCheck className="size-4 text-muted-foreground" />
    </div>
  )
}

function ApprovalMobileCard({
  approval,
  integration,
  workspace,
  onOpen,
}: {
  approval: ApprovalRequest
  integration?: IntegrationSummary
  workspace?: Workspace
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full rounded-lg border bg-card p-4 text-left transition-colors hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-start gap-3">
        <IntegrationGlyph integration={integration} />
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <ApprovalStatusBadge status={approval.status} />
            <Badge variant="secondary" className="text-[11px]">{sourceLabel(approval.source)}</Badge>
          </div>
          <p className="truncate text-sm font-medium">{approvalTitle(approval, integration)}</p>
          <p className="mt-1 text-xs text-muted-foreground">{workspace?.name || 'Org-wide'}</p>
          <div className="mt-3 flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span>{approval.integrationAlias || approval.integrationName}</span>
            <span>{formatRelativeDate(approval.expiresAt)}</span>
          </div>
        </div>
      </div>
    </button>
  )
}

function PoliciesTable({
  policies,
  loading,
  workspaceMap,
  onToggle,
  onCreate,
  onEdit,
  onDelete,
}: {
  policies: ApprovalPolicy[]
  loading: boolean
  workspaceMap: Map<string, Workspace>
  onToggle: (policy: ApprovalPolicy, enabled: boolean) => void
  onCreate: () => void
  onEdit: (policy: ApprovalPolicy) => void
  onDelete: (policy: ApprovalPolicy) => void
}) {
  const canManage = useCanManageOrganization()
  if (loading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 5 }).map((_, index) => <Skeleton key={index} className="h-16 w-full" />)}
      </div>
    )
  }

  if (policies.length === 0) {
    return (
      <EmptyState
        icon={ShieldCheck}
        title="No approval rules"
        description="Connected tools are available by default. Add a rule only when you want to ask before a specific action or block it."
      >
        <Button onClick={onCreate} disabled={!canManage}>
          <Plus className="mr-2 size-4" />
          Create rule
        </Button>
      </EmptyState>
    )
  }

  return (
    <>
      <div className="space-y-3 sm:hidden">
        {policies.map(policy => (
          <PolicyMobileCard
            key={policy.id}
            policy={policy}
            workspaceName={policy.workspaceId ? workspaceMap.get(policy.workspaceId)?.name || 'Workspace' : 'Project'}
            onToggle={checked => onToggle(policy, checked)}
            onEdit={() => onEdit(policy)}
            onDelete={() => onDelete(policy)}
          />
        ))}
      </div>
      <div className="hidden overflow-x-auto rounded-lg border sm:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Rule</TableHead>
              <TableHead>Scope</TableHead>
              <TableHead>Sources</TableHead>
              <TableHead>Decision</TableHead>
              <TableHead>Timeout</TableHead>
              <TableHead className="w-28"></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {policies.map(policy => (
              <TableRow key={policy.id}>
                <TableCell>
                  <div className="flex items-center gap-3">
                    <Switch disabled={!canManage} aria-label={`Enable ${policy.name}`} checked={policy.enabled} onCheckedChange={checked => onToggle(policy, Boolean(checked))} />
                    <div>
                      <p className="text-sm font-medium">{policy.name}</p>
                      {policy.description && <p className="line-clamp-1 text-xs text-muted-foreground">{policy.description}</p>}
                    </div>
                  </div>
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {policy.workspaceId ? workspaceMap.get(policy.workspaceId)?.name || 'Workspace' : 'Project'}
                </TableCell>
                <TableCell>
                  <SourceBadges sources={policy.sources} />
                </TableCell>
                <TableCell><PolicyDecisionBadge decision={policy.decision} /></TableCell>
                <TableCell className="text-sm text-muted-foreground">{formatDuration(policy.timeoutSeconds)}</TableCell>
                <TableCell>
                  <PolicyMenu onEdit={() => onEdit(policy)} onDelete={() => onDelete(policy)} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  )
}

function SourceBadges({ sources }: { sources: ApprovalSource[] }) {
  return (
    <div className="flex max-w-[220px] flex-wrap gap-1">
      {sources.slice(0, 3).map(source => (
        <Badge key={source} variant="secondary" className="text-[11px]">{sourceLabel(source)}</Badge>
      ))}
      {sources.length > 3 && <Badge variant="outline" className="text-[11px]">+{sources.length - 3}</Badge>}
    </div>
  )
}

function PolicyMenu({ onEdit, onDelete }: { onEdit: () => void; onDelete: () => void }) {
  const canManage = useCanManageOrganization()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm">
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={!canManage} onClick={onEdit}>
          <Edit3 className="mr-2 size-4" />
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!canManage} className="text-destructive" onClick={onDelete}>
          <Trash2 className="mr-2 size-4" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function PolicyMobileCard({
  policy,
  workspaceName,
  onToggle,
  onEdit,
  onDelete,
}: {
  policy: ApprovalPolicy
  workspaceName: string
  onToggle: (checked: boolean) => void
  onEdit: () => void
  onDelete: () => void
}) {
  const canManage = useCanManageOrganization()
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{policy.name}</p>
          {policy.description && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{policy.description}</p>}
        </div>
        <PolicyMenu onEdit={onEdit} onDelete={onDelete} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <PolicyDecisionBadge decision={policy.decision} />
        <Badge variant="outline" className="text-xs">{workspaceName}</Badge>
        <Badge variant="secondary" className="text-xs">{formatDuration(policy.timeoutSeconds)}</Badge>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <SourceBadges sources={policy.sources} />
        <Switch disabled={!canManage} aria-label={`Enable ${policy.name}`} checked={policy.enabled} onCheckedChange={checked => onToggle(Boolean(checked))} />
      </div>
    </div>
  )
}

function PolicyBuilderDialog({
  open,
  onOpenChange,
  policy,
  workspaces,
  selectedWorkspaceId,
  workspaceIntegrations,
  integrationMap,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  policy: ApprovalPolicy | null
  workspaces: Workspace[]
  selectedWorkspaceId: string
  workspaceIntegrations: WorkspaceIntegration[]
  integrationMap: Map<string, IntegrationSummary>
  onSaved: (policy: ApprovalPolicy) => void
}) {
  const canManage = useCanManageOrganization()
  const [broadScopeConfirmation, setBroadScopeConfirmation] = useState(false)
  const [templateId, setTemplateId] = useState<string>('custom')
  const [name, setName] = useState<string>('')
  const [description, setDescription] = useState<string>('')
  const [workspaceId, setWorkspaceId] = useState(selectedWorkspaceId)
  const [sources, setSources] = useState<ApprovalSource[]>(SOURCE_OPTIONS.map(option => option.value))
  const [selectedWorkspaceIntegrationId, setSelectedWorkspaceIntegrationId] = useState(ANY_INTEGRATION)
  const [selectedActionName, setSelectedActionName] = useState(ANY_ACTION)
  const [approverRoles, setApproverRoles] = useState<Array<'owner' | 'admin' | 'member'>>(['owner', 'admin'])
  const [decision, setDecision] = useState<ApprovalPolicyDecision>('require_approval')
  const [timeoutSeconds, setTimeoutSeconds] = useState('3600')
  const [defaultOnTimeout, setDefaultOnTimeout] = useState<'reject' | 'expire'>('reject')
  const [approvalAccessMode, setApprovalAccessMode] = useState<ApprovalAccessMode>('dashboard_and_hosted_link')
  const [enabled, setEnabled] = useState(true)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [connectionStrategies, setConnectionStrategies] = useState<Array<'fixed' | 'per_user' | 'per_user_with_fallback'>>([])
  const [endUserMode, setEndUserMode] = useState<'any' | 'end_user_present' | 'no_end_user'>('any')
  const [riskMode, setRiskMode] = useState<ApprovalRiskMode>('always')
  const [priority, setPriority] = useState('100')
  const [actionCategories, setActionCategories] = useState('')
  const [amountThresholdPath, setAmountThresholdPath] = useState('')
  const [amountThresholdValue, setAmountThresholdValue] = useState('')
  const [recipientAllowlist, setRecipientAllowlist] = useState('')
  const [recipientDenylist, setRecipientDenylist] = useState('')
  const [domainAllowlist, setDomainAllowlist] = useState('')
  const [domainDenylist, setDomainDenylist] = useState('')
  const [storagePathPrefixes, setStoragePathPrefixes] = useState('')
  const [webhookApproverUrl, setWebhookApproverUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [dialogIntegrations, setDialogIntegrations] = useState<{ workspaceId: string; integrations: WorkspaceIntegration[] } | null>(null)
  const [integrationChoicesError, setIntegrationChoicesError] = useState(false)
  const [integrationChoicesAttempt, setIntegrationChoicesAttempt] = useState(0)
  const [actionMetadata, setActionMetadata] = useState<{ key: string; integration?: Integration; error?: boolean } | null>(null)
  const [actionMetadataAttempt, setActionMetadataAttempt] = useState(0)
  const editorInitialization = useRef<{ key: string; workspaceId: string } | null>(null)
  const scopeChosen = useRef(false)
  useEffect(function loadIntegrationChoices() {
    if (!open || workspaceId === ALL_WORKSPACES) { setDialogIntegrations(null); return }
    const controller = new AbortController()
    setIntegrationChoicesError(false)
    setDialogIntegrations(null)
    api.workspaceIntegrations.list(workspaceId, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setDialogIntegrations({ workspaceId, integrations: data.integrations })
    }).catch(() => { if (!controller.signal.aborted) setIntegrationChoicesError(true) })
    return () => controller.abort()
  }, [open, workspaceId, integrationChoicesAttempt])

  useEffect(() => {
    if (!open) {
      editorInitialization.current = null
      scopeChosen.current = false
      return
    }
    const key = policy ? JSON.stringify([policy.id, policy.updatedAt]) : 'new'
    const nextWorkspaceId = selectedWorkspaceId || ALL_WORKSPACES
    if (editorInitialization.current?.key === key) {
      // Setup can resolve after the dialog opens. Adopt its workspace only
      // until a scope has been chosen, without reseeding the authored draft.
      if (!policy && !scopeChosen.current && editorInitialization.current.workspaceId !== nextWorkspaceId) {
        editorInitialization.current.workspaceId = nextWorkspaceId
        setWorkspaceId(nextWorkspaceId)
      }
      return
    }
    editorInitialization.current = { key, workspaceId: nextWorkspaceId }
    scopeChosen.current = false
    setBroadScopeConfirmation(false)
    if (policy) {
      setTemplateId('custom')
      setName(policy.name)
      setDescription(policy.description || '')
      setWorkspaceId(policy.workspaceId || ALL_WORKSPACES)
      setSources(policy.sources)
      setSelectedWorkspaceIntegrationId(policy.workspaceIntegrationIds[0] || ANY_INTEGRATION)
      setSelectedActionName(policy.actionNames[0] || ANY_ACTION)
      const roleApprover = policy.approvers.find(approver => approver.type === 'org_role')
      setApproverRoles(roleApprover?.roles || [])
      setDecision(policy.decision)
      setTimeoutSeconds(String(policy.timeoutSeconds))
      setDefaultOnTimeout(policy.defaultOnTimeout)
      setApprovalAccessMode(policy.approvalAccessMode || 'dashboard_and_hosted_link')
      setEnabled(policy.enabled)
      setConnectionStrategies(policy.connectionStrategies)
      setEndUserMode(policy.endUserMode)
      setRiskMode(policy.riskMode)
      setPriority(String(policy.priority))
      setActionCategories((policy.rules.actionCategories || []).join(', '))
      const threshold = policy.rules.amountThresholds?.[0]
      setAmountThresholdPath(threshold?.path || '')
      setAmountThresholdValue(String(threshold?.gte ?? threshold?.gt ?? ''))
      setRecipientAllowlist((policy.rules.recipientAllowlist || []).join(', '))
      setRecipientDenylist((policy.rules.recipientDenylist || []).join(', '))
      setDomainAllowlist((policy.rules.domainAllowlist || []).join(', '))
      setDomainDenylist((policy.rules.domainDenylist || []).join(', '))
      setStoragePathPrefixes((policy.rules.storagePathPrefixes || []).join(', '))
      setWebhookApproverUrl(policy.approvers.filter(approver => approver.type === 'webhook').map(approver => approver.webhookUrl).filter(Boolean).join(', '))
      setAdvancedOpen(policy.connectionStrategies.length > 0 || policy.endUserMode !== 'any' || policy.riskMode !== 'always' || hasRules(policy))
      return
    }

    setTemplateId('custom')
    setName('')
    setDescription('')
    setWorkspaceId(selectedWorkspaceId || ALL_WORKSPACES)
    setSources(SOURCE_OPTIONS.map(option => option.value))
    setSelectedWorkspaceIntegrationId(ANY_INTEGRATION)
    setSelectedActionName(ANY_ACTION)
    setApproverRoles(['owner', 'admin'])
    setDecision('require_approval')
    setTimeoutSeconds('3600')
    setDefaultOnTimeout('reject')
    setApprovalAccessMode('dashboard_and_hosted_link')
    setEnabled(true)
    setConnectionStrategies([])
    setEndUserMode('any')
    setRiskMode('always')
    setPriority('100')
    setActionCategories('')
    setAmountThresholdPath('')
    setAmountThresholdValue('')
    setRecipientAllowlist('')
    setRecipientDenylist('')
    setDomainAllowlist('')
    setDomainDenylist('')
    setStoragePathPrefixes('')
    setWebhookApproverUrl('')
    setAdvancedOpen(false)
  }, [open, policy, selectedWorkspaceId])

  const availableWorkspaceIntegrations = workspaceId !== ALL_WORKSPACES && dialogIntegrations?.workspaceId === workspaceId ? dialogIntegrations.integrations : []
  const selectedIntegrationInstance = availableWorkspaceIntegrations.find(item => item.id === selectedWorkspaceIntegrationId)
  const actionMetadataKey = JSON.stringify([workspaceId, selectedIntegrationInstance?.id, selectedIntegrationInstance?.integrationName])
  const selectedIntegration = actionMetadata?.key === actionMetadataKey ? actionMetadata.integration : undefined
  const actionMetadataError = actionMetadata?.key === actionMetadataKey && actionMetadata.error
  const actionMetadataLoading = Boolean(selectedIntegrationInstance) && !selectedIntegration && !actionMetadataError
  useEffect(function loadActionMetadata() {
    const integrationName = selectedIntegrationInstance?.integrationName
    if (!open || !integrationName) { setActionMetadata(null); return }
    const controller = new AbortController()
    setActionMetadata(null)
    api.integrations.get(integrationName, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setActionMetadata({ key: actionMetadataKey, integration: data.integration })
    }).catch(() => {
      if (!controller.signal.aborted) setActionMetadata({ key: actionMetadataKey, error: true })
    })
    return () => controller.abort()
  }, [open, actionMetadataKey, actionMetadataAttempt])
  const actionOptions = selectedIntegration ? Object.entries(selectedIntegration.actions).filter(([name]) => !selectedIntegrationInstance?.enabledActions || selectedIntegrationInstance.enabledActions.includes(name)) : []

  const needsBroadScopeConfirmation = approvalRuleNeedsScopeConfirmation(Boolean(policy), {
    workspaceId: workspaceId === ALL_WORKSPACES ? null : workspaceId,
    integrationId: selectedIntegrationInstance?.id,
    actionName: selectedActionName === ANY_ACTION ? undefined : selectedActionName,
  })
  const scopeSummary = [
    workspaceId === ALL_WORKSPACES ? 'all workspaces' : `workspace “${workspaces.find(item => item.id === workspaceId)?.name || 'Selected workspace'}”`,
    selectedIntegrationInstance ? `app alias “${selectedIntegrationInstance.alias}”` : 'all configured apps',
    selectedActionName === ANY_ACTION ? 'all actions' : `action “${selectedActionName}”`,
  ].join(', ')

  const save = async (confirmedBroadScope = false) => {
    if (!canManage || saving) return
    if (!policy && !advancedOpen && (workspaceId === ALL_WORKSPACES || selectedWorkspaceIntegrationId === ANY_INTEGRATION || selectedActionName === ANY_ACTION)) {
      toast.error('Choose a workspace, app, and action for this rule.')
      return
    }
    if (Boolean(amountThresholdPath.trim()) !== Boolean(amountThresholdValue.trim()) || (amountThresholdValue.trim() && !Number.isFinite(Number(amountThresholdValue)))) {
      toast.error('Enter a field path and numeric amount, or clear both threshold fields.')
      return
    }
    const parsedTimeout = Math.max(60, Math.min(2_592_000, Number(timeoutSeconds) || 3600))
    const parsedPriority = Math.max(0, Math.min(10_000, (priority.trim() && Number.isFinite(Number(priority)) ? Number(priority) : 100)))
    const selectedInstance = availableWorkspaceIntegrations.find(item => item.id === selectedWorkspaceIntegrationId)
    const rules = {
      actionCategories: splitList(actionCategories),
      amountThresholds: buildAmountThresholds(amountThresholdPath, amountThresholdValue),
      recipientAllowlist: splitList(recipientAllowlist),
      recipientDenylist: splitList(recipientDenylist),
      domainAllowlist: splitList(domainAllowlist),
      domainDenylist: splitList(domainDenylist),
      storagePathPrefixes: splitList(storagePathPrefixes),
    }
    const normalizedRoles: Array<'owner' | 'admin' | 'member'> = approverRoles.length > 0 ? approverRoles : policy ? [] : ['owner', 'admin']
    const approvers: ApprovalPolicyInput['approvers'] = [
      { type: 'org_role' as const, roles: normalizedRoles },
      ...splitList(webhookApproverUrl).map(webhookUrl => ({ type: 'webhook' as const, webhookUrl })),
    ]
    const payload: ApprovalPolicyInput = {
      workspaceId: workspaceId !== ALL_WORKSPACES ? workspaceId : undefined,
      name: name.trim() || `${decision === 'block' ? 'Block' : 'Ask before'} ${selectedActionName === ANY_ACTION ? 'tool use' : selectedIntegration?.actions[selectedActionName]?.displayName || selectedActionName}`,
      description: description.trim(),
      enabled,
      priority: parsedPriority,
      sources,
      workspaceIntegrationIds: selectedInstance ? [selectedInstance.id] : [],
      integrationAliases: selectedInstance ? [selectedInstance.alias] : [],
      integrationNames: selectedInstance ? [selectedInstance.integrationName] : [],
      actionNames: selectedActionName !== ANY_ACTION ? [selectedActionName] : [],
      connectionStrategies,
      endUserMode,
      decision,
      riskMode,
      rules,
      approvers,
      timeoutSeconds: parsedTimeout,
      defaultOnTimeout,
      approvalAccessMode,
      metadata: { dashboardTemplate: templateId },
    }

    if (!payload.name) {
      toast.error('Rule name is required')
      return
    }
    if (payload.sources?.length === 0) {
      toast.error('Choose at least one source')
      return
    }

    if (needsBroadScopeConfirmation && !confirmedBroadScope) {
      setBroadScopeConfirmation(true)
      return
    }
    setSaving(true)
    try {
      const patch = policy ? approvalPolicyEditorPatch(policy, payload, {
        workspaceId: workspaceId === ALL_WORKSPACES ? null : workspaceId,
        integrationId: selectedWorkspaceIntegrationId === ANY_INTEGRATION ? undefined : selectedWorkspaceIntegrationId,
        actionName: selectedActionName === ANY_ACTION ? undefined : selectedActionName,
        templateId,
      }) : null
      if (patch && Object.keys(patch).length === 0) {
        toast.info('No rule changes to save')
        onOpenChange(false)
        return
      }
      const result = policy
        ? await api.approvalPolicies.update(policy.id, patch!)
        : await api.approvalPolicies.create(payload)
      toast.success(policy ? 'Approval rule updated' : 'Approval rule created')
      onSaved(result.policy)
      onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : 'Failed to save approval rule')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{policy ? 'Edit approval rule' : 'Ask before an action'}</DialogTitle>
          <DialogDescription>
            Choose one connected app and action. Other tools stay available. Optional conditions and reviewer settings are under Advanced.
          </DialogDescription>
        </DialogHeader>

        {!canManage && <p role="status" className="rounded-md border bg-muted/30 p-3 text-sm leading-6">Only an owner or admin can save changes. Your unsaved draft is kept here.</p>}
        <fieldset disabled={saving || !canManage} className="min-w-0 space-y-4">
        {policy && <p className="rounded-md border p-3 text-sm text-muted-foreground">Existing scopes, reviewers, and additional conditions are kept when their fields are unchanged. {integrationChoicesError ? 'App choices could not be loaded; current targets are preserved.' : ''}</p>}
        {integrationChoicesError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">App choices could not load. <Button type="button" variant="outline" size="sm" onClick={() => setIntegrationChoicesAttempt(attempt => attempt + 1)}>Retry app choices</Button></div>}
        <div className="grid gap-4 md:grid-cols-2">
          <div className={cn("space-y-2", !policy && !advancedOpen && "hidden")}>
            <Label htmlFor="approval-policy-name">Rule name (optional)</Label>
            <Input id="approval-policy-name" value={name} onChange={event => setName(event.target.value)} />
          </div>
          <div className={cn("space-y-2", !policy && !advancedOpen && "md:col-span-2")}>
            <Label>Workspace</Label>
            <WorkspaceSelector
              workspaces={workspaces}
              value={workspaceId}
              onValueChange={(value) => {
                scopeChosen.current = true
                setWorkspaceId(value)
                setSelectedWorkspaceIntegrationId(ANY_INTEGRATION)
                setSelectedActionName(ANY_ACTION)
              }}
              mode="filter"
              className="h-10 w-full"
            />
          </div>
          <div className={cn("space-y-2 md:col-span-2", !advancedOpen && "hidden")}>
            <Label htmlFor="approval-policy-description">Description</Label>
            <Textarea
              id="approval-policy-description"
              value={description}
              onChange={event => setDescription(event.target.value)}
              className="min-h-20"
            />
          </div>
        </div>

        <section className="rounded-lg border p-4">
          <div className="mb-3">
            <h3 className="text-sm font-semibold">App and action</h3>
            <p className="text-xs text-muted-foreground">
              Choose the configured app alias and action this rule should affect.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label>App alias</Label>
              <Select
                value={selectedWorkspaceIntegrationId}
                onValueChange={(value) => {
                  scopeChosen.current = true
                  setSelectedWorkspaceIntegrationId(value)
                  setSelectedActionName(ANY_ACTION)
                }}
                disabled={workspaceId === ALL_WORKSPACES || availableWorkspaceIntegrations.length === 0}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY_INTEGRATION}>{policy || advancedOpen ? "All configured apps" : "Choose an app"}</SelectItem>
                  {availableWorkspaceIntegrations.map(item => {
                    const integration = integrationMap.get(item.integrationName)
                    return (
                      <SelectItem key={item.id} value={item.id}>
                        {item.displayName || integration?.displayName || item.integrationName} · {item.alias}
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
              {(workspaceId === ALL_WORKSPACES || workspaceId !== selectedWorkspaceId) && (
                <p className="text-xs text-muted-foreground">Choose a workspace above to load its configured app aliases.</p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Action</Label>
              <Select
                value={selectedActionName}
                onValueChange={value => { scopeChosen.current = true; setSelectedActionName(value) }}
                disabled={!selectedIntegration || actionOptions.length === 0}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY_ACTION}>{policy || advancedOpen ? "All actions" : "Choose an action"}</SelectItem>
                  {selectedActionName !== ANY_ACTION && !actionOptions.some(([name]) => name === selectedActionName) && <SelectItem value={selectedActionName}>{selectedActionName}</SelectItem>}
                  {actionOptions.map(([actionName, action]) => (
                    <SelectItem key={actionName} value={actionName}>
                      {action.displayName || actionName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {actionMetadataLoading && <p role="status" className="text-xs text-muted-foreground">Loading actions…</p>}
              {actionMetadataError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">Actions could not load. <Button type="button" variant="outline" size="sm" onClick={() => setActionMetadataAttempt(attempt => attempt + 1)}>Retry actions</Button></div>}
            </div>
          </div>
        </section>

        <div className="space-y-2">
          <Label>When this action is called</Label>
          <Select value={decision} onValueChange={value => setDecision(value as ApprovalPolicyDecision)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="require_approval">Ask before this action</SelectItem>
              <SelectItem value="block">Block this action</SelectItem>
              {policy && <SelectItem value="notify_only">Notify only (existing advanced rule)</SelectItem>}
              {policy && <SelectItem value="auto_approve">Allow automatically (existing advanced rule)</SelectItem>}
            </SelectContent>
          </Select>
          <p className="text-sm text-muted-foreground">{decision === 'block' ? 'Matching calls are denied. No approval request is created.' : decision === 'notify_only' ? 'Matching calls are recorded without pausing for a decision.' : decision === 'auto_approve' ? 'Matching calls continue automatically.' : policy ? 'Matching calls pause for the saved reviewers and review window. Open Advanced to inspect this rule’s settings.' : 'Matching calls pause for a decision. By default, a project owner or admin can review within one hour.'}</p>
        </div>
        <button
          type="button"
          className="flex w-full items-center justify-between rounded-lg border px-4 py-3 text-left text-sm font-medium transition-colors hover:bg-accent/30"
          onClick={() => setAdvancedOpen(prev => !prev)}
          aria-expanded={advancedOpen}
          aria-controls="approval-rule-advanced"
        >
          <span className="flex items-center gap-2">
            <SlidersHorizontal className="size-4" />
            Advanced: reviewers, conditions, and scope
          </span>
          <ChevronDown className={cn('size-4 transition-transform', advancedOpen && 'rotate-180')} />
        </button>

        {advancedOpen && (
          <section id="approval-rule-advanced" className="space-y-4 rounded-lg border p-4">
            {policy && <details className="rounded-md border p-3"><summary className="cursor-pointer text-sm font-medium">View all configured scopes, conditions, and reviewers</summary><p className="mt-2 text-xs text-muted-foreground">Additional targets and API-defined conditions remain unchanged unless you edit their corresponding control.</p><pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify({ mcpServerIds: policy.mcpServerIds, appTargets: policy.workspaceIntegrationIds, aliases: policy.integrationAliases, integrations: policy.integrationNames, actions: policy.actionNames, conditions: policy.rules, reviewers: policy.approvers, reuseWindowSeconds: policy.reuseWindowSeconds }, null, 2)}</pre></details>}

        <section className="rounded-lg border p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">Execution sources</h3>
              <p className="text-xs text-muted-foreground">Choose where gated requests can originate.</p>
            </div>
            <Badge variant="outline" className="text-xs">{sources.length} selected</Badge>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {SOURCE_OPTIONS.map(option => (
              <label key={option.value} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                <Checkbox
                  checked={sources.includes(option.value)}
                  onCheckedChange={checked => setSources(toggleValue(sources, option.value, Boolean(checked)))}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
        </section>

        <section className="grid gap-4 md:grid-cols-4">
          <div className="space-y-2">
            <Label>Approver roles</Label>
            <div className="space-y-2 rounded-lg border p-3">
              {(['owner', 'admin', 'member'] as const).map(role => (
                <label key={role} className="flex items-center gap-2 text-sm capitalize">
                  <Checkbox
                    checked={approverRoles.includes(role)}
                    onCheckedChange={checked => setApproverRoles(toggleValue(approverRoles, role, Boolean(checked)))}
                  />
                  {role}
                </label>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="approval-timeout">Timeout</Label>
            <Select value={timeoutSeconds} onValueChange={setTimeoutSeconds}>
              <SelectTrigger id="approval-timeout"><SelectValue /></SelectTrigger>
              <SelectContent>
                {!['900', '3600', '14400', '86400', '604800'].includes(timeoutSeconds) && <SelectItem value={timeoutSeconds}>{formatDuration(Number(timeoutSeconds))} (configured)</SelectItem>}
                <SelectItem value="900">15 minutes</SelectItem>
                <SelectItem value="3600">1 hour</SelectItem>
                <SelectItem value="14400">4 hours</SelectItem>
                <SelectItem value="86400">24 hours</SelectItem>
                <SelectItem value="604800">7 days</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Reviewer access</Label>
            <Select value={approvalAccessMode} onValueChange={value => setApprovalAccessMode(value as ApprovalAccessMode)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {ACCESS_MODE_OPTIONS.map(option => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {ACCESS_MODE_OPTIONS.find(option => option.value === approvalAccessMode)?.description}
            </p>
          </div>
          <div className="space-y-2">
            <Label>Rule status</Label>
            <div className="flex h-10 items-center justify-between rounded-md border px-3">
              <span className="text-sm">{enabled ? 'Enabled' : 'Disabled'}</span>
              <Switch checked={enabled} onCheckedChange={setEnabled} />
            </div>
          </div>
        </section>


            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <Label>End-user mode</Label>
                <Select value={endUserMode} onValueChange={value => setEndUserMode(value as typeof endUserMode)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="any">Any execution</SelectItem>
                    <SelectItem value="end_user_present">End user present</SelectItem>
                    <SelectItem value="no_end_user">No end user</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Risk matching</Label>
                <Select value={riskMode} onValueChange={value => setRiskMode(value as ApprovalRiskMode)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="always">Always match</SelectItem>
                    <SelectItem value="rules">Rules only</SelectItem>
                    <SelectItem value="model_assisted">Model assisted</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Priority</Label>
                <Input value={priority} onChange={event => setPriority(event.target.value)} inputMode="numeric" />
              </div>
              <div className="space-y-2">
                <Label>On timeout</Label>
                <Select value={defaultOnTimeout} onValueChange={value => setDefaultOnTimeout(value as typeof defaultOnTimeout)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="reject">Reject</SelectItem>
                    <SelectItem value="expire">Expire only</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              {actionCategories && <div className="space-y-2"><Label>Existing action categories</Label><p className="text-sm text-amber-600">{actionCategories}. Current execution does not supply category labels, so this condition will not match. Choose an explicit app and action when replacing this rule. This edit preserves the existing condition.</p></div>}
              <div className="space-y-2">
                <Label htmlFor="amount-threshold-path">Amount path</Label>
                <Input id="amount-threshold-path" value={amountThresholdPath} onChange={event => setAmountThresholdPath(event.target.value)} placeholder="amount, total.value" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="amount-threshold-value">Amount threshold</Label>
                <Input id="amount-threshold-value" value={amountThresholdValue} onChange={event => setAmountThresholdValue(event.target.value)} inputMode="decimal" placeholder="500" />
              </div>
            </div>

            <div>
              <Label>Connection strategies</Label>
              <div className="mt-2 grid gap-2 md:grid-cols-3">
                {STRATEGY_OPTIONS.map(option => (
                  <label key={option.value} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                    <Checkbox
                      checked={connectionStrategies.includes(option.value)}
                      onCheckedChange={checked => setConnectionStrategies(toggleValue(connectionStrategies, option.value, Boolean(checked)))}
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="recipient-allowlist">Recipient allowlist</Label>
                <Input id="recipient-allowlist" value={recipientAllowlist} onChange={event => setRecipientAllowlist(event.target.value)} placeholder="finance@acme.com, *@acme.com" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="recipient-denylist">Recipient denylist</Label>
                <Input id="recipient-denylist" value={recipientDenylist} onChange={event => setRecipientDenylist(event.target.value)} placeholder="external@example.com" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="domain-allowlist">Domain allowlist</Label>
                <Input id="domain-allowlist" value={domainAllowlist} onChange={event => setDomainAllowlist(event.target.value)} placeholder="example.com, acme.com" />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="domain-denylist">Domain denylist</Label>
                <Input id="domain-denylist" value={domainDenylist} onChange={event => setDomainDenylist(event.target.value)} placeholder="competitor.com" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="storage-prefixes">Storage prefixes</Label>
                <Input id="storage-prefixes" value={storagePathPrefixes} onChange={event => setStoragePathPrefixes(event.target.value)} placeholder="/exports, storage/private" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="webhook-approver">Webhook approver</Label>
                <Input id="webhook-approver" value={webhookApproverUrl} onChange={event => setWebhookApproverUrl(event.target.value)} placeholder="https://app.example.com/weavz/approvals" />
              </div>
            </div>
          </section>
        )}

        </fieldset>
        {broadScopeConfirmation && needsBroadScopeConfirmation && <div role="alert" className="rounded-md border border-primary/30 bg-primary/5 p-4 text-sm leading-7">
          <h3 className="font-semibold">Confirm the rule's scope</h3>
          <p>This rule will apply to {scopeSummary}. Confirm this coverage before saving.</p>
        </div>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => void save(broadScopeConfirmation)} disabled={saving || !canManage}>
            {saving ? 'Saving...' : broadScopeConfirmation && needsBroadScopeConfirmation ? 'Confirm broad scope and save' : policy ? 'Save changes' : 'Save rule'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PolicyDecisionBadge({ decision }: { decision: ApprovalPolicyDecision }) {
  const labels: Record<ApprovalPolicyDecision, string> = {
    require_approval: 'Ask before action',
    notify_only: 'Notify only',
    block: 'Block',
    auto_approve: 'Auto approve',
  }
  const icon = decision === 'require_approval'
    ? CheckCircle2
    : decision === 'block'
      ? XCircle
      : decision === 'notify_only'
        ? AlertTriangle
        : Clock
  const Icon = icon
  return (
    <Badge variant="outline" className="gap-1 text-xs">
      <Icon className="size-3" />
      {labels[decision]}
    </Badge>
  )
}

function filterApprovals(
  approvals: ApprovalRequest[],
  options: {
    source: ApprovalSource | 'all'
    status: ApprovalRequestStatus | 'all'
    query: string
    integrationMap: Map<string, IntegrationSummary>
    workspaceMap: Map<string, Workspace>
  },
) {
  const query = options.query.trim().toLowerCase()
  return approvals.filter(approval => {
    if (options.source !== 'all' && approval.source !== options.source) return false
    if (options.status !== 'all' && approval.status !== options.status) return false
    if (!query) return true
    const integration = options.integrationMap.get(approval.integrationName)
    const workspace = approval.workspaceId ? options.workspaceMap.get(approval.workspaceId) : null
    const searchable = [
      approval.id,
      approval.integrationName,
      approval.integrationAlias,
      integration?.displayName,
      approval.actionName,
      workspace?.name,
      approval.requestedByType,
    ].filter(Boolean).join(' ').toLowerCase()
    return searchable.includes(query)
  })
}

function toggleValue<T>(values: T[], value: T, checked: boolean) {
  if (checked) return values.includes(value) ? values : [...values, value]
  return values.filter(item => item !== value)
}

function splitList(value: string) {
  return value
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
}

function buildAmountThresholds(path: string, value: string) {
  const normalizedPath = path.trim()
  const amount = Number(value)
  if (!normalizedPath || !Number.isFinite(amount)) return []
  return [{ path: normalizedPath, gte: amount }]
}

function hasRules(policy: ApprovalPolicy) {
  return Boolean(
    policy.rules.domainAllowlist?.length ||
    policy.rules.domainDenylist?.length ||
    policy.rules.storagePathPrefixes?.length ||
    policy.rules.recipientAllowlist?.length ||
    policy.rules.recipientDenylist?.length ||
    policy.rules.amountThresholds?.length,
  )
}

function isToday(date: string | null) {
  if (!date) return false
  const value = new Date(date)
  const now = new Date()
  return value.getFullYear() === now.getFullYear() &&
    value.getMonth() === now.getMonth() &&
    value.getDate() === now.getDate()
}

function formatDuration(seconds: number) {
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h`
  return `${Math.round(seconds / 86400)}d`
}
