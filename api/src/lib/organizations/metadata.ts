import { and, eq, gt, isNull, or } from 'drizzle-orm'
import { members, organizations, sessions, type Database } from '@weavz/core/db'

/** Every read/merge/write of existing organization metadata must acquire this
 * row lock before reading. The caller supplies its transaction. */
export async function lockOrganizationMetadata(db: Database, orgId: string) {
  const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).for('update').limit(1)
  return org
}

export function parseOrganizationMetadata(raw: string | null): Record<string, unknown> | null {
  let value: unknown
  try { value = raw === null ? {} : JSON.parse(raw) } catch { return null }
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

/** Mutation callers lock the organization first, then revalidate/hold the
 * current session and membership so a request waiting on metadata cannot act
 * using a removed membership or a different active organization. */
export async function findFreshOrganizationSession(db: Database, input: {
  orgId: string; userId: string; sessionId: string
}, lock = false, allowUnsetOrg = false) {
  const query = db.select({ role: members.role }).from(sessions).innerJoin(members, and(
    eq(members.organizationId, input.orgId), eq(members.userId, sessions.userId),
  )).where(and(eq(sessions.id, input.sessionId), eq(sessions.userId, input.userId),
    allowUnsetOrg ? or(eq(sessions.activeOrganizationId, input.orgId), isNull(sessions.activeOrganizationId)) : eq(sessions.activeOrganizationId, input.orgId),
    gt(sessions.expiresAt, new Date()))).limit(1)
  const [session] = await (lock ? query.for('share') : query)
  return session
}
