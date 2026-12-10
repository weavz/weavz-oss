import { oauthApps } from '@weavz/core/db'
import { checkResourceQuota, isBillingEnforced } from '@weavz/core/billing'
import { and, desc, eq, isNull } from 'drizzle-orm'
import type { Runtime } from '@weavz/core/providers'
import type { OAuthAppMode } from '@weavz/core/types'

type OAuthAppRow = {
  id: string
  displayName: string | null
  clientId: string
  orgId: string | null
}

export type OAuthAppOption = {
  id: string
  label: string
  isPlatform: boolean
  clientId: string
  isDefault: boolean
}

export type OAuthAppPolicy = {
  apps: OAuthAppOption[]
  orgApps: OAuthAppRow[]
  platformApps: OAuthAppRow[]
  tenantOAuthAppsAllowed: boolean
  plan: string
  limit: number
}

export type OAuthAppResolutionError = {
  status: 400 | 403 | 404 | 409
  error: string
  code: string
  details?: unknown
}

export async function getOAuthAppPolicy(
  runtime: Runtime,
  orgId: string,
  integrationName: string,
): Promise<OAuthAppPolicy> {
  const { db, config } = runtime

  const quota = await checkResourceQuota(db, runtime.cache, orgId, 'customOAuthApps', undefined, { billingEnabled: isBillingEnforced(config) })
  const tenantOAuthAppsAllowed = quota.limit !== 0

  const orgApps = await db
    .select({ id: oauthApps.id, displayName: oauthApps.displayName, clientId: oauthApps.clientId, orgId: oauthApps.orgId })
    .from(oauthApps)
    .where(and(eq(oauthApps.orgId, orgId), eq(oauthApps.integrationName, integrationName)))
    .orderBy(desc(oauthApps.createdAt))

  const platformApps = await db
    .select({ id: oauthApps.id, displayName: oauthApps.displayName, clientId: oauthApps.clientId, orgId: oauthApps.orgId })
    .from(oauthApps)
    .where(and(isNull(oauthApps.orgId), eq(oauthApps.integrationName, integrationName)))
    .orderBy(desc(oauthApps.createdAt))

  const orgOptions = tenantOAuthAppsAllowed
    ? orgApps.map((app) => ({
      id: app.id,
      label: app.displayName || `Custom (${app.clientId.slice(0, 8)}...)`,
      isPlatform: false,
      clientId: app.clientId,
      isDefault: false,
    }))
    : []

  const platformOptions = platformApps.map((app, index) => ({
    id: app.id,
    label: app.displayName || 'Weavz managed OAuth',
    isPlatform: true,
    clientId: app.clientId,
    isDefault: index === 0,
  }))

  return {
    apps: [...platformOptions, ...orgOptions],
    orgApps,
    platformApps,
    tenantOAuthAppsAllowed,
    plan: quota.plan,
    limit: quota.limit,
  }
}

export function oauthSetupDetails(integrationName: string, policy: OAuthAppPolicy) {
  const platformOAuthAvailable = policy.platformApps.length > 0
  const requiresCustomOAuthApp = !platformOAuthAvailable
  const upgradeRequired = requiresCustomOAuthApp && !policy.tenantOAuthAppsAllowed

  return {
    integrationName,
    setupPath: `/settings?tab=oauth-apps&oauthIntegration=${encodeURIComponent(integrationName)}`,
    billingPath: '/billing',
    requiredPlan: 'team',
    plan: policy.plan,
    limit: Number.isFinite(policy.limit) ? policy.limit : null,
    tenantOAuthAppsAllowed: policy.tenantOAuthAppsAllowed,
    platformOAuthAvailable,
    requiresCustomOAuthApp,
    upgradeRequired,
    tenantAppCount: policy.orgApps.length,
    platformAppCount: policy.platformApps.length,
  }
}

export function missingManagedOAuthMessage(integrationName: string, policy: OAuthAppPolicy): string {
  if (!policy.tenantOAuthAppsAllowed) {
    return `Weavz does not provide managed OAuth for ${integrationName} yet. Upgrade to Team to register your own OAuth app for this integration.`
  }

  return `Weavz does not provide managed OAuth for ${integrationName} yet. Register your own OAuth app in Settings, then select it for this integration.`
}

export async function resolveOAuthAppIdForConnect(
  runtime: Runtime,
  orgId: string,
  integrationName: string,
  oauthAppMode: OAuthAppMode = 'weavz_managed',
  requestedOAuthAppId?: string,
): Promise<{ oauthAppId?: string } | { error: OAuthAppResolutionError }> {
  const policy = await getOAuthAppPolicy(runtime, orgId, integrationName)
  const defaultPlatformApp = policy.platformApps[0]

  if (oauthAppMode === 'weavz_managed') {
    if (defaultPlatformApp) return { oauthAppId: defaultPlatformApp.id }

    return {
      error: {
        status: 400,
        error: missingManagedOAuthMessage(integrationName, policy),
        code: 'NO_OAUTH_APP',
        details: oauthSetupDetails(integrationName, policy),
      },
    }
  }

  if (!requestedOAuthAppId) {
    return {
      error: {
        status: 400,
        error: 'oauthAppId is required when oauthAppMode is custom.',
        code: 'OAUTH_APP_REQUIRED',
        details: oauthSetupDetails(integrationName, policy),
      },
    }
  }

  const requestedOrgApp = policy.orgApps.find(app => app.id === requestedOAuthAppId)
  if (!requestedOrgApp) {
    return { error: { status: 404, error: 'Custom OAuth app not found for this integration or organization', code: 'OAUTH_APP_NOT_FOUND' } }
  }

  if (!policy.tenantOAuthAppsAllowed) {
    return {
      error: {
        status: 403,
        error: `Custom OAuth apps require Team plan or above. Current plan: ${policy.plan}. Upgrade to Team to register your own OAuth app for this integration.`,
        code: 'CUSTOM_OAUTH_APP_PLAN_REQUIRED',
        details: oauthSetupDetails(integrationName, policy),
      },
    }
  }

  return { oauthAppId: requestedOAuthAppId }
}
