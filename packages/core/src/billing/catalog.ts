// Public plan metadata shared by billing and customer-facing pricing surfaces.
// Keep this module free of database, payment-provider, and runtime dependencies.
export type PlanName = 'free' | 'pro' | 'team' | 'scale' | 'enterprise'

export interface PlanDetails {
  name: PlanName
  displayName: string
  price: number | null // null = custom
  annualPrice: number | null
  description: string
  features: string[]
  purchaseMode: 'free' | 'self_serve' | 'contact'
}

export const PLAN_DETAILS: PlanDetails[] = [
  {
    name: 'free',
    purchaseMode: 'free',
    displayName: 'Free',
    price: 0,
    annualPrice: 0,
    description: 'For exploring agents, actions, and state',
    features: [
      '20,000 actions & triggers/month',
      'Unlimited MCP Workspaces',
      '2 team members',
      'Community support',
    ],
  },
  {
    name: 'pro',
    purchaseMode: 'self_serve',
    displayName: 'Pro',
    price: 29,
    annualPrice: 290,
    description: 'For launching production MCP workflows',
    features: [
      '200,000 actions & triggers/month',
      'Unlimited MCP Workspaces',
      '5 team members',
      'Email support',
      '30-day activity retention',
    ],
  },
  {
    name: 'team',
    purchaseMode: 'self_serve',
    displayName: 'Team',
    price: 129,
    annualPrice: 1_290,
    description: 'For teams shipping embedded workflow products',
    features: [
      '1,000,000 actions & triggers/month',
      'Unlimited MCP Workspaces',
      '25 team members',
      'Priority support',
      '90-day activity retention',
    ],
  },
  {
    name: 'scale',
    purchaseMode: 'contact',
    displayName: 'Scale',
    price: 299,
    annualPrice: 2_990,
    description: 'For high-volume MCP and action execution',
    features: [
      '2,000,000 actions & triggers/month',
      'Unlimited MCP Workspaces',
      '100 team members',
      'Priority support',
      '180-day activity retention',
      '50 hr/mo sandbox time',
    ],
  },
  {
    name: 'enterprise',
    purchaseMode: 'contact',
    displayName: 'Enterprise',
    price: null,
    annualPrice: null,
    description: 'For custom scale, controls, and deployment',
    features: [
      'Unlimited everything',
      'Service accounts',
      'Custom deployment & SSO',
      'Dedicated support',
      '1-year activity retention',
      'SLA',
    ],
  },
]

export const SELF_SERVE_PAID_PLAN_NAMES = ['pro', 'team'] as const
export type SelfServePaidPlanName = (typeof SELF_SERVE_PAID_PLAN_NAMES)[number]

export function isSelfServePaidPlan(plan: string | null | undefined): plan is SelfServePaidPlanName {
  return SELF_SERVE_PAID_PLAN_NAMES.some(name => name === plan)
}

export function getPlanDetails(name: PlanName): PlanDetails {
  return PLAN_DETAILS.find(plan => plan.name === name)!
}

export function getPublicPlanPricing(name: PlanName) {
  const plan = getPlanDetails(name)
  return {
    monthlyPrice: plan.price ?? -1,
    annualPrice: plan.annualPrice ?? -1,
    description: plan.description,
    purchaseMode: plan.purchaseMode,
  }
}

export function getSelfServeCheckoutError(
  plan: string,
  annual: boolean,
  configuredPlans: Array<{ name: string; priceId: string; annualDiscountPriceId?: string }>,
): { code: string; message: string } | null {
  const name = plan.trim().toLowerCase()
  if (name === 'scale' || name === 'enterprise') {
    return { code: 'PLAN_CONTACT_SALES', message: 'Talk to our team about higher-volume plans. Existing subscriptions continue on their current terms.' }
  }
  if (!isSelfServePaidPlan(name)) return { code: 'INVALID_PLAN', message: 'Choose Pro or Team to continue to checkout.' }
  const configured = configuredPlans.find(candidate => candidate.name === name)
  if (!configured?.priceId || (annual && !configured.annualDiscountPriceId)) {
    return { code: 'BILLING_INTERVAL_UNAVAILABLE', message: 'This billing option is unavailable. Choose another billing interval or contact our team.' }
  }
  return null
}

export type AddonUnit = 'actions' | 'sandbox_hours' | 'storage_bytes' | 'kv_entries'

