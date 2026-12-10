import { Link, useLocation, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import {
  Cable,
  FolderKanban,
  Server,
  Terminal,
  Zap,
  Users,
  Settings,
  LogOut,
  ChevronsUpDown,
  Plus,
  Moon,
  Sun,
  Monitor,
  Activity,
  CreditCard,
  Layers,
  LayoutDashboard,
  Code2,
  Sparkles,
  ShieldCheck,
  MessagesSquare,
  Check,
  Bot,
  BookOpen,
  KeyRound,
} from 'lucide-react'
import { Logo } from '@/components/logo'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarSeparator,
  useSidebar,
} from '@/components/ui/sidebar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from '@/components/ui/dropdown-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { useTheme } from '@/lib/theme'
import { api, type AuthMe, type Workspace } from '@/lib/api'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'
import {
  getStoredWorkspaceId,
  setActiveWorkspaceId as persistActiveWorkspaceId,
  subscribeWorkspaceScopeChange,
  workspaceSearch,
  WORKSPACES_CHANGED_EVENT,
} from '@/lib/workspace-url'
import { useDashboardExperience } from '@/lib/dashboard-experience'
import { cn } from '@/lib/utils'

const PROJECT_ITEMS = [
  { to: '/members', label: 'Members', icon: Users, description: 'Invite teammates and manage roles' },
  { to: '/billing', label: 'Billing', icon: CreditCard, description: 'Plan, usage, invoices, and add-ons' },
  { to: '/settings', label: 'Settings', icon: Settings, description: 'Project settings, OAuth apps, and webhook secrets' },
] as const

const INTERNAL_ITEMS = [
  { to: '/admin', label: 'Admin', icon: ShieldCheck, description: 'Internal product operations console' },
] as const

type NavItem = {
  to: string
  label: string
  icon: typeof LayoutDashboard
  description?: string
  search?: Record<string, string>
}

const SIDEBAR_WORKSPACES_CACHE_KEY = 'sidebar:workspaces'
const WORKSPACE_SCOPED_PATHS = new Set(['/connections', '/mcp-servers', '/triggers', '/partials', '/approvals', '/playground'])

function useCloseMobileOnNavigation() {
  const { isMobile, setOpenMobile } = useSidebar()
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (isMobile && !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) setOpenMobile(false)
  }
}

interface SidebarWorkspacesSnapshot {
  workspaces: Workspace[]
}

interface AppSidebarProps {
  me: AuthMe | null
  switchingProject?: boolean
  onSwitchOrg: (orgId: string) => void
  onCreateOrg: () => void
  onSignOut: () => void
}

