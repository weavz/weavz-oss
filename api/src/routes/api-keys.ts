import { Hono } from 'hono'
import { apiKeys, workspaces } from '@weavz/core/db'
import { eq, and } from 'drizzle-orm'
import { requireOrgScope, generateApiKey, hashApiKeyForStorage } from '@weavz/core/auth'
import { checkResourceQuota, isBillingEnforced } from '@weavz/core/billing'
import { createApiKeySchema } from '../schemas/api-keys'
import { requireSessionManager } from '../lib/approvals/management'
import { enqueueBillingQuotaResultWarning } from '../lib/billing/limit-warnings'
import type { AppBindings, AppContext } from './_helpers'
import { requireOrg, errorResponse, requiredUuidParam, zodErrorDetails } from './_helpers'

const route = new Hono<AppBindings>()

route.post('/api/v1/api-keys', requireOrg, async (c: AppContext) => {
  const managementError = requireSessionManager(c)
  if (managementError) return managementError
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db, cache, config } = runtime
  const body = await c.req.json()
  const parsed = createApiKeySchema.safeParse(body)

  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const quota = await checkResourceQuota(db, cache, orgId, 'apiKeys', undefined, { billingEnabled: isBillingEnforced(config) })
  enqueueBillingQuotaResultWarning(runtime, {
    orgId,
    metric: 'apiKeys',
    metricLabel: 'API keys',
    quota,
  })
  if (!quota.allowed) {
    return errorResponse(c, 403, `API key limit reached (${quota.current}/${quota.limit} on ${quota.plan} plan)`, 'QUOTA_EXCEEDED', quota)
  }

  const { name, expiresAt: expiresAtStr, permissions } = parsed.data

  if (permissions?.scope === 'workspace' && permissions.workspaceIds) {
    const orgWorkspaces = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.orgId, orgId))
    const orgWorkspaceIds = new Set(orgWorkspaces.map(w => w.id))
    for (const wid of permissions.workspaceIds) {
      if (!orgWorkspaceIds.has(wid)) {
        return errorResponse(c, 400, `Workspace ${wid} not found in this org`, 'INVALID_WORKSPACE')
      }
    }
  }

  const { plainKey, prefix } = generateApiKey()
  const keyHash = await hashApiKeyForStorage(plainKey)

  const [key] = await db.insert(apiKeys).values({
    orgId, name, keyHash, keyPrefix: prefix,
    permissions,
    expiresAt: expiresAtStr ? new Date(expiresAtStr) : undefined,
  }).returning({
    id: apiKeys.id,
    orgId: apiKeys.orgId,
    name: apiKeys.name,
    keyPrefix: apiKeys.keyPrefix,
    permissions: apiKeys.permissions,
    expiresAt: apiKeys.expiresAt,
    createdAt: apiKeys.createdAt,
  })

  return c.json({ apiKey: key, plainKey }, 201)
})

route.get('/api/v1/api-keys', requireOrg, async (c: AppContext) => {
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  const keys = await db.select({
    id: apiKeys.id,
    orgId: apiKeys.orgId,
    name: apiKeys.name,
    keyPrefix: apiKeys.keyPrefix,
    permissions: apiKeys.permissions,
    lastUsedAt: apiKeys.lastUsedAt,
    expiresAt: apiKeys.expiresAt,
    createdAt: apiKeys.createdAt,
  }).from(apiKeys).where(eq(apiKeys.orgId, orgId))

  return c.json({ apiKeys: keys, total: keys.length })
})

route.delete('/api/v1/api-keys/:id', requireOrg, async (c: AppContext) => {
  const managementError = requireSessionManager(c)
  if (managementError) return managementError
  const scopeCheck = requireOrgScope(c.get('authContext'))
  if (!scopeCheck.allowed) return errorResponse(c, 403, scopeCheck.error, 'SCOPE_DENIED')
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime
  const id = requiredUuidParam(c, 'id')

  const result = await db.delete(apiKeys)
    .where(and(eq(apiKeys.id, id), eq(apiKeys.orgId, orgId)))
    .returning({ id: apiKeys.id })

  if (result.length === 0) return errorResponse(c, 404, 'API key not found', 'NOT_FOUND')
  return c.json({ deleted: true, id })
})

export default route
