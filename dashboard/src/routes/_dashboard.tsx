import { ProjectSetupProvider } from '@/lib/project-context'
import { createFileRoute, Outlet, useNavigate } from '@tanstack/react-router'
import { useEffect, useState, useCallback, useRef } from 'react'
import { BookOpen, HelpCircle } from 'lucide-react'
import { SidebarProvider, SidebarInset, SidebarTrigger } from '@/components/ui/sidebar'
import { Separator } from '@/components/ui/separator'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { AppSidebar } from '@/components/app-sidebar'
import { CommandPalette } from '@/components/command-palette'
import { OnboardingGuide } from '@/components/onboarding-guide'
import { CreateOrganizationDialog } from '@/components/create-organization-dialog'
import { ApprovalNotificationControl } from '@/components/approval-notification-control'
import { api, type AuthMe, ApiError } from '@/lib/api'
import { DashboardAuthorityContext, DashboardIdentityContext, DASHBOARD_AUTHORITY_CHANGED_EVENT } from '@/lib/dashboard-authority'
import { DashboardExperienceContext, applyDashboardExperienceIntent, useDashboardExperiencePreference, dashboardExperienceKey, storedDashboardExperience, writeDashboardExperience } from '@/lib/dashboard-experience'
import { signOut } from '@/lib/auth-client'
import { setDashboardRouteCacheScope } from '@/lib/dashboard-route-cache'
import { clearDashboardClientState } from '@/lib/query-client'
import { captureBillingIntentFromLocation } from '@/lib/auth-redirects'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import {
  ONBOARDING_GUIDE_DONE_EVENT,
  OVERVIEW_SETUP_HIDDEN_EVENT,
  OVERVIEW_SETUP_HIDDEN_KEY,
  markOnboardingGuideDone,
  readOnboardingGuideDone,
  readOverviewSetupHidden,
  setOverviewSetupHidden as persistOverviewSetupHidden,
} from '@/lib/onboarding-state'

export const Route = createFileRoute('/_dashboard')({
  component: DashboardLayout,
})

