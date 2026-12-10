import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState, useEffect, useLayoutEffect, useCallback, useRef, useContext } from 'react'
import { ArrowRight, Cable, CheckCircle2, ChevronDown, ChevronsUpDown, Layers, Lock, MoreHorizontal, Pencil, Play, Plus, ShieldCheck, SlidersHorizontal, Star, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Skeleton } from '@/components/ui/skeleton'
import { Checkbox } from '@/components/ui/checkbox'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/ui/command'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import { PageHeader } from '@/components/page-header'
import { EmptyState } from '@/components/empty-state'
import { WorkspaceSelector } from '@/components/workspace-selector'
import { PropertyRenderer } from '@/components/property-renderer'
import { api, type InputPartial, type Integration, type IntegrationSummary, type IntegrationProperty, type Workspace, type WorkspaceIntegration, ApiError } from '@/lib/api'
import { toast } from 'sonner'
import { selectAvailableWorkspace } from '@/lib/dashboard-workspaces'
import { savedInputEditorPatch } from '@/lib/saved-input-editor'
import { cn, formatRelativeDate } from '@/lib/utils'
import { getWorkspaceIdFromUrl, setWorkspaceIdInUrl, subscribeWorkspaceScopeChange } from '@/lib/workspace-url'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'
import { DashboardIdentityContext, useCanManageOrganization } from '@/lib/dashboard-authority'

export const Route = createFileRoute('/_dashboard/partials')({
  component: PartialsPage,
})

const PARTIALS_SETUP_CACHE_KEY = 'partials:setup:v2'

function partialsCacheKey(workspaceId: string, authorityKey: string) {
  return JSON.stringify(['partials:list', authorityKey, workspaceId])
}

function partialsWorkspaceIntegrationsCacheKey(workspaceId: string, authorityKey: string) {
  return JSON.stringify(['partials:workspace-integrations', authorityKey, workspaceId])
}

interface PartialsSetupSnapshot {
  workspaces: Workspace[]
}

interface PartialsListSnapshot {
  partials: InputPartial[]
}

interface PartialsWorkspaceIntegrationsSnapshot {
  workspaceIntegrations: WorkspaceIntegration[]
}

function PartialsPage() {
  const identity = useContext(DashboardIdentityContext)
  const authorityKey = JSON.stringify(identity ? [identity.userId, identity.orgId] : null)
  return <ScopedPartialsPage key={authorityKey} authorityKey={authorityKey} />
}