export function AppSidebar({ me, switchingProject = false, onSwitchOrg, onCreateOrg, onSignOut }: AppSidebarProps) {
  const location = useLocation()
  const { isMobile, setOpenMobile } = useSidebar()
  const closeMobileOnNavigation = useCloseMobileOnNavigation()
  const navigate = useNavigate()
  const { mode, setMode } = useDashboardExperience()
  useEffect(() => { if (isMobile) setOpenMobile(false) }, [isMobile, location.pathname, location.search, setOpenMobile])
  function selectDashboardView(nextMode: 'my-ai' | 'platform') {
    if (mode === nextMode) return
    if (isMobile) setOpenMobile(false)
    setMode(nextMode)
    void navigate({ to: '/overview' })
  }
  const advancedRoute = ['/partials', '/workspaces', '/mcp-servers', '/templates'].some(path => location.pathname.startsWith(path)) || new URLSearchParams(location.search).get('view') === 'policies'
  const { theme, setTheme } = useTheme()
  const cachedWorkspaces = useMemo(
    () => readDashboardRouteCache<SidebarWorkspacesSnapshot>(SIDEBAR_WORKSPACES_CACHE_KEY),
    [],
  )
  const [workspaces, setWorkspaces] = useState<Workspace[]>(() => cachedWorkspaces?.workspaces ?? [])
  const [activeWorkspaceId, setActiveWorkspaceId] = useState(() => getStoredWorkspaceId())

  const user = me?.user
  const activeOrg = me?.activeOrg
  const orgs = me?.orgs ?? []
  const initials = user?.name
    ? user.name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2)
    : '??'
  const routeWorkspaceId = useMemo(
    () => getWorkspaceIdFromPath(location.pathname, workspaces),
    [location.pathname, workspaces],
  )
  const displayedActiveWorkspaceId = routeWorkspaceId || activeWorkspaceId

  const loadWorkspaces = useCallback(() => {
    api.workspaces.list()
      .then(data => {
        const snapshot: SidebarWorkspacesSnapshot = { workspaces: data.workspaces }
        writeDashboardRouteCache(SIDEBAR_WORKSPACES_CACHE_KEY, snapshot)
        setWorkspaces(snapshot.workspaces)
        const storedWorkspaceId = getStoredWorkspaceId()
        if (storedWorkspaceId && !snapshot.workspaces.some(workspace => workspace.id === storedWorkspaceId)) {
          persistActiveWorkspaceId('')
        }
        setActiveWorkspaceId(prev =>
          prev && !snapshot.workspaces.some(workspace => workspace.id === prev) ? '' : prev,
        )
      })
      .catch(() => {
        // Sidebar shortcuts should never block the dashboard shell.
      })
  }, [])

  useEffect(() => {
    loadWorkspaces()
  }, [activeOrg?.id, loadWorkspaces])

  useEffect(() => {
    const unsubscribe = subscribeWorkspaceScopeChange((workspaceId) => {
      setActiveWorkspaceId(workspaceId)
    })
    const handleWorkspacesChanged = () => loadWorkspaces()
    window.addEventListener(WORKSPACES_CHANGED_EVENT, handleWorkspacesChanged)
    return () => {
      unsubscribe()
      window.removeEventListener(WORKSPACES_CHANGED_EVENT, handleWorkspacesChanged)
    }
  }, [loadWorkspaces])

  useEffect(() => {
    if (!routeWorkspaceId || routeWorkspaceId === activeWorkspaceId) return
    persistActiveWorkspaceId(routeWorkspaceId)
    setActiveWorkspaceId(routeWorkspaceId)
  }, [activeWorkspaceId, routeWorkspaceId])

  const projectPicker = (
<DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="Switch or create Project" disabled={switchingProject} className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:hidden">
              <FolderKanban className="size-4 shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate"><span className="mr-1 text-muted-foreground">Project</span> {switchingProject ? 'Switching…' : activeOrg?.name ?? 'Choose a Project'}</span><ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64 max-w-[calc(100vw-2rem)]">
            <p className="px-2 py-2 text-xs leading-5 text-muted-foreground">Projects have their own members, MCP Workspaces and billing.</p>
            {orgs.map(org => <DropdownMenuItem key={org.id} onSelect={() => onSwitchOrg(org.id)} disabled={switchingProject} className="gap-2">
              <span className="flex size-6 shrink-0 items-center justify-center rounded bg-muted text-xs font-semibold">{org.name[0]?.toUpperCase()}</span><span className="min-w-0 flex-1 truncate">{org.name}</span>{org.id === activeOrg?.id && <Check className="size-4 shrink-0" />}
            </DropdownMenuItem>)}
            <DropdownMenuSeparator /><DropdownMenuItem onSelect={onCreateOrg}><Plus className="mr-2 size-4" />Create Project</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
  )

  return (
    <Sidebar>
      <SidebarHeader className="gap-3 p-3">
        <Link to="/overview" onClick={closeMobileOnNavigation} className="flex items-center gap-2 px-2 py-1 !no-underline"><Logo size="sm" /><span className="font-semibold group-data-[collapsible=icon]:hidden">Weavz</span></Link>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="Switch Weavz experience" className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-sidebar-border bg-background px-3 py-2 text-left transition-colors hover:bg-sidebar-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring">
              {mode === 'my-ai' ? <Bot className="size-5 shrink-0 text-primary" /> : <Code2 className="size-5 shrink-0 text-primary" />}
              <span className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden"><span className="block text-sm font-semibold">{mode === 'my-ai' ? 'For your AI' : 'For your product'}</span><span className="block text-xs text-muted-foreground">{mode === 'my-ai' ? 'Apps for your AI clients' : 'Tools for your customers'}</span></span>
              <ChevronsUpDown className="size-4 text-muted-foreground group-data-[collapsible=icon]:hidden" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-2rem)] p-2">
            {([
              ['my-ai', 'For your AI', 'Connect your apps to Claude, ChatGPT and other AI clients.', Bot],
              ['platform', 'For your product', 'Build apps and agents for your customers with MCP, SDKs and APIs.', Code2],
            ] as const).map(([value, label, description, Icon]) => <DropdownMenuItem key={value} onSelect={() => selectDashboardView(value)} className="items-start gap-3 p-3">
              <Icon className="mt-0.5 size-5 shrink-0" /><span className="min-w-0 flex-1"><span className="block font-medium">{label}</span><span className="mt-1 block text-xs leading-5 text-muted-foreground">{description}</span></span>{mode === value && <Check className="mt-1 size-4 shrink-0 text-primary" />}
            </DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        {mode === 'platform' && projectPicker}
      </SidebarHeader>

      <SidebarSeparator />

      <SidebarContent>
        {mode === 'my-ai' ? <SidebarNavGroup label="For your AI" items={[
          { to: '/overview', label: 'Home', icon: LayoutDashboard },
          { to: '/apps', label: 'Apps', icon: Cable },
          { to: '/skills', label: 'Skills', icon: Sparkles },
          { to: '/ai-clients', label: 'AI clients', icon: Bot },
          { to: '/activity', label: 'Activity', icon: Activity },
        ]} pathname={location.pathname} /> : <>
          <SidebarNavGroup label="Build" items={[
            { to: '/overview', label: 'Getting started', icon: LayoutDashboard },
            { to: '/playground', label: 'Testing', icon: Terminal },
            { to: '/api-keys', label: 'API & SDKs', icon: KeyRound },
            { to: '/apps', label: 'Apps', icon: Cable },
            { to: '/skills', label: 'Skills', icon: Sparkles },
            { to: '/users', label: 'Users', icon: Users },
            { to: '/auth-configs', label: 'Auth configurations', icon: Code2 },
          ]} pathname={location.pathname} />
          <SidebarNavGroup label="Operate" items={[
            { to: '/triggers', label: 'Triggers', icon: Zap },
            { to: '/approvals', label: 'Approvals', icon: ShieldCheck },
            { to: '/activity', label: 'Logs & activity', icon: Activity },
          ]} pathname={location.pathname} />
        </>}
        <SidebarGroup>
          <details key={advancedRoute ? 'advanced-open' : 'advanced-closed'} open={advancedRoute || undefined} className="group-data-[collapsible=icon]:hidden">
            <summary className="cursor-pointer rounded-md px-2 py-2 text-xs font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring">Advanced</summary>
            <SidebarNavGroup label="Execution setup" items={[
              { to: '/workspaces', label: 'MCP Workspaces', icon: FolderKanban, description: 'Choose a workspace without mixing accounts' },
              { to: '/templates', label: 'Templates', icon: Sparkles },
            ]} pathname={location.pathname} afterItem={(item) => item.to === '/workspaces' ? <WorkspaceSidebarSubmenu workspaces={workspaces} activeWorkspaceId={displayedActiveWorkspaceId} pathname={location.pathname} /> : null} />
            <SidebarNavGroup label="Optional settings" items={[
              { to: '/approvals', label: 'Approval requests', icon: ShieldCheck },
              { to: '/connections', label: 'Connection records', icon: Cable },
              { to: '/approvals', search: { view: 'policies' }, label: 'Approval rules', icon: ShieldCheck },
              { to: '/partials', label: 'Saved inputs', icon: Layers },
            ]} pathname={location.pathname} />
          </details>
        </SidebarGroup>
        {mode === 'platform' && <SidebarNavGroup label="Project" items={PROJECT_ITEMS} pathname={location.pathname} />}
        {me?.isProductAdmin ? (
          <SidebarNavGroup label="Internal" items={INTERNAL_ITEMS} pathname={location.pathname} />
        ) : null}
      </SidebarContent>

      <SidebarFooter>
        {mode === 'my-ai' && <div className="group-data-[collapsible=icon]:hidden">
          <details className="rounded-lg border border-sidebar-border"><summary className="cursor-pointer rounded-lg px-3 py-2 text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring">Team &amp; billing</summary><div className="px-1 pb-2">{projectPicker}<SidebarNavGroup label="Project" items={PROJECT_ITEMS} pathname={location.pathname} /></div></details>
        </div>}
        <SidebarMenu>
          <SidebarMenuItem><SidebarMenuButton asChild><a href={mode === 'my-ai' ? 'https://weavz.io/docs/guides/weavz-mcp-app' : 'https://weavz.io/docs'} target="_blank" rel="noopener noreferrer"><BookOpen /><span>Documentation</span></a></SidebarMenuButton></SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild tooltip="Need help getting set up? Talk to our engineers">
              <a
                href="https://weavz.io/contact?subject=Technical+Support"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Talk to our engineers (opens in a new tab)"
              >
                <MessagesSquare aria-hidden="true" />
                <span>Talk to our engineers</span>
              </a>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton size="lg" className="w-full">
                  <Avatar className="size-8">
                    <AvatarImage src={user?.image ?? undefined} />
                    <AvatarFallback className="text-xs">{initials}</AvatarFallback>
                  </Avatar>
                  <div className="flex flex-col gap-0.5 leading-none flex-1 text-left">
                    <span className="font-medium truncate text-sm">{user?.name ?? 'User'}</span>
                    <span className="text-xs text-muted-foreground truncate">{user?.email ?? ''}</span>
                  </div>
                  <ChevronsUpDown className="ml-auto size-4" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" side="top" className="w-56">
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    {theme === 'dark' ? <Moon className="mr-2 size-4" /> :
                     theme === 'light' ? <Sun className="mr-2 size-4" /> :
                     <Monitor className="mr-2 size-4" />}
                    Theme
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuItem onClick={() => setTheme('light')}>
                      <Sun className="mr-2 size-4" /> Light
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setTheme('dark')}>
                      <Moon className="mr-2 size-4" /> Dark
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setTheme('system')}>
                      <Monitor className="mr-2 size-4" /> System
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onSignOut}>
                  <LogOut className="mr-2 size-4" />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  )
}

