import { useCallback, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn, copyToClipboard } from '@/lib/utils'

interface CopyableValueProps {
  value: string
  label?: string
  className?: string
  valueClassName?: string
  mono?: boolean
  wrap?: 'break' | 'truncate'
}

export function CopyableValue({
  value,
  label = 'value',
  className,
  valueClassName,
  mono = true,
  wrap = 'break',
}: CopyableValueProps) {
  const [copied, setCopied] = useState(false)

  const handleCopy = useCallback(async () => {
    const ok = await copyToClipboard(value)
    if (!ok) return
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }, [value])

  return (
    <div className={cn('flex min-w-0 items-start gap-2 rounded-md border bg-muted/20 px-3 py-2', className)}>
      <p
        className={cn(
          'min-w-0 flex-1 text-sm leading-relaxed',
          mono && 'font-mono',
          wrap === 'break' ? 'break-all' : 'truncate',
          valueClassName,
        )}
      >
        {value}
      </p>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-7 shrink-0"
        onClick={handleCopy}
        title={`Copy ${label}`}
        aria-label={`Copy ${label}`}
      >
        {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
      </Button>
    </div>
  )
}
