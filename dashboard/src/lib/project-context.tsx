import { Fragment, createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react'
import { api, type ProjectContextResponse } from '@/lib/api'
import { useCanManageOrganization, DashboardIdentityContext } from '@/lib/dashboard-authority'
import { WORKSPACES_CHANGED_EVENT, setActiveWorkspaceId } from '@/lib/workspace-url'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

type ProjectSetupState = { data: ProjectContextResponse | null; loading: boolean; error: string; refresh: () => Promise<void>; setup: (workspaceId?: string) => Promise<void>; saving: boolean }
const ProjectSetupContext = createContext<ProjectSetupState | null>(null)
export function ProjectSetupProvider({ children }: { children: ReactNode }) {
  const identity = useContext(DashboardIdentityContext)
  const [data, setData] = useState<ProjectContextResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  const setupInFlight = useRef(false)
  const refresh = useCallback(async () => {
    if (setupInFlight.current) return
    const request = ++generation.current
    setLoading(true); setError('')
    try {
      const result = await api.projectContext.get()
      if (request !== generation.current || result.orgId !== identity?.orgId) return
      setData(result)
      if (result.workspace) setActiveWorkspaceId(result.workspace.id)
    } catch (error) { if (request === generation.current) setError(error instanceof Error ? error.message : 'Your Project could not load. Try again.') }
    finally { if (request === generation.current) setLoading(false) }
  }, [identity?.orgId])
  useEffect(() => { setData(null); void refresh(); return () => { generation.current += 1 } }, [refresh])
  useEffect(() => {
    const onWorkspacesChanged = () => { setData(null); void refresh() }
    const onFocus = () => { if (!document.hidden) void refresh() }
    window.addEventListener(WORKSPACES_CHANGED_EVENT, onWorkspacesChanged)
    window.addEventListener('focus', onFocus)
    return () => { window.removeEventListener(WORKSPACES_CHANGED_EVENT, onWorkspacesChanged); window.removeEventListener('focus', onFocus) }
  }, [refresh])
  async function setup(workspaceId?: string) {
    if (setupInFlight.current) return
    setupInFlight.current = true
    setSaving(true); setError('')
    const request = ++generation.current
    try {
      const result = await api.projectContext.setup(workspaceId ? { workspaceId } : {})
      if (request !== generation.current || result.orgId !== identity?.orgId) return
      setData(result)
      if (result.workspace) setActiveWorkspaceId(result.workspace.id)
    } catch (error) { if (request === generation.current) setError(error instanceof Error ? error.message : 'Your Project could not be prepared. Try again.') }
    finally { setupInFlight.current = false; if (request === generation.current) { setSaving(false); setLoading(false) } }
  }
  return <ProjectSetupContext.Provider value={{ data, loading, error, refresh, setup, saving }}>{children}</ProjectSetupContext.Provider>
}
export function useProjectSetup() {
  const value = useContext(ProjectSetupContext)
  if (!value) throw new Error('Project setup requires the dashboard provider')
  return value
}
export function ProjectSetupBoundary({ children }: { children: ReactNode }) {
  const { data, loading, error, refresh, setup, saving } = useProjectSetup()
  const mayManage = useCanManageOrganization() && data?.canManage
  if (data?.status === 'ready' && data.workspace) return <Fragment key={data.workspace.id}>{children}</Fragment>
  if (loading) return <div role="status" aria-label="Loading your Project" className="space-y-4"><Skeleton className="h-8 w-48" /><Skeleton className="h-44 w-full rounded-xl" /></div>
  return <section className="mx-auto max-w-2xl space-y-5 rounded-xl border p-6 sm:p-8">
    <div><h2 className="text-xl font-semibold">{data?.status === 'selection_required' ? 'Choose this Project’s default setup' : data?.status === 'default_unavailable' ? 'Your saved setup is unavailable' : 'Let’s prepare your Project'}</h2><p className="mt-3 text-sm leading-6 text-muted-foreground">{data?.status === 'selection_required' ? 'This Project has more than one setup. Your choice becomes the dashboard default for everyone in this Project. Existing AI connections keep their current setup.' : data?.status === 'default_unavailable' ? 'The saved setup may have been removed or suspended. An owner or admin can choose a new dashboard default for this Project. Existing AI connections keep their current setup.' : 'We’ll prepare a place for your apps and customer connections. You can change advanced settings later.'}</p></div>
    {error && <p role="alert" className="flex items-start gap-2 text-sm text-destructive"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{error}</p>}
    {mayManage && data?.candidates?.length ? <div className="space-y-2">{data.candidates.map(candidate => <Button key={candidate.id} variant="outline" className="h-auto min-h-12 w-full justify-start whitespace-normal py-3 text-left" disabled={saving} onClick={() => void setup(candidate.id)}>Use {candidate.name} as default</Button>)}</div> : mayManage && data?.status === 'needs_setup' ? <Button disabled={saving} onClick={() => void setup()}>{saving && <Loader2 className="size-4 animate-spin" />}{saving ? 'Preparing…' : 'Prepare Project'}</Button> : data && !mayManage ? <p className="text-sm text-muted-foreground">Ask a Project owner or admin to complete this setup.</p> : null}
    <Button variant="ghost" disabled={saving} onClick={() => void refresh()}><RefreshCw className="size-4" />Try again</Button>
  </section>
}
