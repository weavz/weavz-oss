import { createFileRoute } from '@tanstack/react-router'
import { useContext, useEffect, useState } from 'react'
import { SkillsWorkspace } from '@/components/skills/skills-workspace'
import { Button } from '@/components/ui/button'
import { api, skillsApi, type Workspace } from '@/lib/api'
import { DashboardIdentityContext } from '@/lib/dashboard-authority'
import { selectAvailableWorkspace } from '@/lib/dashboard-workspaces'
import { getWorkspaceIdFromUrl, setWorkspaceIdInUrl } from '@/lib/workspace-url'

export const Route = createFileRoute('/_dashboard/skills')({ component: SkillsPage })

function SkillsPage() {
  const identity = useContext(DashboardIdentityContext)
  const authorityKey = JSON.stringify(identity ? [identity.userId, identity.orgId] : null)
  return <ScopedSkillsPage key={authorityKey} authorityKey={authorityKey} />
}

function ScopedSkillsPage({ authorityKey }: { authorityKey: string }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [workspaceId, setWorkspaceId] = useState('')
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setFailed(false)
    api.workspaces.list({ signal: controller.signal, cache: 'no-store' }).then(data => {
      if (controller.signal.aborted) return
      setWorkspaces(data.workspaces)
      const requested = new URLSearchParams(window.location.search).get('workspaceId')
      const unavailable = Boolean(requested && !data.workspaces.some(workspace => workspace.id === requested))
      setUnavailable(unavailable)
      const selected = unavailable ? '' : selectAvailableWorkspace(data.workspaces, getWorkspaceIdFromUrl(), data.workspaces[0]?.id || '')
      setWorkspaceId(selected)
      if (selected) setWorkspaceIdInUrl(selected)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [revision])
  if (loading) return <p role="status" className="text-sm text-muted-foreground">Loading your Skills workspace…</p>
  if (failed) return <div role="alert" className="space-y-3"><p>Your workspaces could not be loaded.</p><Button variant="outline" onClick={() => setRevision(value => value + 1)}>Try again</Button></div>
  return <SkillsWorkspace authorityKey={authorityKey} workspaces={workspaces} initialWorkspaceId={workspaceId} initialWorkspaceUnavailable={unavailable} client={skillsApi} />
}
