import { useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, Search } from 'lucide-react'
import type { IntegrationSummary } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { IntegrationLogo } from '@/components/integration-logo'

import { APP_TASKS, catalogAppStatus, findCatalogApps } from '@/lib/app-discovery'
export function AppCatalog({ integrations, loading = false, unavailable = false, onSelect, connected = new Set<string>(), configured = new Set<string>() }: { integrations: IntegrationSummary[]; loading?: boolean; unavailable?: boolean; onSelect: (app: IntegrationSummary) => void; connected?: Set<string>; configured?: Set<string> }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [task, setTask] = useState<string | null>(null)
  const [visible, setVisible] = useState(24)
  const searchRef = useRef<HTMLInputElement>(null)
  const categories = useMemo(() => [...new Set(integrations.flatMap(app => app.categories))].sort(), [integrations])
  const label = (value: string) => value.toLowerCase().replace(/[_-]/g, ' ').replace(/\b\w/g, char => char.toUpperCase())
  const results = useMemo(() => findCatalogApps(integrations, query, category, task), [integrations, query, category, task])
  const hasFilters = Boolean(query.trim() || category !== 'all' || task)
  const listUnavailable = unavailable && !integrations.length
  return <section className="space-y-6" aria-label="App catalog">
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Explore apps by task"><span className="mr-1 text-sm text-muted-foreground">Explore by task</span>{APP_TASKS.map(item => <button key={item.label} type="button" aria-pressed={task === item.label} onClick={() => { setTask(task === item.label ? null : item.label); setQuery(''); setCategory('all'); setVisible(24) }} className={`min-h-10 rounded-md border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${task === item.label ? 'border-primary bg-primary/5' : 'hover:bg-muted'}`}>{item.label}</button>)}</div>
    <div className="flex flex-col gap-3 sm:flex-row"><div className="relative flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" /><Input ref={searchRef} aria-label="Search apps" placeholder="Search apps or what you want to do…" className="h-11 pl-10" value={query} onChange={event => { setQuery(event.target.value); setVisible(24) }} /></div><select aria-label="App category" value={category} onChange={event => { setCategory(event.target.value); setVisible(24) }} className="h-11 min-w-0 rounded-md border bg-background px-3 text-sm sm:max-w-56"><option value="all">All categories</option>{categories.map(value => <option key={value} value={value}>{label(value)}</option>)}</select></div>
    <div aria-live="polite" className="flex items-center justify-between gap-3"><h2 className="text-base font-semibold">{hasFilters ? 'Matching apps' : 'Explore apps'}</h2><span className="text-sm text-muted-foreground">{loading ? 'Loading…' : listUnavailable ? 'Unavailable' : `${results.length} ${results.length === 1 ? 'app' : 'apps'}`}</span></div>
    {loading ? <div role="status" aria-label="Loading available apps" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-24 rounded-xl sm:h-36" />)}</div> : listUnavailable ? <p className="py-4 text-sm text-muted-foreground">The app list is unavailable. Try again above.</p> : !results.length ? <div className="rounded-xl border border-dashed px-6 py-12 text-center"><h3 className="font-semibold">{hasFilters ? 'No matching apps' : 'No apps available'}</h3><p className="mt-2 text-sm text-muted-foreground">{hasFilters ? 'Try an app name or a broader task, such as email or calendar.' : 'Please try again later or contact support.'}</p>{hasFilters && <Button className="mt-4" variant="outline" onClick={() => { setQuery(''); setCategory('all'); setTask(null); setVisible(24); searchRef.current?.focus() }}>Clear filters</Button>}</div> : <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{results.slice(0, visible).map(app => <article key={app.name} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border bg-card p-3 transition-colors hover:border-primary/40 sm:flex sm:flex-col sm:items-stretch sm:p-4">
      <div className="flex min-w-0 items-center gap-3"><IntegrationLogo integration={app} className="size-10 shrink-0 border-zinc-200 bg-white text-zinc-800" imageClassName="size-7" /><div className="min-w-0"><h3 className="break-words text-sm font-semibold">{app.displayName}</h3><p className="mt-1 text-xs text-muted-foreground">{app.actionCount} {app.actionCount === 1 ? 'tool' : 'tools'}{app.triggerCount ? ` · ${app.triggerCount} triggers` : ''}</p></div></div>
      <p className="hidden text-xs leading-5 text-muted-foreground sm:line-clamp-1">{app.description}</p><div className="flex flex-col items-end gap-2 sm:mt-auto sm:flex-row sm:items-center sm:justify-between sm:pt-1"><span className="flex items-center gap-1 text-xs text-muted-foreground">{connected.has(app.name) && <Check className="size-3.5 text-primary" />}{catalogAppStatus(app, connected.has(app.name), configured.has(app.name))}</span><Button variant="outline" size="sm" aria-label={`Open ${app.displayName}`} onClick={() => onSelect(app)}>Open<ArrowRight className="size-3.5" /></Button></div>
    </article>)}</div>}
    {results.length > visible && <div className="text-center"><Button variant="outline" onClick={() => setVisible(value => value + 24)}>Show more apps</Button></div>}
  </section>
}
