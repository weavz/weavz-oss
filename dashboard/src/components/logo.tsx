import { cn } from '@/lib/utils'

const sizes = {
  sm: 'size-7',
  md: 'size-9',
  lg: 'size-11',
} as const

const textSizes = {
  sm: 'text-[16px]',
  md: 'text-[20px]',
  lg: 'text-[24px]',
} as const

interface LogoProps {
  size?: keyof typeof sizes
  className?: string
}

export function Logo({ size = 'md', className }: LogoProps) {
  return (
    <img
      src="/weavz-mark.svg"
      alt="Weavz"
      className={cn(sizes[size], className)}
    />
  )
}

export function LogoFull({ size = 'md', className }: LogoProps) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <Logo size={size} />
      <span className={cn(textSizes[size], 'font-semibold tracking-normal text-foreground')}>
        Weavz
      </span>
    </div>
  )
}
