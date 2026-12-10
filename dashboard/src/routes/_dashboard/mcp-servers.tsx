import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'

export const Route = createFileRoute('/_dashboard/mcp-servers')({ component: LegacyMcpIndex })
function LegacyMcpIndex() {
  const navigate = useNavigate()
  useEffect(() => {
    const workspaceId = new URL(window.location.href).searchParams.get('workspaceId')
    if (workspaceId && /^[a-f0-9-]{36}$/i.test(workspaceId)) {
      void navigate({ to: '/workspaces/$workspaceId', params: { workspaceId }, search: { tab: 'mcp' }, replace: true })
    } else void navigate({ to: '/workspaces', replace: true })
  }, [navigate])
  return <div className="space-y-3"><p className="text-sm text-muted-foreground">MCP endpoints are now part of MCP Workspaces.</p><Button asChild variant="outline"><Link to="/workspaces">Open MCP Workspaces</Link></Button></div>
}
