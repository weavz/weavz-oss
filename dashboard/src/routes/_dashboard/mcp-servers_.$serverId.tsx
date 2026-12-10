import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useState, useCallback, useId, useRef } from 'react'
import {
  Plus, Trash2, RefreshCw, Play,
  Copy, Check, Settings2, Loader2, Wrench,
  Server,
  ChevronDown, Globe, Link2,
  Shield, ExternalLink, Code2, AppWindow,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Separator } from '@/components/ui/separator'
import {
  Table, TableHeader, TableBody, TableHead, TableRow, TableCell,
} from '@/components/ui/table'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from '@/components/ui/tooltip'
import { McpModeControl } from '@/components/mcp-mode-control'
import { WeavzClientSetup } from '@/components/weavz-client-setup'
import { useCanManageOrganization } from '@/lib/dashboard-authority'
import { PageHeader } from '@/components/page-header'
import { EmptyState } from '@/components/empty-state'
import { CopyButton } from '@/components/copy-button'
import {
  ConnectionSelectItemLabel,
  ConnectionSelectValue,
  connectionTextValue,
} from '@/components/connection-identity'
import { InfoHint } from '@/components/info-hint'
import { IntegrationLogo } from '@/components/integration-logo'
import { IntegrationPicker } from '@/components/integration-picker'
import { ActionPicker } from '@/components/action-picker'
import { PropertyRenderer } from '@/components/property-renderer'
import { EndUserExternalIdSelector } from '@/components/end-user-external-id-selector'
import { CodeModeApprovalWaitControl } from '@/components/code-mode-approval-wait-control'
import {
  api, type McpServer, type McpServerTool, type Integration, type IntegrationAction,
  type Connection, type InputPartial, type WorkspaceIntegration, type EndUser, ApiError,
} from '@/lib/api'
import { mergePartialValues } from '@/lib/partial-utils'
import { integrationUsesConnections, workspaceIntegrationRequiresEndUserState } from '@/lib/workspace-integration-settings'
import { toast } from 'sonner'
import { cn, copyToClipboard, formatDate } from '@/lib/utils'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'
import { DynamicDashboardPreview, extractDynamicDashboardEnvelope } from '@/components/dynamic-dashboard-preview'

export const Route = createFileRoute('/_dashboard/mcp-servers_/$serverId')({
  component: McpServerDetailPage,
})

// ── Main page ────────────────────────────────────────────────────────

interface McpServerDetailSnapshot {
  server: McpServer
  tools: McpServerTool[]
  integrationList: Integration[]
  workspaceIntegrations: WorkspaceIntegration[]
  connections: Connection[]
  endUsers: EndUser[]
}

function mcpServerDetailCacheKey(serverId: string) {
  return `mcp-servers:detail:${serverId}`
}

