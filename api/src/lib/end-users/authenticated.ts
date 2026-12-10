import { endUsers, mcpConnectorProfiles, type Database, type EndUser } from '@weavz/core/db'
import { checkResourceQuota, isBillingEnforced } from '@weavz/core/billing'
import type { Runtime } from '@weavz/core/providers'
import { and, asc, eq } from 'drizzle-orm'
import { withEndUserAdmission } from './ensure-external'

export type AuthenticatedWorkspaceIdentity = {
  orgId: string
  workspaceId: string
  authUserId: string
  preferredEndUserId?: string
}

// Ownership always comes from the database foreign key. A matching email or
// external-ID prefix never grants access to an existing customer's identity.
export async function findAuthenticatedWorkspaceEndUser(
  db: Database,
  identity: AuthenticatedWorkspaceIdentity,
): Promise<EndUser | undefined> {
  const owned = and(
    eq(endUsers.orgId, identity.orgId),
    eq(endUsers.workspaceId, identity.workspaceId),
    eq(endUsers.authUserId, identity.authUserId),
  )
  if (identity.preferredEndUserId) {
    const [preferred] = await db.select().from(endUsers).where(and(owned, eq(endUsers.id, identity.preferredEndUserId))).limit(1)
    return preferred
  }
  const [profile] = await db.select({ endUser: endUsers }).from(mcpConnectorProfiles)
    .innerJoin(endUsers, eq(endUsers.id, mcpConnectorProfiles.endUserId))
    .where(and(owned,
      eq(mcpConnectorProfiles.orgId, identity.orgId),
      eq(mcpConnectorProfiles.workspaceId, identity.workspaceId),
      eq(mcpConnectorProfiles.authUserId, identity.authUserId),
    )).orderBy(asc(mcpConnectorProfiles.createdAt), asc(mcpConnectorProfiles.id)).limit(1)
  if (profile) return profile.endUser
  const [existing] = await db.select().from(endUsers).where(owned)
    .orderBy(asc(endUsers.createdAt), asc(endUsers.id)).limit(1)
  return existing
}

export async function ensureAuthenticatedWorkspaceEndUser(
  runtime: Runtime,
  identity: Omit<AuthenticatedWorkspaceIdentity, 'preferredEndUserId'>,
): Promise<{ endUser: EndUser } | { quota: Awaited<ReturnType<typeof checkResourceQuota>> }> {
  const existing = await findAuthenticatedWorkspaceEndUser(runtime.db, identity)
  if (existing) return { endUser: existing }
  return withEndUserAdmission(runtime.db, identity.orgId, async tx => {
    const existing = await findAuthenticatedWorkspaceEndUser(tx, identity)
    if (existing) return { endUser: existing }
    const quota = await checkResourceQuota(tx, runtime.cache, identity.orgId, 'endUsers', undefined, { billingEnabled: isBillingEnforced(runtime.config) })
    if (!quota.allowed) return { quota }
    const [created] = await tx.insert(endUsers).values({
      ...identity,
      externalId: `self:${crypto.randomUUID()}`,
      metadata: { source: 'dashboard_self' },
    }).onConflictDoNothing().returning()
    if (created) return { endUser: created }
    const raced = await findAuthenticatedWorkspaceEndUser(tx, identity)
    if (!raced) throw new Error('Unable to create the authenticated workspace identity')
    return { endUser: raced }
  })
}
