import { Hono } from 'hono'
import { z } from 'zod'
import { errorResponse, requireOrg, zodErrorDetails, type AppBindings, type AppContext } from './_helpers'
import { requireSessionSameOrigin } from '../lib/connections/session-authority'
import { ProjectContextError, readProjectContext, requireFreshProjectSession, setupProjectContext } from '../lib/workspaces/project-context'

const route = new Hono<AppBindings>()
const setupSchema = z.object({ workspaceId: z.string().uuid().transform(value => value.toLowerCase()).optional() }).strict()
async function sessionIdentity(c: AppContext) {
  if (c.get('authContext')?.authMethod !== 'session') throw new ProjectContextError(403, 'SESSION_REQUIRED', 'Sign in to manage this project.')
  const session = await c.get('auth')?.api.getSession({ headers: c.req.raw.headers })
  if (!session) throw new ProjectContextError(401, 'UNAUTHENTICATED', 'Sign in to manage this project.')
  return { orgId: c.get('orgId'), userId: session.user.id, sessionId: session.session.id }
}
const failure = (c: AppContext, error: unknown) => {
  if (!(error instanceof ProjectContextError)) throw error
  return errorResponse(c, error.status, error.message, error.code, error.details)
}

// Dashboard/session facade only. Deliberately absent from OpenAPI and SDKs.
route.get('/api/v1/organizations/project-context', requireOrg, async c => {
  c.header('Cache-Control', 'no-store')
  try {
    const identity = await sessionIdentity(c)
    const { canManage } = await requireFreshProjectSession(c.get('runtime').db, identity)
    return c.json(await readProjectContext(c.get('runtime').db, identity.orgId, canManage, c.get('runtime').config.publicUrl))
  } catch (error) { return failure(c, error) }
})
route.post('/api/v1/organizations/project-setup', requireOrg, async c => {
  c.header('Cache-Control', 'no-store')
  try {
    const identity = await sessionIdentity(c)
    const csrf = requireSessionSameOrigin(c); if (csrf) return csrf
    const parsed = setupSchema.safeParse(await c.req.json())
    if (!parsed.success) return errorResponse(c, 400, 'Invalid request', 'VALIDATION_ERROR', zodErrorDetails(parsed.error))
    const runtime = c.get('runtime')
    return c.json(await runtime.db.transaction(tx => setupProjectContext(tx, runtime, { ...identity, ...parsed.data }), { isolationLevel: 'read committed' }))
  } catch (error) { return failure(c, error) }
})
export default route