function McpServerDetailPage() {
  const canManage = useCanManageOrganization()
  const { serverId } = Route.useParams()
  const cacheKey = mcpServerDetailCacheKey(serverId)
  const cachedSnapshot = useRef(readDashboardRouteCache<McpServerDetailSnapshot>(cacheKey)).current
  const [server, setServer] = useState<McpServer | null>(() => cachedSnapshot?.server ?? null)
  const [tools, setTools] = useState<McpServerTool[]>(() => cachedSnapshot?.tools ?? [])
  const [integrationList, setIntegrationList] = useState<Integration[]>(() => cachedSnapshot?.integrationList ?? [])
  const [workspaceIntegrations, setWorkspaceIntegrations] = useState<WorkspaceIntegration[]>(() => cachedSnapshot?.workspaceIntegrations ?? [])
  const [connections, setConnections] = useState<Connection[]>(() => cachedSnapshot?.connections ?? [])
  const [endUsers, setEndUsers] = useState<EndUser[]>(() => cachedSnapshot?.endUsers ?? [])
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [addToolOpen, setAddToolOpen] = useState(false)
  const [testTool, setTestTool] = useState<McpServerTool | null>(null)
  const [deleteToolId, setDeleteToolId] = useState<string | null>(null)
  const [regeneratedToken, setRegeneratedToken] = useState<{ serverId: string; token: string } | null>(null)
  const [regeneratingToken, setRegeneratingToken] = useState(false)
  const [confirmRegeneration, setConfirmRegeneration] = useState(false)
  const regenerateButtonRef = useRef<HTMLButtonElement>(null)

  const integrationMap = new Map(integrationList.map(p => [p.name, p]))
  const workspaceIntegrationMap = new Map(workspaceIntegrations.map(p => [p.id, p]))

  const load = useCallback(() => {
    if (!readDashboardRouteCache<McpServerDetailSnapshot>(mcpServerDetailCacheKey(serverId))) {
      setLoading(true)
    }
    Promise.all([
      api.mcpServers.get(serverId),
      api.integrations.list(),
      api.connections.list(),
    ])
      .then(async ([serverData, integrationData, connData]) => {
        const [workspaceIntegrationData, endUserData] = serverData.server.workspaceId
          ? await Promise.all([
              api.workspaceIntegrations.list(serverData.server.workspaceId),
              api.endUsers.list(serverData.server.workspaceId),
            ])
          : [{ integrations: [] }, { endUsers: [] }]
        const snapshot: McpServerDetailSnapshot = {
          server: serverData.server,
          tools: serverData.tools,
          integrationList: integrationData.integrations,
          workspaceIntegrations: workspaceIntegrationData.integrations,
          endUsers: endUserData.endUsers,
          connections: connData.connections,
        }
        writeDashboardRouteCache(mcpServerDetailCacheKey(serverId), snapshot)
        setServer(snapshot.server)
        setTools(snapshot.tools)
        setIntegrationList(snapshot.integrationList)
        setWorkspaceIntegrations(snapshot.workspaceIntegrations)
        setEndUsers(snapshot.endUsers)
        setConnections(snapshot.connections)
      })
      .catch(() => toast.error('Failed to load MCP server'))
      .finally(() => setLoading(false))
  }, [serverId])

  useEffect(() => { load() }, [load])

  const handleServerUpdated = useCallback((nextServer: McpServer) => {
    setServer(nextServer)
    const cached = readDashboardRouteCache<McpServerDetailSnapshot>(mcpServerDetailCacheKey(serverId))
    if (cached) {
      writeDashboardRouteCache(mcpServerDetailCacheKey(serverId), { ...cached, server: nextServer })
    }
  }, [serverId])

  const handleRegenerateToken = async () => {
    if (regeneratingToken) return
    setRegeneratingToken(true)
    try {
      const data = await api.mcpServers.regenerateToken(serverId)
      setRegeneratedToken({ serverId, token: data.bearerToken })
      const copied = await copyToClipboard(data.bearerToken)
      setRegeneratingToken(false)
      setConfirmRegeneration(false)
      if (copied) toast.success('Token regenerated and copied to clipboard')
      else toast.error('Token regenerated, but it could not be copied. Copy it from the field below.')
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to regenerate token')
    } finally {
      setRegeneratingToken(false)
    }
  }

  const handleDeleteTool = async () => {
    if (!deleteToolId) return
    try {
      await api.mcpServers.deleteTool(serverId, deleteToolId)
      const nextTools = tools.filter(t => t.id !== deleteToolId)
      setTools(nextTools)
      const cached = readDashboardRouteCache<McpServerDetailSnapshot>(mcpServerDetailCacheKey(serverId))
      if (cached) {
        writeDashboardRouteCache(mcpServerDetailCacheKey(serverId), { ...cached, tools: nextTools })
      }
      toast.success('Tool removed')
    } catch {
      toast.error('Failed to remove tool')
    }
    setDeleteToolId(null)
  }

  if (loading) {
    return (
      <div>
        <Skeleton className="h-4 w-40 mb-4" />
        <Skeleton className="h-8 w-56 mb-2" />
        <Skeleton className="h-4 w-32 mb-6" />
        <div className="grid gap-4 lg:grid-cols-3 mb-6">
          <Skeleton className="h-48 lg:col-span-2" />
          <Skeleton className="h-48" />
        </div>
        <Skeleton className="h-6 w-24 mb-4" />
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }

  if (!server) {
    return <p className="text-muted-foreground">MCP server not found.</p>
  }

  return (
    <div>
      <PageHeader
        title={server.name}
        description={server.description ?? undefined}
        icon={Server}
        breadcrumbs={[
          { label: 'MCP Workspaces', to: '/workspaces' },
          { label: server.name },
        ]}
      >
        {server.auth?.bearerEnabled && (
          <Button ref={regenerateButtonRef} variant="outline" size="sm" disabled={!canManage || regeneratingToken} onClick={() => setConfirmRegeneration(true)}>
            <RefreshCw className="mr-2 size-3.5" /> Regenerate Bearer
          </Button>
        )}
      </PageHeader>

      <Dialog open={confirmRegeneration} onOpenChange={(open) => { if (!regeneratingToken) setConfirmRegeneration(open) }}>
        <DialogContent onCloseAutoFocus={(event) => { event.preventDefault(); regenerateButtonRef.current?.focus() }}>
          <DialogHeader><DialogTitle>Regenerate bearer token?</DialogTitle><DialogDescription>The current static bearer token will stop working immediately. Clients using it will need the new token to reconnect.</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" disabled={regeneratingToken} onClick={() => setConfirmRegeneration(false)}>Cancel</Button><Button disabled={!canManage || regeneratingToken} onClick={() => void handleRegenerateToken()}>{regeneratingToken ? 'Regenerating…' : 'Regenerate token'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {regeneratedToken?.serverId === serverId && <section aria-labelledby="regenerated-token-title" className="mb-4 space-y-2 rounded-lg border p-4"><h2 id="regenerated-token-title" className="text-sm font-semibold">Regenerated bearer token</h2><p className="text-sm text-muted-foreground">Save this token securely; it may not be available again.</p><Input aria-label="Regenerated bearer token" value={regeneratedToken.token} readOnly onFocus={event => event.currentTarget.select()} className="font-mono text-xs" /></section>}

      {!canManage && <p className="mb-4 text-sm text-muted-foreground">An owner or admin manages endpoint settings. You can connect your AI and use your own authorized accounts.</p>}

      {/* Info Panel */}
      <InfoPanel server={server} endUsers={endUsers} onServerUpdated={handleServerUpdated} />

      <div className="mt-6 rounded-xl border p-5 sm:p-6"><McpModeControl key={server.id} server={server} onUpdated={handleServerUpdated} /></div>

      {/* Tools Section */}
      <div className="flex items-center justify-between mb-4 mt-8">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold">{server.mode === 'CODE' ? 'Registered Integrations' : 'Tools'}</h2>
          <Badge variant="secondary" className="text-xs">{tools.length}</Badge>
          {server.mode === 'CODE' && (
            <Badge variant="outline" className="text-xs gap-1">
              <Code2 className="size-3" /> Code Mode
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          {server.workspaceId ? (
            <Button asChild size="sm">
              <Link
                to="/workspaces/$workspaceId"
                params={{ workspaceId: server.workspaceId }}
                search={{ tab: 'integrations', newIntegration: '1' }}
              >
                <Plus className="mr-2 size-4" /> Add Workspace Integration
              </Link>
            </Button>
          ) : (
            <AddToolDialog
              serverId={serverId}
              integrations={integrationList}
              connections={connections}
              workspaceId={server.workspaceId || undefined}
              open={addToolOpen}
              onOpenChange={setAddToolOpen}
              onCreated={load}
            />
          )}
        </div>
      </div>

      {server.mode === 'CODE' && tools.length > 0 && (
        <p className="text-sm text-muted-foreground mb-4">
          In Code Mode, aliases become callable namespaces such as <code className="text-xs bg-muted px-1 py-0.5 rounded">weavz.office_slack</code>. In Tool Mode, aliases become tool prefixes such as <code className="text-xs bg-muted px-1 py-0.5 rounded">office_slack__send_channel_message</code>. Manage aliases, connection strategy, and action access from the workspace.
        </p>
      )}

      {tools.length === 0 ? (
        <EmptyState
          icon={server.mode === 'CODE' ? Code2 : Wrench}
          title={server.mode === 'CODE' ? 'No integrations registered yet' : 'No tools added yet'}
          description={server.mode === 'CODE'
            ? 'Add a workspace integration to make its allowed actions available via the weavz.* API in Code Mode.'
            : 'Add a workspace integration to expose its allowed actions as MCP tools that AI agents can invoke.'}
          action={!server.workspaceId
            ? { label: server.mode === 'CODE' ? 'Register Integration' : 'Add Tool', onClick: () => setAddToolOpen(true) }
            : undefined}
        >
          {server.workspaceId && (
            <Button asChild>
              <Link
                to="/workspaces/$workspaceId"
                params={{ workspaceId: server.workspaceId }}
                search={{ tab: 'integrations', newIntegration: '1' }}
              >
                Add Workspace Integration
              </Link>
            </Button>
          )}
        </EmptyState>
      ) : (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[40px]" />
                <TableHead>Tool Name</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Connection</TableHead>
                <TableHead className="w-[100px] text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tools.map(tool => {
                const integ = integrationMap.get(tool.integrationName)
                const action = integ?.actions[tool.actionName]
                const conn = tool.connectionId
                  ? connections.find(c => c.id === tool.connectionId)
                  : null
                const workspaceIntegration = tool.sourceWorkspaceIntegrationId
                  ? workspaceIntegrationMap.get(tool.sourceWorkspaceIntegrationId)
                  : null

                return (
                  <TableRow key={tool.id}>
                    {/* Integration icon */}
                    <TableCell>
                      <IntegrationLogo
                        integration={{
                          integrationName: tool.integrationName,
                          displayName: integ?.displayName || tool.integrationName,
                          logoUrl: integ?.logoUrl,
                        }}
                        className="size-7"
                        imageClassName="size-4"
                      />
                    </TableCell>
                    {/* Tool name */}
                    <TableCell>
                      <div>
                        <p className="font-medium text-sm">
                          {tool.displayName || action?.displayName || tool.actionName}
                        </p>
                        <div className="flex items-center gap-1.5">
                          <p className="text-xs text-muted-foreground">
                            {integ?.displayName || tool.integrationName}
                          </p>
                          {tool.integrationAlias !== tool.integrationName && (
                            <Badge variant="outline" className="text-[10px] px-1 py-0 h-4 font-normal text-muted-foreground">
                              {tool.integrationAlias}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    {/* Action name */}
                    <TableCell>
                      <span className="text-sm text-muted-foreground">
                        {action?.displayName || tool.actionName}
                      </span>
                    </TableCell>
                    {/* Source */}
                    <TableCell>
                      {workspaceIntegration ? (
                        <div className="min-w-[140px]">
                          <Badge variant="secondary" className="text-xs font-normal">
                            {workspaceIntegration.alias}
                          </Badge>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Workspace integration
                          </p>
                        </div>
                      ) : (
                        <Badge variant="outline" className="text-xs font-normal">
                          Manual {tool.toolType.toLowerCase()}
                        </Badge>
                      )}
                    </TableCell>
                    {/* Connection info */}
                    <TableCell>
                      {conn ? (
                        <TooltipProvider delayDuration={300}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Link to="/connections" className="inline-flex">
                                <Badge variant="secondary" className="text-xs font-normal gap-1 max-w-[140px] truncate cursor-pointer hover:bg-accent">
                                  <Link2 className="size-3 shrink-0" />
                                  <span className="truncate">{conn.displayName}</span>
                                </Badge>
                              </Link>
                            </TooltipTrigger>
                            <TooltipContent>{conn.externalId} — click to view connections</TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      ) : (
                        <span className="text-xs text-muted-foreground/50">--</span>
                      )}
                    </TableCell>
                    {/* Actions */}
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <TooltipProvider delayDuration={300}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="size-7"
                                onClick={() => setTestTool(tool)}
                                aria-label="Test tool"
                              >
                                <Play className="size-3" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Test tool</TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                        <TooltipProvider delayDuration={300}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="size-7 text-destructive hover:text-destructive"
                                onClick={() => setDeleteToolId(tool.id)}
                                aria-label="Delete"
                                disabled={!canManage}
                              >
                                <Trash2 className="size-3" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Remove tool</TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Card>
      )}

      {/* Delete Tool Confirmation */}
      <Dialog open={!!deleteToolId} onOpenChange={() => setDeleteToolId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove Tool</DialogTitle>
            <DialogDescription>
              This will remove the tool from this MCP server. AI agents will no longer be able to invoke it.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteToolId(null)}>Cancel</Button>
            <Button variant="destructive" disabled={!canManage} onClick={handleDeleteTool}>Remove</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Test Tool Panel */}
      {testTool && (
        <TestToolPanel
          tool={testTool}
          integration={integrationMap.get(testTool.integrationName)}
          workspaceIntegration={testTool.sourceWorkspaceIntegrationId ? workspaceIntegrationMap.get(testTool.sourceWorkspaceIntegrationId) : undefined}
          connections={connections}
          onClose={() => setTestTool(null)}
          server={server}
        />
      )}
    </div>
  )
}

// ── Client setup helpers ─────────────────────────────────────────────

function getMcpServerKey(server: McpServer): string {
  const slug = server.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return `weavz-${slug || server.id.slice(0, 8)}`
}

function jsonString(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

function base64Encode(value: string): string {
  if (typeof window === 'undefined') return ''
  return window.btoa(value)
}

type McpClientSetupGroup = 'desktop' | 'developer' | 'other'

type McpClientSetup = {
  id: string
  label: string
  logo: string
  badge: string
  group: McpClientSetupGroup
  summary: string
  installUrl?: string
  installLabel?: string
  command?: string
  config?: string
  configLabel?: string
  steps: string[]
  note?: string
}

function getMcpClientSetups(server: McpServer): McpClientSetup[] {
  const key = getMcpServerKey(server)
  const endpoint = server.mcpEndpoint
  const cursorConfig = { type: 'http', url: endpoint }
  const cursorInstallUrl = `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(key)}&config=${encodeURIComponent(base64Encode(JSON.stringify(cursorConfig)))}`
  const vscodeInstallConfig = { name: key, type: 'http', url: endpoint }
  const vscodeInstallUrl = `vscode:mcp/install?${encodeURIComponent(JSON.stringify(vscodeInstallConfig))}`
  const claudeInstallUrl = `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=${encodeURIComponent(key)}&connectorUrl=${encodeURIComponent(endpoint)}`
  const codexDesktopInstallUrl = `codex://settings/mcp-settings?name=${encodeURIComponent(key)}&url=${encodeURIComponent(endpoint)}`
  const sdkApiDocsUrl = 'https://weavz.io/docs/api-reference/mcp-servers'
  const oauthEnabled = !!server.auth?.oauthEnabled
  const bearerTokensEnabled = !!server.auth?.endUserBearerTokensEnabled
  const authLabel = oauthEnabled ? 'OAuth' : 'Bearer token'
  const bearerConfigHint = bearerTokensEnabled
    ? 'Issue an end-user bearer token from Advanced auth, then configure it as Authorization: Bearer mcp_... if the client supports custom headers.'
    : 'Configure a bearer token only if static bearer is enabled for this server.'
  const oauthOrBearerStep = oauthEnabled
    ? 'Complete the Weavz OAuth flow when the client asks to authenticate.'
    : bearerConfigHint
  const genericAuthConfig = oauthEnabled
    ? {}
    : { headers: { Authorization: 'Bearer mcp_YOUR_END_USER_TOKEN' } }

  return [
    {
      id: 'chatgpt-desktop',
      label: 'ChatGPT Desktop',
      logo: 'CG',
      badge: 'Manual',
      group: 'desktop',
      summary: 'Enable ChatGPT developer mode, create a custom MCP connector, then paste this hosted MCP endpoint.',
      configLabel: 'Remote MCP connector',
      config: jsonString({
        name: key,
        server_url: endpoint,
        authentication: authLabel,
      }),
      steps: oauthEnabled ? [
        'Open ChatGPT Settings > Apps & Connectors > Advanced settings and enable developer mode if needed.',
        'Create a custom MCP connector and paste the endpoint URL from this panel.',
        'Save the connector. When ChatGPT connects, complete the Weavz OAuth flow and enable it from the composer tools menu.',
      ] : [
        'Add a remote MCP server manually and paste the endpoint.',
        bearerConfigHint,
        'Enable the connector from the composer tools menu after the token is configured.',
      ],
      note: oauthEnabled
        ? 'ChatGPT custom MCP connectors can depend on account, workspace plan, and admin settings. Weavz does not rely on undocumented prefilled ChatGPT install URLs.'
        : 'Use this path only when the client supports bearer headers for remote MCP servers.',
    },
    {
      id: 'claude-desktop',
      label: 'Claude',
      logo: 'Cl',
      badge: 'Prefill',
      group: 'desktop',
      summary: 'Open Claude with the custom connector name and hosted MCP endpoint prefilled.',
      installUrl: oauthEnabled ? claudeInstallUrl : undefined,
      installLabel: oauthEnabled ? 'Open prefilled Claude setup' : undefined,
      configLabel: 'Remote MCP connector',
      config: jsonString({
        name: key,
        connector_url: endpoint,
        authentication: authLabel,
      }),
      steps: oauthEnabled ? [
        'Open the prefilled Claude setup link.',
        'Confirm the connector details, or paste the endpoint manually if Claude only opens settings.',
        'Complete the Weavz OAuth flow when Claude asks to authenticate.',
      ] : [
        'Add a custom connector manually and paste the endpoint.',
        bearerConfigHint,
        'Save the connector after the bearer header is configured.',
      ],
      note: 'Use the remote connector path for Weavz hosted MCP servers. Claude Desktop local extensions are a separate mechanism.',
    },
    {
      id: 'codex-desktop',
      label: 'Codex Desktop',
      logo: 'Cx',
      badge: 'One-click',
      group: 'desktop',
      summary: 'Open Codex Desktop MCP settings for this hosted server.',
      installUrl: oauthEnabled ? codexDesktopInstallUrl : undefined,
      installLabel: oauthEnabled ? 'Open in Codex' : undefined,
      configLabel: 'Codex MCP config',
      config: oauthEnabled
        ? `[mcp_servers.${key}]\nurl = "${endpoint}"`
        : `[mcp_servers.${key}]\nurl = "${endpoint}"\n# Configure Authorization: Bearer mcp_YOUR_END_USER_TOKEN in clients that support custom headers.`,
      steps: oauthEnabled ? [
        'Click Open in Codex and approve the desktop app prompt.',
        'If the server is not prefilled, add a Streamable HTTP MCP server with the endpoint URL.',
        'Start a new Codex thread after saving so the MCP tools are discovered.',
      ] : [
        'Add a Streamable HTTP MCP server with the endpoint URL.',
        bearerConfigHint,
        'Start a new Codex thread after saving so the MCP tools are discovered.',
      ],
    },
    {
      id: 'vscode',
      label: 'VS Code',
      logo: 'VS',
      badge: 'One-click',
      group: 'desktop',
      summary: 'For GitHub Copilot Agent mode in VS Code.',
      installUrl: oauthEnabled ? vscodeInstallUrl : undefined,
      installLabel: oauthEnabled ? 'Install in VS Code' : undefined,
      configLabel: '.vscode/mcp.json',
      config: jsonString({
        servers: {
          [key]: {
            type: 'http',
            url: endpoint,
            ...genericAuthConfig,
          },
        },
      }),
      steps: oauthEnabled ? [
        'Click Install in VS Code and approve the MCP server prompt.',
        'Open Copilot Chat, switch to Agent mode, and enable this server from the tools picker.',
        'When prompted, complete the Weavz OAuth sign-in for the right end user.',
      ] : [
        'Add this server to your MCP configuration manually.',
        bearerConfigHint,
        'Open Copilot Chat, switch to Agent mode, and enable this server from the tools picker.',
      ],
    },
    {
      id: 'cursor',
      label: 'Cursor',
      logo: 'Cu',
      badge: 'One-click',
      group: 'desktop',
      summary: 'Native Cursor MCP install link for remote HTTP servers.',
      installUrl: oauthEnabled ? cursorInstallUrl : undefined,
      installLabel: oauthEnabled ? 'Add to Cursor' : undefined,
      configLabel: '~/.cursor/mcp.json',
      config: jsonString({
        mcpServers: {
          [key]: {
            type: 'http',
            url: endpoint,
            ...genericAuthConfig,
          },
        },
      }),
      steps: oauthEnabled ? [
        'Click Add to Cursor and approve the install prompt.',
        'Restart Cursor if the server does not appear immediately.',
        'Open Agent mode and complete Weavz OAuth when Cursor asks to authenticate.',
      ] : [
        'Add this server to Cursor manually with the endpoint URL.',
        bearerConfigHint,
        'Restart Cursor if the server does not appear immediately.',
      ],
    },
    {
      id: 'claude-code',
      label: 'Claude Code',
      logo: 'CC',
      badge: 'CLI',
      group: 'developer',
      summary: 'Add this hosted MCP endpoint from the Claude Code CLI.',
      command: oauthEnabled ? `claude mcp add --transport http ${key} ${endpoint}` : undefined,
      config: oauthEnabled ? undefined : endpoint,
      configLabel: oauthEnabled ? undefined : 'MCP endpoint',
      steps: oauthEnabled ? [
        'Run the command below from a terminal.',
        'Complete the browser OAuth flow when Claude Code asks to authenticate.',
        'Restart Claude Code if the server does not appear immediately.',
      ] : [
        'Use the endpoint URL as the remote MCP server URL.',
        bearerConfigHint,
        'Restart Claude Code if the server does not appear immediately.',
      ],
      note: 'Claude Code should use the remote HTTP transport for Weavz hosted MCP servers.',
    },
    {
      id: 'codex-cli',
      label: 'Codex CLI',
      logo: 'Cx',
      badge: 'CLI',
      group: 'developer',
      summary: 'Add this hosted MCP endpoint from the Codex CLI.',
      command: oauthEnabled ? `codex mcp add ${key} --url ${endpoint}` : undefined,
      config: oauthEnabled ? undefined : endpoint,
      configLabel: oauthEnabled ? undefined : 'MCP endpoint',
      steps: oauthEnabled ? [
        'Run the command below in your terminal.',
        'Verify with codex mcp list.',
        'Start a new Codex session so the MCP server is discovered.',
      ] : [
        'Use the endpoint URL as the remote MCP server URL.',
        bearerConfigHint,
        'Start a new Codex session so the MCP server is discovered.',
      ],
    },
    {
      id: 'sdk-api',
      label: 'SDK / API',
      logo: 'API',
      badge: 'Docs',
      group: 'developer',
      summary: 'Use this hosted MCP endpoint from backend, SDK, or API workflows.',
      installUrl: sdkApiDocsUrl,
      installLabel: 'Open API docs',
      configLabel: 'MCP endpoint',
      config: endpoint,
      steps: [
        'Use the endpoint URL as the remote MCP server URL in your backend or API client.',
        'Manage servers and tools through the Weavz SDK/API; this URL is the mcpEndpoint returned by create and list calls.',
        bearerTokensEnabled
          ? 'For programmatic per-user clients, issue an end-user bearer token from Advanced auth or the SDK/API.'
          : 'For interactive clients, complete MCP OAuth as the end user.',
      ],
      note: oauthEnabled
        ? 'Prefer OAuth for interactive end-user clients. Use end-user bearer tokens for provisioned clients, and static bearer only for service-style clients.'
        : 'This bearer-only server expects one token per provisioned end user unless static bearer is intentionally enabled.',
    },
    {
      id: 'generic',
      label: 'Generic client',
      logo: 'MCP',
      badge: 'Endpoint',
      group: 'developer',
      summary: 'For any app that supports a remote Streamable HTTP MCP server.',
      configLabel: 'Generic remote MCP',
      config: jsonString({
        mcpServers: {
          [key]: {
            type: 'streamableHttp',
            url: endpoint,
            ...genericAuthConfig,
          },
        },
      }),
      steps: [
        'Choose remote HTTP or Streamable HTTP MCP in your client.',
        'Paste the endpoint URL exactly as shown.',
        oauthEnabled ? 'Use OAuth when available. Use end-user bearer tokens for provisioned clients.' : bearerConfigHint,
      ],
      note: 'Generic setup is best when the client does not provide a one-click install link yet.',
    },
    {
      id: 'gemini-opencode',
      label: 'Gemini / OpenCode',
      logo: 'GO',
      badge: 'CLI',
      group: 'developer',
      summary: 'CLI-first setup for Gemini CLI and OpenCode.',
      command: oauthEnabled ? `gemini mcp add --transport http ${key} ${endpoint}` : undefined,
      configLabel: 'opencode.json',
      config: jsonString({
        $schema: 'https://opencode.ai/config.json',
        mcp: {
          [key]: {
            type: 'remote',
            url: endpoint,
            enabled: true,
            ...genericAuthConfig,
          },
        },
      }),
      steps: oauthEnabled ? [
        'Gemini CLI: run the command below and check /mcp after starting Gemini.',
        'OpenCode: add the config below under the top-level mcp object.',
        'Use OAuth when the client supports it; use an end-user bearer token for provisioned clients.',
      ] : [
        'Add the endpoint to a client that supports remote MCP bearer headers.',
        'OpenCode: add the config below under the top-level mcp object.',
        bearerConfigHint,
      ],
    },
    {
      id: 'windsurf',
      label: 'Windsurf',
      logo: 'Ws',
      badge: 'Config',
      group: 'other',
      summary: 'Add as a remote HTTP MCP in Cascade.',
      configLabel: '~/.codeium/windsurf/mcp_config.json',
      config: jsonString({
        mcpServers: {
          [key]: {
            serverUrl: endpoint,
            ...genericAuthConfig,
          },
        },
      }),
      steps: [
        'Open Windsurf Settings > Cascade > MCP Servers.',
        'Add a remote HTTP MCP, or edit the raw mcp_config.json file.',
        'Paste the config below and enable the tools you want Cascade to use.',
      ],
      note: 'Windsurf has marketplace deeplinks for registry-listed servers. Workspace-specific Weavz endpoints should be added as custom remote MCP servers.',
    },
    {
      id: 'cline',
      label: 'Cline',
      logo: 'Cl',
      badge: 'Config',
      group: 'other',
      summary: 'Use the Cline MCP settings UI or project-level MCP JSON.',
      configLabel: 'mcp.json',
      config: jsonString({
        mcpServers: {
          [key]: {
            type: 'streamableHttp',
            url: endpoint,
            ...genericAuthConfig,
          },
        },
      }),
      steps: [
        'Open Cline MCP Servers settings.',
        'Add a new HTTP / Streamable HTTP server.',
        'Use the endpoint above, or paste the config below into the project MCP config file.',
      ],
      note: 'Cline marketplace one-click installs require marketplace submission. For customer-specific Weavz servers, custom configuration is the right path.',
    },
    {
      id: 'kilo-code',
      label: 'Kilo Code',
      logo: 'KC',
      badge: 'Config',
      group: 'other',
      summary: 'Use the Kilo Code MCP settings UI or project-level MCP JSON.',
      configLabel: 'mcp.json',
      config: jsonString({
        mcpServers: {
          [key]: {
            type: 'streamableHttp',
            url: endpoint,
            ...genericAuthConfig,
          },
        },
      }),
      steps: [
        'Open the MCP Servers settings in Kilo Code.',
        'Add a new HTTP / Streamable HTTP server.',
        'Use the endpoint above, or paste the config below into the project MCP config file.',
      ],
      note: 'Kilo Code marketplace one-click installs require marketplace submission. For customer-specific Weavz servers, custom configuration is the right path.',
    },
    {
      id: 'manus',
      label: 'Manus',
      logo: 'M',
      badge: 'Manual',
      group: 'other',
      summary: 'Add as a custom MCP server from Manus integrations.',
      steps: [
        'Open Manus Settings > Integrations > Custom MCP Servers.',
        'Click Add Server, name it Weavz, and paste this HTTPS endpoint.',
        'If Manus asks for a token, issue an end-user bearer token from Advanced auth below, or enable static bearer only for service-style use.',
      ],
      note: 'Prefer end-user bearer tokens when the workspace has per-user integrations so tool calls stay tenant and user scoped.',
    },
  ]
}

function ClientLogo({ setup, className }: { setup: McpClientSetup; className?: string }) {
  const brandClass = {
    generic: 'bg-muted text-muted-foreground ring-border',
    vscode: 'bg-sky-500/12 text-sky-700 ring-sky-500/20 dark:text-sky-300',
    cursor: 'bg-zinc-500/12 text-zinc-800 ring-zinc-500/20 dark:text-zinc-200',
    'chatgpt-desktop': 'bg-zinc-500/12 text-zinc-800 ring-zinc-500/20 dark:text-zinc-200',
    'claude-desktop': 'bg-orange-500/12 text-orange-700 ring-orange-500/20 dark:text-orange-300',
    'claude-code': 'bg-orange-500/12 text-orange-700 ring-orange-500/20 dark:text-orange-300',
    'codex-desktop': 'bg-violet-500/12 text-violet-700 ring-violet-500/20 dark:text-violet-300',
    'codex-cli': 'bg-violet-500/12 text-violet-700 ring-violet-500/20 dark:text-violet-300',
    'sdk-api': 'bg-emerald-500/12 text-emerald-700 ring-emerald-500/20 dark:text-emerald-300',
    windsurf: 'bg-zinc-500/12 text-zinc-800 ring-zinc-500/20 dark:text-zinc-200',
    cline: 'bg-zinc-500/12 text-zinc-800 ring-zinc-500/20 dark:text-zinc-200',
    'kilo-code': 'bg-amber-500/12 text-amber-700 ring-amber-500/20 dark:text-amber-300',
    'gemini-opencode': 'bg-blue-500/12 text-blue-700 ring-blue-500/20 dark:text-blue-300',
    manus: 'bg-rose-500/12 text-rose-700 ring-rose-500/20 dark:text-rose-300',
  }[setup.id] || 'bg-muted text-muted-foreground ring-border'

  return (
    <span className={cn(
      'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold ring-1',
      brandClass,
      className,
    )}>
      <ClientLogoMark id={setup.id} fallback={setup.logo} />
    </span>
  )
}

function ClientLogoMark({ id, fallback }: { id: string; fallback: string }) {
  const common = 'size-4'
  const logoUid = useId().replace(/:/g, '')
  const vscodeGradientId = `${logoUid}-vscode-gradient`
  const vscodePathId = `${logoUid}-vscode-path`
  const vscodeMaskId = `${logoUid}-vscode-mask`

  switch (id) {
    case 'generic':
      return <Server className={common} />
    case 'vscode':
      return (
        <svg viewBox="0 0 256 254" className={common} aria-hidden="true">
          <defs>
            <linearGradient id={vscodeGradientId} x1="50%" x2="50%" y1="0%" y2="100%">
              <stop offset="0%" stopColor="#fff" />
              <stop offset="100%" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
            <path id={vscodePathId} d="M180.828 252.605a15.87 15.87 0 0 0 12.65-.486l52.501-25.262a15.94 15.94 0 0 0 9.025-14.364V41.197a15.94 15.94 0 0 0-9.025-14.363l-52.5-25.263a15.88 15.88 0 0 0-18.115 3.084L74.857 96.35l-43.78-33.232a10.614 10.614 0 0 0-13.56.603L3.476 76.494c-4.63 4.211-4.635 11.495-.012 15.713l37.967 34.638l-37.967 34.637c-4.623 4.219-4.618 11.502.012 15.714l14.041 12.772a10.614 10.614 0 0 0 13.56.604l43.78-33.233l100.507 91.695a15.85 15.85 0 0 0 5.464 3.571m10.464-183.649l-76.262 57.889l76.262 57.888z" />
          </defs>
          <mask id={vscodeMaskId} fill="#fff">
            <use href={`#${vscodePathId}`} />
          </mask>
          <path fill="#0065a9" d="M246.135 26.873L193.593 1.575a15.885 15.885 0 0 0-18.123 3.08L3.466 161.482c-4.626 4.219-4.62 11.502.012 15.714l14.05 12.772a10.625 10.625 0 0 0 13.569.604L238.229 33.436c6.949-5.271 16.93-.315 16.93 8.407v-.61a15.94 15.94 0 0 0-9.024-14.36" mask={`url(#${vscodeMaskId})`} />
          <path fill="#007acc" d="m246.135 226.816l-52.542 25.298a15.89 15.89 0 0 1-18.123-3.08L3.466 92.207c-4.626-4.218-4.62-11.502.012-15.713l14.05-12.773a10.625 10.625 0 0 1 13.569-.603l207.132 157.135c6.949 5.271 16.93.315 16.93-8.408v.611a15.94 15.94 0 0 1-9.024 14.36" mask={`url(#${vscodeMaskId})`} />
          <path fill="#1f9cf0" d="M193.428 252.134a15.89 15.89 0 0 1-18.125-3.083c5.881 5.88 15.938 1.715 15.938-6.603V11.273c0-8.318-10.057-12.483-15.938-6.602a15.89 15.89 0 0 1 18.125-3.084l52.533 25.263a15.94 15.94 0 0 1 9.03 14.363V212.51c0 6.125-3.51 11.709-9.03 14.363z" mask={`url(#${vscodeMaskId})`} />
          <path fill={`url(#${vscodeGradientId})`} fillOpacity=".25" d="M180.828 252.605a15.87 15.87 0 0 0 12.65-.486l52.5-25.263a15.94 15.94 0 0 0 9.026-14.363V41.197a15.94 15.94 0 0 0-9.025-14.363L193.477 1.57a15.88 15.88 0 0 0-18.114 3.084L74.857 96.35l-43.78-33.232a10.614 10.614 0 0 0-13.56.603L3.476 76.494c-4.63 4.211-4.635 11.495-.012 15.713l37.967 34.638l-37.967 34.637c-4.623 4.219-4.618 11.502.012 15.714l14.041 12.772a10.614 10.614 0 0 0 13.56.604l43.78-33.233l100.506 91.695a15.9 15.9 0 0 0 5.465 3.571m10.464-183.65l-76.262 57.89l76.262 57.888z" mask={`url(#${vscodeMaskId})`} />
        </svg>
      )
    case 'cursor':
      return (
        <svg viewBox="0 0 24 24" className={common} aria-hidden="true">
          <path fill="currentColor" fillRule="evenodd" d="M22.106 5.68 12.5.135a.998.998 0 0 0-.998 0L1.893 5.68a.84.84 0 0 0-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 0 0 .998 0l9.608-5.547a.84.84 0 0 0 .42-.727V6.407a.84.84 0 0 0-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 0 0-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z" />
        </svg>
      )
    case 'claude-desktop':
    case 'claude-code':
      return (
        <svg viewBox="0 0 24 24" className={common} aria-hidden="true">
          <path fill="currentColor" d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 0 1-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z" />
        </svg>
      )
    case 'chatgpt-desktop':
      return (
        <svg viewBox="0 0 24 24" className={common} aria-hidden="true">
          <path fill="currentColor" fillRule="evenodd" d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 0 0-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 0 1 .476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 0 1 4.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 0 1-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 0 0 5.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0 0 10.205 0a5.947 5.947 0 0 0-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 0 0 4.162 1.713z" />
        </svg>
      )
    case 'codex-desktop':
    case 'codex-cli':
      return (
        <svg viewBox="0 0 24 24" className={common} aria-hidden="true">
          <path fill="currentColor" fillRule="evenodd" clipRule="evenodd" d="M8.086.457a6.105 6.105 0 0 1 3.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 0 0 .107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 0 1-.18 1.631.167.167 0 0 0 .04.155 5.982 5.982 0 0 1 1.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 0 1-2.934 1.851.162.162 0 0 0-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 0 0-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 0 1-2.595-.622 6.058 6.058 0 0 1-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 0 1-.495-1.283 6.11 6.11 0 0 1-.017-3.064.166.166 0 0 0 .008-.074.115.115 0 0 0-.037-.064 5.958 5.958 0 0 1-1.38-2.202 5.196 5.196 0 0 1-.333-1.589 6.915 6.915 0 0 1 .188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 0 0 .087-.087A6.016 6.016 0 0 1 5.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 0 0-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 0 0 1.46.864l1.94-3.272a.849.849 0 0 0 .007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 0 0 0 1.695h4.848a.849.849 0 0 0 0-1.696h-4.848z" />
        </svg>
      )
    case 'sdk-api':
      return <Code2 className={common} />
    case 'windsurf':
      return (
        <svg viewBox="0 0 24 24" className={common} aria-hidden="true">
          <path fill="currentColor" d="M23.55 5.067c-1.2038-.002-2.1806.973-2.1806 2.1765v4.8676c0 .972-.8035 1.7594-1.7597 1.7594-.568 0-1.1352-.286-1.4718-.7659l-4.9713-7.1003c-.4125-.5896-1.0837-.941-1.8103-.941-1.1334 0-2.1533.9635-2.1533 2.153v4.8957c0 .972-.7969 1.7594-1.7596 1.7594-.57 0-1.1363-.286-1.4728-.7658L.4076 5.1598C.2822 4.9798 0 5.0688 0 5.2882v4.2452c0 .2147.0656.4228.1884.599l5.4748 7.8183c.3234.462.8006.8052 1.3509.9298 1.3771.313 2.6446-.747 2.6446-2.0977v-4.893c0-.972.7875-1.7593 1.7596-1.7593h.003a1.798 1.798 0 0 1 1.4718.7658l4.9723 7.0994c.4135.5905 1.05.941 1.8093.941 1.1587 0 2.1515-.9645 2.1515-2.153v-4.8948c0-.972.7875-1.7594 1.7596-1.7594h.194a.22.22 0 0 0 .2204-.2202v-4.622a.22.22 0 0 0-.2203-.2203Z" />
        </svg>
      )
    case 'cline':
      return (
        <svg viewBox="0 0 24 24" className={common} aria-hidden="true">
          <path fill="currentColor" fillRule="evenodd" d="M17.035 3.991c2.75 0 4.98 2.24 4.98 5.003v1.667l1.45 2.896a1.01 1.01 0 0 1-.002.909l-1.448 2.864v1.668c0 2.762-2.23 5.002-4.98 5.002H7.074c-2.751 0-4.98-2.24-4.98-5.002V17.33l-1.48-2.855a1.01 1.01 0 0 1-.003-.927l1.482-2.887V8.994c0-2.763 2.23-5.003 4.98-5.003h9.962zM8.265 9.6a2.274 2.274 0 0 0-2.274 2.274v4.042a2.274 2.274 0 0 0 4.547 0v-4.042A2.274 2.274 0 0 0 8.265 9.6zm7.326 0a2.274 2.274 0 0 0-2.274 2.274v4.042a2.274 2.274 0 1 0 4.548 0v-4.042A2.274 2.274 0 0 0 15.59 9.6z" />
          <path fill="currentColor" fillRule="evenodd" d="M12.054 5.558a2.779 2.779 0 1 0 0-5.558 2.779 2.779 0 0 0 0 5.558z" />
        </svg>
      )
    case 'kilo-code':
      return (
        <svg viewBox="0 0 512 512" className={cn(common, 'rounded-[2px]')} aria-hidden="true">
          <path fill="black" d="M512 0H0v512h512V0Z" />
          <path fill="#FAF74F" d="M322 377h55v44h-69.143L278 391.143V322h44v55Zm99-69.143L391.143 278H322v44h55v55h44v-69.143ZM234 278h-44v44h44v-44ZM91 391.143 120.857 421H234v-44h-99v-99H91v113.143Zm280.172-201.144v-69.143L341.315 91H278v44h49.172v54.999H278v44h143v-44h-49.828ZM135 91H91v142.999h44V184.5h55v49.499h44V184.5l-44-44h-55V91Zm99 0h-44v49.5h44V91Z" />
        </svg>
      )
    case 'gemini-opencode':
      return (
        <svg viewBox="0 0 24 24" className={common} aria-hidden="true">
          <path fill="currentColor" fillRule="evenodd" d="M20.616 10.835a14.147 14.147 0 0 1-4.45-3.001 14.111 14.111 0 0 1-3.678-6.452.503.503 0 0 0-.975 0 14.134 14.134 0 0 1-3.679 6.452 14.155 14.155 0 0 1-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 0 0 0 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 0 1 4.45 3.001 14.112 14.112 0 0 1 3.679 6.453.502.502 0 0 0 .975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 0 1 3.001-4.45 14.113 14.113 0 0 1 6.453-3.678.503.503 0 0 0 0-.975 13.245 13.245 0 0 1-2.003-.678z" />
        </svg>
      )
    case 'manus':
      return (
        <svg viewBox="0 0 24 24" className={common} aria-hidden="true">
          <path fill="currentColor" d="M8.047 1.163A.936.936 0 1 1 9.863.709c.063.256.132.508.2.76l.005.016c.158.58.315 1.16.416 1.771a.936.936 0 1 1-1.847.305c-.085-.517-.203-.949-.346-1.473v-.002c-.075-.274-.157-.573-.244-.923zM3.67 2.753a.936.936 0 0 0 .428 1.252c.667.327 1.245.65 1.818 1.295a.936.936 0 0 0 1.4-1.242C6.5 3.138 5.66 2.687 4.922 2.325a.936.936 0 0 0-1.252.428zM14.077.604a.936.936 0 0 1 .315 1.285c-.355.584-.561 1.181-.786 2.081a.936.936 0 1 1-1.816-.454c.243-.971.504-1.778 1.002-2.598a.936.936 0 0 1 1.285-.314z" />
          <path fill="currentColor" fillRule="evenodd" clipRule="evenodd" d="M15.672 21.284c-.17-.036-.356-.075-.546-.117-.7-.152-1.65-.365-2.097-.513l-.033-.011-.032-.012c-.198-.074-.534-.156-1.09-.283l-.103-.023c-.48-.11-1.07-.244-1.63-.413-.578-.176-1.294-.437-1.903-.862-.638-.446-1.364-1.232-1.404-2.412a5.024 5.024 0 0 1 .009-.51 2.716 2.716 0 0 1-.65-1.24 2.632 2.632 0 0 1 .03-1.275c.083-.317.21-.594.316-.8.036-.07.073-.14.11-.206-.35-.111-.747-.248-1.133-.412-.503-.215-1.218-.57-1.752-1.141a2.798 2.798 0 0 1-.71-1.327 2.55 2.55 0 0 1 .226-1.68c.604-1.208 1.757-1.635 2.782-1.672.926-.033 1.912.226 2.795.536.804.282 1.955.807 2.933 1.264.322-.529.747-1.126 1.149-1.608l.08-.095.092-.084a3.43 3.43 0 0 1 2.06-.887 3.559 3.559 0 0 1 1.059.08l.036.008.023.007h.003l.002.001s.002 0-.477 1.786l.479-1.786.208.058.19.102c.964.516 1.238 1.406 1.31 1.876a2.9 2.9 0 0 1-.008.903l-.003.018v.005l-1.858-.37 1.857.371-.01.054-.3 1.19c-.058.292-.065.459-.062.547a.286.286 0 0 0 .016.107v.001c.013.03.043.095.154.263.043.066.088.131.144.214l.058.084c.08.118.174.257.274.412.623.97.684 1.902.68 2.499v.026l.238.078.103.032.153.049c.076.024.173.056.267.09.11-.202.407-.636.945-.636.702 0 .99.987.99.987.275 1.838-.98 8.013-2.794 9.164-1.386.88-2.413-.427-3.176-2.437zM8.72 12.868c.118-.119.47-.37 1.136-.445a4.337 4.337 0 0 1 2.228.365c.623.276 1.053.908 1.233 1.667.088.371.104.731.066 1.025-.04.31-.128.465-.169.511-.05.058-.228.157-.721.053a3.417 3.417 0 0 1-.764-.266l-.006-.003a.936.936 0 0 0-.861 1.662h.001l.003.002.008.004.024.012a4.888 4.888 0 0 0 .34.152c.215.086.52.194.866.267.615.13 1.75.23 2.52-.652.37-.424.548-.98.615-1.501a4.789 4.789 0 0 0-.1-1.697c-.268-1.128-.976-2.362-2.297-2.948a6.208 6.208 0 0 0-3.195-.513c-.619.07-1.211.242-1.69.504l-.02-.006h-.004c-1.183-.338-3.536-1.01-2.956-2.17.44-.88 1.643-.807 3.275-.234.663.232 1.584.647 2.453 1.051.27.125.534.25.784.367l.974.454c.693-.832.962-1.29 1.2-1.695.163-.278.312-.53.573-.862l.025-.032a9.902 9.902 0 0 1 .146-.18.895.895 0 0 1 .02-.017c.642-.567 1.389-.36 1.389-.36.427.228.318.806.318.806l-.296 1.178c-.284 1.386.03 1.845.547 2.6.09.133.188.275.29.433.412.643.392 1.26.377 1.765-.01.324-.019.602.09.809.224.425 1.06.69 1.61.862.132.042.247.078.333.11l.059.023c-.078.24-.148.489-.218.737-.313 1.103-.623 2.202-1.55 2.53-.632.225-1.263.214-1.71.156-.786-.17-1.716-.379-2.066-.495-.363-.135-.871-.25-1.424-.377-1.316-.3-2.883-.656-3.331-1.462a.975.975 0 0 1-.125-.447c-.026-.74.234-1.404.234-1.404s-.403.002-.685-.27a.853.853 0 0 1-.238-.431c-.03-.13-.042-.28-.025-.44 0 0 .012-.008.012-.028 0-.234.234-.702.702-1.17z" />
        </svg>
      )
    default:
      return <span className="text-[10px] font-bold">{fallback}</span>
  }
}

function ClientSetupPanel({ server }: { server: McpServer }) {
  const setups = getMcpClientSetups(server)
  const [activeId, setActiveId] = useState(setups[0]?.id || 'vscode')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const active = setups.find(item => item.id === activeId) || setups[0]
  const copyValue = active.command || active.config || server.mcpEndpoint
  const installIsWebUrl = active.installUrl?.startsWith('http') ?? false
  const oauthEnabled = !!server.auth?.oauthEnabled
  const bearerTokensEnabled = !!server.auth?.endUserBearerTokensEnabled
  const authBadge = oauthEnabled
    ? bearerTokensEnabled ? 'OAuth + bearer' : 'OAuth first'
    : bearerTokensEnabled ? 'Bearer tokens' : 'Bearer auth'
  const authBadgeHint = oauthEnabled
    ? 'OAuth is preferred for interactive users because Weavz scopes tool calls to this MCP server, workspace, and end user. Bearer tokens are an advanced path for provisioned clients.'
    : 'This server does not accept MCP OAuth. Provision clients with an end-user bearer token, or use static bearer only for service-style access.'
  const setupGroups: { id: McpClientSetupGroup; label: string; hint: string }[] = [
    {
      id: 'desktop',
      label: 'AI client setup',
      hint: oauthEnabled
        ? 'Use a prefilled setup link when the client supports it. If a client only opens settings, paste the endpoint shown here and use OAuth.'
        : 'Bearer-only servers need a client path that can attach an Authorization bearer header to remote MCP requests.',
    },
    {
      id: 'developer',
      label: 'CLI, SDK, and API',
      hint: oauthEnabled
        ? 'Use these paths for terminal setup, backend provisioning, or API clients. OAuth keeps access tied to the signed-in end user; tokens are for clients that cannot complete OAuth.'
        : 'Use these paths for backend provisioning or clients that can store one bearer token per end user.',
    },
    {
      id: 'other',
      label: 'Other MCP clients',
      hint: oauthEnabled
        ? 'These clients need their own remote MCP config shape. Keep the endpoint exact and prefer OAuth when the client supports it.'
        : 'These clients need their own remote MCP config shape and bearer-header support.',
    },
  ]

  const handleCopy = async () => {
    const ok = await copyToClipboard(copyValue)
    if (ok) {
      setCopiedId(active.id)
      setTimeout(() => setCopiedId(null), 1800)
    }
  }

  return (
    <div className="rounded-md border bg-muted/20 p-4">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-1.5">
            <p className="text-sm font-medium">Connect this MCP server</p>
            <InfoHint
              label="This only configures client access to this hosted MCP endpoint. Tools, workspace scope, and end-user authorization stay controlled by this server."
            />
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            Pick the client surface first, then use the one-click link, command, or exact config for that surface.
          </p>
        </div>
        <div className="flex w-fit shrink-0 items-center gap-1.5">
          <Badge variant="secondary" className="text-xs">{authBadge}</Badge>
          <InfoHint
            side="left"
            label={authBadgeHint}
          />
        </div>
      </div>

      <div className="mt-4 space-y-4">
        {setupGroups.map(group => {
          const groupSetups = setups.filter(setup => setup.group === group.id)
          if (groupSetups.length === 0) return null

          return (
            <div key={group.id} className="space-y-2">
              <div className="flex items-center gap-1.5">
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{group.label}</p>
                <InfoHint label={group.hint} />
              </div>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
                {groupSetups.map(setup => {
                  const isActive = active.id === setup.id
                  return (
                    <button
                      key={setup.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setActiveId(setup.id)}
                      className={cn(
                        'min-h-16 rounded-md border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        isActive ? 'border-primary bg-primary/5 ring-1 ring-primary/20' : 'hover:bg-accent/40',
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <ClientLogo setup={setup} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{setup.label}</span>
                          <span className="mt-0.5 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            {setup.badge}
                          </span>
                        </span>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}

        <div className="rounded-lg border bg-background/60 p-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div className="flex min-w-0 gap-3">
              <ClientLogo setup={active} className="mt-0.5 size-9" />
              <div className="min-w-0">
                <p className="text-sm font-medium">{active.label}</p>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">{active.summary}</p>
              </div>
            </div>
            {active.installUrl && (
              <Button asChild size="sm" className="w-full shrink-0 md:w-auto">
                <a
                  href={active.installUrl}
                  target={installIsWebUrl ? '_blank' : undefined}
                  rel={installIsWebUrl ? 'noreferrer' : undefined}
                >
                  <ExternalLink className="mr-2 size-3.5" /> {active.installLabel || 'Install'}
                </a>
              </Button>
            )}
          </div>

          <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1.25fr)_minmax(15rem,.75fr)]">
            <div className="rounded-md bg-muted/50 px-3 py-2">
              <div className="mb-1 flex items-center gap-1">
                <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Endpoint URL</p>
                <InfoHint
                  label="This is the hosted Streamable HTTP MCP endpoint for this server. Client setup should use this exact URL."
                />
              </div>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 break-all text-xs">{server.mcpEndpoint}</code>
                <CopyButton value={server.mcpEndpoint} className="size-6 shrink-0" />
              </div>
            </div>
            <div className="rounded-md bg-muted/50 px-3 py-2">
              <div className="mb-1 flex items-center gap-1">
                <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Authentication</p>
                <InfoHint
                  label="OAuth is the default user-scoped path. End-user bearer tokens and static bearer are available under Advanced auth for clients that cannot complete OAuth."
                />
              </div>
              <p className="text-xs leading-relaxed">
                {server.auth?.oauthEnabled ? 'OAuth is recommended for interactive clients.' : 'Use end-user bearer tokens for provisioned clients.'} {server.auth?.bearerEnabled ? 'Static bearer is also enabled for service-style clients.' : server.auth?.endUserBearerTokensEnabled ? 'Use end-user bearer tokens when static bearer is not available.' : 'Static bearer can be enabled from Advanced auth when compatible.'}
              </p>
            </div>
          </div>

          <ol className="mt-4 grid gap-2 text-xs leading-relaxed text-muted-foreground md:grid-cols-3">
            {active.steps.map((step, index) => (
              <li key={step} className="flex gap-2 rounded-md bg-muted/30 p-2">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-foreground">
                  {index + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>

          {(active.command || active.config) && (
            <div className="mt-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted-foreground">
                  {active.command ? 'Command' : active.configLabel || 'Configuration'}
                </p>
                <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={handleCopy}>
                  {copiedId === active.id ? (
                    <><Check className="mr-1 size-3 text-green-500" /> Copied</>
                  ) : (
                    <><Copy className="mr-1 size-3" /> Copy</>
                  )}
                </Button>
              </div>
              <pre className="max-h-44 overflow-auto rounded-md border bg-muted/40 p-3 text-xs">{active.command || active.config}</pre>
            </div>
          )}

          {active.note && (
            <p className="mt-3 rounded-md border border-dashed bg-muted/30 p-2 text-xs leading-relaxed text-muted-foreground">
              {active.note}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Info Panel ───────────────────────────────────────────────────────

function InfoPanel({
  server, endUsers, onServerUpdated,
}: {
  server: McpServer
  endUsers: EndUser[]
  onServerUpdated: (server: McpServer) => void
}) {
  const canManage = useCanManageOrganization()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [newBearerToken, setNewBearerToken] = useState<string | null>(null)
  const [selectedEndUserId, setSelectedEndUserId] = useState('')
  const [generatedAccessToken, setGeneratedAccessToken] = useState<{ token: string; endUserLabel: string; authMethod: 'bearer' | 'oauth' } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const staticBearerUnavailable = !!server.auth?.endUserBearerTokensEnabled && !server.auth?.bearerEnabled
  const mcpAppEnabled = server.settings?.mcpApp?.enabled === true

  const serverKey = getMcpServerKey(server)
  const bearerConfig = jsonString({
    mcpServers: {
      [serverKey]: {
        url: server.mcpEndpoint,
        headers: { Authorization: 'Bearer mcp_YOUR_TOKEN_HERE' },
      },
    },
  })

  const handleEnableBearer = async () => {
    setBusy('bearer')
    try {
      const data = await api.mcpServers.update(server.id, { authMode: 'oauth_and_bearer' })
      onServerUpdated(data.server)
      if (data.bearerToken) {
        setNewBearerToken(data.bearerToken)
        const copied = await copyToClipboard(data.bearerToken)
        if (copied) toast.success('Static bearer enabled and copied')
        else toast.error('Static bearer enabled, but it could not be copied. Copy the token shown below.')
      } else if (!data.server.auth?.bearerEnabled) {
        toast.success('Bearer auth enabled for end-user tokens')
      } else {
        toast.success('Static bearer enabled')
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to enable bearer auth')
    } finally {
      setBusy(null)
    }
  }

  const handleDisableBearer = async () => {
    setBusy('bearer')
    try {
      const data = await api.mcpServers.update(server.id, { authMode: 'oauth' })
      onServerUpdated(data.server)
      setNewBearerToken(null)
      toast.success('Static bearer disabled')
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to disable bearer auth')
    } finally {
      setBusy(null)
    }
  }

  const handleEndUserAccessChange = async (endUserAccess: 'restricted' | 'open') => {
    if (server.endUserAccess === endUserAccess) return
    setBusy('end-user-access')
    try {
      const data = await api.mcpServers.update(server.id, { endUserAccess })
      onServerUpdated(data.server)
      toast.success(endUserAccess === 'open'
        ? 'End-user joining enabled'
        : 'End-user access restricted')
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to update end-user access')
    } finally {
      setBusy(null)
    }
  }

  const handleWorkspaceMemberAccess = async () => {
    setBusy('workspace-members')
    try {
      const data = await api.mcpServers.update(server.id, { allowWorkspaceMembers: !server.allowWorkspaceMembers })
      onServerUpdated(data.server)
      toast.success(data.server.allowWorkspaceMembers ? 'Workspace member sign-in enabled' : 'Workspace member sign-in disabled')
    } catch (err) { toast.error(err instanceof ApiError ? err.message : 'Could not update workspace member access') }
    finally { setBusy(null) }
  }

  const handleCreateEndUserToken = async () => {
    if (!selectedEndUserId) return
    const user = endUsers.find(item => item.id === selectedEndUserId)
    if (!user) return
    setBusy('end-user-token')
    try {
      const isBearerToken = !!server.auth?.endUserBearerTokensEnabled
      const label = user.displayName || user.email || user.externalId || user.id
      const token = isBearerToken
        ? (await api.mcpServers.createAccessToken(server.id, { endUserId: user.externalId || user.id })).bearerToken
        : (await api.mcpServers.createOAuthToken(server.id, { endUserId: user.externalId || user.id })).accessToken
      setGeneratedAccessToken({ token, endUserLabel: label, authMethod: isBearerToken ? 'bearer' : 'oauth' })
      const copied = await copyToClipboard(token)
      if (copied) toast.success(isBearerToken ? 'End-user bearer token copied' : 'End-user OAuth token copied')
      else toast.error('Token created, but it could not be copied. Copy the token shown below.')
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to create end-user token')
    } finally {
      setBusy(null)
    }
  }

  const handleApprovalWaitChange = async (approvalWaitSeconds: number) => {
    if ((server.settings?.codeMode?.approvalWaitSeconds ?? 0) === approvalWaitSeconds) return
    setBusy('approval-wait')
    try {
      const data = await api.mcpServers.update(server.id, {
        settings: { codeMode: { approvalWaitSeconds } },
      })
      onServerUpdated(data.server)
      toast.success('Approval wait updated')
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to update approval wait')
    } finally {
      setBusy(null)
    }
  }

  const handleMcpAppEnabledChange = async (enabled: boolean) => {
    if (mcpAppEnabled === enabled) return
    setBusy('mcp-app')
    try {
      const data = await api.mcpServers.update(server.id, {
        settings: { mcpApp: { enabled } },
      })
      onServerUpdated(data.server)
      toast.success(enabled ? 'MCP App enabled' : 'MCP App disabled')
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to update MCP App')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card>
      <CardContent className="p-0">
        <div className="grid gap-0 divide-y lg:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)] lg:divide-y-0 lg:divide-x">
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-md bg-muted/30 p-3">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5">Mode</p>
                <Badge variant={server.mode === 'CODE' ? 'default' : 'secondary'} className="gap-1.5">
                  {server.mode === 'CODE' ? <Code2 className="size-3" /> : <Wrench className="size-3" />}
                  {server.mode === 'CODE' ? 'Code Mode' : 'Tools'}
                </Badge>
              </div>
              <div className="rounded-md bg-muted/30 p-3">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5">Created</p>
                <p className="text-sm">{formatDate(server.createdAt)}</p>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground uppercase tracking-wider">
                <Globe className="size-3" />
                Endpoint URL
              </div>
              <div className="flex items-center gap-2 bg-muted/50 rounded-lg px-3 py-2">
                <code className="text-sm flex-1 break-all select-all">
                  {server.mcpEndpoint}
                </code>
                <CopyButton value={server.mcpEndpoint} className="size-6 shrink-0" />
              </div>
            </div>

            <div className="rounded-lg border bg-muted/30 p-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground uppercase tracking-wider">
                <Shield className="size-3" />
                Authentication
              </div>
              <p className="mt-2 text-sm font-medium">
                {server.authMode === 'bearer' ? 'Bearer auth' : server.authMode === 'oauth_and_bearer' ? 'OAuth + bearer auth' : 'MCP OAuth'}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {server.authMode === 'bearer'
                  ? 'Programmatic clients use end-user bearer tokens scoped to this MCP server, workspace, and end user.'
                  : server.authMode === 'oauth_and_bearer'
                    ? 'Clients can use MCP OAuth or programmatic end-user bearer tokens. Static bearer is available only for service-style access.'
                    : 'Recommended for agent clients. The client signs in through Weavz and receives a token scoped to this MCP server, workspace, and end user.'}
              </p>
              {server.auth?.oauthEnabled && (
                <Badge variant="outline" className="mt-3 text-xs">
                  {server.endUserAccess === 'open' ? 'Open end-user joining' : server.allowWorkspaceMembers ? 'Workspace members and pre-added users' : 'Pre-added end users only'}
                </Badge>
              )}
              {server.auth?.endUserBearerTokensEnabled && (
                <Badge variant="outline" className={cn('mt-3 text-xs', server.auth?.oauthEnabled && 'ml-2')}>End-user bearer tokens</Badge>
              )}
              {server.auth?.bearerEnabled && (
                <Badge variant="outline" className="ml-2 mt-3 text-xs">Static bearer also enabled</Badge>
              )}
            </div>
          </div>

          <div className="p-5 space-y-4">
            {server.authMode === 'bearer' ? <ClientSetupPanel server={server} /> : <WeavzClientSetup endpoint={server.mcpEndpoint} workspaceName={server.name} />}

            {server.mode === 'CODE' && (
              <CodeModeApprovalWaitControl
                value={server.settings?.codeMode?.approvalWaitSeconds}
                onChange={handleApprovalWaitChange}
                disabled={!canManage || busy === 'approval-wait'}
              />
            )}

            <div className="rounded-lg border bg-muted/20 p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-medium">
                    <AppWindow className="size-4 text-muted-foreground" />
                    Weavz MCP App
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Exposes the in-client app for connection status, adding aliases, and generating connect URLs from this server endpoint.
                  </p>
                </div>
                <Button
                  variant={mcpAppEnabled ? 'outline' : 'default'}
                  size="sm"
                  onClick={() => handleMcpAppEnabledChange(!mcpAppEnabled)}
                  disabled={!canManage || busy === 'mcp-app'}
                >
                  {mcpAppEnabled ? 'Disable' : 'Enable'}
                </Button>
              </div>
              <Badge variant={mcpAppEnabled ? 'default' : 'secondary'} className="mt-3 text-xs">
                {mcpAppEnabled ? 'Enabled' : 'Off by default'}
              </Badge>
            </div>

            <div className="rounded-md border bg-muted/20">
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                onClick={() => setAdvancedOpen(v => !v)}
              >
                <span>
                  <span className="block text-sm font-medium">Advanced auth</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {server.auth?.endUserBearerTokensEnabled
                      ? 'Static bearer and manually issued end-user bearer tokens.'
                      : 'Static bearer and manually issued end-user OAuth tokens.'}
                  </span>
                </span>
                <ChevronDown className={`size-4 shrink-0 text-muted-foreground transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
              </button>

              {advancedOpen && (
                <div className="space-y-4 border-t p-3">
                  {server.auth?.oauthEnabled && (
                    <>
                      <div className="space-y-2">
                        <p className="text-sm font-medium">End-user access</p>
                        <p className="text-xs text-muted-foreground">
                          Controls who can complete MCP OAuth for this server.
                        </p>
                        <div className="mb-3 rounded-md border p-3"><p className="text-sm font-medium">Workspace member sign-in</p><p className="mt-1 text-xs leading-5 text-muted-foreground">Allow project members to connect their AI with their own identity. This does not share anyone’s private app credentials.</p><Button type="button" className="mt-3" size="sm" variant="outline" disabled={!canManage || busy !== null} onClick={handleWorkspaceMemberAccess}>{server.allowWorkspaceMembers ? 'Disable member sign-in' : 'Allow member sign-in'}</Button></div>
                        <div className="grid gap-2">
                          <button
                            type="button"
                            disabled={!canManage || busy === 'end-user-access'}
                            onClick={() => handleEndUserAccessChange('restricted')}
                            className={`rounded-md border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${server.endUserAccess === 'restricted' ? 'border-primary bg-primary/5' : 'hover:bg-accent/40'}`}
                          >
                            <span className="block text-sm font-medium">{server.allowWorkspaceMembers ? 'Workspace members and pre-added users' : 'Pre-added end users only'}</span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              Allows explicitly linked or invited end users. Workspace members can also sign in when member access below is enabled.
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={!canManage || busy === 'end-user-access'}
                            onClick={() => handleEndUserAccessChange('open')}
                            className={`rounded-md border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${server.endUserAccess === 'open' ? 'border-primary bg-primary/5' : 'hover:bg-accent/40'}`}
                          >
                            <span className="block text-sm font-medium">Open to end users joining</span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              Any signed-in user can authorize this MCP server; Weavz creates or links their workspace end-user record.
                            </span>
                          </button>
                        </div>
                      </div>

                      <Separator />
                    </>
                  )}

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium">Static bearer</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          For service-style clients only. It does not identify an end user.
                        </p>
                      </div>
                      {server.auth?.bearerEnabled ? (
                        <Button variant="outline" size="sm" onClick={handleDisableBearer} disabled={!canManage || busy === 'bearer'}>
                          Disable
                        </Button>
                      ) : staticBearerUnavailable ? (
                        <Button variant="outline" size="sm" onClick={handleDisableBearer} disabled={!canManage || busy === 'bearer'}>
                          Disable bearer
                        </Button>
                      ) : (
                        <Button variant="outline" size="sm" onClick={handleEnableBearer} disabled={!canManage || busy === 'bearer'}>
                          Enable
                        </Button>
                      )}
                    </div>
                    {newBearerToken && (
                      <div className="flex items-center gap-2 rounded-md bg-muted/50 p-2">
                        <code className="flex-1 break-all text-xs">{newBearerToken}</code>
                        <CopyButton value={newBearerToken} className="size-6 shrink-0" />
                      </div>
                    )}
                    {server.auth?.bearerEnabled && (
                      <pre className="max-h-36 overflow-auto rounded-md border bg-muted/40 p-2 text-xs">{bearerConfig}</pre>
                    )}
                    {staticBearerUnavailable && (
                      <p className="rounded-md border border-dashed bg-muted/20 p-3 text-xs text-muted-foreground">
                        Static bearer is not available for this server's current workspace auth shape. Issue end-user bearer tokens below instead.
                      </p>
                    )}
                  </div>

                  <Separator />

                  <div className="space-y-2">
                    <p className="text-sm font-medium">
                      {server.auth?.endUserBearerTokensEnabled ? 'End-user bearer token' : 'End-user OAuth token'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {server.auth?.endUserBearerTokensEnabled
                        ? 'Create a bearer token for an existing end user when provisioning MCP clients programmatically.'
                        : 'Create an OAuth access token for an existing end user when provisioning clients that cannot complete OAuth interactively.'}
                    </p>
                    {endUsers.length === 0 ? (
                      <p className="rounded-md border border-dashed bg-muted/20 p-3 text-xs text-muted-foreground">
                        No end users exist in this workspace yet.
                      </p>
                    ) : (
                      <div className="flex gap-2">
                        <Select value={selectedEndUserId} onValueChange={setSelectedEndUserId}>
                          <SelectTrigger className="min-w-0 flex-1">
                            <SelectValue placeholder="Choose end user" />
                          </SelectTrigger>
                          <SelectContent>
                            {endUsers.map(user => (
                              <SelectItem key={user.id} value={user.id}>
                                {user.displayName || user.email || user.externalId || user.id}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button size="sm" onClick={handleCreateEndUserToken} disabled={!selectedEndUserId || busy === 'end-user-token'}>
                          Create
                        </Button>
                      </div>
                    )}
                    {generatedAccessToken && (
                      <div className="space-y-1 rounded-md bg-muted/50 p-2">
                        <p className="text-xs font-medium">Token for {generatedAccessToken.endUserLabel}</p>
                        <div className="flex items-center gap-2">
                          <code className="flex-1 break-all text-xs">{generatedAccessToken.token}</code>
                          <CopyButton value={generatedAccessToken.token} className="size-6 shrink-0" />
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {generatedAccessToken.authMethod === 'bearer'
                            ? 'Use as an Authorization: Bearer token for this end user.'
                            : 'Use as an Authorization: Bearer OAuth access token for this end user.'}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// ── Add Tool Dialog (3-step wizard) ───────────────────────────────────

type AddToolStep = 'integration' | 'action' | 'configure'

function AddToolDialog({
  serverId, integrations, connections, workspaceId, open, onOpenChange, onCreated,
}: {
  serverId: string
  integrations: Integration[]
  connections: Connection[]
  workspaceId?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}) {
  const canManage = useCanManageOrganization()
  const [step, setStep] = useState<AddToolStep>('integration')
  const [integrationSearch, setIntegrationSearch] = useState('')
  const [selectedIntegration, setSelectedIntegration] = useState<Integration | null>(null)
  const [selectedAction, setSelectedAction] = useState<IntegrationAction | null>(null)
  const [toolDisplayName, setToolDisplayName] = useState('')
  const [toolDescription, setToolDescription] = useState('')
  const [alias, setAlias] = useState('')
  const [inputDefaults, setInputDefaults] = useState<Record<string, unknown>>({})
  const [connectionId, setConnectionId] = useState<string>('')
  const [partialIds, setPartialIds] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (open) {
      setStep('integration')
      setSelectedIntegration(null)
      setSelectedAction(null)
      setToolDisplayName('')
      setToolDescription('')
      setAlias('')
      setInputDefaults({})
      setConnectionId('')
      setPartialIds([])
      setIntegrationSearch('')
    }
  }, [open])

  const selectIntegration = (integ: Integration) => {
    setSelectedIntegration(integ)
    setAlias(integ.name)
    setStep('action')
  }

  const selectAction = (action: IntegrationAction) => {
    setSelectedAction(action)
    setToolDisplayName(action.displayName)
    setToolDescription(action.description)
    setStep('configure')
  }

  // Connections matching the selected integration
  const integrationConnections = connections.filter(c =>
    selectedIntegration && c.integrationName === selectedIntegration.name && c.status === 'ACTIVE'
  )

  // Find an externalId for the selected connection (for property resolution)
  const selectedConnection = integrationConnections.find(c => c.id === connectionId)
  const connectionExternalId = selectedConnection?.externalId
  const selectedActionRequiresConnection = Boolean(selectedAction?.requireAuth && integrationUsesConnections(selectedIntegration))
  const handleSubmit = async () => {
    if (!selectedIntegration || !selectedAction) return
    setSubmitting(true)

    // Filter out empty defaults
    const filteredDefaults: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(inputDefaults)) {
      if (v !== undefined && v !== null && v !== '') {
        filteredDefaults[k] = v
      }
    }

    try {
      await api.mcpServers.addTool(serverId, {
        integrationName: selectedIntegration.name,
        actionName: selectedAction.name,
        integrationAlias: alias || undefined,
        displayName: toolDisplayName || undefined,
        description: toolDescription || undefined,
        inputDefaults: Object.keys(filteredDefaults).length > 0 ? filteredDefaults : undefined,
        connectionId: selectedActionRequiresConnection ? connectionId || undefined : undefined,
        partialIds: partialIds.length > 0 ? partialIds : undefined,
      })
      toast.success('Tool added')
      onOpenChange(false)
      onCreated()
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to add tool')
    } finally {
      setSubmitting(false)
    }
  }

  const stepTitle = step === 'integration'
    ? 'Select Integration'
    : step === 'action'
      ? `${selectedIntegration?.displayName} -- Select Action`
      : `Configure Tool`

  const stepDescription = step === 'integration'
    ? 'Choose an integration to add tools from'
    : step === 'action'
      ? 'Select the action to expose as an MCP tool'
      : 'Customize the tool name, description, and set default values for inputs'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" disabled={!canManage}><Plus className="mr-2 size-4" /> Add Tool</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{stepTitle}</DialogTitle>
          <DialogDescription>{stepDescription}</DialogDescription>
        </DialogHeader>

        {step === 'integration' && (
          <IntegrationPicker
            integrations={integrations}
            search={integrationSearch}
            onSearchChange={setIntegrationSearch}
            onSelect={selectIntegration}
            filterFn={p => Object.keys(p.actions).length > 0}
          />
        )}

        {step === 'action' && selectedIntegration && (
          <>
            <ActionPicker integration={selectedIntegration} onSelect={selectAction} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStep('integration')}>
                Back
              </Button>
            </DialogFooter>
          </>
        )}

        {step === 'configure' && selectedIntegration && selectedAction && (
          <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1">
            <div className="space-y-2">
              <Label htmlFor="tool-name">Tool Name</Label>
              <Input
                id="tool-name"
                value={toolDisplayName}
                onChange={e => setToolDisplayName(e.target.value)}
                placeholder={selectedAction.displayName}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="tool-desc">Description</Label>
              <Textarea
                id="tool-desc"
                value={toolDescription}
                onChange={e => setToolDescription(e.target.value)}
                placeholder={selectedAction.description}
                rows={2}
                className="text-sm"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="integration-alias">Alias</Label>
              <Input
                id="integration-alias"
                value={alias}
                onChange={e => setAlias(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                placeholder={selectedIntegration.name}
              />
              <p className="text-xs text-muted-foreground">
                Agents call this alias. Use purpose-readable names such as office_slack or support_slack_bot; Tool Mode uses it as a tool prefix and Code Mode uses it as the weavz namespace.
              </p>
            </div>

            {/* Connection selector */}
            {selectedActionRequiresConnection && (
              <div className="space-y-2">
                <Label>Connection</Label>
                {integrationConnections.length === 0 ? (
                  <div className="rounded-md border border-dashed bg-muted/20 p-3">
                    <p className="text-xs text-muted-foreground">
                      No active connections for {selectedIntegration.displayName}.
                    </p>
                    <Button asChild variant="outline" size="sm" className="mt-2 h-7 text-xs">
                      <Link to="/connections">
                        <Link2 className="size-3" /> New Connection
                      </Link>
                    </Button>
                  </div>
                ) : (
                  <Select value={connectionId} onValueChange={setConnectionId}>
                    <SelectTrigger className="min-w-0">
                      <SelectValue placeholder="Select a connection">
                        {selectedConnection ? <ConnectionSelectValue connection={selectedConnection} /> : null}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent className="w-[var(--radix-select-trigger-width)]">
                      {integrationConnections.map(c => (
                        <SelectItem key={c.id} value={c.id} textValue={connectionTextValue(c)} className="items-start">
                          <ConnectionSelectItemLabel connection={c} />
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}

            {/* Input Defaults */}
            {Object.keys(selectedAction.props).length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Settings2 className="size-3.5 text-muted-foreground" />
                  <Label className="text-sm">Input Defaults</Label>
                </div>
                <p className="text-xs text-muted-foreground">
                  Set default values for inputs. Leave blank to let the AI agent fill them at runtime.
                </p>
                <div className="border rounded-lg p-3 bg-muted/20">
                  <PropertyRenderer
                    properties={selectedAction.props}
                    values={inputDefaults}
                    onChange={(key, val) => setInputDefaults(prev => ({ ...prev, [key]: val }))}
                    mode="optional"
                    integrationName={selectedIntegration.name}
                    actionName={selectedAction.name}
                    connectionExternalId={selectedActionRequiresConnection ? connectionExternalId : undefined}
                    workspaceId={workspaceId}
                    integrationAlias={alias || undefined}
                    partialIds={partialIds.length > 0 ? partialIds : undefined}
                  />
                </div>
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setStep('action')}>
                Back
              </Button>
              <Button onClick={handleSubmit} disabled={!canManage || submitting}>
                {submitting ? (
                  <><Loader2 className="size-3.5 mr-1.5 animate-spin" /> Adding...</>
                ) : (
                  'Add Tool'
                )}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ── Test Tool Panel ───────────────────────────────────────────────────

function TestToolPanel({
  tool, integration, workspaceIntegration, connections, onClose, server,
}: {
  tool: McpServerTool
  integration?: Integration
  workspaceIntegration?: WorkspaceIntegration
  connections: Connection[]
  onClose: () => void
  server?: McpServer | null
}) {
  const action = integration?.actions[tool.actionName]
  const [input, setInput] = useState<Record<string, unknown>>(
    () => tool.inputDefaults ? { ...tool.inputDefaults } : {}
  )
  const [connectionExternalId, setConnectionExternalId] = useState<string>('')
  const [endUserExternalId, setEndUserExternalId] = useState<string>('')
  const [executing, setExecuting] = useState(false)
  const [result, setResult] = useState<unknown>(null)
  const [resultError, setResultError] = useState<string | null>(null)
  const [hasExecuted, setHasExecuted] = useState(false)
  const [enforcedKeys, setEnforcedKeys] = useState<Set<string>>(new Set())

  // Load and merge partials into initial input
  useEffect(() => {
    if (!server?.workspaceId) return
    const pIds = (tool.partialIds as string[] | null)
    const loadPartials = async () => {
      try {
        let partials: InputPartial[] = []
        if (pIds && pIds.length > 0) {
          // Load specific partials by ID
          const results = await Promise.all(pIds.map(id => api.partials.get(id).catch(() => null)))
          partials = results.filter(Boolean).map(r => r!.partial)
        } else {
          // Load defaults
          const data = await api.partials.list({
            workspaceId: server.workspaceId!,
            integrationName: tool.integrationName,
            integrationAlias: tool.integrationAlias || undefined,
            actionName: tool.actionName,
          })
          partials = data.partials.filter(p => p.isDefault)
          // Also check integration-wide defaults
          const wideData = await api.partials.list({
            workspaceId: server.workspaceId!,
            integrationName: tool.integrationName,
            integrationAlias: tool.integrationAlias || undefined,
          })
          const wideDefaults = wideData.partials.filter(p => p.isDefault && !p.actionName)
          partials = [...wideDefaults, ...partials]
        }
        if (partials.length > 0) {
          const defaults = tool.inputDefaults ? { ...(tool.inputDefaults as Record<string, unknown>) } : {}
          const merged = mergePartialValues(defaults, partials, {})
          setInput(merged)
          // Collect enforced keys
          const keys = new Set<string>()
          for (const p of partials) {
            for (const k of p.enforcedKeys ?? []) keys.add(k)
          }
          setEnforcedKeys(keys)
        }
      } catch {
        // Silently fall back to inputDefaults
      }
    }
    loadPartials()
  }, [tool, server])

  const integrationConnections = connections.filter(c =>
    integration &&
    c.integrationName === integration.name &&
    c.status === 'ACTIVE' &&
    (!server?.workspaceId || !c.workspaceId || c.workspaceId === server.workspaceId)
  )
  const selectedExecutionConnection = integrationConnections.find(conn => conn.externalId === connectionExternalId)
  const actionRequiresConnection = Boolean(action?.requireAuth && integrationUsesConnections(integration))
  const strategyUsesEndUser = actionRequiresConnection && (workspaceIntegration?.connectionStrategy === 'per_user' ||
    workspaceIntegration?.connectionStrategy === 'per_user_with_fallback'
  )
  const strategyRequiresEndUser = actionRequiresConnection && workspaceIntegration?.connectionStrategy === 'per_user'
  const actionRequiresStateEndUser = workspaceIntegrationRequiresEndUserState(workspaceIntegration)
  const missingStrategyEndUser = strategyRequiresEndUser && !endUserExternalId.trim()
  const missingStateEndUser = actionRequiresStateEndUser && !endUserExternalId.trim()
  const needsEndUserSelector = strategyUsesEndUser || actionRequiresStateEndUser
  const endUserDescription = strategyUsesEndUser && actionRequiresStateEndUser
    ? 'Used for both this tool connection strategy and workspace integration state.'
    : strategyUsesEndUser
      ? 'Use this to test the same per-user resolution an MCP OAuth token provides.'
    : 'This workspace integration stores state under the current end user.'
  const dashboardResult = extractDynamicDashboardEnvelope(result)

  // If tool has a connectionId, find its externalId
  useEffect(() => {
    if (tool.connectionId) {
      const conn = connections.find(c => c.id === tool.connectionId)
      if (conn) setConnectionExternalId(conn.externalId)
    }
  }, [tool.connectionId, connections])

  const handleExecute = async () => {
    if (!integration || !action) return
    setExecuting(true)
    setResultError(null)
    setResult(null)

    try {
      const res = await api.actions.execute({
        integrationName: integration.name,
        actionName: action.name,
        workspaceIntegrationId: tool.sourceWorkspaceIntegrationId || undefined,
        integrationAlias: tool.integrationAlias || undefined,
        input: Object.keys(input).length > 0 ? input : undefined,
        connectionExternalId: connectionExternalId || undefined,
        endUserId: endUserExternalId.trim() || undefined,
        workspaceId: server?.workspaceId ?? '',
        partialIds: (tool.partialIds as string[] | null) || undefined,
      })
      setResult(res)
      setHasExecuted(true)
    } catch (err) {
      setResultError(err instanceof ApiError ? err.message : 'Execution failed')
      setHasExecuted(true)
    } finally {
      setExecuting(false)
    }
  }

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh]">
        <DialogHeader>
          <div className="flex items-center gap-3">
            {integration?.logoUrl && (
              <img
                src={integration.logoUrl}
                alt=""
                className="size-8 rounded-lg object-contain bg-background border border-border/50 p-0.5"
              />
            )}
            <div>
              <DialogTitle className="flex items-center gap-2">
                <Play className="size-4 text-primary" />
                Test: {tool.displayName || action?.displayName || tool.actionName}
              </DialogTitle>
              <DialogDescription>
                {integration?.displayName || tool.integrationName} &middot; {action?.description || tool.actionName}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <Separator />

        <div className="grid gap-4 sm:grid-cols-2 max-h-[60vh] overflow-y-auto pr-1">
          {/* Input Side */}
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <div className="size-1.5 rounded-full bg-blue-500" />
              <h3 className="text-sm font-medium">Input</h3>
            </div>

            {/* Connection */}
            {actionRequiresConnection && (
              <div className="space-y-1.5">
                <Label className="text-xs">Connection</Label>
                {integrationConnections.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No active connections available.
                  </p>
                ) : (
                  <Select value={connectionExternalId} onValueChange={setConnectionExternalId}>
                    <SelectTrigger className="min-w-0">
                      <SelectValue placeholder="Select connection">
                        {selectedExecutionConnection ? <ConnectionSelectValue connection={selectedExecutionConnection} /> : null}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent className="w-[var(--radix-select-trigger-width)]">
                      {integrationConnections.map(c => (
                        <SelectItem key={c.id} value={c.externalId} textValue={connectionTextValue(c)} className="items-start">
                          <ConnectionSelectItemLabel connection={c} />
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}

            {needsEndUserSelector && server?.workspaceId && (
              <div className="space-y-1.5">
                <EndUserExternalIdSelector
                  workspaceId={server.workspaceId}
                  value={endUserExternalId}
                  onChange={setEndUserExternalId}
                  description={endUserDescription}
                />
              </div>
            )}

            {/* Action properties */}
            {action && Object.keys(action.props).length > 0 ? (
              <PropertyRenderer
                properties={action.props}
                values={input}
                onChange={(key, val) => setInput(prev => ({ ...prev, [key]: val }))}
                mode="optional"
                integrationName={integration?.name}
                actionName={action.name}
                connectionExternalId={actionRequiresConnection ? connectionExternalId || undefined : undefined}
                workspaceId={server?.workspaceId || undefined}
                workspaceIntegrationId={tool.sourceWorkspaceIntegrationId || undefined}
                integrationAlias={tool.integrationAlias || undefined}
                partialIds={(tool.partialIds as string[] | null) || undefined}
                endUserId={endUserExternalId.trim() || undefined}
              />
            ) : (
              <p className="text-xs text-muted-foreground">No input parameters.</p>
            )}

            {(missingStrategyEndUser || missingStateEndUser) && (
              <div className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {missingStrategyEndUser
                  ? 'This workspace integration uses per-user credentials. Select an end user to test it from the dashboard.'
                  : 'This workspace integration stores state under Current end user. Select an end user above or change its state policy in workspace settings.'}
              </div>
            )}

            <Button
              onClick={handleExecute}
              disabled={executing || missingStrategyEndUser || missingStateEndUser}
              className="w-full"
            >
              {executing ? (
                <><Loader2 className="size-3.5 mr-1.5 animate-spin" /> Executing...</>
              ) : (
                <><Play className="size-3.5 mr-1.5" /> Execute</>
              )}
            </Button>
          </div>

          {/* Result Side */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <div className={`size-1.5 rounded-full ${hasExecuted ? (resultError ? 'bg-red-500' : 'bg-green-500') : 'bg-muted-foreground/30'}`} />
              <h3 className="text-sm font-medium">Result</h3>
              {hasExecuted && !resultError && result !== null && (
                <CopyButton
                  value={JSON.stringify(result, null, 2)}
                  className="size-5 ml-auto"
                />
              )}
            </div>
            {!hasExecuted ? (
              <div className="flex flex-col items-center justify-center h-40 rounded-lg border border-dashed border-border/50 bg-muted/20">
                <Play className="size-5 text-muted-foreground/30 mb-2" />
                <p className="text-sm text-muted-foreground">Execute the action to see results</p>
              </div>
            ) : resultError ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
                <p className="text-sm text-destructive font-medium mb-1">Error</p>
                <p className="text-xs text-destructive/80 break-all">{resultError}</p>
              </div>
            ) : dashboardResult ? (
              <DynamicDashboardPreview dashboard={dashboardResult} className="max-h-[45vh] overflow-auto" />
            ) : (
              <pre className="text-xs font-mono bg-muted/50 rounded-lg p-3 overflow-auto max-h-[45vh] border border-border/50 whitespace-pre-wrap break-all">
                {JSON.stringify(result, null, 2)}
              </pre>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
