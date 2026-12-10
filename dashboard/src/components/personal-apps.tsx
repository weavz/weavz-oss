import { AppCatalog } from '@/components/app-catalog'
import { AppToolsPreview } from '@/components/app-tools-preview'
import { useProjectSetup } from '@/lib/project-context'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Check,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Users,
  UserRound,
} from 'lucide-react'
import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { api, ApiError, type IntegrationSummary, type PersonalApp, type Workspace } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { IntegrationPicker } from '@/components/integration-picker'
import { WorkspaceSelector } from '@/components/workspace-selector'
import {
  getStoredWorkspaceId,
  getWorkspaceIdFromUrl,
  setActiveWorkspaceId,
} from '@/lib/workspace-url'
import { selectAvailableWorkspace } from '@/lib/dashboard-workspaces'
import { toastApiError } from '@/lib/errors'
import { useCanManageOrganization } from '@/lib/dashboard-authority'
import { WorkspaceClientSetup } from '@/components/weavz-client-setup'
import { appsNeedingAttention, attentionNextStep } from '@/lib/personal-apps-attention'

export function PersonalAppConnectionDetails({ app }: { app: PersonalApp }) {
  const status = app.connection?.status === 'ACTIVE' ? 'Connected'
    : app.connection?.status === 'ERROR' ? 'Needs attention'
    : app.connection?.status === 'EXPIRED' ? 'Expired'
    : app.connection?.status
  return (
    <div className="mt-2 space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="outline">{app.advanced ? 'Advanced routing' : app.available && !app.requiresConnection ? (app.shared ? 'For your team' : 'For you') : app.shared ? 'Shared account' : 'My account'}</Badge>
        {!app.available ? (
          <Badge variant="outline">App status unavailable</Badge>
        ) : app.connectionAmbiguous ? (
          <Badge variant="outline">Account needs review</Badge>
        ) : app.requiresConnection ? (
          app.connected ? (
            <Badge variant="secondary"><Check className="mr-1 size-3" />Ready</Badge>
          ) : (
            <Badge variant="outline">Needs connection</Badge>
          )
        ) : (
          <Badge variant="secondary">No account required</Badge>
        )}
      </div>
      {!app.available && <p className="text-xs text-muted-foreground">We could not verify this app's availability or account requirements. Refresh the app list; if it remains unavailable, ask a Project owner to review the app settings.</p>}
      {app.connectionAmbiguous ? <p className="text-xs text-muted-foreground">We could not determine which account applies. Review the app settings before continuing.</p> : app.connection ? (
        <p className="break-words text-xs text-muted-foreground" title={`Account: ${app.connection.displayName}. Status: ${status}`}>
          Account: {app.connection.displayName} · {status}
        </p>
      ) : app.requiresConnection ? (
        <p className="text-xs text-muted-foreground">No account connected.</p>
      ) : null}
      {app.shared && app.connected && app.requiresConnection && (
        <p className="text-xs text-muted-foreground">Already available to authorized AI in this workspace.</p>
      )}
    </div>
  )
}

class PersonalConnectionError extends Error {}

export function PersonalApps({
  onboarding = false,
  onConnected,
  integrationName,
}: {
  onboarding?: boolean
  onConnected?: () => void
  integrationName?: string
}) {
  const location = useLocation()
  const navigate = useNavigate()
  const project = useProjectSetup()
  const detailInitialized = useRef('')
  const addIntentConsumed = useRef(false)
  const freshManager = useCanManageOrganization()
  const apiOrigin = new URL(import.meta.env.VITE_API_URL || window.location.origin).origin
  const [canManageTeam, setCanManageTeam] = useState(false)
  const mayManageTeam = canManageTeam && freshManager
  const [disconnectTarget, setDisconnectTarget] = useState<PersonalApp | null>(null)
  const [disconnecting, setDisconnecting] = useState(false)
  const [selectedApp, setSelectedApp] = useState<IntegrationSummary | null>(null)
  const [selectedWorkspaceIntegrationId, setSelectedWorkspaceIntegrationId] = useState('')
  const [selectedAuthMethodKey, setSelectedAuthMethodKey] = useState('')
  const [authMethodChoiceRequired, setAuthMethodChoiceRequired] = useState(false)
  const [connectionError, setConnectionError] = useState('')
  const connectionErrorRef = useRef<HTMLParagraphElement>(null)
  const focusAfterStop = useRef(false)
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [workspaceId, setWorkspaceId] = useState('')
  const [apps, setApps] = useState<PersonalApp[]>([])
  const [workspaceApps, setWorkspaceApps] = useState<PersonalApp[]>([])
  const [workspaceAppsRequested, setWorkspaceAppsRequested] = useState(false)
  const [workspaceAppsWorkspaceId, setWorkspaceAppsWorkspaceId] = useState('')
  const [workspaceAppsRequestWorkspaceId, setWorkspaceAppsRequestWorkspaceId] = useState('')
  const [workspaceAppsLoading, setWorkspaceAppsLoading] = useState(true)
  const [workspaceAppsError, setWorkspaceAppsError] = useState(false)
  const [workspaceAppsReload, setWorkspaceAppsReload] = useState(0)
  const [catalog, setCatalog] = useState<IntegrationSummary[]>([])
  const [catalogLoaded, setCatalogLoaded] = useState(false)
  const [catalogLoading, setCatalogLoading] = useState(false)
  const [catalogError, setCatalogError] = useState(false)
  const [tab, setTab] = useState<'all' | 'connected' | 'shared'>(() => { const view = new URLSearchParams(window.location.search).get('view'); return view === 'connected' || view === 'shared' ? view : 'all' })
  const [showClientHandoff, setShowClientHandoff] = useState(() => new URLSearchParams(window.location.search).get('next') === 'client')
  const [search, setSearch] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const [pickerSearch, setPickerSearch] = useState('')
  const [picker, setPicker] = useState(false)
  const [audience, setAudience] = useState<'per_user' | 'fixed'>('per_user')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [reload, setReload] = useState(0)
  const generation = useRef(0)
  const disconnectGeneration = useRef(0)
  const workspaceAppsGeneration = useRef(0)
  const catalogGeneration = useRef(0)
  const connectGeneration = useRef(0)
  const pickerGeneration = useRef(0)
  const workspaceIdRef = useRef(workspaceId)
  workspaceIdRef.current = workspaceId
  const catalogOperation = useRef<AbortController | null>(null)
  const operation = useRef<AbortController | null>(null)
  const popupRef = useRef<Window | null>(null)
  const workspaceAppsReady = workspaceAppsRequested && !workspaceAppsLoading && !workspaceAppsError && workspaceAppsWorkspaceId === workspaceId
  const workspaceAppsLoadingCurrent = workspaceAppsLoading || workspaceAppsRequestWorkspaceId !== workspaceId || (workspaceAppsRequested && !workspaceAppsError && workspaceAppsWorkspaceId !== workspaceId)
  const workspaceAppsErrorCurrent = workspaceAppsError && workspaceAppsRequestWorkspaceId === workspaceId

  useEffect(() => {
    if (connectionError && focusAfterStop.current) {
      focusAfterStop.current = false
      connectionErrorRef.current?.focus()
    }
  }, [connectionError])

  function findWorkspaceApp(integrationName: string, strategy: PersonalApp['connectionStrategy']) {
    return workspaceApps.find((app) => app.integrationName === integrationName && app.connectionStrategy === strategy)
  }
  function matchingWorkspaceApps(integrationName: string, strategy: PersonalApp['connectionStrategy']) {
    return workspaceApps.filter((app) => app.integrationName === integrationName && app.connectionStrategy === strategy)
  }

  function cancelConnection() {
    pickerGeneration.current += 1
    connectGeneration.current += 1
    operation.current?.abort()
    operation.current = null
    popupRef.current?.close()
    popupRef.current = null
    setBusy(false)
  }
  function closePicker() {
    cancelConnection()
    setPicker(false)
    setSelectedApp(null)
    setSelectedWorkspaceIntegrationId('')
    setWorkspaceAppsRequested(false)
    void navigate({ to: '/apps' })
  }
  useEffect(() => {
    disconnectGeneration.current += 1
    setDisconnecting(false)
    pickerGeneration.current += 1
    connectGeneration.current += 1
    operation.current?.abort()
    operation.current = null
    popupRef.current?.close()
    popupRef.current = null
    setBusy(false)
    setPicker(false)
    setSelectedApp(null)
    setSelectedWorkspaceIntegrationId('')
    setConnectionError('')
    setDisconnectTarget(null)
    return () => {
      disconnectGeneration.current += 1
      pickerGeneration.current += 1
      connectGeneration.current += 1
      operation.current?.abort()
      operation.current = null
      popupRef.current?.close()
      popupRef.current = null
    }
  }, [workspaceId])
  useEffect(() => () => {
    pickerGeneration.current += 1
    catalogGeneration.current += 1
    catalogOperation.current?.abort()
    catalogOperation.current = null
  }, [])
  useEffect(() => {
    const workspace = project.data?.workspace
    setWorkspaces(workspace ? [workspace] : [])
    setWorkspaceId(workspace?.id || '')
  }, [project.data?.workspace?.id])
  useEffect(() => { if (!catalogLoaded && !catalogLoading) void loadCatalog() }, [catalogLoaded])
  useEffect(() => {
    const request = ++generation.current
    setApps([])
    setError(false)
    if (!workspaceId) {
      setLoading(false)
      return
    }
    setLoading(true)
    setActiveWorkspaceId(workspaceId)
    const controller = new AbortController()
    api.personal
      .apps(workspaceId, { tab, search, limit: 50 }, { signal: controller.signal })
      .then((data) => {
        if (request !== generation.current) return
        setApps(data.apps)
        setHasMore(data.hasMore)
        setCanManageTeam(data.canManageTeam)
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setError(true)
          toastApiError(error, 'Could not load your apps')
        }
      })
      .finally(() => {
        if (request === generation.current) setLoading(false)
      })
    return () => controller.abort()
  }, [workspaceId, tab, search, reload])
  useEffect(() => {
    const request = ++workspaceAppsGeneration.current
    const controller = new AbortController()
    if (!workspaceAppsRequested) {
      setWorkspaceApps([])
      setWorkspaceAppsWorkspaceId('')
      setWorkspaceAppsRequestWorkspaceId(workspaceId)
      setWorkspaceAppsError(false)
      setWorkspaceAppsLoading(false)
      return () => controller.abort()
    }
    setWorkspaceApps([])
    setWorkspaceAppsWorkspaceId('')
    setWorkspaceAppsRequestWorkspaceId(workspaceId)
    setWorkspaceAppsError(false)
    setCanManageTeam(false)
    if (!workspaceId) {
      setWorkspaceAppsLoading(false)
      return () => controller.abort()
    }
    setWorkspaceAppsLoading(true)
    async function loadWorkspaceApps() {
      const allApps: PersonalApp[] = []
      let offset = 0
      try {
        while (true) {
          const page = await api.personal.apps(workspaceId, { tab: 'all', limit: 100, offset }, { signal: controller.signal })
          if (controller.signal.aborted || request !== workspaceAppsGeneration.current) return
          allApps.push(...page.apps)
          setCanManageTeam(page.canManageTeam)
          if (!page.hasMore) break
          if (!page.apps.length || offset >= 100000) throw new Error('The workspace app list is too large to verify.')
          offset += page.apps.length
        }
        if (request === workspaceAppsGeneration.current) {
          setWorkspaceApps(allApps)
          setWorkspaceAppsWorkspaceId(workspaceId)
        }
      } catch {
        if (!controller.signal.aborted && request === workspaceAppsGeneration.current) setWorkspaceAppsError(true)
      } finally {
        if (!controller.signal.aborted && request === workspaceAppsGeneration.current) setWorkspaceAppsLoading(false)
      }
    }
    void loadWorkspaceApps()
    return () => {
      controller.abort()
      workspaceAppsGeneration.current += 1
    }
  }, [workspaceId, workspaceAppsReload, workspaceAppsRequested, reload])
  async function loadCatalog() {
    catalogOperation.current?.abort()
    const controller = new AbortController()
    catalogOperation.current = controller
    const request = ++catalogGeneration.current
    setCatalogLoading(true)
    setCatalogError(false)
    try {
      const data = await api.integrations.summaries()
      if (controller.signal.aborted || request !== catalogGeneration.current) return
      setCatalog(data.integrations)
      setCatalogLoaded(true)
      return data.integrations
    } catch {
      if (!controller.signal.aborted && request === catalogGeneration.current) setCatalogError(true)
    } finally {
      if (!controller.signal.aborted && request === catalogGeneration.current) setCatalogLoading(false)
    }
    return null
  }
  function openPicker() {
    pickerGeneration.current += 1
    setWorkspaceAppsRequested(true)
    setWorkspaceAppsReload((value) => value + 1)
    setAudience('per_user')
    setPicker(true)
    setPickerSearch('')
    setSelectedApp(null)
    setSelectedWorkspaceIntegrationId('')
    setSelectedAuthMethodKey('')
    setAuthMethodChoiceRequired(false)
    setConnectionError('')
    if (!catalogLoaded && !catalogLoading) void loadCatalog()
  }
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    if (params.get('add') !== 'app') { addIntentConsumed.current = false; return }
    if (!workspaceId || loading || addIntentConsumed.current) return
    addIntentConsumed.current = true
    openPicker()
    const url = new URL(window.location.href)
    url.searchParams.delete('add')
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
  }, [location.search, workspaceId, loading])
  async function prepareSpace() {
    setBusy(true)
    try {
      const setup = await api.personal.setup()
      setActiveWorkspaceId(setup.workspaceId)
      setReload(value => value + 1)
    } catch (error) { toastApiError(error, 'Could not prepare your space. Try again.') }
    finally { setBusy(false) }
  }
  function openExistingApp(app: PersonalApp) {
    if (busy) return
    void navigate({ to: '/apps/$integrationName', params: { integrationName: app.integrationName }, search: { account: app.workspaceIntegrationId } })
  }
  function selectApp(app: IntegrationSummary) {
    if (busy) return
    pickerGeneration.current += 1
    setAudience('per_user')
    setSelectedApp(app)
    setSelectedWorkspaceIntegrationId('')
    setConnectionError('')
    setAuthMethodChoiceRequired(false)
    const methods = app.authOptions.filter((option) => option.type !== 'NONE')
    const existing = findWorkspaceApp(app.name, 'per_user')
    setSelectedAuthMethodKey(methods.length === 1 && !existing ? methods[0].key : '')
  }
  useEffect(() => {
    if (!integrationName || !catalogLoaded || !workspaceId || detailInitialized.current === `${workspaceId}:${integrationName}`) return
    detailInitialized.current = `${workspaceId}:${integrationName}`
    setWorkspaceAppsRequested(true)
    setPicker(true)
    const app = catalog.find(item => item.name === integrationName)
    if (app) selectApp(app)
  }, [integrationName, catalogLoaded, workspaceId])
  useEffect(() => {
    if (workspaceId && !workspaceAppsRequested) setWorkspaceAppsRequested(true)
  }, [workspaceId, workspaceAppsRequested])
  useEffect(() => {
    const account = new URLSearchParams(location.search).get('account')
    if (!integrationName || !account || !workspaceAppsReady) return
    const match = workspaceApps.find(item => item.workspaceIntegrationId === account && item.integrationName === integrationName)
    if (!match) { setSelectedWorkspaceIntegrationId(account); setConnectionError('This app account is no longer available. Return to Apps and choose another.'); return }
    setAudience(match.shared ? 'fixed' : 'per_user')
    setSelectedWorkspaceIntegrationId(match.workspaceIntegrationId)
  }, [integrationName, location.search, workspaceAppsReady, workspaceApps])
  function selectAudience(next: 'per_user' | 'fixed') {
    if (busy) return
    pickerGeneration.current += 1
    setAudience(next)
    setConnectionError('')
    setAuthMethodChoiceRequired(false)
    const existingCandidates = selectedApp ? matchingWorkspaceApps(selectedApp.name, next) : []
    const existing = existingCandidates.length === 1 ? existingCandidates[0] : undefined
    const methods = selectedApp?.authOptions.filter((option) => option.type !== 'NONE') ?? []
    setSelectedWorkspaceIntegrationId('')
    setSelectedAuthMethodKey(existing || methods.length !== 1 ? '' : methods[0].key)
  }
  function selectExistingAccount(id: string) {
    if (busy) return
    setSelectedWorkspaceIntegrationId(id)
    setSelectedAuthMethodKey('')
    setAuthMethodChoiceRequired(false)
    setConnectionError('')
  }
  function startSelectedConnection() {
    if (!selectedApp || !workspaceAppsReady || !workspaceId) return
    const methods = selectedApp.authOptions.filter((option) => option.type !== 'NONE')
    const candidates = matchingWorkspaceApps(selectedApp.name, audience)
    const existing = selectedWorkspaceIntegrationId
      ? candidates.find((candidate) => candidate.workspaceIntegrationId === selectedWorkspaceIntegrationId)
      : candidates.length === 1 ? candidates[0] : undefined
    if (selectedWorkspaceIntegrationId && !existing) {
      setConnectionError('This app is no longer available. Refresh the account check or choose another app.')
      return
    }
    if (candidates.length > 1 && !existing) {
      setConnectionError('Choose the existing app account to continue.')
      return
    }
    if (existing && !existing.available) {
      setConnectionError('This app could not be verified. Refresh the account check; if it remains unavailable, ask a Project owner to review the app settings.')
      return
    }
    if (existing?.connectionAmbiguous) {
      setConnectionError('We could not determine which account applies. Review the app settings before continuing.')
      return
    }
    const advanced = findWorkspaceApp(selectedApp.name, 'per_user_with_fallback')
    const requiresConnection = methods.length > 0 || Boolean(selectedApp.auth && selectedApp.auth.type !== 'NONE')
    const alreadyReady = Boolean(existing && existing.available && existing.connected)
    if (audience === 'fixed' && !mayManageTeam) return
    if (!existing && !mayManageTeam) return
    if (audience === 'per_user' && advanced && !existing) return
    if ((audience === 'fixed' && alreadyReady && !mayManageTeam) || (!requiresConnection && existing)) return
    const needsMethodChoice = methods.length > 1 && (!existing || authMethodChoiceRequired)
    if (needsMethodChoice && !selectedAuthMethodKey) {
      setConnectionError('Choose a sign-in method to continue.')
      return
    }
    const input = existing
      ? { workspaceIntegrationId: existing.workspaceIntegrationId, ...(authMethodChoiceRequired && selectedAuthMethodKey ? { authMethodKey: selectedAuthMethodKey } : {}) }
      : { integrationName: selectedApp.name, ...(selectedAuthMethodKey ? { authMethodKey: selectedAuthMethodKey } : {}) }
    setConnectionError('')
    void connect(input, audience, requiresConnection)
  }
  async function connect(
    input: { workspaceIntegrationId?: string; integrationName?: string; authMethodKey?: string },
    strategy: 'per_user' | 'fixed',
    requiresConnection = true,
  ) {
    const request = ++connectGeneration.current
    operation.current?.abort()
    popupRef.current?.close()
    popupRef.current = null
    const controller = new AbortController()
    operation.current = controller
    let popup: Window | null = null
    if (requiresConnection) {
      // Open synchronously from the explicit Connect button while the click is active.
      popup = window.open('', `weavz-connect-${crypto.randomUUID()}`, 'width=520,height=720,popup=yes')
      if (!popup) {
        controller.abort()
        operation.current = null
        toast.error('Allow popups to securely connect your account.')
        return
      }
      popupRef.current = popup
    }
    setBusy(true)
    setConnectionError('')
    try {
      const result = await api.personal.connect({
        workspaceId,
        ...input,
        connectionStrategy: strategy,
      })
      if (controller.signal.aborted || request !== connectGeneration.current) {
        if (popup && !popup.closed) popup.close()
        return
      }
      if (result.ready) {
        if (requiresConnection) throw new PersonalConnectionError('This app’s account requirements may have changed. Refresh the page and reopen the app before continuing.')
        popup?.close()
        popupRef.current = null
        operation.current = null
        setPicker(false)
        setReload((value) => value + 1)
        setWorkspaceAppsReload((value) => value + 1)
        setBusy(false)
        toast.success('App added')
        onConnected?.()
        setTab('connected')
        setShowClientHandoff(true)
        void navigate({ to: '/apps', search: { view: 'connected', next: 'client' } })
        return
      }
      if (!requiresConnection) throw new PersonalConnectionError('This app needs a secure sign-in. Review its account owner, then try again.')
      if (!result.connectUrl || !result.token)
        throw new PersonalConnectionError('The connection could not start. Please try again.')
      const origin = new URL(result.connectUrl).origin
      const expected = apiOrigin
      if (origin !== expected) throw new PersonalConnectionError('We could not verify the connection page. Try again or contact support.')
      popup!.location.assign(result.connectUrl)
      let finished = false
      const finish = (ok: boolean, message?: string) => {
        if (finished || controller.signal.aborted || request !== connectGeneration.current) return
        finished = true
        controller.abort()
        operation.current = null
        setBusy(false)
        popup!.close()
        popupRef.current = null
        if (ok) {
          setPicker(false)
          setReload((value) => value + 1)
          toast.success(strategy === 'fixed' ? 'Shared account connected' : 'Your account connected')
          onConnected?.()
          setTab('connected')
          setShowClientHandoff(true)
          void navigate({ to: '/apps', search: { view: 'connected', next: 'client' } })
        } else setConnectionError(message || 'Connection was cancelled. You can review the account owner and try again.')
      }
      window.addEventListener(
        'message',
        (event) => {
          if (
            event.source !== popup ||
            event.origin !== expected ||
            event.data?.type !== 'weavz-connect-result' ||
            !['success', 'error'].includes(event.data?.status)
          )
            return
          // A popup message is only a hint. The session endpoint confirms completion.
          if (event.data.status === 'error') finish(false, event.data.error)
        },
        { signal: controller.signal },
      )
      let attempts = 0
      let closedChecks = 0
      const poll = async () => {
        if (controller.signal.aborted) return
        try {
          const state = await api.connect.pollSession(result.token!)
          if (state.status === 'COMPLETED') {
            if (state.connectionId) finish(true)
            else finish(false, 'We could not confirm the connected account. Refresh your apps before trying again.')
            return
          }
          if (state.status === 'FAILED') {
            finish(false, state.error || undefined)
            return
          }
        } catch {
          /* A transient status request must not interrupt OAuth. */
        }
        attempts += 1
        if (popup!.closed) closedChecks += 1
        if (closedChecks >= 3 || attempts >= 160) {
          finish(false, attempts >= 160 ? 'We could not confirm the connection in time. Check your connected apps before trying again.' : 'The sign-in window closed before we could confirm the connection. Check your connected apps or try again.')
          return
        }
        window.setTimeout(poll, 1500)
      }
      window.setTimeout(poll, 1000)
    } catch (error) {
      popup?.close()
      controller.abort()
      if (request !== connectGeneration.current) return
      operation.current = null
      popupRef.current = null
      setBusy(false)
      if (error instanceof ApiError && error.code === 'AUTH_METHOD_REQUIRED') {
        setAuthMethodChoiceRequired(true)
        setSelectedAuthMethodKey('')
        setConnectionError('Choose the sign-in method configured for this existing app. Its saved account settings will stay unchanged.')
        return
      }
      setConnectionError(error instanceof ApiError || error instanceof PersonalConnectionError ? error.message : 'Could not connect this app. Review the account owner and try again.')
    }
  }
  async function disconnect() {
    if (!disconnectTarget?.connection) return
    setDisconnecting(true)
    const request = ++disconnectGeneration.current
    const requestWorkspaceId = workspaceId
    const isCurrent = () => request === disconnectGeneration.current && requestWorkspaceId === workspaceIdRef.current
    try {
      await api.personal.disconnect({
        workspaceId,
        workspaceIntegrationId: disconnectTarget.workspaceIntegrationId,
        connectionId: disconnectTarget.connection.id,
      })
      if (isCurrent()) {
        setDisconnectTarget(null)
        setReload((value) => value + 1)
        setWorkspaceAppsReload((value) => value + 1)
        toast.success(
          disconnectTarget.shared
            ? 'Shared app disconnected from this workspace'
            : 'Your account is disconnected',
        )
      }
    } catch (error) {
      if (isCurrent()) toastApiError(error, 'Could not disconnect this app')
    } finally {
      if (isCurrent()) setDisconnecting(false)
    }
  }
  const selectedCandidates = selectedApp ? matchingWorkspaceApps(selectedApp.name, audience) : []
  const selectedExistingApp = selectedWorkspaceIntegrationId
    ? selectedCandidates.find((candidate) => candidate.workspaceIntegrationId === selectedWorkspaceIntegrationId)
    : selectedCandidates.length === 1 ? selectedCandidates[0] : undefined
  const selectedAliasMissing = Boolean(selectedWorkspaceIntegrationId) && !selectedExistingApp
  const selectedUnavailable = Boolean(selectedExistingApp && !selectedExistingApp.available)
  const selectedNeedsAliasChoice = selectedCandidates.length > 1 && !selectedExistingApp
  const selectedPrivateCandidates = selectedApp ? matchingWorkspaceApps(selectedApp.name, 'per_user') : []
  const selectedSharedCandidates = selectedApp ? matchingWorkspaceApps(selectedApp.name, 'fixed') : []
  const selectedPrivateApp = selectedExistingApp?.connectionStrategy === 'per_user' ? selectedExistingApp : selectedPrivateCandidates.length === 1 ? selectedPrivateCandidates[0] : undefined
  const selectedSharedApp = selectedExistingApp?.connectionStrategy === 'fixed' ? selectedExistingApp : selectedSharedCandidates.length === 1 ? selectedSharedCandidates[0] : undefined
  const selectedAdvancedApp = selectedApp ? findWorkspaceApp(selectedApp.name, 'per_user_with_fallback') : undefined
  const selectedMethods = selectedApp?.authOptions.filter((option) => option.type !== 'NONE') ?? []
  const selectedRequiresConnection = selectedMethods.length > 0 || Boolean(selectedApp?.auth && selectedApp.auth.type !== 'NONE')
  // A loaded catalog summary can represent no auth as NONE or as an empty auth list.
  const selectedNoAuth = Boolean(selectedApp) && !selectedRequiresConnection
  const selectedAlreadyAvailable = audience === 'fixed' && Boolean(selectedExistingApp?.available && selectedExistingApp.connected)
  const selectedNeedsAdvancedSettings = audience === 'per_user' && !selectedPrivateApp && Boolean(selectedAdvancedApp)
  const selectedNeedsAccountReview = Boolean(selectedExistingApp?.connectionAmbiguous)
  const canConfigureSelectedApp = audience === 'fixed' ? mayManageTeam : selectedPrivateCandidates.length > 0 || mayManageTeam
  const selectedNeedsAuthChoice = selectedMethods.length > 1 && (!selectedExistingApp || authMethodChoiceRequired)
  const setupPage = <div className="mx-auto max-w-5xl space-y-8"><header><Button variant="ghost" onClick={closePicker} disabled={busy}><ArrowRight className="size-4 rotate-180" />All apps</Button><div className="mt-4 flex items-center gap-3">{selectedApp?.logoUrl && <img src={selectedApp.logoUrl} alt="" className="size-11 shrink-0 rounded-lg border border-zinc-200 bg-white p-1 object-contain" />}<h1 className="text-3xl font-semibold tracking-tight">{selectedApp?.displayName || 'App setup'}</h1></div><p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">{selectedApp?.description || (selectedNoAuth ? 'Choose who can use this app before adding it.' : 'Choose who can use this account before continuing to secure sign-in.')}</p></header><div className="max-w-3xl space-y-4"><section className="min-w-0 space-y-6 rounded-xl border p-5 sm:p-6">          {selectedApp ? (
            <div className="space-y-5">
              {workspaceAppsLoadingCurrent ? (
                <p role="status" className="text-sm text-muted-foreground">Checking existing app setups in this workspace…</p>
              ) : workspaceAppsErrorCurrent ? (
                <div className="rounded-lg border p-4" role="alert">
                  <p className="text-sm">Could not verify existing app setups. Retry before choosing who can use this app.</p>
                  <Button variant="outline" className="mt-3" onClick={() => setWorkspaceAppsReload((value) => value + 1)}>
                    <RefreshCw className="size-4" />
                    Retry app check
                  </Button>
                </div>
              ) : (
                <fieldset className="min-w-0 space-y-2" disabled={busy}>
                  <legend className="mb-2 text-sm font-medium">{selectedNoAuth ? 'Who is this app for?' : 'Who is this connection for?'}</legend>
                  <label className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${audience === 'per_user' ? 'border-primary bg-primary/5' : 'hover:bg-accent/40'}`}>
                    <input type="radio" name="account-owner" value="per_user" checked={audience === 'per_user'} onChange={() => selectAudience('per_user')} className="mt-1 accent-primary" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm font-medium"><UserRound className="size-4" />For you</span>
                      <span className="mt-1 block text-xs leading-5 text-muted-foreground">{selectedNoAuth ? 'For apps with configurable saved data, a new personal setup can keep your data separate.' : 'Only your AI uses this account. Teammates connect their own accounts.'}</span>
                      {selectedPrivateApp?.connection && <span className="mt-1 block break-words text-xs text-muted-foreground">Current account: {selectedPrivateApp.connection.displayName} · {selectedPrivateApp.connection.status === 'ACTIVE' ? 'Connected' : selectedPrivateApp.connection.status === 'ERROR' ? 'Needs attention' : selectedPrivateApp.connection.status === 'EXPIRED' ? 'Expired' : selectedPrivateApp.connection.status}</span>}
                    </span>
                  </label>
                  <label className={`flex items-start gap-3 rounded-lg border p-3 transition-colors ${audience === 'fixed' ? 'border-primary bg-primary/5' : 'hover:bg-accent/40'} ${!selectedSharedCandidates.length && !mayManageTeam ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
                    <input type="radio" name="account-owner" value="fixed" checked={audience === 'fixed'} disabled={(!selectedSharedCandidates.length && !mayManageTeam) || workspaceAppsLoadingCurrent || workspaceAppsErrorCurrent} onChange={() => selectAudience('fixed')} className="mt-1 accent-primary" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm font-medium"><Users className="size-4" />For your team</span>
                      {selectedNoAuth ? (
                        <span className="mt-1 block text-xs leading-5 text-muted-foreground">{mayManageTeam ? 'For apps with configurable saved data, a new team setup can use shared workspace data.' : 'An owner or admin manages the team setup.'}</span>
                      ) : selectedSharedApp?.connection ? (
                        <span className="mt-1 block break-words text-xs text-muted-foreground">Current shared account: {selectedSharedApp.connection.displayName} · {selectedSharedApp.connection.status === 'ACTIVE' ? 'Connected' : selectedSharedApp.connection.status === 'ERROR' ? 'Needs attention' : selectedSharedApp.connection.status === 'EXPIRED' ? 'Expired' : selectedSharedApp.connection.status}</span>
                      ) : selectedSharedCandidates.length > 1 ? (
                        <span className="mt-1 block text-xs leading-5 text-muted-foreground">Choose an existing shared app below to see its account.</span>
                      ) : selectedSharedApp ? (
                        <span className="mt-1 block text-xs leading-5 text-muted-foreground">No shared account is connected yet.</span>
                      ) : mayManageTeam ? (
                        <span className="mt-1 block text-xs leading-5 text-muted-foreground">Authorized members of this MCP Workspace use the same account and its permissions. A Project owner or admin manages the connection.</span>
                      ) : (
                        <span className="mt-1 block text-xs leading-5 text-muted-foreground">An owner or admin needs to connect the first shared account.</span>
                      )}
                      {selectedSharedApp?.connected && selectedSharedApp.requiresConnection && <span className="mt-1 block text-xs text-muted-foreground">Already available to authorized AI in this workspace.</span>}
                    </span>
                  </label>
                </fieldset>
              )}

              {!workspaceAppsLoadingCurrent && !workspaceAppsErrorCurrent && (selectedCandidates.length > 1 || (selectedAliasMissing && selectedCandidates.length > 0)) && (
                <label className="block space-y-2 text-sm">
                  <span className="font-medium">Choose the existing app account</span>
                  <select className="w-full rounded-md border bg-background px-3 py-2" disabled={busy} value={selectedAliasMissing ? '' : selectedWorkspaceIntegrationId} onChange={(event) => selectExistingAccount(event.target.value)}>
                    <option value="">Select an account</option>
                    {selectedCandidates.map((candidate) => <option key={candidate.workspaceIntegrationId} value={candidate.workspaceIntegrationId}>{candidate.alias} · {candidate.connection?.displayName ?? 'Not connected'}</option>)}
                  </select>
                </label>
              )}

              {selectedAliasMissing && !workspaceAppsLoadingCurrent && !workspaceAppsErrorCurrent && (
                <div role="alert" className="space-y-2 rounded-lg border p-3 text-sm text-muted-foreground">
                  <p>The selected app is no longer available. Choose another existing account or return to apps.</p>
                  <Button variant="outline" onClick={() => setWorkspaceAppsReload((value) => value + 1)}>Refresh account check</Button>
                </div>
              )}

              {selectedUnavailable && !workspaceAppsLoadingCurrent && !workspaceAppsErrorCurrent && (
                <div role="alert" className="space-y-2 rounded-lg border p-3 text-sm text-muted-foreground">
                  <p>We could not verify this app's availability or account requirements. Refresh the account check before continuing.</p>
                  <Button variant="outline" onClick={() => setWorkspaceAppsReload((value) => value + 1)}>Refresh account check</Button>
                </div>
              )}

              {!workspaceAppsLoadingCurrent && !workspaceAppsErrorCurrent && selectedNeedsAuthChoice && (
                <fieldset className="space-y-2" disabled={busy}>
                  <legend className="mb-2 text-sm font-medium">Sign-in method</legend>
                  {selectedExistingApp && <p className="text-xs leading-5 text-muted-foreground">Choose the method configured for this app. If it does not match, the existing account settings will stay unchanged.</p>}
                  {selectedMethods.map((method) => (
                    <label key={method.key} className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm">
                      <input type="radio" name="auth-method" value={method.key} checked={selectedAuthMethodKey === method.key} onChange={() => setSelectedAuthMethodKey(method.key)} className="accent-primary" />
                      {method.displayName}
                    </label>
                  ))}
                </fieldset>
              )}

              {!workspaceAppsLoadingCurrent && !workspaceAppsErrorCurrent && selectedRequiresConnection && !selectedAlreadyAvailable && (
                <p className="text-sm leading-6 text-muted-foreground">{selectedMethods.length === 1 && <>Sign-in method: {selectedMethods[0].displayName}. </>}{selectedApp.name === 'gmail' && 'Gmail may request access to read, modify and send email and read contacts. '}Review the exact access requested by the provider before approving. Provider permissions are separate from the tools enabled in Weavz and any approval rules. You can revoke access from the provider’s account settings.</p>
              )}
              {!workspaceAppsLoadingCurrent && !workspaceAppsErrorCurrent && selectedNoAuth && !selectedUnavailable && !selectedExistingApp && (
                <p className="text-sm leading-6 text-muted-foreground">No account is required to add this app.</p>
              )}

              {!workspaceAppsLoadingCurrent && !workspaceAppsErrorCurrent && selectedNeedsAdvancedSettings && (
                <div className="rounded-lg border p-3 text-sm text-muted-foreground">
                  This app uses advanced account routing. Review its workspace settings.
                  <Button variant="link" asChild className="ml-1 h-auto p-0"><Link to="/workspaces/$workspaceId" params={{ workspaceId }}>Open settings</Link></Button>
                </div>
              )}
              {!workspaceAppsLoadingCurrent && !workspaceAppsErrorCurrent && selectedNeedsAccountReview && <div className="rounded-lg border p-3 text-sm text-muted-foreground">We could not determine which account applies. Review the app settings before continuing.<Button variant="link" asChild className="ml-1 h-auto p-0"><Link to="/workspaces/$workspaceId" params={{ workspaceId }}>Open settings</Link></Button></div>}
              {connectionError && <p ref={connectionErrorRef} tabIndex={-1} role="alert" className="rounded text-sm text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{connectionError}</p>}
              {!workspaceAppsLoadingCurrent && !workspaceAppsErrorCurrent && selectedAlreadyAvailable ? (
                <p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">{selectedNoAuth ? 'This app is already available in the workspace. No account is required.' : 'This shared account is already available to authorized AI in this workspace. No new connection is needed.'}</p>
              ) : !workspaceAppsLoadingCurrent && !workspaceAppsErrorCurrent && !selectedUnavailable && !selectedRequiresConnection && selectedExistingApp?.connected ? (
                <p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">No account is required. This app is already available in the workspace.</p>
              ) : !workspaceAppsLoadingCurrent && !workspaceAppsErrorCurrent && !selectedUnavailable && !canConfigureSelectedApp && !selectedNeedsAdvancedSettings ? (
                <p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">{selectedNoAuth ? 'An owner or admin needs to add this app to the workspace.' : audience === 'fixed' && selectedSharedApp ? 'An owner or admin needs to connect this shared account.' : 'An owner or admin needs to add this app to the workspace. After it is enabled, you can connect your account.'}</p>
              ) : null}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end [&>button]:h-auto [&>button]:min-h-10 [&>button]:whitespace-normal [&>button]:py-2">
                <Button variant="outline" onClick={closePicker} disabled={busy}>Cancel</Button>
                {selectedAlreadyAvailable || (!selectedRequiresConnection && selectedExistingApp) || selectedUnavailable || selectedNeedsAdvancedSettings || selectedNeedsAccountReview || !canConfigureSelectedApp || selectedNeedsAliasChoice || selectedAliasMissing || workspaceAppsLoadingCurrent || workspaceAppsErrorCurrent || !selectedApp ? (
                  <Button disabled>
                    {workspaceAppsLoadingCurrent ? 'Checking app setup…' : workspaceAppsErrorCurrent ? 'App check unavailable' : selectedUnavailable ? 'App status unavailable' : selectedAlreadyAvailable || (!selectedRequiresConnection && selectedExistingApp?.connected) ? 'Already available' : selectedNeedsAliasChoice ? 'Choose an account' : selectedAliasMissing ? 'App unavailable' : selectedNeedsAdvancedSettings || selectedNeedsAccountReview ? 'Open settings to manage' : audience === 'fixed' && selectedSharedApp && !mayManageTeam ? 'Ask an owner or admin' : 'Unavailable'}
                  </Button>
                ) : (
                  <Button onClick={startSelectedConnection} disabled={busy || (selectedNeedsAuthChoice && !selectedAuthMethodKey)}>
                    {busy && <Loader2 className="size-4 animate-spin" />}
                    {busy ? (selectedNoAuth ? 'Adding app…' : 'Connecting…') : !selectedRequiresConnection ? 'Add app' : selectedExistingApp?.connection ? (audience === 'fixed' ? 'Reconnect shared account' : 'Reconnect my account') : (audience === 'fixed' ? 'Connect shared account' : 'Connect my account')}
                    {!busy && <ArrowRight className="size-4" />}
                  </Button>
                )}
                {selectedAlreadyAvailable && mayManageTeam && selectedRequiresConnection && (
                  <Button variant="outline" onClick={startSelectedConnection} disabled={busy}>
                    {busy && <Loader2 className="size-4 animate-spin" />}
                    Reconnect shared account
                  </Button>
                )}
              </div>
            </div>
          ) : <div className="py-10">{catalogLoading || (!catalogLoaded && !catalogError) ? <p role="status" className="text-sm text-muted-foreground">Loading app details…</p> : <><p role="alert" className="text-sm text-muted-foreground">{catalogError ? 'App details could not load.' : 'This app is not available.'}</p><Button variant="outline" className="mt-4" onClick={() => void loadCatalog()}>Try again</Button></>}</div>}
          {busy && (
            <p role="status" className="text-sm text-muted-foreground">
              {selectedNoAuth ? 'Adding this app. If you stop checking, it may still be added. Check your apps before trying again.' : 'Finish connecting in the secure popup. If you stop checking, the connection may still complete. Check your apps before trying again.'}
            </p>
          )}
          {busy && <Button variant="outline" onClick={() => { focusAfterStop.current = true; cancelConnection(); setConnectionError(selectedNoAuth ? 'Stopped checking. The app may still be added; check your apps before trying again.' : 'Stopped checking. The connection may still complete; check your apps before trying again.') }}>Stop checking</Button>}
