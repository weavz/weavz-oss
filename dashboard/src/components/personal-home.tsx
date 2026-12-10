import { ProjectSetupBoundary, useProjectSetup } from '@/lib/project-context'
import { useContext, useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Cable, Copy, ShieldCheck, Sparkles } from 'lucide-react'
import { api } from '@/lib/api'
import { workspaceSearch } from '@/lib/workspace-url'
import { WorkspaceClientSetup } from '@/components/weavz-client-setup'
import { Button } from '@/components/ui/button'
import { DashboardIdentityContext, useCanManageOrganization } from '@/lib/dashboard-authority'
import { readClientGuideProgress } from '@/lib/client-guide-progress'
import { appStatusText, clientSetupText, FIRST_TASK_EXAMPLE, firstSuccessText, visibleFirstRunSnapshot, visibleGuideDismissal, type FirstSuccess, type LoadState } from '@/lib/first-run-status'
import { copyToClipboard } from '@/lib/utils'

function FirstTaskExample({ suggested }: { suggested: boolean }) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  async function copyExample() {
    setCopyState(await copyToClipboard(FIRST_TASK_EXAMPLE) ? 'copied' : 'failed')
  }
  return <div className="mt-3 max-w-xl space-y-2">
    <p className="rounded-lg bg-muted/50 p-3 text-sm leading-6">{FIRST_TASK_EXAMPLE}</p>
    <div className="flex flex-wrap items-center gap-3"><Button type="button" size="sm" variant={suggested ? 'default' : 'outline'} onClick={() => void copyExample()}><Copy className="size-4" />{copyState === 'copied' ? 'Example copied' : 'Copy example request'}</Button><span role="status" className="text-xs text-muted-foreground">{copyState === 'copied' ? 'Paste this in your AI client.' : copyState === 'failed' ? 'Copy the example text above manually.' : ''}</span></div>
  </div>
}

