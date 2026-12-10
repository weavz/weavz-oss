import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, FolderKanban, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, type OrgFull, type Workspace } from '@/lib/api'
import { clearDashboardClientState } from '@/lib/query-client'
import { toast } from 'sonner'

type CreatedProject = { org: OrgFull; workspace?: Workspace }
interface CreateOrganizationDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (result: CreatedProject) => void | Promise<void>
  trigger?: ReactNode | null
  required?: boolean
  onBack?: () => void
  inline?: boolean
}
export function CreateOrganizationDialog({ open, onOpenChange, onCreated, trigger = null, required = false, onBack, inline = false }: CreateOrganizationDialogProps) {
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<CreatedProject | null>(null)
  useEffect(() => { if (open) { setName(''); setSlug(''); setError(''); setCreated(null) } }, [open])
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (loading) return
    setLoading(true); setError('')
    try {
      let result = created
      if (!result) {
        const { org } = await api.auth.createOrg({ name: name.trim(), slug })
        result = { org }
        setCreated(result)
        clearDashboardClientState()
        try {
          const setup = await api.projectContext.setup()
          const workspace = setup.workspace ?? undefined
          result = { org, workspace }
          setCreated(result)
        } catch {
          toast.warning('Project created. Create your first MCP Workspace from Getting started.')
        }
      }
      await onCreated(result)
      onOpenChange(false)
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not create your Project. Try again.') }
    finally { setLoading(false) }
  }
  const description = 'A Project brings together your team, apps and billing. We’ll prepare it for your first integration.'
  const form = <form onSubmit={submit} className="space-y-5">
    <div className="space-y-2"><Label htmlFor="project-name">Project name</Label><Input id="project-name" placeholder="Acme assistant" value={name} autoFocus required disabled={loading || Boolean(created)} onChange={event => { const value = event.target.value; setName(value); if (!slug || slug === toSlug(name)) setSlug(toSlug(value)) }} /></div>
    <details className="space-y-2"><summary className="cursor-pointer rounded text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Project URL</summary><Label htmlFor="project-slug">Slug</Label><Input id="project-slug" value={slug} onChange={event => setSlug(event.target.value)} required pattern="^[a-z0-9](?:[a-z0-9]|-)*$" maxLength={50} disabled={loading || Boolean(created)} /><p className="text-xs text-muted-foreground">Lowercase letters, numbers and hyphens.</p></details>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex flex-wrap items-center justify-end gap-2">{onBack && <Button type="button" variant="ghost" onClick={onBack} disabled={loading}>Change path</Button>}{!required && <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>Cancel</Button>}<Button type="submit" disabled={loading || !name.trim() || !slug}>{loading ? <Loader2 className="size-4 animate-spin" /> : <ArrowRight className="size-4" />}{loading ? 'Preparing your Project…' : created ? 'Continue to your Project' : 'Create Project'}</Button></div>
  </form>
  if (inline) return <section className="mx-auto max-w-lg space-y-7"><div><FolderKanban className="mb-4 size-7 text-primary" /><h1 className="text-3xl font-semibold tracking-tight">Create your Project</h1><p className="mt-3 text-sm leading-6 text-muted-foreground">{description}</p></div>{form}</section>
  return <Dialog open={open} onOpenChange={next => { if (!loading && (!required || next)) onOpenChange(next) }}>{trigger !== null && <DialogTrigger asChild>{trigger}</DialogTrigger>}<DialogContent className="sm:max-w-lg" showCloseButton={!required}><DialogHeader><DialogTitle>Create a Project</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>{form}</DialogContent></Dialog>
}
function toSlug(value: string) { return value.toLowerCase().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 50) }
