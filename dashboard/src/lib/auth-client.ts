import { createAuthClient } from 'better-auth/react'
import { stripeClient } from '@better-auth/stripe/client'
import { organizationClient } from 'better-auth/client/plugins'

export const authClient = createAuthClient({
  baseURL: import.meta.env.VITE_API_URL || '',
  plugins: [
    organizationClient(),
    stripeClient({
      subscription: true,
    }),
  ],
})

export const { signIn, signUp, signOut, useSession } = authClient

// BetterAuth's deep type inference doesn't always resolve the stripe plugin
// methods, so we expose typed helpers for the subscription actions we use.
interface FetchCtx { data?: { url?: string } }
interface FetchOpts {
  onSuccess?: (ctx: FetchCtx) => void
  throw?: boolean
}

export const subscription = {
  billingPortal(opts: {
    customerType?: 'user' | 'organization'
    referenceId?: string
    returnUrl?: string
    disableRedirect?: boolean
    fetchOptions?: FetchOpts
  }) {
    return (authClient as any).subscription.billingPortal(opts) as Promise<unknown>
  },
  upgrade(opts: {
    plan: string
    annual?: boolean
    scheduleAtPeriodEnd?: boolean
    subscriptionId?: string
    customerType?: 'user' | 'organization'
    referenceId?: string
    successUrl: string
    cancelUrl: string
    returnUrl?: string
    disableRedirect?: boolean
    fetchOptions?: FetchOpts
  }) {
    return (authClient as any).subscription.upgrade(opts) as Promise<unknown>
  },
}
