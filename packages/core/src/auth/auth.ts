import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { organization } from 'better-auth/plugins'
import { eq, and } from 'drizzle-orm'
import type { Database } from '../db/client'
import type { RuntimeConfig, CacheProvider } from '../providers/types'
import * as schema from '../db/schema'
import { allowsLocalEmailPreview, logLocalVerificationUrl, sendEmail } from './email'
import {
  verificationEmail,
  invitationEmail,
} from './email-templates'
import { invalidatePlanCache } from '../billing/plans'
import { getSelfServeCheckoutError } from '../billing/catalog'
import { handleInvoiceCreated } from '../billing/overage-reporter'
import { suspendOverLimitResources, reactivateSuspendedResources } from '../billing/suspension'
import { markEventProcessedAtomic } from '../billing/idempotency'
import { SESSION_EXPIRES_DAYS, INVITATION_EXPIRES_DAYS, COOKIE_CACHE_MAX_AGE_SECONDS } from '../billing/constants'
import {
  sendPlanChangedBillingEmail,
  sendPlanPurchasedBillingEmail,
  sendSubscriptionDowngradeBillingEmail,
} from '../billing/notifications'

export interface AuthConfig {
  secret: string
  baseUrl: string
  trustedOrigins: string[]
  dashboardUrl?: string
  emailProvider?: import('../providers/email').EmailProvider
  emailFrom?: string
  githubClientId?: string
  githubClientSecret?: string
  googleClientId?: string
  googleClientSecret?: string
  microsoftClientId?: string
  microsoftClientSecret?: string
  appleClientId?: string
  appleClientSecret?: string
  // Stripe
  stripeSecretKey?: string
  stripeWebhookSecret?: string
  stripePlans?: Array<{ name: string; priceId: string; annualDiscountPriceId?: string }>
  // Cache for plan invalidation
  cache?: CacheProvider
}

export function getStripeCheckoutTaxParams() {
  return {
    allow_promotion_codes: true,
    automatic_tax: { enabled: true },
    billing_address_collection: 'required',
    customer_update: { name: 'auto', address: 'auto' },
    tax_id_collection: { enabled: true },
  } as const
}

function normalizeAuthEmail(email: string): string {
  return email.trim().toLowerCase()
}

function checkoutEmailFromUser(user: { email?: string | null } | null | undefined): string | undefined {
  const email = user?.email ? normalizeAuthEmail(user.email) : ''
  return email || undefined
}

const PLAN_RANK: Record<string, number> = {
  free: 0,
  pro: 1,
  team: 2,
  scale: 3,
  enterprise: 4,
}

function subscriptionDedupeId(subscription: any, stripeSubscription?: any): string {
  return String(subscription?.stripeSubscriptionId || stripeSubscription?.id || subscription?.id || crypto.randomUUID())
}

function subscriptionPeriodEnd(subscription: any, stripeSubscription?: any): Date | string | number | null {
  return subscription?.periodEnd
    || subscription?.period_end
    || subscription?.currentPeriodEnd
    || stripeSubscription?.current_period_end
    || null
}

function subscriptionBillingInterval(subscription: any, stripeSubscription?: any): string | null {
  return subscription?.billingInterval
    || subscription?.billing_interval
    || stripeSubscription?.items?.data?.[0]?.price?.recurring?.interval
    || null
}

function planNameFromStripePriceId(
  priceId: string | null | undefined,
  plans: Array<{ name: string; priceId: string; annualDiscountPriceId?: string }>,
): string | null {
  if (!priceId) return null
  return plans.find(plan => plan.priceId === priceId || plan.annualDiscountPriceId === priceId)?.name ?? null
}

function inferPreviousPlanFromStripeEvent(
  event: any,
  plans: Array<{ name: string; priceId: string; annualDiscountPriceId?: string }>,
): string | null {
  const previous = event?.data?.previous_attributes
  if (!previous) return null

  const candidates = [
    previous.plan?.id,
    previous.price?.id,
    previous.items?.data?.[0]?.price?.id,
    previous.items?.data?.[0]?.plan?.id,
    ...(Array.isArray(previous.items?.data)
      ? previous.items.data.flatMap((item: any) => [item?.price?.id, item?.plan?.id])
      : []),
  ]

  for (const priceId of candidates) {
    const plan = planNameFromStripePriceId(priceId, plans)
    if (plan) return plan
  }
  return null
}

function classifyPlanChange(previousPlan: string | null | undefined, nextPlan: string): 'upgrade' | 'downgrade' | 'changed' {
  const previousRank = previousPlan ? PLAN_RANK[previousPlan] : undefined
  const nextRank = PLAN_RANK[nextPlan]
  if (previousRank === undefined || nextRank === undefined) return 'changed'
  return nextRank < previousRank ? 'downgrade' : 'upgrade'
}

