import { useCanManageOrganization } from '@/lib/dashboard-authority'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  AlertTriangle,
  Blocks,
  Briefcase,
  Check,
  Code2,
  CreditCard,
  Database,
  Headphones,
  Loader2,
  Map,
  Megaphone,
  Search,
  Server,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Users,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { EmptyState } from '@/components/empty-state'
import { PageHeader } from '@/components/page-header'
import { IntegrationLogo, IntegrationLogoStack } from '@/components/integration-logo'
import { CopyButton } from '@/components/copy-button'
import { api, ApiError, type AppliedSetupTemplate, type SetupTemplate } from '@/lib/api'
import { notifyWorkspacesChanged, setActiveWorkspaceId, workspaceSearch } from '@/lib/workspace-url'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'
import { matchesTemplateSearch, templateCatalogSearch } from '@/lib/template-catalog'

export const Route = createFileRoute('/_dashboard/templates')({
  component: TemplatesPage,
})

const TEMPLATES_ROUTE_CACHE_KEY = 'templates:index'
const TEMPLATE_SEARCH_PARAM = 'template'

interface TemplatesRouteSnapshot {
  templates: SetupTemplate[]
}

const categoryOrder = [
  'All',
  'Everyday',
  'Utilities',
  'Founder',
  'Engineering',
  'Sales',
  'Finance',
  'Support',
  'Marketing',
  'Operations',
] as const

const safetyFilters = [
  { value: 'all', label: 'All security profiles' },
  { value: 'human-gates', label: 'Human Gates included' },
  { value: 'end-user-only', label: 'End-user scoped' },
  { value: 'fallback', label: 'Workspace fallback' },
] as const

type SafetyFilter = typeof safetyFilters[number]['value']

const iconMap: Record<string, LucideIcon> = {
  toolbox: Wrench,
  briefcase: Briefcase,
  code: Code2,
  handshake: Blocks,
  wallet: CreditCard,
  shield: ShieldCheck,
  headphones: Headphones,
  megaphone: Megaphone,
  database: Database,
  'shopping-bag': ShoppingBag,
  users: Users,
  map: Map,
}

