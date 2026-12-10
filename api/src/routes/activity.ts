import { Hono } from 'hono'
import { activityLog } from '@weavz/core/db'
import { eq, and, desc, gte, inArray, sql } from 'drizzle-orm'
import { getAllowedWorkspaceIds } from '@weavz/core/auth'
import { verifyOrgWorkspaceAccess } from '../lib/workspaces/access'
import type { AppBindings, AppContext } from './_helpers'
import { requireDashboardSession, requireOrg, errorResponse } from './_helpers'

const route = new Hono<AppBindings>()

route.get('/api/v1/activity', requireOrg, requireDashboardSession, async (c: AppContext) => {
  const orgId = c.get('orgId')
  const runtime = c.get('runtime')
  const { db } = runtime

  const limit = Math.min(parseInt(c.req.query('limit') || '50'), 200)
  const offset = parseInt(c.req.query('offset') || '0')
  const requestId = c.req.query('requestId')
  if (requestId && !/^[a-zA-Z0-9._:-]{8,128}$/.test(requestId)) return errorResponse(c, 400, 'Invalid request reference', 'VALIDATION_ERROR')
  const eventId = c.req.query('eventId')
  if (eventId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventId)) return errorResponse(c, 400, 'Invalid event', 'VALIDATION_ERROR')
  const type = c.req.query('type')
  const integrationName = c.req.query('integrationName')
  const since = c.req.query('since')
  const workspaceId = c.req.query('workspaceId')

  const authContext = c.get('authContext')

  if (workspaceId) {
    const accessCheck = await verifyOrgWorkspaceAccess(db, authContext, orgId, workspaceId)
    if (!accessCheck.allowed) return errorResponse(c, accessCheck.status, accessCheck.error, accessCheck.code)
  }

  const allowedIds = getAllowedWorkspaceIds(authContext)
  if (allowedIds && workspaceId && !allowedIds.includes(workspaceId)) {
    return errorResponse(c, 403, 'Workspace not in allowed set', 'SCOPE_DENIED')
  }

  const conditions = [eq(activityLog.orgId, orgId)]
  if (workspaceId) conditions.push(eq(activityLog.workspaceId, workspaceId))
  if (!workspaceId && allowedIds) {
    if (allowedIds.length === 0) return c.json({ events: [], total: 0 })
    conditions.push(inArray(activityLog.workspaceId, allowedIds))
  }
  if (eventId) conditions.push(eq(activityLog.id, eventId))
  if (requestId) conditions.push(sql`${activityLog.metadata}->>'requestId' = ${requestId}`)
  if (type) conditions.push(eq(activityLog.type, type))
  if (integrationName) conditions.push(eq(activityLog.integrationName, integrationName))
  if (since) conditions.push(gte(activityLog.createdAt, new Date(since)))

  const events = await db.select().from(activityLog)
    .where(and(...conditions))
    .orderBy(desc(activityLog.createdAt))
    .limit(limit)
    .offset(offset)

  return c.json({ events, total: events.length })
})

export default route
