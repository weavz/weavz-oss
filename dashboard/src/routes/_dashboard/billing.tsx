import { isSelfServePaidPlan as isSelfServePlan, shouldSchedulePlanDowngrade } from '@weavz/core/billing/catalog'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  CreditCard,
  Zap,
  Cable,
  Server,
  FolderKanban,
  Users,
  KeyRound,
  ExternalLink,
  Check,
  ArrowRight,
  Crown,
  Shield,
  Sparkles,
  Clock,
  DollarSign,
  AlertTriangle,
  Lock,
  Minus,
  Plus,
  AlertCircle,
  Info,
  XCircle,
  Database,
  Braces,
  PackagePlus,
  WalletCards,
  CheckCircle2,
  CircleSlash,
  CalendarClock,
  AppWindow,
  TimerReset,
  Gift,
  RefreshCw,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Textarea } from '@/components/ui/textarea'
import { PageHeader } from '@/components/page-header'
import { InfoHint } from '@/components/info-hint'
import {
  api,
  ApiError,
  type BillingPlanResponse,
  type BillingUsageResponse,
  type BillingPlanDetails,
  type ActionAddon,
} from '@/lib/api'
import { toast } from 'sonner'
import { subscription } from '@/lib/auth-client'
import { cn } from '@/lib/utils'
import { readDashboardRouteCache, writeDashboardRouteCache } from '@/lib/dashboard-route-cache'
import { captureBillingIntentFromLocation, consumePendingBillingIntent, type BillingIntent } from '@/lib/auth-redirects'

export const Route = createFileRoute('/_dashboard/billing')({
  component: BillingPage,
})

const BILLING_ROUTE_CACHE_KEY = 'billing:index'

type ActiveAddonSubscription = {
  id: string
  addonId: string
  addonName: string
  category: string
  quantity: number
  price: number
  amount: number
  createdAt: string
  canceledAt: string | null
  periodEnd: string | null
}

function getBillingAuthErrorMessage(err: unknown, fallback: string): string {
  const authError = err as { error?: { message?: string; error?: string; code?: string }; message?: string }
  return authError.error?.message || authError.error?.error || authError.message || fallback
}

interface BillingRouteSnapshot {
  planData: BillingPlanResponse
  usageData: BillingUsageResponse
  plans: BillingPlanDetails[]
  addons: ActionAddon[]
  sandboxAddons: ActionAddon[]
  storageAddons: ActionAddon[]
  kvAddons: ActionAddon[]
  activeAddons: ActiveAddonSubscription[]
  suspendedData: {
    total: number
    workspaces: number
    connections: number
    mcpServers: number
  } | null
}

function readInitialBillingIntent(): BillingIntent | null {
  const captured = captureBillingIntentFromLocation()
  return consumePendingBillingIntent() ?? captured
}

// ── Usage Metric Config ─────────────────────────────────────────────

interface MetricConfig {
  label: string
  icon: LucideIcon
  getValue: (data: BillingUsageResponse) => number
  getLimit: (data: BillingUsageResponse) => number | null
  type: 'usage' | 'resource'
  unit?: string
  hint: string
}

const METRICS: MetricConfig[] = [
  {
    label: 'Action Executions',
    icon: Zap,
    getValue: (d) => d.usage.actionExecutions,
    getLimit: (d) => d.limits.actions,
    type: 'usage',
    hint: 'Actions and triggers share prepaid monthly capacity. Add action packs or upgrade before reaching the cap.',
  },
  {
    label: 'Connections',
    icon: Cable,
    getValue: (d) => d.resources.connections,
    getLimit: (d) => d.limits.connections,
    type: 'resource',
    hint: 'Connected accounts are unlimited on every plan. Account permissions and connection scope still apply.',
  },
  {
    label: 'MCP Workspaces',
    icon: FolderKanban,
    getValue: (d) => d.resources.workspaces,
    getLimit: (d) => d.limits.workspaces,
    type: 'resource',
    hint: 'Workspaces are unlimited on every plan. Monthly action capacity and other included resources still apply.',
  },
  {
    label: 'Members',
    icon: Users,
    getValue: (d) => d.resources.members,
    getLimit: (d) => d.limits.members,
    type: 'resource',
    hint: 'Project members count toward the included plan amount. Upgrade when you need more seats.',
  },
  {
    label: 'End Users',
    icon: Users,
    getValue: (d) => d.resources.endUsers,
    getLimit: (d) => d.limits.endUsers,
    type: 'resource',
    hint: 'End users represent people in your product who can own connections or use hosted connect flows.',
  },
  {
    label: 'API Keys',
    icon: KeyRound,
    getValue: (d) => d.resources.apiKeys,
    getLimit: (d) => d.limits.apiKeys,
    type: 'resource',
    hint: 'API keys are hard-capped on finite plans because they control customer-facing API access.',
  },
  {
    label: 'OAuth Apps',
    icon: AppWindow,
    getValue: (d) => d.resources.customOAuthApps,
    getLimit: (d) => d.limits.customOAuthApps,
    type: 'resource',
    hint: 'Tenant-owned OAuth apps are available on Team and above for branded consent screens, custom scopes, and provider quota isolation.',
  },
  {
    label: 'Sandbox Time',
    icon: Clock,
    getValue: (d) => Math.round(d.usage.sandboxSeconds / 60),
    getLimit: (d) => d.limits.sandboxTotalSeconds === null ? null : Math.round(d.limits.sandboxTotalSeconds / 60),
    type: 'usage',
    unit: 'min',
    hint: 'Monthly time spent running code-mode sandbox sessions. Sandbox limits are hard caps on finite plans.',
  },
  {
    label: 'Storage',
    icon: Database,
    getValue: (d) => d.resources.storageBytes ?? 0,
    getLimit: (d) => d.limits.storageBytes,
    type: 'resource' as const,
    unit: 'bytes',
    hint: 'Files stored through Weavz storage actions across all workspace, end-user, and external scopes.',
  },
  {
    label: 'KV Entries',
    icon: Braces,
    getValue: (d) => d.resources.kvEntries ?? 0,
    getLimit: (d) => d.limits.kvEntries,
    type: 'resource' as const,
    hint: 'Key-value entries stored through Weavz KV actions across scoped persistence contexts.',
  },
]

type LimitValue = number | null

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

function isUnlimitedLimit(value: LimitValue): boolean {
  return value === null || value === Infinity || value >= 999_999_999
}

function formatLimit(value: LimitValue, unit?: string): string {
  if (isUnlimitedLimit(value)) return 'Unlimited'
  const finiteValue = value as number
  if (unit === 'bytes') return formatBytes(finiteValue)
  if (unit === 'seconds') return `${finiteValue}s`
  if (unit === 'minutes') return finiteValue >= 60 ? `${Math.round(finiteValue / 60)} hr` : `${finiteValue} min`
  if (unit === 'days') return finiteValue >= 365 ? '1 year' : `${finiteValue} days`
  if (unit === 'perMinute') return `${finiteValue.toLocaleString()}/min`
  if (unit === 'perDay') return `${finiteValue.toLocaleString()}/day`
  if (unit) return `${finiteValue.toLocaleString()} ${unit}`
  return finiteValue.toLocaleString()
}

function formatValue(value: number, unit?: string): string {
  if (unit === 'bytes') return formatBytes(value)
  return value.toLocaleString()
}

// ── Capacity helpers ─────────────────────────────────────────────────

interface CapacityGapItem {
  label: string
  included: number
  additional: number
}

function buildCapacityGapItems(
  overages: BillingUsageResponse['overages'],
  limits: BillingUsageResponse['limits'],
): CapacityGapItem[] {
  const items: CapacityGapItem[] = []

  if (overages.connections > 0) {
    items.push({
      label: 'Connections',
      included: limits.connections ?? 0,
      additional: overages.connections,
    })
  }
  if (overages.mcpServers > 0) {
    items.push({
      label: 'MCP Servers',
      included: limits.mcpServers ?? 0,
      additional: overages.mcpServers,
    })
  }
  if (overages.workspaces > 0) {
    items.push({
      label: 'MCP Workspaces',
      included: limits.workspaces ?? 0,
      additional: overages.workspaces,
    })
  }
  if (overages.members > 0) {
    items.push({
      label: 'Members',
      included: limits.members ?? 0,
      additional: overages.members,
    })
  }

  return items
}

// ── Addon Components ────────────────────────────────────────────

const PLAN_DISPLAY: Record<string, string> = {
  free: 'Free',
  pro: 'Pro',
  team: 'Team',
  scale: 'Scale',
  enterprise: 'Enterprise',
}