function ScopedPartialsPage({ authorityKey }: { authorityKey: string }) {
  const setupCacheKey = JSON.stringify([PARTIALS_SETUP_CACHE_KEY, authorityKey])
  const canManage = useCanManageOrganization()
  const navigate = useNavigate()
  const cachedSetup = useRef(readDashboardRouteCache<PartialsSetupSnapshot>(setupCacheKey)).current
  const initialWorkspaceId = useRef(cachedSetup ? selectAvailableWorkspace(cachedSetup.workspaces, getWorkspaceIdFromUrl(), cachedSetup.workspaces[0]?.id || '') : '').current
  const cachedPartials = useRef(
    initialWorkspaceId ? readDashboardRouteCache<PartialsListSnapshot>(partialsCacheKey(initialWorkspaceId, authorityKey)) : null,
  ).current
  const cachedWorkspaceIntegrations = useRef(
    initialWorkspaceId
      ? readDashboardRouteCache<PartialsWorkspaceIntegrationsSnapshot>(partialsWorkspaceIntegrationsCacheKey(initialWorkspaceId, authorityKey))
      : null,
  ).current
  const [workspaces, setWorkspaces] = useState<Workspace[]>(() => cachedSetup?.workspaces ?? [])
  const [integrations, setIntegrations] = useState<IntegrationSummary[]>([])
  const [workspaceIntegrations, setWorkspaceIntegrations] = useState<WorkspaceIntegration[]>(() => cachedWorkspaceIntegrations?.workspaceIntegrations ?? [])
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>(initialWorkspaceId)
  const [partials, setPartials] = useState<InputPartial[]>(() => cachedPartials?.partials ?? [])
  const [loading, setLoading] = useState(() => !cachedSetup)
  const [partialsLoading, setPartialsLoading] = useState(() => !!initialWorkspaceId && !cachedPartials)
  const [workspaceIntegrationsLoading, setWorkspaceIntegrationsLoading] = useState(() => !!initialWorkspaceId && !cachedWorkspaceIntegrations)
  const [integrationFilter, setIntegrationFilter] = useState('')
  const [defaultsOnly, setDefaultsOnly] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [requestedWorkspaceIntegrationId, setRequestedWorkspaceIntegrationId] = useState('')
  const [editPartial, setEditPartial] = useState<InputPartial | null>(null)
  const [deletePartial, setDeletePartial] = useState<InputPartial | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [setupError, setSetupError] = useState<string | null>(null)
  const [setupAttempt, setSetupAttempt] = useState(0)
  const [catalogError, setCatalogError] = useState(false)
  const [catalogAttempt, setCatalogAttempt] = useState(0)
  const [partialsWorkspaceId, setPartialsWorkspaceId] = useState(initialWorkspaceId)
  const [partialsError, setPartialsError] = useState<{ workspaceId: string; message: string } | null>(null)
  const [appsWorkspaceId, setAppsWorkspaceId] = useState(initialWorkspaceId)
  const [appsError, setAppsError] = useState<{ workspaceId: string; message: string } | null>(null)
  const [appsAttempt, setAppsAttempt] = useState(0)
  const listRequestId = useRef(0)
  useEffect(() => { if (!canManage) setDeletePartial(null) }, [canManage])

  useEffect(function loadSavedInputSetup() {
    const controller = new AbortController()
    setLoading(true)
    setSetupError(null)
    api.workspaces.list({ cache: 'no-store', signal: controller.signal })
      .then(workspaceData => {
        if (controller.signal.aborted) return
        const snapshot: PartialsSetupSnapshot = { workspaces: workspaceData.workspaces }
        writeDashboardRouteCache(setupCacheKey, snapshot)
        setWorkspaces(snapshot.workspaces)
        setSelectedWorkspaceId(prev => selectAvailableWorkspace(snapshot.workspaces, prev || getWorkspaceIdFromUrl(), snapshot.workspaces[0]?.id || ''))
      })
      .catch(() => { if (!controller.signal.aborted) setSetupError('Workspaces could not load. Your saved inputs have not changed.') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [setupCacheKey, setupAttempt])

  useEffect(function loadSavedInputCatalog() {
    const controller = new AbortController()
    setCatalogError(false)
    api.integrations.summaries({ signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setIntegrations(data.integrations)
    }).catch(() => { if (!controller.signal.aborted) setCatalogError(true) })
    return () => controller.abort()
  }, [catalogAttempt])

  const loadPartials = useCallback((options?: { force?: boolean }) => {
    const requestId = ++listRequestId.current
    setPartialsError(null)
    setPartialsWorkspaceId(selectedWorkspaceId)
    if (!selectedWorkspaceId) {
      setPartials([])
      setPartialsLoading(false)
      return
    }
    const cached = readDashboardRouteCache<PartialsListSnapshot>(partialsCacheKey(selectedWorkspaceId, authorityKey))
    if (cached) {
      setPartials(cached.partials)
      setPartialsLoading(false)
    } else if (!options?.force) {
      setPartials([])
      setPartialsLoading(true)
    }
    if (options?.force) setPartialsLoading(true)
    api.partials.list({ workspaceId: selectedWorkspaceId })
      .then(data => {
        if (requestId !== listRequestId.current) return
        const snapshot: PartialsListSnapshot = { partials: data.partials }
        writeDashboardRouteCache(partialsCacheKey(selectedWorkspaceId, authorityKey), snapshot)
        setPartials(snapshot.partials)
      })
      .catch(() => { if (requestId === listRequestId.current) setPartialsError({ workspaceId: selectedWorkspaceId, message: 'Saved inputs could not load. Try again.' }) })
      .finally(() => { if (requestId === listRequestId.current) setPartialsLoading(false) })
  }, [selectedWorkspaceId])

  useEffect(() => { loadPartials(); return () => { listRequestId.current += 1 } }, [loadPartials])

  useEffect(() => {
    setCreateOpen(false)
    setEditPartial(null)
  }, [selectedWorkspaceId])

  useEffect(function loadWorkspaceApps() {
    const controller = new AbortController()
    setAppsWorkspaceId(selectedWorkspaceId)
    setAppsError(null)
    if (!selectedWorkspaceId) {
      setWorkspaceIntegrations([])
      setWorkspaceIntegrationsLoading(false)
      return
    }
    const cached = readDashboardRouteCache<PartialsWorkspaceIntegrationsSnapshot>(partialsWorkspaceIntegrationsCacheKey(selectedWorkspaceId, authorityKey))
    if (cached) {
      setWorkspaceIntegrations(cached.workspaceIntegrations)
      setWorkspaceIntegrationsLoading(false)
    } else {
      if (appsWorkspaceId !== selectedWorkspaceId) setWorkspaceIntegrations([])
      setWorkspaceIntegrationsLoading(true)
    }
    api.workspaceIntegrations.list(selectedWorkspaceId, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return
        const snapshot: PartialsWorkspaceIntegrationsSnapshot = { workspaceIntegrations: data.integrations }
        writeDashboardRouteCache(partialsWorkspaceIntegrationsCacheKey(selectedWorkspaceId, authorityKey), snapshot)
        setWorkspaceIntegrations(snapshot.workspaceIntegrations)
      })
      .catch(() => { if (!controller.signal.aborted) setAppsError({ workspaceId: selectedWorkspaceId, message: 'Workspace apps could not load. Existing saved inputs are kept.' }) })
      .finally(() => { if (!controller.signal.aborted) setWorkspaceIntegrationsLoading(false) })
    return () => controller.abort()
  }, [selectedWorkspaceId, appsAttempt])

  useEffect(() => {
    if (!loading) setWorkspaceIdInUrl(selectedWorkspaceId)
  }, [loading, selectedWorkspaceId])

  useEffect(() => subscribeWorkspaceScopeChange((workspaceId) => {
    if (!workspaceId) return
    setSelectedWorkspaceId(prev => prev === workspaceId ? prev : workspaceId)
  }), [])

  useEffect(() => {
    if (loading || createOpen || !selectedWorkspaceId || typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (url.searchParams.get('newPartial') !== '1') return
    setRequestedWorkspaceIntegrationId(url.searchParams.get('workspaceIntegrationId') || '')
    setCreateOpen(true)
    url.searchParams.delete('newPartial')
    url.searchParams.delete('workspaceIntegrationId')
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [loading, createOpen, selectedWorkspaceId])

  const openCreateDialog = useCallback(() => {
    if (!canManage) return
    setRequestedWorkspaceIntegrationId('')
    setCreateOpen(true)
  }, [canManage])

  const openPartialInPlayground = useCallback((partial: InputPartial) => {
    const playgroundTab = partial.triggerName ? 'triggers' : 'actions'
    void navigate({
      to: '/playground',
      search: {
        workspaceId: partial.workspaceId,
        playgroundTab,
        workspaceIntegrationId: partial.workspaceIntegrationId || undefined,
        integrationName: partial.integrationName,
        actionName: partial.actionName || undefined,
        triggerName: partial.triggerName || undefined,
        partialId: partial.id,
      },
    })
  }, [navigate])

  const handleCreateOpenChange = useCallback((open: boolean) => {
    setCreateOpen(open)
    if (!open) setRequestedWorkspaceIntegrationId('')
  }, [])

  const handleDelete = async () => {
    if (!deletePartial || !canManage) return
    setDeleting(true)
    try {
      await api.partials.delete(deletePartial.id)
      setPartials(prev => {
        const nextPartials = prev.filter(p => p.id !== deletePartial.id)
        const cached = readDashboardRouteCache<PartialsListSnapshot>(partialsCacheKey(deletePartial.workspaceId, authorityKey))
        if (cached) writeDashboardRouteCache(partialsCacheKey(deletePartial.workspaceId, authorityKey), { partials: nextPartials })
        return nextPartials
      })
      toast.success('Saved inputs deleted')
    } catch {
      toast.error('Failed to delete saved inputs')
    } finally {
      setDeleting(false)
      setDeletePartial(null)
    }
  }

  const workspaceMap = new Map(workspaces.map(p => [p.id, p]))
  const integrationMap = new Map(integrations.map(p => [p.name, p]))
  const currentWorkspaceIntegrations = appsWorkspaceId === selectedWorkspaceId ? workspaceIntegrations : []
  const currentAppsError = appsError?.workspaceId === selectedWorkspaceId ? appsError.message : null
  const currentPartialsError = partialsError?.workspaceId === selectedWorkspaceId ? partialsError.message : null
  const appsLoading = appsWorkspaceId !== selectedWorkspaceId || workspaceIntegrationsLoading
  const hasWorkspaceIntegrations = currentWorkspaceIntegrations.length > 0

  const filtered = (partialsWorkspaceId === selectedWorkspaceId ? partials : []).filter(p => {
    const integration = integrationMap.get(p.integrationName)
    const searchable = `${p.integrationName} ${p.integrationAlias ?? ''} ${integration?.displayName ?? ''}`.toLowerCase()
    if (integrationFilter && !searchable.includes(integrationFilter.toLowerCase())) {
      return false
    }
    if (defaultsOnly && !p.isDefault) return false
    return true
  })

  return (
    <div>
      <PageHeader
        title="Saved inputs"
        description="Reuse values such as a channel, folder, or recipient when running an action. This is optional."
        icon={Layers}
      >
        {workspaces.length > 0 && (
          <WorkspaceSelector
            workspaces={workspaces}
            value={selectedWorkspaceId}
            onValueChange={setSelectedWorkspaceId}
            mode="required"
          />
        )}
        <Button
          onClick={() => {
            if (hasWorkspaceIntegrations) openCreateDialog()
            else void navigate({
              to: '/workspaces/$workspaceId',
              params: { workspaceId: selectedWorkspaceId },
              search: { tab: 'integrations', newIntegration: '1' },
            })
          }}
          disabled={!canManage || !selectedWorkspaceId || appsLoading || Boolean(currentAppsError)}
        >
          <Plus className="mr-2 size-4" /> {hasWorkspaceIntegrations ? 'Save inputs' : 'Add app'}
        </Button>
      </PageHeader>
      {!canManage && <p className="mb-4 rounded-lg border p-4 text-sm leading-6 text-muted-foreground">A project owner or admin can add or change saved inputs. Existing saved inputs remain available when running actions.</p>}
      {setupError && <SavedInputLoadNotice message={setupError} onRetry={() => setSetupAttempt(attempt => attempt + 1)} />}
      {catalogError && <SavedInputLoadNotice message="App names could not load. App aliases are shown instead." onRetry={() => setCatalogAttempt(attempt => attempt + 1)} />}
      {currentAppsError && <SavedInputLoadNotice message={currentAppsError} onRetry={() => setAppsAttempt(attempt => attempt + 1)} />}
      {currentPartialsError && <SavedInputLoadNotice message={currentPartialsError} onRetry={() => loadPartials({ force: true })} />}

      {/* Filter bar */}
      <div className="flex flex-col gap-3 mb-4 md:flex-row md:items-center">
        <Input
          placeholder="Filter by app or alias..."
          value={integrationFilter}
          onChange={e => setIntegrationFilter(e.target.value)}
          className="max-w-[200px]"
        />
        <div className="flex items-center gap-2">
          <Checkbox
            id="defaults-only"
            checked={defaultsOnly}
            onCheckedChange={(checked) => setDefaultsOnly(checked === true)}
          />
          <Label htmlFor="defaults-only" className="text-sm font-normal cursor-pointer">
            Auto-applied only
          </Label>
        </div>
      </div>

      {loading ? (
        <div className="border rounded-lg">
          <div className="p-4 space-y-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4">
                <Skeleton className="h-5 w-36" />
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-5 w-20" />
                <Skeleton className="h-5 w-16" />
              </div>
            ))}
          </div>
        </div>
      ) : setupError && !selectedWorkspaceId ? null : !selectedWorkspaceId ? (
        <EmptyState
          icon={Layers}
          title="Select a workspace"
          description="Choose a workspace from the dropdown above to view its saved inputs."
          action={undefined}
        />
      ) : (partialsLoading && filtered.length === 0) || partialsWorkspaceId !== selectedWorkspaceId ? (
        <div className="border rounded-lg">
          <div className="p-4 space-y-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4">
                <Skeleton className="h-5 w-36" />
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-5 w-20" />
              </div>
            ))}
          </div>
        </div>
      ) : currentPartialsError && filtered.length === 0 ? null : filtered.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No saved inputs yet"
          description={currentAppsError ? 'Retry workspace apps above before choosing an app.' : appsLoading ? 'Workspace apps are loading. Saving repeated values is optional.' : hasWorkspaceIntegrations
            ? 'Save a channel, folder, or other repeated value for one action. Your tools work without saved inputs.'
            : 'Add an app first. Saving repeated values for its actions is optional.'}
          action={canManage && !appsLoading && !currentAppsError ? {
            label: hasWorkspaceIntegrations ? 'Save inputs' : 'Add app',
            onClick: () => {
              if (hasWorkspaceIntegrations) openCreateDialog()
              else void navigate({
                to: '/workspaces/$workspaceId',
                params: { workspaceId: selectedWorkspaceId },
                search: { tab: 'integrations', newIntegration: '1' },
              })
            },
          } : undefined}
        />
      ) : (
        <div className="border rounded-lg overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Workspace</TableHead>
                <TableHead>App</TableHead>
                <TableHead>Scope</TableHead>
                <TableHead>Auto-applied</TableHead>
                <TableHead>Locked values</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map(partial => {
                const workspace = workspaceMap.get(partial.workspaceId)
                const integration = integrationMap.get(partial.integrationName)
                return (
                  <TableRow key={partial.id}>
                    <TableCell>
                      <div>
                        <span className="font-medium">{partial.name}</span>
                        {partial.description && (
                          <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">
                            {partial.description}
                          </p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {workspace?.name ?? partial.workspaceId}
                    </TableCell>
                    <TableCell>
                      <div className="min-w-[160px]">
                        <div className="text-sm font-medium">{integration?.displayName || partial.integrationName}</div>
                        <code className="text-xs text-muted-foreground">{partial.integrationAlias || partial.integrationName}</code>
                      </div>
                    </TableCell>
                    <TableCell>
                      {partial.actionName ? (
                        <div className="min-w-[160px]">
                          <code className="text-sm">{partial.actionName}</code>
                        </div>
                      ) : partial.triggerName ? (
                        <div className="min-w-[160px]">
                          <code className="text-sm">{partial.triggerName}</code>
                        </div>
                      ) : (
                        <Badge variant="secondary" className="text-xs">All operations</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {partial.isDefault && (
                        <Star className="size-4 text-amber-500 fill-amber-500" />
                      )}
                    </TableCell>
                    <TableCell>
                      {partial.enforcedKeys.length > 0 && (
                        <Badge variant="secondary" className="text-xs gap-1">
                          <Lock className="size-3" />
                          {partial.enforcedKeys.length}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {formatRelativeDate(partial.createdAt)}
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-8" aria-label="More options">
                            <MoreHorizontal className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem disabled={!canManage} onClick={() => canManage && setEditPartial(partial)}>
                            <Pencil className="size-3.5 mr-2" />
                            Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => openPartialInPlayground(partial)}>
                            <Play className="size-3.5 mr-2" />
                            Test in Playground
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={!canManage}
                            onClick={() => setDeletePartial(partial)}
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2 className="size-3.5 mr-2" />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Create Dialog */}
      <PartialFormDialog
        authorityKey={authorityKey}
        open={createOpen}
        onOpenChange={handleCreateOpenChange}
        workspaces={workspaces}
        integrations={integrations}
        workspaceIntegrations={currentWorkspaceIntegrations}
        workspaceIntegrationsLoading={appsLoading}
        workspaceIntegrationsError={currentAppsError}
        onRetryWorkspaceIntegrations={() => setAppsAttempt(attempt => attempt + 1)}
        defaultWorkspaceId={selectedWorkspaceId}
        defaultWorkspaceIntegrationId={requestedWorkspaceIntegrationId}
        onSaved={loadPartials}
        onTestInPlayground={openPartialInPlayground}
      />

      {/* Edit Dialog */}
      <PartialFormDialog
        authorityKey={authorityKey}
        open={!!editPartial}
        onOpenChange={(open) => { if (!open) setEditPartial(null) }}
        workspaces={workspaces}
        integrations={integrations}
        workspaceIntegrations={currentWorkspaceIntegrations}
        workspaceIntegrationsLoading={appsLoading}
        workspaceIntegrationsError={currentAppsError}
        onRetryWorkspaceIntegrations={() => setAppsAttempt(attempt => attempt + 1)}
        defaultWorkspaceId={selectedWorkspaceId}
        partial={editPartial ?? undefined}
        onSaved={loadPartials}
        onTestInPlayground={openPartialInPlayground}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog open={!!deletePartial && canManage} onOpenChange={() => setDeletePartial(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete saved inputs?</DialogTitle>
            <DialogDescription>
              This will permanently delete
              {deletePartial ? <> the saved inputs <strong>{deletePartial.name}</strong></> : ' these saved inputs'}.
              Any MCP server tools using these saved inputs will have them removed from their configuration.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeletePartial(null)} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function SavedInputLoadNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div role="alert" className="mb-4 flex flex-col gap-3 rounded-lg border p-4 text-sm sm:flex-row sm:items-center sm:justify-between"><p>{message}</p><Button type="button" variant="outline" size="sm" onClick={onRetry}>Retry</Button></div>
}

// ── Partial Form Dialog (Create + Edit) ──────────────────────────────

function PartialFormDialog({
  authorityKey,
  open,
  onOpenChange,
  workspaces,
  integrations,
  workspaceIntegrations,
  workspaceIntegrationsLoading,
  workspaceIntegrationsError,
  onRetryWorkspaceIntegrations,
  defaultWorkspaceId,
  defaultWorkspaceIntegrationId,
  partial,
  onSaved,
  onTestInPlayground,
}: {
  authorityKey: string
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaces: Workspace[]
  integrations: IntegrationSummary[]
  workspaceIntegrations: WorkspaceIntegration[]
  workspaceIntegrationsLoading: boolean
  workspaceIntegrationsError: string | null
  onRetryWorkspaceIntegrations: () => void
  defaultWorkspaceId: string
  defaultWorkspaceIntegrationId?: string
  partial?: InputPartial
  onSaved: () => void
  onTestInPlayground?: (partial: InputPartial) => void
}) {
  const navigate = useNavigate()
  const canManage = useCanManageOrganization()
  const isEdit = !!partial

  const [workspaceId, setWorkspaceId] = useState('')
  const [selectedWorkspaceIntegrationId, setSelectedWorkspaceIntegrationId] = useState('')
  const [scopeType, setScopeType] = useState<PartialScopeType>('action')
  const [actionName, setActionName] = useState('')
  const [triggerName, setTriggerName] = useState('')
  const [name, setName] = useState('')
  const [nameManuallyEdited, setNameManuallyEdited] = useState(false)
  const [description, setDescription] = useState('')
  const [isDefault, setIsDefault] = useState(false)
  const [values, setValues] = useState<Record<string, unknown>>({})
  const [enforcedKeys, setEnforcedKeys] = useState<Set<string>>(new Set())
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [metadata, setMetadata] = useState<{ key: string; integration?: Integration; error?: boolean } | null>(null)
  const [metadataAttempt, setMetadataAttempt] = useState(0)
  const editorInitialization = useRef<string | null>(null)
  const draftGeneration = useRef(0)
  const targetChosen = useRef(false)
  const operationChosen = useRef(false)
  useLayoutEffect(function trackPartialDraftScope() {
    draftGeneration.current += 1
    setSaving(false)
    return () => { draftGeneration.current += 1 }
  }, [open, authorityKey, defaultWorkspaceId, partial?.id])
  const workspace = workspaces.find(item => item.id === workspaceId)
  const integrationMap = new Map(integrations.map(item => [item.name, item]))
  const targetOptions = getPartialTargetOptions(workspaceIntegrations, integrationMap)
  const selectedTarget = targetOptions.find(option => option.id === selectedWorkspaceIntegrationId)
    ?? (partial
      ? targetOptions.find(option => option.id === partial.workspaceIntegrationId)
        ?? targetOptions.find(option =>
          option.workspaceIntegration.integrationName === partial.integrationName &&
          option.workspaceIntegration.alias === partial.integrationAlias,
        )
      : undefined)
  const integrationName = selectedTarget?.workspaceIntegration.integrationName ?? partial?.integrationName ?? ''
  const draftReady = open && editorInitialization.current === (partial?.id || 'new') && workspaceId === defaultWorkspaceId
  const metadataKey = JSON.stringify([authorityKey, workspaceId, selectedTarget?.id || partial?.workspaceIntegrationId || selectedWorkspaceIntegrationId, selectedTarget?.workspaceIntegration.alias || partial?.integrationAlias, partial?.id, integrationName, draftReady])
  const selectedIntegration = metadata?.key === metadataKey ? metadata.integration : undefined
  const metadataError = metadata?.key === metadataKey && metadata.error
  const metadataLoading = Boolean(draftReady && integrationName) && !selectedIntegration && !metadataError
  useEffect(function loadSelectedMetadata() {
    if (!open || !draftReady || !integrationName) { setMetadata(null); return }
    const controller = new AbortController()
    setMetadata(null)
    api.integrations.get(integrationName, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setMetadata({ key: metadataKey, integration: data.integration })
    }).catch(() => { if (!controller.signal.aborted) setMetadata({ key: metadataKey, error: true }) })
    return () => controller.abort()
  }, [open, metadataKey, metadataAttempt])
  const selectedAction = actionName ? selectedIntegration?.actions[actionName] : null
  const selectedTrigger = triggerName ? selectedIntegration?.triggers[triggerName] : null
  const selectedOperation = selectedAction ?? selectedTrigger
  const connectionExternalId = selectedTarget?.workspaceIntegration.connectionExternalId || undefined
  const integrationRequiresAuth = Boolean(selectedIntegration?.auth && selectedIntegration.auth.type !== 'NONE')
  const selectedStrategy = selectedTarget?.workspaceIntegration.connectionStrategy
  const hasWorkspaceConnection = selectedTarget
    ? selectedTarget.workspaceIntegration.connectionStatus === 'ACTIVE'
    : false
  const needsWorkspaceConnection = Boolean(
    selectedTarget &&
    integrationRequiresAuth &&
    selectedStrategy !== 'per_user' &&
    !hasWorkspaceConnection,
  )
  const needsPerUserPlaygroundContext = Boolean(
    selectedTarget &&
    integrationRequiresAuth &&
    selectedStrategy === 'per_user',
  )
  const availableActions = selectedIntegration
    ? selectedTarget ? getEnabledActions(selectedTarget.workspaceIntegration, selectedIntegration) : sortActions(Object.entries(selectedIntegration.actions))
    : []
  const availableTriggers = selectedIntegration ? sortTriggers(Object.entries(selectedIntegration.triggers)) : []
  const sharedPropertyOptions = getSharedPropertyOptions(availableActions, availableTriggers)
  const sharedPropertyMap = new Map(sharedPropertyOptions.map(option => [option.key, option]))
  const selectedSharedProperties = Object.fromEntries(
    Object.keys(values)
      .map(key => [key, sharedPropertyMap.get(key)?.prop] as const)
      .filter((entry): entry is readonly [string, IntegrationProperty] => !!entry[1]),
  )
  const lockableProperties = selectedOperation?.props ?? selectedSharedProperties
  const cleanValues = cleanPartialValues(values)
  const effectiveEnforcedKeys = Array.from(enforcedKeys).filter(key => isFilledValue(cleanValues[key]))
  const otherAliases = selectedTarget
    ? targetOptions.filter(option =>
      option.workspaceIntegration.integrationName === selectedTarget.workspaceIntegration.integrationName
      && option.workspaceIntegration.id !== selectedTarget.workspaceIntegration.id,
    )
    : []

  useEffect(function initializePartialDraft() {
    if (!open) { editorInitialization.current = null; return }
    const key = partial?.id || 'new'
    if (editorInitialization.current === key) return
    editorInitialization.current = key
    targetChosen.current = false
    operationChosen.current = Boolean(partial)
    if (partial) {
      setWorkspaceId(partial.workspaceId)
      const matchingTarget = targetOptions.find(option => option.id === partial.workspaceIntegrationId)
        ?? targetOptions.find(option =>
          option.workspaceIntegration.integrationName === partial.integrationName
          && option.workspaceIntegration.alias === partial.integrationAlias,
        )
      setSelectedWorkspaceIntegrationId(partial.workspaceIntegrationId || matchingTarget?.id || '')
      setScopeType(partial.triggerName ? 'trigger' : partial.actionName ? 'action' : 'integration')
      setActionName(partial.actionName ?? '')
      setTriggerName(partial.triggerName ?? '')
      setName(partial.name)
      setNameManuallyEdited(true)
      setDescription(partial.description ?? '')
      setIsDefault(partial.isDefault)
      setValues((partial.values ?? {}) as Record<string, unknown>)
      setEnforcedKeys(new Set(partial.enforcedKeys))
      setAdvancedOpen(partial.isDefault || partial.enforcedKeys.length > 0)
    } else {
      const defaultWorkspaceIntegration = defaultWorkspaceIntegrationId
        ? workspaceIntegrations.find(item => item.id === defaultWorkspaceIntegrationId)
        : null
      const fallbackTarget = !defaultWorkspaceIntegration && targetOptions.length === 1
        ? targetOptions[0].workspaceIntegration
        : null
      const initialTarget = defaultWorkspaceIntegration ?? fallbackTarget
      setWorkspaceId(defaultWorkspaceIntegration?.workspaceId || defaultWorkspaceId)
      setSelectedWorkspaceIntegrationId(initialTarget?.id ?? '')
      setScopeType('action')
      setActionName('')
      setTriggerName('')
      setName(initialTarget ? `${initialTarget.displayName || integrationMap.get(initialTarget.integrationName)?.displayName || initialTarget.integrationName} action inputs` : '')
      setNameManuallyEdited(false)
      setDescription('')
      setIsDefault(false)
      setValues({})
      setEnforcedKeys(new Set())
      setAdvancedOpen(false)
    }
  }, [open, partial?.id])

  useEffect(function adoptDefaultTarget() {
    if (!open || isEdit || targetChosen.current || selectedWorkspaceIntegrationId || targetOptions.length === 0) return
    const defaultTarget = defaultWorkspaceIntegrationId
      ? targetOptions.find(option => option.id === defaultWorkspaceIntegrationId)
      : targetOptions.length === 1 ? targetOptions[0] : undefined
    if (!defaultTarget) return

    setSelectedWorkspaceIntegrationId(defaultTarget.id)
    if (!nameManuallyEdited) {
      setName(`${defaultTarget.displayName} action inputs`)
    }
  }, [defaultWorkspaceIntegrationId, isEdit, nameManuallyEdited, open, selectedWorkspaceIntegrationId, targetOptions])

  useEffect(function initializeTargetOperation() {
    if (!open || isEdit || !selectedIntegration || !selectedTarget || operationChosen.current) return
    operationChosen.current = true
    const nextActionName = availableActions.length === 1 ? availableActions[0][0] : ''
    const nextTriggerName = availableActions.length === 0 && availableTriggers.length === 1 ? availableTriggers[0][0] : ''
    const nextScopeType: PartialScopeType = availableActions.length > 0 || availableTriggers.length === 0 ? 'action' : 'trigger'
    setScopeType(nextScopeType)
    setActionName(nextActionName)
    setTriggerName(nextTriggerName)
    if (!nameManuallyEdited) setName(getDefaultPartialName(selectedIntegration, nextActionName ? selectedIntegration.actions[nextActionName] : nextTriggerName ? selectedIntegration.triggers[nextTriggerName] : null, nextScopeType))
  }, [open, isEdit, selectedIntegration, selectedTarget, availableActions, availableTriggers, nameManuallyEdited])

  useEffect(() => {
    if (!open || isEdit) return
    setEnforcedKeys(prev => {
      const next = new Set(Array.from(prev).filter(key => isFilledValue(cleanValues[key])))
      return next.size === prev.size ? prev : next
    })
  }, [cleanValues, open])

  const handleTargetChange = (value: string) => {
    targetChosen.current = true
    operationChosen.current = false
    const nextTarget = targetOptions.find(option => option.id === value)
    setSelectedWorkspaceIntegrationId(value)
    setScopeType('action')
    setActionName('')
    setTriggerName('')
    setValues({})
    setEnforcedKeys(new Set())
    if (nextTarget && !nameManuallyEdited) {
      setName(`${nextTarget.displayName} action inputs`)
    }
  }

  const handleScopeTypeChange = (value: PartialScopeType) => {
    operationChosen.current = true
    setScopeType(value)
    setActionName('')
    setTriggerName('')
    setValues({})
    setEnforcedKeys(new Set())
    if (selectedIntegration && !nameManuallyEdited) {
      setName(getDefaultPartialName(selectedIntegration, null, value))
    }
  }

  const handleOperationChange = (value: string) => {
    operationChosen.current = true
    const nextName = value
    const nextActionName = scopeType === 'action' ? nextName : ''
    const nextTriggerName = scopeType === 'trigger' ? nextName : ''
    setActionName(nextActionName)
    setTriggerName(nextTriggerName)
    setValues({})
    setEnforcedKeys(new Set())
    if (selectedIntegration && !nameManuallyEdited) {
      setName(getDefaultPartialName(
        selectedIntegration,
        nextActionName ? selectedIntegration.actions[nextActionName] : nextTriggerName ? selectedIntegration.triggers[nextTriggerName] : null,
        scopeType,
      ))
    }
  }

  const handlePropertyValueChange = (key: string, value: unknown) => {
    setValues(prev => ({ ...prev, [key]: value }))
  }

  const handleAddSharedField = (key: string) => {
    const field = sharedPropertyMap.get(key)
    if (!field) return
    setValues(prev => ({
      ...prev,
      [field.key]: field.prop.defaultValue ?? '',
    }))
  }

  const handleRemoveSharedField = (key: string) => {
    setValues(prev => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    setEnforcedKeys(prev => {
      const next = new Set(prev)
      next.delete(key)
      return next
    })
  }

  const handleEnforcedKeyChange = (key: string, checked: boolean) => {
    setEnforcedKeys(prev => {
      const next = new Set(prev)
      if (checked) next.add(key)
      else next.delete(key)
      return next
    })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canManage || saving || !canSubmit) return

    const generation = draftGeneration.current
    setSaving(true)
    try {
      if (isEdit && partial) {
        const patch = savedInputEditorPatch(partial, { name, description, values, enforcedKeys: Array.from(enforcedKeys), isDefault })
        if (Object.keys(patch).length === 0) {
          toast.info('No changes to save')
          onOpenChange(false)
          return
        }
        const updated = await api.partials.update(partial.id, patch)
        if (generation !== draftGeneration.current) return
        toast.success('Saved inputs updated', {
          action: {
            label: 'Test',
            onClick: () => onTestInPlayground?.(updated.partial),
          },
        })
      } else {
        const created = await api.partials.create({
          workspaceId,
          integrationName,
          workspaceIntegrationId: selectedTarget?.id,
          integrationAlias: selectedTarget?.workspaceIntegration.alias,
          actionName: scopeType === 'action' ? actionName || undefined : undefined,
          triggerName: scopeType === 'trigger' ? triggerName || undefined : undefined,
          name,
          description: description || undefined,
          values: cleanValues,
          enforcedKeys: effectiveEnforcedKeys,
          isDefault,
        })
        if (generation !== draftGeneration.current) return
        toast.success('Inputs saved', {
          action: {
            label: 'Test',
            onClick: () => onTestInPlayground?.(created.partial),
          },
        })
      }
      onOpenChange(false)
      onSaved()
    } catch (err) {
      if (generation !== draftGeneration.current) return
      const message = err instanceof ApiError ? err.message : `Failed to ${isEdit ? 'update' : 'create'} saved inputs`
      toast.error(message)
    } finally {
      if (generation === draftGeneration.current) setSaving(false)
    }
  }

  const hasConfiguredTarget = isEdit || !!selectedWorkspaceIntegrationId
  const hasOperationScope = scopeType === 'integration' || (scopeType === 'action' && actionName) || (scopeType === 'trigger' && triggerName)
  const canSubmit = canManage && draftReady && name.trim() && integrationName.trim() && workspaceId && hasConfiguredTarget && hasOperationScope && (isEdit || (selectedIntegration && (scopeType === 'integration' || selectedOperation) && Object.keys(cleanValues).length > 0))
  const openPlaygroundForSelection = () => {
    if (!selectedTarget) return
    onOpenChange(false)
    void navigate({
      to: '/playground',
      search: {
        workspaceId,
        playgroundTab: scopeType === 'trigger' ? 'triggers' : 'actions',
        workspaceIntegrationId: selectedTarget.id,
        integrationName,
        actionName: scopeType === 'action' ? actionName || undefined : undefined,
        triggerName: scopeType === 'trigger' ? triggerName || undefined : undefined,
        partialId: partial?.id,
      },
    })
  }
  const openConnectionSetup = () => {
    if (!selectedTarget) return
    onOpenChange(false)
    void navigate({
      to: '/connections',
      search: {
        workspaceId,
        newConnection: '1',
        workspaceIntegrationId: selectedTarget.id,
      },
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="!top-4 max-h-[calc(100svh-2rem)] !translate-y-0 overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit saved inputs' : 'Save inputs'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Change the values you want to reuse.'
              : 'Choose an app and action, then save the fields you repeat. Nothing is applied automatically unless you opt in.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3">
          {!canManage && <p role="status" className="rounded-lg border bg-muted/30 p-3 text-sm leading-6">Only an owner or admin can save changes. Your unsaved draft is kept here.</p>}
          <fieldset disabled={saving || !canManage} className="min-w-0 space-y-3">
          {workspaceIntegrationsError && <SavedInputLoadNotice message={workspaceIntegrationsError} onRetry={onRetryWorkspaceIntegrations} />}
          <Card>
            <CardContent className="space-y-3 p-3">
              <div className="flex items-start gap-3">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <SlidersHorizontal className="size-4" />
                </div>
                <div>
                  <h3 className="text-sm font-medium">Choose an app and action</h3>
                  <p className="text-xs text-muted-foreground">
                    Choose from the apps, actions, and triggers available in this workspace.
                  </p>
                </div>
              </div>

              <div className="grid gap-3">
                <div className="space-y-1.5">
                  <Label>Workspace</Label>
                  <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
                    {workspace?.name || 'Selected workspace'}
                  </div>
                </div>

                {!isEdit ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="partial-integration">App alias</Label>
                      <PartialTargetCombobox
                        value={selectedWorkspaceIntegrationId}
                        options={targetOptions}
                        onChange={handleTargetChange}
                        disabled={workspaceIntegrationsLoading || targetOptions.length === 0}
                        placeholder={workspaceIntegrationsLoading ? 'Loading apps...' : 'Choose a configured app'}
                      />
                      {targetOptions.length === 0 && !workspaceIntegrationsLoading && !workspaceIntegrationsError && (
                        <p className="text-xs text-muted-foreground">
                          Add an app to the workspace before saving inputs.
                        </p>
                      )}
                      {selectedTarget && (
                        <div className="space-y-2">
                          <div className="rounded-md border bg-muted/20 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                            Opened for alias <code>{selectedTarget.workspaceIntegration.alias}</code>.
                            {' '}These values belong to this app alias. {otherAliases.length > 0
                              ? `Other ${selectedIntegration?.displayName || selectedTarget.workspaceIntegration.integrationName} aliases stay separate.`
                              : 'Automatic application affects calls to this alias only.'}
                          </div>
                          {needsWorkspaceConnection && (
                            <div className="flex flex-col gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
                              <p className="leading-relaxed text-muted-foreground">
                                Connect this app before using account-backed dropdowns.
                              </p>
                              <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 text-xs" onClick={openConnectionSetup}>
                                <Cable className="size-3" /> Connect account
                              </Button>
                            </div>
                          )}
                          {needsPerUserPlaygroundContext && (
                            <div className="flex flex-col gap-2 rounded-md border bg-muted/20 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
                              <p className="leading-relaxed text-muted-foreground">
                                Per-user account dropdowns resolve best from Playground with an end user selected.
                              </p>
                              <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 text-xs" onClick={openPlaygroundForSelection}>
                                <Play className="size-3" /> Open Playground
                              </Button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className={cn("space-y-1.5", !advancedOpen && "hidden")}>
                      <Label htmlFor="partial-scope-type">Advanced scope</Label>
                      <Select
                        value={scopeType}
                        onValueChange={(value) => handleScopeTypeChange(value as PartialScopeType)}
                        disabled={!selectedWorkspaceIntegrationId || !selectedIntegration}
                      >
                        <SelectTrigger id="partial-scope-type">
                          <SelectValue placeholder="Choose scope" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="integration">Shared fields across this app</SelectItem>
                          <SelectItem value="action" disabled={availableActions.length === 0}>One action</SelectItem>
                          <SelectItem value="trigger" disabled={availableTriggers.length === 0}>One trigger</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {scopeType !== 'integration' && (
                      <div className="space-y-1.5">
                        <Label htmlFor="partial-operation">{scopeType === 'action' ? 'Action' : 'Trigger'}</Label>
                        <OperationCombobox
                          value={scopeType === 'action' ? actionName : triggerName}
                          operations={scopeType === 'action' ? availableActions : availableTriggers}
                          onChange={handleOperationChange}
                          disabled={!selectedWorkspaceIntegrationId || (scopeType === 'action' ? availableActions.length === 0 : availableTriggers.length === 0)}
                          placeholder={`Choose ${scopeType}`}
                        />
                        {selectedIntegration && selectedWorkspaceIntegrationId && scopeType === 'action' && availableActions.length === 0 && (
                          <p className="text-xs text-muted-foreground">
                            This app has no enabled actions for saved inputs yet.
                          </p>
                        )}
                        {selectedIntegration && selectedWorkspaceIntegrationId && scopeType === 'trigger' && availableTriggers.length === 0 && (
                          <p className="text-xs text-muted-foreground">
                            This app has no triggers for saved inputs yet.
                          </p>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>App</Label>
                      <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
                        <div className="font-medium">{selectedIntegration?.displayName || integrationName}</div>
                        <div className="text-xs text-muted-foreground">
                          {selectedTarget ? `alias: ${selectedTarget.workspaceIntegration.alias}` : 'configured app unavailable'}
                        </div>
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label>Scope</Label>
                      <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
                        {getPartialScopeLabel(partial, selectedIntegration)}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          <div className="space-y-2">
            <Label htmlFor="partial-name">Name</Label>
            <Input
              id="partial-name"
              value={name}
              onChange={e => {
                setName(e.target.value)
                setNameManuallyEdited(true)
              }}
              placeholder="e.g. Default Slack Config"
              required
            />
          </div>

          <div className={cn("space-y-2", !advancedOpen && !description && "hidden")}>
            <Label htmlFor="partial-desc">Description</Label>
            <Textarea
              id="partial-desc"
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Optional description..."
              rows={1}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="partial-values">
              {selectedOperation ? `${scopeType === 'trigger' ? 'Trigger' : 'Action'} values` : 'Shared values'}
            </Label>
            {metadataLoading && <p role="status" className="rounded-md border p-3 text-sm text-muted-foreground">Loading fields for this app. Your draft is kept.</p>}
            {metadataError && <SavedInputLoadNotice message="App fields could not load. Existing values, locked keys, and automatic application settings are kept." onRetry={() => setMetadataAttempt(attempt => attempt + 1)} />}
            {selectedOperation ? (
              <div className="rounded-md border bg-muted/20 p-3">
                <PropertyRenderer
                  key={JSON.stringify([metadataKey, scopeType, actionName, triggerName, connectionExternalId])}
                  properties={selectedOperation.props}
                  values={values}
                  onChange={handlePropertyValueChange}
                  mode="optional"
                  integrationName={integrationName}
                  actionName={scopeType === 'action' ? actionName : undefined}
                  triggerName={scopeType === 'trigger' ? triggerName : undefined}
                  connectionExternalId={connectionExternalId}
                  workspaceId={workspaceId}
                  workspaceIntegrationId={selectedTarget?.id}
                  integrationAlias={selectedTarget?.workspaceIntegration.alias}
                  applyDefaultPartials={false}
                />
              </div>
            ) : selectedIntegration && scopeType === 'integration' ? (
              <SharedFieldsBuilder
                key={JSON.stringify([metadataKey, connectionExternalId])}
                fields={sharedPropertyOptions}
                values={values}
                onAdd={handleAddSharedField}
                onRemove={handleRemoveSharedField}
                onChange={handlePropertyValueChange}
                integrationName={integrationName}
                connectionExternalId={connectionExternalId}
                workspaceId={workspaceId}
                workspaceIntegrationId={selectedTarget?.id}
                integrationAlias={selectedTarget?.workspaceIntegration.alias}
                applyDefaultPartials={false}
              />
            ) : !metadataLoading && !metadataError ? <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{isEdit ? 'This operation is unavailable. Existing saved values and locked keys are kept when you save other changes.' : 'Choose an app and action above, then fill only the values you want to reuse.'}</p> : null}
            {selectedOperation && (
              <p className="text-xs text-muted-foreground">
                Save only the fields this preset should provide. Leave everything else blank.
              </p>
            )}
          </div>

          <div className="rounded-md border bg-muted/20">
            <button
              type="button"
              onClick={() => setAdvancedOpen(prev => !prev)}
              aria-expanded={advancedOpen}
              aria-controls="saved-input-advanced"
              className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
            >
              <span>
                <span className="block text-sm font-medium">Advanced: automatic application and locked values</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  Decide whether saved values are suggestions or enforced inputs.
                </span>
              </span>
              <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', advancedOpen && 'rotate-180')} />
            </button>
            {advancedOpen && (
              <div id="saved-input-advanced" className="space-y-3 border-t p-3">
                <div className="rounded-md border bg-background px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                  Saved values can be changed when you run the action. Lock a value only when callers must always use it.
                </div>

                {selectedIntegration && (selectedOperation || scopeType === 'integration') ? <EnforcedKeysSelector
                  properties={lockableProperties}
                  values={cleanValues}
                  enforcedKeys={enforcedKeys}
                  onChange={handleEnforcedKeyChange}
                /> : isEdit ? <p className="text-sm text-muted-foreground">Existing locked keys are kept while fields are unavailable.</p> : null}

                <div className="rounded-md border bg-background p-3">
                  <div className="flex items-start gap-3">
                    <Switch
                      id="partial-default"
                      checked={isDefault}
                      onCheckedChange={setIsDefault}
                      className="mt-0.5"
                    />
                    <div>
                      <Label htmlFor="partial-default" className="cursor-pointer font-medium">
                        Apply automatically for this scope
                      </Label>
                      <p className="mt-1 text-xs text-muted-foreground">
                        When enabled, matching calls use these values without selecting them. Callers can still replace values unless they are locked.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {Object.keys(cleanValues).length === 0 && (
            <div className="rounded-md border border-dashed bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
              Add at least one value to save. You can leave all other fields blank.
            </div>
          )}

          {selectedTarget && (
            <div className="flex flex-col gap-2 rounded-md border bg-muted/20 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
              <span className="text-muted-foreground">
                Want to test real execution with this alias and account strategy?
              </span>
              <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 text-xs" onClick={openPlaygroundForSelection}>
                <Play className="size-3" /> Test in Playground
                <ArrowRight className="size-3" />
              </Button>
            </div>
          )}

          </fieldset>
          <DialogFooter className="sticky bottom-0 z-20 border-t bg-background/95 py-4 backdrop-blur supports-[backdrop-filter]:bg-background/80">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !canSubmit}>
              {saving ? (isEdit ? 'Saving...' : 'Creating...') : (isEdit ? 'Save Changes' : 'Save inputs')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type PartialScopeType = 'integration' | 'action' | 'trigger'

type PartialOperation = {
  type: Exclude<PartialScopeType, 'integration'>
  name: string
}

type PartialTargetOption = {
  id: string
  workspaceIntegration: WorkspaceIntegration
  displayName: string
  operationCountLabel: string
}

type SharedPropertyOption = {
  key: string
  prop: IntegrationProperty
  operations: PartialOperation[]
}

function getPartialTargetOptions(
  workspaceIntegrations: WorkspaceIntegration[],
  integrationMap: Map<string, IntegrationSummary>,
): PartialTargetOption[] {
  return workspaceIntegrations
    .map(item => {
      const integration = integrationMap.get(item.integrationName)
      const displayName = item.displayName || integration?.displayName || item.integrationName
      const enabledActionLabel = item.enabledActions && item.enabledActions.length > 0
        ? `${item.enabledActions.length} selected actions`
        : integration ? `${integration.actionCount} actions` : ''
      return {
        id: item.id,
        workspaceIntegration: item,
        displayName,
        operationCountLabel: integration ? `${enabledActionLabel} · ${integration.triggerCount} triggers` : 'Configured app',
      }
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.workspaceIntegration.alias.localeCompare(b.workspaceIntegration.alias))
}

function PartialTargetCombobox({
  value,
  options,
  onChange,
  disabled,
  placeholder,
}: {
  value: string
  options: PartialTargetOption[]
  onChange: (value: string) => void
  disabled?: boolean
  placeholder: string
}) {
  const [open, setOpen] = useState(false)
  const selected = options.find(option => option.id === value)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="h-auto min-h-10 w-full justify-between px-3 py-2 font-normal"
        >
          {selected ? (
            <span className="flex min-w-0 flex-col items-start text-left">
              <span className="max-w-full truncate text-sm">{selected.displayName}</span>
              <span className="max-w-full truncate text-xs text-muted-foreground">
                alias: {selected.workspaceIntegration.alias} · {selected.operationCountLabel}
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search app or alias..." />
          <CommandList>
            <CommandEmpty>No configured app found.</CommandEmpty>
            <CommandGroup>
              {options.map(option => (
                <CommandItem
                  key={option.id}
                  value={`${option.displayName} ${option.workspaceIntegration.alias} ${option.workspaceIntegration.integrationName}`}
                  onSelect={() => {
                    onChange(option.id)
                    setOpen(false)
                  }}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{option.displayName}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      alias: {option.workspaceIntegration.alias} · {option.operationCountLabel}
                    </span>
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

function OperationCombobox({
  value,
  operations,
  onChange,
  disabled,
  placeholder,
}: {
  value: string
  operations: Array<[string, Integration['actions'][string] | Integration['triggers'][string]]>
  onChange: (value: string) => void
  disabled?: boolean
  placeholder: string
}) {
  const [open, setOpen] = useState(false)
  const selected = operations.find(([key]) => key === value)
  const selectedLabel = selected ? selected[1].displayName || selected[0] : ''

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="h-10 w-full justify-between font-normal"
        >
          <span className={cn('truncate', !selected && 'text-muted-foreground')}>
            {selected ? selectedLabel : placeholder}
          </span>
          <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search operation or API name..." />
          <CommandList>
            <CommandEmpty>No operation found.</CommandEmpty>
            <CommandGroup>
              {operations.map(([key, operation]) => (
                <CommandItem
                  key={key}
                  value={`${operation.displayName || key} ${key} ${operation.description || ''}`}
                  onSelect={() => {
                    onChange(key)
                    setOpen(false)
                  }}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{operation.displayName || key}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {key}{operation.description ? ` · ${operation.description}` : ''}
                    </span>
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

function getEnabledActions(
  workspaceIntegration: WorkspaceIntegration,
  integration: Integration,
): Array<[string, Integration['actions'][string]]> {
  const enabled = workspaceIntegration.enabledActions && workspaceIntegration.enabledActions.length > 0
    ? new Set(workspaceIntegration.enabledActions)
    : null
  return sortActions(
    Object.entries(integration.actions)
      .filter(([key]) => !enabled || enabled.has(key)),
  )
}

function sortActions(actions: Array<[string, Integration['actions'][string]]>) {
  return actions.sort(([keyA, actionA], [keyB, actionB]) =>
    (actionA.displayName || keyA).localeCompare(actionB.displayName || keyB),
  )
}

function sortTriggers(triggers: Array<[string, Integration['triggers'][string]]>) {
  return triggers.sort(([keyA, triggerA], [keyB, triggerB]) =>
    (triggerA.displayName || keyA).localeCompare(triggerB.displayName || keyB),
  )
}

function getSharedPropertyOptions(
  actions: Array<[string, Integration['actions'][string]]>,
  triggers: Array<[string, Integration['triggers'][string]]>,
): SharedPropertyOption[] {
  const byKey = new Map<string, SharedPropertyOption>()
  for (const [actionName, action] of actions) {
    for (const [key, prop] of Object.entries(action.props)) {
      const existing = byKey.get(key)
      if (existing) {
        existing.operations.push({ type: 'action', name: actionName })
        continue
      }
      byKey.set(key, { key, prop, operations: [{ type: 'action', name: actionName }] })
    }
  }
  for (const [triggerName, trigger] of triggers) {
    for (const [key, prop] of Object.entries(trigger.props)) {
      const existing = byKey.get(key)
      if (existing) {
        existing.operations.push({ type: 'trigger', name: triggerName })
        continue
      }
      byKey.set(key, { key, prop, operations: [{ type: 'trigger', name: triggerName }] })
    }
  }
  return Array.from(byKey.values()).sort((a, b) =>
    (a.prop.displayName || a.key).localeCompare(b.prop.displayName || b.key),
  )
}

function getDefaultPartialName(
  integration: Integration,
  operation: Integration['actions'][string] | Integration['triggers'][string] | null | undefined,
  scopeType: PartialScopeType,
) {
  if (operation) return `${operation.displayName || operation.name} inputs`
  if (scopeType === 'trigger') return `${integration.displayName || integration.name} trigger inputs`
  if (scopeType === 'action') return `${integration.displayName || integration.name} action inputs`
  return `${integration.displayName || integration.name} shared inputs`
}

function getPartialScopeLabel(partial: InputPartial, integration?: Integration) {
  if (partial.actionName) return integration?.actions[partial.actionName]?.displayName || partial.actionName
  if (partial.triggerName) return integration?.triggers[partial.triggerName]?.displayName || partial.triggerName
  return 'All operations'
}

function cleanPartialValues(values: Record<string, unknown>) {
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (isFilledValue(value)) cleaned[key] = value
  }
  return cleaned
}

function isFilledValue(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length > 0
  return true
}

function SharedFieldsBuilder({
  fields,
  values,
  onAdd,
  onRemove,
  onChange,
  integrationName,
  connectionExternalId,
  workspaceId,
  workspaceIntegrationId,
  integrationAlias,
  applyDefaultPartials = true,
}: {
  fields: SharedPropertyOption[]
  values: Record<string, unknown>
  onAdd: (key: string) => void
  onRemove: (key: string) => void
  onChange: (key: string, value: unknown) => void
  integrationName: string
  connectionExternalId?: string
  workspaceId: string
  workspaceIntegrationId?: string
  integrationAlias?: string
  applyDefaultPartials?: boolean
}) {
  const selectedKeys = fields
    .map(field => field.key)
    .filter(key => Object.prototype.hasOwnProperty.call(values, key))
  const selectedSet = new Set(selectedKeys)
  const remainingFields = fields.filter(field => !selectedSet.has(field.key))

  return (
    <div className="space-y-3 rounded-md border bg-muted/20 p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium">Shared operation fields</p>
          <p className="text-xs text-muted-foreground">
            Pick fields that should be preset across actions and triggers for this app.
          </p>
        </div>
        <SharedFieldCombobox
          key={selectedKeys.join('|') || 'empty'}
          fields={remainingFields}
          onAdd={onAdd}
          disabled={remainingFields.length === 0}
        />
      </div>

      {selectedKeys.length === 0 ? (
        <div className="rounded-md border border-dashed bg-background/70 px-3 py-4 text-sm text-muted-foreground">
          Choose a field to reuse across this app without editing JSON.
        </div>
      ) : (
        <div className="space-y-3">
          {selectedKeys.map(key => {
            const field = fields.find(item => item.key === key)
            if (!field) return null
            return (
              <div key={key} className="rounded-md border bg-background p-3">
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{field.prop.displayName || key}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {key} · used by {field.operations.length} operation{field.operations.length === 1 ? '' : 's'}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 shrink-0"
                    onClick={() => onRemove(key)}
                    aria-label={`Remove ${field.prop.displayName || key}`}
                  >
                    <X className="size-4" />
                  </Button>
                </div>
                <PropertyRenderer
                  properties={{ [key]: field.prop }}
                  values={values}
                  onChange={onChange}
                  mode="optional"
                  integrationName={integrationName}
                  actionName={field.operations.length === 1 && field.operations[0].type === 'action' ? field.operations[0].name : undefined}
                  triggerName={field.operations.length === 1 && field.operations[0].type === 'trigger' ? field.operations[0].name : undefined}
                  connectionExternalId={connectionExternalId}
                  workspaceId={workspaceId}
                  workspaceIntegrationId={workspaceIntegrationId}
                  integrationAlias={integrationAlias}
                  applyDefaultPartials={applyDefaultPartials}
                />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function SharedFieldCombobox({
  fields,
  onAdd,
  disabled,
}: {
  fields: SharedPropertyOption[]
  onAdd: (key: string) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="h-10 justify-between font-normal sm:w-64"
        >
          <span className="truncate text-muted-foreground">{disabled ? 'All fields added' : 'Add field'}</span>
          <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="end">
        <Command>
          <CommandInput placeholder="Search input field or API key..." />
          <CommandList>
            <CommandEmpty>No field found.</CommandEmpty>
            <CommandGroup>
              {fields.map(field => (
                <CommandItem
                  key={field.key}
                  value={`${field.prop.displayName || field.key} ${field.key}`}
                  onSelect={() => {
                    onAdd(field.key)
                    setOpen(false)
                  }}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{field.prop.displayName || field.key}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {field.key} · {field.operations.length} operation{field.operations.length === 1 ? '' : 's'}
                    </span>
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

function EnforcedKeysSelector({
  properties,
  values,
  enforcedKeys,
  onChange,
}: {
  properties: Record<string, IntegrationProperty>
  values: Record<string, unknown>
  enforcedKeys: Set<string>
  onChange: (key: string, checked: boolean) => void
}) {
  const entries = Object.entries(properties)
  const filledEntries = entries.filter(([key]) => isFilledValue(values[key]))

  return (
    <div className="space-y-2 rounded-md border bg-muted/20 p-3">
      <div className="flex items-start gap-3">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-background text-muted-foreground">
          <ShieldCheck className="size-4" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium">Locked saved values</p>
          <p className="text-xs text-muted-foreground">
            Checked fields are applied after runtime input, so this preset value wins when callers send a different value.
          </p>
        </div>
      </div>

      {filledEntries.length === 0 ? (
        <div className="rounded-md border border-dashed bg-background/70 px-3 py-2 text-xs text-muted-foreground">
          Add values above before choosing which ones to lock.
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {filledEntries.map(([key, prop]) => {
            const checked = enforcedKeys.has(key)
            return (
              <label
                key={key}
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-md border bg-background px-3 py-2 transition-colors',
                  checked ? 'border-primary bg-primary/5' : 'hover:bg-accent/40',
                )}
              >
                <Checkbox
                  checked={checked}
                  onCheckedChange={value => onChange(key, value === true)}
                  className="mt-0.5"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    {checked && <CheckCircle2 className="size-3.5 text-primary" />}
                    {prop.displayName || key}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">
                    API field: <code>{key}</code>
                  </span>
                </span>
              </label>
            )
          })}
        </div>
      )}
    </div>
  )
}