export function PersonalHome(props: { clientsOnly?: boolean }) { return <ProjectSetupBoundary><PersonalHomeContent {...props} /></ProjectSetupBoundary> }
function PersonalHomeContent({ clientsOnly = false }: { clientsOnly?: boolean }) {
  const project = useProjectSetup()
  const canManage = useCanManageOrganization()
  const identity = useContext(DashboardIdentityContext)
  const workspace = project.data?.workspace
  const workspaceId = workspace?.id || ''
  const [appsState, setApps] = useState<LoadState<number>>({ state: 'loading' })
  const [pendingState, setPending] = useState<number | null>(null)
  const [firstSuccessState, setFirstSuccess] = useState<LoadState<FirstSuccess>>({ state: 'loading' })
  const [statusErrorState, setStatusError] = useState(false)
  const [statusScope, setStatusScope] = useState('')
  const [statusRetry, setStatusRetry] = useState(0)
  const [guidePreference, setGuidePreference] = useState<{ key: string; dismissed: boolean } | null>(null)
  const currentScope = JSON.stringify([identity?.userId ?? '', identity?.orgId ?? '', workspaceId])
  const { apps, pending, firstSuccess, statusError } = visibleFirstRunSnapshot({ scope: statusScope, apps: appsState, pending: pendingState, firstSuccess: firstSuccessState, statusError: statusErrorState }, currentScope)
  const guideKey = identity && workspaceId ? `weavz:first-run-dismissed:v1:${identity.userId}:${identity.orgId}:${workspaceId}` : ''
  const guideDismissed = visibleGuideDismissal(guidePreference, guideKey)
  useEffect(() => {
    try { setGuidePreference({ key: guideKey, dismissed: Boolean(guideKey) && window.localStorage.getItem(guideKey) === '1' }) }
    catch { setGuidePreference({ key: guideKey, dismissed: false }) }
  }, [guideKey])
  function setGuideVisibility(dismissed: boolean) {
    setGuidePreference({ key: guideKey, dismissed })
    try { if (guideKey) window.localStorage.setItem(guideKey, dismissed ? '1' : '0') } catch { /* The guide remains usable without browser storage. */ }
  }
  useEffect(() => {
    let cancelled = false
    setStatusScope(currentScope); setApps({ state: 'loading' }); setPending(null); setFirstSuccess({ state: 'loading' }); setStatusError(false)
    if (!workspaceId || clientsOnly) return
    const failed = () => { if (!cancelled) setStatusError(true) }
    void api.personal.apps(workspaceId, { tab: 'connected', limit: 1 }).then(result => { if (!cancelled) setApps({ state: 'loaded', value: result.total }) }).catch(() => { if (!cancelled) setApps({ state: 'error' }) })
    void api.approvals.list({ workspaceId, status: 'pending', limit: 20 }).then(result => { if (!cancelled) setPending(result.approvals.length) }).catch(failed)
    void api.personal.firstSuccess(workspaceId).then(result => { if (!cancelled) setFirstSuccess({ state: 'loaded', value: result }) }).catch(() => { if (!cancelled) setFirstSuccess({ state: 'error' }) })
    return () => { cancelled = true }
  }, [workspaceId, clientsOnly, statusRetry, currentScope])
  const scope = workspaceSearch(workspaceId)
  const clientProgress = readClientGuideProgress(identity, workspaceId)
  const appsReady = apps.state === 'loaded' && apps.value > 0
  const verifiedSuccess = firstSuccess.state === 'loaded' && firstSuccess.value.verified
  return <div className="mx-auto max-w-5xl space-y-8">
    <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div><h1 className="text-3xl font-semibold tracking-tight">{clientsOnly ? 'Connect your AI' : 'Your apps. In your AI.'}</h1><p className="mt-3 max-w-xl text-sm leading-6 text-muted-foreground">{clientsOnly ? 'Install Weavz in the AI client you already use. Follow the instructions here, then try a task in your client.' : 'Bring your apps and Skills to Claude, ChatGPT, Codex and the AI clients you already use.'}</p></div>
    </header>
    {!clientsOnly && pending !== null && pending > 0 && <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-primary/40 bg-primary/5 p-5"><div className="flex items-center gap-3"><ShieldCheck className="size-5 shrink-0 text-primary" /><p className="text-sm">{pending}{pending === 20 ? '+' : ''} pending approval {pending === 1 ? 'request' : 'requests'} in this workspace. Open a request to see if you can decide.</p></div><Button asChild><Link to="/approvals" search={scope}>Review requests<ArrowRight className="size-4" /></Link></Button></div>}
    {!clientsOnly && workspace && (guideDismissed === null ? <p role="status" className="text-sm text-muted-foreground">Loading your setup guide…</p> : guideDismissed ? <div className="flex flex-wrap items-center justify-between gap-3 border-y py-4"><p className="text-sm text-muted-foreground">Your setup guide is hidden.</p><Button variant="outline" onClick={() => setGuideVisibility(false)}>Show setup guide</Button></div> : <section aria-labelledby="first-run-heading" className="rounded-xl border p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="first-run-heading" className="text-lg font-semibold">Get started with your AI</h2><p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">Add an app, connect an account if needed, then set up your AI client and try a task.</p></div><div className="flex flex-wrap items-center gap-2"><button type="button" className="min-h-10 rounded px-2 text-sm text-muted-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setStatusRetry(value => value + 1)}>Refresh status</button><button type="button" className="min-h-10 rounded px-2 text-sm text-muted-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setGuideVisibility(true)}>Explore on my own</button></div></div>
      <ol className="mt-5 divide-y border-y">
        <li className="flex flex-wrap items-center justify-between gap-3 py-4"><div><h3 className="text-sm font-semibold">1. Choose an app</h3><p className="mt-1 text-sm text-muted-foreground" role="status" aria-atomic="true">{appStatusText(apps)}</p></div><Button asChild variant={apps.state === 'loaded' && apps.value === 0 ? 'default' : 'outline'}><Link to="/apps" search={scope}>{appsReady ? 'Manage apps' : 'Browse apps'}<ArrowRight className="size-4" /></Link></Button></li>
        <li className="flex flex-wrap items-center justify-between gap-3 py-4"><div><h3 className="text-sm font-semibold">2. Set up your AI client</h3><p className="mt-1 text-sm text-muted-foreground">{clientSetupText(clientProgress?.clientName, firstSuccess)}</p></div><Button asChild variant={appsReady && !clientProgress && firstSuccess.state === 'loaded' && !verifiedSuccess ? 'default' : 'outline'}><Link to="/ai-clients">{verifiedSuccess ? 'View client setup' : 'Choose a client'}<ArrowRight className="size-4" /></Link></Button></li>
        <li className="flex flex-wrap items-center justify-between gap-3 py-4"><div><h3 className="text-sm font-semibold">3. Try a task and review activity</h3><p className="mt-1 max-w-xl text-sm leading-6 text-muted-foreground" role="status" aria-atomic="true">{firstSuccessText(firstSuccess)}</p>{!verifiedSuccess && <FirstTaskExample suggested={Boolean(appsReady && clientProgress)} />}</div><Button asChild variant={appsReady && verifiedSuccess ? 'default' : 'outline'}><Link to="/activity" search={firstSuccess.state === 'loaded' && firstSuccess.value.eventId ? { eventId: firstSuccess.value.eventId } : undefined}>{verifiedSuccess ? 'View successful call' : 'View activity'}<ArrowRight className="size-4" /></Link></Button></li>
      </ol>
    </section>)}
    {clientsOnly && (workspace?.mcpServer ? <WorkspaceClientSetup workspace={workspace} /> : <section className="space-y-4 rounded-xl border p-6"><h2 className="text-lg font-semibold">Prepare your AI connection</h2><p className="max-w-xl text-sm leading-6 text-muted-foreground">{canManage ? 'This existing setup needs its AI endpoint prepared before you can connect a client. Your app and account settings stay in place.' : 'Ask a Project owner or admin to prepare the AI connection for this setup.'}</p>{project.error && <p role="alert" className="text-sm text-destructive">{project.error}</p>}{canManage && <Button disabled={project.saving} onClick={() => void project.setup()}>{project.saving ? 'Preparing…' : 'Prepare AI connection'}</Button>}</section>)}
    {!clientsOnly && <section className="flex flex-wrap items-start justify-between gap-4 border-t pt-7"><div><h2 className="flex items-center gap-2 font-semibold"><Sparkles className="size-5 text-primary" />Teach your AI how you work</h2><p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">Save a repeatable task as a Skill and use it from your connected AI clients.</p></div><Button asChild variant="outline"><Link to="/skills">Explore Skills<ArrowRight className="size-4" /></Link></Button></section>}
    {statusError && <p role="status" className="text-sm text-muted-foreground">Some setup or approval status could not refresh. <button type="button" onClick={() => setStatusRetry(value => value + 1)} className="min-h-11 rounded px-1 underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Refresh status</button></p>}
  </div>
}