const PLAN_ORDER: Record<string, number> = {
  free: 0,
  pro: 1,
  team: 2,
  scale: 3,
  enterprise: 4,
}

const ADDON_CATEGORY_STYLES: Record<string, {
  icon: LucideIcon
  kicker: string
  accent: string
  iconBox: string
  chip: string
}> = {
  'Action Packs': {
    icon: Zap,
    kicker: 'Execution capacity',
    accent: 'bg-primary',
    iconBox: 'bg-primary/10 text-primary ring-primary/20',
    chip: 'border-primary/20 bg-primary/5 text-primary',
  },
  'Sandbox Packs': {
    icon: TimerReset,
    kicker: 'Code-mode runtime',
    accent: 'bg-amber-500',
    iconBox: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 ring-amber-500/20',
    chip: 'border-amber-500/20 bg-amber-500/5 text-amber-700 dark:text-amber-300',
  },
  'Storage Packs': {
    icon: Database,
    kicker: 'File persistence',
    accent: 'bg-emerald-500',
    iconBox: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 ring-emerald-500/20',
    chip: 'border-emerald-500/20 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300',
  },
  'KV Store Packs': {
    icon: Braces,
    kicker: 'State persistence',
    accent: 'bg-cyan-500',
    iconBox: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 ring-cyan-500/20',
    chip: 'border-cyan-500/20 bg-cyan-500/5 text-cyan-700 dark:text-cyan-300',
  },
}

function getAddonStyle(title: string) {
  return ADDON_CATEGORY_STYLES[title] ?? ADDON_CATEGORY_STYLES['Action Packs']
}

function getPlanDisplayName(plan: string): string {
  return PLAN_DISPLAY[plan] ?? plan
}

function formatAddonAmount(addon: ActionAddon): string {
  if (addon.unit === 'storage_bytes') return formatBytes(addon.amount)
  if (addon.unit === 'sandbox_hours') return `${Math.round(addon.amount / 3600)} hr`
  return addon.amount.toLocaleString()
}

function formatAddonUnit(addon: ActionAddon): string {
  if (addon.unit === 'storage_bytes') return 'storage'
  if (addon.unit === 'sandbox_hours') return 'sandbox time'
  if (addon.unit === 'kv_entries') return 'KV entries'
  return addon.unit
}

interface AddonSectionProps {
  title: string
  addons: ActionAddon[]
  currentPlan: string
  billingEnabled: boolean
  subscriptionCanceling: boolean
  purchasingAddon: string | null
  getQuantity: (id: string) => number
  setQuantity: (id: string, qty: number) => void
  onPurchase: (id: string) => void
  onUpgrade: (plan: string) => void
}

