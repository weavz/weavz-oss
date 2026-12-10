import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Loader2 } from 'lucide-react'
import { CreateOrganizationDialog } from '@/components/create-organization-dialog'
import { OnboardingAudienceChoice } from '@/components/onboarding-audience-choice'
import { Button } from '@/components/ui/button'
import {
  consumePendingBillingIntent,
  getPostAuthPath,
} from '@/lib/auth-redirects'
import {
  dashboardExperienceIntent,
  dashboardExperienceKey,
  storedDashboardExperience,
  onboardingEntry,
  writeDashboardExperience,
  type DashboardExperience,
} from '@/lib/dashboard-experience'
import { api, ApiError } from '@/lib/api'
import { clearDashboardClientState } from '@/lib/query-client'
import { setActiveWorkspaceId } from '@/lib/workspace-url'
import type { Org } from '@/lib/api'

export const Route = createFileRoute('/_auth/onboarding')({ component: OnboardingPage })

export function OnboardingAccountLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <section role="alert" className="w-full max-w-lg space-y-4 py-16" aria-labelledby="account-check-error-title">
      <div>
        <h1 id="account-check-error-title" className="text-xl font-semibold">We couldn’t verify your account</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">Your setup is paused until we can confirm your project. Check your connection and try again.</p>
      </div>
      <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Try again</button>
    </section>
  )
}