</section><a className="inline-block min-h-10 text-sm text-primary underline underline-offset-4" href="https://weavz.io/contact?subject=Getting+started" target="_blank" rel="noopener noreferrer">Get help connecting</a></div>{selectedApp && <AppToolsPreview name={selectedApp.name} noAuth={selectedNoAuth} workspaceId={workspaceId} />}</div>
  if (integrationName || picker) return setupPage
  const needsAttention = workspaceAppsReady ? appsNeedingAttention(workspaceApps) : []
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {onboarding ? 'Connect your first app' : 'Apps'}
          </h1>
          <p className="mt-2 max-w-xl text-sm text-muted-foreground">
            Add apps for your AI. Connect an account when an app needs one.
          </p>
        </div>
        <div className="flex gap-2">
          <Button disabled={busy || !workspaceId} onClick={() => { setTab('all'); setPicker(false) }}>
            <Plus className="size-4" />
            Add app
          </Button>
        </div>
      </div>
      {!loading && !workspaceId && !error && <section className="rounded-xl border p-6"><h2 className="font-semibold">Let’s prepare your apps</h2><p className="mt-2 text-sm text-muted-foreground">Set up a space, then add an app. Connect an account if the app needs one.</p><Button className="mt-4" disabled={busy} onClick={() => void prepareSpace()}>{busy ? 'Preparing…' : 'Get started'}</Button></section>}
      {onboarding && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/40 p-4"><p className="text-sm text-muted-foreground">Add an app here, then add Weavz to your AI client.</p><Button asChild variant="outline"><Link to="/ai-clients">AI client setup<ArrowRight className="size-4" /></Link></Button></div>}
      {showClientHandoff && !onboarding && tab === 'connected' && !loading && !error && apps.some(app => app.connected) && (
        <section aria-labelledby="client-handoff-heading" className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-muted/30 p-4 sm:p-5">
          <div><h2 id="client-handoff-heading" className="font-semibold">Next, set up your AI client</h2><p className="mt-1 text-sm text-muted-foreground">Choose the AI you use and follow its setup instructions, or add more apps first.</p></div>
          <div className="flex flex-wrap gap-2"><Button asChild><Link to="/ai-clients">Set up your AI<ArrowRight className="size-4" /></Link></Button><Button variant="ghost" onClick={() => setShowClientHandoff(false)}>Not now</Button></div>
        </section>
      )}
      {workspaceAppsErrorCurrent && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-sm"><p>Account status could not be checked.</p><Button variant="outline" size="sm" onClick={() => setWorkspaceAppsReload(value => value + 1)}>Retry account status</Button></div>}
      {needsAttention.length > 0 && <section aria-labelledby="apps-attention-heading" className="space-y-3 rounded-xl border border-amber-500/40 p-4 sm:p-5"><div><h2 id="apps-attention-heading" className="font-semibold">Accounts needing attention</h2><p className="mt-1 text-sm text-muted-foreground">These accounts are not ready to use. Reconnect them or ask an owner for help.</p></div><div className="divide-y">{needsAttention.map(app => {
        const nextStep = attentionNextStep(app, mayManageTeam)
        return <div key={app.workspaceIntegrationId} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0"><h3 className="break-words text-sm font-medium">{app.displayName}</h3><PersonalAppConnectionDetails app={app} /></div>{nextStep === 'retry' ? <Button variant="outline" size="sm" onClick={() => setWorkspaceAppsReload(value => value + 1)}>Retry app status</Button> : nextStep === 'ask-owner' ? <p className="text-sm text-muted-foreground">Ask an owner or admin to reconnect this shared account.</p> : nextStep === 'settings' ? <Button variant="outline" size="sm" asChild><Link to="/workspaces/$workspaceId" params={{ workspaceId }}>Review settings</Link></Button> : <Button variant="outline" size="sm" disabled={busy} onClick={() => void openExistingApp(app)}>{app.shared ? 'Reconnect shared account' : 'Reconnect my account'}</Button>}</div>
      })}</div></section>}
      <Tabs value={tab} onValueChange={(value) => { if (value === 'all' || value === 'connected' || value === 'shared') setTab(value) }} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabsList className="h-auto gap-1" aria-label="Apps view">
          {(['all', 'connected', 'shared'] as const).map((value) => (
            <TabsTrigger
              key={value}
              value={value}
              className="min-h-9"
            >
              {value[0].toUpperCase() + value.slice(1)}
            </TabsTrigger>
          ))}
        </TabsList>
        {workspaces.length > 1 ? (
          <WorkspaceSelector
            workspaces={workspaces}
            value={workspaceId}
            onValueChange={(value) => {
              cancelConnection()
              setPicker(false)
              setSelectedApp(null)
              setWorkspaceId(value)
            }}
            mode="required"
            className="w-full sm:w-[220px]"
          />
        ) : workspaces[0] ? (
          <p className="text-sm text-muted-foreground">Apps in {workspaces[0].name}</p>
        ) : null}
      </div>
      <TabsContent value={tab} className="mt-0 space-y-6">
      {(!canManageTeam || !freshManager) && workspaceId && (
        <p className="text-xs text-muted-foreground">
          You can connect your own accounts to enabled apps. An owner or admin can add apps or share
          them with the team.
        </p>
      )}
      {tab !== 'all' && <Input
        ref={searchRef}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search your apps"
        aria-label="Search your apps"
      />}
      {tab === 'all' ? <div className="space-y-4">{catalogError && <div role="alert" className="rounded-lg border p-4 text-sm">Apps could not load. <Button variant="outline" onClick={() => void loadCatalog()}>Try again</Button></div>}<AppCatalog integrations={catalog} loading={catalogLoading || (!catalogLoaded && !catalogError)} unavailable={catalogError} connected={new Set((workspaceAppsReady ? workspaceApps : []).filter(app => app.connected).map(app => app.integrationName))} onSelect={app => void navigate({ to: '/apps/$integrationName', params: { integrationName: app.name } })} /></div> : error ? (
        <div className="rounded-xl border p-6">
          <p>Your apps could not refresh.</p>
          <Button
            variant="outline"
            className="mt-3"
            onClick={() => setReload((value) => value + 1)}
          >
            <RefreshCw className="size-4" />
            Try again
          </Button>
        </div>
      ) : loading ? (
        <p role="status" className="py-10 text-sm text-muted-foreground">
          Loading your apps…
        </p>
      ) : apps.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {apps.map((app) => (
            <div
              key={app.workspaceIntegrationId}
              className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4"
            >
              <div className="flex min-w-0 items-start gap-3">
                {app.logoUrl && (
                  <img src={app.logoUrl} alt="" className="size-10 shrink-0 rounded-lg bg-white p-1 object-contain" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium">{app.displayName}</p>
                  <PersonalAppConnectionDetails app={app} />
                  {app.shared && app.requiresConnection && !app.connected && !mayManageTeam && (
                    <p className="mt-1 text-xs text-muted-foreground">Ask an owner or admin to connect this shared account.</p>
                  )}
                </div>
              </div>
              <div className="mt-auto flex min-w-0 items-center gap-2">
                {!app.available ? (
                  <Button variant="outline" size="sm" className="h-auto min-h-11 min-w-0 flex-1 whitespace-normal py-2" disabled={busy || loading} onClick={() => { setReload(value => value + 1); setWorkspaceAppsReload(value => value + 1) }}>
                    <RefreshCw className="size-4" />Retry app status
                  </Button>
                ) : app.advanced || app.connectionAmbiguous ? (
                  <Button variant="outline" size="sm" className="h-auto min-h-11 min-w-0 flex-1 whitespace-normal py-2" asChild>
                    <Link to="/workspaces/$workspaceId" params={{ workspaceId }}>
                      Settings
                    </Link>
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-auto min-h-11 min-w-0 flex-1 whitespace-normal py-2"
                    disabled={
                      busy ||
                      (app.shared && !mayManageTeam) ||
                      !app.available ||
                      app.connectionStrategy === 'per_user_with_fallback' ||
                      !app.requiresConnection ||
                      (app.shared && app.connected && !mayManageTeam)
                    }
                    onClick={() => void openExistingApp(app)}
                  >
                    {busy ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : !app.available ? (
                      'Unavailable'
                    ) : !app.requiresConnection ? (
                      'No account required'
                    ) : app.shared && app.connected && !mayManageTeam ? (
                      'Already available'
                    ) : app.shared && !mayManageTeam ? (
                      'Ask an owner or admin'
                    ) : app.connected ? (
                      app.shared ? 'Reconnect shared account' : 'Reconnect my account'
                    ) : app.shared ? (
                      app.connection ? 'Reconnect shared account' : 'Connect shared account'
                    ) : (
                      app.connection ? 'Reconnect my account' : 'Connect my account'
                    )}
                  </Button>
                )}
                {app.connection &&
                  app.connectionStrategy !== 'per_user_with_fallback' &&
                  (!app.shared || (canManageTeam && freshManager)) && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-11 shrink-0"
                          disabled={busy || disconnecting}
                          aria-label={`More actions for ${app.displayName}`}
                        >
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setDisconnectTarget(app)}>
                          Disconnect
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed px-6 py-12 text-center">
          <h2 className="font-medium">
            {search
              ? 'No matching apps'
              : tab === 'shared'
                ? 'No shared apps yet'
                : needsAttention.length
                  ? 'No apps ready yet'
                : 'Start with an app you use every day'}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            {search
              ? 'Try another search or clear it to see your apps.'
              : tab === 'connected' && needsAttention.length
              ? 'Reconnect an account above or add another app to get started.'
              : tab === 'shared'
              ? 'An owner or admin can add apps for this workspace’s team. Some apps also need an account.'
              : 'Add an app for your AI. Some apps need an account; others are ready without one.'}
          </p>
          {search ? (
            <Button variant="outline" className="mt-5" onClick={() => { setSearch(''); searchRef.current?.focus() }}>Clear search</Button>
          ) : (tab !== 'shared' || mayManageTeam) && (
            <Button className="mt-5" onClick={() => { setTab('all'); setPicker(false) }} disabled={!workspaceId}>
              {tab === 'shared' ? 'Add a team app' : 'Browse apps'}
              <ArrowRight className="size-4" />
            </Button>
          )}
        </div>
      )}
      {tab !== 'all' && hasMore && (
        <Button
          variant="outline"
          onClick={async () => {
            const request = generation.current
            try {
              const next = await api.personal.apps(workspaceId, {
                tab,
                search,
                offset: apps.length,
              })
              if (request === generation.current) {
                setApps((current) => [...current, ...next.apps])
                setHasMore(next.hasMore)
              }
            } catch (error) {
              if (request === generation.current) toastApiError(error, 'Could not load more apps')
            }
          }}
        >
          Load more apps
        </Button>
      )}
      </TabsContent>
      </Tabs>

      <p className="text-xs text-muted-foreground">
        Accounts stay in the selected workspace.{' '}
        <Link to="/overview" className="underline underline-offset-4">
          Connect your AI and try a task
        </Link>
        .{' '}
        <a href="https://weavz.io/docs/guides/connect-your-apps" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">Account setup guide</a>
      </p>
      <Dialog
        open={Boolean(disconnectTarget)}
        onOpenChange={(open) => {
          if (!open && !disconnecting) setDisconnectTarget(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Disconnect {disconnectTarget?.displayName}?</DialogTitle>
            <DialogDescription>
              {disconnectTarget?.shared
                ? 'Your team will stop using this account through this app. Other apps using the saved connection keep working.'
                : 'Your AI will stop using this account. You can reconnect it later.'}
              {' '}To revoke the provider’s permission as well, check its account settings. Revoking there may affect other apps.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              disabled={disconnecting}
              onClick={() => setDisconnectTarget(null)}
            >
              Keep connected
            </Button>
            <Button
              variant="destructive"
              disabled={disconnecting}
              onClick={() => void disconnect()}
            >
              {disconnecting && <Loader2 className="size-4 animate-spin" />}
              {disconnecting ? 'Disconnecting…' : 'Disconnect'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

    </div>
  )
}
