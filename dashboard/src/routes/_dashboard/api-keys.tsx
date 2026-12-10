import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useState, useCallback, useRef } from 'react'
import type { ReactNode } from 'react'
import {
  Plus,
  Trash2,
  KeyRound,
  AlertTriangle,
  Code2,
  BookOpen,
  Globe2,
  Server,
  ShieldCheck,
  Terminal,
  ChevronDown,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Card, CardContent } from '@/components/ui/card'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table'
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from '@/components/ui/tooltip'
import { PageHeader } from '@/components/page-header'
import { EmptyState } from '@/components/empty-state'
import { CopyButton } from '@/components/copy-button'
import { InfoHint } from '@/components/info-hint'
import { api, type ApiKey, type Workspace, ApiError } from '@/lib/api'
import { toast } from 'sonner'
import { useCanManageOrganization } from '@/lib/dashboard-authority'
import { cn, formatDate, formatRelativeDate } from '@/lib/utils'
import { getWorkspaceIdFromUrl, workspaceSearch } from '@/lib/workspace-url'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'

export const Route = createFileRoute('/_dashboard/api-keys')({
  component: ApiKeysPage,
})

const API_KEYS_ROUTE_CACHE_KEY = 'api-keys:index'

interface ApiKeysRouteSnapshot {
  keys: ApiKey[]
}

// ── Expiration helpers ─────────────────────────────────────────────────

type ExpirationStatus = 'active' | 'expires-soon' | 'expired' | 'no-expiry'

function getExpirationStatus(expiresAt: string | null): ExpirationStatus {
  if (!expiresAt) return 'no-expiry'
  const now = Date.now()
  const expires = new Date(expiresAt).getTime()
  if (expires <= now) return 'expired'
  const sevenDays = 7 * 24 * 60 * 60 * 1000
  if (expires - now <= sevenDays) return 'expires-soon'
  return 'active'
}

function ExpirationBadge({ expiresAt }: { expiresAt: string | null }) {
  const status = getExpirationStatus(expiresAt)

  switch (status) {
    case 'active':
      return (
        <Badge className="border-transparent bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20">
          Active
        </Badge>
      )
    case 'expires-soon':
      return (
        <Badge className="border-transparent bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20">
          Expires Soon
        </Badge>
      )
    case 'expired':
      return <Badge variant="destructive">Expired</Badge>
    case 'no-expiry':
      return <Badge variant="outline">No Expiry</Badge>
  }
}

// ── Scope badge ───────────────────────────────────────────────────────

function ScopeBadge({ permissions }: { permissions: ApiKey['permissions'] }) {
  if (!permissions || permissions.scope === 'org') {
    return (
      <div className="flex flex-wrap gap-1">
        <Badge className="border-transparent bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20">
          Project
        </Badge>
        {permissions?.approvals?.decide && (
          <Badge variant="outline" className="text-xs">Human Gates decisions</Badge>
        )}
      </div>
    )
  }
  const count = permissions.workspaceIds?.length ?? 0
  return (
    <div className="flex flex-wrap gap-1">
      <Badge className="border-transparent bg-blue-500/15 text-blue-600 dark:text-blue-400 hover:bg-blue-500/20">
        {count} workspace{count !== 1 ? 's' : ''}
      </Badge>
      {permissions.approvals?.decide && (
        <Badge variant="outline" className="text-xs">Human Gates decisions</Badge>
      )}
    </div>
  )
}

// ── Main Page ──────────────────────────────────────────────────────────