async function sendBillingNotification(label: string, promise: Promise<void>) {
  try {
    await promise
  } catch (error) {
    console.error(`[BillingEmail] Failed to send ${label}:`, error)
  }
}

export async function syncStripeCustomerEmailForCheckout(
  stripeClient: { customers: { update: (customerId: string, params: { email: string }) => Promise<unknown> } },
  customerId: string | null | undefined,
  user: { email?: string | null } | null | undefined,
) {
  const email = checkoutEmailFromUser(user)
  if (!customerId || !email) return
  await stripeClient.customers.update(customerId, { email })
}

export function createAuth(db: Database, config: AuthConfig) {
  const socialProviders: Record<string, any> = {}

  if (config.githubClientId && config.githubClientSecret) {
    socialProviders.github = {
      clientId: config.githubClientId,
      clientSecret: config.githubClientSecret,
    }
  }
  if (config.googleClientId && config.googleClientSecret) {
    socialProviders.google = {
      clientId: config.googleClientId,
      clientSecret: config.googleClientSecret,
    }
  }
  if (config.microsoftClientId && config.microsoftClientSecret) {
    socialProviders.microsoft = {
      clientId: config.microsoftClientId,
      clientSecret: config.microsoftClientSecret,
    }
  }
  if (config.appleClientId && config.appleClientSecret) {
    socialProviders.apple = {
      clientId: config.appleClientId,
      clientSecret: config.appleClientSecret,
    }
  }

  // Build plugins array — organization plugin is always enabled
  const plugins: any[] = [
    organization({
      creatorRole: 'owner',
      membershipLimit: 100,
      invitationExpiresIn: 60 * 60 * 24 * INVITATION_EXPIRES_DAYS,
      async sendInvitationEmail(data) {
        const email = invitationEmail({
          inviterName: data.inviter.user.name,
          orgName: data.organization.name,
          role: data.role,
          acceptUrl: `${(config.dashboardUrl || config.baseUrl).replace(/\/$/, '')}/invite/${data.id}`,
        })
        await sendEmail(config.emailProvider, {
          to: data.email,
          subject: email.subject,
          html: email.html,
        }, { from: config.emailFrom, requireConfigured: !allowsLocalEmailPreview(config.baseUrl) })
      },
      schema: {
        organization: {
          additionalFields: {
            stripeCustomerId: { type: 'string', required: false },
          },
        },
      },
    }),
  ]

  if (config.stripeSecretKey && config.stripeWebhookSecret) {
    // Lazy import to avoid requiring stripe when not configured
    const Stripe = require('stripe')
    const { stripe } = require('@better-auth/stripe')

    const stripeClient = new Stripe(config.stripeSecretKey, { apiVersion: '2026-01-28.clover' })

    const plans = config.stripePlans?.map((p) => ({
      name: p.name,
      priceId: p.priceId,
      ...(p.annualDiscountPriceId ? { annualDiscountPriceId: p.annualDiscountPriceId } : {}),
    })) ?? []

    const invalidateCache = async (subscription: any) => {
      if (config.cache && subscription?.referenceId) {
        await invalidatePlanCache(config.cache, subscription.referenceId)
      }
    }

    const reactivateOrgResources = async (subscription: any) => {
      if (!subscription?.referenceId) return
      if (subscription.status !== 'active' && subscription.status !== 'trialing') return
      if (subscription.plan === 'free') return
      await reactivateSuspendedResources(db, subscription.referenceId)
    }

    const handleSubscriptionEnded = async (subscription: any) => {
      if (!subscription?.referenceId) return
      await invalidateCache(subscription)
      await suspendOverLimitResources(db, subscription.referenceId, 'free')
      await db
        .delete(schema.addonSubscriptions)
        .where(eq(schema.addonSubscriptions.orgId, subscription.referenceId))
    }

    plugins.push(
      stripe({
        stripeClient,
        stripeWebhookSecret: config.stripeWebhookSecret,
        createCustomerOnSignUp: false,
        organization: {
          enabled: true,
          getCustomerCreateParams: async (_organization: unknown, ctx: any) => {
            const email = checkoutEmailFromUser(ctx?.context?.session?.user)
            return email ? { email } : {}
          },
        },
        onEvent: async (event: any) => {
          const stripeEventId = event.id

          // Handle invoice.created - clean up canceled add-on rows at cycle start
          if (event.type === 'invoice.created' && event.data?.object?.billing_reason === 'subscription_cycle') {
            const invoice = event.data.object
            const orgId = invoice.subscription_details?.metadata?.orgId

            // ATOMIC idempotency check: try to mark as processed FIRST
            const isFirstTime = await markEventProcessedAtomic(db, stripeEventId, event.type, orgId)
            if (!isFirstTime) {
              console.log(`[Webhook] Event ${stripeEventId} already processed, skipping`)
              return
            }

            // Safe to process (we won the race)
            await handleInvoiceCreated(db, config.stripeSecretKey, invoice)
            return
          }

        },
        subscription: {
          enabled: true,
          plans,
          getCheckoutSessionParams: async ({ user, subscription }: any) => {
            await syncStripeCustomerEmailForCheckout(stripeClient, subscription?.stripeCustomerId, user)
            return { params: getStripeCheckoutTaxParams() }
          },
          authorizeReference: async ({ user, referenceId, action }: {
            user: { id: string }
            referenceId: string
            action: string
          }) => {
            // Check user is owner or admin of the org
            const [member] = await db
              .select({ role: schema.members.role })
              .from(schema.members)
              .where(
                and(
                  eq(schema.members.organizationId, referenceId),
                  eq(schema.members.userId, user.id),
                ),
              )
              .limit(1)
            return member?.role === 'owner' || member?.role === 'admin'
          },
          onSubscriptionComplete: async ({ subscription, stripeSubscription }: any) => {
            await invalidateCache(subscription)
            await reactivateOrgResources(subscription)
            if (subscription?.referenceId && subscription?.plan && subscription.plan !== 'free') {
              const subId = subscriptionDedupeId(subscription, stripeSubscription)
              await sendBillingNotification('plan purchase email', sendPlanPurchasedBillingEmail({
                db,
                cache: config.cache,
                config,
                orgId: subscription.referenceId,
                planName: subscription.plan,
                billingInterval: subscriptionBillingInterval(subscription, stripeSubscription),
                periodEnd: subscriptionPeriodEnd(subscription, stripeSubscription),
                dedupeKey: `plan-purchased:${subId}:${subscription.plan}`,
              }))
            }
          },
          onSubscriptionCreated: async ({ subscription, stripeSubscription }: any) => {
            await invalidateCache(subscription)
            await reactivateOrgResources(subscription)
            if (subscription?.referenceId && subscription?.plan && subscription.plan !== 'free') {
              const subId = subscriptionDedupeId(subscription, stripeSubscription)
              await sendBillingNotification('plan purchase email', sendPlanPurchasedBillingEmail({
                db,
                cache: config.cache,
                config,
                orgId: subscription.referenceId,
                planName: subscription.plan,
                billingInterval: subscriptionBillingInterval(subscription, stripeSubscription),
                periodEnd: subscriptionPeriodEnd(subscription, stripeSubscription),
                dedupeKey: `plan-purchased:${subId}:${subscription.plan}`,
              }))
            }
          },
          onSubscriptionUpdate: async (data: any) => {
            const { subscription, stripeSubscription } = data
            await invalidateCache(subscription)
            await reactivateOrgResources(subscription)
            const previousPlan = inferPreviousPlanFromStripeEvent(data?.event, plans)
            if (
              subscription?.referenceId
              && subscription?.plan
              && previousPlan
              && previousPlan !== subscription.plan
            ) {
              const eventId = data?.event?.id || subscriptionDedupeId(subscription, stripeSubscription)
              await sendBillingNotification('plan change email', sendPlanChangedBillingEmail({
                db,
                cache: config.cache,
                config,
                orgId: subscription.referenceId,
                previousPlanName: previousPlan,
                planName: subscription.plan,
                billingInterval: subscriptionBillingInterval(subscription, stripeSubscription),
                periodEnd: subscriptionPeriodEnd(subscription, stripeSubscription),
                changeType: classifyPlanChange(previousPlan, subscription.plan),
                dedupeKey: `plan-changed:${eventId}:${previousPlan}:${subscription.plan}`,
              }))
            }
          },
          onSubscriptionCancel: async ({ subscription, stripeSubscription }: any) => {
            await invalidateCache(subscription)
            if (subscription?.referenceId) {
              const subId = subscriptionDedupeId(subscription, stripeSubscription)
              const effectiveAt = subscription?.cancelAt
                || subscription?.cancel_at
                || subscriptionPeriodEnd(subscription, stripeSubscription)
              await sendBillingNotification('subscription downgrade email', sendSubscriptionDowngradeBillingEmail({
                db,
                cache: config.cache,
                config,
                orgId: subscription.referenceId,
                currentPlanName: subscription?.plan,
                targetPlanName: 'free',
                effectiveAt,
                dedupeKey: `subscription-downgrade:${subId}:free:${String(effectiveAt || '')}`,
              }))
            }
          },
          onSubscriptionDeleted: async ({ subscription }: any) => {
            await handleSubscriptionEnded(subscription)
          },
        },
      }),
    )
  }

  return betterAuth({
    baseURL: config.baseUrl,
    secret: config.secret,
    database: drizzleAdapter(db, { provider: 'pg', schema, usePlural: true }),
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Existing organization metadata is owned by the scoped project and
        // billing settings routes, which serialize read/merge/write updates.
        // BetterAuth's general update endpoint replaces this field wholesale.
        if (ctx.path === '/organization/update' && ctx.body?.data && Object.prototype.hasOwnProperty.call(ctx.body.data, 'metadata')) {
          throw new APIError('BAD_REQUEST', { code: 'ORGANIZATION_METADATA_MANAGED', message: 'Organization metadata is managed through project settings.' })
        }
        // Keep legacy plans configured for renewals, webhooks and account
        // management, while validating every new checkout/plan-change request.
        if (ctx.path !== '/subscription/upgrade') return
        const error = getSelfServeCheckoutError(
          typeof ctx.body?.plan === 'string' ? ctx.body.plan : '',
          ctx.body?.annual === true,
          config.stripePlans ?? [],
        )
        if (error) throw new APIError('BAD_REQUEST', error)
      }),
    },
    onAPIError: {
      errorURL: `${(config.dashboardUrl || config.baseUrl).replace(/\/$/, '')}/login`,
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: async ({ user, url }) => {
        const { passwordResetEmail } = await import('./email-templates')
        const email = passwordResetEmail(url)
        await sendEmail(config.emailProvider, {
          to: user.email,
          subject: email.subject,
          html: email.html,
        }, { from: config.emailFrom, requireConfigured: !allowsLocalEmailPreview(config.baseUrl) })
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        const email = verificationEmail(url)
        await sendEmail(config.emailProvider, {
          to: user.email,
          subject: email.subject,
          html: email.html,
        }, { from: config.emailFrom, requireConfigured: !allowsLocalEmailPreview(config.baseUrl) })
        logLocalVerificationUrl(url, config.baseUrl, Boolean(config.emailProvider))
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * SESSION_EXPIRES_DAYS,
      updateAge: 60 * 60 * 24,         // 1 day
      cookieCache: { enabled: true, maxAge: COOKIE_CACHE_MAX_AGE_SECONDS },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user: { email?: string | null; name?: string | null }) => {
            const email = user.email ? normalizeAuthEmail(user.email) : ''
            return email ? { data: { email } } : undefined
          },
        },
      },
    },
    socialProviders,
    trustedOrigins: config.trustedOrigins,
    plugins,
    advanced: {
      generateId: () => crypto.randomUUID(),
      defaultCookieAttributes: {
        sameSite: 'none',
        secure: true,
        partitioned: true,
      },
    },
  })
}