function DashboardLayout() {
  const navigate = useNavigate()
  const [me, setMe] = useState<AuthMe | null>(null)
  const [loading, setLoading] = useState(true)
  const experience = useDashboardExperiencePreference(me?.user.id, me?.activeOrg?.id)
  const [guideOpen, setGuideOpen] = useState(false)
  const [createOrgOpen, setCreateOrgOpen] = useState(false)
  const switchingProjectRef = useRef(false)
  const [switchingProject, setSwitchingProject] = useState(false)
  const [overviewSetupHidden, setOverviewSetupHidden] = useState(() => readOverviewSetupHidden())
  const [guideDone, setGuideDone] = useState(false)
  const [guideNudgeVisible, setGuideNudgeVisible] = useState(false)

  useEffect(() => {
    captureBillingIntentFromLocation()
    api.auth.me()
      .then(data => {
        if (!data.activeOrg) {
          // Let onboarding ask the user which organization to use. Keep the
          // exact dashboard target so invitations, billing, and OAuth returns
          // continue after the organization choice is explicit.
          if (data.orgs.length > 0) clearDashboardClientState()
          const onboardingUrl = new URL('/onboarding', window.location.origin)
          onboardingUrl.searchParams.set('callbackURL', window.location.href)
          window.location.assign(onboardingUrl.toString())
          return
        }
        applyDashboardExperienceIntent(data.user.id, data.activeOrg?.id)
        setDashboardRouteCacheScope(data.activeOrg?.id)
        setMe(data)
        setLoading(false)
      })
      .catch(() => {
        const loginUrl = new URL('/login', window.location.origin)
        const currentUrl = new URL(window.location.href)
        loginUrl.searchParams.set('callbackURL', currentUrl.toString())
        const trialIntent = currentUrl.searchParams.get('trial') === '1'
          || currentUrl.searchParams.get('trial') === 'true'
        if (currentUrl.searchParams.get('intent') === 'setup' || trialIntent) {
          loginUrl.searchParams.set('mode', 'signup')
        }
        window.location.assign(loginUrl.toString())
      })
  }, [])

  useEffect(() => {
    if (!me?.user.id || !me.activeOrg?.id) return
    let cancelled = false
    let refreshing = false
    const refreshAuthority = async () => {
      if (document.hidden || refreshing) return
      refreshing = true
      try {
        const current = await api.auth.me()
        if (cancelled) return
        if (current.user.id !== me.user.id || current.activeOrg?.id !== me.activeOrg?.id) {
          clearDashboardClientState()
          window.location.reload()
          return
        }
        setMe(current)
      } catch {
        if (!cancelled) setMe(previous => previous?.activeOrg ? { ...previous, activeOrg: { ...previous.activeOrg, role: '' } } : previous)
      } finally { refreshing = false }
    }
    window.addEventListener('focus', refreshAuthority)
    document.addEventListener('visibilitychange', refreshAuthority)
    window.addEventListener(DASHBOARD_AUTHORITY_CHANGED_EVENT, refreshAuthority)
    return () => {
      cancelled = true
      window.removeEventListener('focus', refreshAuthority)
      document.removeEventListener('visibilitychange', refreshAuthority)
      window.removeEventListener(DASHBOARD_AUTHORITY_CHANGED_EVENT, refreshAuthority)
    }
  }, [me?.user.id, me?.activeOrg?.id])

  const handleSwitchOrg = useCallback(async (orgId: string) => {
    if (orgId === me?.activeOrg?.id || switchingProjectRef.current) return
    switchingProjectRef.current = true
    setSwitchingProject(true)
    let changed = false
    try {
      await api.auth.setActiveOrg(orgId)
      changed = true
      clearDashboardClientState()
      const current = await api.auth.me()
      if (current.user.id === me?.user.id && current.activeOrg?.id === orgId) {
        const key = dashboardExperienceKey(current.user.id, orgId)
        if (!storedDashboardExperience(key)) writeDashboardExperience(key, experience.mode)
      }
      window.location.assign('/overview')
    } catch (error) {
      if (changed) window.location.assign('/overview')
      else toast.error(error instanceof Error ? error.message : 'Could not switch Projects. Try again.')
    } finally {
      switchingProjectRef.current = false
      setSwitchingProject(false)
    }
  }, [me?.activeOrg?.id, me?.user.id, experience.mode])

  const handleCreateOrg = useCallback(() => {
    setCreateOrgOpen(true)
  }, [])

  const handleSignOut = useCallback(async () => {
    clearDashboardClientState()
    await signOut()
    navigate({ to: '/login' })
  }, [navigate])

  useEffect(() => {
    setGuideDone(readOnboardingGuideDone(me?.user.id, me?.activeOrg?.id))
  }, [me?.activeOrg?.id, me?.user.id])

  useEffect(() => {
    if (!me?.user.id || !me.activeOrg?.id) return
    const params = new URLSearchParams(window.location.search)
    const hasSetupIntent = params.get('intent') === 'setup'
      || params.has('template')
      || params.get('create') === 'workspace'
    if (!hasSetupIntent) return
    markOnboardingGuideDone(me.user.id, me.activeOrg.id)
    setGuideDone(true)
    setGuideNudgeVisible(false)
  }, [me?.activeOrg?.id, me?.user.id])

  useEffect(() => {
    const onHiddenChange = (event: Event) => {
      const hidden = event instanceof CustomEvent && typeof event.detail?.hidden === 'boolean'
        ? event.detail.hidden
        : readOverviewSetupHidden()
      setOverviewSetupHidden(hidden)
      if (hidden && !readOnboardingGuideDone(me?.user.id, me?.activeOrg?.id)) {
        setGuideNudgeVisible(true)
        window.setTimeout(() => setGuideNudgeVisible(false), 7000)
      }
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === OVERVIEW_SETUP_HIDDEN_KEY) {
        setOverviewSetupHidden(readOverviewSetupHidden())
      }
    }
    const onGuideDone = () => {
      setGuideDone(true)
      setGuideNudgeVisible(false)
    }

    setOverviewSetupHidden(readOverviewSetupHidden())
    setGuideDone(readOnboardingGuideDone(me?.user.id, me?.activeOrg?.id))
    window.addEventListener(OVERVIEW_SETUP_HIDDEN_EVENT, onHiddenChange)
    window.addEventListener(ONBOARDING_GUIDE_DONE_EVENT, onGuideDone)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(OVERVIEW_SETUP_HIDDEN_EVENT, onHiddenChange)
      window.removeEventListener(ONBOARDING_GUIDE_DONE_EVENT, onGuideDone)
      window.removeEventListener('storage', onStorage)
    }
  }, [me?.activeOrg?.id, me?.user.id])

  if (loading) {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <div className="animate-pulse text-muted-foreground">Loading...</div>
      </div>
    )
  }

  return (
    <DashboardIdentityContext.Provider value={me?.user.id && me.activeOrg?.id ? { userId: me.user.id, orgId: me.activeOrg.id } : null}>
    <DashboardAuthorityContext.Provider value={me?.activeOrg?.role || null}>
    <DashboardExperienceContext.Provider value={experience}>
    <ProjectSetupProvider key={`${me?.user.id}:${me?.activeOrg?.id}`}>
    <SidebarProvider>
      <AppSidebar
        me={me}
        switchingProject={switchingProject}
        onSwitchOrg={handleSwitchOrg}
        onCreateOrg={handleCreateOrg}
        onSignOut={handleSignOut}
      />
      <CommandPalette canOpenAdmin={me?.isProductAdmin} />
      <SidebarInset>
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 h-4" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-muted-foreground">
            {experience.mode === 'my-ai' ? 'For your AI' : 'For your product'}<span className="mx-2 hidden text-muted-foreground/50 sm:inline">/</span><span className="hidden sm:inline">{me?.activeOrg?.name ?? 'Weavz'}</span>
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <ApprovalNotificationControl activeOrgId={me?.activeOrg?.id} />
            {experience.mode === 'platform' && <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex"><a href="https://weavz.io/docs/getting-started/dashboard-experiences#for-your-product" target="_blank" rel="noopener noreferrer"><BookOpen className="size-4" />Docs</a></Button>}
            <TooltipProvider delayDuration={200}>
              <Tooltip open={undefined}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="gap-2"
                    onClick={() => {
                      setGuideNudgeVisible(false)
                      setGuideOpen(true)
                    }}
                  >
                    <HelpCircle className="size-4" />
                    Guide
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" align="end" className="max-w-xs">
                  Get help with apps, customer connections and your first tool call.
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </header>
        <div className="min-w-0 flex-1 overflow-auto p-4 sm:p-6 lg:p-8">
          <Outlet />
        </div>
      </SidebarInset>
      <OnboardingGuide
        open={guideOpen}
        onOpenChange={setGuideOpen}
        autoStart={false}
        userId={me?.user.id}
        activeOrgId={me?.activeOrg?.id}
        overviewSetupHidden={false}
        onRestoreOverviewSetup={() => {
          persistOverviewSetupHidden(false)
          setOverviewSetupHidden(false)
          setGuideNudgeVisible(false)
        }}
      />
      <CreateOrganizationDialog
        open={createOrgOpen}
        onOpenChange={setCreateOrgOpen}
        onCreated={async ({ org, workspace }) => {
          const current = await api.auth.me()
          if (current.user.id !== me?.user.id || current.activeOrg?.id !== org.id) throw new Error('Your active Project changed. Reload before continuing.')
          writeDashboardExperience(dashboardExperienceKey(current.user.id, org.id), experience.mode)
          const nextPath = experience.mode === 'my-ai' ? '/apps?onboarding=personal' : '/overview'
          window.location.assign(nextPath)
        }}
      />
    </SidebarProvider>
    </ProjectSetupProvider>
    </DashboardExperienceContext.Provider>
    </DashboardAuthorityContext.Provider>
    </DashboardIdentityContext.Provider>
  )
}
