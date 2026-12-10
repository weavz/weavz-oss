import { createFileRoute } from '@tanstack/react-router'
import { useDeferredValue, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  AlertTriangle,
  Building2,
  Cable,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Database,
  Gift,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  UserCog,
  Users,
  Workflow,
  Zap,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/page-header'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { EmptyState } from '@/components/empty-state'
import { CopyButton } from '@/components/copy-button'
import { api, ApiError, type AdminCreateEntitlementGrantInput, type AdminCreateVoucherInput, type AdminEntitlementGrant, type AdminOverviewResponse, type AdminOrganizationSummary, type AdminVoucher, type AdminVouchersResponse, type AdminWorkspaceSummary, type AdminUserSummary } from '@/lib/api'
import { cn, formatDate, formatRelativeDate } from '@/lib/utils'
import { clearDashboardClientState } from '@/lib/query-client'

export const Route = createFileRoute('/_dashboard/admin')({
  component: AdminPage,
})

type AdminTab = 'overview' | 'organizations' | 'entitlements' | 'vouchers' | 'workspaces' | 'people' | 'operations'
type AdminPlanGrantName = Extract<AdminCreateEntitlementGrantInput, { type: 'plan' }>['plan']
type CreatedVoucherResult = { voucher: AdminVoucher; code: string }

const ADMIN_OVERVIEW_QUERY_KEY = ['admin', 'overview'] as const
const ADMIN_VOUCHERS_QUERY_KEY = ['admin', 'vouchers'] as const

const PLAN_GRANT_OPTIONS = [
  { value: 'pro', label: 'Pro', detail: 'Production MCP workflows' },
  { value: 'team', label: 'Team', detail: 'Team capacity and custom OAuth apps' },
  { value: 'scale', label: 'Scale', detail: 'High-volume execution capacity' },
  { value: 'enterprise', label: 'Enterprise', detail: 'Unlimited/custom internal entitlement' },
] as const

const ADDON_GRANT_OPTIONS = [
  { id: 'extra_actions_100k', label: '100K Extra Actions', detail: '+100,000 actions/month' },
  { id: 'extra_actions_500k', label: '500K Extra Actions', detail: '+500,000 actions/month' },
  { id: 'extra_actions_1m', label: '1M Extra Actions', detail: '+1,000,000 actions/month' },
  { id: 'extra_sandbox_10h', label: '+10 Hours Sandbox', detail: '+10 hours sandbox time/month' },
  { id: 'extra_sandbox_50h', label: '+50 Hours Sandbox', detail: '+50 hours sandbox time/month' },
  { id: 'extra_sandbox_200h', label: '+200 Hours Sandbox', detail: '+200 hours sandbox time/month' },
  { id: 'extra_storage_10gb', label: '+10 GB Storage', detail: '+10 GB storage capacity' },
  { id: 'extra_storage_50gb', label: '+50 GB Storage', detail: '+50 GB storage capacity' },
  { id: 'extra_storage_250gb', label: '+250 GB Storage', detail: '+250 GB storage capacity' },
  { id: 'extra_kv_100k', label: '+100K KV Entries', detail: '+100,000 KV entries' },
  { id: 'extra_kv_1m', label: '+1M KV Entries', detail: '+1,000,000 KV entries' },
] as const

function formatNumber(value: number | null | undefined): string {
  return (value ?? 0).toLocaleString()
}

function formatCompact(value: number | null | undefined): string {
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value ?? 0)
}

function formatOptionalDate(value: string | null | undefined): string {
  return value ? formatDate(value) : 'Never'
}

function relativeOrNever(value: string | null | undefined): string {
  return value ? formatRelativeDate(value) : 'Never'
}

function apiErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status === 403) {
    return 'This dashboard is limited to recognized product admins.'
  }
  if (err instanceof ApiError) return `${err.rawMessage} (${err.status} ${err.code})`
  return err instanceof Error ? err.message : 'Failed to load admin dashboard'
}

function percent(value: number, limit: number | null | undefined): number | null {
  if (!limit || limit <= 0) return null
  return Math.min(100, Math.round((value / limit) * 100))
}

function humanize(value: string | null | undefined): string {
  if (!value) return 'Unknown'
  return value.replace(/[._-]+/g, ' ').replace(/\b\w/g, char => char.toUpperCase())
}

function planTone(plan: string): 'default' | 'secondary' | 'outline' {
  if (plan === 'enterprise' || plan === 'scale') return 'default'
  if (plan === 'team' || plan === 'pro') return 'secondary'
  return 'outline'
}

function statusTone(status: string | null | undefined): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'attention' || status === 'failed' || status === 'error' || status === 'expired') return 'destructive'
  if (status === 'active' || status === 'success') return 'default'
  if (status === 'quiet' || status === 'pending') return 'secondary'
  return 'outline'
}

function emailChips(value: string | null | undefined, limit = 2): string[] {
  if (!value) return []
  return value.split(',').map(email => email.trim()).filter(Boolean).slice(0, limit)
}

function emailOverflow(value: string | null | undefined, limit = 2): number {
  if (!value) return 0
  return Math.max(0, value.split(',').map(email => email.trim()).filter(Boolean).length - limit)
}

function grantTitle(grant: AdminEntitlementGrant): string {
  if (grant.type === 'plan') return `${humanize(grant.plan)} plan`
  const match = ADDON_GRANT_OPTIONS.find(addon => addon.id === grant.addonId)
  return match?.label ?? humanize(grant.addonId)
}

function grantDetail(grant: AdminEntitlementGrant): string {
  if (grant.type === 'plan') return 'Temporary subscription entitlement'
  const match = ADDON_GRANT_OPTIONS.find(addon => addon.id === grant.addonId)
  const base = match?.detail ?? 'Temporary add-on capacity'
  return grant.quantity > 1 ? `${base} x ${grant.quantity}` : base
}

function voucherTitle(voucher: Pick<AdminVoucher, 'type' | 'plan' | 'addonId' | 'quantity'>): string {
  if (voucher.type === 'plan') return `${humanize(voucher.plan)} plan`
  const match = ADDON_GRANT_OPTIONS.find(addon => addon.id === voucher.addonId)
  return match?.label ?? humanize(voucher.addonId)
}

function voucherDetail(voucher: Pick<AdminVoucher, 'type' | 'addonId' | 'quantity' | 'durationMonths'>): string {
  const duration = `${voucher.durationMonths} month${voucher.durationMonths === 1 ? '' : 's'}`
  if (voucher.type === 'plan') return `${duration} of plan access`
  const match = ADDON_GRANT_OPTIONS.find(addon => addon.id === voucher.addonId)
  const base = match?.detail ?? 'Temporary add-on capacity'
  return `${duration}; ${voucher.quantity > 1 ? `${base} x ${voucher.quantity}` : base}`
}

function voucherStatusTone(status: string): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'revoked' || status === 'expired' || status === 'exhausted') return 'destructive'
  if (status === 'active') return 'default'
  if (status === 'scheduled') return 'secondary'
  return 'outline'
}

function redemptionLimitText(voucher: AdminVoucher): string {
  return voucher.maxRedemptions === null
    ? `${formatNumber(voucher.redemptionCount)} used`
    : `${formatNumber(voucher.redemptionCount)} / ${formatNumber(voucher.maxRedemptions)}`
}

function parseBoundedInteger(value: string, min: number, max: number): number {
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed)) return min
  return Math.max(min, Math.min(max, parsed))
}

function healthCopy(data: AdminOverviewResponse): { label: string; tone: 'ok' | 'warn'; detail: string } {
  const issues = data.overview.pendingApprovals + data.overview.connectionsNeedingAttention + data.overview.suspendedWorkspaces + data.webhookHealth.failedLast24h
  if (issues === 0) return { label: 'Healthy', tone: 'ok', detail: 'No pending approvals, failed webhooks, or suspended workspace flags in the snapshot.' }
  return { label: 'Attention', tone: 'warn', detail: `${formatNumber(issues)} operational item${issues === 1 ? '' : 's'} need review.` }
}

