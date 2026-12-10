import { useEffect, useState, type ReactNode } from 'react'
import { useCanManageOrganization } from '@/lib/dashboard-authority'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, ApiError, type Workspace } from '@/lib/api'
import { notifyWorkspacesChanged, setActiveWorkspaceId } from '@/lib/workspace-url'
import { toast } from 'sonner'

interface CreateWorkspaceDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (workspace: Workspace) => void
  trigger?: ReactNode | null
}

export function CreateWorkspaceDialog({
  open,
  onOpenChange,
  onCreated,
  trigger,
}: CreateWorkspaceDialogProps) {
  const canManage = useCanManageOrganization()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (open) {
      setName('')
      setSlug('')
    }
  }, [open])

  const handleNameChange = (value: string) => setName(value)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    try {
      const { workspace } = await api.workspaces.create({ name: name.trim(), ...(slug ? { slug } : {}) })
      setActiveWorkspaceId(workspace.id)
      notifyWorkspacesChanged()
      toast.success('MCP Workspace created')
      onOpenChange(false)
      onCreated(workspace)
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Failed to create workspace')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger !== null && (
        <DialogTrigger asChild>
          {trigger ?? (
            <Button disabled={!canManage}>
              <Plus className="mr-2 size-4" /> New MCP Workspace
            </Button>
          )}
        </DialogTrigger>
      )}
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create MCP Workspace</DialogTitle>
          <DialogDescription>
            Add your apps and connect your AI. Your MCP endpoint is created automatically.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="ws-name">Name</Label>
            <Input id="ws-name" value={name} onChange={e => handleNameChange(e.target.value)} maxLength={100} required />
          </div>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm text-muted-foreground">Advanced</summary>
            <div className="mt-3 space-y-2">
            <Label htmlFor="ws-slug">Workspace slug</Label>
            <Input
              id="ws-slug"
              value={slug}
              onChange={e => setSlug(e.target.value)}
              pattern="^[a-z0-9](?:[a-z0-9]|-)*$"
              maxLength={50}
            />
            </div>
          </details>
          <DialogFooter>
            <Button type="submit" disabled={!canManage || loading || !name.trim()}>
              {loading ? 'Creating...' : 'Create'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