function OnboardingPage() {
  const [mode, setMode] = useState<DashboardExperience | null>(() => dashboardExperienceIntent())
  const [checking, setChecking] = useState(true)
  const [accountError, setAccountError] = useState(false)
  const [accountLoadAttempt, setAccountLoadAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [developerOpen, setDeveloperOpen] = useState(false)
  const [organizations, setOrganizations] = useState<Org[]>([])
  const personalStarted = useRef(false)
  const [organizationId, setOrganizationId] = useState<string | null>(null)
  useEffect(() => {
    setDeveloperOpen(mode === 'platform' && !organizationId)
  }, [mode, organizationId])
  useEffect(() => {
    let cancelled = false
    setChecking(true)
    async function loadAccount() {
      try {
        let me = await api.auth.me()
        if (cancelled) return
        if (!me.activeOrg && me.orgs.length === 1) {
          const userId = me.user.id
          const onlyProjectId = me.orgs[0].id
          await api.auth.setActiveOrg(onlyProjectId)
          clearDashboardClientState()
          me = await api.auth.me()
          if (cancelled) return
          if (me.user.id !== userId || me.activeOrg?.id !== onlyProjectId) throw new Error('Your Project access changed. Try again.')
        }
        const entry = onboardingEntry({
          activeOrganization: Boolean(me.activeOrg),
          organizationCount: me.orgs.length,
          savedPreference: me.activeOrg ? Boolean(storedDashboardExperience(dashboardExperienceKey(me.user.id, me.activeOrg.id))) : false,
        })
        if (entry === 'resume' && me.activeOrg) {
          window.location.assign(getPostAuthPath('/overview'))
          return
        }
        if (entry === 'choose-purpose' && me.activeOrg) {
          setOrganizationId(me.activeOrg.id)
          setMode(null)
        } else if (entry === 'choose-organization') {
          // Make the tenant choice explicit before saving a view preference or
          // calling personal.setup(), which would otherwise choose an org.
          setOrganizations(me.orgs)
          setMode(null)
        } else {
          setMode(dashboardExperienceIntent())
        }
        setChecking(false)
      } catch {
        if (!cancelled) {
          setChecking(false)
          setAccountError(true)
        }
      }
    }
    void loadAccount()
    return () => {
      cancelled = true
    }
  }, [accountLoadAttempt])
  useEffect(() => {
    if (checking || accountError || mode !== 'my-ai' || organizations.length || personalStarted.current) return
    personalStarted.current = true
    void startPersonal()
  }, [checking, accountError, mode, organizations.length])
  function retryAccountLoad() {
    setAccountError(false)
    setChecking(true)
    setAccountLoadAttempt((attempt) => attempt + 1)
  }
  async function finish(mode: DashboardExperience, orgId: string, workspaceId?: string) {
    const me = await api.auth.me()
    if (me.activeOrg?.id !== orgId) throw new Error('Your active project changed. Choose it again before continuing.')
    writeDashboardExperience(dashboardExperienceKey(me.user.id, orgId), mode)
    if (workspaceId) setActiveWorkspaceId(workspaceId)
    clearDashboardClientState()
    const fallback =
      mode === 'my-ai'
        ? '/apps?onboarding=personal'
        : '/overview'
    const path = getPostAuthPath(fallback)
    const url = new URL(path, window.location.origin)
    // Preserve the shared invitation/callback/billing priority. Keep a saved
    // pricing intent pending when a higher-priority flow is resuming.
    if (url.origin === window.location.origin && url.pathname === '/billing')
      consumePendingBillingIntent()
    if (url.origin === window.location.origin && !/^\/(api|oauth|mcp)(\/|$)/.test(url.pathname))
      url.searchParams.set('experience', mode)
    window.location.assign(url.toString())
  }
  async function startPersonal() {
    setBusy(true)
    setError('')
    try {
      const setup = await api.personal.setup()
      await finish('my-ai', setup.orgId, setup.workspaceId)
    } catch (error) {
      if (error instanceof ApiError && error.code === 'PROJECT_SETUP_REQUIRED') {
        try { const me = await api.auth.me(); if (me.activeOrg) { await finish('my-ai', me.activeOrg.id); return } } catch { /* Show recovery below. */ }
      }
      setError(error instanceof Error ? error.message : 'Setup could not finish. Please try again.')
      setBusy(false)
    }
  }
  async function chooseOrganization(orgId: string) {
    setBusy(true)
    setError('')
    try {
      await api.auth.setActiveOrg(orgId)
      clearDashboardClientState()
      const me = await api.auth.me()
      if (me.activeOrg?.id !== orgId) throw new Error('That project is not active yet. Refresh and try again.')
      if (storedDashboardExperience(dashboardExperienceKey(me.user.id, orgId))) {
        window.location.assign(getPostAuthPath('/overview'))
        return
      }
      setOrganizationId(orgId)
      setOrganizations([])
      setMode(null)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not select this project. Try again.')
    } finally {
      setBusy(false)
    }
  }
  async function chooseMode(nextMode: DashboardExperience) {
    if (nextMode === 'my-ai') { setMode('my-ai'); return }
    if (organizationId && nextMode === 'platform') {
      setBusy(true)
      setError('')
      try {
        await finish('platform', organizationId)
      } catch (error) {
        setError(error instanceof Error ? error.message : 'Could not save your dashboard view. Try again.')
      } finally {
        setBusy(false)
      }
      return
    }
    setMode(nextMode)
  }
  if (checking)
    return (
      <p role="status" className="py-16 text-sm text-muted-foreground">
        Preparing your setup…
      </p>
    )
  if (accountError) return <OnboardingAccountLoadError onRetry={retryAccountLoad} />
  return (
    <div className="w-full max-w-2xl py-8">
      {organizations.length ? (
        <section className="space-y-5" aria-labelledby="select-onboarding-org-title">
          <div>
            <h1 id="select-onboarding-org-title" className="text-2xl font-semibold tracking-tight">Choose a project</h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">Choose where to continue. This only sets the current project; your setup choice comes next.</p>
          </div>
          <div className="space-y-2" role="group" aria-label="Projects">
            {organizations.map((org) => (
              <Button key={org.id} type="button" variant="outline" className="h-auto min-h-12 w-full justify-between py-3 text-left" disabled={busy} onClick={() => void chooseOrganization(org.id)}>
                <span className="min-w-0 truncate">{org.name}</span><ArrowRight className="size-4 shrink-0" />
              </Button>
            ))}
          </div>
          {busy && <p role="status" className="text-sm text-muted-foreground">Selecting project…</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <Button variant="ghost" onClick={() => void api.auth.me().then((me) => setOrganizations(me.orgs)).catch(() => setError('Projects could not refresh. Try again.'))}>Refresh projects</Button>
        </section>
      ) : !mode ? (
        <>
          <OnboardingAudienceChoice onChoose={(value) => void chooseMode(value)} onSkip={() => setMode('my-ai')} disabled={busy} selected={mode ?? undefined} />
          {busy && <p role="status" className="mt-4 text-sm text-muted-foreground">Preparing your setup…</p>}
          {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
        </>
      ) : mode === 'my-ai' ? (
        <section className="mx-auto max-w-lg space-y-5 py-8" aria-labelledby="personal-setup-title">
          <h1 id="personal-setup-title" className="text-3xl font-semibold tracking-tight">Getting your AI ready</h1>
          <p className="text-sm leading-6 text-muted-foreground">We’re preparing your space. Next, connect an app and choose your AI client.</p>
          {busy && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Preparing your setup…</p>}
          {error && <><p role="alert" className="text-sm text-destructive">{error}</p><Button onClick={() => void startPersonal()} disabled={busy}>Try again</Button><Button variant="ghost" disabled={busy} onClick={() => { personalStarted.current = false; setMode(null) }}>Change path</Button></>}
        </section>
      ) : (
        <>
          <Button
            variant="ghost"
            onClick={() => {
              setDeveloperOpen(false)
              setMode(null)
            }}
          >
            <ArrowLeft className="size-4" />
            Change how you use Weavz
          </Button>
          <CreateOrganizationDialog
            inline
            open={developerOpen}
            onOpenChange={setDeveloperOpen}
            required
            onBack={() => {
              setDeveloperOpen(false)
              setMode(null)
            }}
            onCreated={({ org, workspace }) => finish('platform', org.id, workspace?.id)}
          />
        </>
      )}
    </div>
  )
}