function SidebarNavGroup({
  label,
  items,
  pathname,
  afterItem,
}: {
  label: string
  items: readonly NavItem[]
  pathname: string
  afterItem?: (item: NavItem) => ReactNode
}) {
  const closeMobileOnNavigation = useCloseMobileOnNavigation()
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map(item => {
            const active = (pathname === item.to || pathname.startsWith(item.to)) && (item.to !== '/approvals' || (new URLSearchParams(window.location.search).get('view') === 'policies') === (item.search?.view === 'policies'))
            return (
              <SidebarMenuItem key={`${item.to}:${item.search?.view || ''}`}>
                <SidebarMenuButton asChild isActive={active} tooltip={item.description}>
                  <Link to={item.to} search={item.search} onClick={closeMobileOnNavigation}>
                    <item.icon />
                    <span>{item.label}</span>
                  </Link>
                </SidebarMenuButton>
                {afterItem?.(item)}
              </SidebarMenuItem>
            )
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

function WorkspaceSidebarSubmenu({
  workspaces,
  activeWorkspaceId,
  pathname,
}: {
  workspaces: Workspace[]
  activeWorkspaceId: string
  pathname: string
}) {
  const closeMobileOnNavigation = useCloseMobileOnNavigation()
  if (workspaces.length === 0) return null
  const workspaceScopedPath = getWorkspaceScopedPath(pathname)

  return (
    <SidebarMenuSub className="max-h-48 overflow-y-auto pr-1">
      {workspaces.map(workspace => {
        const active = workspace.id === activeWorkspaceId
        const content = (
          <>
            <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
            {active && (
              <div className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium text-primary">
                Active
              </div>
            )}
          </>
        )

        return (
          <SidebarMenuSubItem key={workspace.id}>
            <SidebarMenuSubButton asChild size="sm" isActive={active}>
              {workspaceScopedPath ? (
                <Link
                  to={workspaceScopedPath}
                  search={workspaceSearch(workspace.id)}
                  onClick={event => { persistActiveWorkspaceId(workspace.id); closeMobileOnNavigation(event) }}
                  className={cn(active && 'font-medium')}
                >
                  {content}
                </Link>
              ) : (
                <Link
                  to="/workspaces/$workspaceId"
                  params={{ workspaceId: workspace.id }}
                  onClick={event => { persistActiveWorkspaceId(workspace.id); closeMobileOnNavigation(event) }}
                  className={cn(active && 'font-medium')}
                >
                  {content}
                </Link>
              )}
            </SidebarMenuSubButton>
          </SidebarMenuSubItem>
        )
      })}
    </SidebarMenuSub>
  )
}

function getWorkspaceScopedPath(pathname: string) {
  const match = Array.from(WORKSPACE_SCOPED_PATHS).find(path => pathname === path || pathname.startsWith(`${path}/`))
  return match || ''
}

function getWorkspaceIdFromPath(pathname: string, workspaces: Workspace[]) {
  const match = pathname.match(/^\/workspaces\/([^/?#]+)/)
  if (!match) return ''
  const workspaceId = decodeURIComponent(match[1])
  return workspaces.some(workspace => workspace.id === workspaceId) ? workspaceId : ''
}
