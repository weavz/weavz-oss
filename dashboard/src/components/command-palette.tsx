import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  LayoutDashboard, Cable, FolderKanban, Zap,
  KeyRound, Users, Settings, Plus, Terminal, Layers, Activity,
  Sparkles, ShieldCheck, CreditCard,
} from 'lucide-react'
import {
  CommandDialog, CommandInput, CommandList, CommandEmpty,
  CommandGroup, CommandItem,
} from '@/components/ui/command'
import { CreateWorkspaceDialog } from '@/components/create-workspace-dialog'
import { useDashboardExperience } from '@/lib/dashboard-experience'
import { useCanManageOrganization } from '@/lib/dashboard-authority'

const pages = [
  { label: 'Home', icon: LayoutDashboard, to: '/overview' },
  { label: 'AI clients', icon: Terminal, to: '/ai-clients' },
  { label: 'Skills', icon: Sparkles, to: '/skills' },
  { label: 'Templates', icon: Sparkles, to: '/templates' },
  { label: 'Testing', icon: Terminal, to: '/playground' },
  { label: 'MCP Workspaces', icon: FolderKanban, to: '/workspaces' },
  { label: 'Apps', icon: Cable, to: '/apps' },
  { label: 'Auth configurations', icon: KeyRound, to: '/auth-configs' },
  { label: 'Users', icon: Users, to: '/users' },
  { label: 'Triggers', icon: Zap, to: '/triggers' },
  { label: 'Saved inputs', icon: Layers, to: '/partials' },
  { label: 'Approvals', icon: ShieldCheck, to: '/approvals' },
  { label: 'Activity', icon: Activity, to: '/activity' },
  { label: 'API Keys', icon: KeyRound, to: '/api-keys' },
  { label: 'Members', icon: Users, to: '/members' },
  { label: 'Billing', icon: CreditCard, to: '/billing' },
  { label: 'Settings', icon: Settings, to: '/settings' },
] as const

const adminPages = [
  { label: 'Admin Console', icon: ShieldCheck, to: '/admin' },
] as const

interface CommandPaletteProps {
  canOpenAdmin?: boolean
  onCreateConnection?: () => void
  onCreateWorkspace?: () => void
  onCreateApiKey?: () => void
}

export function CommandPalette({
  canOpenAdmin,
  onCreateConnection,
  onCreateWorkspace,
  onCreateApiKey,
}: CommandPaletteProps) {
  const [open, setOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const canManage = useCanManageOrganization()
  const { mode } = useDashboardExperience()
  const visiblePages = mode === 'platform' ? pages.filter(page => page.to !== '/ai-clients') : pages.filter(page => !['/templates', '/playground', '/workspaces', '/triggers', '/partials', '/api-keys', '/auth-configs', '/users'].includes(page.to))
  const navigate = useNavigate()

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen(prev => !prev)
      }
    }
    document.addEventListener('keydown', down)
    return () => document.removeEventListener('keydown', down)
  }, [])

  const runAction = (fn: (() => void) | undefined, fallbackTo: string) => {
    setOpen(false)
    if (fn) {
      fn()
      return
    }
    navigate({ to: fallbackTo })
  }

  return (
    <>
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder="Type a command or search..." />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        <CommandGroup heading="Pages">
          {[...visiblePages, ...(canOpenAdmin ? adminPages : [])].map(page => (
            <CommandItem
              key={page.to}
              onSelect={() => {
                setOpen(false)
                navigate({ to: page.to })
              }}
            >
              <page.icon className="mr-2 size-4" />
              {page.label}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="Quick Actions">
          {canManage && mode === 'platform' && <CommandItem onSelect={() => { setOpen(false); if (onCreateWorkspace) onCreateWorkspace(); else setCreateOpen(true) }}>
            <Plus className="mr-2 size-4" />
            New MCP Workspace
          </CommandItem>}
          <CommandItem onSelect={() => runAction(onCreateConnection, '/apps')}>
            <Plus className="mr-2 size-4" />
            {mode === 'my-ai' ? 'Connect an app' : 'New Connection'}
          </CommandItem>
          {mode === 'platform' && <CommandItem onSelect={() => runAction(onCreateApiKey, '/api-keys')}>
            <Plus className="mr-2 size-4" />
            New API Key
          </CommandItem>}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
    <CreateWorkspaceDialog trigger={null} open={createOpen} onOpenChange={setCreateOpen} onCreated={workspace => { void navigate({ to: '/workspaces/$workspaceId', params: { workspaceId: workspace.id }, search: { tab: 'integrations' } }) }} />
    </>
  )
}