function TemplatesPage() {
  const canManage = useCanManageOrganization()
  const navigate = useNavigate()
  const cachedSnapshot = useRef(readDashboardRouteCache<TemplatesRouteSnapshot>(TEMPLATES_ROUTE_CACHE_KEY)).current
  const [templates, setTemplates] = useState<SetupTemplate[]>(() => cachedSnapshot?.templates ?? [])
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [loadFailed, setLoadFailed] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const loadRequestId = useRef(0)
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '')
  const [category, setCategory] = useState(() => {
    const value = new URLSearchParams(window.location.search).get('category')
    return categoryOrder.find(item => item === value) ?? 'All'
  })
  const [safetyFilter, setSafetyFilter] = useState<SafetyFilter>(() => {
    const value = new URLSearchParams(window.location.search).get('safety')
    return safetyFilters.find(item => item.value === value)?.value ?? 'all'
  })
  const [selectedTemplate, setSelectedTemplate] = useState<SetupTemplate | null>(null)
  const [templateStep, setTemplateStep] = useState<'preview' | 'configure'>('preview')
  const [workspaceName, setWorkspaceName] = useState('')
  const [createMcpServer, setCreateMcpServer] = useState(true)
  const [createApprovalPolicies, setCreateApprovalPolicies] = useState(false)
  const [endUserAccess, setEndUserAccess] = useState<'open' | 'restricted'>('restricted')
  const [mcpAppEnabled, setMcpAppEnabled] = useState(true)
  const [appliedResult, setAppliedResult] = useState<AppliedSetupTemplate | null>(null)
  const [applying, setApplying] = useState(false)
  const templateIntentConsumed = useRef(false)

  useEffect(() => {
    const query = templateCatalogSearch(window.location.search, { search, category, safety: safetyFilter })
    window.history.replaceState({}, '', `${window.location.pathname}${query}${window.location.hash}`)
  }, [search, category, safetyFilter])

  const availableSafetyFilters = useMemo(() => {
    const hasFallbackTemplate = templates.some(templateUsesWorkspaceFallback)
    return safetyFilters.filter(item => item.value !== 'fallback' || hasFallbackTemplate)
  }, [templates])

  useEffect(() => {
    if (safetyFilter === 'fallback' && !templates.some(templateUsesWorkspaceFallback)) {
      setSafetyFilter('all')
    }
  }, [safetyFilter, templates])

  const loadTemplates = useCallback(() => {
    const requestId = ++loadRequestId.current
    setRefreshing(true)
    setLoadFailed(false)
    if (!readDashboardRouteCache<TemplatesRouteSnapshot>(TEMPLATES_ROUTE_CACHE_KEY)) {
      setLoading(true)
    }
    api.setupTemplates.list()
      .then(data => {
        if (requestId !== loadRequestId.current) return
        const snapshot: TemplatesRouteSnapshot = { templates: data.templates }
        writeDashboardRouteCache(TEMPLATES_ROUTE_CACHE_KEY, snapshot)
        setTemplates(snapshot.templates)
      })
      .catch(() => {
        if (requestId === loadRequestId.current) setLoadFailed(true)
      })
      .finally(() => {
        if (requestId !== loadRequestId.current) return
        setLoading(false)
        setRefreshing(false)
      })
  }, [])

  useEffect(() => {
    loadTemplates()
    return () => { loadRequestId.current++ }
  }, [loadTemplates])

  const visibleTemplates = useMemo(() => {
    return templates.filter(template => {
      const matchesCategory = category === 'All' || template.category === category
      if (!matchesCategory) return false
      const matchesSafety = safetyFilter === 'all'
        || (safetyFilter === 'human-gates' && templateApprovalPolicyCount(template) > 0)
        || (safetyFilter === 'end-user-only' && templateUsesEndUserOnly(template))
        || (safetyFilter === 'fallback' && templateUsesWorkspaceFallback(template))
      if (!matchesSafety) return false
      return matchesTemplateSearch(template, search)
    })
  }, [category, safetyFilter, search, templates])

  const openTemplate = (template: SetupTemplate) => {
    setSelectedTemplate(template)
    setTemplateStep('preview')
    setWorkspaceName(`${template.name} Workspace`)
    setCreateMcpServer(true)
    setCreateApprovalPolicies(false)
    setEndUserAccess('restricted')
    setMcpAppEnabled(true)
    setAppliedResult(null)
    const query = templateCatalogSearch(window.location.search, { templateId: template.id })
    window.history.replaceState({}, '', `${window.location.pathname}${query}${window.location.hash}`)
  }

  useEffect(() => {
    if (loading || templateIntentConsumed.current || templates.length === 0) return
    const url = new URL(window.location.href)
    const templateId = url.searchParams.get(TEMPLATE_SEARCH_PARAM)
    if (!templateId) return

    templateIntentConsumed.current = true
    const template = templates.find(item => item.id === templateId)
    if (!template) {
      const query = templateCatalogSearch(window.location.search, { templateId: null })
      window.history.replaceState({}, '', `${url.pathname}${query}${url.hash}`)
      toast.error('Template not found', {
        description: 'Choose another prepared workspace from this page.',
      })
      return
    }
    openTemplate(template)
  }, [loading, templates])

  const applyTemplate = async () => {
    if (!selectedTemplate || applying) return
    setApplying(true)
    try {
      const result = await api.setupTemplates.apply(selectedTemplate.id, {
        workspaceName: workspaceName.trim(),
        createMcpServer,
        createApprovalPolicies,
        mcpServerName: selectedTemplate.mcp.name,
        endUserAccess,
        mcpAppEnabled: createMcpServer && mcpAppEnabled,
        attachCreatorEndUser: createMcpServer,
      })
      handleAppliedTemplate(result)
    } catch (error) {
      const message = error instanceof ApiError ? error.message : 'Template setup failed'
      toast.error(message)
    } finally {
      setApplying(false)
    }
  }

  const handleAppliedTemplate = (result: AppliedSetupTemplate) => {
    notifyWorkspacesChanged()
    setActiveWorkspaceId(result.workspace.id)
    setAppliedResult(result)
    toast.success(`Created ${result.workspace.name}`)
  }

  const closeTemplateDialog = () => {
    if (applying) return
    setSelectedTemplate(null)
    setAppliedResult(null)
    const query = templateCatalogSearch(window.location.search, { templateId: null })
    window.history.replaceState({}, '', `${window.location.pathname}${query}${window.location.hash}`)
  }

  const openConnections = (result: AppliedSetupTemplate) => {
    closeTemplateDialog()
    navigate({
      to: '/connections',
      search: { workspaceId: result.workspace.id, newConnection: '1' },
    })
  }

  const openAppliedWorkspace = (result: AppliedSetupTemplate) => {
    closeTemplateDialog()
    navigate({
      to: '/workspaces/$workspaceId',
      params: { workspaceId: result.workspace.id },
    })
  }

  return (
    <div>
      <PageHeader
        title="Workspace templates"
        description="Choose a job, preview the apps and controls, then connect the accounts your agent should use."
        icon={Sparkles}
      >
        <Button asChild variant="outline">
          <Link to="/workspaces">
            Workspaces
            <ArrowRight className="ml-2 size-4" />
          </Link>
        </Button>
      </PageHeader>

      {loadFailed && (
        <Alert variant="destructive" className="mb-6 text-foreground">
          <AlertTriangle className="size-4" />
          <AlertTitle>Templates could not be loaded</AlertTitle>
          <AlertDescription className="text-muted-foreground">
            <p>{templates.length > 0 ? 'Showing the last loaded templates. Try refreshing them.' : 'Try loading templates again.'}</p>
            <Button variant="outline" size="sm" className="mt-3 w-fit" onClick={loadTemplates} disabled={refreshing}>Retry</Button>
          </AlertDescription>
        </Alert>
      )}

      <div className="mb-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_14rem_16rem]">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search templates, apps, or use cases"
            aria-label="Search templates, apps, or tasks"
            className="pl-9"
          />
        </div>
        <Select value={category} onValueChange={value => setCategory(categoryOrder.find(item => item === value) ?? 'All')}>
          <SelectTrigger aria-label="Template category">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {categoryOrder.map(item => (
              <SelectItem key={item} value={item}>{item}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={safetyFilter} onValueChange={(value) => setSafetyFilter(value as SafetyFilter)}>
          <SelectTrigger aria-label="Template security profile">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {availableSafetyFilters.map(item => (
              <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {(!loadFailed || templates.length > 0) && <div className="mb-5 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span aria-live="polite">{visibleTemplates.length} of {templates.length} templates</span>
        {(search || category !== 'All' || safetyFilter !== 'all') ? (
          <Button variant="ghost" size="sm" onClick={() => { setSearch(''); setCategory('All'); setSafetyFilter('all') }}>Clear filters</Button>
        ) : <span>Preview first. Creating a workspace does not run any actions.</span>}
      </div>}

      {loading ? (
        <TemplateSkeleton />
      ) : loadFailed && templates.length === 0 ? null : visibleTemplates.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="No templates found"
          description="Try a different task, app, category, or security profile."
          action={{ label: 'Clear filters', onClick: () => { setSearch(''); setCategory('All'); setSafetyFilter('all') } }}
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {visibleTemplates.map(template => (
            <TemplateCard
              key={template.id}
              template={template}
              onUse={() => openTemplate(template)}
            />
          ))}
        </div>
      )}

      <Dialog open={!!selectedTemplate} onOpenChange={(open) => !open && closeTemplateDialog()}>
        {selectedTemplate && (
          <DialogContent className="max-w-3xl" showCloseButton={!applying} onEscapeKeyDown={event => { if (applying) event.preventDefault() }} onPointerDownOutside={event => { if (applying) event.preventDefault() }}>
            <DialogHeader>
              <DialogTitle>{appliedResult ? `${appliedResult.workspace.name} created` : templateStep === 'preview' ? selectedTemplate.name : `Set up ${selectedTemplate.name}`}</DialogTitle>
              <DialogDescription>
                {appliedResult
                  ? 'Your workspace is created. Connect the accounts for your first task, then continue in your agent client.'
                  : selectedTemplate.description}
              </DialogDescription>
            </DialogHeader>

            {appliedResult ? (
              <AppliedTemplateSuccess
                result={appliedResult}
                onConnect={() => openConnections(appliedResult)}
                onOpen={() => openAppliedWorkspace(appliedResult)}
                onClose={closeTemplateDialog}
              />
            ) : templateStep === 'preview' ? (
              <TemplatePreview template={selectedTemplate} onConfigure={() => setTemplateStep('configure')} onClose={closeTemplateDialog} />
            ) : (
              <>
            <div className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="workspace-name">Workspace name</Label>
                <Input
                  id="workspace-name"
                  value={workspaceName}
                  onChange={event => setWorkspaceName(event.target.value)}
                  placeholder={`${selectedTemplate.name} Workspace`}
                  maxLength={100}
                />
              </div>

              <div className="rounded-lg border p-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="font-medium" id="template-mcp-label">MCP endpoint included</div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Every MCP Workspace includes one endpoint. Workspace members can sign in with their own identity.
                    </p>
                  </div>
                  <Badge variant="secondary">Included</Badge>
                </div>
                {createMcpServer && (
                  <div className="mt-4 space-y-3">
                    <div className="grid gap-2 sm:grid-cols-[1fr_13rem]">
                      <div className="rounded-md bg-muted/50 px-3 py-2 text-sm">
                        <span className="font-medium">{selectedTemplate.mcp.name}</span>
                        <span className="block text-muted-foreground">{selectedTemplate.mcp.description}</span>
                      </div>
                      <Select value={endUserAccess} onValueChange={(value) => setEndUserAccess(value as 'open' | 'restricted')}>
                        <SelectTrigger aria-label="MCP end-user access">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="restricted">Members and added users</SelectItem>
                          <SelectItem value="open">Any signed-in user</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="rounded-md border bg-primary/5 px-3 py-2">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium" id="template-mcp-app-label">Enable agent setup app</p>
                          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                            Let the AI client show connected apps, add approved aliases, and create account connection links for end users.
                          </p>
                        </div>
                        <Switch aria-labelledby="template-mcp-app-label" checked={mcpAppEnabled} onCheckedChange={setMcpAppEnabled} />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border bg-muted/20 p-4">
                  <div className="flex items-center gap-2 font-medium">
                    <Users className="size-4 text-muted-foreground" />
                    Connection scope
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">{templateScopeDetail(selectedTemplate)}</p>
                </div>
                <div className="rounded-lg border bg-muted/20 p-4">
                  <div className="flex items-center gap-2 font-medium">
                    <ShieldCheck className="size-4 text-muted-foreground" />
                    Approval rules
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Connected tools are available by default. No approval rules or saved inputs are added unless you choose them.
                  </p>
                </div>
              </div>

              {templateApprovalPolicyCount(selectedTemplate) > 0 && (
                <details className="rounded-lg border p-4">
                  <summary className="cursor-pointer text-sm font-medium">Advanced: template approval rules</summary>
                  <div className="my-4 flex items-center justify-between gap-4">
                    <div><Label htmlFor="template-policies">Add template approval rules</Label><p className="mt-1 text-sm text-muted-foreground">These optional rules pause selected actions for review. Leave off to start with all connected tools available.</p></div>
                    <Switch id="template-policies" disabled={!canManage && !createApprovalPolicies} checked={createApprovalPolicies} onCheckedChange={value => { if (!value || canManage) setCreateApprovalPolicies(value) }} />
                  </div>
                  {!canManage && <p className="mb-4 text-sm text-muted-foreground">A project owner or admin can add these optional rules.</p>}
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <Label>Included rules</Label>
                    <Badge variant="secondary">{templateApprovalPolicyCount(selectedTemplate)} rules</Badge>
                  </div>
                  <div className="grid gap-2">
                    {selectedTemplate.approvalPolicies?.map(policy => (
                      <div key={policy.name} className="rounded-lg border px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-medium">{policy.name}</span>
                          <Badge variant="outline" className="text-[10px]">{policySourcesLabel(policy.sources)}</Badge>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{policy.description}</p>
                      </div>
                    ))}
                  </div>
                </details>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <Label>Workspace integrations</Label>
                  <Badge variant="secondary">{selectedTemplate.integrations.length} apps</Badge>
                </div>
                <div className="grid max-h-72 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                  {selectedTemplate.integrations.map(integration => (
                    <div key={integration.alias} className="rounded-lg border px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <IntegrationLogo integration={integration} className="size-7" />
                          <span className="truncate text-sm font-medium">{integration.displayName}</span>
                        </span>
                        <Badge variant="outline" className="shrink-0 text-[10px]">{connectionStrategyLabel(integration.connectionStrategy)}</Badge>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{integration.reason}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border bg-muted/30 p-3 text-sm">
                <div className="font-medium">After creation</div>
                <div className="mt-2 grid gap-2 text-muted-foreground sm:grid-cols-3">
                  <span>Connect required end-user accounts.</span>
                  <span>{createApprovalPolicies ? 'Review your selected approval rules.' : 'Use connected tools with no extra approval rules.'}</span>
                  <span>Test the workspace in Playground.</span>
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setTemplateStep('preview')} disabled={applying}>
                Back to preview
              </Button>
              <Button onClick={applyTemplate} disabled={applying || !workspaceName.trim()}>
                {applying ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Zap className="mr-2 size-4" />}
                Create workspace
              </Button>
            </DialogFooter>
              </>
            )}
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}

function TemplatePreview({ template, onConfigure, onClose }: {
  template: SetupTemplate
  onConfigure: () => void
  onClose: () => void
}) {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-y py-3 text-sm">
        <span>{template.integrations.length} apps and tools</span>
        <span>{templateScopeSummary(template)}</span>
        <span>{templateApprovalPolicyCount(template) > 0 ? `${templateApprovalPolicyCount(template)} Human Gates policies` : 'Add Human Gates after setup'}</span>
      </div>

      {(template.examples ?? []).length > 0 && (
        <section aria-label="Example tasks" className="space-y-3">
          <h3 className="text-sm font-semibold">Start with a task</h3>
          <p className="text-sm text-muted-foreground">Sample requests to try in your agent client after connecting the relevant apps.</p>
          {template.examples?.map(example => <ExampleTask key={example.title} example={example} template={template} />)}
        </section>
      )}

      <section aria-label="Included apps">
        <h3 className="mb-3 text-sm font-semibold">Apps and tools included</h3>
        <div className="flex flex-wrap gap-x-5 gap-y-3">
          {template.integrations.map(integration => (
            <span key={integration.alias} className="flex items-center gap-2 text-sm">
              <IntegrationLogo integration={integration} className="size-6" />
              {integration.displayName}
            </span>
          ))}
        </div>
      </section>

      <section aria-label="Setup steps" className="space-y-3 border-t pt-4">
        <h3 className="text-sm font-semibold">From template to first task</h3>
        <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
          <li>Create the workspace with its app aliases and access controls. No actions run during setup.</li>
          <li>Connect the accounts needed for your first task. Other apps can be connected later.</li>
          <li>Add the MCP endpoint to your agent client, or use the workspace through the API or SDK. Review actions and Human Gates before allowing changes.</li>
        </ol>
      </section>

      <DialogFooter className="gap-2 sm:justify-between">
        <div className="flex items-center gap-1 text-sm text-muted-foreground">
          Share this template
          <CopyButton value={`${window.location.origin}/templates${templateCatalogSearch('', { templateId: template.id })}`} label="Copy template link" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button onClick={onConfigure}>Configure workspace <ArrowRight className="ml-2 size-4" /></Button>
        </div>
      </DialogFooter>
    </div>
  )
}

function ExampleTask({ example, template }: {
  example: NonNullable<SetupTemplate['examples']>[number]
  template: SetupTemplate
}) {
  const apps = template.integrations.filter(integration => example.integrationAliases.includes(integration.alias))
  return (
    <div className="rounded-lg bg-muted/40 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">{example.title}</p>
          <p className="mt-1 text-xs text-muted-foreground">{apps.map(app => app.displayName).join(' · ')}</p>
        </div>
        <CopyButton value={example.prompt} label={`Copy request: ${example.title}`} />
      </div>
      <p className="mt-3 text-sm leading-relaxed">{example.prompt}</p>
      <p className="mt-3 text-sm text-muted-foreground">Expected output: {example.outcome}</p>
    </div>
  )
}

function AppliedTemplateSuccess({
  result,
  onConnect,
  onOpen,
  onClose,
}: {
  result: AppliedSetupTemplate
  onConnect: () => void
  onOpen: () => void
  onClose: () => void
}) {
  const creatorLabel = result.creatorEndUser?.email
    || result.creatorEndUser?.displayName
    || result.creatorEndUser?.externalId
    || 'Your dashboard user'
  const serverSummary = result.mcpServer
    ? [
        `The MCP Workspace ${result.mcpServer.endUserAccess === 'restricted' ? (result.mcpServer.allowWorkspaceMembers ? 'admits members and added end users' : 'admits added end users') : 'allows signed-in end users to join'}`,
        result.mcpServer.settings?.mcpApp?.enabled === true ? 'the MCP App is enabled' : 'the MCP App is off',
      ].join(' and ') + '.'
    : 'The MCP Workspace endpoint is unavailable. Refresh the workspace to check its status.'

  return (
    <div className="space-y-4">
      <div className="rounded-lg border bg-muted/20 p-4">
        <div className="flex items-start gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Check className="size-4" />
          </div>
          <div>
            <p className="text-sm font-medium">Template workspace created</p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              {result.integrations.length} integrations were added to {result.workspace.name}. {serverSummary}
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Metric label="Workspace" value={result.workspace.name} />
        <Metric label="Apps" value={String(result.integrations.length)} />
        <Metric label="Creator" value={creatorLabel} />
      </div>

      <div className="rounded-lg border bg-primary/5 p-4">
        <p className="text-sm font-medium">Connect the apps for your first task</p>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          {result.creatorEndUser
            ? 'Connect your accounts to the end user created for you. Your credentials stay scoped to that user. Other apps can be connected later.'
            : 'Choose or add an end user in the connection dialog, then connect the accounts for your task. Review connection scope before using shared workspace credentials.'}
        </p>
      </div>

      {result.template.examples?.[0] && (
        <section aria-label="First task" className="space-y-2">
          <p className="text-sm font-medium">Keep a starter request for your agent</p>
          <p className="text-sm text-muted-foreground">Connect the listed apps, open this workspace in your agent client, and paste the request. Creating this workspace has not run it.</p>
          <ExampleTask example={result.template.examples[0]} template={result.template} />
        </section>
      )}

      <DialogFooter className="gap-2 sm:justify-between">
        <Button variant="ghost" onClick={onClose}>Done</Button>
        <Button variant="outline" onClick={onOpen}>
          <Server className="mr-2 size-4" /> Open MCP Workspace
        </Button>
        <Button onClick={onConnect}>
          <Zap className="mr-2 size-4" /> Connect apps
        </Button>
      </DialogFooter>
    </div>
  )
}

function templateApprovalPolicyCount(template: SetupTemplate) {
  return template.approvalPolicies?.length ?? 0
}

function templateUsesWorkspaceFallback(template: SetupTemplate) {
  return template.integrations.some(integration => integration.connectionStrategy === 'per_user_with_fallback')
}

function templateUsesEndUserOnly(template: SetupTemplate) {
  return template.integrations.every(integration => integration.connectionStrategy === 'per_user')
}

function templateScopeSummary(template: SetupTemplate) {
  if (templateUsesWorkspaceFallback(template)) return 'Workspace fallback'
  if (templateUsesEndUserOnly(template)) return 'Per-user access'
  return 'Mixed scope'
}

function templateScopeDetail(template: SetupTemplate) {
  if (templateUsesWorkspaceFallback(template)) {
    return 'Some integrations can use a workspace fallback after an org-level account is attached. End-user credentials still take precedence when present.'
  }
  if (templateUsesEndUserOnly(template)) {
    return 'Connected accounts use end-user scope by default. This template does not create shared workspace credentials.'
  }
  return 'This template mixes connection strategies. Review each integration before exposing the workspace to end users.'
}

function connectionStrategyLabel(strategy: SetupTemplate['integrations'][number]['connectionStrategy']) {
  if (strategy === 'fixed') return 'fixed'
  if (strategy === 'per_user_with_fallback') return 'fallback'
  return 'per-user'
}

function policySourcesLabel(sources: string[]) {
  const mcp = sources.some(source => source === 'mcp_tools' || source === 'mcp_code')
  const api = sources.some(source => source === 'rest' || source === 'sdk')
  const playground = sources.includes('playground')
  if (mcp && api && playground) return 'MCP + API + Playground'
  if (mcp && playground) return 'MCP + Playground'
  if (mcp && api) return 'MCP + API'
  if (mcp) return 'MCP'
  if (api) return 'API + SDK'
  if (playground) return 'Playground'
  return sources.join(', ')
}

function TemplateCard({ template, onUse }: { template: SetupTemplate; onUse: () => void }) {
  const Icon = iconMap[template.icon] ?? Sparkles
  const gateCount = templateApprovalPolicyCount(template)

  return (
    <Card className="h-full overflow-hidden transition-colors hover:border-foreground/20 hover:bg-muted/20">
      <CardContent className="flex h-full flex-col p-5">
        <div className="flex items-start gap-4">
          <div className="rounded-lg border bg-background p-2 text-muted-foreground">
            <Icon className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold">{template.name}</h2>
              <Badge variant="secondary">{template.category}</Badge>
              {gateCount > 0 && <Badge>Human Gates</Badge>}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{template.summary}</p>
          </div>
        </div>

        <TemplateLogoStack integrations={template.integrations} />

        <div className="mt-4 flex-1 space-y-2">
          <p className="text-sm font-medium">{template.examples?.[0]?.title ?? template.highlights[0]}</p>
          <p className="text-sm leading-relaxed text-muted-foreground">{template.examples?.[0]?.outcome ?? template.highlights[1]}</p>
          {template.highlights.slice(0, 2).map(highlight => (
            <div key={highlight} className="flex items-center gap-2 text-sm text-muted-foreground">
              <Check className="size-3.5 shrink-0 text-primary" />
              <span>{highlight}</span>
            </div>
          ))}
        </div>

        <div className="mt-5 flex items-center justify-between gap-3">
          <div className="min-w-0 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">For: </span>
            <span>{template.audience}</span>
          </div>
          <Button onClick={onUse} className="shrink-0" aria-label={`Preview ${template.name}`}>
            Preview
            <ArrowRight className="ml-2 size-4" />
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function TemplateLogoStack({ integrations }: { integrations: SetupTemplate['integrations'] }) {
  return (
    <div className="mt-4 flex items-center justify-between gap-3 rounded-md border bg-muted/20 px-3 py-2">
      <IntegrationLogoStack
        integrations={integrations}
        max={8}
        showSummary
        summaryClassName="ml-3"
        tooltipLabel="Apps included in this template"
      />
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-md bg-muted/50 px-3 py-2">
      <div className="text-[11px] uppercase text-muted-foreground">{label}</div>
      <div className="mt-0.5 truncate font-medium" title={value}>{value}</div>
    </div>
  )
}

function TemplateSkeleton() {
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {Array.from({ length: 6 }).map((_, index) => (
        <Card key={index}>
          <CardContent className="p-5">
            <div className="flex gap-4">
              <Skeleton className="size-10 rounded-lg" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-5 w-44" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
              <Skeleton className="h-14" />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
