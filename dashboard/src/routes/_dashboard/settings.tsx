import { useDashboardExperience } from '@/lib/dashboard-experience'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useState, useCallback, useRef } from 'react'
import { Plus, Trash2, Settings as SettingsIcon, Lock, KeyRound, ShieldCheck, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from '@/components/ui/tooltip'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmailPreferences } from '@/components/email-preferences'
import { PageHeader } from '@/components/page-header'
import { CopyButton } from '@/components/copy-button'
import { IntegrationPicker } from '@/components/integration-picker'
import {
  api, type OrgFull, type OAuthApp, type CustomOAuthAppsQuota, type WebhookSecret, type Integration, type IntegrationSummary, ApiError,
} from '@/lib/api'
import { toast } from 'sonner'
import { formatDate } from '@/lib/utils'
import { cn } from '@/lib/utils'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'

export const Route = createFileRoute('/_dashboard/settings')({
  component: SettingsPage,
})

type Tab = 'general' | 'oauth-apps' | 'webhook-secrets' | 'emails'

const SETTINGS_PLAN_CACHE_KEY = 'settings:plan'
const SETTINGS_GENERAL_CACHE_KEY = 'settings:general'
const SETTINGS_OAUTH_APPS_CACHE_KEY = 'settings:oauth-apps'
const SETTINGS_WEBHOOK_SECRETS_CACHE_KEY = 'settings:webhook-secrets'

interface SettingsPlanSnapshot {
  currentPlan: string
  billingEnabled: boolean
}

interface SettingsGeneralSnapshot {
  org: OrgFull | null
}

interface SettingsOAuthAppsSnapshot {
  apps: OAuthApp[]
  quota: CustomOAuthAppsQuota | null
  integrationList: IntegrationSummary[]
}

interface SettingsWebhookSecretsSnapshot {
  secrets: WebhookSecret[]
  integrationList: Integration[]
}

function tabFromUrl(): Tab {
  if (typeof window === 'undefined') return 'general'
  const raw = new URL(window.location.href).searchParams.get('tab')
  return raw === 'emails' || raw === 'oauth-apps' || raw === 'webhook-secrets' ? raw : 'general'
}

function searchParamFromUrl(name: string) {
  if (typeof window === 'undefined') return ''
  return new URL(window.location.href).searchParams.get(name) || ''
}

function safeInternalReturnTo(raw: string) {
  return raw.startsWith('/') && !raw.startsWith('//') ? raw : ''
}

