let stripeInstance: any | null = null

export function getStripeClient(config: { stripeSecretKey?: string }) {
  if (!config.stripeSecretKey) return null
  if (!stripeInstance) {
    const Stripe = require('stripe')
    stripeInstance = new Stripe(config.stripeSecretKey, { apiVersion: '2026-01-28.clover' })
  }
  return stripeInstance
}

/** Reset singleton — only for tests */
export function resetStripeClient() {
  stripeInstance = null
}
