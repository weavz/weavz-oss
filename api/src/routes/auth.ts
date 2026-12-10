import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { members, organizations, sessions } from '@weavz/core/db'
import { eq, and } from 'drizzle-orm'
import type { AppBindings, AppContext } from './_helpers'
import { errorResponse, zodErrorDetails } from './_helpers'
import type { Auth } from '@weavz/core/auth'
import { isProductAdminEmail } from '../lib/product-admin'
import { getPublicAuthProviders } from '../lib/auth-providers'
import { checkRateLimit } from '@weavz/core/billing'

const route = new Hono<AppBindings>()

// Anonymous, bounded operational signals only. No error text, URLs, account
// identifiers or browser state are accepted on this dashboard-only endpoint.
route.use('/api/v1/auth/client-diagnostics', bodyLimit({ maxSize: 256, onError: c => c.json({ error: 'Invalid diagnostic' }, 413) }))
route.post('/api/v1/auth/client-diagnostics', async (c: AppContext) => {
  c.header('Cache-Control', 'no-store')
  const { config, cache, rateLimiter } = c.get('runtime')
  const origins = [config.publicUrl, config.dashboardUrl].flatMap(value => {
    try { return value ? [new URL(value).origin] : [] } catch { return [] }
  })
  if (!origins.includes(c.req.header('Origin') || '')) return c.json({ error: 'Invalid diagnostic' }, 403)
  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (cache && !(await checkRateLimit(cache, `auth-client-diagnostics:${ip}`, 15, rateLimiter)).allowed) return c.json({ error: 'Rate limited' }, 429)
  if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type') || '')) return c.json({ error: 'Invalid diagnostic' }, 415)
  const body = await c.req.json().catch(() => null)
  const parsed = z.object({ category: z.enum(['email_client_error', 'social_client_error', 'providers_unavailable']) }).strict().safeParse(body)
  if (!parsed.success) return c.json({ error: 'Invalid diagnostic' }, 400)
  c.get('logger')?.warn('auth.client.failed', { category: parsed.data.category })
  return c.body(null, 204)
})

route.get('/api/v1/auth/providers', (c: AppContext) => {
  const runtime = c.get('runtime')
  const { config } = runtime
  c.header('Cache-Control', 'max-age=60')
  return c.json(getPublicAuthProviders(config))
})

route.get('/api/v1/auth/me', async (c: AppContext) => {
  const auth = c.get('auth') as Auth | undefined
  if (!auth) return errorResponse(c, 503, 'Auth not configured', 'AUTH_DISABLED')

  const session = await auth.api.getSession({ headers: c.req.raw.headers })
  if (!session) return errorResponse(c, 401, 'Not authenticated', 'UNAUTHENTICATED')

  const runtime = c.get('runtime')
  const { db } = runtime

  const userMembers = await db.select({
    orgId: members.organizationId,
    role: members.role,
    orgName: organizations.name,
    orgSlug: organizations.slug,
  }).from(members)
    .innerJoin(organizations, eq(members.organizationId, organizations.id))
    .where(eq(members.userId, session.user.id))

  // Read activeOrganizationId directly from DB (bypasses BetterAuth's cookie cache)
  const [dbSession] = await db.select({ activeOrganizationId: sessions.activeOrganizationId })
    .from(sessions).where(eq(sessions.id, session.session.id)).limit(1)
  const activeOrgId = dbSession?.activeOrganizationId || null
  const activeOrg = activeOrgId
    ? userMembers.find((m) => m.orgId === activeOrgId) || null
    : null

  return c.json({
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      image: session.user.image,
    },
    isProductAdmin: isProductAdminEmail(session.user.email, runtime.config),
    activeOrg: activeOrg ? {
      id: activeOrg.orgId,
      name: activeOrg.orgName,
      slug: activeOrg.orgSlug,
      role: activeOrg.role,
    } : null,
    orgs: userMembers.map((m) => ({
      id: m.orgId,
      name: m.orgName,
      slug: m.orgSlug,
      role: m.role,
    })),
  })
})

// NOTE: set-active-org and create-org are now handled by BetterAuth organization plugin
// via /api/auth/organization/set-active-organization and /api/auth/organization/create
// These custom routes are kept as aliases for backward compatibility

route.post('/api/v1/auth/set-active-org', async (c: AppContext) => {
  const auth = c.get('auth') as Auth | undefined
  if (!auth) return errorResponse(c, 503, 'Auth not configured', 'AUTH_DISABLED')

  if (!c.req.header('x-requested-with')) return errorResponse(c, 403, 'Missing CSRF header', 'CSRF_FAILED')

  const session = await auth.api.getSession({ headers: c.req.raw.headers })
  if (!session) return errorResponse(c, 401, 'Not authenticated', 'UNAUTHENTICATED')

  const body = await c.req.json()
  const orgId = body.orgId
  if (!orgId) return errorResponse(c, 400, 'orgId required', 'VALIDATION_ERROR')

  const runtime = c.get('runtime')
  const { db } = runtime

  const [membership] = await db.select().from(members)
    .where(and(eq(members.organizationId, orgId), eq(members.userId, session.user.id)))
    .limit(1)

  if (!membership) return errorResponse(c, 403, 'Not a member of this organization', 'NOT_MEMBER')

  await db.update(sessions)
    .set({ activeOrganizationId: orgId })
    .where(eq(sessions.id, session.session.id))

  return c.json({ success: true, orgId })
})

route.post('/api/v1/auth/create-org', async (c: AppContext) => {
  const auth = c.get('auth') as Auth | undefined
  if (!auth) return errorResponse(c, 503, 'Auth not configured', 'AUTH_DISABLED')

  if (!c.req.header('x-requested-with')) return errorResponse(c, 403, 'Missing CSRF header', 'CSRF_FAILED')

  const session = await auth.api.getSession({ headers: c.req.raw.headers })
  if (!session) return errorResponse(c, 401, 'Not authenticated', 'UNAUTHENTICATED')

  const body = await c.req.json()
  const { z } = await import('zod')
  const SLUG_REGEX = /^[a-z0-9][a-z0-9-]*$/
  const createOrgSchema = z.object({
    name: z.string().min(1).max(100),
    slug: z.string().min(1).max(50).regex(SLUG_REGEX, 'Slug must be lowercase alphanumeric characters and hyphens, starting with a letter or number'),
  })
  const parsed = createOrgSchema.safeParse(body)
  if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))

  const runtime = c.get('runtime')
  const { db } = runtime

  const [existing] = await db.select().from(organizations).where(eq(organizations.slug, parsed.data.slug)).limit(1)
  if (existing) return errorResponse(c, 409, 'Organization slug already taken', 'SLUG_EXISTS')

  const [org] = await db.insert(organizations).values({
    id: crypto.randomUUID(),
    name: parsed.data.name,
    slug: parsed.data.slug,
  }).returning()

  await db.insert(members).values({
    id: crypto.randomUUID(),
    organizationId: org.id,
    userId: session.user.id,
    role: 'owner',
  })

  await db.update(sessions)
    .set({ activeOrganizationId: org.id })
    .where(eq(sessions.id, session.session.id))

  return c.json({ org, activeOrgId: org.id }, 201)
})

export default route