export interface AddonDef {
  id: string
  name: string
  description: string
  price: number
  unit: AddonUnit
  amount: number // how much quota this add-on grants
  minPlan?: PlanName // minimum plan required to purchase
}

/**
 * Add-on packs. Stacking: 1–10× quantity per purchase. Tier restrictions:
 * - Free: blocked (PLAN_REQUIRED). Enterprise: blocked (contact sales).
 * - Per-addon `minPlan` further restricts (e.g. sandbox requires Pro+).
 */
export const ACTION_ADDONS: AddonDef[] = [
  {
    id: 'extra_actions_100k',
    name: '100K Extra Actions',
    description: '+100,000 actions/month',
    price: 25,
    unit: 'actions',
    amount: 100_000,
    minPlan: 'pro',
  },
  {
    id: 'extra_actions_500k',
    name: '500K Extra Actions',
    description: '+500,000 actions/month',
    price: 99,
    unit: 'actions',
    amount: 500_000,
    minPlan: 'team',
  },
  {
    id: 'extra_actions_1m',
    name: '1M Extra Actions',
    description: '+1,000,000 actions/month',
    price: 179,
    unit: 'actions',
    amount: 1_000_000,
    minPlan: 'scale',
  },
]

export const SANDBOX_ADDONS: AddonDef[] = [
  {
    id: 'extra_sandbox_10h',
    name: '+10 Hours Sandbox',
    description: '+10 hours sandbox time/month',
    price: 15,
    unit: 'sandbox_hours',
    amount: 36_000, // 10 hours in seconds
    minPlan: 'pro',
  },
  {
    id: 'extra_sandbox_50h',
    name: '+50 Hours Sandbox',
    description: '+50 hours sandbox time/month',
    price: 50,
    unit: 'sandbox_hours',
    amount: 180_000, // 50 hours in seconds
    minPlan: 'team',
  },
  {
    id: 'extra_sandbox_200h',
    name: '+200 Hours Sandbox',
    description: '+200 hours sandbox time/month',
    price: 150,
    unit: 'sandbox_hours',
    amount: 720_000, // 200 hours in seconds
    minPlan: 'scale',
  },
]

export const STORAGE_ADDONS: AddonDef[] = [
  {
    id: 'extra_storage_10gb',
    name: '+10 GB Storage',
    description: '+10 GB storage capacity',
    price: 10,
    unit: 'storage_bytes',
    amount: 10 * 1024 * 1024 * 1024,
    minPlan: 'pro',
  },
  {
    id: 'extra_storage_50gb',
    name: '+50 GB Storage',
    description: '+50 GB storage capacity',
    price: 25,
    unit: 'storage_bytes',
    amount: 50 * 1024 * 1024 * 1024,
    minPlan: 'team',
  },
  {
    id: 'extra_storage_250gb',
    name: '+250 GB Storage',
    description: '+250 GB storage capacity',
    price: 100,
    unit: 'storage_bytes',
    amount: 250 * 1024 * 1024 * 1024,
    minPlan: 'scale',
  },
]

export const KV_ADDONS: AddonDef[] = [
  {
    id: 'extra_kv_100k',
    name: '+100K KV Entries',
    description: '+100,000 KV store entries',
    price: 10,
    unit: 'kv_entries',
    amount: 100_000,
    minPlan: 'pro',
  },
  {
    id: 'extra_kv_1m',
    name: '+1M KV Entries',
    description: '+1,000,000 KV store entries',
    price: 50,
    unit: 'kv_entries',
    amount: 1_000_000,
    minPlan: 'team',
  },
]

// ============================================================================
// TIER VALIDATION HELPERS
// ============================================================================

export const PLAN_HIERARCHY: Record<PlanName, number> = {
  free: 0,
  pro: 1,
  team: 2,
  scale: 3,
  enterprise: 4,
}


export function shouldSchedulePlanDowngrade(currentSubscriptionPlan: string | null | undefined, targetPlan: string): boolean {
  if (!currentSubscriptionPlan || !isSelfServePaidPlan(targetPlan)) return false
  const currentRank = PLAN_HIERARCHY[currentSubscriptionPlan as PlanName]
  return typeof currentRank === 'number' && PLAN_HIERARCHY[targetPlan] < currentRank
}
