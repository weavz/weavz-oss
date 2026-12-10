import { cn } from '@/lib/utils'

const statusStyles = {
  active: 'bg-success',
  error: 'bg-destructive',
  warning: 'bg-warning',
  inactive: 'bg-muted-foreground/40',
} as const

interface StatusDotProps {
  status: keyof typeof statusStyles
  label?: string
  pulse?: boolean
  className?: string
}

export function StatusDot({ status, label, pulse, className }: StatusDotProps) {
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)}>
      <span className="relative flex size-2">
        {pulse && status === 'active' && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-40" />
        )}
        <span className={cn('relative inline-flex size-2 rounded-full', statusStyles[status])} />
      </span>
      {label && <span className="text-xs font-medium">{label}</span>}
    </span>
  )
}
