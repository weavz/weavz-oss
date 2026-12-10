import { Link } from '@tanstack/react-router'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { ArrowRight } from 'lucide-react'

interface QuotaExceededDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  metric: string
  current: number
  limit: number
  plan: string
}

const PLAN_UPGRADES: Record<string, { next: string; action: string; contactSales?: boolean }> = {
  free: { next: 'Pro', action: 'Upgrade to Pro' },
  pro: { next: 'Team', action: 'Upgrade to Team' },
  team: { next: 'Scale', action: 'Upgrade to Scale' },
  scale: { next: 'Enterprise', action: 'Contact Sales', contactSales: true },
}

export function QuotaExceededDialog({
  open,
  onOpenChange,
  metric,
  current,
  limit,
  plan,
}: QuotaExceededDialogProps) {
  const upgrade = PLAN_UPGRADES[plan] || PLAN_UPGRADES.free

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Limit Reached</DialogTitle>
          <DialogDescription>
            You've reached the {metric} limit on the{' '}
            <span className="font-medium capitalize">{plan}</span> plan ({current}/{limit}).
            {plan === 'enterprise'
              ? 'Contact your account manager to increase limits.'
              : `Upgrade to the ${upgrade.next} plan for higher limits.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Dismiss
          </Button>
          {plan !== 'enterprise' && (
            <Button asChild>
              <Link to="/billing">
                {upgrade.action} <ArrowRight className="size-3 ml-1" />
              </Link>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