function AddonSection({
  title,
  addons,
  currentPlan,
  billingEnabled,
  subscriptionCanceling,
  purchasingAddon,
  getQuantity,
  setQuantity,
  onPurchase,
  onUpgrade,
}: AddonSectionProps) {
  if (addons.length === 0) return null
  const style = getAddonStyle(title)
  const CategoryIcon = style.icon

  return (
    <section className="overflow-hidden rounded-lg border bg-card">
      <div className="flex flex-col gap-3 border-b bg-muted/25 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className={cn('flex size-9 items-center justify-center rounded-lg ring-1', style.iconBox)}>
            <CategoryIcon className="size-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold tracking-tight">{title}</h3>
              <Badge variant="outline" className={cn('h-5 rounded-md px-1.5 text-[10px] font-medium', style.chip)}>
                {addons.length} options
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{style.kicker}</p>
          </div>
        </div>
        <p className="text-xs text-muted-foreground sm:text-right">
          Packs stack immediately and renew monthly.
        </p>
      </div>

      <div className="divide-y">
        {addons.map((addon) => {
          const requiredPlan = addon.requiredPlan ?? addon.minPlan ?? 'pro'
          const requiredPlanLabel = getPlanDisplayName(requiredPlan)
          const meetsPlan = PLAN_ORDER[currentPlan] >= PLAN_ORDER[requiredPlan]
          const isAvailable = addon.available ?? meetsPlan
          const qty = getQuantity(addon.id)
          const totalCost = addon.price * qty
          const isHighSpend = qty >= 5 || totalCost >= 500
          const canPurchase = isAvailable && currentPlan !== 'free' && currentPlan !== 'enterprise' && billingEnabled && !subscriptionCanceling
          const canUpgradeFromFree = currentPlan === 'free' && billingEnabled && !subscriptionCanceling
          const canContactSales = currentPlan === 'enterprise'
          const addonAmount = formatAddonAmount(addon)
          const addonUnit = formatAddonUnit(addon)

          if (!isAvailable) {
            return (
              <div
                key={addon.id}
                className="relative grid gap-4 bg-muted/15 px-4 py-4 opacity-70 transition-colors hover:bg-muted/25 md:grid-cols-[minmax(0,1fr)_240px]"
              >
                <div className={cn('absolute left-0 top-0 h-full w-1 opacity-40', style.accent)} />
                <div className="flex min-w-0 gap-3 pl-1">
                  <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-dashed bg-background text-muted-foreground">
                    <Lock className="size-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-muted-foreground">{addon.name}</span>
                      <Badge variant="outline" className="h-5 rounded-md px-1.5 text-[10px]">
                        Requires {requiredPlanLabel}
                      </Badge>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <span className="rounded-md border bg-background px-2 py-1 text-xs tabular-nums text-muted-foreground">
                        <span className="font-semibold text-foreground">{addonAmount}</span> {addonUnit}
                      </span>
                      <span className="rounded-md border bg-background px-2 py-1 text-xs tabular-nums text-muted-foreground">
                        ${addon.price}/mo
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center md:justify-end">
                  {billingEnabled && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 w-full cursor-pointer whitespace-nowrap text-xs md:w-auto"
                      aria-label={`Upgrade to ${requiredPlanLabel} to add ${addon.name}`}
                      onClick={() => onUpgrade(requiredPlan)}
                    >
                      Upgrade to {requiredPlanLabel} <ArrowRight className="ml-1.5 size-3" />
                    </Button>
                  )}
                </div>
              </div>
            )
          }

          return (
            <div
              key={addon.id}
              className={cn(
                'group relative grid gap-4 px-4 py-4 transition-colors duration-200 hover:bg-muted/20 md:grid-cols-[minmax(0,1fr)_260px]',
                qty > 1 && 'bg-primary/[0.025]',
              )}
            >
              <div className={cn('absolute left-0 top-0 h-full w-1', style.accent)} />
              <div className="min-w-0 pl-1">
                <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold tracking-tight">{addon.name}</span>
                      <Badge variant="outline" className={cn('h-5 rounded-md px-1.5 text-[10px] font-medium', style.chip)}>
                        {requiredPlanLabel}+
                      </Badge>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{addon.description}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <div className="rounded-lg border bg-background px-3 py-2">
                      <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Capacity</p>
                      <p className="mt-0.5 text-sm font-semibold tabular-nums">
                        {addonAmount} <span className="font-normal text-muted-foreground">{addonUnit}</span>
                      </p>
                    </div>
                    <div className="rounded-lg border bg-background px-3 py-2">
                      <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Renewal</p>
                      <p className="mt-0.5 text-sm font-semibold tabular-nums">
                        ${addon.price}<span className="font-normal text-muted-foreground">/mo</span>
                      </p>
                    </div>
                  </div>
                </div>

                {isHighSpend && (
                  <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                    <span className="text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                      {totalCost >= 500 ? (
                        <>
                          Consider upgrading your plan for better value at this volume.{' '}
                          <a href="https://weavz.io/contact" target="_blank" rel="noopener noreferrer" className="font-medium underline hover:text-amber-800 dark:hover:text-amber-200">
                            Contact sales
                          </a>
                        </>
                      ) : (
                        <>
                          Large quantity. A higher tier may be more cost-effective.{' '}
                          <a href="https://weavz.io/contact" target="_blank" rel="noopener noreferrer" className="font-medium underline hover:text-amber-800 dark:hover:text-amber-200">
                            Contact sales
                          </a>{' '}for volume pricing.
                        </>
                      )}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex flex-col justify-between gap-3 rounded-lg border bg-background/80 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Quantity</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">1-10 packs</p>
                  </div>
                  <div className="flex items-center rounded-lg border bg-muted/30 p-0.5">
                    <button
                      type="button"
                      aria-label={`Decrease ${addon.name} quantity`}
                      className="flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                      disabled={qty <= 1}
                      onClick={() => setQuantity(addon.id, qty - 1)}
                    >
                      <Minus className="size-3.5" />
                    </button>
                    <span className="w-9 text-center text-sm font-semibold tabular-nums">{qty}</span>
                    <button
                      type="button"
                      aria-label={`Increase ${addon.name} quantity`}
                      className="flex size-8 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                      disabled={qty >= 10}
                      onClick={() => setQuantity(addon.id, qty + 1)}
                    >
                      <Plus className="size-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-end justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Monthly total</p>
                    <p className="mt-0.5 text-lg font-bold tabular-nums tracking-tight">
                      ${totalCost.toLocaleString()}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    className="h-9 min-w-28 cursor-pointer whitespace-nowrap"
                    variant={qty > 1 ? 'default' : 'outline'}
                    disabled={purchasingAddon === addon.id || (!canPurchase && !canUpgradeFromFree && !canContactSales)}
                    onClick={() => {
                      if (canUpgradeFromFree) {
                        onUpgrade(requiredPlan)
                        return
                      }
                      if (canContactSales) {
                        window.open('https://weavz.io/contact', '_blank', 'noopener,noreferrer')
                        return
                      }
                      onPurchase(addon.id)
                    }}
                  >
                    {purchasingAddon === addon.id ? (
                      'Processing...'
                    ) : currentPlan === 'free' ? (
                      <>
                        <Lock className="mr-1.5 size-3" /> Upgrade to {requiredPlanLabel}
                      </>
                    ) : currentPlan === 'enterprise' ? (
                      <>
                        <Crown className="mr-1.5 size-3" /> Contact sales
                      </>
                    ) : !billingEnabled ? (
                      <>
                        <CircleSlash className="mr-1.5 size-3" /> Billing disabled
                      </>
                    ) : subscriptionCanceling ? (
                      <>
                        <Clock className="mr-1.5 size-3" /> Reactivate first
                      </>
                    ) : (
                      <>
                        <Sparkles className="mr-1.5 size-3" />
                        Add
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

// ── Main Component ──────────────────────────────────────────────────

function BillingPage() {
  const cachedSnapshot = useRef(readDashboardRouteCache<BillingRouteSnapshot>(BILLING_ROUTE_CACHE_KEY)).current
  const initialBillingIntent = useRef(readInitialBillingIntent()).current
  const [planData, setPlanData] = useState<BillingPlanResponse | null>(() => cachedSnapshot?.planData ?? null)
  const [usageData, setUsageData] = useState<BillingUsageResponse | null>(() => cachedSnapshot?.usageData ?? null)
  const [plans, setPlans] = useState<BillingPlanDetails[]>(() => cachedSnapshot?.plans ?? [])
  const [addons, setAddons] = useState<ActionAddon[]>(() => cachedSnapshot?.addons ?? [])
  const [sandboxAddons, setSandboxAddons] = useState<ActionAddon[]>(() => cachedSnapshot?.sandboxAddons ?? [])
  const [storageAddons, setStorageAddons] = useState<ActionAddon[]>(() => cachedSnapshot?.storageAddons ?? [])
  const [kvAddons, setKvAddons] = useState<ActionAddon[]>(() => cachedSnapshot?.kvAddons ?? [])
  const [loading, setLoading] = useState(() => !cachedSnapshot)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [upgrading, setUpgrading] = useState(false)
  const [purchasingAddon, setPurchasingAddon] = useState<string | null>(null)
  const [addonQuantities, setAddonQuantities] = useState<Record<string, number>>({})
  const [isAnnual, setIsAnnual] = useState(() => initialBillingIntent?.interval ? initialBillingIntent.interval === 'annual' : true)
  const [billingIntent, setBillingIntent] = useState<BillingIntent | null>(() => initialBillingIntent)
  const [voucherCode, setVoucherCode] = useState(() => initialBillingIntent?.voucher ?? '')
  const [voucherError, setVoucherError] = useState<string | null>(null)
  const [voucherSuccess, setVoucherSuccess] = useState<string | null>(null)
  const [redeemingVoucher, setRedeemingVoucher] = useState(false)
  const [startingTrial, setStartingTrial] = useState(false)
  const handledCheckoutIntentRef = useRef(false)

  // Add-on budget state
  const [spendCapEnabled, setSpendCapEnabled] = useState(() => cachedSnapshot?.usageData.spendCapCents != null)
  const [spendCapDollars, setSpendCapDollars] = useState(() =>
    cachedSnapshot?.usageData.spendCapCents != null ? String(cachedSnapshot.usageData.spendCapCents / 100) : '',
  )
  const [savingSpendCap, setSavingSpendCap] = useState(false)

  // Cancellation state
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [canceling, setCanceling] = useState(false)
  const [reactivating, setReactivating] = useState(false)

  // Active addons state
  const [activeAddons, setActiveAddons] = useState<ActiveAddonSubscription[]>(() => cachedSnapshot?.activeAddons ?? [])
  const [cancelingAddon, setCancelingAddon] = useState<string | null>(null)
  const [reactivatingAddon, setReactivatingAddon] = useState<string | null>(null)

  // Suspended resources state
  const [suspendedData, setSuspendedData] = useState<BillingRouteSnapshot['suspendedData']>(() => cachedSnapshot?.suspendedData ?? null)

  const loadData = () => {
    if (!readDashboardRouteCache<BillingRouteSnapshot>(BILLING_ROUTE_CACHE_KEY)) {
      setLoading(true)
    }
    setLoadError(null)
    Promise.all([
      api.billing.plan(),
      api.billing.usage(),
      api.billing.plans(),
      api.billing.addons(),
      api.billing.activeAddons(),
    ])
      .then(async ([plan, usage, planList, addonList, activeAddonsList]) => {
        let nextSuspendedData: BillingRouteSnapshot['suspendedData'] = null
        if (plan.plan === 'free') {
          try {
            nextSuspendedData = await api.billing.suspendedResources()
          } catch (err) {
            console.error('Failed to fetch suspended resources:', err)
          }
        }

        const snapshot: BillingRouteSnapshot = {
          planData: plan,
          usageData: usage,
          plans: planList.plans,
          addons: addonList.addons,
          sandboxAddons: addonList.sandboxAddons ?? [],
          storageAddons: addonList.storageAddons ?? [],
          kvAddons: addonList.kvAddons ?? [],
          activeAddons: activeAddonsList.addons ?? [],
          suspendedData: nextSuspendedData,
        }
        writeDashboardRouteCache(BILLING_ROUTE_CACHE_KEY, snapshot)
        setPlanData(snapshot.planData)
        setUsageData(snapshot.usageData)
        setPlans(snapshot.plans)
        setAddons(snapshot.addons)
        setSandboxAddons(snapshot.sandboxAddons)
        setStorageAddons(snapshot.storageAddons)
        setKvAddons(snapshot.kvAddons)
        setActiveAddons(snapshot.activeAddons)
        setSuspendedData(snapshot.suspendedData)

        if (usage.spendCapCents !== null && usage.spendCapCents !== undefined) {
          setSpendCapEnabled(true)
          setSpendCapDollars(String(usage.spendCapCents / 100))
        } else {
          setSpendCapEnabled(false)
          setSpendCapDollars('')
        }
      })
      .catch((err) => {
        console.error(err)
        setLoadError(err?.message || 'Failed to load billing data')
      })
      .finally(() => setLoading(false))
  }

  useEffect(() => { loadData() }, [])

  useEffect(() => {
    if (!billingIntent || loading) return
    window.setTimeout(() => {
      document.getElementById('plan-selection')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 100)
  }, [billingIntent, loading])

  const getQuantity = (addonId: string) => addonQuantities[addonId] ?? 1
  const setQuantity = (addonId: string, qty: number) =>
    setAddonQuantities((prev) => ({ ...prev, [addonId]: Math.max(1, Math.min(10, qty)) }))

  const handlePurchaseAddon = async (addonId: string) => {
    if (currentPlan === 'enterprise') {
      toast.error('Enterprise customers must contact sales to purchase add-ons.')
      return
    }
    const qty = getQuantity(addonId)
    setPurchasingAddon(addonId)
    try {
      const result = await api.billing.purchaseAddon(addonId, qty)
      if (result.warning) toast.warning(result.warning)
      toast.success(result.message)
      setAddonQuantities((prev) => ({ ...prev, [addonId]: 1 }))
      loadData()
    } catch (err: any) {
      const msg = err?.message || 'Failed to purchase add-on'
      toast.error(msg)
      console.error('Addon purchase failed:', err)
    } finally {
      setPurchasingAddon(null)
    }
  }

  const handleStartTrial = async (planName: string, options?: { clearIntent?: boolean }) => {
    if (!isSelfServePlan(planName)) {
      toast.error('Choose Pro or Team for a trial. Talk to our team about higher-volume plans.')
      return
    }
    setStartingTrial(true)
    try {
      const result = await api.billing.startTrial(planName)
      toast.success(result.message)
      if (options?.clearIntent) setBillingIntent(null)
      loadData()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TRIAL_REQUIRES_NEW_SIGNUP') {
        toast.error('Trials are for new account setup. Continue to checkout to use this plan.')
        setBillingIntent(prev => prev?.plan === planName ? { ...prev, trial: false } : prev)
      } else if (err instanceof ApiError && err.code === 'USER_TRIAL_ALREADY_USED') {
        toast.error('This account has already used a plan trial.')
        setBillingIntent(prev => prev?.plan === planName ? { ...prev, trial: false } : prev)
      } else if (err instanceof ApiError && err.code === 'TRIAL_ALREADY_USED') {
        toast.error('This project has already used its plan trial.')
        setBillingIntent(prev => prev?.plan === planName ? { ...prev, trial: false } : prev)
      } else {
        toast.error(err instanceof Error ? err.message : 'Could not start trial')
      }
      console.error('Trial start failed:', err)
    } finally {
      setStartingTrial(false)
    }
  }

  const handleManageBilling = async () => {
    const returnUrl = `${window.location.origin}/billing`
    try {
      // Use BetterAuth's billing portal
      await subscription.billingPortal({
        customerType: 'organization',
        referenceId: planData?.orgId,
        returnUrl,
        disableRedirect: true,
        fetchOptions: {
          throw: true,
          onSuccess: (ctx) => { if (ctx.data?.url) window.location.href = ctx.data.url },
        },
      })
    } catch (err) {
      toast.error(getBillingAuthErrorMessage(err, 'Failed to open billing portal'))
      console.error('Billing portal failed:', err)
    }
  }

  const handleUpgrade = async (planName: string) => {
    if (!isSelfServePlan(planName)) {
      toast.info('Talk to our team about higher-volume plans. Existing subscriptions keep their current terms.')
      setBillingIntent(null)
      return
    }
    const selected = plans.find(plan => plan.name === planName)
    if (selected?.checkout && !selected.checkout[isAnnual ? 'annual' : 'monthly']) {
      toast.error('This billing option is unavailable. Choose another interval or contact our team.')
      return
    }
    const returnUrl = `${window.location.origin}/billing`
    setUpgrading(true)
    try {
      await subscription.upgrade({
        plan: planName,
        annual: isAnnual,
        scheduleAtPeriodEnd: shouldSchedulePlanDowngrade(planData?.subscription?.plan, planName),
        subscriptionId: planData?.subscription?.stripeSubscriptionId ?? undefined,
        customerType: 'organization',
        referenceId: planData?.orgId,
        successUrl: returnUrl,
        cancelUrl: returnUrl,
        returnUrl,
        disableRedirect: true,
        fetchOptions: {
          throw: true,
          onSuccess: (ctx) => { if (ctx.data?.url) window.location.href = ctx.data.url },
        },
      })
    } catch (err) {
      toast.error(getBillingAuthErrorMessage(err, `Failed to upgrade to ${planName}`))
      console.error('Upgrade failed:', err)
    } finally {
      setUpgrading(false)
    }
  }

  useEffect(() => {
    if (!billingIntent?.checkout || billingIntent.trial || loading || !planData || handledCheckoutIntentRef.current) return
    // Existing subscriptions/access require an explicit button action. A stale
    // link must never silently schedule or apply a plan change.
    if (planData.subscription || planData.hasBillingHistory || planData.plan !== 'free' || !isSelfServePlan(billingIntent.plan)) return
    handledCheckoutIntentRef.current = true
    void handleUpgrade(billingIntent.plan)
  }, [billingIntent, loading, planData])

  const handleRedeemVoucher = async (event?: FormEvent) => {
    event?.preventDefault()
    const trimmed = voucherCode.trim()
    if (!trimmed) {
      setVoucherError('Enter an access code.')
      return
    }
    setRedeemingVoucher(true)
    setVoucherError(null)
    setVoucherSuccess(null)
    try {
      const result = await api.billing.redeemVoucher(trimmed)
      setVoucherCode('')
      setBillingIntent(null)
      setVoucherSuccess(result.message)
      toast.success(result.message)
      loadData()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not apply access code.'
      setVoucherError(message)
      toast.error(message)
    } finally {
      setRedeemingVoucher(false)
    }
  }

  const handleSaveSpendCap = async () => {
    setSavingSpendCap(true)
    try {
      const maxCents = spendCapEnabled ? Math.round(parseFloat(spendCapDollars || '0') * 100) : null
      const result = await api.billing.setSpendCap(maxCents)
      if (usageData) {
        const nextUsageData = { ...usageData, spendCapCents: result.spendCapCents }
        setUsageData(nextUsageData)
        const cached = readDashboardRouteCache<BillingRouteSnapshot>(BILLING_ROUTE_CACHE_KEY)
        if (cached) {
          writeDashboardRouteCache(BILLING_ROUTE_CACHE_KEY, { ...cached, usageData: nextUsageData })
        }
      }
      if (result.spendCapCents !== null && result.spendCapCents !== undefined) {
        setSpendCapEnabled(true)
        setSpendCapDollars(String(result.spendCapCents / 100))
      } else {
        setSpendCapEnabled(false)
        setSpendCapDollars('')
      }
      toast.success(spendCapEnabled ? 'Add-on budget updated' : 'Add-on budget removed')
    } catch (err) {
      toast.error('Failed to update add-on budget')
      console.error('Add-on budget update failed:', err)
    } finally {
      setSavingSpendCap(false)
    }
  }

  const handleCancelSubscription = async () => {
    setCanceling(true)
    try {
      await api.billing.cancelSubscription({
        reason: cancelReason || undefined,
      })
      toast.success('Subscription will cancel at period end')
      setCancelDialogOpen(false)
      setCancelReason('')
      loadData() // refresh plan data
    } catch (err: any) {
      toast.error(err?.message || 'Failed to cancel subscription')
      console.error('Cancellation failed:', err)
    } finally {
      setCanceling(false)
    }
  }

  const handleReactivateSubscription = async () => {
    setReactivating(true)
    try {
      await api.billing.reactivateSubscription()
      toast.success('Subscription reactivated')
      loadData() // refresh plan data
    } catch (err: any) {
      toast.error(err?.message || 'Failed to reactivate subscription')
      console.error('Reactivation failed:', err)
    } finally {
      setReactivating(false)
    }
  }

  const handleCancelAddon = async (addonSubscriptionId: string, addonName: string) => {
    setCancelingAddon(addonSubscriptionId)
    try {
      await api.billing.cancelAddon(addonSubscriptionId)
      toast.success(`${addonName} will stop renewing. Quota remains active until period end.`)
      loadData() // refresh active addons
    } catch (err: any) {
      toast.error(err?.message || 'Failed to cancel add-on')
      console.error('Addon cancellation failed:', err)
    } finally {
      setCancelingAddon(null)
    }
  }

  const handleReactivateAddon = async (addonSubscriptionId: string, addonName: string) => {
    setReactivatingAddon(addonSubscriptionId)
    try {
      await api.billing.reactivateAddon(addonSubscriptionId)
      toast.success(`${addonName} reactivated. Will continue renewing monthly.`)
      loadData() // refresh active addons
    } catch (err: any) {
      toast.error(err?.message || 'Failed to reactivate add-on')
      console.error('Addon reactivation failed:', err)
    } finally {
      setReactivatingAddon(null)
    }
  }

  const currentPlan = planData?.plan || 'free'
  const currentPlanDetails = plans.find((plan) => plan.name === currentPlan)
  const intendedPlanDetails = billingIntent && isSelfServePlan(billingIntent.plan) ? plans.find((plan) => plan.name === billingIntent.plan) : null
  const billingModeLabel = planData?.billingEnabled ? 'Hosted billing' : 'Self-hosted / billing disabled'
  const actionLimit = usageData?.limits.actions ?? null
  const actionPercentage = usageData && typeof actionLimit === 'number' && !isUnlimitedLimit(actionLimit) && actionLimit > 0
    ? Math.min(100, (usageData.usage.actionExecutions / actionLimit) * 100)
    : 0
  const periodEnd = planData?.subscription?.periodEnd
    ? new Date(planData.subscription.periodEnd)
    : null
  const trialEnd = planData?.trial?.expiresAt
    ? new Date(planData.trial.expiresAt)
    : null
  const billingInterval = planData?.subscription?.billingInterval === 'year'
    ? 'Annual'
    : planData?.subscription
      ? 'Monthly'
      : planData?.trial
        ? 'Trial'
        : 'None'

  const capacityGapItems = usageData
    ? buildCapacityGapItems(usageData.overages, usageData.limits)
    : []
  const capacityGapCount = capacityGapItems.reduce((sum, item) => sum + item.additional, 0)

  return (
    <div className="space-y-8">
      <PageHeader
        icon={CreditCard}
        title="Billing"
        description="Plan, usage, add-ons, capacity, and billing controls"
      />

      {loadError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Billing data unavailable</AlertTitle>
          <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span>{loadError}</span>
            <Button size="sm" variant="outline" onClick={loadData}>
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {!loading && planData && !planData.billingEnabled && (
        <Alert className="border-info/30 bg-info/5">
          <Info className="h-4 w-4 text-info" />
          <AlertTitle>Billing enforcement is disabled</AlertTitle>
          <AlertDescription>
            This environment reports hosted plan limits, but quota enforcement, Stripe billing, plan upgrades, and add-on purchases are disabled.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Card className="overflow-hidden">
          <CardContent className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <WalletCards className="size-4" />
                Plan
              </div>
              {!loading && (
                <Badge variant={currentPlan === 'free' ? 'secondary' : 'default'} className="capitalize">
                  {currentPlan === 'enterprise' && <Crown className="mr-1 size-3" />}
                  {currentPlan}
                </Badge>
              )}
            </div>
            {loading ? (
              <Skeleton className="h-8 w-28" />
            ) : (
              <>
                <div className="text-2xl font-bold tracking-tight">
                  {currentPlanDetails?.displayName ?? PLAN_DISPLAY[currentPlan] ?? currentPlan}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{billingModeLabel}</p>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="overflow-hidden">
          <CardContent className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <Zap className="size-4" />
                Action usage
              </div>
              <InfoHint label="Actions and triggers share prepaid monthly capacity. Add action packs or upgrade before reaching the cap." />
            </div>
            {loading ? (
              <Skeleton className="h-8 w-32" />
            ) : (
              <>
                <div className="text-2xl font-bold tabular-nums tracking-tight">
                  {(usageData?.usage.actionExecutions ?? 0).toLocaleString()}
                  <span className="ml-1 text-sm font-normal text-muted-foreground">
                    / {formatLimit(actionLimit)}
                  </span>
                </div>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      'h-full rounded-full transition-all duration-300',
                      actionPercentage > 95 ? 'bg-destructive' : actionPercentage > 80 ? 'bg-warning' : 'bg-primary',
                    )}
                    style={{ width: `${isUnlimitedLimit(actionLimit) ? 100 : actionPercentage}%` }}
                  />
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="overflow-hidden">
          <CardContent className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <AlertTriangle className="size-4" />
                Capacity gaps
              </div>
              <InfoHint label="Weavz does not add surprise resource overage charges. Finite plan limits are capacity caps; upgrade or reduce usage when resources exceed the included amount." />
            </div>
            {loading ? (
              <Skeleton className="h-8 w-24" />
            ) : (
              <>
                <div className={cn(
                  'text-2xl font-bold tabular-nums tracking-tight',
                  capacityGapCount > 0 && 'text-warning',
                )}>
                  {capacityGapCount.toLocaleString()}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {capacityGapCount > 0 ? 'Resources over included capacity' : 'No capacity gaps'}
                </p>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="overflow-hidden">
          <CardContent className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <CalendarClock className="size-4" />
                Billing period
              </div>
              <InfoHint label="Add-ons renew monthly. Canceled add-ons keep quota through the current billing period." />
            </div>
            {loading ? (
              <Skeleton className="h-8 w-28" />
            ) : (
              <>
                <div className="text-2xl font-bold tracking-tight">{billingInterval}</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {periodEnd
                    ? `Renews ${periodEnd.toLocaleDateString()}`
                    : trialEnd
                      ? `Trial ends ${trialEnd.toLocaleDateString()}`
                      : 'No active subscription'}
                </p>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Suspended Resources Alert ────────────────────────────── */}
      {suspendedData && suspendedData.total > 0 && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Resources Suspended</AlertTitle>
          <AlertDescription>
            <p className="mb-2">
              You have <strong>{suspendedData.total} resources</strong> suspended due to free plan limits:
            </p>
            <ul className="text-sm list-disc list-inside space-y-1 mb-3">
              {suspendedData.workspaces > 0 && <li>{suspendedData.workspaces} workspaces</li>}
              {suspendedData.connections > 0 && <li>{suspendedData.connections} connections</li>}
              {suspendedData.mcpServers > 0 && <li>{suspendedData.mcpServers} legacy MCP endpoints</li>}
            </ul>
            <Button
              variant="default"
              size="sm"
              onClick={() => {
                // Scroll to plan selection
                document.getElementById('plan-selection')?.scrollIntoView({ behavior: 'smooth' })
              }}
            >
              Upgrade to Restore Access
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* ── Current Plan ─────────────────────────────────────────── */}
      <Card className={cn(
        'overflow-hidden',
        currentPlan !== 'free' && 'border-primary/25',
      )}>
        {currentPlan !== 'free' && (
          <div className="h-0.5 bg-gradient-to-r from-primary/80 via-primary/40 to-transparent" />
        )}
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2.5">
                Subscription Controls
                <InfoHint label="Plan changes and billing portal actions use the active dashboard project, not a user-level subscription." />
                {loading ? (
                  <Skeleton className="h-5 w-16" />
                ) : (
                  <Badge
                    variant={currentPlan === 'free' ? 'secondary' : 'default'}
                    className="capitalize"
                  >
                    {currentPlan === 'enterprise' && <Crown className="size-3 mr-1" />}
                    {currentPlan !== 'free' && currentPlan !== 'enterprise' && <CheckCircle2 className="size-3 mr-1" />}
                    {currentPlan}
                  </Badge>
                )}
              </CardTitle>
              <CardDescription className="mt-1.5">
                {loading ? (
                  <Skeleton className="h-4 w-48" />
                ) : planData?.trial ? (
                  <>
                    Trial ends {new Date(planData.trial.expiresAt).toLocaleDateString()}
                    <span className="ml-2 text-xs text-muted-foreground">
                      No credit card needed
                    </span>
                  </>
                ) : planData?.subscription ? (
                  <>
                    {planData.subscription.status === 'active' && 'Your subscription is active'}
                    {planData.subscription.status === 'trialing' && (
                      <>
                        Trial ends{' '}
                        {planData.subscription.trialEnd
                          ? new Date(planData.subscription.trialEnd).toLocaleDateString()
                          : 'soon'}
                      </>
                    )}
                    {planData.subscription.status === 'past_due' && (
                      <span className="text-destructive font-medium">Payment past due</span>
                    )}
                    {planData.subscription.cancelAtPeriodEnd && (
                      <span className="text-warning"> (cancels at period end)</span>
                    )}
                  </>
                ) : (
                  planData?.billingEnabled ? 'Free plan with limited resources' : 'Self-hosted mode with billing disabled'
                )}
                {!loading && planData?.subscription?.billingInterval && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    {planData.subscription.billingInterval === 'year' ? 'Billed annually' : 'Billed monthly'}
                  </span>
                )}
              </CardDescription>
            </div>
            <div className="flex gap-2">
              {!loading && (planData?.subscription || planData?.hasBillingHistory) && planData.billingEnabled && (
                <Button variant="outline" size="sm" onClick={handleManageBilling}>
                  Manage Billing <ExternalLink className="size-3 ml-1" />
                </Button>
              )}
              {!loading && planData?.subscription && planData.subscription.status === 'active' && (
                <>
                  {planData.subscription.cancelAtPeriodEnd ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleReactivateSubscription}
                      disabled={reactivating}
                    >
                      {reactivating ? 'Reactivating...' : 'Reactivate Subscription'}
                    </Button>
                  ) : currentPlan !== 'free' ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setCancelDialogOpen(true)}
                      className="text-destructive hover:text-destructive hover:bg-destructive/10"
                    >
                      Cancel Subscription
                    </Button>
                  ) : null}
                </>
              )}
              {!loading && currentPlan === 'free' && planData?.billingEnabled && (
                <Button size="sm" onClick={() => handleUpgrade('pro')}>
                  Upgrade to Pro <ArrowRight className="size-3 ml-1" />
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        {!loading && planData?.subscription?.cancelAtPeriodEnd && planData.subscription.periodEnd && (
          <CardContent className="pt-0 pb-5">
            <Alert variant="default" className="border-amber-500/30 bg-amber-500/5">
              <AlertCircle className="h-4 w-4 text-amber-500" />
              <AlertTitle className="text-amber-900 dark:text-amber-100">Cancellation Scheduled</AlertTitle>
              <AlertDescription className="text-amber-800 dark:text-amber-200">
                Your subscription will end on{' '}
                <span className="font-semibold">
                  {new Date(planData.subscription.periodEnd).toLocaleDateString()}
                </span>
                . You can reactivate anytime before then.
              </AlertDescription>
            </Alert>
          </CardContent>
        )}
      </Card>

      <Card className="overflow-hidden border-primary/15">
        <CardHeader>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Gift className="size-4 text-primary" />
                Access Code
              </CardTitle>
              <CardDescription className="mt-1.5">
                Use a Weavz access code, or continue to checkout for the selected plan.
              </CardDescription>
            </div>
            {billingIntent && intendedPlanDetails ? (
              <Badge variant="secondary" className="w-fit">
                {intendedPlanDetails.displayName} / {billingIntent.interval === 'annual' ? 'Annual' : 'Monthly'}
              </Badge>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {billingIntent && intendedPlanDetails ? (
            <Alert className="border-primary/25 bg-primary/5">
              <CreditCard className="size-4 text-primary" />
              <AlertTitle>Selected plan</AlertTitle>
              <AlertDescription className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <span>
                  {billingIntent.trial
                    ? `Start a 7-day ${intendedPlanDetails.displayName} trial during new account setup. No credit card needed.`
                    : `Continue to ${intendedPlanDetails.displayName} checkout, or apply an access code first.`}
                </span>
                {billingIntent.trial ? (
                  <Button
                    size="sm"
                    disabled={startingTrial || !planData?.billingEnabled}
                    onClick={() => handleStartTrial(billingIntent.plan, { clearIntent: true })}
                  >
                    {startingTrial ? 'Starting trial...' : `Start ${intendedPlanDetails.displayName} Trial`}
                    <ArrowRight className="ml-1.5 size-3.5" />
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={upgrading || !planData?.billingEnabled}
                    onClick={() => handleUpgrade(billingIntent.plan)}
                  >
                    {upgrading ? 'Opening checkout...' : `Continue to ${intendedPlanDetails.displayName}`}
                    <ArrowRight className="ml-1.5 size-3.5" />
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          ) : null}

          <form onSubmit={handleRedeemVoucher} className="grid gap-3 lg:grid-cols-[1fr_auto] lg:items-start">
            <div className="space-y-2">
              <Label htmlFor="billing-voucher-code">Access code</Label>
              <Input
                id="billing-voucher-code"
                value={voucherCode}
                onChange={event => {
                  setVoucherCode(event.target.value)
                  setVoucherError(null)
                  setVoucherSuccess(null)
                }}
                placeholder="Enter access code"
                autoComplete="off"
              />
              {voucherError ? <p className="text-sm text-destructive">{voucherError}</p> : null}
              {voucherSuccess ? <p className="text-sm text-success">{voucherSuccess}</p> : null}
              <p className="text-xs text-muted-foreground">
                Codes from the Weavz team apply to this project. Checkout discounts are entered at checkout.
              </p>
            </div>
            <Button type="submit" className="lg:mt-8" disabled={redeemingVoucher || !voucherCode.trim()}>
              {redeemingVoucher ? <RefreshCw className="mr-2 size-4 animate-spin" /> : <Gift className="mr-2 size-4" />}
              Apply Code
            </Button>
          </form>
        </CardContent>
      </Card>

      {billingIntent && !isSelfServePlan(billingIntent.plan) && (
        <Alert>
          <Info className="size-4" />
          <AlertTitle>Higher-volume plans are arranged with our team</AlertTitle>
          <AlertDescription>
            Existing subscriptions keep their current terms. Choose Pro or Team below, or <a className="font-medium underline underline-offset-4" href="https://weavz.io/contact?subject=Higher-volume%20plans">talk to us about your requirements</a>.
          </AlertDescription>
        </Alert>
      )}

      {/* ── Plan Actions ─────────────────────────────────────────── */}
      <div id="plan-selection" className="space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold tracking-tight">Choose your plan</h2>
              <InfoHint label="Plans include monthly capacity. Annual billing changes your payment schedule, not your monthly allowance." />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Choose Free, Pro, or Team. For higher volume, talk to our team. Existing subscriptions keep their current terms.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center rounded-lg border bg-muted/50 p-0.5">
              <button
                onClick={() => setIsAnnual(false)}
                className={cn(
                  'rounded-md px-3 py-1 text-xs font-medium transition-all',
                  !isAnnual
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Monthly
              </button>
              <button
                onClick={() => setIsAnnual(true)}
                className={cn(
                  'rounded-md px-3 py-1 text-xs font-medium transition-all',
                  isAnnual
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                Annual
              </button>
            </div>
            {isAnnual && (
              <Badge className="bg-primary/10 text-primary border-primary/20 text-[10px] font-semibold">
                Save 17%
              </Badge>
            )}
            <Button variant="outline" size="sm" asChild>
              <a href="https://weavz.io/pricing" target="_blank" rel="noopener noreferrer">
                Full Pricing <ExternalLink className="ml-1.5 size-3" />
              </a>
            </Button>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {plans.filter(plan => plan.name === 'free' || isSelfServePlan(plan.name)).map((plan) => {
            const isCurrent = plan.name === currentPlan
            const isIntentPlan = billingIntent?.plan === plan.name
            const planRank = PLAN_ORDER[plan.name] ?? 0
            const currentRank = PLAN_ORDER[planData?.subscription?.plan ?? currentPlan] ?? 0
            const isPaidPlan = plan.price !== null && plan.price > 0
            const isDowngrade = isPaidPlan && planRank < currentRank
            const isUpgrade = isPaidPlan && planRank > currentRank
            const price = plan.price === null
              ? 'Custom'
              : plan.price === 0
                ? '$0'
                : `$${isAnnual && plan.annualPrice ? (plan.annualPrice / 12).toFixed(2) : plan.price}`
            const billingNote = plan.price === null
              ? 'Contract'
              : plan.price === 0
                ? 'No card'
                : isAnnual && plan.annualPrice
                  ? `$${plan.annualPrice}/yr`
                  : 'Monthly'
            const primaryFeature = plan.features[0] ?? plan.description
            const secondaryFeature = plan.features[1] ?? ''
            const buttonLabel = isCurrent
              ? 'Current Plan'
              : plan.name === 'free'
                ? 'Cancel to Free'
                : plan.name === 'enterprise'
                  ? 'Contact Sales'
                  : isDowngrade
                    ? `Downgrade to ${plan.displayName} at period end`
                    : isUpgrade
                      ? `Upgrade to ${plan.displayName}`
                      : `Switch to ${plan.displayName}`

            return (
              <Card
                key={plan.name}
                className={cn(
                  'flex min-h-[250px] flex-col overflow-hidden',
                  isCurrent && 'border-primary/35 bg-primary/[0.025]',
                  isIntentPlan && !isCurrent && 'border-primary/45 bg-primary/[0.035]',
                )}
              >
                {(isCurrent || isIntentPlan) && <div className="h-0.5 bg-primary" />}
                <CardContent className="flex flex-1 flex-col p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold tracking-tight">{plan.displayName}</h3>
                      <p className="mt-1 min-h-10 text-xs leading-relaxed text-muted-foreground">{plan.description}</p>
                    </div>
                    {isCurrent && (
                      <Badge className="shrink-0 bg-primary/10 text-primary border-primary/20 text-[10px]">
                        Current
                      </Badge>
                    )}
                    {isIntentPlan && !isCurrent && (
                      <Badge className="shrink-0 bg-primary/10 text-primary border-primary/20 text-[10px]">
                        Selected
                      </Badge>
                    )}
                  </div>

                  <div className="mt-4">
                    <div className="text-2xl font-bold tracking-tight">
                      {price}
                      {isPaidPlan && <span className="text-sm font-normal text-muted-foreground">/mo</span>}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{billingNote}</p>
                  </div>

                  <div className="mt-4 space-y-2 text-xs text-muted-foreground">
                    <div className="flex items-start gap-2">
                      <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />
                      <span>{primaryFeature}</span>
                    </div>
                    {secondaryFeature && (
                      <div className="flex items-start gap-2">
                        <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />
                        <span>{secondaryFeature}</span>
                      </div>
                    )}
                  </div>

                  <div className="mt-auto pt-4">
                    {isCurrent ? (
                      <Button className="w-full" variant="secondary" disabled>
                        Current Plan
                      </Button>
                    ) : plan.name === 'enterprise' ? (
                      <Button className="w-full" variant="outline" asChild>
                        <a href="https://weavz.io/contact" target="_blank" rel="noopener noreferrer">
                          Contact Sales <ExternalLink className="ml-1.5 size-3" />
                        </a>
                      </Button>
                    ) : plan.name === 'free' ? (
                      <Button
                        className="w-full"
                        variant="outline"
                        disabled={!planData?.subscription || currentPlan === 'free'}
                        onClick={() => setCancelDialogOpen(true)}
                      >
                        {buttonLabel}
                      </Button>
                    ) : (
                      <Button
                        className="w-full"
                        variant={isUpgrade ? 'default' : 'outline'}
                        disabled={upgrading || !planData?.billingEnabled || (plan.checkout && !plan.checkout[isAnnual ? 'annual' : 'monthly'])}
                        onClick={() => handleUpgrade(plan.name)}
                      >
                        {upgrading ? 'Redirecting...' : isIntentPlan ? `Continue to ${plan.displayName}` : buttonLabel}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      </div>

      <details className="rounded-lg border p-4">
        <summary className="cursor-pointer text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">All usage and resource limits</summary>
        <div className="mt-4">
      {/* ── Usage Dashboard ──────────────────────────────────────── */}
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold tracking-tight">Usage & Resources</h2>
          <InfoHint label="Usage counters come from the billing API. Resource counts exclude suspended resources where applicable." />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {METRICS.map((metric) => {
            const value = usageData ? metric.getValue(usageData) : 0
            const limit = usageData ? metric.getLimit(usageData) : 0
            const isUnlimited = isUnlimitedLimit(limit)
            const percentage = isUnlimited ? 0 : typeof limit === 'number' && limit > 0 ? (value / limit) * 100 : 0
            const barColor =
              percentage > 95 ? 'bg-destructive' :
              percentage > 80 ? 'bg-amber-500' : 'bg-primary'

            return (
              <Card key={metric.label} className="group">
                <CardContent className="pt-4 pb-4">
                  <div className="flex items-center gap-2 mb-2.5">
                    <div className={cn(
                      'flex items-center justify-center size-7 rounded-md transition-colors',
                      percentage > 95 ? 'bg-destructive/10 text-destructive' :
                      percentage > 80 ? 'bg-amber-500/10 text-amber-500' :
                      'bg-muted text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary',
                    )}>
                      <metric.icon className="size-3.5" />
                    </div>
                    <span className="text-xs font-medium text-muted-foreground">{metric.label}</span>
                    <InfoHint label={metric.hint} />
                  </div>
                  {loading ? (
                    <Skeleton className="h-6 w-20 mb-2" />
                  ) : (
                    <div className="mb-2">
                      <span className="text-lg font-bold tabular-nums tracking-tight">
                        {formatValue(value, metric.unit)}
                      </span>
                      {!isUnlimited && (
                        <span className="text-xs text-muted-foreground ml-1">/ {formatLimit(limit, metric.unit)}</span>
                      )}
                      {isUnlimited && (
                        <span className="text-xs text-muted-foreground ml-1">of unlimited</span>
                      )}
                    </div>
                  )}
                  {loading ? (
                    <Skeleton className="h-1.5 w-full rounded-full" />
                  ) : (
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all duration-500',
                          isUnlimited ? 'bg-primary/20 w-full' : barColor,
                        )}
                        style={isUnlimited ? undefined : { width: `${Math.min(100, percentage)}%` }}
                      />
                    </div>
                  )}
                  {!loading && !isUnlimited && percentage > 80 && (
                    <p className={cn(
                      'text-[10px] mt-1.5 font-medium',
                      percentage > 95 ? 'text-destructive' : 'text-amber-500',
                    )}>
                      {percentage > 95 ? 'Limit nearly reached' : `${Math.round(percentage)}% used`}
                    </p>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      </div>

        </div>
      </details>

      {/* ── Capacity Gaps ───────────────────────────────────────── */}
      {!loading && capacityGapItems.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-amber-500" />
            <h2 className="text-lg font-semibold tracking-tight">Capacity Gaps</h2>
          </div>
          <Card className="border-amber-500/20">
            <CardContent className="pt-5 space-y-3">
              <p className="text-sm text-muted-foreground">
                These resources are above the included amount for your current plan. Weavz does not automatically bill surprise overages; upgrade or reduce usage to stay within capacity.
              </p>
              <div className="rounded-lg border overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/30">
                      <th className="text-left px-3 py-2 text-xs font-medium text-muted-foreground">Resource</th>
                      <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Included</th>
                      <th className="text-right px-3 py-2 text-xs font-medium text-muted-foreground">Over capacity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {capacityGapItems.map((item) => (
                      <tr key={item.label} className="border-b last:border-0">
                        <td className="px-3 py-2 font-medium">{item.label}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{item.included.toLocaleString()}</td>
                        <td className="px-3 py-2 text-right tabular-nums font-medium text-amber-600 dark:text-amber-400">+{item.additional.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* ── Add-on Budget Controls ───────────────────────────────── */}
      {!loading && planData?.billingEnabled && currentPlan !== 'free' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <DollarSign className="size-4 text-muted-foreground" />
            <h2 className="text-lg font-semibold tracking-tight">Add-on Budget</h2>
            <InfoHint label="This limit applies to recurring self-serve add-on purchases. Plans use prepaid capacity caps with no surprise resource overage charges." />
          </div>
          <Card>
            <CardContent className="pt-5 space-y-4">
              <p className="text-sm text-muted-foreground">
                Set a monthly budget limit for recurring add-on packs. Purchases that would put active add-ons above this budget are blocked before checkout.
              </p>
              <div className="flex items-center gap-4 rounded-lg border bg-muted/20 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <Switch
                    id="spend-cap-toggle"
                    checked={spendCapEnabled}
                    onCheckedChange={(checked) => {
                      setSpendCapEnabled(checked)
                      if (!checked) setSpendCapDollars('')
                    }}
                  />
                  <Label htmlFor="spend-cap-toggle" className="text-sm font-medium">
                    Enable add-on budget
                  </Label>
                </div>
                {spendCapEnabled && (
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">$</span>
                    <Input
                      type="number"
                      min={0}
                      max={10000}
                      step="1"
                      placeholder="50"
                      value={spendCapDollars}
                      onChange={(e) => setSpendCapDollars(e.target.value)}
                      className="w-28"
                    />
                    <span className="text-sm text-muted-foreground">/mo</span>
                  </div>
                )}
                {spendCapEnabled && spendCapDollars && (parseFloat(spendCapDollars) < 0 || parseFloat(spendCapDollars) > 10000) && (
                  <p className="text-xs text-destructive">Must be between $0 and $10,000</p>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleSaveSpendCap}
                  disabled={savingSpendCap || (spendCapEnabled && !!spendCapDollars && (parseFloat(spendCapDollars) < 0 || parseFloat(spendCapDollars) > 10000))}
                >
                  {savingSpendCap ? 'Saving...' : 'Save'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* ── Active Recurring Add-Ons ─────────────────────────────── */}
      {activeAddons.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="space-y-1">
                <CardTitle className="text-lg">Active Recurring Add-Ons</CardTitle>
                <CardDescription>
                  Auto-renew monthly until canceled. Canceled packs keep quota through the current billing period.
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {activeAddons.map((addon) => {
                const isCanceled = !!addon.canceledAt
                const periodEndDate = addon.periodEnd ? new Date(addon.periodEnd) : null

                return (
                  <div
                    key={addon.id}
                    className={cn(
                      'flex items-center justify-between p-3 border rounded-lg',
                      isCanceled ? 'bg-muted/50 border-muted-foreground/20' : 'bg-muted/30',
                    )}
                  >
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <p className="font-medium text-sm">
                          {addon.addonName}
                          {addon.quantity > 1 && <span className="text-muted-foreground"> ×{addon.quantity}</span>}
                        </p>
                        {isCanceled && periodEndDate && (
                          <Badge variant="outline" className="text-[10px] text-muted-foreground border-muted-foreground/30">
                            Ends {periodEndDate.toLocaleDateString()}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        ${addon.price.toFixed(2)}/month · Added {new Date(addon.createdAt).toLocaleDateString()}
                      </p>
                      {isCanceled && (
                        <p className="text-xs text-orange-600 dark:text-orange-400 mt-1">
                          Quota remains active until period ends. Click Reactivate to continue renewing.
                        </p>
                      )}
                    </div>
                    {isCanceled ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleReactivateAddon(addon.id, addon.addonName)}
                        disabled={reactivatingAddon === addon.id}
                        className="ml-4"
                      >
                        {reactivatingAddon === addon.id ? 'Reactivating...' : 'Reactivate'}
                      </Button>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleCancelAddon(addon.id, addon.addonName)}
                        disabled={cancelingAddon === addon.id}
                        className="text-destructive hover:text-destructive hover:bg-destructive/10 ml-4"
                      >
                        {cancelingAddon === addon.id ? 'Canceling...' : 'Cancel'}
                      </Button>
                    )}
                  </div>
                )
              })}
            </div>
            <Alert className="mt-4">
              <Info className="h-4 w-4" />
              <AlertDescription className="text-xs">
                <strong>Renewal cancellation:</strong> Canceling removes the recurring Stripe item immediately without a prorated credit, but Weavz keeps the quota active until the billing period ends. You can reactivate before then.
              </AlertDescription>
            </Alert>
          </CardContent>
        </Card>
      )}

      <details className="rounded-lg border p-4">
        <summary className="cursor-pointer text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Optional monthly capacity packs</summary>
        <p className="mt-2 text-sm text-muted-foreground">Only buy extra capacity when you need it. Packs renew monthly until canceled; they never activate automatically.</p>
        <div className="mt-4 space-y-6">
      {/* ── Action Add-ons ──────────────────────────────────────── */}
      {(addons.length > 0 || sandboxAddons.length > 0 || storageAddons.length > 0 || kvAddons.length > 0) && (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <PackagePlus className="size-4 text-muted-foreground" />
              <h2 className="text-lg font-semibold tracking-tight">Add-on Packs</h2>
              <InfoHint label="Add-ons are recurring monthly subscription items. They apply immediately, stack on top of plan limits, and can be canceled from this page." />
            </div>
            <p className="text-sm text-muted-foreground">
              Purchase extra quota that stacks on top of your plan. Auto-renews monthly until canceled.
            </p>
            {usageData && (usageData.usage.extraActionsQuota > 0 || usageData.usage.extraSandboxSeconds > 0 || usageData.usage.extraStorageBytes > 0 || usageData.usage.extraKvEntries > 0) && (
              <div className="flex flex-wrap gap-1.5">
                {usageData.usage.extraActionsQuota > 0 && (
                  <Badge variant="secondary" className="text-[10px] font-normal gap-1">
                    <Check className="size-3 text-primary" />
                    +{usageData.usage.extraActionsQuota.toLocaleString()} actions
                  </Badge>
                )}
                {usageData.usage.extraSandboxSeconds > 0 && (
                  <Badge variant="secondary" className="text-[10px] font-normal gap-1">
                    <Check className="size-3 text-primary" />
                    +{Math.round(usageData.usage.extraSandboxSeconds / 3600)} hr sandbox
                  </Badge>
                )}
                {usageData.usage.extraStorageBytes > 0 && (
                  <Badge variant="secondary" className="text-[10px] font-normal gap-1">
                    <Check className="size-3 text-primary" />
                    +{Math.round(usageData.usage.extraStorageBytes / (1024 * 1024 * 1024))} GB storage
                  </Badge>
                )}
                {usageData.usage.extraKvEntries > 0 && (
                  <Badge variant="secondary" className="text-[10px] font-normal gap-1">
                    <Check className="size-3 text-primary" />
                    +{usageData.usage.extraKvEntries.toLocaleString()} KV entries
                  </Badge>
                )}
              </div>
            )}
          </div>

          <AddonSection
            title="Action Packs"
            addons={addons}
            currentPlan={currentPlan}
            billingEnabled={!!planData?.billingEnabled}
            subscriptionCanceling={!!planData?.subscription?.cancelAtPeriodEnd}
            purchasingAddon={purchasingAddon}
            getQuantity={getQuantity}
            setQuantity={setQuantity}
            onPurchase={handlePurchaseAddon}
            onUpgrade={handleUpgrade}
          />
          <AddonSection
            title="Sandbox Packs"
            addons={sandboxAddons}
            currentPlan={currentPlan}
            billingEnabled={!!planData?.billingEnabled}
            subscriptionCanceling={!!planData?.subscription?.cancelAtPeriodEnd}
            purchasingAddon={purchasingAddon}
            getQuantity={getQuantity}
            setQuantity={setQuantity}
            onPurchase={handlePurchaseAddon}
            onUpgrade={handleUpgrade}
          />
          <AddonSection
            title="Storage Packs"
            addons={storageAddons}
            currentPlan={currentPlan}
            billingEnabled={!!planData?.billingEnabled}
            subscriptionCanceling={!!planData?.subscription?.cancelAtPeriodEnd}
            purchasingAddon={purchasingAddon}
            getQuantity={getQuantity}
            setQuantity={setQuantity}
            onPurchase={handlePurchaseAddon}
            onUpgrade={handleUpgrade}
          />
          <AddonSection
            title="KV Store Packs"
            addons={kvAddons}
            currentPlan={currentPlan}
            billingEnabled={!!planData?.billingEnabled}
            subscriptionCanceling={!!planData?.subscription?.cancelAtPeriodEnd}
            purchasingAddon={purchasingAddon}
            getQuantity={getQuantity}
            setQuantity={setQuantity}
            onPurchase={handlePurchaseAddon}
            onUpgrade={handleUpgrade}
          />
        </div>
      )}

        </div>
      </details>

      {/* ── Enterprise CTA ───────────────────────────────────────── */}
      <Card className="relative overflow-hidden border-primary/20">
        <div className="absolute inset-0 bg-gradient-to-r from-primary/[0.06] via-primary/[0.02] to-transparent" />
        <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-primary/40 via-primary/20 to-transparent" />
        <CardContent className="relative py-8 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="rounded-xl p-3 bg-primary/10 ring-1 ring-primary/20">
              <Shield className="size-6 text-primary" />
            </div>
            <div>
              <h3 className="font-semibold">Need more?</h3>
              <p className="text-sm text-muted-foreground mt-0.5">
                Talk to our team about higher-volume plans and custom requirements. Existing subscriptions keep their current terms.
              </p>
            </div>
          </div>
          <Button variant="outline" className="border-primary/30 hover:bg-primary/5" asChild>
            <a href="https://weavz.io/contact" target="_blank" rel="noopener noreferrer">
              Contact Sales <ExternalLink className="size-3 ml-1.5" />
            </a>
          </Button>
        </CardContent>
      </Card>

      {/* ── Cancellation Dialog ────────────────────────────────────── */}
      <Dialog open={cancelDialogOpen} onOpenChange={setCancelDialogOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>Cancel Subscription</DialogTitle>
            <DialogDescription>
              Your subscription will remain active until the end of your current billing period
              {planData?.subscription?.periodEnd && (
                <> ({new Date(planData.subscription.periodEnd).toLocaleDateString()})</>
              )}
              . You won't be charged again.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <Alert>
              <Info className="h-4 w-4" />
              <AlertTitle>What happens after cancellation</AlertTitle>
              <AlertDescription className="text-sm space-y-1 mt-2">
                <div className="flex items-start gap-2">
                  <Check className="h-4 w-4 text-green-600 dark:text-green-400 mt-0.5 shrink-0" />
                  <span>Keep full access until{' '}
                    {planData?.subscription?.periodEnd
                      ? new Date(planData.subscription.periodEnd).toLocaleDateString()
                      : 'period end'}
                  </span>
                </div>
                <div className="flex items-start gap-2">
                  <Check className="h-4 w-4 text-green-600 dark:text-green-400 mt-0.5 shrink-0" />
                  <span>Purchased add-ons remain active until period end</span>
                </div>
                <div className="flex items-start gap-2">
                  <XCircle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
                  <span>Automatically downgrade to Free plan after period ends</span>
                </div>
                <div className="flex items-start gap-2">
                  <XCircle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
                  <span>Cannot purchase new add-ons after cancellation</span>
                </div>
              </AlertDescription>
            </Alert>

            <div className="space-y-2">
              <Label htmlFor="cancel-reason">Why are you canceling? (optional)</Label>
              <Textarea
                id="cancel-reason"
                placeholder="Help us improve by sharing your feedback..."
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                rows={3}
                className="resize-none"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelDialogOpen(false)} disabled={canceling}>
              Keep Subscription
            </Button>
            <Button
              variant="destructive"
              onClick={handleCancelSubscription}
              disabled={canceling}
            >
              {canceling ? 'Canceling...' : 'Cancel Subscription'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
