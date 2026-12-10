export interface BillingModeConfig {
  stripeSecretKey?: string | null
}

export interface BillingModeOptions {
  billingEnabled?: boolean
}

export function isBillingEnforced(config?: BillingModeConfig | null): boolean {
  return typeof config?.stripeSecretKey === 'string' && config.stripeSecretKey.trim().length > 0
}

