import { useState } from 'react'
import { Search, Puzzle } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'

interface PickerIntegration {
  name: string
  displayName: string
  description: string
  logoUrl: string
  auth?: { type: string } | null
  authOptions?: ReadonlyArray<{ type: string }>
}

function authLabel(type?: string): string {
  if (!type) return 'No Auth'
  if (type.includes('OAUTH2')) return 'OAuth2'
  if (type === 'SECRET_TEXT') return 'API Key'
  if (type === 'BASIC_AUTH') return 'Basic Auth'
  if (type === 'CUSTOM_AUTH') return 'Custom'
  return 'No Auth'
}

function integrationAuthLabel(integration: PickerIntegration): string {
  const options = integration.authOptions?.length
    ? integration.authOptions
    : integration.auth
      ? [integration.auth]
      : []
  const connectable = options.filter(option => option.type !== 'NONE')
  if (connectable.length > 1) return `${connectable.length} auth methods`
  return authLabel(connectable[0]?.type || integration.auth?.type)
}

function searchScore(integration: PickerIntegration, query: string): number {
  if (!query) return 1
  const displayName = integration.displayName.toLowerCase()
  const name = integration.name.toLowerCase()
  const description = integration.description.toLowerCase()
  if (displayName === query || name === query) return 100
  if (displayName.startsWith(query) || name.startsWith(query)) return 90
  if (displayName.includes(query) || name.includes(query)) return 80
  if (description.includes(query)) return 10
  return 0
}

interface IntegrationPickerProps<T extends PickerIntegration> {
  integrations: T[]
  loading?: boolean
  search: string
  onSearchChange: (s: string) => void
  onSelect: (integration: T) => void
  filterFn?: (integration: T) => boolean
}

export function IntegrationPicker<T extends PickerIntegration>({
  integrations,
  loading,
  search,
  onSearchChange,
  onSelect,
  filterFn,
}: IntegrationPickerProps<T>) {
  const query = search.trim().toLowerCase()
  const filtered = integrations
    .filter(p => filterFn ? filterFn(p) : true)
    .map(integration => ({ integration, score: searchScore(integration, query) }))
    .filter(item => !query || item.score > 0)
    .sort((a, b) => query
      ? b.score - a.score || a.integration.displayName.localeCompare(b.integration.displayName)
      : 0)
    .map(item => item.integration)

  return (
    <div className="min-w-0 space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
        <Input
          placeholder="Search integrations..."
          value={search}
          onChange={e => onSearchChange(e.target.value)}
          className="pl-9"
          autoFocus
          aria-label="Search integrations"
        />
      </div>

      <div className="max-h-72 overflow-y-auto -mx-1 px-1">
        {loading ? (
          <div className="space-y-1">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-3 py-2.5">
                <Skeleton className="size-8 rounded-lg shrink-0" />
                <div className="flex-1 min-w-0">
                  <Skeleton className="h-4 w-28 mb-1.5" />
                  <Skeleton className="h-3 w-44" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center py-8 text-center">
            <Puzzle className="size-8 text-muted-foreground/40 mb-2" />
            <p className="text-sm text-muted-foreground">No integrations found</p>
          </div>
        ) : (
          <div className="space-y-0.5">
            {filtered.map(integration => (
              <IntegrationRow key={integration.name} integration={integration} onSelect={onSelect} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function IntegrationLogo({ integration }: { integration: PickerIntegration }) {
  const [imgError, setImgError] = useState(false)

  if (!integration.logoUrl || imgError) {
    return (
      <div className="size-8 rounded-lg bg-muted flex items-center justify-center text-xs font-bold text-muted-foreground shrink-0">
        {integration.displayName[0]?.toUpperCase()}
      </div>
    )
  }

  return (
    <img
      src={integration.logoUrl}
      alt=""
      className="size-8 rounded-lg object-contain bg-background border border-border/50 p-0.5 shrink-0"
      onError={() => setImgError(true)}
    />
  )
}

function IntegrationRow<T extends PickerIntegration>({ integration, onSelect }: { integration: T; onSelect: (p: T) => void }) {
  return (
    <button
      type="button"
      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-accent/70 active:bg-accent text-left transition-colors group"
      onClick={() => onSelect(integration)}
    >
      <IntegrationLogo integration={integration} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-medium text-sm truncate">
            {integration.displayName}
          </span>
          <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-normal shrink-0 opacity-60 group-hover:opacity-100 transition-opacity">
            {integrationAuthLabel(integration)}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground truncate mt-0.5">
          {integration.description}
        </p>
      </div>
    </button>
  )
}
