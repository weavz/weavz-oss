import type { Connection } from '@/lib/api'
import { cn } from '@/lib/utils'

export function shortenMiddle(value: string, start = 28, end = 10) {
  if (value.length <= start + end + 3) return value
  return `${value.slice(0, start)}...${value.slice(-end)}`
}

export function connectionTextValue(connection: Pick<Connection, 'displayName' | 'externalId' | 'integrationName'>) {
  return `${connection.displayName || connection.integrationName} ${connection.externalId}`
}

export function ConnectionSelectValue({
  connection,
}: {
  connection: Pick<Connection, 'displayName' | 'externalId' | 'integrationName'>
}) {
  return (
    <span className="block min-w-0 truncate">
      <span>{connection.displayName || connection.integrationName}</span>
      <span className="text-muted-foreground"> · {shortenMiddle(connection.externalId, 22, 8)}</span>
    </span>
  )
}

export function ConnectionSelectItemLabel({
  connection,
  className,
}: {
  connection: Pick<Connection, 'displayName' | 'externalId' | 'integrationName'>
  className?: string
}) {
  return (
    <span className={cn('block min-w-0 py-0.5', className)}>
      <span className="block min-w-0 truncate font-medium">
        {connection.displayName || connection.integrationName}
      </span>
      <span className="mt-0.5 block min-w-0 break-all font-mono text-xs leading-snug text-muted-foreground">
        {connection.externalId}
      </span>
    </span>
  )
}

export function ConnectionInlineIdentity({
  connection,
  className,
}: {
  connection: Pick<Connection, 'displayName' | 'externalId' | 'integrationName'>
  className?: string
}) {
  return (
    <span className={cn('block min-w-0', className)}>
      <span className="block min-w-0 truncate font-medium">
        {connection.displayName || connection.integrationName}
      </span>
      <span className="mt-0.5 block min-w-0 break-all font-mono text-xs leading-snug text-muted-foreground">
        {connection.externalId}
      </span>
    </span>
  )
}