function SettingsPage() {
  const { mode } = useDashboardExperience()
  const [tab, setTab] = useState<Tab>(() => tabFromUrl())
  const [oauthIntegrationName] = useState(() => searchParamFromUrl('oauthIntegration'))
  const [oauthReturnTo] = useState(() => safeInternalReturnTo(searchParamFromUrl('returnTo')))
  const cachedPlan = useRef(readDashboardRouteCache<SettingsPlanSnapshot>(SETTINGS_PLAN_CACHE_KEY)).current
  const [currentPlan, setCurrentPlan] = useState<string>(() => cachedPlan?.currentPlan ?? 'free')
  const [billingEnabled, setBillingEnabled] = useState(() => cachedPlan?.billingEnabled ?? true)

  useEffect(() => {
    api.billing.plan()
      .then(data => {
        const snapshot: SettingsPlanSnapshot = {
          currentPlan: data.plan,
          billingEnabled: data.billingEnabled,
        }
        writeDashboardRouteCache(SETTINGS_PLAN_CACHE_KEY, snapshot)
        setCurrentPlan(snapshot.currentPlan)
        setBillingEnabled(snapshot.billingEnabled)
      })
      .catch(() => {})
  }, [])

  const oauthAppsLocked = billingEnabled && (currentPlan === 'free' || currentPlan === 'pro')

  useEffect(() => {
    const syncFromUrl = () => setTab(tabFromUrl())
    window.addEventListener('popstate', syncFromUrl)
    return () => window.removeEventListener('popstate', syncFromUrl)
  }, [])

  const selectTab = (nextTab: Tab) => {
    setTab(nextTab)
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (nextTab === 'general') url.searchParams.delete('tab')
    else url.searchParams.set('tab', nextTab)
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }

  const tabs: { value: Tab; label: string }[] = [
    { value: 'general', label: 'General' },
    { value: 'emails', label: 'Your emails' },
    { value: 'oauth-apps', label: 'OAuth Apps' },
    { value: 'webhook-secrets', label: 'Webhook Secrets' },
  ]

  return (
    <div>
      <PageHeader title="Settings" description="Manage your project and account preferences" icon={SettingsIcon} />

      <div className="flex gap-1 overflow-x-auto whitespace-nowrap border-b mb-6">
        {tabs.filter(t => mode === 'platform' || ['general', 'emails', tab].includes(t.value)).map(t => (
          <button
            key={t.value}
            onClick={() => selectTab(t.value)}
            className={cn(
              'px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors',
              tab === t.value
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground hover:border-border',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {mode === 'my-ai' && <details className="mb-6 rounded-lg border p-4"><summary className="cursor-pointer text-sm text-muted-foreground">Advanced developer settings</summary><div className="mt-3 flex flex-wrap gap-2"><Button variant="outline" onClick={() => selectTab('oauth-apps')}>OAuth apps</Button><Button variant="outline" onClick={() => selectTab('webhook-secrets')}>Webhook secrets</Button></div></details>}
      {tab === 'general' && <GeneralTab />}
      {tab === 'emails' && <EmailPreferences />}
      {tab === 'oauth-apps' && (
        <OAuthAppsTab
          locked={oauthAppsLocked}
          currentPlan={currentPlan}
          initialIntegrationName={oauthIntegrationName}
          returnTo={oauthReturnTo}
        />
      )}
      {tab === 'webhook-secrets' && <WebhookSecretsTab />}
    </div>
  )
}

// ── General Tab ───────────────────────────────────────────────────────

function GeneralTab() {
  const cachedSnapshot = useRef(readDashboardRouteCache<SettingsGeneralSnapshot>(SETTINGS_GENERAL_CACHE_KEY)).current
  const [org, setOrg] = useState<OrgFull | null>(() => cachedSnapshot?.org ?? null)
  const [name, setName] = useState(() => cachedSnapshot?.org?.name ?? '')
  const [slug, setSlug] = useState(() => cachedSnapshot?.org?.slug ?? '')
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!readDashboardRouteCache<SettingsGeneralSnapshot>(SETTINGS_GENERAL_CACHE_KEY)) {
      setLoading(true)
    }
    api.auth.me()
      .then(data => {
        if (data.activeOrg) {
          return api.orgs.get(data.activeOrg.id)
        }
        return null
      })
      .then(data => {
        const snapshot: SettingsGeneralSnapshot = { org: data?.org ?? null }
        writeDashboardRouteCache(SETTINGS_GENERAL_CACHE_KEY, snapshot)
        setOrg(snapshot.org)
        setName(snapshot.org?.name ?? '')
        setSlug(snapshot.org?.slug ?? '')
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!org) return
    setSaving(true)
    try {
      const data = await api.orgs.update(org.id, { name, slug })
      setOrg(data.org)
      writeDashboardRouteCache(SETTINGS_GENERAL_CACHE_KEY, { org: data.org })
      toast.success('Settings saved')
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to save settings')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <Skeleton className="h-64 max-w-lg" />
  }

  return (
    <div className="space-y-6">
      <Card className="max-w-lg">
        <CardHeader>
          <CardTitle>Project</CardTitle>
          <CardDescription>Update your project name and slug</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            {org && (
              <div className="space-y-2">
                <Label>Project ID</Label>
                <div className="flex items-center gap-2">
                  <code className="text-xs bg-muted rounded px-2 py-1.5 flex-1 truncate border">
                    {org.id}
                  </code>
                  <CopyButton value={org.id} />
                </div>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="org-name">Project Name</Label>
              <Input
                id="org-name"
                value={name}
                onChange={e => setName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="org-slug">URL Slug</Label>
              <Input
                id="org-slug"
                value={slug}
                onChange={e => setSlug(e.target.value)}
                pattern="^[a-z0-9](?:[a-z0-9]|-)*$"
                required
              />
            </div>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Separator />

      <Card className="max-w-lg border-destructive/50">
        <CardHeader>
          <CardTitle className="text-destructive">Danger Zone</CardTitle>
          <CardDescription>
            Irreversible actions for your project
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground mb-3">
            Deleting your project will permanently remove all data including connections,
            workspaces, MCP servers, and API keys.
          </p>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0}>
                  <Button variant="destructive" disabled>
                    Delete Project
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>
                <p>Only the project owner can delete the project.</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </CardContent>
      </Card>
    </div>
  )
}

// ── OAuth Apps Tab ────────────────────────────────────────────────────

function OAuthAppsTab({
  locked, currentPlan, initialIntegrationName, returnTo,
}: {
  locked: boolean
  currentPlan: string
  initialIntegrationName?: string
  returnTo?: string
}) {
  const cachedSnapshot = useRef(readDashboardRouteCache<SettingsOAuthAppsSnapshot>(SETTINGS_OAUTH_APPS_CACHE_KEY)).current
  const [apps, setApps] = useState<OAuthApp[]>(() => cachedSnapshot?.apps ?? [])
  const [quota, setQuota] = useState<CustomOAuthAppsQuota | null>(() => cachedSnapshot?.quota ?? null)
  const [integrationList, setIntegrationList] = useState<IntegrationSummary[]>(() => cachedSnapshot?.integrationList ?? [])
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [createOpen, setCreateOpen] = useState(false)
  const [handoffOpened, setHandoffOpened] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const integrationMap = new Map(integrationList.map(p => [p.name, p]))

  const load = useCallback(() => {
    if (!readDashboardRouteCache<SettingsOAuthAppsSnapshot>(SETTINGS_OAUTH_APPS_CACHE_KEY)) {
      setLoading(true)
    }
    Promise.all([
      api.oauthApps.list(),
      api.integrations.summaries(),
    ])
      .then(([appData, integrationData]) => {
        const snapshot: SettingsOAuthAppsSnapshot = {
          apps: appData.apps,
          quota: appData.customOAuthApps || null,
          integrationList: integrationData.integrations,
        }
        writeDashboardRouteCache(SETTINGS_OAUTH_APPS_CACHE_KEY, snapshot)
        setApps(snapshot.apps)
        setQuota(snapshot.quota)
        setIntegrationList(snapshot.integrationList)
      })
      .catch(() => toast.error('Failed to load OAuth apps'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleDelete = async () => {
    if (!deleteId) return
    setDeleting(true)
    try {
      await api.oauthApps.delete(deleteId)
      const nextApps = apps.filter(a => a.id !== deleteId)
      setApps(nextApps)
      writeDashboardRouteCache(SETTINGS_OAUTH_APPS_CACHE_KEY, { apps: nextApps, quota, integrationList })
      toast.success('OAuth app deleted')
    } catch {
      toast.error('Failed to delete OAuth app')
    } finally {
      setDeleting(false)
      setDeleteId(null)
    }
  }

  const orgApps = apps.filter(a => !a.isPlatform)
  const quotaLimitLabel = quota?.limit === null ? 'unlimited' : String(quota?.limit ?? (locked ? 0 : 'unlimited'))
  const canCreateTenantApp = !locked && (quota?.canCreateMore ?? true)

  useEffect(() => {
    if (!initialIntegrationName || loading || !canCreateTenantApp || handoffOpened) return
    setCreateOpen(true)
    setHandoffOpened(true)
  }, [initialIntegrationName, loading, canCreateTenantApp, handoffOpened])

  return (
    <div className="space-y-6">
      {initialIntegrationName && (
        <Alert className="border-amber-500/30 bg-amber-500/10">
          <KeyRound className="size-4" />
          <AlertTitle>Register OAuth for this connection</AlertTitle>
          <AlertDescription>
            {canCreateTenantApp
              ? 'This provider needs tenant-owned OAuth credentials before new connections can be created. The registration dialog is preselected for the provider you were connecting.'
              : `Custom OAuth apps require Team plan or above. Current plan: ${currentPlan}.`}
          </AlertDescription>
        </Alert>
      )}
      <Alert className="border-primary/20 bg-primary/5">
        <ShieldCheck className="size-4" />
        <AlertTitle>Your OAuth apps</AlertTitle>
        <AlertDescription>
          Team, Scale, and Enterprise projects can register tenant-owned OAuth apps for branded consent screens, provider-specific approvals, quota isolation, or custom scopes. Select a custom OAuth app on a workspace integration or connect flow when you want to use it; Weavz-managed OAuth remains the default where available.
        </AlertDescription>
      </Alert>

      {/* Org apps */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">Your OAuth Apps</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Tenant-owned OAuth credentials for your project · {orgApps.length}/{quotaLimitLabel}
            </p>
          </div>
          {!canCreateTenantApp ? (
            <Button asChild variant="outline" size="sm">
              <Link to="/billing">
                <Lock className="mr-2 size-3.5" /> {locked ? 'Upgrade for OAuth apps' : 'OAuth app limit reached'}
              </Link>
            </Button>
          ) : (
            <RegisterOAuthAppDialog
              integrations={integrationList}
              initialIntegrationName={initialIntegrationName}
              returnTo={returnTo}
              open={createOpen}
              onOpenChange={setCreateOpen}
              onCreated={load}
            />
          )}
        </div>

        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 2 }).map((_, i) => (
              <Skeleton key={i} className="h-16 w-full" />
            ))}
          </div>
        ) : orgApps.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground text-sm border border-dashed rounded-lg">
            {locked ? (
              <>
                <Lock className="mx-auto mb-2 size-5 text-muted-foreground/70" />
                <p className="font-medium text-foreground">OAuth apps are available on Team and above</p>
                <p className="mt-1">Current plan: {currentPlan}. Upgrade to register tenant-owned credentials for your project.</p>
              </>
            ) : (
              <>No OAuth apps yet. Register one to enable providers that require tenant-owned credentials or custom scopes.</>
            )}
          </div>
        ) : (
          <div className="border rounded-lg overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Integration</TableHead>
                  <TableHead>Client ID</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="w-10"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orgApps.map(app => {
                  const integ = integrationMap.get(app.integrationName)
                  return (
                    <TableRow key={app.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {integ?.logoUrl ? (
                            <img src={integ.logoUrl} alt="" className="size-6 rounded object-contain border border-border/50 p-0.5" />
                          ) : null}
                          <div className="flex flex-col">
                            <span className="font-medium text-sm">
                              {app.displayName || integ?.displayName || app.integrationName}
                            </span>
                            {app.displayName && (
                              <span className="text-xs text-muted-foreground">{integ?.displayName || app.integrationName}</span>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <code className="text-xs">{app.clientId.slice(0, 20)}...</code>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {formatDate(app.createdAt)}
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7 text-destructive hover:text-destructive"
                          onClick={() => setDeleteId(app.id)}
                          aria-label="Delete"
                        >
                          <Trash2 className="size-3" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <Dialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete OAuth App</DialogTitle>
            <DialogDescription>
              This will remove the OAuth credentials. Existing connections using this app may stop working.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteId(null)} disabled={deleting}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ── Register OAuth App Dialog ─────────────────────────────────────────

type OAuthStep = 'integration' | 'credentials'

function connectCallbackUrl() {
  const base = import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : '')
  return `${base.replace(/\/$/, '')}/api/v1/connect/oauth-callback`
}

function parseExtraParams(text: string): Record<string, string> | undefined {
  const params: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const separator = trimmed.indexOf('=')
    if (separator <= 0) {
      throw new Error('Additional auth parameters must use key=value format')
    }
    const key = trimmed.slice(0, separator).trim()
    const value = trimmed.slice(separator + 1).trim()
    if (!key || !value) throw new Error('Additional auth parameters must use key=value format')
    params[key] = value
  }
  return Object.keys(params).length > 0 ? params : undefined
}

function RegisterOAuthAppDialog({
  integrations, initialIntegrationName, returnTo, open, onOpenChange, onCreated,
}: {
  integrations: IntegrationSummary[]
  initialIntegrationName?: string
  returnTo?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}) {
  const [step, setStep] = useState<OAuthStep>('integration')
  const [integrationSearch, setIntegrationSearch] = useState('')
  const [selectedIntegration, setSelectedIntegration] = useState<IntegrationSummary | null>(null)
  const [appName, setAppName] = useState('')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [scope, setScope] = useState('')
  const [authUrl, setAuthUrl] = useState('')
  const [tokenUrl, setTokenUrl] = useState('')
  const [extraParams, setExtraParams] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const redirectUri = connectCallbackUrl()

  useEffect(() => {
    if (open) {
      const initialIntegration = initialIntegrationName
        ? integrations.find(integration => integration.name === initialIntegrationName && integration.auth?.type?.includes('OAUTH2'))
        : null
      setStep('integration')
      setSelectedIntegration(initialIntegration || null)
      setAppName('')
      setClientId('')
      setClientSecret('')
      setScope('')
      setAuthUrl('')
      setTokenUrl('')
      setExtraParams('')
      setAdvancedOpen(false)
      setIntegrationSearch(initialIntegrationName || '')
      if (initialIntegration) setStep('credentials')
    }
  }, [open, integrations, initialIntegrationName])

  const selectIntegration = (integ: IntegrationSummary) => {
    setSelectedIntegration(integ)
    setStep('credentials')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedIntegration) return
    setSubmitting(true)
    try {
      const parsedExtraParams = parseExtraParams(extraParams)
      await api.oauthApps.create({
        integrationName: selectedIntegration.name,
        displayName: appName || undefined,
        clientId,
        clientSecret,
        scope: scope.trim() || undefined,
        authUrl: authUrl.trim() || undefined,
        tokenUrl: tokenUrl.trim() || undefined,
        extraParams: parsedExtraParams,
      })
      toast.success('OAuth app registered')
      onOpenChange(false)
      onCreated()
      if (returnTo && typeof window !== 'undefined') {
        window.location.href = returnTo
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to register OAuth app')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm"><Plus className="mr-2 size-4" /> Register OAuth App</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[min(680px,calc(100svh-2rem))] overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-5 pb-3 pt-5">
          <DialogTitle>
            {step === 'integration' ? 'Select Integration' : `Register ${selectedIntegration?.displayName} OAuth`}
          </DialogTitle>
          <DialogDescription>
            {step === 'integration'
              ? 'Choose an OAuth2 integration to register credentials for'
              : 'Enter the OAuth client credentials from your provider'}
          </DialogDescription>
        </DialogHeader>

        {step === 'integration' ? (
          <div className="overflow-y-auto px-5 py-4">
            <IntegrationPicker
              integrations={integrations}
              search={integrationSearch}
              onSearchChange={setIntegrationSearch}
              onSelect={selectIntegration}
              filterFn={p => p.auth?.type?.includes('OAUTH2') === true}
            />
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="contents">
            <div className="max-h-[calc(100svh-15rem)] space-y-4 overflow-y-auto px-5 py-4">
              <div className="rounded-md border bg-muted/20 p-3">
                <div className="flex items-start gap-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-md border bg-background">
                    <KeyRound className="size-4 text-muted-foreground" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">Redirect URI</p>
                    <div className="mt-2 flex min-w-0 items-center gap-2 rounded-md border bg-background px-2 py-1.5">
                      <code className="min-w-0 flex-1 truncate text-xs">{redirectUri}</code>
                      <CopyButton value={redirectUri} />
                    </div>
                  </div>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="oauth-app-name">App Name</Label>
                <Input
                  id="oauth-app-name"
                  value={appName}
                  onChange={e => setAppName(e.target.value)}
                  placeholder={`My ${selectedIntegration?.displayName} App`}
                />
                <p className="text-xs text-muted-foreground">
                  Optional label to identify this app when creating connections
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="oauth-client-id">Client ID</Label>
                <Input
                  id="oauth-client-id"
                  value={clientId}
                  onChange={e => setClientId(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="oauth-client-secret">Client Secret</Label>
                <Input
                  id="oauth-client-secret"
                  type="password"
                  value={clientSecret}
                  onChange={e => setClientSecret(e.target.value)}
                  required
                />
              </div>
              <div className="rounded-md border bg-muted/20">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen(prev => !prev)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
                >
                  <span>
                    <span className="block text-sm font-medium">Provider settings</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      Override scopes or endpoints when the provider app requires it.
                    </span>
                  </span>
                  <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', advancedOpen && 'rotate-180')} />
                </button>
                {advancedOpen && (
                  <div className="space-y-3 border-t p-3">
                    <div className="space-y-2">
                      <Label htmlFor="oauth-scope">Scopes</Label>
                      <Input
                        id="oauth-scope"
                        value={scope}
                        onChange={e => setScope(e.target.value)}
                        placeholder="space separated scopes"
                      />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor="oauth-auth-url">Authorization URL</Label>
                        <Input
                          id="oauth-auth-url"
                          value={authUrl}
                          onChange={e => setAuthUrl(e.target.value)}
                          placeholder="https://provider.com/oauth/authorize"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="oauth-token-url">Token URL</Label>
                        <Input
                          id="oauth-token-url"
                          value={tokenUrl}
                          onChange={e => setTokenUrl(e.target.value)}
                          placeholder="https://provider.com/oauth/token"
                        />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="oauth-extra-params">Additional auth parameters</Label>
                      <Textarea
                        id="oauth-extra-params"
                        value={extraParams}
                        onChange={e => setExtraParams(e.target.value)}
                        placeholder={'access_type=offline\nprompt=consent'}
                        rows={3}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
            <DialogFooter className="border-t bg-background px-5 py-4">
              <Button type="button" variant="outline" onClick={() => setStep('integration')}>
                Back
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Registering...' : 'Register'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ── Webhook Secrets Tab ───────────────────────────────────────────────

function WebhookSecretsTab() {
  const cachedSnapshot = useRef(readDashboardRouteCache<SettingsWebhookSecretsSnapshot>(SETTINGS_WEBHOOK_SECRETS_CACHE_KEY)).current
  const [secrets, setSecrets] = useState<WebhookSecret[]>(() => cachedSnapshot?.secrets ?? [])
  const [integrationList, setIntegrationList] = useState<Integration[]>(() => cachedSnapshot?.integrationList ?? [])
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [createOpen, setCreateOpen] = useState(false)
  const [deleteItem, setDeleteItem] = useState<WebhookSecret | null>(null)
  const [deletingSecret, setDeletingSecret] = useState(false)

  const integrationMap = new Map(integrationList.map(p => [p.name, p]))

  const load = useCallback(() => {
    if (!readDashboardRouteCache<SettingsWebhookSecretsSnapshot>(SETTINGS_WEBHOOK_SECRETS_CACHE_KEY)) {
      setLoading(true)
    }
    Promise.all([
      api.webhookSecrets.list(),
      api.integrations.list(),
    ])
      .then(([secretData, integrationData]) => {
        const snapshot: SettingsWebhookSecretsSnapshot = {
          secrets: secretData.secrets,
          integrationList: integrationData.integrations,
        }
        writeDashboardRouteCache(SETTINGS_WEBHOOK_SECRETS_CACHE_KEY, snapshot)
        setSecrets(snapshot.secrets)
        setIntegrationList(snapshot.integrationList)
      })
      .catch(() => toast.error('Failed to load webhook secrets'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => { load() }, [load])

  const handleDelete = async () => {
    if (!deleteItem) return
    setDeletingSecret(true)
    try {
      await api.webhookSecrets.delete(deleteItem.integrationName)
      const nextSecrets = secrets.filter(s => s.integrationName !== deleteItem.integrationName)
      setSecrets(nextSecrets)
      writeDashboardRouteCache(SETTINGS_WEBHOOK_SECRETS_CACHE_KEY, { secrets: nextSecrets, integrationList })
      toast.success('Webhook secret deleted')
    } catch {
      toast.error('Failed to delete webhook secret')
    } finally {
      setDeletingSecret(false)
      setDeleteItem(null)
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-lg font-semibold">Webhook Secrets</h2>
          <p className="text-sm text-muted-foreground">Signing secrets for verifying incoming webhooks</p>
        </div>
        <AddWebhookSecretDialog
          integrations={integrationList}
          open={createOpen}
          onOpenChange={setCreateOpen}
          onCreated={load}
        />
      </div>

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : secrets.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground text-sm">
          No webhook secrets configured. Add one to enable webhook signature verification.
        </div>
      ) : (
        <div className="border rounded-lg overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Integration</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="w-10"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {secrets.map(secret => {
                const integ = integrationMap.get(secret.integrationName)
                return (
                  <TableRow key={secret.integrationName}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {integ?.logoUrl ? (
                          <img
                            src={integ.logoUrl}
                            alt=""
                            className="size-6 rounded object-contain border border-border/50 p-0.5"
                            onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                          />
                        ) : null}
                        <span className="font-medium text-sm">{integ?.displayName || secret.integrationName}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {formatDate(secret.createdAt)}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7 text-destructive hover:text-destructive"
                        onClick={() => setDeleteItem(secret)}
                        aria-label="Delete"
                      >
                        <Trash2 className="size-3" />
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={!!deleteItem} onOpenChange={() => setDeleteItem(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Webhook Secret</DialogTitle>
            <DialogDescription>
              Webhook signature verification for this integration will stop working.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteItem(null)} disabled={deletingSecret}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deletingSecret}>
              {deletingSecret ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// ── Add Webhook Secret Dialog ─────────────────────────────────────────

type WebhookStep = 'integration' | 'secret'

function AddWebhookSecretDialog({
  integrations, open, onOpenChange, onCreated,
}: {
  integrations: Integration[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}) {
  const [step, setStep] = useState<WebhookStep>('integration')
  const [integrationSearch, setIntegrationSearch] = useState('')
  const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null)
  const [secret, setSecret] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) {
      setStep('integration')
      setSelectedIntegration(null)
      setSecret('')
      setIntegrationSearch('')
    }
  }, [open])

  const selectIntegration = (integ: Integration) => {
    setSelectedIntegration(integ)
    setStep('secret')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedIntegration) return
    setSubmitting(true)
    try {
      await api.webhookSecrets.create({
        integrationName: selectedIntegration.name,
        secret,
      })
      toast.success('Webhook secret added')
      onOpenChange(false)
      onCreated()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to add webhook secret')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm"><Plus className="mr-2 size-4" /> Add Secret</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {step === 'integration' ? 'Select Integration' : `Add ${selectedIntegration?.displayName} Webhook Secret`}
          </DialogTitle>
          <DialogDescription>
            {step === 'integration'
              ? 'Choose an integration that supports webhooks'
              : 'Enter the signing secret from your provider'}
          </DialogDescription>
        </DialogHeader>

        {step === 'integration' ? (
          <IntegrationPicker
            integrations={integrations}
            search={integrationSearch}
            onSearchChange={setIntegrationSearch}
            onSelect={selectIntegration}
            filterFn={p => p.hasEvents}
          />
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="webhook-secret">Signing Secret</Label>
              <Input
                id="webhook-secret"
                type="password"
                value={secret}
                onChange={e => setSecret(e.target.value)}
                placeholder="Enter the webhook signing secret"
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStep('integration')}>
                Back
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Adding...' : 'Add Secret'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
