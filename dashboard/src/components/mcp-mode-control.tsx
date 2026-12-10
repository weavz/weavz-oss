import { useEffect, useId, useState } from 'react'
import { Code2, Loader2, Wrench } from 'lucide-react'
import { api, type McpServer } from '@/lib/api'
import { useCanManageOrganization } from '@/lib/dashboard-authority'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export function McpModeControl({ server, onUpdated }: { server: Pick<McpServer, 'id' | 'mode'>; onUpdated: (server: McpServer) => void }) {
  const canManage = useCanManageOrganization()
  const labelId = useId()
  const [selected, setSelected] = useState(server.mode)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  useEffect(() => { setSelected(server.mode); setError('') }, [server.id, server.mode])

  async function save() {
    if (!canManage || saving || selected === server.mode) return
    setSaving(true)
    setError('')
    setSaved(false)
    try {
      const result = await api.mcpServers.update(server.id, { mode: selected })
      onUpdated(result.server)
      setSaved(true)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not change tool mode. Try saving again.')
    } finally { setSaving(false) }
  }

  return <section aria-labelledby={labelId} className="space-y-4">
    <div><h3 id={labelId} className="font-semibold">How your AI uses tools</h3><p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">Choose the interface your AI client or agent supports.</p></div>
    <fieldset disabled={!canManage || saving} className="grid gap-3 sm:grid-cols-2">
      <legend className="sr-only">MCP tool mode</legend>
      {([
        { value: 'CODE', title: 'Code Mode', Icon: Code2, description: 'Your AI discovers apps and combines tool calls in a script. Useful for tasks with several steps.' },
        { value: 'TOOLS', title: 'Tool Mode', Icon: Wrench, description: 'Each enabled action appears as a tool. Useful for clients that expect individual tools.' },
      ] as const).map(({ value, title, Icon, description }) => <label key={value} className={cn('flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring', selected === value ? 'border-primary bg-primary/5' : 'hover:bg-muted/40', (!canManage || saving) && 'cursor-default opacity-70')}>
        <input type="radio" name={labelId} value={value} checked={selected === value} onChange={() => { setSelected(value); setError(''); setSaved(false) }} className="mt-1 size-4 shrink-0 accent-primary" />
        <span><span className="flex items-center gap-2 text-sm font-medium"><Icon className="size-4" aria-hidden="true" />{title}{server.mode === value && <span className="text-xs font-normal text-muted-foreground">Current</span>}</span><span className="mt-2 block text-sm leading-6 text-muted-foreground">{description}</span></span>
      </label>)}
    </fieldset>
    <p className="max-w-2xl text-xs leading-5 text-muted-foreground">The MCP URL stays the same. Refresh tools in your AI client after switching. Moving to Code Mode may require reconnecting to authorize code access. Public-directory connectors keep their supported tool interface.</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {saved && <p role="status" className="text-sm">Tool mode saved. Refresh tools in your AI client.</p>}
    {canManage ? <Button type="button" disabled={saving || selected === server.mode} onClick={() => void save()}>{saving && <Loader2 className="size-4 animate-spin" />}{saving ? 'Saving mode…' : 'Save tool mode'}</Button> : <p className="text-sm text-muted-foreground">A Project owner or admin can change the tool mode.</p>}
  </section>
}