export type Auth = ReturnType<typeof createAuth>

export function buildAuthConfig(config: RuntimeConfig, cache?: CacheProvider): AuthConfig | null {
  if (!config.betterAuthSecret) return null
  const trustedOrigins: string[] = []
  if (config.dashboardUrl) trustedOrigins.push(config.dashboardUrl)
  if (config.publicUrl) trustedOrigins.push(config.publicUrl)

  // Build Stripe plans from config
  const stripePlans: AuthConfig['stripePlans'] = []
  if (config.stripePriceIdPro) {
    stripePlans.push({
      name: 'pro',
      priceId: config.stripePriceIdPro,
      annualDiscountPriceId: config.stripePriceIdProAnnual,
    })
  }
  if (config.stripePriceIdTeam) {
    stripePlans.push({
      name: 'team',
      priceId: config.stripePriceIdTeam,
      annualDiscountPriceId: config.stripePriceIdTeamAnnual,
    })
  }
  if (config.stripePriceIdScale) {
    stripePlans.push({
      name: 'scale',
      priceId: config.stripePriceIdScale,
      annualDiscountPriceId: config.stripePriceIdScaleAnnual,
    })
  }

  return {
    secret: config.betterAuthSecret,
    baseUrl: config.betterAuthUrl || config.publicUrl,
    trustedOrigins,
    dashboardUrl: config.dashboardUrl,
    emailProvider: config.emailProvider,
    emailFrom: config.emailFrom,
    githubClientId: config.githubClientId,
    githubClientSecret: config.githubClientSecret,
    googleClientId: config.googleClientId,
    googleClientSecret: config.googleClientSecret,
    microsoftClientId: config.microsoftClientId,
    microsoftClientSecret: config.microsoftClientSecret,
    appleClientId: config.appleClientId,
    appleClientSecret: config.appleClientSecret,
    stripeSecretKey: config.stripeSecretKey,
    stripeWebhookSecret: config.stripeWebhookSecret,
    stripePlans: stripePlans.length > 0 ? stripePlans : undefined,
    cache,
  }
}
