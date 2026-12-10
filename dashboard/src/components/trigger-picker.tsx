import { Search, Radio } from 'lucide-react'
import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import type { Integration, IntegrationTrigger } from '@/lib/api'

function triggerTypeLabel(type: string): string {
  switch (type) {
    case 'WEBHOOK': return 'Webhook'
    case 'POLLING': return 'Polling'
    case 'APP_WEBHOOK': return 'App Webhook'
    default: return type
  }
}

interface TriggerPickerProps {
  integration: Integration
  onSelect: (trigger: IntegrationTrigger) => void
}

export function TriggerPicker({ integration, onSelect }: TriggerPickerProps) {
  const [search, setSearch] = useState('')

  const triggers = Object.values(integration.triggers).filter(t =>
    !search ||
    t.displayName.toLowerCase().includes(search.toLowerCase()) ||
    t.description.toLowerCase().includes(search.toLowerCase())
  )

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
        <Input
          placeholder="Search triggers..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="pl-9"
          autoFocus
          aria-label="Search triggers"
        />
      </div>

      <div className="max-h-72 overflow-y-auto -mx-1 px-1">
        {triggers.length === 0 ? (
          <div className="flex flex-col items-center py-8 text-center">
            <Radio className="size-8 text-muted-foreground/40 mb-2" />
            <p className="text-sm text-muted-foreground">No triggers found</p>
          </div>
        ) : (
          <div className="space-y-0.5">
            {triggers.map(trigger => (
              <button
                key={trigger.name}
                type="button"
                className="w-full flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-accent/70 active:bg-accent text-left transition-colors"
                onClick={() => onSelect(trigger)}
              >
                <div className="size-8 rounded-lg bg-muted flex items-center justify-center shrink-0 mt-0.5">
                  <Radio className="size-3.5 text-muted-foreground" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">{trigger.displayName}</span>
                    <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-normal shrink-0">
                      {triggerTypeLabel(trigger.type)}
                    </Badge>
                    {trigger.requireAuth && (
                      <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-normal shrink-0">
                        Auth
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">
                    {trigger.description}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