function ApiKeysPage() {
  const canManage = useCanManageOrganization()
  const cachedSnapshot = useRef(readDashboardRouteCache<ApiKeysRouteSnapshot>(API_KEYS_ROUTE_CACHE_KEY)).current
  const [keys, setKeys] = useState<ApiKey[]>(() => cachedSnapshot?.keys ?? [])
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [createOpen, setCreateOpen] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [defaultWorkspaceId] = useState(() => getWorkspaceIdFromUrl())
  const apiBase = import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : '')

  const load = useCallback(() => {
    if (!readDashboardRouteCache<ApiKeysRouteSnapshot>(API_KEYS_ROUTE_CACHE_KEY)) {
      setLoading(true)
    }
    api.apiKeys.list()
      .then(data => {
        const snapshot: ApiKeysRouteSnapshot = { keys: data.apiKeys }
        writeDashboardRouteCache(API_KEYS_ROUTE_CACHE_KEY, snapshot)
        setKeys(snapshot.keys)
      })
      .catch(() => toast.error('Failed to load API keys'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (!canManage || url.searchParams.get('newApiKey') !== '1') return
    setCreateOpen(true)
    url.searchParams.delete('newApiKey')
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [canManage])

  const deletingKey = deleteId ? keys.find(k => k.id === deleteId) : null

  const handleDelete = async () => {
    if (!deleteId) return
    setDeleting(true)
    try {
      await api.apiKeys.delete(deleteId)
      const nextKeys = keys.filter(k => k.id !== deleteId)
      setKeys(nextKeys)
      writeDashboardRouteCache(API_KEYS_ROUTE_CACHE_KEY, { keys: nextKeys })
      toast.success('API key deleted')
    } catch {
      toast.error('Failed to delete API key')
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="API & SDKs"
        description="Connect your backend to Weavz. Create an API key, choose your SDK and make a first tool call."
        icon={Code2}
      >
        <CreateApiKeyDialog
          open={createOpen && canManage}
          onOpenChange={setCreateOpen}
          onCreated={load}
          defaultWorkspaceId={defaultWorkspaceId}
        />
      </PageHeader>
      {!canManage && <p className="rounded-lg border p-4 text-sm text-muted-foreground">A project owner or admin must create or revoke API keys, including keys that can decide approval requests.</p>}

      <DeveloperAccessPanel
        apiBase={apiBase}
        defaultWorkspaceId={defaultWorkspaceId}
        onCreateKey={() => setCreateOpen(true)}
      >
        {!loading && keys.length === 0 && (
          <div className="rounded-lg border bg-card">
            <EmptyState
              icon={KeyRound}
              title="No API keys yet"
              description="Generate a workspace-scoped key when your backend is ready to call the Weavz API."
              action={canManage ? { label: 'New API Key', onClick: () => setCreateOpen(true) } : undefined}
            />
          </div>
        )}
      </DeveloperAccessPanel>

      {loading ? (
        <div className="border rounded-lg">
          <div className="p-4 space-y-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4">
                <Skeleton className="h-5 w-36" />
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-5 w-20" />
                <Skeleton className="h-5 w-20" />
                <Skeleton className="h-5 w-24" />
              </div>
            ))}
          </div>
        </div>
      ) : keys.length > 0 ? (
        <div className="space-y-3">
          <div>
            <h2 className="text-base font-semibold tracking-tight">API Keys</h2>
            <p className="text-sm text-muted-foreground">
              Customer-facing bearer keys for REST API and SDK access.
            </p>
          </div>
          <div className="border rounded-lg overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Scope</TableHead>
                <TableHead>Key Prefix</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last Used</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {keys.map(key => {
                const status = getExpirationStatus(key.expiresAt)
                const isExpired = status === 'expired'
                return (
                  <TableRow key={key.id} className={isExpired ? 'opacity-60' : undefined}>
                    <TableCell>
                      <span className="font-medium">{key.name}</span>
                    </TableCell>
                    <TableCell>
                      <ScopeBadge permissions={key.permissions} />
                    </TableCell>
                    <TableCell>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                        {key.keyPrefix}...
                      </code>
                    </TableCell>
                    <TableCell>
                      <ExpirationBadge expiresAt={key.expiresAt} />
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {key.lastUsedAt ? (
                        <TooltipProvider>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="cursor-default">
                                {formatRelativeDate(key.lastUsedAt)}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>
                              {formatDate(key.lastUsedAt)}
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      ) : (
                        <span className="text-muted-foreground/60">Never</span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {key.expiresAt ? formatDate(key.expiresAt) : (
                        <span className="text-muted-foreground/60">&mdash;</span>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="cursor-default">
                              {formatRelativeDate(key.createdAt)}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>
                            {formatDate(key.createdAt)}
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </TableCell>
                    <TableCell>
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8 text-muted-foreground hover:text-destructive"
                              onClick={() => setDeleteId(key.id)}
                              disabled={!canManage}
                              aria-label="Delete"
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Delete key</TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
          </div>
        </div>
      ) : null}

      {/* Delete Confirmation Dialog */}
      <Dialog open={!!deleteId && canManage} onOpenChange={() => setDeleteId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete API Key</DialogTitle>
            <DialogDescription>
              This will permanently revoke
              {deletingKey ? <> the key <strong>{deletingKey.name}</strong></> : ' this API key'}.
              Any applications using it will immediately lose access.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteId(null)} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? 'Deleting...' : 'Delete Key'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function DeveloperAccessPanel({
  apiBase,
  defaultWorkspaceId,
  onCreateKey,
  children,
}: {
  apiBase: string
  defaultWorkspaceId?: string
  onCreateKey: () => void
  children?: ReactNode
}) {
  const canManage = useCanManageOrganization()
  const workspaceId = defaultWorkspaceId || '<workspace_id>'
  const curlExample = `curl ${apiBase}/api/v1/workspaces/${workspaceId}/integrations \\\n  -H "Authorization: Bearer wvz_your_key"`
  const tsExample = `import { WeavzClient } from '@weavz-io/sdk'

const client = new WeavzClient({
  apiKey: process.env.WEAVZ_API_KEY!,
  baseUrl: '${apiBase}',
})

const workspaceId =
  '${workspaceId}'
const list = await client.workspaces
  .listIntegrations(workspaceId)
console.log(list.integrations.map(item => item.alias))`
  const pyExample = `import os
from weavz_sdk import WeavzClient

client = WeavzClient(
    api_key=os.environ["WEAVZ_API_KEY"],
    base_url="${apiBase}",
)

workspace_id = "${workspaceId}"
result = client.workspaces.list_integrations(workspace_id)
print([item["alias"] for item in result["integrations"]])`

  return (
    <section className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(320px,0.7fr)]">
      <div className="min-w-0 space-y-4">
        <Card className="min-w-0 overflow-hidden">
          <CardContent className="p-0">
            <div className="border-b px-5 py-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div>
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="gap-1.5">
                      <Globe2 className="size-3" />
                      API Base
                    </Badge>
                    {defaultWorkspaceId && (
                      <Badge variant="secondary" className="gap-1.5">
                        Workspace handoff
                      </Badge>
                    )}
                    <code className="min-w-0 max-w-full basis-full break-all rounded bg-muted px-1.5 py-0.5 text-xs sm:basis-auto">{apiBase}</code>
                    <InfoHint
                      label="Customer-facing API keys should normally be scoped to the workspace your app is configuring. Use project scope only for trusted backend automation that must manage every workspace."
                    />
                  </div>
                  <h2 className="text-lg font-semibold tracking-tight">Build with Weavz</h2>
                  <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                    Use API keys for backend calls, SDKs for application code, and MCP servers when agents need tool access.
                    {defaultWorkspaceId ? ' This handoff is already scoped to the workspace you came from.' : ''}
                  </p>
                </div>
                <Button disabled={!canManage} onClick={onCreateKey} className="shrink-0">
                  <Plus className="mr-2 size-4" /> New API Key
                </Button>
              </div>
            </div>

            <div className="grid divide-y md:grid-cols-3 md:divide-x md:divide-y-0">
              <DeveloperPathCard
                icon={KeyRound}
                title="REST API"
                detail="Create workspaces, end users, connections, actions, triggers, MCP servers, and partials from your backend."
                meta="Bearer wvz_..."
              />
              <DeveloperPathCard
                icon={Code2}
                title="SDKs"
                detail="Use TypeScript or Python clients for product code while keeping keys server-side."
                meta="@weavz-io/sdk"
              />
              <DeveloperPathCard
                icon={Server}
                title="MCP"
                detail="Expose configured workspace integrations as agent tools through hosted MCP endpoints."
                meta="mcp_ bearer"
              />
            </div>
          </CardContent>
        </Card>

        {children}
      </div>

      <Card className="min-w-0">
        <CardContent className="space-y-4 p-5">
          <div>
            <h2 className="text-sm font-semibold">Quick start</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Create a workspace-scoped key, then list the configured integration aliases your backend can call.
            </p>
          </div>

          <DeveloperSnippet label="TypeScript" value={tsExample} />
          <DeveloperSnippet label="Python" value={pyExample} />
          <DeveloperSnippet label="REST" value={curlExample} />

          <div className="grid gap-2 pt-1">
            <Button asChild variant="outline" size="sm" className="justify-start">
              <a href="https://weavz.io/docs" target="_blank" rel="noreferrer">
                <BookOpen className="mr-2 size-4" /> Open docs
              </a>
            </Button>
            <Button asChild variant="outline" size="sm" className="justify-start">
              <Link to="/playground" search={workspaceSearch(defaultWorkspaceId)}>
                <Terminal className="mr-2 size-4" /> Test in playground
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </section>
  )
}

function DeveloperPathCard({
  icon: Icon,
  title,
  detail,
  meta,
}: {
  icon: typeof KeyRound
  title: string
  detail: string
  meta: string
}) {
  return (
    <div className="flex min-h-[164px] flex-col p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Icon className="size-4" />
        </div>
        <Badge variant="secondary" className="max-w-full truncate font-mono text-[10px]">{meta}</Badge>
      </div>
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{detail}</p>
      <div className="mt-auto pt-4">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="size-3.5" />
          Tenant-scoped by project and workspace
        </div>
      </div>
    </div>
  )
}

function DeveloperSnippet({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-md border bg-muted/20 p-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <CopyButton value={value} />
      </div>
      <pre className="min-w-0 overflow-x-auto whitespace-pre-wrap break-words text-xs leading-relaxed"><code>{value}</code></pre>
    </div>
  )
}

// ── Create API Key Dialog ──────────────────────────────────────────────

function CreateApiKeyDialog({
  open, onOpenChange, onCreated, defaultWorkspaceId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
  defaultWorkspaceId?: string
}) {
  const canManage = useCanManageOrganization()
  const [name, setName] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [scope, setScope] = useState<'org' | 'workspace'>('org')
  const [selectedWorkspaceIds, setSelectedWorkspaceIds] = useState<string[]>([])
  const [workspacesList, setWorkspacesList] = useState<Workspace[]>([])
  const [loading, setLoading] = useState(false)
  const [plainKey, setPlainKey] = useState<string | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [canDecideApprovals, setCanDecideApprovals] = useState(false)

  useEffect(() => {
    if (open) {
      setName('')
      setExpiresAt('')
      setScope(defaultWorkspaceId ? 'workspace' : 'org')
      setSelectedWorkspaceIds(defaultWorkspaceId ? [defaultWorkspaceId] : [])
      setPlainKey(null)
      setAdvancedOpen(false)
      setCanDecideApprovals(false)
      setWorkspacesList([])
      api.workspaces.list()
        .then(data => {
          setWorkspacesList(data.workspaces)
          if (defaultWorkspaceId && !data.workspaces.some(workspace => workspace.id === defaultWorkspaceId)) {
            setScope('org')
            setSelectedWorkspaceIds([])
          }
        })
        .catch(() => {})
    }
  }, [open, defaultWorkspaceId])

  const toggleWorkspace = (workspaceId: string) => {
    setSelectedWorkspaceIds(prev =>
      prev.includes(workspaceId)
        ? prev.filter(id => id !== workspaceId)
        : [...prev, workspaceId],
    )
  }

  const canSubmit = name.trim() && (scope === 'org' || selectedWorkspaceIds.length > 0)
  const selectedWorkspaces = workspacesList.filter(workspace => selectedWorkspaceIds.includes(workspace.id))
  const selectedWorkspaceCount = selectedWorkspaces.length || selectedWorkspaceIds.length
  const accessTitle = scope === 'workspace'
    ? selectedWorkspaces.length === 1
      ? `${selectedWorkspaces[0].name} workspace`
      : selectedWorkspaceCount === 1
        ? 'Selected workspace'
        : selectedWorkspaceCount > 1
          ? `${selectedWorkspaceCount} selected workspaces`
          : 'No workspace selected'
    : 'All workspaces in this project'
  const accessDescription = scope === 'workspace'
    ? 'Recommended for application backends and SDK calls that should stay inside a configured workspace.'
    : 'Use only for trusted backend automation that needs to manage every workspace.'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const data = await api.apiKeys.create({
        name,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : undefined,
        permissions: scope === 'workspace' && selectedWorkspaceIds.length > 0
          ? {
            scope: 'workspace' as const,
            workspaceIds: selectedWorkspaceIds,
            approvals: canDecideApprovals ? { decide: true } : undefined,
          }
          : canDecideApprovals
            ? { scope: 'org' as const, approvals: { decide: true } }
            : undefined,
      })
      setPlainKey(data.plainKey)
      toast.success('API key created')
      onCreated()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to create API key')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button disabled={!canManage}>
          <Plus className="mr-2 size-4" /> New API Key
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{plainKey ? 'API Key Created' : 'Create API Key'}</DialogTitle>
          <DialogDescription>
            {plainKey
              ? 'Your new API key has been generated successfully.'
              : 'Generate a new API key for programmatic access.'}
          </DialogDescription>
        </DialogHeader>

        {plainKey ? (
          <div className="space-y-4">
            {/* Warning banner */}
            <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
              <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
              <p className="text-sm text-amber-700 dark:text-amber-300">
                Copy this key now. It will not be shown again. Store it in a secure location.
              </p>
            </div>

            {/* Key display */}
            <div className="flex items-center gap-2 rounded-lg border bg-muted/50 p-1.5">
              <code className="flex-1 break-all px-2 py-1.5 font-mono text-sm select-all">
                {plainKey}
              </code>
              <CopyButton value={plainKey} />
            </div>

            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="key-name">Name</Label>
              <Input
                id="key-name"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Production API"
                required
              />
              <p className="text-xs text-muted-foreground">
                A descriptive name to identify this key.
              </p>
            </div>

            <div className="rounded-lg border bg-muted/20 p-3">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <ShieldCheck className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{accessTitle}</p>
                    <Badge variant={scope === 'workspace' ? 'secondary' : 'outline'} className="text-[10px]">
                      {scope === 'workspace' ? 'Workspace-scoped' : 'Project'}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {accessDescription}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-md border bg-muted/20">
              <button
                type="button"
                onClick={() => setAdvancedOpen(prev => !prev)}
                className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
              >
                <span>
                  <span className="block text-sm font-medium">Advanced details</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    Change access scope, add an expiration date, or allow Human Gates decisions.
                  </span>
                </span>
                <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', advancedOpen && 'rotate-180')} />
              </button>
              {advancedOpen && (
                <div className="space-y-4 border-t p-3">
                  <div className="space-y-2">
                    <Label htmlFor="key-expires">Expiration (optional)</Label>
                    <Input
                      id="key-expires"
                      type="date"
                      value={expiresAt}
                      onChange={e => setExpiresAt(e.target.value)}
                      min={new Date().toISOString().split('T')[0]}
                    />
                    <p className="text-xs text-muted-foreground">
                      Leave empty for a non-expiring key. Use shorter-lived keys for temporary automation.
                    </p>
                  </div>

                  <div className="space-y-3">
                    <Label>Access scope</Label>
                    <RadioGroup value={scope} onValueChange={(v) => setScope(v as 'org' | 'workspace')}>
                      <div className="flex items-start gap-3">
                        <RadioGroupItem value="workspace" id="scope-workspace" className="mt-0.5" />
                        <div>
                          <Label htmlFor="scope-workspace" className="cursor-pointer font-normal">Specific workspaces</Label>
                          <p className="text-xs text-muted-foreground">Recommended for product backends and SDK access</p>
                        </div>
                      </div>
                      <div className="flex items-start gap-3">
                        <RadioGroupItem value="org" id="scope-org" className="mt-0.5" />
                        <div>
                          <Label htmlFor="scope-org" className="cursor-pointer font-normal">Project</Label>
                          <p className="text-xs text-muted-foreground">Full access to all current and future workspaces</p>
                        </div>
                      </div>
                    </RadioGroup>
                  {scope === 'workspace' && (
                    <div className="space-y-2 pl-7">
                        {workspacesList.length === 0 ? (
                          <p className="text-xs text-muted-foreground">No workspaces found. Create a workspace first.</p>
                        ) : (
                          <div className="max-h-40 space-y-2 overflow-y-auto rounded-md border bg-background p-3">
                            {workspacesList.map(workspace => (
                              <div key={workspace.id} className="flex items-center gap-2">
                                <Checkbox
                                  id={`workspace-${workspace.id}`}
                                  checked={selectedWorkspaceIds.includes(workspace.id)}
                                  onCheckedChange={() => toggleWorkspace(workspace.id)}
                                />
                                <Label htmlFor={`workspace-${workspace.id}`} className="cursor-pointer font-normal text-sm">
                                  {workspace.name}
                                </Label>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="rounded-md border p-3">
                    <div className="flex items-start gap-3">
                      <Checkbox
                        id="human-gates-decisions"
                        checked={canDecideApprovals}
                        onCheckedChange={checked => setCanDecideApprovals(Boolean(checked))}
                        className="mt-0.5"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Label htmlFor="human-gates-decisions" className="cursor-pointer text-sm font-medium">
                            Allow Human Gates decisions
                          </Label>
                          <InfoHint
                            side="right"
                            label="Allows this key to approve, reject, or cancel Human Gates requests within its access scope. Enable it only for trusted backend services that should resolve gated actions."
                          />
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          Lets this key decide gated actions within its selected scope.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={loading || !canSubmit}>
                {loading ? 'Generating...' : 'Generate Key'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
