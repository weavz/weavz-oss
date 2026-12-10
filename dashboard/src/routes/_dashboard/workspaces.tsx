import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useState, useCallback, useRef } from 'react'
import {
  AlertTriangle, Trash2, FolderKanban, Cable, Blocks, Server, Zap,
  Layers, ArrowRight,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { useCanManageOrganization } from '@/lib/dashboard-authority'
import { PageHeader } from '@/components/page-header'
import { EmptyState } from '@/components/empty-state'
import { CreateWorkspaceDialog } from '@/components/create-workspace-dialog'
import { api, type Workspace, type DashboardWorkspaceSummary } from '@/lib/api'
import { toast } from 'sonner'
import { formatRelativeDate } from '@/lib/utils'
import { notifyWorkspacesChanged, workspaceSearch } from '@/lib/workspace-url'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'

export const Route = createFileRoute('/_dashboard/workspaces')({
  component: WorkspacesPage,
})

const WORKSPACES_ROUTE_CACHE_KEY = 'workspaces:index'
const CREATE_WORKSPACE_SEARCH_PARAM = 'create'
const CREATE_WORKSPACE_SEARCH_VALUE = 'workspace'

interface WorkspacesRouteSnapshot {
  workspaces: Workspace[]
  summaries: Record<string, WorkspaceSummary>
}

function WorkspacesPage() {
  const canManage = useCanManageOrganization()
  const cachedSnapshot = useRef(readDashboardRouteCache<WorkspacesRouteSnapshot>(WORKSPACES_ROUTE_CACHE_KEY)).current
  const [workspaces, setWorkspaces] = useState<Workspace[]>(() => cachedSnapshot?.workspaces ?? [])
  const [summaries, setSummaries] = useState<Record<string, WorkspaceSummary>>(() => cachedSnapshot?.summaries ?? {})
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [loadError, setLoadError] = useState(false)
  const [summaryError, setSummaryError] = useState(false)
  const [summariesLoading, setSummariesLoading] = useState(!cachedSnapshot)
  const loadRequestId = useRef(0)
  const [createOpen, setCreateOpen] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const loadSummaries = useCallback((requestId: number) => {
    setSummariesLoading(true)
    setSummaryError(false)
    return api.orgs.workspaceOverview()
      .then(data => {
        if (requestId !== loadRequestId.current) return
        setSummaries(data.summaries)
      })
      .catch(() => {
        if (requestId === loadRequestId.current) setSummaryError(true)
      })
      .finally(() => {
        if (requestId === loadRequestId.current) setSummariesLoading(false)
      })
  }, [])

  const load = useCallback(() => {
    const requestId = ++loadRequestId.current
    setLoadError(false)
    if (!readDashboardRouteCache<WorkspacesRouteSnapshot>(WORKSPACES_ROUTE_CACHE_KEY)) setLoading(true)
    // Counts never block the workspace list, and require one read for any list size.
    void loadSummaries(requestId)
    api.workspaces.list()
      .then(data => {
        if (requestId === loadRequestId.current) setWorkspaces(data.workspaces)
      })
      .catch(() => {
        if (requestId === loadRequestId.current) setLoadError(true)
      })
      .finally(() => {
        if (requestId === loadRequestId.current) setLoading(false)
      })
  }, [loadSummaries])

  useEffect(() => {
    if (!loading && !loadError) writeDashboardRouteCache(WORKSPACES_ROUTE_CACHE_KEY, { workspaces, summaries })
  }, [loading, loadError, workspaces, summaries])

  useEffect(() => {
    load()
    return () => { loadRequestId.current += 1 }
  }, [load])

  useEffect(() => {
    if (typeof window === 'undefined') return

    const url = new URL(window.location.href)
    if (url.searchParams.get(CREATE_WORKSPACE_SEARCH_PARAM) !== CREATE_WORKSPACE_SEARCH_VALUE) return

    setCreateOpen(true)
    url.searchParams.delete(CREATE_WORKSPACE_SEARCH_PARAM)
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])

  const handleDelete = async () => {
    if (!deleteId) return
    setDeleting(true)
    try {
      await api.workspaces.delete(deleteId)
      loadRequestId.current += 1
      setLoading(false)
      void loadSummaries(loadRequestId.current)
      const nextWorkspaces = workspaces.filter(p => p.id !== deleteId)
      const nextSummaries = { ...summaries }
      delete nextSummaries[deleteId]
      setWorkspaces(nextWorkspaces)
      setSummaries(nextSummaries)
      writeDashboardRouteCache(WORKSPACES_ROUTE_CACHE_KEY, {
        workspaces: nextWorkspaces,
        summaries: nextSummaries,
      })
      notifyWorkspacesChanged()
      toast.success('Workspace deleted')
    } catch {
      toast.error('Failed to delete workspace')
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  return (
    <div>
      <PageHeader title="MCP Workspaces" description="Your apps, accounts and AI clients, connected through one endpoint per workspace" icon={FolderKanban}>
        <CreateWorkspaceDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={load} />
      </PageHeader>

      {loadError && (
        <Alert variant="destructive" className="mb-4">
          <AlertTriangle className="size-4" />
          <AlertTitle>Workspaces could not be loaded</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{workspaces.length > 0 ? 'Showing the last loaded workspaces. Try again to refresh.' : 'Try again to load your workspaces.'}</span>
            <Button variant="outline" size="sm" onClick={load}>Try again</Button>
          </AlertDescription>
        </Alert>
      )}

      {summaryError && !loadError && (
        <Alert className="mb-4">
          <AlertTriangle className="size-4" />
          <AlertTitle>Workspace counts could not be refreshed</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>You can still open your workspaces. Previously loaded counts may be out of date.</span>
            <Button variant="outline" size="sm" disabled={summariesLoading} onClick={() => { void loadSummaries(loadRequestId.current) }}>Retry counts</Button>
          </AlertDescription>
        </Alert>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Card key={i}><CardContent className="pt-6"><Skeleton className="h-16 w-full" /></CardContent></Card>
          ))}
        </div>
      ) : workspaces.length === 0 && loadError ? null : workspaces.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title="Create your first MCP Workspace"
          description="Add your apps, connect an account, then choose your AI client. Your endpoint is prepared automatically."
          action={{ label: 'New MCP Workspace', onClick: () => setCreateOpen(true) }}
        />
      ) : (
        <div className="space-y-4">
          <section className="rounded-lg border bg-card p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="text-sm font-semibold">One setup for your apps and AI</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Open an MCP Workspace, add the apps you need, then connect Claude, ChatGPT, Codex or another AI client.
                </p>
              </div>
              <Button asChild variant="outline" size="sm" className="shrink-0">
                <Link to={workspaces[0] ? '/workspaces/$workspaceId' : '/workspaces'} params={workspaces[0] ? { workspaceId: workspaces[0].id } : undefined}>
                  Open MCP Workspace
                  <ArrowRight className="size-4" />
                </Link>
              </Button>
            </div>
          </section>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {workspaces.map(ws => {
              const summary = summaries[ws.id]
              const ready = summary && summary.integrations > 0 && summary.needsConnection === 0 && (summary.mcpServers > 0 || summary.triggers > 0)
              return (
                <Card key={ws.id} className="group overflow-hidden">
                  <CardContent className="p-0">
                    <div className="flex items-start justify-between gap-3 border-b px-4 py-4">
                      <Link to="/workspaces/$workspaceId" params={{ workspaceId: ws.id }} className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="truncate text-base font-semibold hover:underline">{ws.name}</h3>
                          <Badge variant={ready ? 'default' : (summary?.needsConnection ?? 0) > 0 ? 'destructive' : 'secondary'} className="text-[11px]">
                            {!summary ? (summaryError ? 'Counts unavailable' : 'Loading counts') : ready ? 'Ready' : summary.needsConnection > 0 ? 'Needs auth' : 'Setup'}
                          </Badge>
                        </div>
                        <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">{ws.slug}</p>
                      </Link>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-8 opacity-0 group-hover:opacity-100 text-destructive hover:text-destructive"
                        onClick={() => setDeleteId(ws.id)}
                        aria-label="Delete"
                        disabled={!canManage}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>

                    <div className="grid grid-cols-2 gap-2 px-4 py-4">
                      <WorkspaceMetric icon={Cable} label="Connections" value={summary?.connections ?? '—'} />
                      <WorkspaceMetric icon={Blocks} label="Integrations" value={summary?.integrations ?? '—'} />
                      <WorkspaceMetric icon={Server} label="MCP" value={summary?.mcpServers ?? '—'} />
                      <WorkspaceMetric icon={Zap} label="Triggers" value={summary?.triggers ?? '—'} />
                      <WorkspaceMetric icon={Layers} label="Partials" value={summary?.partials ?? '—'} />
                      <WorkspaceMetric icon={FolderKanban} label="Created" value={formatRelativeDate(ws.createdAt)} compact />
                    </div>

                    <div className="flex items-center gap-2 border-t px-4 py-3">
                      <Button asChild size="sm" className="flex-1">
                        <Link to="/workspaces/$workspaceId" params={{ workspaceId: ws.id }}>
                          Open hub
                        </Link>
                      </Button>
                      <Button asChild variant="outline" size="sm">
                        <Link to="/playground" search={workspaceSearch(ws.id)}>
                          Test
                        </Link>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        </div>
      )}

      <Dialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Workspace</DialogTitle>
            <DialogDescription>
              This will permanently delete this workspace and all its resources.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteId(null)} disabled={deleting}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={!canManage || deleting}>
              {deleting ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

type WorkspaceSummary = DashboardWorkspaceSummary

function WorkspaceMetric({
  icon: Icon,
  label,
  value,
  compact = false,
}: {
  icon: typeof FolderKanban
  label: string
  value: number | string
  compact?: boolean
}) {
  return (
    <div className="flex min-h-[52px] items-center gap-2 rounded-md border bg-background px-3 py-2">
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <p className="text-[11px] text-muted-foreground">{label}</p>
        <p className={compact ? 'truncate text-xs font-medium' : 'text-sm font-semibold tabular-nums'}>{value}</p>
      </div>
    </div>
  )
}
