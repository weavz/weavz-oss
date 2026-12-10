import { TimerReset } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export const CODE_MODE_APPROVAL_WAIT_OPTIONS = [0, 15, 30, 60] as const

function waitLabel(seconds: number) {
  return seconds === 0 ? 'Off' : `${seconds}s`
}

export function CodeModeApprovalWaitControl({
  value,
  onChange,
  disabled,
}: {
  value: number | undefined
  onChange: (seconds: number) => void
  disabled?: boolean
}) {
  const selected = CODE_MODE_APPROVAL_WAIT_OPTIONS.includes((value ?? 0) as typeof CODE_MODE_APPROVAL_WAIT_OPTIONS[number])
    ? value ?? 0
    : 0

  return (
    <div className="space-y-2 rounded-md border bg-muted/20 p-3">
      <div className="flex items-start gap-2">
        <TimerReset className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div>
          <p className="text-sm font-medium">Approval continuation wait</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            Keep a continuation request open briefly while a Human Gate is still pending.
          </p>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-1 rounded-md bg-background p-1">
        {CODE_MODE_APPROVAL_WAIT_OPTIONS.map(seconds => (
          <Button
            key={seconds}
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => onChange(seconds)}
            className={cn(
              'h-8 px-2 text-xs',
              selected === seconds && 'bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground',
            )}
          >
            {waitLabel(seconds)}
          </Button>
        ))}
      </div>
    </div>
  )
}