function AdminPage() {
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState<AdminTab>('overview')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [planFilter, setPlanFilter] = useState('all')
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null)
  const [grantOrg, setGrantOrg] = useState<AdminOrganizationSummary | null>(null)
  const [voucherDialogOpen, setVoucherDialogOpen] = useState(false)
  const [createdVoucherResult, setCreatedVoucherResult] = useState<CreatedVoucherResult | null>(null)
  const deferredSearch = useDeferredValue(search.trim().toLowerCase())

  const overviewQuery = useQuery({
    queryKey: ADMIN_OVERVIEW_QUERY_KEY,
    queryFn: api.admin.overview,
    staleTime: 20_000,
    retry: false,
  })

  const createGrantMutation = useMutation({
    mutationFn: ({ orgId, grant }: { orgId: string; grant: AdminCreateEntitlementGrantInput }) =>
      api.admin.createEntitlementGrant(orgId, grant),
    onSuccess: async ({ grant }) => {
      toast.success(`${grantTitle(grant)} granted`)
      setGrantOrg(null)
      await queryClient.invalidateQueries({ queryKey: ADMIN_OVERVIEW_QUERY_KEY })
    },
    onError: (err) => toast.error(apiErrorMessage(err)),
  })

  const revokeGrantMutation = useMutation({
    mutationFn: api.admin.revokeEntitlementGrant,
    onSuccess: async ({ grant }) => {
      toast.success(`${grantTitle(grant)} revoked`)
      await queryClient.invalidateQueries({ queryKey: ADMIN_OVERVIEW_QUERY_KEY })
    },
    onError: (err) => toast.error(apiErrorMessage(err)),
  })

  const vouchersQuery = useQuery({
    queryKey: ADMIN_VOUCHERS_QUERY_KEY,
    queryFn: api.admin.vouchers,
    staleTime: 20_000,
    retry: false,
    enabled: activeTab === 'vouchers',
  })

  const createVoucherMutation = useMutation({
    mutationFn: api.admin.createVoucher,
    onSuccess: async (result) => {
      setCreatedVoucherResult(result)
      setVoucherDialogOpen(true)
      toast.success(`${result.voucher.name} created`)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ADMIN_VOUCHERS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ADMIN_OVERVIEW_QUERY_KEY }),
      ])
    },
    onError: (err) => toast.error(apiErrorMessage(err)),
  })

  const revokeVoucherMutation = useMutation({
    mutationFn: api.admin.revokeVoucher,
    onSuccess: async ({ voucher }) => {
      toast.success(`${voucher.name} disabled`)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ADMIN_VOUCHERS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ADMIN_OVERVIEW_QUERY_KEY }),
      ])
    },
    onError: (err) => toast.error(apiErrorMessage(err)),
  })

  const forbidden = overviewQuery.error instanceof ApiError && overviewQuery.error.status === 403
  const data = forbidden ? null : overviewQuery.data ?? null
  const loading = overviewQuery.isPending
  const refreshing = overviewQuery.isFetching && !overviewQuery.isPending
  const vouchersRefreshing = vouchersQuery.isFetching && !vouchersQuery.isPending
  const pageRefreshing = refreshing || (activeTab === 'vouchers' && vouchersQuery.isFetching)
  const error = overviewQuery.error ? apiErrorMessage(overviewQuery.error) : null

  useEffect(() => {
    if (overviewQuery.error instanceof ApiError && overviewQuery.error.status === 403) {
      clearDashboardClientState()
    }
  }, [overviewQuery.error])

  const plans = useMemo(() => {
    if (!data) return []
    return Array.from(new Set(data.organizations.map(org => org.plan))).sort()
  }, [data])

  const filteredOrganizations = useMemo(() => {
    if (!data) return []
    return data.organizations.filter(org => {
      const matchesSearch = !deferredSearch
        || org.name.toLowerCase().includes(deferredSearch)
        || org.id.toLowerCase().includes(deferredSearch)
        || (org.slug ?? '').toLowerCase().includes(deferredSearch)
      const matchesStatus = statusFilter === 'all' || org.status === statusFilter
      const matchesPlan = planFilter === 'all' || org.plan === planFilter
      return matchesSearch && matchesStatus && matchesPlan
    })
  }, [data, deferredSearch, statusFilter, planFilter])

  const selectedOrg = useMemo(() => {
    if (!data || !selectedOrgId) return null
    return data.organizations.find(org => org.id === selectedOrgId) ?? null
  }, [data, selectedOrgId])

  const filteredWorkspaces = useMemo(() => {
    if (!data) return []
    return data.workspaces.filter(workspace => {
      const matchesOrg = !selectedOrgId || workspace.orgId === selectedOrgId
      const matchesSearch = !deferredSearch
        || workspace.name.toLowerCase().includes(deferredSearch)
        || workspace.slug.toLowerCase().includes(deferredSearch)
        || workspace.orgName.toLowerCase().includes(deferredSearch)
      return matchesOrg && matchesSearch
    })
  }, [data, deferredSearch, selectedOrgId])

  const filteredUsers = useMemo(() => {
    if (!data) return []
    return data.users.filter(user => {
      return !deferredSearch
        || user.name.toLowerCase().includes(deferredSearch)
        || user.email.toLowerCase().includes(deferredSearch)
        || user.id.toLowerCase().includes(deferredSearch)
    })
  }, [data, deferredSearch])

  if (loading) {
    return <AdminLoadingState />
  }

  if (error && !data) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Admin"
          description="Internal product operations console"
          icon={ShieldCheck}
        >
          <Button size="sm" variant="outline" onClick={() => overviewQuery.refetch()} disabled={pageRefreshing}>
            <RefreshCw className={cn('mr-2 size-4', pageRefreshing && 'animate-spin')} />
            Retry
          </Button>
        </PageHeader>
        <Alert variant="destructive" className="text-foreground">
          <AlertTriangle className="size-4" />
          <AlertTitle>Admin dashboard unavailable</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </div>
    )
  }

  if (!data) return null

  const health = healthCopy(data)
  const limitedLists = [
    ['organizations', data.organizations.length, data.overview.organizations],
    ['workspaces', data.workspaces.length, data.overview.workspaces],
    ['users', data.users.length, data.overview.users],
    ['active grants', data.entitlementGrants.length, data.overview.activeEntitlementGrants],
  ].filter(([, loaded, total]) => Number(loaded) < Number(total))
  const showSearch = activeTab === 'organizations' || activeTab === 'workspaces' || activeTab === 'people'
  const showOrgFilters = activeTab === 'organizations'

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admin"
        description="Internal platform health console."
        icon={ShieldCheck}
      >
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Updated {formatRelativeDate(data.generatedAt)}</span>
          <Badge variant={data.billingEnabled ? 'default' : 'secondary'}>
            {data.billingEnabled ? 'Billing enforced' : 'Billing relaxed'}
          </Badge>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            void overviewQuery.refetch()
            if (activeTab === 'vouchers') void vouchersQuery.refetch()
          }}
          disabled={pageRefreshing}
        >
          <RefreshCw className={cn('mr-2 size-4', pageRefreshing && 'animate-spin')} />
          Refresh
        </Button>
      </PageHeader>

      {error ? (
        <Alert variant="destructive" className="text-foreground">
          <AlertTriangle className="size-4" />
          <AlertTitle>Refresh failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {limitedLists.length > 0 ? (
        <Alert>
          <AlertTriangle className="size-4" />
          <AlertTitle>Some lists show a limited snapshot</AlertTitle>
          <AlertDescription>
            Platform totals include all records. Lists and search cover {limitedLists.map(([name, loaded, total]) => `${loaded} of ${total} ${name}`).join(', ')}.
          </AlertDescription>
        </Alert>
      ) : null}

      <Card className="border-border/70 bg-muted/20">
        <CardContent className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <div className={cn(
              'mt-0.5 rounded-lg p-2',
              health.tone === 'ok' ? 'bg-success/10 text-success' : 'bg-warning/10 text-warning',
            )}>
              {health.tone === 'ok' ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold">Platform status: {health.label}</p>
                <Badge variant="outline">
                  <span className="sm:hidden">{formatNumber(data.overview.activeOrganizations30d)} active projects</span>
                  <span className="hidden sm:inline">{formatNumber(data.overview.activeOrganizations30d)} active projects in 30d</span>
                </Badge>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{health.detail}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4 lg:w-[28rem]">
            <MiniStatus label="Approvals" value={data.overview.pendingApprovals} tone={data.overview.pendingApprovals > 0 ? 'warn' : 'ok'} />
            <MiniStatus label="Connections" value={data.overview.connectionsNeedingAttention} tone={data.overview.connectionsNeedingAttention > 0 ? 'warn' : 'ok'} />
            <MiniStatus label="Webhooks 24h" value={data.webhookHealth.failedLast24h} tone={data.webhookHealth.failedLast24h > 0 ? 'warn' : 'ok'} />
            <MiniStatus label="Suspended" value={data.overview.suspendedWorkspaces} tone={data.overview.suspendedWorkspaces > 0 ? 'warn' : 'ok'} />
          </div>
        </CardContent>
      </Card>

      <Tabs value={activeTab} onValueChange={value => setActiveTab(value as AdminTab)} className="space-y-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="overview" className="px-2 text-xs sm:px-3 sm:text-sm">Overview</TabsTrigger>
            <TabsTrigger value="organizations" className="px-2 text-xs sm:px-3 sm:text-sm">
              <span className="sm:hidden">Orgs</span>
              <span className="hidden sm:inline">Projects</span>
            </TabsTrigger>
            <TabsTrigger value="entitlements" className="px-2 text-xs sm:px-3 sm:text-sm">
              <span className="sm:hidden">Grants</span>
              <span className="hidden sm:inline">Entitlements</span>
            </TabsTrigger>
            <TabsTrigger value="vouchers" className="px-2 text-xs sm:px-3 sm:text-sm">Vouchers</TabsTrigger>
            <TabsTrigger value="workspaces" className="px-2 text-xs sm:px-3 sm:text-sm">
              <span className="sm:hidden">Spaces</span>
              <span className="hidden sm:inline">Workspaces</span>
            </TabsTrigger>
            <TabsTrigger value="people" className="px-2 text-xs sm:px-3 sm:text-sm">People</TabsTrigger>
            <TabsTrigger value="operations" className="px-2 text-xs sm:px-3 sm:text-sm">
              <span className="sm:hidden">Ops</span>
              <span className="hidden sm:inline">Operations</span>
            </TabsTrigger>
          </TabsList>
          {showSearch ? (
            <div className="flex w-full flex-col gap-2 sm:flex-row xl:w-auto">
              <div className="relative min-w-0 sm:w-80">
                <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                  placeholder={`Search ${activeTab}, ids...`}
                  className="pl-9"
                />
              </div>
              {showOrgFilters ? (
                <>
                  <Select value={planFilter} onValueChange={setPlanFilter}>
                    <SelectTrigger className="w-full sm:w-36">
                      <SelectValue placeholder="Plan" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All plans</SelectItem>
                      {plans.map(plan => <SelectItem key={plan} value={plan}>{humanize(plan)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Select value={statusFilter} onValueChange={setStatusFilter}>
                    <SelectTrigger className="w-full sm:w-40">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All statuses</SelectItem>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="attention">Attention</SelectItem>
                      <SelectItem value="quiet">Quiet</SelectItem>
                    </SelectContent>
                  </Select>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        <TabsContent value="overview" className="space-y-6">
          <OverviewTab data={data} setActiveTab={setActiveTab} />
        </TabsContent>

        <TabsContent value="organizations" className="space-y-4">
          <SectionHeader
            title="Projects"
            description={`${formatNumber(filteredOrganizations.length)} of ${formatNumber(data.organizations.length)} customers in this snapshot`}
          />
          <OrganizationsTable
            organizations={filteredOrganizations}
            onViewWorkspaces={(orgId) => {
              setSelectedOrgId(orgId)
              setActiveTab('workspaces')
            }}
            onGrant={(org) => setGrantOrg(org)}
          />
        </TabsContent>

        <TabsContent value="entitlements" className="space-y-4">
          <EntitlementsTab
            data={data}
            organizations={data.organizations}
            onGrant={(org) => setGrantOrg(org)}
            onRevoke={(grantId) => revokeGrantMutation.mutate(grantId)}
            revokePending={revokeGrantMutation.isPending}
            revokingGrantId={revokeGrantMutation.variables ?? null}
          />
        </TabsContent>

        <TabsContent value="vouchers" className="space-y-4">
          <VouchersTab
            data={vouchersQuery.data ?? null}
            loading={vouchersQuery.isPending}
            refreshing={vouchersRefreshing}
            error={vouchersQuery.error ? apiErrorMessage(vouchersQuery.error) : null}
            onRefresh={() => vouchersQuery.refetch()}
            onCreate={() => {
              setCreatedVoucherResult(null)
              setVoucherDialogOpen(true)
            }}
            onRevoke={(voucherId) => revokeVoucherMutation.mutate(voucherId)}
            revokePending={revokeVoucherMutation.isPending}
            revokingVoucherId={revokeVoucherMutation.variables ?? null}
          />
        </TabsContent>

        <TabsContent value="workspaces" className="space-y-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <SectionHeader
              title="Workspaces"
              description={selectedOrg ? `${selectedOrg.name} workspace inventory` : 'Workspace, integration, connection, and MCP server inventory'}
            />
            <Select value={selectedOrgId ?? 'all'} onValueChange={value => setSelectedOrgId(value === 'all' ? null : value)}>
              <SelectTrigger className="w-full lg:w-72">
                <SelectValue placeholder="All projects" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All projects</SelectItem>
                {data.organizations.map(org => <SelectItem key={org.id} value={org.id}>{org.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <WorkspacesTable workspaces={filteredWorkspaces} />
        </TabsContent>

        <TabsContent value="people" className="space-y-6">
          <PeopleTab data={data} users={filteredUsers} />
        </TabsContent>

        <TabsContent value="operations" className="space-y-6">
          <OperationsTab data={data} />
        </TabsContent>
      </Tabs>

      <EntitlementGrantDialog
        org={grantOrg}
        open={Boolean(grantOrg)}
        pending={createGrantMutation.isPending}
        onOpenChange={(open) => {
          if (!open && !createGrantMutation.isPending) setGrantOrg(null)
        }}
        onSubmit={(grant) => {
          if (!grantOrg) return
          createGrantMutation.mutate({ orgId: grantOrg.id, grant })
        }}
      />
      <VoucherDialog
        open={voucherDialogOpen}
        pending={createVoucherMutation.isPending}
        createdVoucher={createdVoucherResult}
        onOpenChange={(open) => {
          if (createVoucherMutation.isPending) return
          setVoucherDialogOpen(open)
          if (!open) setCreatedVoucherResult(null)
        }}
        onCreatedClear={() => setCreatedVoucherResult(null)}
        onSubmit={(voucher) => createVoucherMutation.mutate(voucher)}
      />
    </div>
  )
}

function AdminLoadingState() {
  return (
    <div className="space-y-6">
      <PageHeader title="Admin" description="Internal product operations console" icon={ShieldCheck} />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, index) => (
          <Card key={index}>
            <CardHeader className="space-y-2 pb-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-7 w-16" />
            </CardHeader>
            <CardContent><Skeleton className="h-3 w-32" /></CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardContent className="p-4">
          <Skeleton className="h-72 w-full" />
        </CardContent>
      </Card>
    </div>
  )
}

function OverviewTab({ data, setActiveTab }: { data: AdminOverviewResponse; setActiveTab: (tab: AdminTab) => void }) {
  const metrics: Array<{ label: string; value: string; detail: string; icon: LucideIcon; tone?: string; tab?: AdminTab }> = [
    { label: 'Projects', value: formatNumber(data.overview.organizations), detail: `${formatNumber(data.overview.activeOrganizations30d)} active in 30d`, icon: Building2, tab: 'organizations' },
    { label: 'Users', value: formatNumber(data.overview.users), detail: `${formatNumber(data.overview.orgAdminUsers)} org admins/owners`, icon: Users, tab: 'people' },
    { label: 'Workspaces', value: formatNumber(data.overview.workspaces), detail: `${formatNumber(data.overview.suspendedWorkspaces)} suspended`, icon: Workflow, tone: data.overview.suspendedWorkspaces > 0 ? 'warning' : undefined, tab: 'workspaces' },
    { label: 'Connections', value: formatNumber(data.overview.activeConnections + data.overview.connectionsNeedingAttention), detail: `${formatNumber(data.overview.activeConnections)} active, ${formatNumber(data.overview.connectionsNeedingAttention)} need attention`, icon: Cable, tone: data.overview.connectionsNeedingAttention > 0 ? 'warning' : undefined, tab: 'operations' },
    { label: 'MCP endpoints', value: formatNumber(data.overview.mcpServers), detail: `${formatNumber(data.overview.codeMcpServers)} Code Mode · includes legacy`, icon: Server, tab: 'operations' },
    { label: 'API keys', value: formatNumber(data.overview.apiKeys), detail: `${formatNumber(data.apiKeyHealth.usedLast30d)} used in 30d`, icon: KeyRound, tab: 'operations' },
    { label: 'Actions this month', value: formatCompact(data.overview.actionExecutionsThisMonth), detail: `${formatCompact(data.overview.codeExecutionsThisMonth)} Code Mode runs`, icon: Activity, tab: 'operations' },
    { label: 'Entitlement grants', value: formatNumber(data.overview.activeEntitlementGrants), detail: 'Active manual capacity grants', icon: Gift, tab: 'entitlements' },
  ]

  return (
    <>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {metrics.map(metric => (
          <button
            key={metric.label}
            type="button"
            className="cursor-pointer text-left"
            onClick={() => metric.tab && setActiveTab(metric.tab)}
          >
            <MetricCard {...metric} />
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Plan And Usage Summary</CardTitle>
          </CardHeader>
          <CardContent>
            {data.planSummaries.length === 0 ? (
              <EmptyState title="No billing data" description="Plan rows will appear after projects exist." icon={CreditCard} />
            ) : (
              <div className="space-y-3">
                {data.planSummaries.map(plan => {
                  const includedActions = plan.limits.actions === null ? null : plan.limits.actions * plan.organizationCount
                  const actionPct = includedActions ? plan.actionExecutionsThisMonth / includedActions * 100 : null
                  const actionPctLabel = actionPct !== null && actionPct > 0 && actionPct < 1 ? '<1' : Math.round(actionPct ?? 0)
                  const orgLabel = plan.organizationCount === 1 ? 'project' : 'projects'
                  return (
                    <div key={plan.plan} className="rounded-lg border p-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <Badge variant={planTone(plan.plan)}>{humanize(plan.plan)}</Badge>
                          <span className="text-sm text-muted-foreground">{formatNumber(plan.organizationCount)} {orgLabel}</span>
                        </div>
                        <span className="text-sm font-medium">{formatCompact(plan.actionExecutionsThisMonth)} actions</span>
                      </div>
                      <div className="mt-3 h-2 rounded-full bg-muted">
                        <div
                          className="h-2 rounded-full bg-primary"
                          style={{ width: `${Math.min(100, actionPct ?? 0)}%` }}
                        />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>{actionPct === null ? 'Unlimited base plan capacity' : `${actionPctLabel}% of base plan capacity across ${formatNumber(plan.organizationCount)} ${orgLabel}`}</span>
                        <span>{formatCompact(plan.codeExecutionsThisMonth)} code runs</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Recent Activity</CardTitle>
          </CardHeader>
          <CardContent>
            <ActivityList events={data.recentActivity.slice(0, 8)} />
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <HealthPanel
          title="Webhook Delivery"
          icon={Zap}
          rows={[
            ['Succeeded in 24h', formatNumber(data.webhookHealth.successLast24h)],
            ['Failed in 24h', formatNumber(data.webhookHealth.failedLast24h)],
            ['Retrying', formatNumber(data.webhookHealth.retrying)],
            ['Latest delivery', relativeOrNever(data.webhookHealth.latestDeliveredAt)],
          ]}
        />
        <HealthPanel
          title="API Key Posture"
          icon={KeyRound}
          rows={[
            ['Total keys', formatNumber(data.apiKeyHealth.total)],
            ['Used in 30d', formatNumber(data.apiKeyHealth.usedLast30d)],
            ['Never used', formatNumber(data.apiKeyHealth.neverUsed)],
            ['Latest use', relativeOrNever(data.apiKeyHealth.latestUsedAt)],
          ]}
        />
        <HealthPanel
          title="Admin Access"
          icon={UserCog}
          rows={[
            ['Signed in as', data.admin.user.email],
            ['Recognized admins', formatNumber(data.adminEmails.length)],
            ['Product admins in users', formatNumber(data.overview.productAdminUsers)],
            ['Org admins/owners', formatNumber(data.overview.orgAdminUsers)],
          ]}
        />
      </div>
    </>
  )
}

function MetricCard({ label, value, detail, icon: Icon, tone }: { label: string; value: string; detail: string; icon: LucideIcon; tone?: string }) {
  return (
    <Card className="h-full transition-colors hover:border-primary/40 hover:bg-muted/20">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
        <div className={cn('rounded-md p-1.5', tone === 'warning' ? 'bg-warning/10 text-warning' : 'bg-primary/10 text-primary')}>
          <Icon className="size-4" />
        </div>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-semibold tracking-tight">{value}</div>
        <p className="mt-1 truncate text-xs text-muted-foreground" title={detail}>{detail}</p>
      </CardContent>
    </Card>
  )
}

function MiniStatus({ label, value, tone }: { label: string; value: number; tone: 'ok' | 'warn' }) {
  return (
    <div className="rounded-lg border bg-background px-3 py-2">
      <div className="flex items-center gap-2">
        <span className={cn('size-2 rounded-full', tone === 'ok' ? 'bg-success' : 'bg-warning')} />
        <span className="text-xs text-muted-foreground">{label}</span>
      </div>
      <p className="mt-1 text-lg font-semibold">{formatNumber(value)}</p>
    </div>
  )
}

function EntitlementGrantDialog({
  org,
  open,
  pending,
  onOpenChange,
  onSubmit,
}: {
  org: AdminOrganizationSummary | null
  open: boolean
  pending: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (grant: AdminCreateEntitlementGrantInput) => void
}) {
  const [mode, setMode] = useState<'plan' | 'addon'>('plan')
  const [plan, setPlan] = useState<AdminPlanGrantName>('team')
  const [addonId, setAddonId] = useState<string>(ADDON_GRANT_OPTIONS[0].id)
  const [quantity, setQuantity] = useState('1')
  const [months, setMonths] = useState('1')
  const [reason, setReason] = useState('')

  useEffect(() => {
    if (!open) return
    setMode('plan')
    setPlan('team')
    setAddonId(ADDON_GRANT_OPTIONS[0].id)
    setQuantity('1')
    setMonths('1')
    setReason('')
  }, [open, org?.id])

  const selectedAddon = ADDON_GRANT_OPTIONS.find(addon => addon.id === addonId) ?? ADDON_GRANT_OPTIONS[0]

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const boundedMonths = parseBoundedInteger(months, 1, 36)
    const trimmedReason = reason.trim()
    if (mode === 'plan') {
      onSubmit({
        type: 'plan',
        plan,
        months: boundedMonths,
        ...(trimmedReason ? { reason: trimmedReason } : {}),
      })
      return
    }

    onSubmit({
      type: 'addon',
      addonId,
      quantity: parseBoundedInteger(quantity, 1, 10),
      months: boundedMonths,
      ...(trimmedReason ? { reason: trimmedReason } : {}),
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Grant Entitlement</DialogTitle>
          <DialogDescription>
            {org ? `Create a temporary internal grant for ${org.name}.` : 'Create a temporary internal grant.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-5">
          <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/20 p-1">
            <button
              type="button"
              onClick={() => setMode('plan')}
              className={cn(
                'rounded-md px-3 py-2 text-sm font-medium transition-colors',
                mode === 'plan' ? 'bg-background shadow-sm' : 'text-muted-foreground hover:bg-background/60',
              )}
            >
              Plan
            </button>
            <button
              type="button"
              onClick={() => setMode('addon')}
              className={cn(
                'rounded-md px-3 py-2 text-sm font-medium transition-colors',
                mode === 'addon' ? 'bg-background shadow-sm' : 'text-muted-foreground hover:bg-background/60',
              )}
            >
              Add-on
            </button>
          </div>

          {mode === 'plan' ? (
            <div className="space-y-2">
              <Label htmlFor="grant-plan">Temporary plan</Label>
              <Select value={plan} onValueChange={(value) => setPlan(value as AdminPlanGrantName)}>
                <SelectTrigger id="grant-plan">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PLAN_GRANT_OPTIONS.map(option => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label} - {option.detail}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-[1fr_8rem]">
              <div className="space-y-2">
                <Label htmlFor="grant-addon">Add-on pack</Label>
                <Select value={addonId} onValueChange={setAddonId}>
                  <SelectTrigger id="grant-addon">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ADDON_GRANT_OPTIONS.map(option => (
                      <SelectItem key={option.id} value={option.id}>
                        {option.label} - {option.detail}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{selectedAddon.detail}</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="grant-quantity">Quantity</Label>
                <Input
                  id="grant-quantity"
                  type="number"
                  min={1}
                  max={10}
                  value={quantity}
                  onChange={event => setQuantity(event.target.value)}
                />
              </div>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-[10rem_1fr]">
            <div className="space-y-2">
              <Label htmlFor="grant-months">Months</Label>
              <Input
                id="grant-months"
                type="number"
                min={1}
                max={36}
                value={months}
                onChange={event => setMonths(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="grant-reason">Reason</Label>
              <Textarea
                id="grant-reason"
                value={reason}
                onChange={event => setReason(event.target.value)}
                placeholder="Pilot, support recovery, founder account, migration credit..."
                rows={3}
              />
            </div>
          </div>

          <Alert>
            <CalendarClock className="size-4" />
            <AlertTitle>Temporary grant</AlertTitle>
            <AlertDescription>
              This grant affects quota immediately, expires automatically, and can be revoked from the Entitlements tab.
            </AlertDescription>
          </Alert>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !org}>
              {pending ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Plus className="mr-2 size-4" />}
              Grant
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function VoucherDialog({
  open,
  pending,
  createdVoucher,
  onOpenChange,
  onCreatedClear,
  onSubmit,
}: {
  open: boolean
  pending: boolean
  createdVoucher: CreatedVoucherResult | null
  onOpenChange: (open: boolean) => void
  onCreatedClear: () => void
  onSubmit: (voucher: AdminCreateVoucherInput) => void
}) {
  const [benefitType, setBenefitType] = useState<'plan' | 'addon'>('plan')
  const [redemptionMode, setRedemptionMode] = useState<'generic' | 'one_off'>('generic')
  const [name, setName] = useState('Design Partner Pro Month')
  const [code, setCode] = useState('')
  const [plan, setPlan] = useState<'pro' | 'team' | 'scale'>('pro')
  const [addonId, setAddonId] = useState<string>(ADDON_GRANT_OPTIONS[0].id)
  const [quantity, setQuantity] = useState('1')
  const [months, setMonths] = useState('1')
  const [maxRedemptions, setMaxRedemptions] = useState('')
  const [validUntil, setValidUntil] = useState('')
  const [targetOrgId, setTargetOrgId] = useState('')
  const [reason, setReason] = useState('')

  const resetForm = () => {
    setBenefitType('plan')
    setRedemptionMode('generic')
    setName('Design Partner Pro Month')
    setCode('')
    setPlan('pro')
    setAddonId(ADDON_GRANT_OPTIONS[0].id)
    setQuantity('1')
    setMonths('1')
    setMaxRedemptions('')
    setValidUntil('')
    setTargetOrgId('')
    setReason('')
  }

  useEffect(() => {
    if (!open || createdVoucher) return
    resetForm()
    // Reset only when a fresh create dialog opens. The success state must preserve the one-time code.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, createdVoucher])

  if (createdVoucher) {
    const { voucher, code: createdCode } = createdVoucher
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Voucher Created</DialogTitle>
            <DialogDescription>
              {voucher.name} was created with its configured redemption window.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5">
            <Alert>
              <ShieldCheck className="size-4" />
              <AlertTitle>Full code shown once</AlertTitle>
              <AlertDescription>
                The voucher list keeps only a non-secret display hint after this dialog closes.
              </AlertDescription>
            </Alert>

            <div className="rounded-lg border bg-muted/20 p-4">
              <div className="mb-2 text-xs font-medium uppercase text-muted-foreground">Voucher code</div>
              <div className="flex min-h-12 items-center gap-3 rounded-md border bg-background px-3 py-2">
                <code className="min-w-0 flex-1 break-all font-mono text-sm font-semibold">{createdCode}</code>
                <CopyButton value={createdCode} label="Copy voucher code" className="shrink-0" />
              </div>
            </div>

            <div className="grid gap-3 text-sm md:grid-cols-2">
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">Benefit</div>
                <div className="mt-1 font-medium">{voucherTitle(voucher)}</div>
                <div className="text-xs text-muted-foreground">{voucherDetail(voucher)}</div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">Redemptions</div>
                <div className="mt-1 font-medium">{redemptionLimitText(voucher)}</div>
                <div className="text-xs text-muted-foreground">{voucher.redemptionMode === 'one_off' ? 'One-off code' : 'Generic code'}</div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">Starts</div>
                <div className="mt-1 font-medium">{formatOptionalDate(voucher.validFrom)}</div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-xs text-muted-foreground">Expires</div>
                <div className="mt-1 font-medium">{formatOptionalDate(voucher.validUntil)}</div>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Done
            </Button>
            <Button
              type="button"
              onClick={() => {
                onCreatedClear()
                resetForm()
              }}
            >
              <Plus className="mr-2 size-4" />
              Create Another
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  const selectedAddon = ADDON_GRANT_OPTIONS.find(addon => addon.id === addonId) ?? ADDON_GRANT_OPTIONS[0]

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName) return

    const expiresAt = validUntil ? new Date(`${validUntil}T23:59:59`).toISOString() : null
    const common = {
      name: trimmedName,
      ...(code.trim() ? { code: code.trim() } : {}),
      redemptionMode,
      durationMonths: parseBoundedInteger(months, 1, 36),
      ...(redemptionMode === 'generic' && maxRedemptions.trim()
        ? { maxRedemptions: parseBoundedInteger(maxRedemptions, 2, 100_000) }
        : {}),
      ...(expiresAt ? { validUntil: expiresAt } : {}),
      ...(targetOrgId.trim() ? { targetOrgId: targetOrgId.trim() } : {}),
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    }

    if (benefitType === 'plan') {
      onSubmit({
        ...common,
        type: 'plan',
        plan,
      })
      return
    }

    onSubmit({
      ...common,
      type: 'addon',
      addonId,
      quantity: parseBoundedInteger(quantity, 1, 10),
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Create Voucher</DialogTitle>
          <DialogDescription>
            Create a reusable or one-off code that redeems into a temporary plan or add-on grant.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-5">
          <div className="grid gap-4 md:grid-cols-[1fr_12rem]">
            <div className="space-y-2">
              <Label htmlFor="voucher-name">Campaign name</Label>
              <Input
                id="voucher-name"
                value={name}
                onChange={event => setName(event.target.value)}
                placeholder="Design Partner Pro Month"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="voucher-code">Code</Label>
              <Input
                id="voucher-code"
                value={code}
                onChange={event => setCode(event.target.value)}
                placeholder="Auto-generate"
                aria-label="Voucher code"
              />
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div role="group" aria-label="Voucher redemption mode" className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/20 p-1">
              <button
                type="button"
                aria-pressed={redemptionMode === 'generic'}
                onClick={() => setRedemptionMode('generic')}
                className={cn(
                  'rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  redemptionMode === 'generic' ? 'bg-background shadow-sm' : 'text-muted-foreground hover:bg-background/60',
                )}
              >
                Generic
              </button>
              <button
                type="button"
                aria-pressed={redemptionMode === 'one_off'}
                onClick={() => setRedemptionMode('one_off')}
                className={cn(
                  'rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  redemptionMode === 'one_off' ? 'bg-background shadow-sm' : 'text-muted-foreground hover:bg-background/60',
                )}
              >
                One-off
              </button>
            </div>
            <div role="group" aria-label="Voucher benefit type" className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/20 p-1">
              <button
                type="button"
                aria-pressed={benefitType === 'plan'}
                onClick={() => setBenefitType('plan')}
                className={cn(
                  'rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  benefitType === 'plan' ? 'bg-background shadow-sm' : 'text-muted-foreground hover:bg-background/60',
                )}
              >
                Plan
              </button>
              <button
                type="button"
                aria-pressed={benefitType === 'addon'}
                onClick={() => setBenefitType('addon')}
                className={cn(
                  'rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  benefitType === 'addon' ? 'bg-background shadow-sm' : 'text-muted-foreground hover:bg-background/60',
                )}
              >
                Add-on
              </button>
            </div>
          </div>

          {benefitType === 'plan' ? (
            <div className="space-y-2">
              <Label htmlFor="voucher-plan">Plan benefit</Label>
              <Select value={plan} onValueChange={(value) => setPlan(value as 'pro' | 'team' | 'scale')}>
                <SelectTrigger id="voucher-plan">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pro">Pro - one launch month</SelectItem>
                  <SelectItem value="team">Team - team capacity</SelectItem>
                  <SelectItem value="scale">Scale - high-volume capacity</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-[1fr_8rem]">
              <div className="space-y-2">
                <Label htmlFor="voucher-addon">Add-on benefit</Label>
                <Select value={addonId} onValueChange={setAddonId}>
                  <SelectTrigger id="voucher-addon">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ADDON_GRANT_OPTIONS.map(option => (
                      <SelectItem key={option.id} value={option.id}>
                        {option.label} - {option.detail}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{selectedAddon.detail}</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="voucher-quantity">Quantity</Label>
                <Input
                  id="voucher-quantity"
                  type="number"
                  min={1}
                  max={10}
                  value={quantity}
                  onChange={event => setQuantity(event.target.value)}
                />
              </div>
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="voucher-months">Grant months</Label>
              <Input
                id="voucher-months"
                type="number"
                min={1}
                max={36}
                value={months}
                onChange={event => setMonths(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="voucher-max">Max redemptions</Label>
              <Input
                id="voucher-max"
                type="number"
                min={2}
                max={100000}
                value={redemptionMode === 'one_off' ? '1' : maxRedemptions}
                disabled={redemptionMode === 'one_off'}
                onChange={event => setMaxRedemptions(event.target.value)}
                placeholder="Unlimited"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="voucher-valid-until">Expires on</Label>
              <Input
                id="voucher-valid-until"
                type="date"
                value={validUntil}
                onChange={event => setValidUntil(event.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-[1fr_1fr]">
            <div className="space-y-2">
              <Label htmlFor="voucher-target-org">Target org ID</Label>
              <Input
                id="voucher-target-org"
                value={targetOrgId}
                onChange={event => setTargetOrgId(event.target.value)}
                placeholder="Optional"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="voucher-reason">Internal note</Label>
              <Input
                id="voucher-reason"
                value={reason}
                onChange={event => setReason(event.target.value)}
                placeholder="Launch access"
              />
            </div>
          </div>

          <Alert>
            <ShieldCheck className="size-4" />
            <AlertTitle>Redemption behavior</AlertTitle>
            <AlertDescription>
              The full code is shown once after creation. Redemptions create temporary grants and do not create a Stripe subscription.
            </AlertDescription>
          </Alert>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !name.trim()}>
              {pending ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Plus className="mr-2 size-4" />}
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function SectionHeader({ title, description }: { title: string; description: string }) {
  return (
    <div>
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <p className="text-sm text-muted-foreground">{description}</p>
    </div>
  )
}

function OrganizationsTable({
  organizations,
  onViewWorkspaces,
  onGrant,
}: {
  organizations: AdminOrganizationSummary[]
  onViewWorkspaces: (orgId: string) => void
  onGrant: (org: AdminOrganizationSummary) => void
}) {
  if (organizations.length === 0) {
    return <EmptyState title="No projects match" description="Adjust search, plan, or status filters." icon={Building2} />
  }

  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Project</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Plan</TableHead>
            <TableHead>Owners/Admins</TableHead>
            <TableHead className="text-right">Usage</TableHead>
            <TableHead className="text-right">Resources</TableHead>
            <TableHead>Last activity</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {organizations.map(org => {
            const actionPct = percent(org.actionExecutionsThisMonth, org.planLimits.actions)
            return (
              <TableRow key={org.id}>
                <TableCell>
                  <div className="min-w-56">
                    <div className="font-medium">{org.name}</div>
                    <div className="mt-0.5 font-mono text-xs text-muted-foreground">{org.slug || org.id}</div>
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant={statusTone(org.status)}>{humanize(org.status)}</Badge>
                </TableCell>
                <TableCell>
                  <div className="flex flex-col gap-1">
                    <Badge variant={planTone(org.plan)} className="w-fit">{humanize(org.plan)}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {org.activePlanGrant ? `Grant until ${formatOptionalDate(org.activePlanGrantExpiresAt)}` : org.subscriptionStatus ? humanize(org.subscriptionStatus) : 'No subscription'}
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="min-w-48 space-y-1">
                    <div className="flex flex-wrap gap-1">
                      {emailChips(org.ownerEmails).map(email => <Badge key={`owner:${email}`} variant="default" className="max-w-40 truncate">Owner {email}</Badge>)}
                      {emailChips(org.adminEmails).map(email => <Badge key={`admin:${email}`} variant="secondary" className="max-w-40 truncate">Admin {email}</Badge>)}
                      {emailOverflow(org.ownerEmails) + emailOverflow(org.adminEmails) > 0 ? (
                        <Badge variant="outline">+{emailOverflow(org.ownerEmails) + emailOverflow(org.adminEmails)}</Badge>
                      ) : null}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {formatNumber(org.ownerMemberCount)} owner{org.ownerMemberCount === 1 ? '' : 's'}, {formatNumber(org.adminMemberCount)} admin/owner roles
                    </div>
                  </div>
                </TableCell>
                <TableCell className="text-right">
                  <div className="font-medium">{formatCompact(org.actionExecutionsThisMonth)}</div>
                  <div className="text-xs text-muted-foreground">{actionPct === null ? 'unlimited' : `${actionPct}% actions`}</div>
                </TableCell>
                <TableCell className="text-right">
                  <div className="font-medium">{formatNumber(org.workspaceCount)} workspaces</div>
                  <div className="text-xs text-muted-foreground">
                    {formatNumber(org.connectionCount)} connections, {formatNumber(org.mcpServerCount)} MCP
                  </div>
                </TableCell>
                <TableCell>{relativeOrNever(org.lastActivityAt)}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="outline" onClick={() => onViewWorkspaces(org.id)}>
                      Workspaces
                    </Button>
                    <Button size="sm" onClick={() => onGrant(org)}>
                      <Gift className="mr-1.5 size-3.5" />
                      Grant
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

function EntitlementsTab({
  data,
  organizations,
  onGrant,
  onRevoke,
  revokePending,
  revokingGrantId,
}: {
  data: AdminOverviewResponse
  organizations: AdminOrganizationSummary[]
  onGrant: (org: AdminOrganizationSummary) => void
  onRevoke: (grantId: string) => void
  revokePending: boolean
  revokingGrantId: string | null
}) {
  const grants = data.entitlementGrants ?? []

  return (
    <>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <SectionHeader
          title="Entitlement Grants"
          description="Temporary internal plan and add-on capacity grants. Expired and revoked grants stay in the audit log."
        />
        <Select
          value=""
          onValueChange={(orgId) => {
            const org = data.organizations.find(item => item.id === orgId)
            if (org) onGrant(org)
          }}
        >
          <SelectTrigger className="w-full lg:w-80">
            <SelectValue placeholder="Grant a project" />
          </SelectTrigger>
          <SelectContent>
            {organizations.length === 0 ? (
              <SelectItem value="none" disabled>No matching projects</SelectItem>
            ) : organizations.map(org => (
              <SelectItem key={org.id} value={org.id}>{org.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <MetricCard label="Active grants" value={formatNumber(data.overview.activeEntitlementGrants)} detail="Unexpired and not revoked" icon={Gift} />
        <MetricCard label="Plan grants" value={formatNumber(data.overview.activePlanGrants)} detail="Temporary plan access" icon={CreditCard} />
        <MetricCard label="Add-on grants" value={formatNumber(data.overview.activeAddonGrants)} detail="Temporary capacity packs" icon={Database} />
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Active Manual Grants</CardTitle>
        </CardHeader>
        <CardContent>
          {grants.length === 0 ? (
            <EmptyState title="No active grants" description="Create a grant from a project row when a customer needs temporary capacity." icon={Gift} />
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Grant</TableHead>
                    <TableHead>Project</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead>Granted by</TableHead>
                    <TableHead>Expires</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {grants.map(grant => (
                    <TableRow key={grant.id}>
                      <TableCell>
                        <div className="min-w-56">
                          <div className="flex items-center gap-2">
                            <Badge variant={grant.type === 'plan' ? planTone(grant.plan || '') : 'secondary'}>{grant.type === 'plan' ? 'Plan' : 'Add-on'}</Badge>
                            <span className="font-medium">{grantTitle(grant)}</span>
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">{grantDetail(grant)}</div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="font-medium">{grant.orgName}</div>
                        <div className="font-mono text-xs text-muted-foreground">{grant.orgId}</div>
                      </TableCell>
                      <TableCell className="max-w-80">
                        <p className="line-clamp-2 text-sm text-muted-foreground">{grant.reason || 'No reason provided'}</p>
                      </TableCell>
                      <TableCell>{grant.grantedByEmail || grant.grantedBy || 'Unknown'}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <CalendarClock className="size-4 text-muted-foreground" />
                          <span>{formatOptionalDate(grant.expiresAt)}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={revokePending && revokingGrantId === grant.id}
                          onClick={() => onRevoke(grant.id)}
                        >
                          {revokePending && revokingGrantId === grant.id ? (
                            <RefreshCw className="mr-1.5 size-3.5 animate-spin" />
                          ) : null}
                          Revoke
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  )
}

function VouchersTab({
  data,
  loading,
  refreshing,
  error,
  onRefresh,
  onCreate,
  onRevoke,
  revokePending,
  revokingVoucherId,
}: {
  data: AdminVouchersResponse | null
  loading: boolean
  refreshing: boolean
  error: string | null
  onRefresh: () => void
  onCreate: () => void
  onRevoke: (voucherId: string) => void
  revokePending: boolean
  revokingVoucherId: string | null
}) {
  if (loading) {
    return (
      <Card>
        <CardContent className="space-y-4 p-4">
          <Skeleton className="h-10 w-60" />
          <Skeleton className="h-40 w-full" />
        </CardContent>
      </Card>
    )
  }

  if (error) {
    return (
      <>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <SectionHeader
            title="Vouchers"
            description="Campaign codes that redeem into temporary plan or add-on grants for the active project."
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={onRefresh} disabled={refreshing}>
              <RefreshCw className={cn('mr-2 size-4', refreshing && 'animate-spin')} />
              Retry
            </Button>
            <Button size="sm" onClick={onCreate}>
              <Plus className="mr-2 size-4" />
              Create Voucher
            </Button>
          </div>
        </div>
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Vouchers unavailable</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    )
  }

  const vouchers = data?.vouchers ?? []
  const redemptions = data?.redemptions ?? []
  const metrics = data?.metrics

  return (
    <>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <SectionHeader
          title="Vouchers"
          description="Campaign codes that redeem into temporary plan or add-on grants for the active project."
        />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw className={cn('mr-2 size-4', refreshing && 'animate-spin')} />
            Refresh
          </Button>
          <Button size="sm" onClick={onCreate}>
            <Plus className="mr-2 size-4" />
            Create Voucher
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Active vouchers" value={formatNumber(metrics?.activeVouchers)} detail={`${formatNumber(metrics?.totalVouchers)} total codes`} icon={Gift} />
        <MetricCard label="Redemptions" value={formatNumber(metrics?.totalRedemptions)} detail={`${formatNumber(metrics?.redemptions7d)} in the last 7 days`} icon={CheckCircle2} />
        <MetricCard label="Redeeming projects" value={formatNumber(metrics?.redeemingOrganizations)} detail="Projects with at least one voucher grant" icon={Building2} />
        <MetricCard label="Inactive codes" value={formatNumber((metrics?.revokedVouchers ?? 0) + (metrics?.expiredVouchers ?? 0) + (metrics?.exhaustedVouchers ?? 0))} detail="Revoked, expired, or exhausted" icon={AlertTriangle} tone={(metrics?.revokedVouchers ?? 0) > 0 || (metrics?.expiredVouchers ?? 0) > 0 ? 'warning' : undefined} />
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Voucher Codes</CardTitle>
        </CardHeader>
        <CardContent>
          {vouchers.length === 0 ? (
            <EmptyState title="No vouchers" description="Create campaign codes for launches, pilots, or customer-specific credits." icon={Gift} />
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Code</TableHead>
                    <TableHead>Benefit</TableHead>
                    <TableHead>Redemptions</TableHead>
                    <TableHead>Window</TableHead>
                    <TableHead>Owner</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {vouchers.map(voucher => (
                    <TableRow key={voucher.id}>
                      <TableCell>
                        <div className="min-w-52">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={voucherStatusTone(voucher.status)}>{humanize(voucher.status)}</Badge>
                            <span className="font-mono text-sm font-medium">{voucher.codePrefix}</span>
                          </div>
                          <div className="mt-1 text-sm font-medium">{voucher.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {voucher.redemptionMode === 'one_off' ? 'One-off' : 'Generic'}
                            {voucher.targetOrgName ? ` / ${voucher.targetOrgName}` : ''}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="min-w-56">
                          <div className="flex items-center gap-2">
                            <Badge variant={voucher.type === 'plan' ? planTone(voucher.plan || '') : 'secondary'}>
                              {voucher.type === 'plan' ? 'Plan' : 'Add-on'}
                            </Badge>
                            <span className="font-medium">{voucherTitle(voucher)}</span>
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">{voucherDetail(voucher)}</div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="font-medium">{redemptionLimitText(voucher)}</div>
                        <div className="text-xs text-muted-foreground">Last {relativeOrNever(voucher.lastRedeemedAt)}</div>
                      </TableCell>
                      <TableCell>
                        <div className="min-w-40 text-sm">
                          <div>Starts {formatOptionalDate(voucher.validFrom)}</div>
                          <div className="text-xs text-muted-foreground">Expires {formatOptionalDate(voucher.validUntil)}</div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="max-w-52 truncate">{voucher.createdByEmail || voucher.createdBy || 'Unknown'}</div>
                        <div className="text-xs text-muted-foreground">{formatOptionalDate(voucher.createdAt)}</div>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={voucher.status === 'revoked' || (revokePending && revokingVoucherId === voucher.id)}
                          onClick={() => onRevoke(voucher.id)}
                        >
                          {revokePending && revokingVoucherId === voucher.id ? (
                            <RefreshCw className="mr-1.5 size-3.5 animate-spin" />
                          ) : null}
                          Disable
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Recent Voucher Redemptions</CardTitle>
        </CardHeader>
        <CardContent>
          {redemptions.length === 0 ? (
            <EmptyState title="No redemptions" description="Voucher redemptions appear here after customers apply a code from billing." icon={CheckCircle2} />
          ) : (
            <div className="overflow-x-auto rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Voucher</TableHead>
                    <TableHead>Project</TableHead>
                    <TableHead>Redeemed by</TableHead>
                    <TableHead>Grant</TableHead>
                    <TableHead>Redeemed</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {redemptions.map(redemption => (
                    <TableRow key={redemption.id}>
                      <TableCell>
                        <div className="font-medium">{redemption.voucherName}</div>
                        <div className="font-mono text-xs text-muted-foreground">{redemption.codePrefix}</div>
                      </TableCell>
                      <TableCell>
                        <div className="font-medium">{redemption.orgName}</div>
                        <div className="font-mono text-xs text-muted-foreground">{redemption.orgId}</div>
                      </TableCell>
                      <TableCell>{redemption.redeemedByEmail || redemption.redeemedBy || 'Unknown'}</TableCell>
                      <TableCell>{voucherTitle({ type: redemption.voucherType, plan: redemption.plan, addonId: redemption.addonId, quantity: 1 })}</TableCell>
                      <TableCell>{formatOptionalDate(redemption.redeemedAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  )
}

function WorkspacesTable({ workspaces }: { workspaces: AdminWorkspaceSummary[] }) {
  if (workspaces.length === 0) {
    return <EmptyState title="No workspaces match" description="Adjust search or project filters." icon={Workflow} />
  }

  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Workspace</TableHead>
            <TableHead>Project</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Integrations</TableHead>
            <TableHead className="text-right">Connections</TableHead>
            <TableHead className="text-right">MCP</TableHead>
            <TableHead className="text-right">End users</TableHead>
            <TableHead>Updated</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {workspaces.map(workspace => (
            <TableRow key={workspace.id}>
              <TableCell>
                <div className="min-w-52">
                  <div className="font-medium">{workspace.name}</div>
                  <div className="mt-0.5 font-mono text-xs text-muted-foreground">{workspace.slug}</div>
                </div>
              </TableCell>
              <TableCell>{workspace.orgName}</TableCell>
              <TableCell>
                {workspace.suspended ? (
                  <Badge variant="destructive">Suspended</Badge>
                ) : workspace.connectionAttentionCount > 0 ? (
                  <Badge variant="secondary">Needs connection</Badge>
                ) : (
                  <Badge variant="default">Active</Badge>
                )}
              </TableCell>
              <TableCell className="text-right">{formatNumber(workspace.integrationCount)}</TableCell>
              <TableCell className="text-right">
                <div>{formatNumber(workspace.connectionCount)}</div>
                {workspace.connectionAttentionCount > 0 ? <div className="text-xs text-warning">{formatNumber(workspace.connectionAttentionCount)} attention</div> : null}
              </TableCell>
              <TableCell className="text-right">{formatNumber(workspace.mcpServerCount)}</TableCell>
              <TableCell className="text-right">{formatNumber(workspace.endUserCount)}</TableCell>
              <TableCell>{relativeOrNever(workspace.lastActivityAt || workspace.updatedAt)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

function PeopleTab({ data, users }: { data: AdminOverviewResponse; users: AdminUserSummary[] }) {
  const productAdmins = users.filter(user => user.isProductAdmin)
  const orgAdmins = users.filter(user => user.adminOrgCount > 0)
  const regularUsers = users.filter(user => user.adminOrgCount === 0 && !user.isProductAdmin)

  return (
    <>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <MetricCard label="Product admins" value={formatNumber(data.overview.productAdminUsers)} detail={data.adminEmails.join(', ')} icon={ShieldCheck} />
        <MetricCard label="Org admins/owners" value={formatNumber(data.overview.orgAdminUsers)} detail={`${formatNumber(orgAdmins.length)} shown in current user sample`} icon={UserCog} />
        <MetricCard label="Other users" value={formatNumber(data.overview.memberOnlyUsers)} detail="Users without product or org admin roles" icon={Users} />
      </div>
      <UsersTable title="Product Admins" users={productAdmins} empty="No recognized product admin user exists yet." />
      <UsersTable title="Org Admins And Owners" users={orgAdmins} empty="No matching org admins or owners." />
      <UsersTable title="Members Only" users={regularUsers} empty="No matching members-only users." compact />
    </>
  )
}

function UsersTable({ title, users, empty, compact }: { title: string; users: AdminUserSummary[]; empty: string; compact?: boolean }) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {users.length === 0 ? (
          <EmptyState title="No users" description={empty} icon={Users} />
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Role surface</TableHead>
                  <TableHead className="text-right">Projects</TableHead>
                  {!compact && <TableHead>Joined</TableHead>}
                  <TableHead>Created</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {users.map(user => (
                  <TableRow key={user.id}>
                    <TableCell>
                      <div className="min-w-56">
                        <div className="font-medium">{user.name}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">{user.email}</div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {user.isProductAdmin ? <Badge>Product admin</Badge> : null}
                        {user.adminOrgCount > 0 ? <Badge variant="secondary">Org admin</Badge> : null}
                        {!user.isProductAdmin && user.adminOrgCount === 0 ? <Badge variant="outline">Member</Badge> : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">{formatNumber(user.orgCount)}</TableCell>
                    {!compact && <TableCell>{formatOptionalDate(user.lastJoinedAt)}</TableCell>}
                    <TableCell>{formatOptionalDate(user.createdAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function OperationsTab({ data }: { data: AdminOverviewResponse }) {
  return (
    <>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Webhook events" value={formatNumber(data.webhookHealth.last7d)} detail={`${formatNumber(data.webhookHealth.failedLast24h)} failed in 24h`} icon={Zap} tone={data.webhookHealth.failedLast24h > 0 ? 'warning' : undefined} />
        <MetricCard label="API keys" value={formatNumber(data.apiKeyHealth.total)} detail={`${formatNumber(data.apiKeyHealth.neverUsed)} never used`} icon={KeyRound} />
        <MetricCard label="Pending approvals" value={formatNumber(data.overview.pendingApprovals)} detail="Human Gates waiting" icon={ShieldCheck} tone={data.overview.pendingApprovals > 0 ? 'warning' : undefined} />
        <MetricCard label="MCP Code Mode" value={formatNumber(data.overview.codeMcpServers)} detail="Code-capable server surfaces" icon={Server} />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Top Integrations By Connections</CardTitle>
          </CardHeader>
          <CardContent>
            {data.integrationHealth.length === 0 ? (
              <EmptyState title="No integrations connected" description="Connection health appears here after customers connect integrations." icon={Cable} />
            ) : (
              <div className="space-y-3">
                {data.integrationHealth.map(item => {
                  const activePct = percent(item.activeConnections, item.totalConnections) ?? 0
                  return (
                    <div key={item.integrationName} className="rounded-lg border p-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="font-medium">{humanize(item.integrationName)}</p>
                          <p className="text-xs text-muted-foreground">{formatNumber(item.organizationCount)} orgs, last used {relativeOrNever(item.lastUsedAt)}</p>
                        </div>
                        <Badge variant={item.attentionConnections > 0 ? 'secondary' : 'default'}>{formatNumber(item.activeConnections)}/{formatNumber(item.totalConnections)} active</Badge>
                      </div>
                      <div className="mt-3 h-2 rounded-full bg-muted">
                        <div className="h-2 rounded-full bg-success" style={{ width: `${activePct}%` }} />
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">MCP Server Health</CardTitle>
          </CardHeader>
          <CardContent>
            {data.mcpHealth.length === 0 ? (
              <EmptyState title="No MCP endpoints" description="MCP Workspace endpoints and legacy connections appear here with their mode and authentication status." icon={Server} />
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Mode</TableHead>
                      <TableHead>Auth</TableHead>
                      <TableHead className="text-right">Servers</TableHead>
                      <TableHead className="text-right">Suspended</TableHead>
                      <TableHead>Latest</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.mcpHealth.map(item => (
                      <TableRow key={`${item.mode}:${item.authMode}`}>
                        <TableCell><Badge variant="outline">{humanize(item.mode)}</Badge></TableCell>
                        <TableCell>{humanize(item.authMode)}</TableCell>
                        <TableCell className="text-right">{formatNumber(item.total)}</TableCell>
                        <TableCell className="text-right">{formatNumber(item.suspended)}</TableCell>
                        <TableCell>{formatOptionalDate(item.latestCreatedAt)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Recent Operational Events</CardTitle>
        </CardHeader>
        <CardContent>
          <ActivityList events={data.recentActivity} />
        </CardContent>
      </Card>
    </>
  )
}

function ActivityList({ events }: { events: AdminOverviewResponse['recentActivity'] }) {
  if (events.length === 0) {
    return <EmptyState title="No activity" description="Operational events will appear after actions, MCP calls, triggers, approvals, or setup changes." icon={Activity} />
  }

  return (
    <div className="space-y-2">
      {events.map(event => (
        <div key={event.id} className="flex items-start justify-between gap-4 rounded-lg border p-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={statusTone(event.status)}>{humanize(event.status)}</Badge>
              <p className="truncate text-sm font-medium">{humanize(event.type)}</p>
            </div>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {event.orgName || event.orgId}{event.workspaceName ? ` / ${event.workspaceName}` : ''}
              {event.integrationName ? ` / ${event.integrationName}` : ''}
              {event.actionName ? `.${event.actionName}` : ''}
            </p>
          </div>
          <div className="shrink-0 text-right text-xs text-muted-foreground">
            <div>{formatRelativeDate(event.createdAt)}</div>
            {event.duration !== null ? <div>{event.duration}ms</div> : null}
          </div>
        </div>
      ))}
    </div>
  )
}

function HealthPanel({ title, icon: Icon, rows }: { title: string; icon: LucideIcon; rows: Array<[string, ReactNode]> }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center gap-2 space-y-0 pb-3">
        <div className="rounded-md bg-primary/10 p-1.5 text-primary"><Icon className="size-4" /></div>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">{label}</span>
            <span className="max-w-[14rem] truncate text-right font-medium">{value}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
