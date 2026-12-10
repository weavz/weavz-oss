import { useEffect, useMemo, useState } from 'react'
import { Zap } from 'lucide-react'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

export interface IntegrationLogoItem {
  name?: string
  integrationName?: string
  displayName?: string
  alias?: string | null
  logoUrl?: string | null
}

export function getIntegrationLabel(integration: IntegrationLogoItem) {
  return integration.displayName || integration.name || integration.integrationName || integration.alias || 'Integration'
}

function getIntegrationInitials(integration: IntegrationLogoItem) {
  const label = getIntegrationLabel(integration)
  const initials = label
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase() || '')
    .join('')
  return initials || (integration.integrationName || integration.name || 'IN').slice(0, 2).toUpperCase()
}

export function IntegrationLogo({
  integration,
  className,
  imageClassName,
}: {
  integration: IntegrationLogoItem
  className?: string
  imageClassName?: string
}) {
  const [failed, setFailed] = useState(false)
  const label = getIntegrationLabel(integration)
  const initials = getIntegrationInitials(integration)

  useEffect(() => {
    setFailed(false)
  }, [integration.logoUrl])

  return (
    <span
      className={cn(
        'inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-background text-[10px] font-semibold text-muted-foreground shadow-sm',
        className,
      )}
      title={label}
      aria-label={label}
    >
      {integration.logoUrl && !failed ? (
        <img
          src={integration.logoUrl}
          alt=""
          className={cn('size-5 object-contain', imageClassName)}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : initials ? (
        initials
      ) : (
        <Zap className="size-3.5" />
      )}
    </span>
  )
}

export function IntegrationLogoStack({
  integrations,
  max = 6,
  className,
  logoClassName,
  summaryClassName,
  showSummary = false,
  tooltipLabel,
}: {
  integrations: IntegrationLogoItem[]
  max?: number
  className?: string
  logoClassName?: string
  summaryClassName?: string
  showSummary?: boolean
  tooltipLabel?: string
}) {
  const visible = integrations.slice(0, max)
  const remaining = Math.max(0, integrations.length - visible.length)
  const labels = useMemo(() => integrations.map(getIntegrationLabel), [integrations])

  if (integrations.length === 0) return null

  const stack = (
    <span className={cn('inline-flex min-w-0 items-center', className)}>
      {visible.map((integration, index) => (
        <IntegrationLogo
          key={`${integration.integrationName || integration.name || integration.displayName}-${integration.alias || index}`}
          integration={integration}
          className={cn(index > 0 && '-ml-2', logoClassName)}
        />
      ))}
      {remaining > 0 && (
        <span className={cn(
          'inline-flex size-8 shrink-0 items-center justify-center rounded-md border bg-background text-[10px] font-semibold text-muted-foreground shadow-sm',
          visible.length > 0 && '-ml-2',
          logoClassName,
        )}>
          +{remaining}
        </span>
      )}
      {showSummary && (
        <span className={cn('ml-3 min-w-0 truncate text-xs text-muted-foreground', summaryClassName)}>
          {labels.slice(0, 3).join(', ')}
          {labels.length > 3 ? ` and ${labels.length - 3} more` : ''}
        </span>
      )}
    </span>
  )

  return (
    <TooltipProvider delayDuration={250}>
      <Tooltip>
        <TooltipTrigger asChild>{stack}</TooltipTrigger>
        <TooltipContent className="max-w-xs border bg-popover p-3 text-popover-foreground shadow-md">
          <div className="space-y-2">
            <p className="text-xs font-medium">{tooltipLabel || `${integrations.length} app${integrations.length === 1 ? '' : 's'}`}</p>
            <div className="grid gap-1">
              {integrations.slice(0, 12).map((integration, index) => (
                <div key={`${getIntegrationLabel(integration)}-${index}`} className="flex items-center gap-2 text-xs text-muted-foreground">
                  <IntegrationLogo integration={integration} className="size-5 rounded" imageClassName="size-3.5" />
                  <span className="truncate">{getIntegrationLabel(integration)}</span>
                  {integration.alias && integration.alias !== integration.integrationName && (
                    <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px]">{integration.alias}</span>
                  )}
                </div>
              ))}
              {integrations.length > 12 && (
                <p className="text-xs text-muted-foreground">+{integrations.length - 12} more</p>
              )}
            </div>
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
